-- DeckLedger Migration 0038: Add Cardmarket as a CSV-only channel
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI

alter table public.marketplace_connections
  drop constraint if exists marketplace_connections_provider_check;

alter table public.marketplace_connections
  add constraint marketplace_connections_provider_check
  check (
    provider in (
      'ebay',
      'tcgplayer',
      'shopify',
      'whatnot',
      'mana_pool',
      'misprint',
      'cardmarket',
      'square',
      'wix',
      'woocommerce',
      'custom_csv'
    )
  );
