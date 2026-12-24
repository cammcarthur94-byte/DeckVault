# DeckVault

DeckVault (DeckLedger) is a Next.js app for trading card inventory, scanning, listings, orders, pick lists, repricing, and marketplace connections. It uses Supabase for authentication, Postgres, and storage.

## Local setup

1. Install Node.js and npm.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env.local` and fill in the values for your Supabase project and other services. Do not commit `.env.local`.
4. Apply the Supabase migrations (see below).
5. Start the development server:

   ```bash
   npm run dev
   ```

6. Open [http://localhost:3000](http://localhost:3000).

`NEXT_PUBLIC_*` values are embedded at build time. Restart or rebuild after you change them.

## Environment variables

Set these names in `.env.local`:

**Supabase and auth**

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
- `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`; server-only, needed for admin tasks)
- `SUPABASE_JWKS_URL`
- `NEXT_PUBLIC_APP_URL` — public HTTP(S) URL for the app, used for auth redirects and mobile scanning links
- `NEXT_PUBLIC_MOBILE_APP_URL` — optional public HTTPS URL for mobile scanning QR codes (overrides `NEXT_PUBLIC_APP_URL` for that use)
- `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH` — set to `false` to hide Google sign-in
- `NEXT_PUBLIC_ENABLE_APPLE_AUTH` — set to `false` to hide Apple sign-in
- `NEXT_PUBLIC_SUPPORT_EMAIL` — optional support contact shown in Help & Support (default `support@deckledger.app`)
- `NEXT_PUBLIC_DEMO_BOOKING_URL` — optional public Calendly event link for the landing page "Book a Demo" calendar (for example `https://calendly.com/your-name/deckledger-demo`). Set the event to 45–60 minutes and connect Google, Outlook, or Exchange in Calendly so only open slots show.
- `STRIPE_SECRET_KEY` — optional Stripe secret key. Checkout, the customer portal, and plan/credit changes stay inactive until it is set.
- `STRIPE_WEBHOOK_SECRET` — Stripe webhook signing secret for `/api/billing/webhook` (subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, and `invoice.payment_failed`).

**Catalog and scanning**

- `GEMINI_API_KEY`
- `OPENAI_API_KEY`
- `POKEMON_TCG_API_KEY`
- `CATALOG_CONTACT_EMAIL` — optional contact email for outbound catalog requests

**Marketplaces, jobs, and SaaS limits**

- `EBAY_ENV`
- `EBAY_CLIENT_ID`
- `EBAY_CLIENT_SECRET`
- `EBAY_RU_NAME`
- `MARKETPLACE_ENCRYPTION_KEY`
- `CRON_SECRET` — required for scheduled workers (`/api/cron/marketplace-sync`, `/api/cron/scan-jobs`); store the same value in Supabase Vault as `deckledger_cron_secret` for Supabase Cron
- `DEFAULT_MONTHLY_SCAN_QUOTA` — optional default monthly scan quota per business (default `500`; `0` or `unlimited` disables the default quota). Per-business overrides live in `business_entitlements`.

Add `<your-app-url>/auth/callback` to Supabase Authentication > URL Configuration > Redirect URLs so sign-in works in every environment.

## Supabase migrations

The SQL files in `supabase/migrations/` apply in migration version order (the Supabase CLI sorts by the numeric version prefix):

1. `0001_initial_schema.sql`
2. `0002_storage_and_scanning.sql`
3. `0003_marketplace_integrations.sql`
4. `00030_inventory_imports.sql` — uses a distinct version prefix so it does not collide with `0003`
5. `0004_add_marketplace_providers.sql`
6. `0005_inventory_sync_and_reconciliation.sql`
7. `0006_inventory_combine_duplicates.sql`
8. `0007_inventory_merge_alias_normalization.sql`
9. `0008_inventory_undo_merge_and_cost_lots.sql`
10. `0009_marketplace_listing_deduplication.sql`
11. `0010_profile_avatars.sql`
12. `0011_repricing_automation.sql`
13. `0012_security_hardening.sql`
14. `0013_inventory_accuracy_and_sync.sql`
15. `0014_marketplace_publishing_reliability.sql`
16. `0015_saas_production_infrastructure.sql` — entitlements, scan quotas/usage, rate limits, error monitoring
17. `0016_critical_security_and_quota_fixes.sql` — removes client entitlement/usage writes, adds explicit unlimited quota flag, hardens quota and rate-limit RPCs
18. `0017_marketplace_readiness.sql` — webhook and sync readiness columns for marketplace connections
19. `0018_supabase_cron_scheduler.sql` — enables pg_cron + pg_net, stores cron execution logs, and schedules the Vault-backed Supabase Cron jobs
20. `0019_cron_security_hardening.sql` — centralizes Vault cron configuration reads and restricts the app URL to a strict HTTPS origin
21. `0020_shopify_privacy_minimization.sql` — scrubs legacy Shopify customer identifiers and full raw webhook payloads from orders
22. `0021_shopify_privacy_requests.sql` — stores Shopify customers/data_request payloads for merchant review in Settings > Privacy Requests
23. `0022_shopify_privacy_notifications.sql` — adds merchant notification status columns to Shopify privacy requests

Run the static migration check before deploying:

```bash
npm run verify:migrations
```

Production deployment, backup/restore, rollback, and scheduler procedures are documented in `docs/PRODUCTION_RUNBOOK.md`.

Apply them to the target Supabase project with the Supabase CLI:

```bash
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

You can also paste each file, in order, into the Supabase SQL Editor. Apply each migration once per environment. Do not edit a migration that is already applied; add a new one instead.

### Unapplied migration: 0004

`0004_add_marketplace_providers.sql` has not been applied to the current remote Supabase project. It updates the allowed provider check on `public.marketplace_connections` to include `square`, `wix`, and `woocommerce`.

Until you apply it, Square, Wix, and WooCommerce connections cannot be saved. Apply it with `npx supabase db push`, or run the file in the SQL Editor, before you enable those providers. It is safe to run more than once because it drops and re-adds the constraint.

## Tests, lint, typecheck, and build

```bash
npm test          # Vitest unit tests (src/**/*.test.ts)
npm run lint      # ESLint
npm run typecheck # TypeScript, no emit
npm run verify:migrations # Validate migration files and 0015/0016 infrastructure SQL
npm run build     # Production build
```

CI (`.github/workflows/ci.yml`) runs migration verification, typecheck, lint, tests, and the production build on pushes and pull requests. `vercel.json` defines the scheduled marketplace sync and scan job workers.

Run the production build locally:

```bash
npm run build
npm run start
```

## Project structure

- `src/app` — Next.js App Router pages, layouts, and API routes
- `src/components` — feature UI (scanning, inventory, orders, listings, settings, and more)
- `src/lib` — domain logic, Supabase clients, marketplace adapters, and tests
- `supabase/migrations` — database schema and RLS changes
- `docs` — feature notes such as inventory import and mobile QR setup
