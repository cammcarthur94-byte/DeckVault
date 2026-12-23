-- DeckLedger Migration 0020: Shopify privacy data minimization
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.
--
-- Shopify order webhooks (REST) contain customer email, phone, name, billing
-- address, and shipping address. Older DeckLedger versions copied the full
-- payload into orders.raw_payload and stored an email/name in
-- orders.customer_reference. New rows store only a small whitelisted order
-- summary and a null customer_reference. This migration scrubs legacy rows.

update public.orders
   set customer_reference = null,
       raw_payload = null,
       updated_at = now()
 where marketplace = 'shopify'
   and (customer_reference is not null or raw_payload is not null);
