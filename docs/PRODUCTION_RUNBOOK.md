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

Migration history rule: `supabase_migrations.schema_migrations` must use the exact filename version prefixes from `supabase/migrations/` (for example `0020`, not a timestamp). Production history was reconciled through `0029` without rerunning migrations; the pre-reconcile metadata snapshot is in `supabase_migrations.schema_migrations_pre_phase1_reconcile`. Before any future migration, confirm `npx supabase migration list` shows no pending local versions that already exist in the database.

## 3. Backups

Paid Supabase backups and Point-in-Time Recovery (PITR) are not active on the current plan (`pitr_enabled: false`; the backup schedule endpoint returns HTTP 402). Do not rely on Supabase-managed backups until paid PITR is enabled.

The independent backup path is `.github/workflows/database-backup.yml`. It runs daily at 03:17 UTC and can be started manually with `workflow_dispatch`. The workflow:

1. Dumps the production database with PostgreSQL 17 `pg_dump --format=custom --no-owner --no-privileges`.
2. Records key table and migration-history row counts (counts only; no customer data).
3. Encrypts the dump with OpenSSL AES-256-CBC and PBKDF2, then deletes the plaintext dump.
4. Writes a SHA-256 checksum.
5. Decrypts into a temporary PostgreSQL 17 container, restores the `public` and `supabase_migrations` schemas, and compares every recorded row count.
6. Uploads only the encrypted archive, checksum, and count file as a GitHub Actions artifact. Artifacts are stored by GitHub, separate from Supabase, and expire after 90 days.

Required GitHub Actions repository secrets:

- `SUPABASE_DB_URL` — production PostgreSQL connection string from Supabase Dashboard > Connect. Use the direct connection or session pooler, not the transaction pooler. Include `sslmode=require`.
- `BACKUP_ENCRYPTION_KEY` — at least 32 random characters. Keep an offline copy in a password manager; without it the backup cannot be restored.

Set the secrets with GitHub CLI (never paste values into source files or chat):

```bash
gh secret set SUPABASE_DB_URL --repo cammcarthur94-byte/DeckVault
gh secret set BACKUP_ENCRYPTION_KEY --repo cammcarthur94-byte/DeckVault
```

Run and verify a backup before the next production change:

```bash
gh workflow run database-backup.yml --repo cammcarthur94-byte/DeckVault
gh run watch --repo cammcarthur94-byte/DeckVault
```

The workflow must finish green before calling backups operational. Download the artifact and copy it to offline encrypted storage for retention past 90 days. Never commit dumps, keys, or connection strings.

For storage buckets (`card-scans`, `avatars`), replicate objects separately; `pg_dump` does not back up object bytes. A full Supabase restore drill into a separate Supabase project is still required before accepting real customer data if object storage or Auth settings must also be recovered.

## 4. Restore

1. Stop writes by putting the app in maintenance mode or pausing the deployment.
2. Download the latest `deckledger-db-backup-<run-id>` artifact from GitHub Actions. Verify the checksum and decrypt it offline in a private temporary directory:

   ```bash
   sha256sum -c deckledger-backup.dump.enc.sha256
   openssl enc -d -aes-256-cbc -pbkdf2 -md sha256 \
     -pass env:BACKUP_ENCRYPTION_KEY \
     -in deckledger-backup.dump.enc \
     -out deckledger-backup.dump
   ```

3. Restore the database to a new Supabase project or a clean database first when possible:

   ```bash
   pg_restore --no-owner --no-privileges --dbname="$SUPABASE_DB_URL" \
     deckledger-backup.dump
   ```

4. Confirm tables, RLS policies, functions, storage buckets, and row counts match `expected-counts.txt`. Replicate storage objects separately when needed. Apply any missing migrations with `npx supabase db push`.
5. Validate with `npm run verify:migrations`, then check `/api/health` for `ready: true`.
6. Run a controlled smoke test: sign in, open Dashboard, confirm scan quota display in Settings, and verify cron endpoints with `CRON_SECRET` in a staging environment before enabling traffic.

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

Supabase Cron is the primary scheduler. It uses `pg_cron` for timekeeping and `pg_net` for HTTPS requests. The Vercel Cron schedules are removed from `vercel.json` because the Hobby plan rejects non-daily schedules and the live project had no active Vercel Crons.

Migration `0018_supabase_cron_scheduler.sql` creates these named jobs when both Vault secrets exist. Migration `0019_cron_security_hardening.sql` centralizes the Vault reads and validates `deckledger_app_url` as a strict HTTPS origin with no path, query, or credentials:

| Job name | Schedule | Action |
|---|---|---|
| `deckledger-scan-jobs` | `*/2 * * * *` | POST `/api/cron/scan-jobs` |
| `deckledger-marketplace-sync` | `*/10 * * * *` | POST `/api/cron/marketplace-sync` |
| `deckledger-cron-log-sync` | `*/2 * * * *` | Copy pg_net results into `cron_execution_log` |

Required Supabase Vault secrets:

- `deckledger_app_url` — production HTTPS origin with no trailing slash, for example `https://deckvault-seven.vercel.app`.
- `deckledger_cron_secret` — the exact value of the production Vercel `CRON_SECRET`.

Add both secrets in Supabase Dashboard > Vault. Never put the secret value in SQL files, source files, or logs. After adding them, apply migration `0018` or run `select public.configure_deckledger_cron_jobs();`. The scheduled command reads Vault at run time, so rotating the secret does not require rescheduling.

Both endpoints keep the existing `CRON_SECRET` check and accept `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret`. Manual requests with the same header still work.

Safety behavior:

- `pg_net` requests use a 90-second timeout. This is below the Vercel function limit and below the scan interval.
- `cron_execution_log` records every queued request. If a prior run is still queued, or timed out within the last 5 minutes, the next tick is logged as `skipped_overlap` and no second request is sent.
- Existing retry and stale-job recovery in the endpoints stays active. A failed run is retried by the next scheduled tick. `pg_net` does not retry by itself.
- Do not expose the `net` or `cron` schemas through the Supabase Data API. pg_net queues the authorization header briefly until it sends the request. Migration `0018` does not change Supabase-managed extension grants.
- Do not disable Vercel deployment protection. The production custom domain `deckvault-seven.vercel.app` is public and is the URL stored in `deckledger_app_url`.

`cron.job_run_details` shows whether the SQL command queued a request. It does not show the endpoint HTTP result. Check `public.cron_execution_log` and `net._http_response` for the real result:

```sql
select jobid, jobname, schedule, active
from cron.job
order by jobname;

select jobid, status, return_message, start_time, end_time
from cron.job_run_details
order by start_time desc
limit 20;

select created_at, job_name, status, http_status, duration_ms, error_message
from public.cron_execution_log
order by created_at desc
limit 20;
```

Confirm both jobs have recent runs and both endpoint statuses are `succeeded` before calling Supabase Cron operational.

## 7. Monitoring and incident checks

- Every request carries `x-request-id` from the proxy through responses and error payloads. Use it to correlate structured logs and `application_error_events.request_id`.
- Sensitive values (tokens, cookies, emails, passwords, API keys, long token-like blobs) are redacted before logging or database inserts.
- Track these tables/events:
  - Application/client errors: `application_error_events` category `application` or `client`
  - Marketplace failures: category `marketplace_api`
  - Background jobs: category `background_job`
  - Scheduled runs: `cron.job_run_details` and `public.cron_execution_log`
- Scheduled failures to watch: `cron.job_run_details.status = 'failed'`, missing secrets, HTTP 401/403/404/5xx, `timed_out`, `no_response`, and repeated `skipped_overlap`.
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

select created_at, job_name, status, http_status, error_message
from public.cron_execution_log
where status in ('failed', 'timed_out', 'no_response', 'skipped_overlap')
order by created_at desc
limit 100;
```

## 8. Production-readiness checklist

- [ ] Migrations 0001–0029 applied; migration history is aligned in `supabase_migrations.schema_migrations`; `npm run verify:migrations` passes; `/api/health` is 200 with `ready: true`.
- [ ] Production env vars set, including `DEFAULT_MONTHLY_SCAN_QUOTA` and `CRON_SECRET`; secrets not committed.
- [ ] Supabase Vault contains `deckledger_app_url` and `deckledger_cron_secret`; neither value is in source or SQL.
- [ ] Supabase Cron shows both jobs scheduled; `cron.job_run_details` has successful runs; `cron_execution_log` shows HTTP 200 for scan jobs and marketplace sync.
- [ ] Vercel Cron schedules are absent and no second scheduler is active.
- [ ] `database-backup.yml` secrets set, at least one scheduled or manual run is green, encrypted artifact copied to offline storage, and restore drill recorded.
- [ ] CI passes: migration verification, TypeScript, ESLint, tests, production build.
- [ ] Scan quota and rate-limit behavior verified in staging, including retry idempotency.
- [ ] Settings shows real plan/quota usage and no misleading billing claims.
- [ ] Cron endpoints tested with secret; schedules match hosting-plan limits.
- [ ] Error monitoring dashboard/query access confirmed for `application_error_events`.
- [ ] Marketplace credentials/OAuth redirect URLs verified in staging; no live publishing until approved.
- [ ] Rollback deployment/commit identified and documented.

## 8a. Shopify app listing: privacy policy and terms URLs

The public legal pages are served by the app:

- Privacy policy: `https://<app-url>/privacy`
- Terms of service: `https://<app-url>/terms`

Use these exact URLs in the Shopify Dev Dashboard for the app listing (Privacy policy URL and Terms of service URL fields) and in the app's protected customer data / data protection answers. They are also shown with copyable links in DeckLedger under Marketplaces > Shopify > Webhooks & OAuth Scopes. Set `NEXT_PUBLIC_APP_URL` to the public HTTPS origin first so the displayed URLs use your production domain. Both pages are public and need no sign-in.

## 9. Known launch blockers / prerequisites

- Hosted Supabase project must have migrations through 0029 applied and recorded in `supabase_migrations.schema_migrations` using the repository filename versions. Use `npx supabase db push` for future migrations.
- Production backups: paid Supabase PITR is unavailable on the current plan. The encrypted GitHub Actions backup workflow must run green and artifacts must be copied offline before real customer data is accepted. Supabase Storage object backup policy still needs a separate verified copy.
- A real billing provider integration is out of scope and not configured; paid plans remain inactive until entitlements and webhook billing are implemented.
- Multi-instance rate limits require migrations 0015/0016 and a configured server-side `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`); memory fallback is single-instance only.
- Supabase Cron is not operational until both Vault secrets exist, migrations 0018 and 0019 are applied, both scheduled runs return HTTP 200 in `cron_execution_log`, and `vercel.json` has no cron schedules.
- Live marketplace API credentials and webhook verification must be validated per provider in staging before enabling production sync/publish.
