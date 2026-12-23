# DeckLedger Production Runbook

This runbook covers controlled production launch, database migrations, backups, restore, rollback, scheduled workers, and monitoring. It does not authorize automatic deployment or live marketplace actions.

## 1. Launch prerequisites and environment

Set these server-only values in the production environment before launch:

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`), `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`)
- `NEXT_PUBLIC_APP_URL` (public HTTPS URL), optional `NEXT_PUBLIC_MOBILE_APP_URL`
- `MARKETPLACE_ENCRYPTION_KEY`, `EBAY_ENV`, `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_RU_NAME`
- `CRON_SECRET` — required for `/api/cron/marketplace-sync` and `/api/cron/scan-jobs`
- `DEFAULT_MONTHLY_SCAN_QUOTA` — optional default monthly scans per business (default `500`; `0` or `unlimited` disables the default quota)
- `GEMINI_API_KEY`, `OPENAI_API_KEY`, `POKEMON_TCG_API_KEY`, `CATALOG_CONTACT_EMAIL` as needed by scanning/catalog features

Paid billing stays inactive unless a `business_entitlements` row is configured with a billing provider. No UI action can create a charge.

## 2. Database migrations

Migrations in `supabase/migrations/` apply in filename order. Run the static verification before every deploy:

```bash
npm run verify:migrations
```

Apply pending migrations to the target Supabase project:

```bash
npx supabase link --project-ref <production-project-ref>
npx supabase db push
```

`0015_saas_production_infrastructure.sql` and the corrective `0016_critical_security_and_quota_fixes.sql` are required for production rate limits, monthly scan quotas, entitlements, and durable error monitoring. Migration 0016 removes client writes to entitlement/usage tables, adds an explicit `unlimited_scans` flag, and restricts the rate-limit RPC to service-role calls. Until 0015/0016 are applied:

- `/api/health` returns HTTP 503 with `ready: false` and missing table names.
- Scan upload endpoints return `503 SCAN_USAGE_UNAVAILABLE` instead of allowing untracked scans.
- Rate limits fall back to process-local memory, which is not safe across multiple instances.

Verify readiness after migration:

```bash
curl -i https://<app-url>/api/health
curl -i "https://<app-url>/api/health?mode=live"
```

`/api/health` must return HTTP 200, `ready: true`, `supabase.schemaReady: true`, and empty `missingTables`.

## 3. Backups

Supabase hosted projects: enable Point-in-Time Recovery (PITR) on the production project and confirm the backup retention window in the Supabase dashboard (Database > Backups).

Before applying migrations or a risky release, take a manual logical backup:

```bash
pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-privileges \
  --file="deckledger-backup-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

Store the dump in encrypted storage outside the app repository. Never commit dumps or credentials. For storage buckets (`card-scans`, `avatars`), confirm Supabase Storage backup or replicate required objects separately; `pg_dump` does not back up object bytes.

## 4. Restore

1. Stop writes by putting the app in maintenance mode or pausing the deployment.
2. Restore the database to a new Supabase project or a clean database first when possible:

   ```bash
   pg_restore --no-owner --no-privileges --dbname="$SUPABASE_DB_URL" \
     deckledger-backup-<timestamp>.dump
   ```

3. Confirm tables, RLS policies, functions, and storage buckets exist. Apply any missing migrations with `npx supabase db push`.
4. Validate with `npm run verify:migrations`, then check `/api/health` for `ready: true`.
5. Run a controlled smoke test: sign in, open Dashboard, confirm scan quota display in Settings, and verify cron endpoints with `CRON_SECRET` in a staging environment before enabling traffic.

For hosted PITR, use Supabase Dashboard > Database > Backups to restore to a point in time, then repoint environment variables if a new project is created.

## 5. Deployment rollback

Application rollback (Vercel or similar):

1. Open the deployment history and promote the last known-good production deployment, or redeploy the previous Git commit/tag.
2. Keep the same environment variables; do not roll back `CRON_SECRET` unless the worker endpoint changed.
3. Verify `/api/health?mode=live` returns 200, then `/api/health` returns 200 with `ready: true`.
4. Check structured logs/`application_error_events` for a spike after rollback.

Database rollback:

- Prefer forward fixes. Do not manually drop `business_entitlements`, `scan_usage_events`, `api_rate_limits`, or `application_error_events` in production unless restoring from a verified backup.
- Migration `0015` is additive and idempotent. If an app rollback precedes migration 0015, tables remain harmless; keep the migration applied so usage and error records remain auditable.
- If a full data restore is necessary, follow section 4 and record the incident and restored backup timestamp.

## 6. Scheduled workers

`vercel.json` schedules:

- `/api/cron/marketplace-sync` every 10 minutes — order sync, inventory sync queue, reconciliation and repair.
- `/api/cron/scan-jobs` every 2 minutes — processes queued and abandoned scan recognition jobs.

Both require `CRON_SECRET` and accept `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret`. Vercel Cron sends the Bearer header when `CRON_SECRET` is set. Vercel plan limits apply to cron frequency; adjust schedules or use an external scheduler with the same headers if the plan does not allow these intervals.

Check worker health after launch by viewing structured logs (`next_request_error`, `background_job_*`, `marketplace_api_*`) and `application_error_events` rows in Supabase.

## 7. Monitoring and incident checks

- Every request carries `x-request-id` from the proxy through responses and error payloads. Use it to correlate structured logs and `application_error_events.request_id`.
- Sensitive values (tokens, cookies, emails, passwords, API keys, long token-like blobs) are redacted before logging or database inserts.
- Track these tables/events:
  - Application/client errors: `application_error_events` category `application` or `client`
  - Marketplace failures: category `marketplace_api`
  - Background jobs: category `background_job`
- Rate-limit errors return HTTP 429 with `code: "RATE_LIMITED"` and `retryAfterSeconds`.
- Scan quota errors return HTTP 429 with `code: "SCAN_QUOTA_EXCEEDED"` and reset date in `quota.resetsAt`.

Useful queries:

```sql
select created_at, category, event, request_id, business_id, message
from public.application_error_events
order by created_at desc
limit 100;

select business_id, count(*) as scans_this_month
from public.scan_usage_events
where quota_period_start = date_trunc('month', now() at time zone 'UTC')::date
group by business_id;
```

## 8. Production-readiness checklist

- [ ] Migrations 0001–0016 applied; `npm run verify:migrations` passes; `/api/health` is 200 with `ready: true`.
- [ ] Production env vars set, including `DEFAULT_MONTHLY_SCAN_QUOTA` and `CRON_SECRET`; secrets not committed.
- [ ] Backup/PITR confirmed and a pre-launch restore drill recorded.
- [ ] CI passes: migration verification, TypeScript, ESLint, tests, production build.
- [ ] Scan quota and rate-limit behavior verified in staging, including retry idempotency.
- [ ] Settings shows real plan/quota usage and no misleading billing claims.
- [ ] Cron endpoints tested with secret; schedules match hosting-plan limits.
- [ ] Error monitoring dashboard/query access confirmed for `application_error_events`.
- [ ] Marketplace credentials/OAuth redirect URLs verified in staging; no live publishing until approved.
- [ ] Rollback deployment/commit identified and documented.

## 9. Known launch blockers / prerequisites

- Hosted Supabase project must have migrations through 0016 applied; this repository cannot apply them automatically.
- Production backups/PITR and storage backup policy must be enabled in Supabase/Vercel before real customer data is accepted.
- A real billing provider integration is out of scope and not configured; paid plans remain inactive until entitlements and webhook billing are implemented.
- Multi-instance rate limits require migrations 0015/0016 and a configured server-side `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`); memory fallback is single-instance only.
- External scheduler/hosting cron limits must be verified; if Vercel plan limits block the configured schedules, configure an external scheduler.
- Live marketplace API credentials and webhook verification must be validated per provider in staging before enabling production sync/publish.
