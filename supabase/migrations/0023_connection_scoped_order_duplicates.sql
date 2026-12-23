-- DeckLedger Migration 0023: Connection-scoped order duplicate prevention.
-- An external order ID is unique per marketplace connection, not across all
-- connections of the same provider. Legacy rows without connection_id stay
-- unique per business/marketplace/external order ID.
--
-- Idempotent and forward-safe.

alter table public.orders
  drop constraint if exists orders_business_id_marketplace_external_order_id_key;

create unique index if not exists idx_orders_connection_external_unique
  on public.orders (
    business_id,
    marketplace,
    coalesce(connection_id::text, 'legacy'),
    external_order_id
  );
