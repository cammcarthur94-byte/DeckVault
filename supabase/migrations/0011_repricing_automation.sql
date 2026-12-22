-- DeckLedger Migration 0011: Marketplace-aware repricing automation
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI

-- 1. Expand repricing_rules with marketplace scope, conditions, strategies,
--    scheduling, confidence, and approval controls.
alter table public.repricing_rules
  add column if not exists priority integer not null default 100,
  add column if not exists connection_id uuid references public.marketplace_connections(id) on delete set null,
  add column if not exists set_name text,
  add column if not exists rarity text,
  add column if not exists finish text,
  add column if not exists condition text,
  add column if not exists language text,
  add column if not exists min_market_value numeric(12, 2),
  add column if not exists max_market_value numeric(12, 2),
  add column if not exists min_quantity integer,
  add column if not exists max_quantity integer,
  add column if not exists min_age_days integer,
  add column if not exists max_age_days integer,
  add column if not exists listing_status text,
  add column if not exists fixed_price numeric(12, 2),
  add column if not exists target_margin_pct numeric(6, 2),
  add column if not exists inventory_threshold integer,
  add column if not exists inventory_discount_pct numeric(6, 2),
  add column if not exists age_step_days integer,
  add column if not exists age_markdown_pct numeric(6, 2),
  add column if not exists min_confidence numeric(5, 2),
  add column if not exists auto_approval_threshold_pct numeric(6, 2),
  add column if not exists frequency_minutes integer not null default 60,
  add column if not exists price_source text,
  add column if not exists notes text;

alter table public.repricing_rules
  drop constraint if exists repricing_rules_strategy_check;

alter table public.repricing_rules
  add constraint repricing_rules_strategy_check check (
    strategy in (
      'match_market',
      'percent_above',
      'percent_below',
      'fixed_above',
      'fixed_below',
      'target_profit',
      'inventory_based',
      'age_based',
      'fixed_price',
      'lowest_competitor',
      'competitive_average'
    )
  );

create index if not exists idx_repricing_rules_business_priority
  on public.repricing_rules(business_id, is_active, priority asc);

-- 2. Expand audit logs with marketplace, costs, profit, and API result data.
alter table public.repricing_logs
  add column if not exists connection_id uuid references public.marketplace_connections(id) on delete set null,
  add column if not exists provider text,
  add column if not exists strategy text,
  add column if not exists currency text,
  add column if not exists estimated_fees numeric(12, 2),
  add column if not exists estimated_profit numeric(12, 2),
  add column if not exists estimated_margin_pct numeric(8, 2),
  add column if not exists market_price_source text,
  add column if not exists market_price_retrieved_at timestamptz,
  add column if not exists approval_status text,
  add column if not exists api_result jsonb not null default '{}'::jsonb,
  add column if not exists note text,
  add column if not exists reverted_from_log_id uuid references public.repricing_logs(id) on delete set null,
  add column if not exists approved_at timestamptz;

alter table public.repricing_logs
  drop constraint if exists repricing_logs_status_check;

alter table public.repricing_logs
  add constraint repricing_logs_status_check check (
    status in ('pending_approval', 'applied', 'rejected', 'blocked_safeguard', 'failed')
  );

create index if not exists idx_repricing_logs_business_created
  on public.repricing_logs(business_id, created_at desc);

create index if not exists idx_repricing_logs_listing
  on public.repricing_logs(listing_id, created_at desc);

-- 3. Per-business repricing settings, including emergency pause and defaults.
create table if not exists public.repricing_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  auto_repricing_paused boolean not null default false,
  default_mode text not null default 'manual' check (default_mode in ('manual', 'automatic')),
  default_min_profit_margin numeric(6, 2) not null default 15,
  default_max_percent_change numeric(6, 2) not null default 20,
  default_stale_price_hours integer not null default 48,
  default_auto_approval_threshold_pct numeric(6, 2),
  default_seller_shipping_cost numeric(12, 2) not null default 0,
  default_min_confidence numeric(5, 2) not null default 80,
  default_frequency_minutes integer not null default 60,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.repricing_settings enable row level security;

drop policy if exists "repricing_settings_tenant_select" on public.repricing_settings;
create policy "repricing_settings_tenant_select" on public.repricing_settings
  for select using (public.is_business_member(business_id));

drop policy if exists "repricing_settings_tenant_insert" on public.repricing_settings;
create policy "repricing_settings_tenant_insert" on public.repricing_settings
  for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));

drop policy if exists "repricing_settings_tenant_update" on public.repricing_settings;
create policy "repricing_settings_tenant_update" on public.repricing_settings
  for update using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));

drop policy if exists "repricing_settings_tenant_delete" on public.repricing_settings;
create policy "repricing_settings_tenant_delete" on public.repricing_settings
  for delete using (public.has_business_role(business_id, array['owner', 'admin']));
