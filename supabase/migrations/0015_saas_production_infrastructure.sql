-- DeckLedger Migration 0015: SaaS production infrastructure
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.
--
-- Adds:
-- 1. business_entitlements: secure plan/entitlement record per business.
-- 2. scan_usage_events + consume_scan_usage(): per-user and per-business
--    monthly scan tracking with idempotent retry handling and atomic quotas.
-- 3. api_rate_limits + consume_rate_limit(): atomic server-side rate limits.
-- 4. application_error_events: durable monitoring records for application,
--    marketplace API, and background job failures.

-- ============================================================================
-- 1. BUSINESS ENTITLEMENTS
-- ============================================================================
create table if not exists public.business_entitlements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  plan_key text not null default 'unconfigured' check (char_length(trim(plan_key)) > 0),
  plan_name text not null default 'No billing plan connected',
  status text not null default 'active' check (
    status in ('active', 'trialing', 'past_due', 'suspended', 'canceled')
  ),
  monthly_scan_quota integer check (monthly_scan_quota is null or monthly_scan_quota >= 0),
  max_connected_marketplaces integer check (
    max_connected_marketplaces is null or max_connected_marketplaces >= 0
  ),
  max_users integer check (max_users is null or max_users >= 0),
  billing_provider text,
  billing_customer_id text,
  billing_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists set_updated_at on public.business_entitlements;
create trigger set_updated_at before update on public.business_entitlements
  for each row execute function public.update_updated_at_column();

alter table public.business_entitlements enable row level security;

drop policy if exists "business_entitlements_tenant_select" on public.business_entitlements;
create policy "business_entitlements_tenant_select" on public.business_entitlements
  for select using (public.is_business_member(business_id));
drop policy if exists "business_entitlements_owner_insert" on public.business_entitlements;
create policy "business_entitlements_owner_insert" on public.business_entitlements
  for insert with check (public.has_business_role(business_id, array['owner', 'admin']));
drop policy if exists "business_entitlements_owner_update" on public.business_entitlements;
create policy "business_entitlements_owner_update" on public.business_entitlements
  for update using (public.has_business_role(business_id, array['owner', 'admin']));
drop policy if exists "business_entitlements_owner_delete" on public.business_entitlements;
create policy "business_entitlements_owner_delete" on public.business_entitlements
  for delete using (public.has_business_role(business_id, array['owner']));

-- ============================================================================
-- 2. SCAN USAGE EVENTS & QUOTA RPC
-- ============================================================================
create table if not exists public.scan_usage_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  session_id uuid references public.scan_sessions(id) on delete set null,
  scan_item_id uuid references public.scan_items(id) on delete set null,
  source_type text not null default 'unknown',
  idempotency_key text not null check (char_length(trim(idempotency_key)) > 0),
  quota_period_start date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, idempotency_key)
);

create index if not exists idx_scan_usage_events_business_period
  on public.scan_usage_events(business_id, quota_period_start);
create index if not exists idx_scan_usage_events_user_period
  on public.scan_usage_events(business_id, user_id, quota_period_start);
create index if not exists idx_scan_usage_events_item
  on public.scan_usage_events(scan_item_id)
  where scan_item_id is not null;

drop trigger if exists set_updated_at on public.scan_usage_events;
create trigger set_updated_at before update on public.scan_usage_events
  for each row execute function public.update_updated_at_column();

alter table public.scan_usage_events enable row level security;

drop policy if exists "scan_usage_events_tenant_select" on public.scan_usage_events;
create policy "scan_usage_events_tenant_select" on public.scan_usage_events
  for select using (public.is_business_member(business_id));
drop policy if exists "scan_usage_events_staff_insert" on public.scan_usage_events;
create policy "scan_usage_events_staff_insert" on public.scan_usage_events
  for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "scan_usage_events_owner_delete" on public.scan_usage_events;
create policy "scan_usage_events_owner_delete" on public.scan_usage_events
  for delete using (public.has_business_role(business_id, array['owner', 'admin']));

create or replace function public.consume_scan_usage(
  p_business_id uuid,
  p_user_id uuid,
  p_session_id uuid,
  p_scan_item_id uuid,
  p_source_type text,
  p_idempotency_key text,
  p_default_quota integer
)
returns table (
  allowed boolean,
  already_recorded boolean,
  used integer,
  quota integer,
  period_start date,
  resets_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period date;
  v_quota integer;
  v_used integer;
  v_existing uuid;
  v_resets_at timestamptz;
begin
  if auth.uid() is not null and not public.is_business_member(p_business_id) then
    raise exception 'Not a member of this business';
  end if;

  if p_idempotency_key is null or char_length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key is required';
  end if;

  v_period := (date_trunc('month', now() at time zone 'UTC'))::date;
  v_resets_at := ((v_period + interval '1 month')::timestamp at time zone 'UTC');

  -- Serialize quota checks for one business and month.
  perform pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || v_period::text));

  select be.monthly_scan_quota
    into v_quota
    from public.business_entitlements be
    where be.business_id = p_business_id;

  if not found then
    v_quota := p_default_quota;
  end if;

  select e.id
    into v_existing
    from public.scan_usage_events e
    where e.business_id = p_business_id
      and e.idempotency_key = p_idempotency_key;

  select count(*)::integer
    into v_used
    from public.scan_usage_events e
    where e.business_id = p_business_id
      and e.quota_period_start = v_period;

  if v_existing is not null then
    return query select true, true, v_used, v_quota, v_period, v_resets_at;
    return;
  end if;

  if v_quota is not null and v_used >= v_quota then
    return query select false, false, v_used, v_quota, v_period, v_resets_at;
    return;
  end if;

  insert into public.scan_usage_events (
    business_id,
    user_id,
    session_id,
    scan_item_id,
    source_type,
    idempotency_key,
    quota_period_start
  ) values (
    p_business_id,
    p_user_id,
    p_session_id,
    p_scan_item_id,
    coalesce(nullif(trim(p_source_type), ''), 'unknown'),
    p_idempotency_key,
    v_period
  );

  return query select true, false, v_used + 1, v_quota, v_period, v_resets_at;
end;
$$;

revoke all on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer) from public;
grant execute on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer) to authenticated;

-- ============================================================================
-- 3. API RATE LIMITS
-- ============================================================================
create table if not exists public.api_rate_limits (
  bucket_key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0 check (count >= 0),
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_api_rate_limits_expires
  on public.api_rate_limits(expires_at);

alter table public.api_rate_limits enable row level security;
-- No client policies: access through the security-definer RPC or service role.

create or replace function public.consume_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.api_rate_limits%rowtype;
begin
  if p_bucket_key is null or char_length(trim(p_bucket_key)) = 0 then
    raise exception 'bucket key is required';
  end if;
  if p_limit is null or p_limit < 1 or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'invalid rate limit parameters';
  end if;

  insert into public.api_rate_limits(bucket_key, window_start, count, expires_at, updated_at)
  values (p_bucket_key, v_now, 0, v_now + make_interval(secs => p_window_seconds), v_now)
  on conflict (bucket_key) do nothing;

  select * into v_row
    from public.api_rate_limits
    where bucket_key = p_bucket_key
    for update;

  if v_row.expires_at <= v_now then
    v_row.window_start := v_now;
    v_row.count := 0;
    v_row.expires_at := v_now + make_interval(secs => p_window_seconds);
  end if;

  if v_row.count >= p_limit then
    update public.api_rate_limits
      set window_start = v_row.window_start,
          count = v_row.count,
          expires_at = v_row.expires_at,
          updated_at = v_now
      where bucket_key = p_bucket_key;
    return query
      select false,
             0,
             greatest(1, ceil(extract(epoch from (v_row.expires_at - v_now)))::integer),
             v_row.expires_at;
    return;
  end if;

  v_row.count := v_row.count + 1;
  update public.api_rate_limits
    set window_start = v_row.window_start,
        count = v_row.count,
        expires_at = v_row.expires_at,
        updated_at = v_now
    where bucket_key = p_bucket_key;

  return query
    select true,
           greatest(0, p_limit - v_row.count),
           0,
           v_row.expires_at;
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public;
grant execute on function public.consume_rate_limit(text, integer, integer) to authenticated;

-- ============================================================================
-- 4. APPLICATION ERROR MONITORING
-- ============================================================================
create table if not exists public.application_error_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete set null,
  connection_id uuid references public.marketplace_connections(id) on delete set null,
  provider text,
  category text not null check (
    category in ('application', 'client', 'marketplace_api', 'background_job', 'webhook')
  ),
  event text not null check (char_length(trim(event)) > 0),
  severity text not null default 'error' check (
    severity in ('warn', 'error', 'critical')
  ),
  message text,
  error_code text,
  status_code integer,
  request_id text,
  job_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_application_error_events_created
  on public.application_error_events(created_at desc);
create index if not exists idx_application_error_events_category
  on public.application_error_events(category, created_at desc);
create index if not exists idx_application_error_events_business
  on public.application_error_events(business_id, created_at desc)
  where business_id is not null;
create index if not exists idx_application_error_events_request
  on public.application_error_events(request_id)
  where request_id is not null;

alter table public.application_error_events enable row level security;

drop policy if exists "application_error_events_admin_select" on public.application_error_events;
create policy "application_error_events_admin_select" on public.application_error_events
  for select using (
    business_id is not null
    and public.has_business_role(business_id, array['owner', 'admin'])
  );
drop policy if exists "application_error_events_staff_insert" on public.application_error_events;
create policy "application_error_events_staff_insert" on public.application_error_events
  for insert with check (
    business_id is not null
    and public.has_business_role(business_id, array['owner', 'admin', 'staff'])
  );
