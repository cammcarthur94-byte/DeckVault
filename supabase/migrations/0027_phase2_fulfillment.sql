-- DeckLedger Phase 2 fulfillment and tracking.
--
-- Adds durable local-vs-marketplace fulfillment state, a queued fulfillment
-- audit table with idempotent request keys, and updates the atomic local order
-- transition so local shipping marks stock_deducted/local_fulfilled_at and
-- cannot deduct stock a second time after an inbound marketplace sale sync.

alter table public.orders
  add column if not exists local_fulfilled_at timestamptz,
  add column if not exists marketplace_fulfillment_status text not null default 'not_submitted',
  add column if not exists marketplace_fulfilled_at timestamptz,
  add column if not exists tracking_carrier text,
  add column if not exists tracking_number text,
  add column if not exists tracking_url text,
  add column if not exists marketplace_fulfillment_id text,
  add column if not exists fulfillment_error text;

alter table public.orders
  drop constraint if exists orders_marketplace_fulfillment_status_check;

alter table public.orders
  add constraint orders_marketplace_fulfillment_status_check
  check (
    marketplace_fulfillment_status in (
      'not_submitted',
      'pending',
      'submitted',
      'confirmed',
      'failed',
      'unsupported'
    )
  );

create table if not exists public.order_fulfillments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  request_key text not null,
  provider text not null,
  carrier text,
  tracking_number text,
  tracking_url text,
  status text not null default 'pending' check (
    status in ('pending', 'submitted', 'confirmed', 'failed')
  ),
  provider_fulfillment_id text,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  requested_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, request_key)
);

create index if not exists idx_order_fulfillments_order
  on public.order_fulfillments (business_id, order_id, created_at desc);

create index if not exists idx_order_fulfillments_business_status
  on public.order_fulfillments (business_id, status);

-- One marketplace-confirmed fulfillment per order. Failed/pending requests
-- may be retried, but a second confirmed fulfillment cannot exist.
create unique index if not exists idx_order_fulfillments_one_confirmed
  on public.order_fulfillments (order_id)
  where status = 'confirmed';

drop trigger if exists set_updated_at on public.order_fulfillments;
create trigger set_updated_at before update on public.order_fulfillments
  for each row execute function public.update_updated_at_column();

alter table public.order_fulfillments enable row level security;

drop policy if exists order_fulfillments_tenant_select on public.order_fulfillments;
create policy order_fulfillments_tenant_select
  on public.order_fulfillments for select
  using (public.is_business_member(business_id));

revoke all on table public.order_fulfillments from public, anon, authenticated;
grant select on table public.order_fulfillments to anon, authenticated;
grant all on table public.order_fulfillments to service_role;

-- ---------------------------------------------------------------------------
-- Atomic, idempotent local order status transition (updated for fulfillment)
-- ---------------------------------------------------------------------------

create or replace function public.transition_order_status_atomic(
  p_business_id uuid,
  p_order_id uuid,
  p_next_status text,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_order public.orders%rowtype;
  v_updated public.orders%rowtype;
  v_inv public.inventory_items%rowtype;
  v_line record;
  v_prev_status text;
  v_next_status text := p_next_status;
  v_was_shipped boolean;
  v_will_be_shipped boolean;
  v_was_canceled boolean;
  v_will_be_canceled boolean;
  v_was_deducted boolean;
  v_next_quantity integer;
  v_next_reserved integer;
  v_movement_type text;
  v_quantity_delta integer;
begin
  v_actor := public.resolve_deckledger_actor(
    p_business_id,
    array['owner', 'admin', 'staff'],
    p_actor_id
  );

  if v_next_status is null or v_next_status not in (
    'new', 'awaiting_fulfillment', 'picking', 'packed',
    'shipped', 'completed', 'canceled', 'exception'
  ) then
    return jsonb_build_object('changed', false, 'error', 'invalid_status: Invalid order status.');
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
    and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('changed', false, 'error', 'order_not_found: Order not found.');
  end if;

  v_prev_status := v_order.order_status;
  if v_prev_status = v_next_status then
    return jsonb_build_object(
      'changed', false,
      'order', to_jsonb(v_order)
    );
  end if;

  v_was_shipped := v_prev_status in ('shipped', 'completed');
  v_will_be_shipped := v_next_status in ('shipped', 'completed');
  v_was_canceled := v_prev_status = 'canceled';
  v_will_be_canceled := v_next_status = 'canceled';
  v_was_deducted := coalesce(v_order.stock_deducted, false);

  -- Lock and update every inventory item in deterministic order. Duplicate
  -- order lines are aggregated so stock transitions happen once per item.
  for v_line in
    select
      oi.inventory_item_id,
      sum(oi.quantity)::integer as quantity
    from public.order_items oi
    where oi.business_id = p_business_id
      and oi.order_id = p_order_id
      and oi.inventory_item_id is not null
    group by oi.inventory_item_id
    order by oi.inventory_item_id
  loop
    select *
    into v_inv
    from public.inventory_items
    where business_id = p_business_id
      and id = v_line.inventory_item_id
    for update;

    if not found then
      raise exception using errcode = 'P0002', message = 'inventory_not_found: Order line references missing inventory item.';
    end if;

    v_next_quantity := v_inv.quantity;
    v_next_reserved := v_inv.reserved_quantity;
    v_movement_type := null;
    v_quantity_delta := 0;

    if not v_was_shipped and not v_was_canceled and v_will_be_shipped then
      if v_was_deducted then
        -- Inbound marketplace sale sync already deducted stock for this order.
        -- Release any local reservation without deducting quantity again.
        v_next_reserved := greatest(0, v_inv.reserved_quantity - v_line.quantity);
      else
        v_next_quantity := greatest(0, v_inv.quantity - v_line.quantity);
        v_next_reserved := greatest(0, least(v_next_quantity, v_inv.reserved_quantity - v_line.quantity));
        v_movement_type := 'order_fulfill';
        v_quantity_delta := -v_line.quantity;
      end if;
    elsif not v_was_shipped and not v_was_canceled and v_will_be_canceled then
      v_next_quantity := v_inv.quantity;
      v_next_reserved := greatest(0, v_inv.reserved_quantity - v_line.quantity);
      v_movement_type := 'order_cancel';
      v_quantity_delta := 0;
    end if;

    if v_movement_type is not null
       or v_next_quantity <> v_inv.quantity
       or v_next_reserved <> v_inv.reserved_quantity then
      update public.inventory_items
      set quantity = v_next_quantity,
          reserved_quantity = v_next_reserved,
          listing_status = case when v_next_quantity = 0 then 'sold_out' else listing_status end,
          updated_at = now()
      where business_id = p_business_id
        and id = v_inv.id;

      if v_movement_type is not null then
        insert into public.inventory_movements (
          business_id,
          inventory_item_id,
          from_location_id,
          to_location_id,
          quantity_delta,
          movement_type,
          reference_type,
          reference_id,
          notes,
          performed_by
        )
        values (
          p_business_id,
          v_inv.id,
          v_inv.location_id,
          v_inv.location_id,
          v_quantity_delta,
          v_movement_type,
          'order',
          v_order.id,
          'Order ' || v_order.external_order_id || ' status changed ' || v_prev_status || ' -> ' || v_next_status,
          v_actor
        );
      end if;
    end if;
  end loop;

  update public.orders
  set order_status = v_next_status,
      fulfillment_status = case v_next_status
        when 'new' then 'unfulfilled'
        when 'awaiting_fulfillment' then 'unfulfilled'
        when 'picking' then 'picking'
        when 'packed' then 'packed'
        when 'shipped' then 'shipped'
        when 'completed' then 'delivered'
        when 'canceled' then 'canceled'
        when 'exception' then 'unfulfilled'
      end,
      stock_deducted = case
        when v_will_be_shipped and not v_was_shipped and not v_was_canceled
          then true
        else stock_deducted
      end,
      local_fulfilled_at = case
        when v_will_be_shipped and not v_was_shipped and not v_was_canceled
          then coalesce(local_fulfilled_at, now())
        else local_fulfilled_at
      end,
      updated_at = now()
  where id = p_order_id
    and business_id = p_business_id
  returning * into v_updated;

  return jsonb_build_object(
    'changed', true,
    'order', to_jsonb(v_updated)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Idempotent fulfillment request claim
-- ---------------------------------------------------------------------------

create or replace function public.claim_order_fulfillment(
  p_business_id uuid,
  p_order_id uuid,
  p_request_key text,
  p_carrier text,
  p_tracking_number text,
  p_tracking_url text default null,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_key text := btrim(coalesce(p_request_key, ''));
  v_carrier text := btrim(coalesce(p_carrier, ''));
  v_tracking text := btrim(coalesce(p_tracking_number, ''));
  v_tracking_url text := nullif(btrim(coalesce(p_tracking_url, '')), '');
  v_order public.orders%rowtype;
  v_row public.order_fulfillments%rowtype;
  v_updated public.orders%rowtype;
begin
  v_actor := public.resolve_deckledger_actor(
    p_business_id,
    array['owner', 'admin', 'staff'],
    p_actor_id
  );

  if length(v_key) < 8 or length(v_key) > 120 then
    return jsonb_build_object('ok', false, 'code', 'invalid_request', 'error', 'A fulfillment request key of 8-120 characters is required.');
  end if;
  if v_carrier = '' or length(v_carrier) > 80 then
    return jsonb_build_object('ok', false, 'code', 'invalid_tracking', 'error', 'Carrier is required and must be 80 characters or fewer.');
  end if;
  if v_tracking = '' or length(v_tracking) > 120 then
    return jsonb_build_object('ok', false, 'code', 'invalid_tracking', 'error', 'Tracking number is required and must be 120 characters or fewer.');
  end if;
  if v_tracking_url is not null
     and (length(v_tracking_url) > 500
          or not (v_tracking_url like 'http://%' or v_tracking_url like 'https://%')) then
    return jsonb_build_object('ok', false, 'code', 'invalid_tracking', 'error', 'Tracking URL must be an http(s) URL of 500 characters or fewer.');
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
    and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'order_not_found', 'error', 'Order not found.');
  end if;

  select *
  into v_row
  from public.order_fulfillments
  where order_id = p_order_id
    and request_key = v_key
  for update;

  if found then
    if v_row.status = 'confirmed' then
      return jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'status', 'confirmed',
        'fulfillment', to_jsonb(v_row),
        'order', to_jsonb(v_order)
      );
    end if;
    if v_row.status in ('pending', 'submitted')
       and v_row.updated_at >= now() - interval '5 minutes' then
      return jsonb_build_object(
        'ok', false,
        'code', 'in_progress',
        'retryable', true,
        'error', 'This fulfillment request is already in progress. Wait for it to finish before retrying.',
        'fulfillment', to_jsonb(v_row),
        'order', to_jsonb(v_order)
      );
    end if;
    -- Failed request, or a stale pending request left by a crash/restart, is a
    -- safe explicit retry. Provider adapters treat an already-fulfilled remote
    -- order as success, so retrying after the remote call cannot double-fulfill.
    if exists (
      select 1 from public.order_fulfillments
      where order_id = p_order_id and status = 'confirmed'
    ) then
      return jsonb_build_object('ok', false, 'code', 'already_fulfilled', 'error', 'This order already has a marketplace-confirmed fulfillment.');
    end if;

    update public.order_fulfillments
    set carrier = v_carrier,
        tracking_number = v_tracking,
        tracking_url = v_tracking_url,
        status = 'pending',
        attempts = attempts + 1,
        last_error = null,
        updated_at = now()
    where id = v_row.id
    returning * into v_row;

    update public.orders
    set marketplace_fulfillment_status = 'pending',
        tracking_carrier = v_carrier,
        tracking_number = v_tracking,
        tracking_url = v_tracking_url,
        fulfillment_error = null,
        updated_at = now()
    where id = p_order_id
      and business_id = p_business_id
    returning * into v_updated;

    return jsonb_build_object(
      'ok', true,
      'duplicate', false,
      'retry', true,
      'status', 'pending',
      'fulfillment', to_jsonb(v_row),
      'order', to_jsonb(v_updated)
    );
  end if;

  if exists (
    select 1 from public.order_fulfillments
    where order_id = p_order_id and status = 'confirmed'
  ) or v_order.marketplace_fulfillment_status = 'confirmed' then
    return jsonb_build_object(
      'ok', false,
      'code', 'already_fulfilled',
      'error', 'This order already has a marketplace-confirmed fulfillment.'
    );
  end if;

  if exists (
    select 1 from public.order_fulfillments
    where order_id = p_order_id
      and status in ('pending', 'submitted')
      and updated_at >= now() - interval '5 minutes'
  ) then
    return jsonb_build_object(
      'ok', false,
      'code', 'in_progress',
      'retryable', true,
      'error', 'Another fulfillment request is already in progress for this order.'
    );
  end if;

  insert into public.order_fulfillments (
    business_id,
    order_id,
    request_key,
    provider,
    carrier,
    tracking_number,
    tracking_url,
    status,
    attempts,
    requested_by
  )
  values (
    p_business_id,
    p_order_id,
    v_key,
    lower(coalesce(v_order.marketplace, 'unknown')),
    v_carrier,
    v_tracking,
    v_tracking_url,
    'pending',
    1,
    v_actor
  )
  returning * into v_row;

  update public.orders
  set marketplace_fulfillment_status = 'pending',
      tracking_carrier = v_carrier,
      tracking_number = v_tracking,
      tracking_url = v_tracking_url,
      fulfillment_error = null,
      updated_at = now()
  where id = p_order_id
    and business_id = p_business_id
  returning * into v_updated;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'status', 'pending',
    'fulfillment', to_jsonb(v_row),
    'order', to_jsonb(v_updated)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Record remote fulfillment outcome
-- ---------------------------------------------------------------------------

create or replace function public.complete_order_fulfillment(
  p_business_id uuid,
  p_order_id uuid,
  p_request_key text,
  p_outcome text,
  p_provider_fulfillment_id text default null,
  p_error text default null,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_key text := btrim(coalesce(p_request_key, ''));
  v_outcome text := lower(coalesce(p_outcome, ''));
  v_error text := nullif(btrim(coalesce(p_error, '')), '');
  v_provider_id text := nullif(btrim(coalesce(p_provider_fulfillment_id, '')), '');
  v_order public.orders%rowtype;
  v_row public.order_fulfillments%rowtype;
  v_updated public.orders%rowtype;
begin
  v_actor := public.resolve_deckledger_actor(
    p_business_id,
    array['owner', 'admin', 'staff'],
    p_actor_id
  );

  if v_outcome not in ('confirmed', 'failed', 'unsupported') then
    return jsonb_build_object('ok', false, 'code', 'invalid_outcome', 'error', 'Invalid fulfillment outcome.');
  end if;
  if v_error is not null and length(v_error) > 1000 then
    v_error := left(v_error, 1000);
  end if;
  if v_provider_id is not null and length(v_provider_id) > 500 then
    return jsonb_build_object('ok', false, 'code', 'invalid_provider_id', 'error', 'Provider fulfillment ID is too long.');
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
    and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'order_not_found', 'error', 'Order not found.');
  end if;

  select *
  into v_row
  from public.order_fulfillments
  where order_id = p_order_id
    and request_key = v_key
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'fulfillment_not_found', 'error', 'Fulfillment request not found.');
  end if;

  if v_row.status = 'confirmed' then
    return jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'status', 'confirmed',
      'fulfillment', to_jsonb(v_row),
      'order', to_jsonb(v_order)
    );
  end if;

  if v_outcome = 'confirmed' then
    if exists (
      select 1 from public.order_fulfillments
      where order_id = p_order_id
        and status = 'confirmed'
        and id <> v_row.id
    ) then
      return jsonb_build_object('ok', false, 'code', 'already_fulfilled', 'error', 'This order already has a marketplace-confirmed fulfillment.');
    end if;

    update public.order_fulfillments
    set status = 'confirmed',
        provider_fulfillment_id = v_provider_id,
        submitted_at = coalesce(submitted_at, now()),
        confirmed_at = now(),
        last_error = null,
        updated_at = now()
    where id = v_row.id
    returning * into v_row;

    update public.orders
    set marketplace_fulfillment_status = 'confirmed',
        marketplace_fulfilled_at = coalesce(marketplace_fulfilled_at, now()),
        marketplace_fulfillment_id = coalesce(v_provider_id, marketplace_fulfillment_id),
        tracking_carrier = coalesce(v_row.carrier, tracking_carrier),
        tracking_number = coalesce(v_row.tracking_number, tracking_number),
        tracking_url = coalesce(v_row.tracking_url, tracking_url),
        fulfillment_error = null,
        updated_at = now()
    where id = p_order_id
      and business_id = p_business_id
    returning * into v_updated;

    return jsonb_build_object(
      'ok', true,
      'status', 'confirmed',
      'fulfillment', to_jsonb(v_row),
      'order', to_jsonb(v_updated)
    );
  end if;

  -- failed or unsupported: local fulfillment/tracking stays saved, but the
  -- marketplace is not marked confirmed.
  update public.order_fulfillments
  set status = 'failed',
      provider_fulfillment_id = coalesce(v_provider_id, provider_fulfillment_id),
      last_error = coalesce(v_error, 'Marketplace fulfillment failed.'),
      updated_at = now()
  where id = v_row.id
  returning * into v_row;

  update public.orders
  set marketplace_fulfillment_status = case when v_outcome = 'unsupported' then 'unsupported' else 'failed' end,
      fulfillment_error = coalesce(v_error, 'Marketplace fulfillment failed.'),
      tracking_carrier = coalesce(v_row.carrier, tracking_carrier),
      tracking_number = coalesce(v_row.tracking_number, tracking_number),
      tracking_url = coalesce(v_row.tracking_url, tracking_url),
      updated_at = now()
  where id = p_order_id
    and business_id = p_business_id
  returning * into v_updated;

  return jsonb_build_object(
    'ok', true,
    'status', v_outcome,
    'fulfillment', to_jsonb(v_row),
    'order', to_jsonb(v_updated)
  );
end;
$$;

revoke all on function public.transition_order_status_atomic(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.transition_order_status_atomic(uuid, uuid, text, uuid) to authenticated, service_role;

revoke all on function public.claim_order_fulfillment(uuid, uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.claim_order_fulfillment(uuid, uuid, text, text, text, text, uuid) to authenticated, service_role;

revoke all on function public.complete_order_fulfillment(uuid, uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.complete_order_fulfillment(uuid, uuid, text, text, text, text, uuid) to authenticated, service_role;
