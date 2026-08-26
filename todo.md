# Cashflow standalone cutover

- [ ] Verify source snapshot payloads against the restored Supabase rows.
- [ ] Reconcile source and standalone entry keys; preserve unexplained standalone-only rows.
- [ ] Harden and validate BC sync (idempotency, Sydney-local dates, fresh credentials).
- [ ] Enforce approved-user access and least-privilege RLS.
- [ ] Harden and deploy the Resend bank-email function.
- [ ] Configure and verify Resend sender/secrets and Sophie-only delivery.
- [ ] Deploy and verify the standalone frontend and functions.
- [ ] Configure a DST-safe standalone schedule without overlapping the old path.
- [ ] Complete source/data/email/security parity review.
- [ ] Retire Viktor/Convex/Graph/old cron only after every gate passes.
