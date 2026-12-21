# DeckLedger UI/UX Modernization & Mobile QR Fix

## Summary

This pass preserved existing modules, Supabase auth/inventory data, CSV import/movements, and business logic while modernizing the shared UI and fixing the mobile QR configuration flow.

## Mobile QR Root Cause

- `.env.local` contained `NEXT_PUBLIC_APP_URL=http://localhost:3000`.
- `validateMobileAppUrl` correctly rejects plain HTTP and localhost/private hosts because mobile browsers require a public HTTPS secure context for camera access.
- `getMobileQrSetup` also only accepted `NEXT_PUBLIC_APP_URL`, so there was no way to use a separate HTTPS development/tunnel origin without changing the desktop app URL.
- The scanning UI did not explain how to configure the origin, and redirect handling for `?next=` was not centralized.

## QR Configuration Changes

- Added optional `NEXT_PUBLIC_MOBILE_APP_URL` (public HTTPS override). Precedence: `NEXT_PUBLIC_MOBILE_APP_URL` → `NEXT_PUBLIC_APP_URL`.
- Validation rejects non-HTTPS, localhost, loopback, link-local, and private network hosts, and never falls back to localhost or fabricates an HTTPS URL.
- QR responses now include `qrStatus` (`ready | configuration_required | session_unavailable | session_expired`) and `qrGuidance`.
- Added developer guidance for HTTPS tunnels/preview URLs, rebuilding/restarting after `NEXT_PUBLIC_*` changes, and adding `<origin>/auth/callback` to Supabase Redirect URLs.
- QR image is generated at 280px with error correction level M.
- Added centralized safe `next` redirect validation (`getSafeNextPath`) for login, auth callback, and proxy redirects.
- Scanning page shows a configuration panel with guidance, copyable link/code guidance, and collapsible troubleshooting when not ready.
- Mobile scanner shows distinct connection states: Ready to Connect, Connected, Uploading, Reconnecting, Configuration Required, Session Expired, Sign In Required, Connection Failed; includes Try Again and HTTPS secure-context warning, distinct expired/configuration/network errors, and session polling/cleanup.
- Settings now shows Mobile QR Scanning Origin readiness and setup guidance.

### Enabling live phone scanning

1. Use an HTTPS development tunnel or deployment preview (for example `https://your-tunnel.example`), or your production HTTPS domain.
2. Set `NEXT_PUBLIC_MOBILE_APP_URL` to that public HTTPS origin for dev/testing, or set `NEXT_PUBLIC_APP_URL` to the production HTTPS origin.
3. Add `https://your-origin/auth/callback` in Supabase Authentication → URL Configuration → Redirect URLs.
4. Rebuild and restart (`NEXT_PUBLIC_*` variables are embedded at build time).
5. On desktop, create a scanning session and scan the QR with the phone.

## UI Improvements

### Shared layout/components

- Standardized page headers (`PageHeader`) across Dashboard, Analytics, Inventory, Locations, Scan & Sift, Scanning, Listings, Orders, Pick Lists, Repricing, Marketplaces, and Settings.
- Compacted page spacing, standardized primary action placement, removed duplicate dashboard `Start Scanning` action.
- Added compact variants to `MetricCard` and `EmptyState`.
- Applied subtle `shadow-xs` card styling consistently.
- Fixed dark/light hydration mismatch in `ThemeProvider` (theme preference applies after mount without server/client markup mismatch).
- Added request-time rendering marker in tenant context to satisfy Next.js 16 Cache Components with Supabase auth.

### Dashboard

- Top metrics: Inventory Value, Total Cards, Active Listings, Open Orders.
- Secondary metrics: Estimated Revenue, Pending Actions, Cards Awaiting Review, Marketplace Status.
- Main sections: Action Center, Recent Scanning Activity, Recent Orders, Inventory Overview, Sales Performance.
- Uses live workspace queries; surfaces sync errors; honest empty states; no fabricated analytics.
- Currency-aware inventory/sales valuation (no mixed-currency totals).
- Supported game categories remain in the Settings information section, not on the dashboard.

### Analytics

- New adaptive client analytics workspace with date range presets/custom dates, currency, marketplace, and game filters, plus reset.
- Summary metrics, monthly revenue trend SVG chart with hover/focus tooltips, inventory breakdowns by game/rarity/location/value tier, recognition performance, and marketplace performance.
- Compact empty states with CTAs; responsive charts; consistent blue styling; no exchange-rate blending across currencies.

### Scanning workspace

- Organized into Session Controls, Desktop Upload, Mobile QR, Session Progress, and Scan Results.
- Upload drag/drop previews, progress bar, error summary, multi-file/folder support preserved.
- Prominent QR card with pairing badge, copy link, 4-step strip, configuration panel, and troubleshooting.
- Session Progress shows Total Scans, Processed, Awaiting Review, Failed, Connected Devices.
- Existing scan results table functionality preserved (sorting, filtering, column visibility/resizing, bulk selection, Add All to Inventory safeguards).

### Scan & Sift

- Top metrics: Active Rules, Cards Sifted, Cards Kept, Cards Flagged.
- Configured rules table with status toggle, drag-and-drop reorder plus accessible up/down controls, conditions/actions, and edit/delete.
- Collapsible reusable rule templates.
- Rule editor adds live plain-language preview and quick sample test with safeguard feedback; safer `items` labels for selects.
- Digitally uncertain card safeguard remains intact and visible.

### Inventory

- Summary metrics (Total SKUs, Units in Stock, Estimated Value, Unassigned Locations) from workspace data.
- Advanced search/clear, game/status/location filters, sorting, saved views (localStorage per workspace), bulk move/export preserved.
- Inline quick edit for quantity, listing price, and location; existing manage/movement ledger dialog preserved.
- Polished empty onboarding: "Your inventory is ready." with Import Inventory, Start Scanning, and Add Card; avoids large empty table.
- Existing CSV import/export, inventory movements, and location logic preserved.

### Other pages

- Standardized headers/actions on Listings, Orders, Pick Lists, Inventory Locations, Marketplaces, and Repricing.
- Added readable `items` labels to key selects (orders/listing/provider/connection, inventory forms/filters, Sift).
- Loading skeletons standardized for Sift and Inventory routes.

## Files Modified / Added

### QR, auth, environment, tests

- `src/lib/config/env.ts`
- `src/lib/scanning/mobile-qr.ts`
- `src/lib/auth/redirect.ts` (new)
- `src/components/auth/auth-form.tsx`
- `src/app/auth/callback/route.ts`
- `src/lib/supabase/proxy.ts`
- `.env.example`
- `src/lib/__tests__/phase1-mobile-scanning.test.ts`

### Scanning

- `src/components/scanning/scanning-workspace.tsx`
- `src/components/scanning/mobile-scanner.tsx`
- `src/components/scanning/scan-results-table.tsx` (shadow class only)

### Dashboard, analytics, layout

- `src/app/(dashboard)/dashboard/page.tsx`
- `src/lib/dashboard/metrics.ts`
- `src/lib/analytics/reports.ts`
- `src/app/(dashboard)/reports/page.tsx`
- `src/components/analytics/analytics-workspace.tsx` (new)
- `src/components/analytics/charts.tsx` (new)
- `src/components/shared/metric-card.tsx`
- `src/components/shared/empty-state.tsx`
- `src/components/shared/page-header.tsx`
- `src/components/shared/theme-provider.tsx`
- `src/lib/tenant/context.ts`
- `src/app/globals.css` (existing reduced-motion/theme variables retained; not modified in this pass)

### Sift

- `src/components/sift/sift-workspace.tsx`
- `src/components/sift/rule-editor-dialog.tsx`
- `src/app/(dashboard)/sift/page.tsx`

### Inventory and other pages

- `src/components/inventory/inventory-workspace.tsx`
- `src/app/api/inventory/route.ts`
- `src/app/(dashboard)/inventory/page.tsx`
- `src/app/(dashboard)/settings/page.tsx`
- `src/components/listings/listings-workspace.tsx`
- `src/components/inventory/locations-workspace.tsx`
- `src/components/marketplaces/marketplaces-workspace.tsx`
- `src/components/marketplaces/ebay-settings-panel.tsx` (shadow class only)
- `src/components/repricing/repricing-workspace.tsx`
- `src/components/orders/orders-workspace.tsx`
- `src/components/orders/pick-lists-workspace.tsx`
- `src/components/ui/tabs.tsx` (shadow class only)

## Tests Performed

- `npm run typecheck` — passed.
- `npm run lint` — passed.
- `npx vitest run` — 22 files, 131 tests passed (including 13 mobile scanning/QR/config tests, 3 analytics tests, existing inventory/import/scanning/Sift tests).
- `npm run build` — passed (Next.js 16.5.3 production build, 47 routes).
- Authenticated production browser checks at `http://127.0.0.1:3100`:
  - Dashboard (dark + light), Analytics, Scan & Sift, Inventory empty onboarding, Scanning empty state, Settings config readiness, mobile scanner invalid-session state.
  - Verified all dashboard/workspace routes return HTTP 200 with no error fallback markers while authenticated (`/dashboard`, `/reports`, `/sift`, `/scanning`, `/inventory`, `/locations`, `/listings`, `/orders`, `/pick-lists`, `/repricing`, `/marketplaces`, `/settings`).
  - Checked mobile viewport (390px): document scroll width 375px, no horizontal overflow.
  - Dark and light themes rendered; settings shows `Configuration Required` for QR because `.env.local` still uses localhost.
  - Mobile scanner invalid token renders `Session Expired` with Try Again recovery.
  - Reloaded the rebuilt dashboard after the theme hydration fix with a clean browser console (no React hydration errors).

## Remaining Limitations / Unverified

- No public HTTPS tunnel/preview URL or physical iPhone/Android device was available. Live QR pairing, camera permission prompts, consecutive captures, actual image upload, and realtime desktop sync were **not** device-tested. They are covered by automated validation/unit tests only.
- `.env.local` remains on `http://localhost:3000`; the UI intentionally reports `Configuration Required` until `NEXT_PUBLIC_MOBILE_APP_URL` or `NEXT_PUBLIC_APP_URL` is set to a public HTTPS origin and the app is rebuilt/restarted.
- The available authenticated test workspace has no inventory, orders, sessions, or Sift rules. Populated analytics charts, inventory table/saved views/inline edit, scanning QR/session cards, and Sift rule reordering were not exercised against real records in the browser; empty states and server rendering were verified, and logic is covered by typecheck/tests. Test with a populated workspace and a real phone before relying on live scanning.
- Saved inventory views are stored per browser/workspace in localStorage (not synced across devices).
- Currency filtering/valuation is presented per recorded currency without exchange-rate conversion.
