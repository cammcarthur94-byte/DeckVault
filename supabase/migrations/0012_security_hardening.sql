-- DeckLedger Migration 0012: Security hardening
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.
--
-- 1. Restrict inventory stock RPC execution to authenticated business staff
--    or the service role, with an explicit tenant membership check.
-- 2. Restrict global reference catalog writes to the service role.
-- 3. Tighten execute privileges on other SECURITY DEFINER write RPCs.

-- ============================================================================
-- 1. apply_inventory_stock_event: tenant authorization + safe execute grants
-- ============================================================================
create or replace function public.apply_inventory_stock_event(
  p_business_id uuid,
  p_event_key text,
  p_marketplace text,
  p_external_order_id text,
  p_connection_id uuid,
  p_order_id uuid,
  p_event_type text,
  p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_item jsonb;
  v_item_id uuid;
  v_qty integer;
  v_inv record;
  v_available_before integer;
  v_next_qty integer;
  v_next_reserved integer;
  v_next_sold integer;
  v_oversold integer;
  v_delta integer;
  v_movement_type text;
  v_lines jsonb := '[]'::jsonb;
  v_status text := 'processed';
  v_oversold_total integer := 0;
  v_total_qty integer := 0;
begin
  -- Service-role callers (cron/webhooks) bypass user membership checks.
  -- User-scoped callers must be an owner/admin/staff member of the tenant.
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null
       or not public.has_business_role(p_business_id, array['owner', 'admin', 'staff']) then
      return jsonb_build_object('status', 'failed', 'error', 'Forbidden');
    end if;
  end if;

  if p_event_type not in ('sale', 'cancellation', 'refund', 'restock') then
    return jsonb_build_object('status', 'failed', 'error', 'Invalid event type');
  end if;

  insert into public.inventory_order_events (
    business_id, marketplace, external_order_id, event_key, event_type,
    connection_id, order_id, quantity, status
  )
  values (
    p_business_id, p_marketplace, p_external_order_id, p_event_key, p_event_type,
    p_connection_id, p_order_id, 0, 'processed'
  )
  on conflict (business_id, marketplace, event_key) do nothing
  returning id into v_event_id;

  if v_event_id is null then
    return jsonb_build_object('status', 'duplicate', 'event_key', p_event_key);
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    begin
      v_item_id := (v_item->>'inventory_item_id')::uuid;
    exception when others then
      continue;
    end;
    v_qty := greatest(0, coalesce((v_item->>'quantity')::integer, 0));
    if v_item_id is null or v_qty = 0 then
      continue;
    end if;

    select id, quantity, reserved_quantity, sold_quantity, location_id
      into v_inv
      from public.inventory_items
      where id = v_item_id and business_id = p_business_id
      for update;

    if not found then
      v_lines := v_lines || jsonb_build_object(
        'inventory_item_id', v_item_id,
        'quantity', v_qty,
        'status', 'not_found'
      );
      continue;
    end if;

    v_available_before := greatest(
      0,
      coalesce(v_inv.quantity, 0) - coalesce(v_inv.reserved_quantity, 0)
    );
    v_oversold := 0;

    if p_event_type = 'sale' then
      v_oversold := greatest(0, v_qty - v_available_before);
      v_delta := least(v_qty, greatest(0, coalesce(v_inv.quantity, 0)));
      v_next_qty := greatest(0, coalesce(v_inv.quantity, 0) - v_delta);
      v_next_reserved := least(coalesce(v_inv.reserved_quantity, 0), v_next_qty);
      v_next_sold := coalesce(v_inv.sold_quantity, 0) + v_delta;
      v_movement_type := 'order_fulfill';
    elsif p_event_type in ('cancellation', 'refund') then
      v_delta := v_qty;
      v_next_qty := coalesce(v_inv.quantity, 0) + v_qty;
      v_next_reserved := coalesce(v_inv.reserved_quantity, 0);
      v_next_sold := greatest(0, coalesce(v_inv.sold_quantity, 0) - v_qty);
      v_movement_type := 'order_cancel';
    else
      v_delta := v_qty;
      v_next_qty := coalesce(v_inv.quantity, 0) + v_qty;
      v_next_reserved := coalesce(v_inv.reserved_quantity, 0);
      v_next_sold := coalesce(v_inv.sold_quantity, 0);
      v_movement_type := 'order_restock';
    end if;

    update public.inventory_items
      set quantity = v_next_qty,
          reserved_quantity = v_next_reserved,
          sold_quantity = v_next_sold,
          listing_status = case
            when v_next_qty - v_next_reserved <= 0
              and listing_status in ('unlisted', 'listed', 'partially_listed')
              then 'sold_out'
            when p_event_type in ('cancellation', 'refund', 'restock')
              and v_next_qty - v_next_reserved > 0
              and listing_status = 'sold_out'
              then 'listed'
            else listing_status
          end
      where id = v_item_id and business_id = p_business_id;

    insert into public.inventory_movements (
      business_id, inventory_item_id, from_location_id, to_location_id,
      quantity_delta, movement_type, reference_type, reference_id, notes
    )
    values (
      p_business_id,
      v_item_id,
      case when p_event_type = 'sale' then v_inv.location_id else null end,
      case when p_event_type <> 'sale' then v_inv.location_id else null end,
      case when p_event_type = 'sale' then -v_delta else v_delta end,
      v_movement_type,
      'order',
      p_order_id,
      p_marketplace || ' order ' || p_external_order_id || ' (' || p_event_type || ')'
    );

    if v_oversold > 0 then
      v_status := 'conflict';
      v_oversold_total := v_oversold_total + v_oversold;
      insert into public.inventory_conflicts (
        business_id, inventory_item_id, connection_id, conflict_type,
        severity, status, details
      )
      values (
        p_business_id,
        v_item_id,
        p_connection_id,
        'oversell',
        'critical',
        'open',
        jsonb_build_object(
          'marketplace', p_marketplace,
          'external_order_id', p_external_order_id,
          'requested_quantity', v_qty,
          'available_before', v_available_before,
          'oversold_quantity', v_oversold
        )
      );
    end if;

    v_total_qty := v_total_qty + v_qty;
    v_lines := v_lines || jsonb_build_object(
      'inventory_item_id', v_item_id,
      'quantity', v_qty,
      'available_before', v_available_before,
      'available_after', greatest(0, v_next_qty - v_next_reserved),
      'oversold', v_oversold,
      'status', case when v_oversold > 0 then 'oversold' else 'applied' end
    );
  end loop;

  update public.inventory_order_events
    set quantity = v_total_qty,
        status = v_status,
        details = jsonb_build_object(
          'lines', v_lines,
          'oversold_quantity', v_oversold_total
        )
    where id = v_event_id;

  return jsonb_build_object(
    'status', v_status,
    'event_key', p_event_key,
    'lines', v_lines,
    'oversold_quantity', v_oversold_total
  );
end;
$$;

comment on function public.apply_inventory_stock_event(
  uuid, text, text, text, uuid, uuid, text, jsonb
) is 'Applies one idempotent marketplace stock event with row locks, tenant authorization, and oversell conflict recording.';

revoke all on function public.apply_inventory_stock_event(
  uuid, text, text, text, uuid, uuid, text, jsonb
) from public, anon, authenticated;
grant execute on function public.apply_inventory_stock_event(
  uuid, text, text, text, uuid, uuid, text, jsonb
) to authenticated, service_role;

-- ============================================================================
-- 2. Global reference catalog tables: read-only for users, writes via service
--    role only. Service-role clients bypass RLS.
-- ============================================================================
drop policy if exists "card_catalog_insert_authenticated" on public.card_catalog;
drop policy if exists "card_catalog_update_authenticated" on public.card_catalog;
drop policy if exists "market_prices_insert_authenticated" on public.market_prices;

revoke insert, update, delete, truncate on public.card_catalog from public, anon, authenticated;
revoke insert, update, delete, truncate on public.market_prices from public, anon, authenticated;

-- ============================================================================
-- 3. Other privileged SECURITY DEFINER write RPCs: remove PUBLIC/anon execute
--    and keep authenticated + service_role grants.
-- ============================================================================
revoke all on function public.apply_inventory_import_row(
  uuid, uuid, uuid, uuid, text, uuid, jsonb, integer, text, text
) from public, anon, authenticated;
grant execute on function public.apply_inventory_import_row(
  uuid, uuid, uuid, uuid, text, uuid, jsonb, integer, text, text
) to authenticated, service_role;

revoke all on function public.rollback_inventory_import_row(
  uuid, uuid, uuid, uuid
) from public, anon, authenticated;
grant execute on function public.rollback_inventory_import_row(
  uuid, uuid, uuid, uuid
) to authenticated, service_role;

revoke all on function public.combine_inventory_items(
  uuid, uuid, text, uuid[], uuid, text, uuid, jsonb
) from public, anon, authenticated;
grant execute on function public.combine_inventory_items(
  uuid, uuid, text, uuid[], uuid, text, uuid, jsonb
) to authenticated, service_role;

revoke all on function public.undo_inventory_merge(
  uuid, uuid, uuid
) from public, anon, authenticated;
grant execute on function public.undo_inventory_merge(
  uuid, uuid, uuid
) to authenticated, service_role;
