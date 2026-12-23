-- DeckLedger Migration 0013: Inventory accuracy and synchronization
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI.
--
-- 1. Keep location allocations consistent when quantity and location change
--    together.
-- 2. Validate inventory-location tenant relationships before writes.
-- 3. Add an atomic, idempotent scan-item add-to-inventory RPC.

-- ============================================================================
-- 1. Allocation trigger: location changes are authoritative even when quantity
--    also changes. Quantity-only changes still adjust existing split rows.
-- ============================================================================
create or replace function public.sync_inventory_allocations_on_item_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alloc record;
  v_remaining integer;
  v_delta integer;
begin
  if new.archived_at is not null and old.archived_at is null then
    return new;
  end if;

  if not exists (
    select 1 from public.inventory_item_locations where inventory_item_id = new.id
  ) then
    return new;
  end if;

  if new.location_id is distinct from old.location_id then
    delete from public.inventory_item_locations where inventory_item_id = new.id;
    if coalesce(new.quantity, 0) > 0 then
      insert into public.inventory_item_locations (
        business_id, inventory_item_id, location_id, quantity
      )
      values (new.business_id, new.id, new.location_id, new.quantity);
    end if;
    return new;
  end if;

  if coalesce(new.quantity, 0) < coalesce(old.quantity, 0) then
    v_remaining := coalesce(old.quantity, 0) - coalesce(new.quantity, 0);
    for v_alloc in
      select id, quantity
      from public.inventory_item_locations
      where inventory_item_id = new.id and quantity > 0
      order by quantity desc, location_id nulls last, id
    loop
      exit when v_remaining <= 0;
      v_delta := least(v_alloc.quantity, v_remaining);
      update public.inventory_item_locations
        set quantity = quantity - v_delta
        where id = v_alloc.id;
      v_remaining := v_remaining - v_delta;
    end loop;
    delete from public.inventory_item_locations
      where inventory_item_id = new.id and quantity <= 0;
  elsif coalesce(new.quantity, 0) > coalesce(old.quantity, 0) then
    v_delta := coalesce(new.quantity, 0) - coalesce(old.quantity, 0);
    update public.inventory_item_locations
      set quantity = quantity + v_delta
      where inventory_item_id = new.id
        and location_id is not distinct from new.location_id;
    if not found then
      insert into public.inventory_item_locations (
        business_id, inventory_item_id, location_id, quantity
      )
      values (new.business_id, new.id, new.location_id, v_delta);
    end if;
  end if;

  return new;
end;
$$;

-- ============================================================================
-- 2. Validate that inventory location references stay inside one business.
-- ============================================================================
create or replace function public.validate_inventory_location_relationship()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.location_id is not null then
    if not exists (
      select 1
      from public.inventory_locations
      where id = new.location_id
        and business_id = new.business_id
    ) then
      raise exception 'Inventory location does not belong to this business.'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists validate_inventory_item_location on public.inventory_items;
create trigger validate_inventory_item_location
  before insert or update of location_id, business_id on public.inventory_items
  for each row execute function public.validate_inventory_location_relationship();

drop trigger if exists validate_inventory_item_allocation_location on public.inventory_item_locations;
create trigger validate_inventory_item_allocation_location
  before insert or update of location_id, business_id on public.inventory_item_locations
  for each row execute function public.validate_inventory_location_relationship();

-- ============================================================================
-- 3. Atomic, idempotent scan add-to-inventory.
--
-- The scan item row is locked first. Concurrent calls for the same scan item
-- serialize: only one can add stock or create a movement; the other returns
-- already_added without changing inventory. All writes happen in one
-- transaction, so a failure rolls back every part.
-- ============================================================================
create or replace function public.add_scan_item_to_inventory(
  p_business_id uuid,
  p_user_id uuid,
  p_scan_item_id uuid,
  p_existing_inventory_item_id uuid,
  p_new_item jsonb,
  p_quantity integer,
  p_location_id uuid,
  p_notes text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scan public.scan_items;
  v_inv public.inventory_items;
  v_existing_movement_id uuid;
  v_inventory_item_id uuid;
  v_sku text;
  v_qty integer := greatest(1, coalesce(p_quantity, 1));
  v_user_id uuid := coalesce(auth.uid(), p_user_id);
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

  select id, inventory_item_id into v_existing_movement_id, v_inventory_item_id
  from public.inventory_movements
  where business_id = p_business_id
    and reference_type = 'scan_item'
    and reference_id = p_scan_item_id
  order by created_at asc
  limit 1;

  if v_existing_movement_id is not null then
    update public.scan_items
      set status = 'added_to_inventory',
          inventory_item_id = coalesce(inventory_item_id, v_inventory_item_id),
          target_location_id = coalesce(target_location_id, p_location_id)
      where id = p_scan_item_id
        and business_id = p_business_id;
    return jsonb_build_object(
      'status', 'already_added',
      'inventory_item_id', v_inventory_item_id,
      'quantity', 0
    );
  end if;

  if v_scan.status = 'added_to_inventory' then
    return jsonb_build_object(
      'status', 'already_added',
      'inventory_item_id', v_scan.inventory_item_id,
      'quantity', 0
    );
  end if;

  if v_scan.status <> 'matched' then
    return jsonb_build_object(
      'status', 'invalid',
      'error', 'Scan item requires verification before adding to inventory.'
    );
  end if;

  if p_location_id is not null then
    if not exists (
      select 1 from public.inventory_locations
      where id = p_location_id
        and business_id = p_business_id
        and is_archived = false
    ) then
      return jsonb_build_object(
        'status', 'invalid',
        'error', 'Selected inventory location was not found or is archived.'
      );
    end if;
  end if;

  if p_existing_inventory_item_id is not null then
    select * into v_inv
    from public.inventory_items
    where id = p_existing_inventory_item_id
      and business_id = p_business_id
      and archived_at is null
      and merged_into_item_id is null
    for update;

    if not found then
      return jsonb_build_object(
        'status', 'invalid',
        'error', 'Existing inventory item was not found.'
      );
    end if;

    update public.inventory_items
      set quantity = coalesce(quantity, 0) + v_qty
      where id = v_inv.id
        and business_id = p_business_id;

    v_inventory_item_id := v_inv.id;
    v_sku := v_inv.sku;
  else
    if p_new_item is null or jsonb_typeof(p_new_item) <> 'object' then
      return jsonb_build_object('status', 'invalid', 'error', 'New inventory item data is required.');
    end if;

    insert into public.inventory_items (
      business_id, sku, card_catalog_id, card_name, game_slug, set_name,
      card_number, printing, language, rarity, finish, condition, quantity,
      reserved_quantity, acquisition_cost, estimated_market_value, currency,
      location_id, listing_status, image_url
    )
    values (
      p_business_id,
      coalesce(nullif(p_new_item->>'sku', ''), 'SCAN-' || replace(gen_random_uuid()::text, '-', '')),
      nullif(p_new_item->>'card_catalog_id', '')::uuid,
      coalesce(nullif(p_new_item->>'card_name', ''), 'Unidentified Card'),
      coalesce(nullif(p_new_item->>'game_slug', ''), 'pokemon'),
      nullif(p_new_item->>'set_name', ''),
      nullif(p_new_item->>'card_number', ''),
      nullif(p_new_item->>'printing', ''),
      coalesce(nullif(p_new_item->>'language', ''), 'en'),
      nullif(p_new_item->>'rarity', ''),
      nullif(p_new_item->>'finish', ''),
      coalesce(nullif(p_new_item->>'condition', ''), 'near_mint'),
      v_qty,
      0,
      nullif(p_new_item->>'acquisition_cost', '')::numeric,
      nullif(p_new_item->>'estimated_market_value', '')::numeric,
      coalesce(nullif(p_new_item->>'currency', ''), 'USD'),
      p_location_id,
      'unlisted',
      nullif(p_new_item->>'image_url', '')
    )
    returning id, sku into v_inventory_item_id, v_sku;
  end if;

  insert into public.inventory_movements (
    business_id, inventory_item_id, from_location_id, to_location_id,
    quantity_delta, movement_type, reference_type, reference_id, notes, performed_by
  )
  values (
    p_business_id,
    v_inventory_item_id,
    null,
    p_location_id,
    v_qty,
    'scan_in',
    'scan_item',
    p_scan_item_id,
    p_notes,
    v_user_id
  );

  update public.scan_items
    set status = 'added_to_inventory',
        inventory_item_id = v_inventory_item_id,
        target_location_id = coalesce(p_location_id, target_location_id)
    where id = p_scan_item_id
      and business_id = p_business_id;

  return jsonb_build_object(
    'status', 'added',
    'inventory_item_id', v_inventory_item_id,
    'sku', v_sku,
    'quantity', v_qty
  );
end;
$$;

comment on function public.add_scan_item_to_inventory(
  uuid, uuid, uuid, uuid, jsonb, integer, uuid, text
) is 'Atomically and idempotently adds one verified scan item to inventory with stock, movement, allocation and scan status updates.';

revoke all on function public.add_scan_item_to_inventory(
  uuid, uuid, uuid, uuid, jsonb, integer, uuid, text
) from public, anon, authenticated;
grant execute on function public.add_scan_item_to_inventory(
  uuid, uuid, uuid, uuid, jsonb, integer, uuid, text
) to authenticated, service_role;

create index if not exists idx_inventory_movements_scan_item_ref
  on public.inventory_movements(business_id, reference_id)
  where reference_type = 'scan_item';
