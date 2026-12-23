-- DeckLedger Phase 1 production remediation.
--
-- 1. Restrict direct client writes on orders, pick_lists, pick_batch_events,
--    and inventory_items. Tenant-scoped SELECT policies remain intact and
--    service_role keeps full access for authorized server operations.
-- 2. Add atomic manual order creation and order status transition RPCs.
-- 3. Add guarded soft archive for inventory items and block hard deletes
--    that would destroy stock, listing, order, pick, merge, or movement history.

-- ---------------------------------------------------------------------------
-- 1. Direct client write lockdown
-- ---------------------------------------------------------------------------

do $$
declare
  v_policy record;
begin
  for v_policy in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename in ('orders', 'pick_lists', 'pick_batch_events', 'inventory_items')
      and cmd <> 'SELECT'
  loop
    execute format(
      'drop policy if exists %I on public.%I',
      v_policy.policyname,
      v_policy.tablename
    );
  end loop;
end
$$;

revoke all on table public.orders from public, anon, authenticated;
revoke all on table public.pick_lists from public, anon, authenticated;
revoke all on table public.pick_batch_events from public, anon, authenticated;
revoke all on table public.inventory_items from public, anon, authenticated;

-- Reads still flow through the existing tenant SELECT policies.
grant select on table public.orders to anon, authenticated;
grant select on table public.pick_lists to anon, authenticated;
grant select on table public.pick_batch_events to anon, authenticated;
grant select on table public.inventory_items to anon, authenticated;

grant all on table public.orders to service_role;
grant all on table public.pick_lists to service_role;
grant all on table public.pick_batch_events to service_role;
grant all on table public.inventory_items to service_role;

-- ---------------------------------------------------------------------------
-- 2. Atomic manual order creation
-- ---------------------------------------------------------------------------

-- Shared audit-actor check for the Phase 1 RPCs. Authenticated callers use the
-- signed-in user; service-role callers must name a valid tenant member. This
-- function is private to the security-definer RPCs below.
create or replace function public.resolve_deckledger_actor(
  p_business_id uuid,
  p_allowed_roles text[],
  p_actor_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_actor uuid;
begin
  if coalesce(auth.role(), '') = 'service_role' then
    v_actor := coalesce(v_uid, p_actor_id);
    if v_actor is null or not exists (
      select 1
      from public.business_members
      where business_id = p_business_id
        and user_id = v_actor
        and role = any(p_allowed_roles)
    ) then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
    return v_actor;
  end if;

  if v_uid is null
     or not public.has_business_role(p_business_id, p_allowed_roles) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return v_uid;
end;
$$;

create or replace function public.create_manual_order_atomic(
  p_business_id uuid,
  p_marketplace text,
  p_external_order_id text,
  p_customer_reference text,
  p_currency text,
  p_items jsonb,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_marketplace text := lower(coalesce(nullif(trim(p_marketplace), ''), ''));
  v_external_order_id text := trim(coalesce(p_external_order_id, ''));
  v_currency text := upper(coalesce(nullif(trim(p_currency), ''), 'USD'));
  v_existing public.orders%rowtype;
  v_order public.orders%rowtype;
  v_inv public.inventory_items%rowtype;
  v_agg record;
  v_line record;
  v_available integer;
  v_total_value numeric(12, 2);
  v_location_path text;
  v_location_code text;
  v_location_snapshot text;
  v_item_id uuid;
  v_item_sku text;
  v_item_card_name text;
  v_item_card_number text;
  v_line_item_id uuid;
  v_line_qty integer;
  v_line_price numeric;
begin
  v_actor := public.resolve_deckledger_actor(
    p_business_id,
    array['owner', 'admin', 'staff'],
    p_actor_id
  );

  if v_marketplace = '' or length(v_marketplace) > 40 then
    return jsonb_build_object('duplicate', false, 'error', 'invalid_items: Marketplace is required.');
  end if;
  if v_external_order_id = '' or length(v_external_order_id) > 80 then
    return jsonb_build_object('duplicate', false, 'error', 'invalid_items: Order ID is required.');
  end if;
  if length(v_currency) <> 3 then
    return jsonb_build_object('duplicate', false, 'error', 'invalid_items: Currency must be a 3-letter code.');
  end if;
  if p_customer_reference is not null and length(p_customer_reference) > 120 then
    return jsonb_build_object('duplicate', false, 'error', 'invalid_items: Customer reference must be 120 characters or fewer.');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('duplicate', false, 'error', 'invalid_items: Add at least one line item.');
  end if;
  if jsonb_array_length(p_items) > 200 then
    return jsonb_build_object('duplicate', false, 'error', 'invalid_items: An order can contain at most 200 line items.');
  end if;

  for v_line in
    select elem
    from jsonb_array_elements(p_items) as elem
  loop
    begin
      v_line_item_id := nullif(v_line.elem->>'inventory_item_id', '')::uuid;
      v_line_qty := (v_line.elem->>'quantity')::integer;
      v_line_price := (v_line.elem->>'unit_price')::numeric;
    exception when others then
      return jsonb_build_object('duplicate', false, 'error', 'invalid_items: Each line needs a valid inventory item, positive quantity, and non-negative unit price.');
    end;
    if v_line_item_id is null
       or v_line_qty is null or v_line_qty < 1 or v_line_qty > 1000
       or v_line_price is null or v_line_price < 0 or v_line_price > 9999999999.99 then
      return jsonb_build_object('duplicate', false, 'error', 'invalid_items: Each line needs a valid inventory item, quantity 1-1000, and a valid non-negative unit price.');
    end if;
  end loop;

  -- Serialize retries for the same business/marketplace/order ID so a retry
  -- cannot race past the duplicate check and reserve stock twice.
  perform pg_advisory_xact_lock(
    hashtext('deckledger_manual_order'),
    hashtext(p_business_id::text || ':' || v_marketplace || ':' || v_external_order_id)
  );

  select *
  into v_existing
  from public.orders
  where business_id = p_business_id
    and marketplace = v_marketplace
    and connection_id is null
    and external_order_id = v_external_order_id
  limit 1;

  if found then
    return jsonb_build_object(
      'duplicate', true,
      'order', to_jsonb(v_existing),
      'message', 'Order already imported; duplicate stock deduction prevented.'
    );
  end if;

  -- Lock every referenced inventory row in a deterministic order and validate
  -- aggregated quantities so duplicate lines cannot oversell.
  for v_agg in
    select
      (elem->>'inventory_item_id')::uuid as inventory_item_id,
      sum((elem->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) as elem
    group by 1
    order by 1
  loop
    select *
    into v_inv
    from public.inventory_items
    where business_id = p_business_id
      and id = v_agg.inventory_item_id
    for update;

    if not found then
      return jsonb_build_object(
        'duplicate', false,
        'error', 'inventory_not_found: Inventory item ' || v_agg.inventory_item_id || ' not found.'
      );
    end if;

    if v_inv.archived_at is not null or v_inv.merged_into_item_id is not null then
      return jsonb_build_object(
        'duplicate', false,
        'error', 'archived_inventory: ' || v_inv.sku || ' (' || v_inv.card_name || ') is archived and cannot be ordered.'
      );
    end if;

    v_available := greatest(0, v_inv.quantity - v_inv.reserved_quantity);
    if v_agg.quantity > v_available then
      return jsonb_build_object(
        'duplicate', false,
        'error', 'insufficient_stock: ' || v_inv.sku || ' (' || v_inv.card_name || '): Insufficient available stock (requested ' || v_agg.quantity || ', available ' || v_available || ').'
      );
    end if;
  end loop;

  select round(sum(((elem->>'quantity')::numeric) * ((elem->>'unit_price')::numeric)), 2)
  into v_total_value
  from jsonb_array_elements(p_items) as elem;

  insert into public.orders (
    business_id,
    marketplace,
    external_order_id,
    order_date,
    customer_reference,
    total_value,
    currency,
    order_status,
    fulfillment_status
  )
  values (
    p_business_id,
    v_marketplace,
    v_external_order_id,
    now(),
    nullif(trim(coalesce(p_customer_reference, '')), ''),
    coalesce(v_total_value, 0),
    v_currency,
    'awaiting_fulfillment',
    'unfulfilled'
  )
  on conflict do nothing
  returning * into v_order;

  if v_order.id is null then
    select *
    into v_existing
    from public.orders
    where business_id = p_business_id
      and marketplace = v_marketplace
      and connection_id is null
      and external_order_id = v_external_order_id
    limit 1;
    if found then
      return jsonb_build_object(
        'duplicate', true,
        'order', to_jsonb(v_existing),
        'message', 'Order already imported; duplicate stock deduction prevented.'
      );
    end if;
    raise exception using errcode = 'P0001', message = 'order_insert_failed';
  end if;

  -- Reserve stock (aggregated per inventory item) and record one movement per item.
  for v_agg in
    select
      (elem->>'inventory_item_id')::uuid as inventory_item_id,
      sum((elem->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) as elem
    group by 1
    order by 1
  loop
    select *
    into v_inv
    from public.inventory_items
    where business_id = p_business_id
      and id = v_agg.inventory_item_id
    for update;

    update public.inventory_items
    set reserved_quantity = reserved_quantity + v_agg.quantity,
        updated_at = now()
    where business_id = p_business_id
      and id = v_agg.inventory_item_id
      and quantity - reserved_quantity >= v_agg.quantity;

    if not found then
      raise exception using errcode = 'P0001', message = 'insufficient_stock: concurrent stock change';
    end if;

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
      0,
      'order_reserve',
      'order',
      v_order.id,
      'Reserved ' || v_agg.quantity || ' unit(s) for ' || upper(v_marketplace) || ' order ' || v_external_order_id,
      v_actor
    );
  end loop;

  -- Preserve every submitted line as an order item, including duplicate lines.
  for v_line in
    select elem
    from jsonb_array_elements(p_items) with ordinality as t(elem, ord)
    order by t.ord
  loop
    select
      inv.id,
      inv.sku,
      inv.card_name,
      inv.card_number,
      loc.path,
      loc.code
    into
      v_item_id,
      v_item_sku,
      v_item_card_name,
      v_item_card_number,
      v_location_path,
      v_location_code
    from public.inventory_items inv
    left join public.inventory_locations loc
      on loc.id = inv.location_id and loc.business_id = inv.business_id
    where inv.business_id = p_business_id
      and inv.id = (v_line.elem->>'inventory_item_id')::uuid;

    v_location_snapshot := null;
    if v_location_path is not null then
      v_location_snapshot := v_location_path || coalesce(' (' || v_location_code || ')', '');
    end if;

    insert into public.order_items (
      business_id,
      order_id,
      inventory_item_id,
      sku,
      card_name,
      card_number,
      quantity,
      unit_price,
      location_snapshot
    )
    values (
      p_business_id,
      v_order.id,
      v_item_id,
      v_item_sku,
      v_item_card_name,
      v_item_card_number,
      (v_line.elem->>'quantity')::integer,
      (v_line.elem->>'unit_price')::numeric,
      v_location_snapshot
    );
  end loop;

  return jsonb_build_object(
    'duplicate', false,
    'order', to_jsonb(v_order)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Atomic, idempotent order status transition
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
      v_next_quantity := greatest(0, v_inv.quantity - v_line.quantity);
      v_next_reserved := greatest(0, least(v_next_quantity, v_inv.reserved_quantity - v_line.quantity));
      v_movement_type := 'order_fulfill';
      v_quantity_delta := -v_line.quantity;
    elsif not v_was_shipped and not v_was_canceled and v_will_be_canceled then
      v_next_quantity := v_inv.quantity;
      v_next_reserved := greatest(0, v_inv.reserved_quantity - v_line.quantity);
      v_movement_type := 'order_cancel';
      v_quantity_delta := 0;
    end if;

    if v_movement_type is not null then
      update public.inventory_items
      set quantity = v_next_quantity,
          reserved_quantity = v_next_reserved,
          listing_status = case when v_next_quantity = 0 then 'sold_out' else listing_status end,
          updated_at = now()
      where business_id = p_business_id
        and id = v_inv.id;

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
-- 4. Guarded inventory archival and hard-delete protection
-- ---------------------------------------------------------------------------

create or replace function public.prevent_inventory_item_hard_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Allow cascading cleanup when the owning business itself is being deleted.
  if not exists (select 1 from public.businesses where id = old.business_id) then
    return old;
  end if;

  -- Archival preserves every stock, listing, order, pick, merge, scan, cost,
  -- conflict, and movement reference. Hard deletion is never needed from the app.
  raise exception using
    errcode = 'P0001',
    message = 'inventory_hard_delete_blocked: Inventory records must be archived instead of deleted to preserve history and marketplace references.';
end;
$$;

drop trigger if exists prevent_inventory_item_hard_delete on public.inventory_items;
create trigger prevent_inventory_item_hard_delete
  before delete on public.inventory_items
  for each row execute function public.prevent_inventory_item_hard_delete();

create or replace function public.archive_inventory_item(
  p_business_id uuid,
  p_item_id uuid,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_item public.inventory_items%rowtype;
  v_active_listings integer;
  v_updated public.inventory_items%rowtype;
begin
  v_actor := public.resolve_deckledger_actor(
    p_business_id,
    array['owner', 'admin'],
    p_actor_id
  );

  select *
  into v_item
  from public.inventory_items
  where business_id = p_business_id
    and id = p_item_id
  for update;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'code', 'not_found',
      'error', 'Inventory item not found.'
    );
  end if;

  if v_item.archived_at is not null or v_item.merged_into_item_id is not null then
    return jsonb_build_object(
      'ok', true,
      'status', 'already_archived',
      'item', to_jsonb(v_item)
    );
  end if;

  if coalesce(v_item.reserved_quantity, 0) > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'reserved_stock',
      'error', 'Cannot archive an inventory record with reserved stock.'
    );
  end if;

  if coalesce(v_item.quantity, 0) > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'available_stock',
      'error', 'Cannot archive an inventory record with on-hand stock. Set quantity to 0 or combine it first.'
    );
  end if;

  select count(*)::integer
  into v_active_listings
  from public.marketplace_listings
  where business_id = p_business_id
    and inventory_item_id = p_item_id
    and status in ('draft', 'publishing', 'active');

  if v_active_listings > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'active_listings',
      'error', 'Cannot archive an inventory record with active or pending marketplace listings. End those listings first.'
    );
  end if;

  update public.inventory_items
  set archived_at = now(),
      archived_by = v_actor,
      updated_at = now()
  where business_id = p_business_id
    and id = p_item_id
  returning * into v_updated;

  insert into public.inventory_movements (
    business_id,
    inventory_item_id,
    from_location_id,
    to_location_id,
    quantity_delta,
    movement_type,
    notes,
    performed_by
  )
  values (
    p_business_id,
    p_item_id,
    v_item.location_id,
    v_item.location_id,
    0,
    'manual_adjustment',
    'Inventory item archived (preserved history, movements, listings, and references)',
    v_actor
  );

  return jsonb_build_object(
    'ok', true,
    'status', 'archived',
    'item', to_jsonb(v_updated)
  );
end;
$$;

revoke all on function public.resolve_deckledger_actor(uuid, text[], uuid) from public, anon, authenticated, service_role;

revoke all on function public.create_manual_order_atomic(uuid, text, text, text, text, jsonb, uuid) from public, anon;
grant execute on function public.create_manual_order_atomic(uuid, text, text, text, text, jsonb, uuid) to authenticated, service_role;

revoke all on function public.transition_order_status_atomic(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.transition_order_status_atomic(uuid, uuid, text, uuid) to authenticated, service_role;

revoke all on function public.archive_inventory_item(uuid, uuid, uuid) from public, anon;
grant execute on function public.archive_inventory_item(uuid, uuid, uuid) to authenticated, service_role;

revoke all on function public.prevent_inventory_item_hard_delete() from public, anon, authenticated;
