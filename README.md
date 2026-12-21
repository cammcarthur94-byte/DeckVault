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

**Catalog and scanning**

- `GEMINI_API_KEY`
- `OPENAI_API_KEY`
- `POKEMON_TCG_API_KEY`
- `CATALOG_CONTACT_EMAIL` — optional contact email for outbound catalog requests

**Marketplaces and jobs**

- `EBAY_ENV`
- `EBAY_CLIENT_ID`
- `EBAY_CLIENT_SECRET`
- `EBAY_RU_NAME`
- `MARKETPLACE_ENCRYPTION_KEY`
- `CRON_SECRET`

Add `<your-app-url>/auth/callback` to Supabase Authentication > URL Configuration > Redirect URLs so sign-in works in every environment.

## Supabase migrations

The SQL files in `supabase/migrations/` apply in filename order:

1. `0001_initial_schema.sql`
2. `0002_storage_and_scanning.sql`
3. `0003_inventory_imports.sql`
4. `0003_marketplace_integrations.sql`
5. `0004_add_marketplace_providers.sql`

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
npm run build     # Production build
```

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
