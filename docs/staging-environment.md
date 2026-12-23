# Isolated Staging Environment (Phase 1 preparation)

**Status:** prepared, not yet provisioned. Production Vercel/Supabase
configuration was not changed, no credentials were rotated, and nothing was
deployed. Preview and development currently inherit production database
settings, so Phase 1 adds runtime write guards until an isolated staging project
is created.

## Runtime protection added

- `src/lib/config/environment-safety.ts` identifies the production Supabase
  project (`whcyjgllndyorrqvrzbd`) and blocks production writes in preview and
  development runtimes. An unknown runtime fails open so a missing Vercel
  marker cannot disable live production writes.
- The service-role admin client refuses to initialize when a non-production
  runtime points at production. Server routes that rely on it fail closed.
- API mutations (`POST`, `PUT`, `PATCH`, `DELETE`) return HTTP 503 from the
  proxy when a non-production deployment uses the production Supabase URL.
- The browser Supabase client blocks table writes and RPC calls in that state;
  reads, sign-in, and realtime remain available.
- Direct client writes to `orders`, `pick_lists`, `pick_batch_events`, and
  `inventory_items` are rejected by migration 0026 RLS/privileges regardless of
  environment.

Emergency override (approved maintenance only, never for shared previews):
`ALLOW_PRODUCTION_DATA_MUTATIONS=true`. Do not set this in Vercel preview or
development settings.

## Staging setup checklist

1. **Create a separate Supabase project** for staging (do not reuse production
   keys or the production database). Record its project ref and API URL.
2. **Apply migrations** `0001_initial_schema.sql` through
   `0026_phase1_production_remediation.sql` to the staging database, including
   `0026` (not yet applied to production).
3. **Configure Vercel Preview environment variables** to point at staging:
   - `NEXT_PUBLIC_SUPABASE_URL` — staging project URL
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
   - `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) — staging service
     role key only
   - `NEXT_PUBLIC_APP_URL` — preview deployment URL (HTTPS)
   - `NEXT_PUBLIC_MOBILE_APP_URL` — optional preview tunnel URL for scanner tests
   - `APP_ENCRYPTION_KEY` and `APP_ENCRYPTION_KEY_PREVIOUS` (if testing stored
     credentials; staging-only values)
   - `OAUTH_STATE_SECRET` (staging-only value)
   - `OPENAI_API_KEY` / `POKEMON_TCG_API_KEY` only if staging tests cover scan
     or catalog features
   - `RESEND_API_KEY` and email sender settings only if staging tests cover email
   - `DEFAULT_MONTHLY_SCAN_QUOTA` (matches intended staging quota)
   - `CRON_SECRET` — staging-only secret; disable or point production cron jobs
     away from staging/test data
4. **Use marketplace sandboxes in staging**:
   - eBay: `EBAY_ENV=sandbox` with sandbox app credentials, sandbox RU name,
     sandbox OAuth redirect URI, and sandbox webhook verification token.
   - Square: `SQUARE_ENV=sandbox` with sandbox app ID/secret and the preview
     callback URL registered in Square.
   - Shopify/Wix/WooCommerce/Whatnot: use test stores/accounts; never connect
     production seller accounts to a staging database.
5. **Do not copy production customer data** into staging. Seed test staff/users
   and test inventory/orders only.
6. **Confirm the guard** after setting preview variables: preview reads should
   work, while a preview `POST` to an API route should return 503 with the
   production-project guard message until the URL and keys are staging values.
   Confirm `VERCEL_ENV` or `NEXT_PUBLIC_VERCEL_ENV` is available to the preview
   build (enable Vercel system environment variables).
7. **Only then deploy a preview** and run staging smoke checks (auth, scan,
   manual orders, picking, inventory archive, webhooks against sandbox).

## Production deployment requirements (not performed)

- Apply migration `0026_phase1_production_remediation.sql` and the five
  picking-workflow source changes with an authorized production release.
- Verify production `schema_migrations` records remain consistent and existing
  pick batches are unchanged after applying `0026`.
- Keep production Vercel environment variables on the production Supabase
  project and production marketplace modes.
- Do not enable the emergency override in preview/development.
