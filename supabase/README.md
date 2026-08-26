# Supabase setup — cashflow standalone cutover

No secrets belong in this repo. Everything below is either public config or a
placeholder to fill in from the Supabase dashboard / Azure portal.

## 1. Apply the migration

```bash
supabase link --project-ref <project-ref>
supabase db push          # applies supabase/migrations/*.sql
```

`supabase/migrations/20260826072500_user_access_approval.sql`:

- creates `public.user_access` (one row per auth user, `status` defaults to
  `pending`),
- creates `public.is_approved_user(uuid default auth.uid())`
  (`security definer`, pinned `search_path`),
- adds the `on_auth_user_created_user_access` trigger on `auth.users`,
- backfills every existing auth user as **pending** (nobody is auto-approved),
- enables RLS on all cashflow tables, drops the previous broad
  `authenticated_all`-style policies, and replaces them with
  `<table>_approved_users_all` (`using/​with check public.is_approved_user()`)
  plus an explicit `<table>_service_role_all` policy,
- revokes all `anon` grants on those tables.

`auth.users` is never exposed through PostgREST; only `public.user_access` is,
and a user can read just their own row.

Caveats:

- Creating a trigger on `auth.users` needs the postgres/superuser role — this
  is what `supabase db push` and the SQL editor use. If your pipeline runs as a
  lower-privileged role, run that block manually.
- Tables that don't exist in the project are skipped with a `notice` instead of
  failing the migration.
- The migration is idempotent; re-running it does not downgrade an already
  approved user (backfill uses `on conflict do nothing`).

## 2. Bootstrap the first approved user (Sophie)

Deliberately **not** in the migration. Run once in the SQL editor:

```sql
update public.user_access
   set status = 'approved', approved_at = now()
 where lower(email) = 'sophie.gratton@summitpower.com.au';
```

Approve/revoke anyone else the same way (`status` in
`'pending' | 'approved' | 'revoked'`).

## 3. Frontend behaviour

- `AuthContext` reads the caller's own `user_access.status` and exposes
  `isApproved` / `approvalStatus` / `approvalError`. It **fails closed**: if the
  check errors, the user is treated as not approved.
- `ProtectedRoute` renders a "Waiting for approval" (or "Access revoked")
  screen for authenticated-but-unapproved users, so no cashflow query is ever
  issued for them. RLS is the real enforcement; the UI is just the message.
- Sign-up still uses email confirmation and never implies approval; the
  confirmation screen tells the user to wait for Sophie.

## 4. Edge Functions

Deploy with JWT verification **enabled** (the default):

```bash
supabase functions deploy bc-sync
supabase functions deploy send-bank-email
```

Both functions accept only:

1. the **service role key** (cron / server-to-server), or
2. a signed-in user whose `user_access` row is `approved`
   (checked via `rpc("is_approved_user")`).

The anon/publishable key is explicitly rejected (401).

Secrets (dashboard → Edge Functions → Secrets; never in code or Netlify):
`BC_TENANT_ID`, `BC_CLIENT_ID`, `BC_CLIENT_SECRET`, `BC_COMPANY_ID`,
`RESEND_API_KEY`, `BANK_EMAIL_FROM`, `BANK_EMAIL_FROM_NAME`,
`BANK_EMAIL_TEST_RECIPIENT`. `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` are injected automatically.

### send-bank-email idempotency

Production sends now **claim the day before sending**: a conditional
`update opening_balance set email_sent_at = <now> where date = today and
email_sent_at is null returning date`. Only one concurrent caller wins; losers
return `skipped: "already_sent"`. If Resend then fails, the claim is rolled
back (only if it still equals our own timestamp) so a retry can send.
Test mode never writes `email_sent_at` and only delivers to
`BANK_EMAIL_TEST_RECIPIENT` (or the caller's own address).

### bc-sync hardening

- 60s timeout on every BC HTTP call and a 200-page paging cap.
- Required env vars are validated up front with a clear error.
- Failures are recorded in `sync_state` (`status = 'error'`) before the
  advisory sync lock is released.
- BC rows are upserted on `entry_key`, keeping existing ids/`created_at`;
  `manual_cashflow` rows and permanently deleted keys are never touched.

## 5. Checks run in this repo

```bash
npm run typecheck   # clean
npm run build       # clean (bundle-size warning only)
git diff --check    # clean
```

`deno` is not installed in this sandbox, so the two Edge Functions were parsed
with the TypeScript compiler API for syntax only — they still need a
`deno check` / `supabase functions serve` pass before deployment.
