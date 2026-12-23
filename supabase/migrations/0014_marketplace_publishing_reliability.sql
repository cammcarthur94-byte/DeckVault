-- DeckLedger Migration 0014: Marketplace publishing and sync reliability
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.
--
-- 1. Create marketplace_sync_jobs with tenant RLS, indexes, timestamps, and a
--    unique running job per connection so concurrent sync requests are safe.
-- 2. Create marketplace_publish_claims with persistent idempotency keys and
--    one active claim per listing target.

-- ============================================================================
-- 1. MARKETPLACE SYNC JOBS
-- ============================================================================
create table if not exists public.marketplace_sync_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.marketplace_connections(id) on delete cascade,
  provider text not null,
  job_type text not null check (char_length(trim(job_type)) > 0),
  status text not null default 'queued' check (
    status in ('queued', 'running', 'completed', 'failed', 'cancelled', 'stale')
  ),
  idempotency_key text,
  attempts integer not null default 0 check (attempts >= 0),
  summary jsonb not null default '{}'::jsonb,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_marketplace_sync_jobs_conn
  on public.marketplace_sync_jobs(business_id, connection_id, created_at desc);
create index if not exists idx_marketplace_sync_jobs_stale
  on public.marketplace_sync_jobs(status, started_at)
  where status = 'running';
create unique index if not exists idx_marketplace_sync_jobs_one_running
  on public.marketplace_sync_jobs(business_id, connection_id)
  where status = 'running';
create unique index if not exists idx_marketplace_sync_jobs_idempotency
  on public.marketplace_sync_jobs(business_id, idempotency_key)
  where idempotency_key is not null;

drop trigger if exists set_updated_at on public.marketplace_sync_jobs;
create trigger set_updated_at before update on public.marketplace_sync_jobs
  for each row execute function public.update_updated_at_column();

alter table public.marketplace_sync_jobs enable row level security;

drop policy if exists "marketplace_sync_jobs_tenant_select" on public.marketplace_sync_jobs;
create policy "marketplace_sync_jobs_tenant_select" on public.marketplace_sync_jobs
  for select using (public.is_business_member(business_id));
drop policy if exists "marketplace_sync_jobs_tenant_insert" on public.marketplace_sync_jobs;
create policy "marketplace_sync_jobs_tenant_insert" on public.marketplace_sync_jobs
  for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "marketplace_sync_jobs_tenant_update" on public.marketplace_sync_jobs;
create policy "marketplace_sync_jobs_tenant_update" on public.marketplace_sync_jobs
  for update using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "marketplace_sync_jobs_tenant_delete" on public.marketplace_sync_jobs;
create policy "marketplace_sync_jobs_tenant_delete" on public.marketplace_sync_jobs
  for delete using (public.has_business_role(business_id, array['owner', 'admin']));

-- ============================================================================
-- 2. MARKETPLACE PUBLISH CLAIMS
-- ============================================================================
create table if not exists public.marketplace_publish_claims (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.marketplace_connections(id) on delete cascade,
  provider text not null,
  marketplace_id text not null,
  inventory_item_id uuid references public.inventory_items(id) on delete cascade,
  listing_id uuid references public.marketplace_listings(id) on delete set null,
  sku text not null default '',
  idempotency_key text not null,
  status text not null default 'claimed' check (
    status in ('claimed', 'completed', 'failed', 'released')
  ),
  attempts integer not null default 1 check (attempts >= 0),
  external_offer_id text,
  external_listing_id text,
  lease_expires_at timestamptz not null default (now() + interval '2 minutes'),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, idempotency_key),
  check (listing_id is not null or inventory_item_id is not null)
);

create index if not exists idx_marketplace_publish_claims_conn
  on public.marketplace_publish_claims(business_id, connection_id, status);
create index if not exists idx_marketplace_publish_claims_item
  on public.marketplace_publish_claims(business_id, inventory_item_id)
  where inventory_item_id is not null;
create index if not exists idx_marketplace_publish_claims_lease
  on public.marketplace_publish_claims(status, lease_expires_at);

-- Only one active claim per publish target. Completed and failed claims stay
-- in the table so retries keep their persistent idempotency key and external
-- offer/listing IDs.
create unique index if not exists idx_marketplace_publish_claims_active_target
  on public.marketplace_publish_claims (
    business_id,
    provider,
    connection_id,
    marketplace_id,
    (
      case
        when listing_id is not null then 'listing:' || listing_id::text
        else 'item:' || inventory_item_id::text
      end
    )
  )
  where status = 'claimed';

drop trigger if exists set_updated_at on public.marketplace_publish_claims;
create trigger set_updated_at before update on public.marketplace_publish_claims
  for each row execute function public.update_updated_at_column();

alter table public.marketplace_publish_claims enable row level security;

drop policy if exists "marketplace_publish_claims_tenant_select" on public.marketplace_publish_claims;
create policy "marketplace_publish_claims_tenant_select" on public.marketplace_publish_claims
  for select using (public.is_business_member(business_id));
drop policy if exists "marketplace_publish_claims_tenant_insert" on public.marketplace_publish_claims;
create policy "marketplace_publish_claims_tenant_insert" on public.marketplace_publish_claims
  for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "marketplace_publish_claims_tenant_update" on public.marketplace_publish_claims;
create policy "marketplace_publish_claims_tenant_update" on public.marketplace_publish_claims
  for update using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "marketplace_publish_claims_tenant_delete" on public.marketplace_publish_claims;
create policy "marketplace_publish_claims_tenant_delete" on public.marketplace_publish_claims
  for delete using (public.has_business_role(business_id, array['owner', 'admin']));
