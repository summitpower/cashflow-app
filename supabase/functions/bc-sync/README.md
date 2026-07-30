# BC Sync — Supabase Edge Function

Pulls live data from Business Central and writes to Supabase. Replaces the Viktor cron.

## What it syncs

| Source | Category | Direction |
|---|---|---|
| Open Purchase Orders (outstanding lines) | `purchase_orders` | Outflow |
| Open + Released Sales Orders | `sales_orders` | Inflow |
| Open Purchase Invoices (last 180 days) | `ap_invoices` | Outflow |
| Draft Purchase Invoices | `ap_other` | Outflow |
| Open Sales Invoices (remaining amount) | `ar_invoices` | Inflow |

USD amounts are converted to AUD at 0.70.

## Trigger modes

- **Scheduled (cron):** Supabase runs this daily at 8:30am AEST. If today's bank balance hasn't been loaded yet, it skips and records `skipped_no_balance` in `sync_state`.
- **Manual (HTTP POST):** The frontend Refresh button calls `POST /functions/v1/bc-sync?forced=true` — skips the bank balance check and syncs immediately.

## Environment variables

Set these in **Supabase Dashboard → Settings → Edge Functions → Secrets**:

| Variable | Value |
|---|---|
| `BC_TENANT_ID` | `2b7ab2d6-a638-487f-8439-d82d021bd045` |
| `BC_CLIENT_ID` | `b876e014-9d8d-4548-a870-5587d88141eb` (dedicated cashflow-app registration — do NOT reuse the shared bc_native.json client used by sp-reporting, it's a different app registration and its secret won't validate against this ID) |
| `BC_CLIENT_SECRET` | The **Value** column of a secret created under app registration `b876e014-9d8d-4548-a870-5587d88141eb` (Azure AD → App registrations → this app → Certificates & secrets → + New client secret). Copy immediately — shown once only. |
| `BC_COMPANY_ID` | `b422f149-9126-ed11-97e8-00224891ea2a` |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.

## Setting up the daily cron

In Supabase Dashboard → **Database → Extensions** — enable `pg_cron`, then run in SQL Editor:

```sql
select cron.schedule(
  'bc-sync-daily',
  '30 22 * * 1-5',   -- 8:30am AEST (UTC+10) Mon–Fri
  $$
  select net.http_post(
    url := current_setting('app.supabase_url') || '/functions/v1/bc-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('app.supabase_anon_key')
    ),
    body := '{}'::jsonb
  );
  $$
);
```

Or use the simpler Supabase Scheduled Functions UI (Dashboard → Edge Functions → your function → Schedule).

## Manual refresh from frontend

The frontend's Refresh button should call:

```
POST https://<project>.supabase.co/functions/v1/bc-sync?forced=true
Authorization: Bearer <anon key>
```

The Edge Function is deployed publicly but protected by Supabase's built-in JWT verification.
