-- DeckLedger Migration 0040: Safe undo for a mobile duplicate scan add.
--
-- The mobile scanner asks the user before adding another copy of a card that
-- was already saved in the same session. When the user confirms by mistake,
-- the 5-second Undo action calls this RPC. It locks the scan item and stock
-- row, refuses to remove stock that has already been reserved or sold, and
-- restores the scan item to "matched" so it can be reviewed or added again.

create or replace function public.undo_scan_item_inventory_add(
  p_business_id uuid,
  p_scan_item_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scan public.scan_items;
  v_inv public.inventory_items;
  v_movement public.inventory_movements;
  v_remaining_qty integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null
       or not public.has_business_role(p_business_id, array['owner', 'admin', 'staff']) then
      return jsonb_build_object('status', 'forbidden', 'error', 'Forbidden');
    end if;
  end if;

  select * into v_scan
  from public.scan_items
  where id = p_scan_item_id
    and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found', 'error', 'Scan item not found.');
  end if;

  if v_scan.status <> 'added_to_inventory' then
    return jsonb_build_object('status', 'not_added', 'error', 'Scan item is not in inventory.');
  end if;

  select * into v_movement
  from public.inventory_movements
  where business_id = p_business_id
    and reference_type = 'scan_item'
    and reference_id = p_scan_item_id
    and movement_type = 'scan_in'
  order by created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found', 'error', 'Inventory movement not found.');
  end if;

  select * into v_inv
  from public.inventory_items
  where id = v_movement.inventory_item_id
    and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found', 'error', 'Inventory item not found.');
  end if;

  if coalesce(v_inv.reserved_quantity, 0) > 0 then
    return jsonb_build_object(
      'status', 'conflict',
      'error', 'This copy is reserved or sold, so it cannot be undone from the phone.'
    );
  end if;

  if coalesce(v_inv.quantity, 0) < greatest(1, coalesce(v_movement.quantity_delta, 1)) then
    return jsonb_build_object(
      'status', 'conflict',
      'error', 'Stock changed after the scan. Review inventory before removing a copy.'
    );
  end if;

  v_remaining_qty := coalesce(v_inv.quantity, 0) - greatest(1, coalesce(v_movement.quantity_delta, 1));

  delete from public.inventory_movements
  where id = v_movement.id
    and business_id = p_business_id;

  if v_remaining_qty <= 0
     and coalesce(v_inv.scan_variant_key, '') <> ''
     and not exists (
       select 1 from public.inventory_movements
       where inventory_item_id = v_inv.id
         and business_id = p_business_id
     ) then
    delete from public.inventory_items
    where id = v_inv.id
      and business_id = p_business_id;
  else
    update public.inventory_items
      set quantity = v_remaining_qty
      where id = v_inv.id
        and business_id = p_business_id;

    insert into public.inventory_movements (
      business_id, inventory_item_id, from_location_id, to_location_id,
      quantity_delta, movement_type, reference_type, reference_id, notes, performed_by
    )
    values (
      p_business_id,
      v_inv.id,
      null,
      null,
      -greatest(1, coalesce(v_movement.quantity_delta, 1)),
      'manual_adjustment',
      'scan_item_undo',
      p_scan_item_id,
      'Undo duplicate mobile scan add',
      coalesce(auth.uid(), v_movement.performed_by)
    );
  end if;

  update public.scan_items
    set status = 'matched',
        inventory_item_id = null,
        error_message = null,
        review_reason = null
    where id = p_scan_item_id
      and business_id = p_business_id;

  return jsonb_build_object(
    'status', 'undone',
    'inventory_item_id', v_inv.id,
    'quantity', v_remaining_qty
  );
end;
$$;

revoke all on function public.undo_scan_item_inventory_add(uuid, uuid) from public, anon, authenticated;
grant execute on function public.undo_scan_item_inventory_add(uuid, uuid) to authenticated, service_role;
