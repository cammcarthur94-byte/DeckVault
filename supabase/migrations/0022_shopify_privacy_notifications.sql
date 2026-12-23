-- DeckLedger Migration 0022: Shopify privacy request merchant notification
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.

alter table public.shopify_privacy_requests
  add column if not exists notification_status text not null default 'not_attempted'
    check (notification_status in ('not_attempted', 'sent', 'not_configured', 'no_recipient', 'failed')),
  add column if not exists notification_channel text,
  add column if not exists notified_at timestamptz,
  add column if not exists notification_error text;
