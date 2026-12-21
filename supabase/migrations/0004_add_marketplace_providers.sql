-- Migration 0004: Add Square, Wix, and WooCommerce marketplace providers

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
      'square',
      'wix',
      'woocommerce',
      'custom_csv'
    )
  );
