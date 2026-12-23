-- DeckLedger Phase 1 security and data integrity remediation (second audit).
--
-- 1. Fulfillment RPCs are service-role only; authenticated clients cannot call
--    them directly. The server route verifies tenant, role, and order access.
-- 2. Server-managed tables keep tenant reads and service-role writes, but
--    direct client INSERT/UPDATE/DELETE privileges are revoked.
-- 3. Order status transitions reject invalid moves (including canceling a
--    shipped order and moving out of terminal states) while keeping the
--    existing atomic stock movement and audit behavior.
-- 4. Add an atomic, idempotent print counter RPC that writes the audit event
--    and never changes picking, fulfillment, or order status.

-- ---------------------------------------------------------------------------
-- 1. Fulfillment RPC execution lockdown
-- ---------------------------------------------------------------------------

revoke all on function public.claim_order_fulfillment(uuid, uuid, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_order_fulfillment(uuid, uuid, text, text, text, text, uuid)
  to service_role;

revoke all on function public.complete_order_fulfillment(uuid, uuid, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.complete_order_fulfillment(uuid, uuid, text, text, text, text, uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- 2. Direct client write lockdown for server-managed tables
-- ---------------------------------------------------------------------------

do $$
declare
  v_policy record;
  v_table text;
  v_tables text[] := array[
    'orders',
    'order_items',
    'inventory_items',
    'inventory_movements',
    'inventory_locations',
    'inventory_item_locations',
    'pick_lists',
    'pick_list_items',
    'pick_batch_orders',
    'pick_batch_events',
    'marketplace_connections',
    'marketplace_credentials',
    'marketplace_listings',
    'marketplace_sync_jobs',
    'marketplace_sync_logs',
    'marketplace_publish_claims',
    'ebay_business_policies',
    'ebay_selling_profiles',
    'inventory_imports',
    'inventory_import_rows',
    'inventory_merges',
    'inventory_cost_lots',
    'repricing_rules',
    'repricing_logs',
    'repricing_settings',
    'background_jobs'
  ];
begin
  for v_policy in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename = any(v_tables)
      and cmd <> 'SELECT'
  loop
    execute format(
      'drop policy if exists %I on public.%I',
      v_policy.policyname,
      v_policy.tablename
    );
  end loop;

  foreach v_table in array v_tables loop
    execute format(
      'revoke all on table public.%I from public, anon, authenticated',
      v_table
    );
    execute format(
      'grant select on table public.%I to anon, authenticated',
      v_table
    );
    execute format(
      'grant all on table public.%I to service_role',
      v_table
    );
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Order status transition state machine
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
  v_prev_rank integer;
  v_next_rank integer;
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

  -- Terminal states cannot move again. Shipped orders can only complete.
  -- Exception is a recoverable hold and may move to any non-completed state.
  -- Otherwise statuses only move forward in the fulfillment flow; backward
  -- moves are rejected so inventory and audit history cannot be reversed.
  if v_prev_status = 'canceled' then
    return jsonb_build_object(
      'changed', false,
      'error', format('invalid_transition: Canceled orders cannot change status (requested %s).', v_next_status)
    );
  end if;
  if v_prev_status = 'completed' then
    return jsonb_build_object(
      'changed', false,
      'error', format('invalid_transition: Completed orders cannot change status (requested %s).', v_next_status)
    );
  end if;
  if v_prev_status = 'shipped' and v_next_status not in ('completed', 'exception') then
    return jsonb_build_object(
      'changed', false,
      'error', format('invalid_transition: Shipped orders can only move to completed or exception (requested %s).', v_next_status)
    );
  end if;

  if v_prev_status <> 'exception' and v_next_status <> 'exception' then
    v_prev_rank := case v_prev_status
      when 'new' then 1
      when 'awaiting_fulfillment' then 2
      when 'picking' then 3
      when 'packed' then 4
      when 'shipped' then 5
      when 'completed' then 6
      when 'canceled' then 7
      else null
    end;
    v_next_rank := case v_next_status
      when 'new' then 1
      when 'awaiting_fulfillment' then 2
      when 'picking' then 3
      when 'packed' then 4
      when 'shipped' then 5
      when 'completed' then 6
      when 'canceled' then 7
      else null
    end;
    if v_prev_rank is not null and v_next_rank is not null and v_next_rank < v_prev_rank then
      return jsonb_build_object(
        'changed', false,
        'error', format('invalid_transition: Cannot move order status backward from %s to %s.', v_prev_status, v_next_status)
      );
    end if;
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

revoke all on function public.transition_order_status_atomic(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.transition_order_status_atomic(uuid, uuid, text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Atomic print counter with audit event
-- ---------------------------------------------------------------------------

create or replace function public.register_pick_list_print_atomic(
  p_business_id uuid,
  p_pick_list_id uuid,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_list public.pick_lists%rowtype;
  v_updated public.pick_lists%rowtype;
  v_batch_label text;
  v_event_id uuid;
begin
  v_actor := public.resolve_deckledger_actor(
    p_business_id,
    array['owner', 'admin', 'staff'],
    p_actor_id
  );

  select *
  into v_list
  from public.pick_lists
  where id = p_pick_list_id
    and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'pick_list_not_found', 'error', 'Pick list not found.');
  end if;

  update public.pick_lists
  set print_count = coalesce(print_count, 0) + 1,
      printed_at = now(),
      updated_at = now()
  where id = p_pick_list_id
    and business_id = p_business_id
  returning * into v_updated;

  v_batch_label := coalesce(
    nullif(btrim(v_updated.batch_number), ''),
    nullif(btrim(v_updated.name), ''),
    v_updated.id::text
  );

  insert into public.pick_batch_events (
    business_id,
    pick_list_id,
    action,
    details,
    performed_by
  )
  values (
    p_business_id,
    p_pick_list_id,
    'register_print',
    jsonb_build_object(
      'batchNumber', v_batch_label,
      'printCount', v_updated.print_count,
      'startedPicking', false,
      'status', v_updated.status,
      'trigger', 'print',
      'initiatedBy', v_actor,
      'initiatedByType', 'user'
    ),
    v_actor
  )
  returning id into v_event_id;

  return jsonb_build_object(
    'ok', true,
    'status', v_updated.status,
    'listStatus', v_updated.status,
    'printCount', v_updated.print_count,
    'batchNumber', v_batch_label,
    'eventId', v_event_id
  );
end;
$$;

revoke all on function public.register_pick_list_print_atomic(uuid, uuid, uuid) from public, anon;
grant execute on function public.register_pick_list_print_atomic(uuid, uuid, uuid) to authenticated, service_role;
