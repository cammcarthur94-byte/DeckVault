-- DeckLedger: AI-Powered TCG Inventory, Scanning & Marketplace Management Platform
-- Migration 0001: Multi-tenant core schema, domain tables, indexes, triggers, and RLS

create extension if not exists "pgcrypto";

-- ============================================================================
-- HELPER FUNCTIONS
-- ============================================================================

create or replace function public.update_updated_at_column()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================================
-- TENANCY & AUTH TABLES
-- ============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  active_business_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2),
  slug text not null unique,
  base_currency text not null default 'USD' check (char_length(base_currency) = 3),
  timezone text not null default 'UTC',
  sku_prefix text not null default 'DL',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add constraint profiles_active_business_fkey
  foreign key (active_business_id) references public.businesses(id) on delete set null;

create table if not exists public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'admin', 'staff', 'viewer')),
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create index if not exists idx_business_members_user on public.business_members(user_id);
create index if not exists idx_business_members_business on public.business_members(business_id);

-- Security-definer membership helpers for RLS
create or replace function public.is_business_member(target_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.business_members
    where business_id = target_business_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.has_business_role(target_business_id uuid, allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.business_members
    where business_id = target_business_id
      and user_id = auth.uid()
      and role = any(allowed_roles)
  );
$$;

-- Auto-create profile on auth.users insert
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Atomic business creation RPC (avoids RLS bootstrap deadlock)
create or replace function public.create_business_with_owner(
  p_name text,
  p_slug text,
  p_currency text default 'USD',
  p_timezone text default 'UTC'
)
returns public.businesses
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_business public.businesses;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  insert into public.businesses (name, slug, base_currency, timezone, created_by)
  values (trim(p_name), lower(trim(p_slug)), upper(trim(p_currency)), trim(p_timezone), v_user_id)
  returning * into v_business;

  insert into public.business_members (business_id, user_id, role)
  values (v_business.id, v_user_id, 'owner');

  update public.profiles
  set active_business_id = v_business.id,
      updated_at = now()
  where id = v_user_id;

  return v_business;
end;
$$;

-- ============================================================================
-- CANONICAL GAMES, CATALOG & MARKET PRICING
-- ============================================================================

create table if not exists public.games (
  slug text primary key,
  name text not null,
  category text not null check (category in ('tcg', 'sports')),
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

insert into public.games (slug, name, category, sort_order) values
  ('pokemon', 'Pokémon', 'tcg', 10),
  ('mtg', 'Magic: The Gathering', 'tcg', 20),
  ('yugioh', 'Yu-Gi-Oh!', 'tcg', 30),
  ('riftbound', 'Riftbound', 'tcg', 40),
  ('lorcana', 'Disney Lorcana', 'tcg', 50),
  ('one-piece', 'One Piece', 'tcg', 60),
  ('naruto', 'Naruto', 'tcg', 70),
  ('star-wars-unlimited', 'Star Wars: Unlimited', 'tcg', 80),
  ('flesh-and-blood', 'Flesh and Blood', 'tcg', 90),
  ('digimon', 'Digimon', 'tcg', 100),
  ('dragon-ball-super', 'Dragon Ball Super', 'tcg', 110),
  ('sports', 'Sports Cards', 'sports', 120)
on conflict (slug) do nothing;

create table if not exists public.card_catalog (
  id uuid primary key default gen_random_uuid(),
  game_slug text not null references public.games(slug),
  external_provider text not null,
  external_id text not null,
  card_name text not null,
  set_name text not null,
  set_code text,
  set_symbol_url text,
  card_number text,
  rarity text,
  rarity_symbol text,
  language text not null default 'en',
  printing text,
  finish text,
  edition text,
  image_url text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (game_slug, external_provider, external_id)
);

create index if not exists idx_card_catalog_game_name on public.card_catalog(game_slug, card_name);
create index if not exists idx_card_catalog_set_number on public.card_catalog(game_slug, set_code, card_number);

create table if not exists public.market_prices (
  id uuid primary key default gen_random_uuid(),
  card_catalog_id uuid not null references public.card_catalog(id) on delete cascade,
  printing text not null default 'normal',
  finish text not null default 'non-foil',
  condition text not null default 'near_mint',
  language text not null default 'en',
  currency text not null default 'USD',
  price_source text not null,
  market_value numeric(12, 2) not null check (market_value >= 0),
  retrieved_at timestamptz not null default now()
);

create index if not exists idx_market_prices_lookup
  on public.market_prices(card_catalog_id, finish, condition, retrieved_at desc);

-- ============================================================================
-- MODULE 1: AI CARD SCANNING
-- ============================================================================

create table if not exists public.scan_sessions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  name text not null,
  status text not null default 'active' check (status in ('active', 'paused', 'processing', 'completed', 'canceled')),
  qr_token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  total_items integer not null default 0,
  processed_items integer not null default 0,
  needs_review_items integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scan_sessions_business on public.scan_sessions(business_id, created_at desc);

create table if not exists public.scan_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  session_id uuid not null references public.scan_sessions(id) on delete cascade,
  source_type text not null check (source_type in ('mobile_qr', 'mobile_upload', 'desktop_upload')),
  front_image_path text not null,
  back_image_path text,
  status text not null default 'queued' check (
    status in ('queued', 'processing', 'matched', 'needs_review', 'failed', 'added_to_inventory')
  ),
  matched_catalog_id uuid references public.card_catalog(id) on delete set null,
  confidence_score numeric(5, 4) check (confidence_score >= 0 and confidence_score <= 1),
  condition_estimate text check (
    condition_estimate in ('near_mint', 'lightly_played', 'moderately_played', 'heavily_played', 'damaged', 'review_required')
  ),
  condition_override text check (
    condition_override in ('near_mint', 'lightly_played', 'moderately_played', 'heavily_played', 'damaged')
  ),
  market_price_snapshot numeric(12, 2),
  currency text,
  price_source text,
  price_retrieved_at timestamptz,
  ocr_raw jsonb,
  vision_raw jsonb,
  error_message text,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, idempotency_key)
);

create index if not exists idx_scan_items_session on public.scan_items(session_id, status);
create index if not exists idx_scan_items_business_status on public.scan_items(business_id, status);

create table if not exists public.scan_candidates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  scan_item_id uuid not null references public.scan_items(id) on delete cascade,
  card_catalog_id uuid not null references public.card_catalog(id) on delete cascade,
  rank integer not null check (rank between 1 and 5),
  confidence_score numeric(5, 4) not null check (confidence_score >= 0 and confidence_score <= 1),
  distinguishing_notes text,
  created_at timestamptz not null default now(),
  unique (scan_item_id, rank)
);

-- ============================================================================
-- MODULE 2: SCAN & SIFT
-- ============================================================================

create table if not exists public.sift_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  description text,
  is_active boolean not null default true,
  is_template boolean not null default false,
  priority integer not null default 100,
  logic_operator text not null default 'AND' check (logic_operator in ('AND', 'OR')),
  conditions jsonb not null default '[]'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sift_rules_business_priority on public.sift_rules(business_id, priority asc);

create table if not exists public.sift_evaluations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  scan_item_id uuid not null references public.scan_items(id) on delete cascade,
  rule_id uuid references public.sift_rules(id) on delete set null,
  outcome_action text not null,
  is_overridden boolean not null default false,
  override_action text,
  override_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- MODULE 3: INVENTORY MANAGEMENT & LOCATIONS
-- ============================================================================

create table if not exists public.inventory_locations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  parent_id uuid references public.inventory_locations(id) on delete restrict,
  name text not null,
  code text not null,
  location_type text not null default 'box' check (
    location_type in ('warehouse', 'shelf', 'box', 'row', 'position', 'binder', 'custom')
  ),
  path text not null,
  is_auto_generated boolean not null default false,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, code)
);

create index if not exists idx_inventory_locations_business on public.inventory_locations(business_id, is_archived);

create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  sku text not null,
  card_catalog_id uuid references public.card_catalog(id) on delete set null,
  card_name text not null,
  game_slug text not null references public.games(slug),
  set_name text,
  card_number text,
  printing text,
  language text not null default 'en',
  rarity text,
  finish text,
  condition text not null default 'near_mint' check (
    condition in ('near_mint', 'lightly_played', 'moderately_played', 'heavily_played', 'damaged')
  ),
  quantity integer not null default 0 check (quantity >= 0),
  reserved_quantity integer not null default 0 check (reserved_quantity >= 0 and reserved_quantity <= quantity),
  acquisition_cost numeric(12, 2),
  estimated_market_value numeric(12, 2),
  listing_price numeric(12, 2),
  currency text not null default 'USD',
  location_id uuid references public.inventory_locations(id) on delete set null,
  listing_status text not null default 'unlisted' check (
    listing_status in ('unlisted', 'draft', 'listed', 'partially_listed', 'sold_out', 'excluded')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, sku)
);

create index if not exists idx_inventory_items_business_game on public.inventory_items(business_id, game_slug);
create index if not exists idx_inventory_items_business_location on public.inventory_items(business_id, location_id);
create index if not exists idx_inventory_items_business_status on public.inventory_items(business_id, listing_status);

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete cascade,
  from_location_id uuid references public.inventory_locations(id) on delete set null,
  to_location_id uuid references public.inventory_locations(id) on delete set null,
  quantity_delta integer not null,
  movement_type text not null check (
    movement_type in ('scan_in', 'csv_import', 'manual_adjustment', 'location_move', 'order_reserve', 'order_fulfill', 'order_cancel')
  ),
  reference_type text,
  reference_id uuid,
  notes text,
  performed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_movements_item on public.inventory_movements(inventory_item_id, created_at desc);

-- ============================================================================
-- MODULE 4: MARKETPLACE INTEGRATIONS
-- ============================================================================

create table if not exists public.marketplace_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (
    provider in ('ebay', 'tcgplayer', 'shopify', 'whatnot', 'mana_pool', 'misprint', 'custom_csv')
  ),
  region text not null default 'US',
  status text not null default 'disconnected' check (
    status in ('disconnected', 'connected', 'error', 'csv_only')
  ),
  account_identifier text,
  capabilities jsonb not null default '{}'::jsonb,
  policies jsonb not null default '{}'::jsonb,
  encrypted_credentials_ref text,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, provider, region)
);

create table if not exists public.marketplace_listings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.marketplace_connections(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete cascade,
  external_listing_id text,
  sku text not null,
  title text not null,
  listing_price numeric(12, 2) not null check (listing_price >= 0),
  currency text not null default 'USD',
  quantity integer not null default 0 check (quantity >= 0),
  status text not null default 'draft' check (
    status in ('draft', 'publishing', 'active', 'ended', 'error')
  ),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_marketplace_listings_business_status on public.marketplace_listings(business_id, status);

-- ============================================================================
-- MODULE 5: ORDERS & PICK LISTS
-- ============================================================================

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid references public.marketplace_connections(id) on delete set null,
  marketplace text not null,
  external_order_id text not null,
  order_date timestamptz not null,
  customer_reference text,
  total_value numeric(12, 2) not null check (total_value >= 0),
  currency text not null default 'USD',
  order_status text not null default 'new' check (
    order_status in ('new', 'awaiting_fulfillment', 'picking', 'packed', 'shipped', 'completed', 'canceled', 'exception')
  ),
  fulfillment_status text not null default 'unfulfilled' check (
    fulfillment_status in ('unfulfilled', 'picking', 'packed', 'shipped', 'delivered', 'canceled')
  ),
  raw_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, marketplace, external_order_id)
);

create index if not exists idx_orders_business_status on public.orders(business_id, order_status, order_date desc);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  inventory_item_id uuid references public.inventory_items(id) on delete set null,
  sku text,
  card_name text not null,
  card_number text,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  location_snapshot text,
  created_at timestamptz not null default now()
);

create table if not exists public.pick_lists (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  list_type text not null default 'batch' check (list_type in ('individual', 'batch')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'completed')),
  created_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pick_list_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  pick_list_id uuid not null references public.pick_lists(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id uuid not null references public.order_items(id) on delete cascade,
  inventory_item_id uuid references public.inventory_items(id) on delete set null,
  location_path text,
  quantity_required integer not null check (quantity_required > 0),
  quantity_picked integer not null default 0 check (quantity_picked >= 0),
  is_picked boolean not null default false,
  picked_by uuid references auth.users(id) on delete set null,
  picked_at timestamptz
);

-- ============================================================================
-- MODULE 6: REPRICING
-- ============================================================================

create table if not exists public.repricing_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  is_active boolean not null default true,
  mode text not null default 'manual' check (mode in ('manual', 'automatic')),
  strategy text not null check (
    strategy in ('match_market', 'percent_above', 'percent_below', 'fixed_above', 'fixed_below')
  ),
  adjustment_value numeric(12, 4) not null default 0,
  min_price numeric(12, 2),
  max_price numeric(12, 2),
  min_profit_margin numeric(6, 2),
  max_percent_change numeric(6, 2) not null default 20,
  stale_price_hours integer not null default 48,
  game_slug text references public.games(slug),
  marketplace text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.repricing_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete cascade,
  listing_id uuid references public.marketplace_listings(id) on delete set null,
  rule_id uuid references public.repricing_rules(id) on delete set null,
  previous_price numeric(12, 2),
  proposed_price numeric(12, 2),
  applied_price numeric(12, 2),
  market_price_snapshot numeric(12, 2),
  status text not null check (
    status in ('pending_approval', 'applied', 'rejected', 'blocked_safeguard')
  ),
  block_reason text,
  approved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- MODULE 9: BACKGROUND JOBS
-- ============================================================================

create table if not exists public.background_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  job_type text not null,
  status text not null default 'queued' check (
    status in ('queued', 'running', 'completed', 'failed', 'canceled')
  ),
  payload jsonb not null default '{}'::jsonb,
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  run_after timestamptz not null default now(),
  last_error text,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, idempotency_key)
);

create index if not exists idx_background_jobs_queue
  on public.background_jobs(status, run_after asc);

-- ============================================================================
-- UPDATED_AT TRIGGERS
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'businesses', 'card_catalog', 'scan_sessions', 'scan_items',
    'sift_rules', 'inventory_locations', 'inventory_items', 'marketplace_connections',
    'marketplace_listings', 'orders', 'pick_lists', 'repricing_rules', 'background_jobs'
  ] loop
    execute format('drop trigger if exists set_updated_at on public.%I;', t);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.update_updated_at_column();', t);
  end loop;
end $$;

-- ============================================================================
-- ROW LEVEL SECURITY (TENANT ISOLATION)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
alter table public.games enable row level security;
alter table public.card_catalog enable row level security;
alter table public.market_prices enable row level security;
alter table public.scan_sessions enable row level security;
alter table public.scan_items enable row level security;
alter table public.scan_candidates enable row level security;
alter table public.sift_rules enable row level security;
alter table public.sift_evaluations enable row level security;
alter table public.inventory_locations enable row level security;
alter table public.inventory_items enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.marketplace_connections enable row level security;
alter table public.marketplace_listings enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.pick_lists enable row level security;
alter table public.pick_list_items enable row level security;
alter table public.repricing_rules enable row level security;
alter table public.repricing_logs enable row level security;
alter table public.background_jobs enable row level security;

-- Profiles: users read/update only their own profile
create policy "profiles_select_own" on public.profiles
  for select using (id = auth.uid());
create policy "profiles_update_own" on public.profiles
  for update using (id = auth.uid());

-- Businesses: members can view; owners/admins can update
create policy "businesses_select_member" on public.businesses
  for select using (public.is_business_member(id));
create policy "businesses_update_admin" on public.businesses
  for update using (public.has_business_role(id, array['owner', 'admin']));

-- Business members: members can view peers; owners/admins can manage
create policy "business_members_select_member" on public.business_members
  for select using (public.is_business_member(business_id));
create policy "business_members_manage_admin" on public.business_members
  for all using (public.has_business_role(business_id, array['owner', 'admin']));

-- Reference catalog tables: readable by authenticated users
create policy "games_select_authenticated" on public.games
  for select to authenticated using (true);
create policy "card_catalog_select_authenticated" on public.card_catalog
  for select to authenticated using (true);
create policy "market_prices_select_authenticated" on public.market_prices
  for select to authenticated using (true);

-- Tenant-scoped tables: strict business_id isolation
do $$
declare
  t text;
begin
  foreach t in array array[
    'scan_sessions', 'scan_items', 'scan_candidates',
    'sift_rules', 'sift_evaluations',
    'inventory_locations', 'inventory_items', 'inventory_movements',
    'marketplace_connections', 'marketplace_listings',
    'orders', 'order_items', 'pick_lists', 'pick_list_items',
    'repricing_rules', 'repricing_logs', 'background_jobs'
  ] loop
    execute format('create policy "%s_tenant_select" on public.%I for select using (public.is_business_member(business_id));', t, t);
    execute format('create policy "%s_tenant_insert" on public.%I for insert with check (public.has_business_role(business_id, array[''owner'', ''admin'', ''staff'']));', t, t);
    execute format('create policy "%s_tenant_update" on public.%I for update using (public.has_business_role(business_id, array[''owner'', ''admin'', ''staff'']));', t, t);
    execute format('create policy "%s_tenant_delete" on public.%I for delete using (public.has_business_role(business_id, array[''owner'', ''admin'']));', t, t);
  end loop;
end $$;
