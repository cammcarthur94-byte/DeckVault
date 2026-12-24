-- DeckLedger Migration 0035: Pricing plans, trials, scan credit packs and plan limits
-- Idempotent and forward-safe. Apply with: npx supabase db push
--
-- Adds:
-- 1. Trial metadata on business_entitlements (trial_ends_at, billing_interval).
-- 2. Automatic 7-day trial (50 scans) for new businesses.
-- 3. scan_credit_grants table for rollover top-up packs and Test Drive Pack scans.
-- 4. grant_scan_credits() service-role RPC for billing fulfillment.
-- 5. consume_scan_usage() uses bonus credits after the monthly plan quota is used.
-- 6. Database triggers that enforce inventory and seat limits by plan.

-- ============================================================================
-- 1. ENTITLEMENT TRIAL METADATA
-- ============================================================================
alter table public.business_entitlements
  add column if not exists trial_ends_at timestamptz;
alter table public.business_entitlements
  add column if not exists billing_interval text;

alter table public.business_entitlements
  drop constraint if exists business_entitlements_billing_interval_check;
alter table public.business_entitlements
  add constraint business_entitlements_billing_interval_check check (
    billing_interval is null or billing_interval in ('monthly', 'annual')
  );

-- ============================================================================
-- 2. AUTO-START 7-DAY TRIAL FOR NEW BUSINESSES
-- ============================================================================
create or replace function public.start_business_trial()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if to_regclass('public.business_entitlements') is null then
    return new;
  end if;

  insert into public.business_entitlements (
    business_id,
    plan_key,
    plan_name,
    status,
    monthly_scan_quota,
    unlimited_scans,
    max_connected_marketplaces,
    max_users,
    trial_ends_at
  ) values (
    new.id,
    'trial',
    '7-Day Trial',
    'trialing',
    50,
    false,
    1,
    1,
    now() + interval '7 days'
  )
  on conflict (business_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_business_created_start_trial on public.businesses;
create trigger on_business_created_start_trial
  after insert on public.businesses
  for each row execute function public.start_business_trial();

-- ============================================================================
-- 3. SCAN CREDIT GRANTS (TOP-UP PACKS + TEST DRIVE PACK)
-- ============================================================================
create table if not exists public.scan_credit_grants (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  source text not null check (source in ('topup', 'test_drive', 'grant')),
  pack_key text,
  scans_granted integer not null check (scans_granted > 0),
  scans_remaining integer not null check (scans_remaining >= 0 and scans_remaining <= scans_granted),
  rolls_over boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scan_credit_grants_business
  on public.scan_credit_grants(business_id, expires_at);

drop trigger if exists set_updated_at on public.scan_credit_grants;
create trigger set_updated_at before update on public.scan_credit_grants
  for each row execute function public.update_updated_at_column();

alter table public.scan_credit_grants enable row level security;

drop policy if exists "scan_credit_grants_tenant_select" on public.scan_credit_grants;
create policy "scan_credit_grants_tenant_select" on public.scan_credit_grants
  for select using (public.is_business_member(business_id));

revoke select, insert, update, delete, truncate
  on public.scan_credit_grants
  from public, anon, authenticated;
grant select on public.scan_credit_grants to authenticated;
grant all on public.scan_credit_grants to service_role;

create or replace function public.grant_scan_credits(
  p_business_id uuid,
  p_source text,
  p_pack_key text,
  p_scans integer,
  p_rolls_over boolean default true,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_business_id is null then
    raise exception 'business id is required';
  end if;
  if p_source is null or p_source not in ('topup', 'test_drive', 'grant') then
    raise exception 'invalid credit source';
  end if;
  if p_scans is null or p_scans < 1 or p_scans > 1000000 then
    raise exception 'credit scans must be between 1 and 1000000';
  end if;

  insert into public.scan_credit_grants (
    business_id,
    source,
    pack_key,
    scans_granted,
    scans_remaining,
    rolls_over,
    expires_at
  ) values (
    p_business_id,
    p_source,
    nullif(trim(p_pack_key), ''),
    p_scans,
    p_scans,
    coalesce(p_rolls_over, true),
    p_expires_at
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.grant_scan_credits(uuid, text, text, integer, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.grant_scan_credits(uuid, text, text, integer, boolean, timestamptz)
  to service_role;

-- ============================================================================
-- 4. CONSUME SCAN USAGE: MONTHLY QUOTA, THEN BONUS CREDITS
-- ============================================================================
create or replace function public.consume_scan_usage(
  p_business_id uuid,
  p_user_id uuid,
  p_session_id uuid,
  p_scan_item_id uuid,
  p_source_type text,
  p_idempotency_key text,
  p_default_quota integer,
  p_default_unlimited boolean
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
  v_unlimited boolean := false;
  v_used integer;
  v_existing uuid;
  v_resets_at timestamptz;
  v_caller_uid uuid;
  v_is_service boolean;
  v_user_id uuid;
  v_status text;
  v_trial_ends_at timestamptz;
  v_credit_id uuid;
begin
  v_is_service := coalesce(auth.role(), '') = 'service_role';
  v_caller_uid := auth.uid();

  if v_is_service then
    v_user_id := p_user_id;
  else
    if v_caller_uid is null then
      raise exception 'Authentication required';
    end if;
    if not public.is_business_member(p_business_id) then
      raise exception 'Not a member of this business';
    end if;
    if p_user_id is not null and p_user_id <> v_caller_uid then
      raise exception 'User ID does not match authenticated user';
    end if;
    v_user_id := v_caller_uid;
  end if;

  if p_idempotency_key is null or char_length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key is required';
  end if;

  if p_default_unlimited is null then
    p_default_unlimited := false;
  end if;
  if not p_default_unlimited and (p_default_quota is null or p_default_quota < 0) then
    raise exception 'default quota is required';
  end if;

  v_period := (date_trunc('month', now() at time zone 'UTC'))::date;
  v_resets_at := ((v_period + interval '1 month')::timestamp at time zone 'UTC');

  perform pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || v_period::text));

  select be.monthly_scan_quota, be.unlimited_scans, be.status, be.trial_ends_at
    into v_quota, v_unlimited, v_status, v_trial_ends_at
    from public.business_entitlements be
    where be.business_id = p_business_id;

  if not found then
    v_status := 'active';
    v_unlimited := coalesce(p_default_unlimited, false);
    v_quota := case when v_unlimited then null else p_default_quota end;
  else
    if v_status in ('suspended', 'canceled') then
      v_unlimited := false;
      v_quota := 0;
    elsif v_status = 'trialing'
      and v_trial_ends_at is not null
      and v_trial_ends_at <= now() then
      -- Expired trial: plan is inactive until the user subscribes.
      v_unlimited := false;
      v_quota := 0;
    elsif coalesce(v_unlimited, false) then
      v_unlimited := true;
      v_quota := null;
    elsif v_quota is null then
      v_unlimited := coalesce(p_default_unlimited, false);
      v_quota := case when v_unlimited then null else p_default_quota end;
    end if;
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

  -- Monthly plan quota first.
  if v_unlimited or (v_quota is not null and v_used < v_quota) then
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
      v_user_id,
      p_session_id,
      p_scan_item_id,
      coalesce(nullif(trim(p_source_type), ''), 'unknown'),
      p_idempotency_key,
      v_period
    );

    return query select true, false, v_used + 1, v_quota, v_period, v_resets_at;
    return;
  end if;

  -- Paid plans can spend rollover top-up credits after the monthly quota.
  -- Trials and Test Drive packs cannot spend rollover top-up credits.
  if v_status in ('active', 'past_due') then
    select cg.id
      into v_credit_id
      from public.scan_credit_grants cg
      where cg.business_id = p_business_id
        and cg.scans_remaining > 0
        and (cg.expires_at is null or cg.expires_at > now())
      order by cg.expires_at asc nulls last, cg.created_at asc
      limit 1
      for update;

    if v_credit_id is not null then
      update public.scan_credit_grants
        set scans_remaining = scans_remaining - 1,
            updated_at = now()
        where id = v_credit_id;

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
        v_user_id,
        p_session_id,
        p_scan_item_id,
        coalesce(nullif(trim(p_source_type), ''), 'unknown'),
        p_idempotency_key,
        v_period
      );

      return query select true, false, v_used + 1, v_quota, v_period, v_resets_at;
      return;
    end if;
  end if;

  return query select false, false, v_used, v_quota, v_period, v_resets_at;
end;
$$;

revoke all on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer, boolean)
  to authenticated, service_role;

-- ============================================================================
-- 5. PLAN LIMITS: INVENTORY ITEMS AND TEAM SEATS
-- ============================================================================
create or replace function public.enforce_inventory_item_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_status text;
  v_trial_ends_at timestamptz;
  v_limit integer;
  v_count integer;
begin
  select be.plan_key, be.status, be.trial_ends_at
    into v_plan, v_status, v_trial_ends_at
    from public.business_entitlements be
    where be.business_id = new.business_id;

  -- No entitlement row: legacy/default behavior stays unchanged.
  if not found then
    return new;
  end if;

  if v_status in ('suspended', 'canceled') then
    raise exception 'This workspace plan is inactive. Reactivate billing to add inventory.';
  end if;
  if v_status = 'trialing'
    and v_trial_ends_at is not null
    and v_trial_ends_at <= now() then
    raise exception 'Your 7-day trial has ended. Choose a plan to add inventory.';
  end if;

  v_limit := case lower(v_plan)
    when 'starter' then 25000
    when 'trial' then 25000
    else null
  end;

  if v_limit is null then
    return new;
  end if;

  select count(*)::integer
    into v_count
    from public.inventory_items
    where business_id = new.business_id
      and archived_at is null
      and merged_into_item_id is null;

  if v_count >= v_limit then
    raise exception 'Inventory limit reached. This plan allows up to % inventory items.', v_limit;
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_inventory_item_limit on public.inventory_items;
create trigger enforce_inventory_item_limit
  before insert on public.inventory_items
  for each row execute function public.enforce_inventory_item_limit();

create or replace function public.enforce_business_member_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_status text;
  v_trial_ends_at timestamptz;
  v_max_users integer;
  v_limit integer;
  v_count integer;
begin
  select be.plan_key, be.status, be.trial_ends_at, be.max_users
    into v_plan, v_status, v_trial_ends_at, v_max_users
    from public.business_entitlements be
    where be.business_id = new.business_id;

  if not found then
    return new;
  end if;

  if v_status in ('suspended', 'canceled') then
    raise exception 'This workspace plan is inactive. Reactivate billing to add team members.';
  end if;
  if v_status = 'trialing'
    and v_trial_ends_at is not null
    and v_trial_ends_at <= now() then
    raise exception 'Your 7-day trial has ended. Choose a plan to add team members.';
  end if;

  v_limit := case lower(v_plan)
    when 'starter' then 1
    when 'trial' then 1
    when 'pro_seller' then 1
    when 'shop_studio' then 5
    else v_max_users
  end;

  if v_limit is null then
    return new;
  end if;

  select count(*)::integer
    into v_count
    from public.business_members
    where business_id = new.business_id;

  if v_count >= v_limit then
    raise exception 'Team seat limit reached. This plan allows up to % workspace seat%.',
      v_limit, case when v_limit = 1 then '' else 's' end;
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_business_member_limit on public.business_members;
create trigger enforce_business_member_limit
  before insert on public.business_members
  for each row execute function public.enforce_business_member_limit();

revoke all on function public.enforce_inventory_item_limit() from public, anon, authenticated;
revoke all on function public.enforce_business_member_limit() from public, anon, authenticated;
