-- DeckLedger Migration 0008: Safe Undo Merge, Acquisition Cost Lots,
-- and Bulk Editing fields (tags, needs_review). Apply after 0007.

-- 1. Bulk editing columns on inventory_items
alter table public.inventory_items
  add column if not exists tags text[] not null default '{}',
  add column if not exists needs_review boolean not null default false;

create index if not exists idx_inventory_items_needs_review
  on public.inventory_items(business_id, needs_review)
  where needs_review = true and archived_at is null;

-- 2. Undo tracking columns on inventory_merges
alter table public.inventory_merges
  add column if not exists undone_at timestamptz,
  add column if not exists undone_by uuid references auth.users(id) on delete set null;

-- Allow updating undone_at/undone_by for tenant members with write roles
drop policy if exists "inventory_merges_tenant_update" on public.inventory_merges;
create policy "inventory_merges_tenant_update" on public.inventory_merges
  for update using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));

-- 3. Allow inventory_merge_undo movement type
alter table public.inventory_movements
  drop constraint if exists inventory_movements_movement_type_check;

alter table public.inventory_movements
  add constraint inventory_movements_movement_type_check
  check (
    movement_type in (
      'scan_in',
      'csv_import',
      'manual_adjustment',
      'location_move',
      'order_reserve',
      'order_fulfill',
      'order_cancel',
      'order_cancellation',
      'order_restock',
      'marketplace_sale',
      'inventory_merge',
      'inventory_merge_undo'
    )
  );

-- 4. Preserved acquisition cost lots (so combining cards never loses per-lot cost basis)
create table if not exists public.inventory_cost_lots (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete cascade,
  source_inventory_item_id uuid references public.inventory_items(id) on delete set null,
  source_merge_id uuid references public.inventory_merges(id) on delete set null,
  quantity integer not null check (quantity >= 0),
  unit_cost numeric(12, 2),
  currency text not null default 'USD',
  source_sku text,
  acquired_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_cost_lots_item
  on public.inventory_cost_lots(business_id, inventory_item_id);
create index if not exists idx_inventory_cost_lots_merge
  on public.inventory_cost_lots(business_id, source_merge_id)
  where source_merge_id is not null;

alter table public.inventory_cost_lots enable row level security;

drop policy if exists "inventory_cost_lots_tenant_select" on public.inventory_cost_lots;
create policy "inventory_cost_lots_tenant_select" on public.inventory_cost_lots
  for select using (public.is_business_member(business_id));
drop policy if exists "inventory_cost_lots_tenant_insert" on public.inventory_cost_lots;
create policy "inventory_cost_lots_tenant_insert" on public.inventory_cost_lots
  for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "inventory_cost_lots_tenant_delete" on public.inventory_cost_lots;
create policy "inventory_cost_lots_tenant_delete" on public.inventory_cost_lots
  for delete using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));

-- 5. Atomic safe Undo Merge RPC
-- Validates that no subsequent sales, transfers, or stock changes happened
-- after the merge. If safe, restores all original inventory records,
-- quantities, locations, attributes, and marketplace listing mappings.
create or replace function public.undo_inventory_merge(
  p_business_id uuid,
  p_user_id uuid,
  p_merge_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := coalesce(auth.uid(), p_user_id);
  v_merge public.inventory_merges;
  v_canonical public.inventory_items;
  v_subsequent_movements jsonb := '[]'::jsonb;
  v_blocking_reasons text[] := array[]::text[];
  v_rec jsonb;
  v_loc jsonb;
  v_map jsonb;
  v_item_id uuid;
  v_now timestamptz := now();
  v_restored_count integer := 0;
begin
  if not public.has_business_role(p_business_id, array['owner', 'admin', 'staff']) then
    return jsonb_build_object('status', 'forbidden', 'error', 'Forbidden');
  end if;

  select * into v_merge
  from public.inventory_merges
  where id = p_merge_id and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found', 'error', 'Merge record not found.');
  end if;

  if v_merge.undone_at is not null then
    return jsonb_build_object(
      'status', 'already_undone',
      'error', 'This combine has already been undone.'
    );
  end if;

  -- Lock canonical row and all archived source rows in deterministic order
  perform id
  from public.inventory_items
  where business_id = p_business_id
    and id = any(v_merge.source_inventory_item_ids)
  order by id
  for update;

  select * into v_canonical
  from public.inventory_items
  where id = v_merge.canonical_inventory_item_id
    and business_id = p_business_id;

  if not found then
    return jsonb_build_object(
      'status', 'unsafe',
      'error', 'The combined inventory record no longer exists.',
      'reasons', jsonb_build_array('The combined inventory record was deleted or removed.')
    );
  end if;

  if v_canonical.archived_at is not null or v_canonical.merged_into_item_id is not null then
    v_blocking_reasons := array_append(
      v_blocking_reasons,
      'This record was later combined into another inventory merge. Undo the newer merge first.'
    );
  end if;

  if coalesce(v_canonical.quantity, 0) <> coalesce(v_merge.final_quantity, 0) then
    v_blocking_reasons := array_append(
      v_blocking_reasons,
      format(
        'Quantity changed from %s to %s after the combine.',
        coalesce(v_merge.final_quantity, 0),
        coalesce(v_canonical.quantity, 0)
      )
    );
  end if;

  if coalesce(v_canonical.reserved_quantity, 0) <> coalesce(v_merge.final_reserved, 0) then
    v_blocking_reasons := array_append(
      v_blocking_reasons,
      format(
        'Reserved stock changed from %s to %s after the combine.',
        coalesce(v_merge.final_reserved, 0),
        coalesce(v_canonical.reserved_quantity, 0)
      )
    );
  end if;

  -- Check for any subsequent sales, transfers, or adjustments after merge creation
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'movement_type', m.movement_type,
        'quantity_delta', m.quantity_delta,
        'notes', m.notes,
        'created_at', m.created_at
      )
      order by m.created_at desc
    ),
    '[]'::jsonb
  )
  into v_subsequent_movements
  from public.inventory_movements m
  where m.business_id = p_business_id
    and m.inventory_item_id = v_merge.canonical_inventory_item_id
    and m.created_at > v_merge.created_at + interval '2 seconds'
    and m.movement_type in (
      'marketplace_sale',
      'order_reserve',
      'order_fulfill',
      'order_cancel',
      'order_cancellation',
      'order_restock',
      'location_move',
      'manual_adjustment',
      'inventory_merge'
    );

  if jsonb_array_length(v_subsequent_movements) > 0 then
    v_blocking_reasons := array_append(
      v_blocking_reasons,
      format(
        '%s stock movement(s) (sales, transfers, or adjustments) occurred after this combine.',
        jsonb_array_length(v_subsequent_movements)
      )
    );
  end if;

  if array_length(v_blocking_reasons, 1) > 0 then
    return jsonb_build_object(
      'status', 'unsafe',
      'error', 'Cannot automatically undo this combine because inventory changed afterward.',
      'reasons', to_jsonb(v_blocking_reasons),
      'subsequentMovements', v_subsequent_movements
    );
  end if;

  -- Safe to undo: restore all original inventory rows from snapshot
  for v_rec in select * from jsonb_array_elements(v_merge.original_records) loop
    v_item_id := (v_rec->>'id')::uuid;
    update public.inventory_items
      set archived_at = null,
          archived_by = null,
          merged_into_item_id = null,
          quantity = coalesce((v_rec->>'quantity')::integer, quantity),
          reserved_quantity = coalesce((v_rec->>'reserved_quantity')::integer, reserved_quantity),
          sold_quantity = coalesce((v_rec->>'sold_quantity')::integer, sold_quantity),
          acquisition_cost = case
            when v_rec ? 'acquisition_cost' and v_rec->>'acquisition_cost' is not null
            then (v_rec->>'acquisition_cost')::numeric
            else null
          end,
          estimated_market_value = case
            when v_rec ? 'estimated_market_value' and v_rec->>'estimated_market_value' is not null
            then (v_rec->>'estimated_market_value')::numeric
            else null
          end,
          listing_price = case
            when v_rec ? 'listing_price' and v_rec->>'listing_price' is not null
            then (v_rec->>'listing_price')::numeric
            else null
          end,
          location_id = case
            when v_rec ? 'location_id' and v_rec->>'location_id' is not null and btrim(v_rec->>'location_id') <> ''
            then (v_rec->>'location_id')::uuid
            else null
          end
      where id = v_item_id and business_id = p_business_id;
    v_restored_count := v_restored_count + 1;
  end loop;

  -- Restore original location allocations
  delete from public.inventory_item_locations
  where business_id = p_business_id
    and inventory_item_id = any(v_merge.source_inventory_item_ids);

  for v_loc in select * from jsonb_array_elements(v_merge.original_locations) loop
    if coalesce((v_loc->>'quantity')::integer, 0) > 0 then
      insert into public.inventory_item_locations (
        business_id, inventory_item_id, location_id, quantity
      ) values (
        p_business_id,
        (v_loc->>'inventory_item_id')::uuid,
        case
          when v_loc ? 'location_id' and v_loc->>'location_id' is not null and btrim(v_loc->>'location_id') <> ''
          then (v_loc->>'location_id')::uuid
          else null
        end,
        (v_loc->>'quantity')::integer
      );
    end if;
  end loop;

  -- Restore marketplace listing mappings back to their original inventory items
  for v_map in select * from jsonb_array_elements(v_merge.marketplace_mappings) loop
    if v_map ? 'listing_id' and (v_map ? 'inventory_item_id' or v_map ? 'from_inventory_item_id') then
      update public.marketplace_listings
        set inventory_item_id = coalesce(
              nullif(v_map->>'inventory_item_id', '')::uuid,
              nullif(v_map->>'from_inventory_item_id', '')::uuid
            ),
            updated_at = v_now
        where id = (v_map->>'listing_id')::uuid
          and business_id = p_business_id;
    end if;
  end loop;

  -- Remove cost lots created specifically by this merge
  delete from public.inventory_cost_lots
  where business_id = p_business_id
    and source_merge_id = v_merge.id;

  -- Record audit movement
  insert into public.inventory_movements (
    business_id, inventory_item_id, quantity_delta, movement_type, notes, performed_by
  ) values (
    p_business_id,
    v_merge.canonical_inventory_item_id,
    0,
    'inventory_merge_undo',
    format('Undid combine of %s records (merge %s)', v_restored_count, left(v_merge.id::text, 8)),
    v_user_id
  );

  update public.inventory_merges
    set undone_at = v_now,
        undone_by = v_user_id
    where id = v_merge.id;

  return jsonb_build_object(
    'status', 'ok',
    'mergeId', v_merge.id,
    'restoredCount', v_restored_count,
    'restoredItemIds', v_merge.source_inventory_item_ids
  );
end;
$$;

grant execute on function public.undo_inventory_merge(uuid, uuid, uuid) to authenticated, service_role;
