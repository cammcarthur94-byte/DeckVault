-- DeckLedger Migration 0017: Marketplace integration readiness
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.
--
-- Adds:
-- 1. Verified Shopify webhook registration snapshot and last successful
--    webhook delivery tracking.
-- 2. Last sync attempt and last successful sync timestamps for all accounts.
-- Existing tenant RLS policies on marketplace_connections cover these columns.

alter table public.marketplace_connections
  add column if not exists webhook_verified_at timestamptz,
  add column if not exists webhook_status jsonb not null default '{}'::jsonb,
  add column if not exists last_webhook_delivery_at timestamptz,
  add column if not exists last_webhook_topic text,
  add column if not exists last_sync_attempt_at timestamptz,
  add column if not exists last_successful_sync_at timestamptz;

comment on column public.marketplace_connections.webhook_verified_at is
  'Last time expected webhook subscriptions were verified against the provider API.';
comment on column public.marketplace_connections.webhook_status is
  'Verification snapshot: callback URL, required/registered/missing/mismatched topics, and errors.';
comment on column public.marketplace_connections.last_webhook_delivery_at is
  'Last successfully authenticated and processed webhook delivery.';
comment on column public.marketplace_connections.last_sync_attempt_at is
  'Last synchronization attempt, successful or failed.';
comment on column public.marketplace_connections.last_successful_sync_at is
  'Last synchronization that completed without errors.';
