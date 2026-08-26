-- Cashflow standalone: approved-user access control
--
-- What this migration does (idempotent, safe to re-run):
--   1. Creates public.user_access — one row per auth user, default status 'pending'.
--   2. Creates public.is_approved_user() — SECURITY DEFINER helper used by RLS.
--   3. Adds an auth.users AFTER INSERT trigger that inserts a pending row.
--   4. Backfills every existing auth user as 'pending' (nobody is auto-approved).
--   5. Enables RLS and replaces broad "authenticated_all" policies on every
--      cashflow table with approved-user-only policies. service_role keeps
--      full access (it bypasses RLS, plus an explicit policy is added).
--
-- Deployment-time caveats:
--   * auth.users is never exposed through PostgREST. user_access stores the
--     user id (and an email copy for admin convenience) in the public schema.
--   * Creating triggers on auth.users requires the migration to run as the
--     Supabase superuser/postgres role (normal for `supabase db push` /
--     SQL editor). If your pipeline runs as a lower-privileged role, run
--     step 3 manually.
--   * Bootstrap Sophie separately, e.g.:
--       update public.user_access
--          set status = 'approved', approved_at = now()
--        where lower(email) = 'sophie.gratton@summitpower.com.au';
--   * If a cashflow table listed below does not exist in this project the
--     loop skips it silently instead of failing the migration.

-- ── 1. user_access table ─────────────────────────────────────────────────────
create table if not exists public.user_access (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  email       text,
  status      text not null default 'pending'
              check (status in ('pending', 'approved', 'revoked')),
  requested_at timestamptz not null default now(),
  approved_at  timestamptz,
  approved_by  uuid,
  note         text
);

create index if not exists user_access_status_idx on public.user_access (status);

alter table public.user_access enable row level security;

-- A user may read only their own access row (so the UI can show a clear
-- "pending approval" state). Nobody can insert/update/delete via PostgREST;
-- approvals are done with service_role / SQL editor only.
drop policy if exists "user_access_select_self" on public.user_access;
create policy "user_access_select_self"
  on public.user_access
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "user_access_service_role_all" on public.user_access;
create policy "user_access_service_role_all"
  on public.user_access
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.user_access from anon, authenticated;
grant select on public.user_access to authenticated;

-- ── 2. is_approved_user() helper ─────────────────────────────────────────────
-- SECURITY DEFINER so RLS on user_access cannot recurse, with a pinned
-- search_path. Returns false for anon and for unknown/pending/revoked users.
create or replace function public.is_approved_user(uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
      from public.user_access ua
     where ua.user_id = uid
       and ua.status = 'approved'
  );
$$;

revoke all on function public.is_approved_user(uuid) from public;
grant execute on function public.is_approved_user(uuid) to authenticated, service_role;

-- ── 3. auth.users trigger → pending row ──────────────────────────────────────
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.user_access (user_id, email, status)
  values (new.id, new.email, 'pending')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_user_access on auth.users;
create trigger on_auth_user_created_user_access
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ── 4. Backfill existing users as pending ────────────────────────────────────
-- Existing approved rows (if this migration is re-run) are left untouched.
insert into public.user_access (user_id, email, status)
select u.id, u.email, 'pending'
  from auth.users u
 on conflict (user_id) do nothing;

-- ── 5. Replace broad policies on cashflow tables ─────────────────────────────
do $$
declare
  t text;
  p record;
  tables text[] := array[
    'cashflow_entries',
    'date_overrides',
    'deleted_entries',
    'opening_balance',
    'sync_state',
    'manual_recurring_entries',
    'snapshots',
    'notes',
    'variance_forecasts'
  ];
begin
  foreach t in array tables loop
    if not exists (
      select 1 from information_schema.tables
       where table_schema = 'public' and table_name = t
    ) then
      raise notice 'skipping missing table public.%', t;
      continue;
    end if;

    execute format('alter table public.%I enable row level security', t);

    -- Drop every pre-existing policy on the table: the cutover project only
    -- had permissive authenticated_all-style policies, and leaving any of
    -- them in place would keep unapproved users able to read data.
    for p in
      select policyname from pg_policies
       where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;

    execute format(
      'create policy %I on public.%I for all to authenticated '
      || 'using (public.is_approved_user()) with check (public.is_approved_user())',
      t || '_approved_users_all', t
    );

    -- service_role bypasses RLS; the explicit policy documents the intent and
    -- keeps behaviour correct if RLS forcing is ever enabled on the table.
    execute format(
      'create policy %I on public.%I for all to service_role using (true) with check (true)',
      t || '_service_role_all', t
    );

    -- No anon access at all.
    execute format('revoke all on public.%I from anon', t);
    execute format(
      'grant select, insert, update, delete on public.%I to authenticated', t
    );
  end loop;
end
$$;
