-- DeckLedger Migration 0003: Marketplace Integrations (eBay & Shopify Foundation)
-- Adds encrypted credential storage, eBay business policy cache, reusable DeckLedger
-- selling profiles, synchronization audit logs, and idempotent order/listing fields.

-- ============================================================================
-- 1. EXTEND MARKETPLACE_CONNECTIONS FOR MULTI-MARKETPLACE & MULTI-STORE
-- ============================================================================

alter table public.marketplace_connections
  add column if not exists account_key text not null default 'default',
  add column if not exists shop_domain text,
  add column if not exists environment text not null default 'sandbox' check (environment in ('sandbox', 'production')),
  add column if not exists currency text not null default 'USD',
  add column if not exists enabled_marketplaces text[] not null default array[]::text[],
  add column if not exists settings jsonb not null default '{}'::jsonb,
  add column if not exists token_expires_at timestamptz,
  add column if not exists auth_error text;

-- Backfill account_key from existing rows so unique constraint is safe
update public.marketplace_connections
set account_key = coalesce(nullif(trim(shop_domain), ''), lower(region), 'default')
where account_key = 'default' and (shop_domain is not null or region is not null);

-- Replace old (business_id, provider, region) unique constraint with (business_id, provider, account_key)
alter table public.marketplace_connections
  drop constraint if exists marketplace_connections_business_id_provider_region_key;

create unique index if not exists idx_marketplace_connections_account
  on public.marketplace_connections(business_id, provider, account_key);

-- ============================================================================
-- 2. ENCRYPTED MARKETPLACE CREDENTIALS (SERVER-SIDE ONLY)
-- ============================================================================

create table if not exists public.marketplace_credentials (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null unique references public.marketplace_connections(id) on delete cascade,
  provider text not null,
  encrypted_access_token text not null,
  encrypted_refresh_token text,
  token_type text not null default 'Bearer',
  scopes text[] not null default array[]::text[],
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  key_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_marketplace_credentials_business
  on public.marketplace_credentials(business_id, connection_id);

-- ============================================================================
-- 3. EBAY BUSINESS POLICIES CACHE (OFFICIAL ACCOUNT API)
-- ============================================================================

create table if not exists public.ebay_business_policies (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.marketplace_connections(id) on delete cascade,
  marketplace_id text not null,
  policy_type text not null check (policy_type in ('fulfillment', 'return', 'payment')),
  policy_id text not null,
  name text not null,
  description text,
  category_types jsonb not null default '[]'::jsonb,
  policy_details jsonb not null default '{}'::jsonb,
  raw_payload jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, marketplace_id, policy_type, policy_id)
);

create index if not exists idx_ebay_policies_lookup
  on public.ebay_business_policies(business_id, connection_id, marketplace_id, policy_type);

-- ============================================================================
-- 4. DECKLEDGER EBAY SELLING PROFILES (REUSABLE PRESETS)
-- ============================================================================

create table if not exists public.ebay_selling_profiles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.marketplace_connections(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  marketplace_id text not null,
  fulfillment_policy_id text not null,
  return_policy_id text not null,
  payment_policy_id text not null,
  inventory_location_id uuid references public.inventory_locations(id) on delete set null,
  merchant_location_key text,
  listing_category_id text not null default '183454',
  pricing_strategy text not null default 'use_listing_price' check (
    pricing_strategy in (
      'use_listing_price',
      'match_market',
      'percent_above',
      'percent_below',
      'fixed_above',
      'fixed_below'
    )
  ),
  pricing_adjustment numeric(12, 4) not null default 0,
  floor_price numeric(12, 2),
  default_game_slug text references public.games(slug),
  default_inventory_category text,
  default_listing_type text not null default 'fixed_price' check (
    default_listing_type in ('fixed_price', 'auction')
  ),
  is_default boolean not null default false,
  is_archived boolean not null default false,
  listing_preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ebay_selling_profiles_business
  on public.ebay_selling_profiles(business_id, connection_id, is_archived);

-- ============================================================================
-- 5. MARKETPLACE SYNC LOGS & DIAGNOSTICS
-- ============================================================================

create table if not exists public.marketplace_sync_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.marketplace_connections(id) on delete cascade,
  provider text not null,
  sync_type text not null check (
    sync_type in ('oauth_verify', 'policies', 'locations', 'listings', 'inventory', 'orders', 'health_check', 'reconcile')
  ),
  status text not null check (status in ('running', 'completed', 'partial', 'failed')),
  items_processed integer not null default 0,
  items_failed integer not null default 0,
  error_message text,
  details jsonb not null default '{}'::jsonb,
  idempotency_key text,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists idx_marketplace_sync_logs_conn
  on public.marketplace_sync_logs(business_id, connection_id, started_at desc);

-- ============================================================================
-- 6. EXTEND MARKETPLACE_LISTINGS & ORDERS FOR IDEMPOTENT LIVE SYNC
-- ============================================================================

alter table public.marketplace_listings
  add column if not exists marketplace_id text,
  add column if not exists external_offer_id text,
  add column if not exists external_product_id text,
  add column if not exists external_variant_id text,
  add column if not exists selling_profile_id uuid references public.ebay_selling_profiles(id) on delete set null,
  add column if not exists applied_policies jsonb not null default '{}'::jsonb,
  add column if not exists validation_errors jsonb not null default '[]'::jsonb,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

create unique index if not exists idx_marketplace_listings_active_sku
  on public.marketplace_listings(connection_id, coalesce(marketplace_id, 'default'), sku)
  where status <> 'ended';

alter table public.orders
  add column if not exists seller_account text,
  add column if not exists external_event_id text,
  add column if not exists stock_deducted boolean not null default false,
  add column if not exists stock_restored boolean not null default false;

-- ============================================================================
-- 7. TRIGGERS & ROW LEVEL SECURITY
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array[
    'marketplace_credentials',
    'ebay_business_policies',
    'ebay_selling_profiles'
  ] loop
    execute format('drop trigger if exists set_updated_at on public.%I;', t);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.update_updated_at_column();', t);
  end loop;
end $$;

alter table public.marketplace_credentials enable row level security;
alter table public.ebay_business_policies enable row level security;
alter table public.ebay_selling_profiles enable row level security;
alter table public.marketplace_sync_logs enable row level security;

-- Credentials: strictly Admin/Owner within the same business (never viewer/staff)
drop policy if exists "marketplace_credentials_admin_all" on public.marketplace_credentials;
create policy "marketplace_credentials_admin_all" on public.marketplace_credentials
  for all
  using (public.has_business_role(business_id, array['owner', 'admin']))
  with check (public.has_business_role(business_id, array['owner', 'admin']));

-- Tenant-scoped policies for eBay policies, selling profiles, and sync logs
do $$
declare
  t text;
begin
  foreach t in array array[
    'ebay_business_policies',
    'ebay_selling_profiles',
    'marketplace_sync_logs'
  ] loop
    execute format('drop policy if exists "%s_tenant_select" on public.%I;', t, t);
    execute format('drop policy if exists "%s_tenant_insert" on public.%I;', t, t);
    execute format('drop policy if exists "%s_tenant_update" on public.%I;', t, t);
    execute format('drop policy if exists "%s_tenant_delete" on public.%I;', t, t);

    execute format('create policy "%s_tenant_select" on public.%I for select using (public.is_business_member(business_id));', t, t);
    execute format('create policy "%s_tenant_insert" on public.%I for insert with check (public.has_business_role(business_id, array[''owner'', ''admin'', ''staff'']));', t, t);
    execute format('create policy "%s_tenant_update" on public.%I for update using (public.has_business_role(business_id, array[''owner'', ''admin'', ''staff'']));', t, t);
    execute format('create policy "%s_tenant_delete" on public.%I for delete using (public.has_business_role(business_id, array[''owner'', ''admin'']));', t, t);
  end loop;
end $$;
