-- DeckLedger Migration 0016: Critical security and quota fixes
-- Corrective migration for 0015. Idempotent: safe to re-run.
--
-- Fixes:
-- 1. Remove client write/delete policies and table privileges on
--    business_entitlements and scan_usage_events.
-- 2. Add an explicit unlimited_scans flag so null quota data is never treated
--    as unlimited by accident.
-- 3. Bind consume_scan_usage() to the authenticated user and keep service-role
--    operations working.
-- 4. Restrict consume_rate_limit() to trusted server-side (service-role) calls.

-- ============================================================================
-- 1. BUSINESS ENTITLEMENTS: explicit unlimited quota representation
-- ============================================================================
alter table public.business_entitlements
  add column if not exists unlimited_scans boolean not null default false;

-- Migrate legacy ambiguous rows once. Before 0016, a stored NULL quota was
-- treated as unlimited by the SQL RPC. Make that intent explicit now.
update public.business_entitlements
  set unlimited_scans = true
  where monthly_scan_quota is null
    and unlimited_scans = false;

alter table public.business_entitlements
  drop constraint if exists business_entitlements_scan_quota_explicit;

alter table public.business_entitlements
  add constraint business_entitlements_scan_quota_explicit check (
    (unlimited_scans = true and monthly_scan_quota is null)
    or (unlimited_scans = false and monthly_scan_quota is not null)
  );

-- ============================================================================
-- 2. REMOVE CLIENT WRITE ACCESS TO ENTITLEMENTS AND SCAN USAGE
-- ============================================================================
-- Entitlements are billing data. Clients may read their workspace entitlement
-- through RLS, but only server-side service-role operations may change it.
drop policy if exists "business_entitlements_owner_insert" on public.business_entitlements;
drop policy if exists "business_entitlements_owner_update" on public.business_entitlements;
drop policy if exists "business_entitlements_owner_delete" on public.business_entitlements;

-- Scan usage is an append-only quota ledger. Clients may read workspace usage,
-- but only server-side RPC/service-role operations may append or remove rows.
drop policy if exists "scan_usage_events_staff_insert" on public.scan_usage_events;
drop policy if exists "scan_usage_events_owner_delete" on public.scan_usage_events;

revoke select, insert, update, delete, truncate
  on public.business_entitlements
  from public, anon, authenticated;
revoke select, insert, update, delete, truncate
  on public.scan_usage_events
  from public, anon, authenticated;

-- Preserve authorized tenant-scoped reads (existing select policies enforce
-- public.is_business_member(business_id)).
grant select on public.business_entitlements to authenticated;
grant select on public.scan_usage_events to authenticated;

-- Service-role operations remain fully functional.
grant all on public.business_entitlements to service_role;
grant all on public.scan_usage_events to service_role;

-- ============================================================================
-- 3. SECURE ATOMIC SCAN QUOTA RPC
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
begin
  v_is_service := coalesce(auth.role(), '') = 'service_role';
  v_caller_uid := auth.uid();

  if v_is_service then
    -- Trusted server-side calls (background jobs, QR-token mobile sessions).
    v_user_id := p_user_id;
  else
    if v_caller_uid is null then
      raise exception 'Authentication required';
    end if;
    if not public.is_business_member(p_business_id) then
      raise exception 'Not a member of this business';
    end if;
    -- Never trust a caller-supplied user ID. It must match the JWT user.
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

  -- Serialize quota checks for one business and month.
  perform pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || v_period::text));

  select be.monthly_scan_quota, be.unlimited_scans, be.status
    into v_quota, v_unlimited, v_status
    from public.business_entitlements be
    where be.business_id = p_business_id;

  if not found then
    v_unlimited := coalesce(p_default_unlimited, false);
    v_quota := case when v_unlimited then null else p_default_quota end;
  else
    if v_status in ('suspended', 'canceled') then
      v_unlimited := false;
      v_quota := 0;
    elsif coalesce(v_unlimited, false) then
      v_unlimited := true;
      v_quota := null;
    elsif v_quota is null then
      -- Missing quota data is never unlimited. Use the explicit default.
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

  if not v_unlimited and v_used >= v_quota then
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
    v_user_id,
    p_session_id,
    p_scan_item_id,
    coalesce(nullif(trim(p_source_type), ''), 'unknown'),
    p_idempotency_key,
    v_period
  );

  return query select true, false, v_used + 1, v_quota, v_period, v_resets_at;
end;
$$;

-- Backward-compatible 7-argument wrapper for older clients. It never treats a
-- NULL default as unlimited and keeps the same identity checks in the 8-arg RPC.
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
language sql
security definer
set search_path = public
as $$
  select *
  from public.consume_scan_usage(
    p_business_id,
    p_user_id,
    p_session_id,
    p_scan_item_id,
    p_source_type,
    p_idempotency_key,
    p_default_quota,
    false
  );
$$;

revoke all on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer, boolean)
  from public, anon, authenticated;
revoke all on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer)
  from public, anon, authenticated;

grant execute on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer, boolean)
  to authenticated, service_role;
grant execute on function public.consume_scan_usage(uuid, uuid, uuid, uuid, text, text, integer)
  to authenticated, service_role;

-- ============================================================================
-- 4. RESTRICT RATE-LIMIT RPC TO SERVER-SIDE CALLS
-- ============================================================================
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
  if p_bucket_key is null
     or char_length(trim(p_bucket_key)) = 0
     or char_length(p_bucket_key) > 256
     or p_bucket_key ~ '\s' then
    raise exception 'bucket key is invalid';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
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

revoke all on function public.consume_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer)
  to service_role;
