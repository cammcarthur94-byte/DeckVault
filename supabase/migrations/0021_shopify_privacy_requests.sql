-- DeckLedger Migration 0021: Shopify customer data request delivery
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.
--
-- Shopify's mandatory customers/data_request webhook asks the app to give the
-- merchant the data it holds for a customer. DeckLedger stores each request
-- and the matched order data here so the merchant (owner/admin) can view and
-- download it from Settings > Privacy Requests. After the merchant marks the
-- request handled, the customer email and order data payload are cleared.

create table if not exists public.shopify_privacy_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid references public.marketplace_connections(id) on delete set null,
  shop_domain text not null,
  request_type text not null default 'customers/data_request',
  shopify_data_request_id text,
  shopify_customer_id text,
  customer_email text,
  order_references jsonb not null default '[]'::jsonb,
  order_data jsonb not null default '[]'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'handled')),
  requested_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_shopify_privacy_requests_business
  on public.shopify_privacy_requests(business_id, status, requested_at desc);

create unique index if not exists idx_shopify_privacy_requests_data_request
  on public.shopify_privacy_requests(business_id, shopify_data_request_id)
  where shopify_data_request_id is not null;

drop trigger if exists set_updated_at on public.shopify_privacy_requests;
create trigger set_updated_at
  before update on public.shopify_privacy_requests
  for each row execute function public.update_updated_at_column();

alter table public.shopify_privacy_requests enable row level security;

drop policy if exists "shopify_privacy_requests_admin_select" on public.shopify_privacy_requests;
create policy "shopify_privacy_requests_admin_select"
  on public.shopify_privacy_requests
  for select
  using (public.has_business_role(business_id, array['owner', 'admin']));

drop policy if exists "shopify_privacy_requests_admin_update" on public.shopify_privacy_requests;
create policy "shopify_privacy_requests_admin_update"
  on public.shopify_privacy_requests
  for update
  using (public.has_business_role(business_id, array['owner', 'admin']))
  with check (public.has_business_role(business_id, array['owner', 'admin']));
