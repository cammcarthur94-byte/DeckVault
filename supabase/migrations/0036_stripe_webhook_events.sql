-- DeckLedger Migration 0036: Stripe webhook event deduplication
-- Stores processed Stripe event IDs so retried webhook deliveries never apply
-- a plan change or scan credit grant twice.
-- Idempotent and forward-safe. Apply with: npx supabase db push

create table if not exists public.stripe_webhook_events (
  event_id text primary key,
  type text not null default 'unknown',
  processed_at timestamptz not null default now()
);

alter table public.stripe_webhook_events enable row level security;

revoke select, insert, update, delete, truncate
  on public.stripe_webhook_events
  from public, anon, authenticated;
grant all on public.stripe_webhook_events to service_role;
