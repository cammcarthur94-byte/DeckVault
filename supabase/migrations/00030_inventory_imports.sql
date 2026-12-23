-- DeckLedger Migration 0003: Universal inventory CSV import history, rows, identifiers and safe row apply
-- Additive only: existing inventory_items rows remain valid and nullable columns stay empty for old rows.

alter table public.inventory_items
  add column if not exists set_code text,
  add column if not exists edition text,
  add column if not exists external_source text,
  add column if not exists external_product_id text,
  add column if not exists tcgplayer_product_id text,
  add column if not exists tcgplayer_sku_id text,
  add column if not exists scryfall_id text,
  add column if not exists marketplace_listing_id text,
  add column if not exists image_url text,
  add column if not exists import_fingerprint text;

create unique index if not exists idx_inventory_items_import_fingerprint
  on public.inventory_items(business_id, import_fingerprint)
  where import_fingerprint is not null;

create table if not exists public.inventory_imports (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_by_label text,
  source_platform text not null default 'generic',
  filename text,
  file_hash text not null,
  status text not null default 'queued' check (
    status in ('queued', 'processing', 'completed', 'partial', 'failed', 'rolled_back', 'rollback_partial')
  ),
  total_rows integer not null default 0,
  valid_rows integer not null default 0,
  matched_rows integer not null default 0,
  review_rows integer not null default 0,
  unmatched_rows integer not null default 0,
  invalid_rows integer not null default 0,
  duplicate_rows integer not null default 0,
  imported_rows integer not null default 0,
  updated_rows integer not null default 0,
  skipped_rows integer not null default 0,
  failed_rows integer not null default 0,
  duplicate_strategy text not null default 'skip',
  location_mapping jsonb not null default '{}'::jsonb,
  default_location_id uuid references public.inventory_locations(id) on delete set null,
  column_mapping jsonb not null default '{}'::jsonb,
  options jsonb not null default '{}'::jsonb,
  error_message text,
  rollback_summary jsonb,
  completed_at timestamptz,
  rolled_back_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_inventory_imports_business_created
  on public.inventory_imports(business_id, created_at desc);

create table if not exists public.inventory_import_rows (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.inventory_imports(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  row_index integer not null,
  status text not null default 'pending' check (
    status in ('pending', 'matched', 'needs_review', 'unmatched', 'invalid', 'imported', 'updated', 'skipped', 'failed', 'reverted')
  ),
  raw_row jsonb not null default '{}'::jsonb,
  normalized_row jsonb not null default '{}'::jsonb,
  match_result jsonb,
  match_status text,
  match_confidence numeric(5, 4),
  match_method text,
  duplicate_info jsonb,
  planned_action text,
  errors jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  applied_item_id uuid references public.inventory_items(id) on delete set null,
  applied_action text,
  before_snapshot jsonb,
  after_snapshot jsonb,
  review_reason text,
  correction_history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (import_id, row_index)
);

create index if not exists idx_inventory_import_rows_import_status
  on public.inventory_import_rows(import_id, status, row_index);

alter table public.inventory_import_rows
  add column if not exists correction_history jsonb not null default '[]'::jsonb;

alter table public.inventory_imports enable row level security;
alter table public.inventory_import_rows enable row level security;

drop policy if exists "inventory_imports_tenant_select" on public.inventory_imports;
create policy "inventory_imports_tenant_select" on public.inventory_imports
  for select using (public.is_business_member(business_id));
drop policy if exists "inventory_imports_tenant_insert" on public.inventory_imports;
create policy "inventory_imports_tenant_insert" on public.inventory_imports
  for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "inventory_imports_tenant_update" on public.inventory_imports;
create policy "inventory_imports_tenant_update" on public.inventory_imports
  for update using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "inventory_imports_tenant_delete" on public.inventory_imports;
create policy "inventory_imports_tenant_delete" on public.inventory_imports
  for delete using (public.has_business_role(business_id, array['owner', 'admin']));

drop policy if exists "inventory_import_rows_tenant_select" on public.inventory_import_rows;
create policy "inventory_import_rows_tenant_select" on public.inventory_import_rows
  for select using (public.is_business_member(business_id));
drop policy if exists "inventory_import_rows_tenant_insert" on public.inventory_import_rows;
create policy "inventory_import_rows_tenant_insert" on public.inventory_import_rows
  for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "inventory_import_rows_tenant_update" on public.inventory_import_rows;
create policy "inventory_import_rows_tenant_update" on public.inventory_import_rows
  for update using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
drop policy if exists "inventory_import_rows_tenant_delete" on public.inventory_import_rows;
create policy "inventory_import_rows_tenant_delete" on public.inventory_import_rows
  for delete using (public.has_business_role(business_id, array['owner', 'admin']));

drop trigger if exists set_updated_at on public.inventory_imports;
create trigger set_updated_at before update on public.inventory_imports
  for each row execute function public.update_updated_at_column();

drop trigger if exists set_updated_at on public.inventory_import_rows;
create trigger set_updated_at before update on public.inventory_import_rows
  for each row execute function public.update_updated_at_column();

-- Atomically apply one inventory row (item + movement + import row status).
-- SECURITY DEFINER with an explicit business membership check keeps RLS safe.
create or replace function public.apply_inventory_import_row(
  p_business_id uuid,
  p_import_id uuid,
  p_row_id uuid,
  p_user_id uuid,
  p_action text,
  p_existing_item_id uuid,
  p_item jsonb,
  p_quantity integer,
  p_notes text,
  p_import_fingerprint text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.inventory_items;
  v_existing public.inventory_items;
  v_row public.inventory_import_rows;
  v_location_id uuid;
begin
  if not public.has_business_role(p_business_id, array['owner', 'admin', 'staff']) then
    raise exception 'Forbidden';
  end if;

  -- Lock the row and refuse to apply it twice (safe retries and double submits).
  select * into v_row
  from public.inventory_import_rows
  where id = p_row_id and import_id = p_import_id and business_id = p_business_id
  for update;
  if not found then
    raise exception 'Import row not found';
  end if;
  if v_row.status in ('imported', 'updated', 'reverted') then
    raise exception 'Import row already applied';
  end if;

  if p_action = 'insert' then
    v_location_id := nullif(p_item->>'location_id', '')::uuid;
    if v_location_id is not null and not exists (
      select 1 from public.inventory_locations where id = v_location_id and business_id = p_business_id
    ) then
      raise exception 'Location not found for this business';
    end if;
    insert into public.inventory_items (
      business_id, sku, card_catalog_id, card_name, game_slug,
      set_name, set_code, card_number, printing, edition, language, rarity, finish,
      condition, quantity, reserved_quantity, acquisition_cost, estimated_market_value,
      listing_price, currency, location_id, listing_status,
      external_source, external_product_id, tcgplayer_product_id, tcgplayer_sku_id,
      scryfall_id, marketplace_listing_id, image_url, import_fingerprint
    ) values (
      p_business_id,
      p_item->>'sku',
      nullif(p_item->>'card_catalog_id', '')::uuid,
      p_item->>'card_name',
      p_item->>'game_slug',
      nullif(p_item->>'set_name', ''),
      nullif(p_item->>'set_code', ''),
      nullif(p_item->>'card_number', ''),
      nullif(p_item->>'printing', ''),
      nullif(p_item->>'edition', ''),
      coalesce(nullif(p_item->>'language', ''), 'en'),
      nullif(p_item->>'rarity', ''),
      nullif(p_item->>'finish', ''),
      coalesce(nullif(p_item->>'condition', ''), 'near_mint'),
      p_quantity,
      0,
      nullif(p_item->>'acquisition_cost', '')::numeric,
      nullif(p_item->>'estimated_market_value', '')::numeric,
      nullif(p_item->>'listing_price', '')::numeric,
      coalesce(nullif(p_item->>'currency', ''), 'USD'),
      v_location_id,
      coalesce(nullif(p_item->>'listing_status', ''), 'unlisted'),
      nullif(p_item->>'external_source', ''),
      nullif(p_item->>'external_product_id', ''),
      nullif(p_item->>'tcgplayer_product_id', ''),
      nullif(p_item->>'tcgplayer_sku_id', ''),
      nullif(p_item->>'scryfall_id', ''),
      nullif(p_item->>'marketplace_listing_id', ''),
      nullif(p_item->>'image_url', ''),
      nullif(p_import_fingerprint, '')
    ) returning * into v_item;

    if p_quantity > 0 then
      insert into public.inventory_movements (
        business_id, inventory_item_id, to_location_id, quantity_delta,
        movement_type, reference_type, reference_id, notes, performed_by
      ) values (
        p_business_id, v_item.id, v_location_id, p_quantity,
        'csv_import', 'inventory_import', p_import_id, p_notes, p_user_id
      );
    end if;

    update public.inventory_import_rows
    set status = 'imported',
        applied_item_id = v_item.id,
        applied_action = 'insert',
        after_snapshot = to_jsonb(v_item),
        review_reason = null,
        updated_at = now()
    where id = p_row_id and import_id = p_import_id and business_id = p_business_id;

    return jsonb_build_object('item_id', v_item.id, 'action', 'insert', 'after', to_jsonb(v_item));

  elsif p_action = 'merge' then
    select * into v_existing
    from public.inventory_items
    where id = p_existing_item_id and business_id = p_business_id
    for update;
    if not found then
      raise exception 'Existing inventory item not found';
    end if;

    v_location_id := coalesce(nullif(p_item->>'location_id', '')::uuid, v_existing.location_id);
    if v_location_id is not null and not exists (
      select 1 from public.inventory_locations where id = v_location_id and business_id = p_business_id
    ) then
      raise exception 'Location not found for this business';
    end if;
    update public.inventory_items
    set quantity = v_existing.quantity + p_quantity,
        estimated_market_value = coalesce(
          nullif(p_item->>'estimated_market_value', '')::numeric,
          v_existing.estimated_market_value
        ),
        listing_price = coalesce(
          nullif(p_item->>'listing_price', '')::numeric,
          v_existing.listing_price
        ),
        acquisition_cost = coalesce(
          nullif(p_item->>'acquisition_cost', '')::numeric,
          v_existing.acquisition_cost
        ),
        location_id = v_location_id,
        updated_at = now()
    where id = v_existing.id
    returning * into v_item;

    if p_quantity > 0 then
      insert into public.inventory_movements (
        business_id, inventory_item_id, to_location_id, quantity_delta,
        movement_type, reference_type, reference_id, notes, performed_by
      ) values (
        p_business_id, v_item.id, v_location_id, p_quantity,
        'csv_import', 'inventory_import', p_import_id, p_notes, p_user_id
      );
    end if;

    update public.inventory_import_rows
    set status = 'updated',
        applied_item_id = v_item.id,
        applied_action = 'merge',
        before_snapshot = to_jsonb(v_existing),
        after_snapshot = to_jsonb(v_item),
        review_reason = null,
        updated_at = now()
    where id = p_row_id and import_id = p_import_id and business_id = p_business_id;

    return jsonb_build_object('item_id', v_item.id, 'action', 'merge', 'after', to_jsonb(v_item));
  else
    raise exception 'Unsupported import action: %', p_action;
  end if;
end;
$$;

revoke all on function public.apply_inventory_import_row(uuid, uuid, uuid, uuid, text, uuid, jsonb, integer, text, text) from public;
grant execute on function public.apply_inventory_import_row(uuid, uuid, uuid, uuid, text, uuid, jsonb, integer, text, text) to authenticated;

-- Safely roll back one applied import row. Blocks if the item has later movements,
-- listings, orders, pick-list references, or repricing history.
create or replace function public.rollback_inventory_import_row(
  p_business_id uuid,
  p_import_id uuid,
  p_row_id uuid,
  p_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.inventory_import_rows;
  v_item public.inventory_items;
  v_qty integer;
  v_blocked boolean;
  v_reason text;
begin
  if not public.has_business_role(p_business_id, array['owner', 'admin']) then
    raise exception 'Forbidden';
  end if;

  select * into v_row
  from public.inventory_import_rows
  where id = p_row_id
    and import_id = p_import_id
    and business_id = p_business_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'Import row not found');
  end if;
  if v_row.status not in ('imported', 'updated') then
    return jsonb_build_object('ok', false, 'reason', 'Row is not an applied import row');
  end if;
  if v_row.applied_item_id is null then
    return jsonb_build_object('ok', false, 'reason', 'Applied inventory item no longer exists');
  end if;

  select * into v_item
  from public.inventory_items
  where id = v_row.applied_item_id and business_id = p_business_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'Applied inventory item no longer exists');
  end if;

  select exists (
    select 1 from public.inventory_movements m
    where m.inventory_item_id = v_item.id
      and not (
        coalesce(m.reference_type, '') in ('inventory_import', 'inventory_import_rollback')
        and m.reference_id = p_import_id
      )
  ) into v_blocked;
  if v_blocked then
    return jsonb_build_object('ok', false, 'reason', 'Item has later inventory movements');
  end if;

  select (
    exists (select 1 from public.marketplace_listings l where l.inventory_item_id = v_item.id)
    or exists (select 1 from public.repricing_logs r where r.inventory_item_id = v_item.id)
    or exists (select 1 from public.order_items oi where oi.inventory_item_id = v_item.id)
    or exists (select 1 from public.pick_list_items pli where pli.inventory_item_id = v_item.id)
  ) into v_blocked;
  if v_blocked then
    return jsonb_build_object('ok', false, 'reason', 'Item has listings, orders, pick-list references, or repricing history');
  end if;

  v_qty := coalesce((v_row.normalized_row->>'quantity')::integer, 0);

  if v_row.applied_action = 'insert' then
    select exists (
      select 1 from public.inventory_import_rows r
      where r.business_id = p_business_id
        and r.applied_item_id = v_item.id
        and r.id <> p_row_id
        and r.status in ('imported', 'updated')
    ) into v_blocked;
    if v_blocked then
      return jsonb_build_object('ok', false, 'reason', 'Item is also linked to another applied import row');
    end if;
    if v_item.quantity <> v_qty or coalesce(v_item.reserved_quantity, 0) <> 0 then
      return jsonb_build_object('ok', false, 'reason', 'Item quantity no longer matches the imported quantity');
    end if;
    if v_qty > 0 then
      if (select count(*) from public.inventory_movements m
          where m.inventory_item_id = v_item.id
            and m.reference_type = 'inventory_import' and m.reference_id = p_import_id
            and m.quantity_delta = v_qty) = 0 then
        return jsonb_build_object('ok', false, 'reason', 'Original import movement was not found');
      end if;
    end if;
    delete from public.inventory_movements
    where inventory_item_id = v_item.id
      and reference_type = 'inventory_import' and reference_id = p_import_id;
    delete from public.inventory_items where id = v_item.id;
    update public.inventory_import_rows
    set status = 'reverted',
        review_reason = 'Rolled back: imported item removed',
        updated_at = now()
    where id = p_row_id;
    return jsonb_build_object('ok', true, 'operation', 'insert_removed', 'item_id', v_item.id);
  elsif v_row.applied_action = 'merge' then
    if v_item.quantity < v_qty or (v_item.quantity - v_qty) < coalesce(v_item.reserved_quantity, 0) then
      return jsonb_build_object('ok', false, 'reason', 'Stock was sold, reserved, or adjusted after import');
    end if;
    update public.inventory_items
    set quantity = quantity - v_qty, updated_at = now()
    where id = v_item.id;
    if v_qty > 0 then
      insert into public.inventory_movements (
        business_id, inventory_item_id, from_location_id, quantity_delta,
        movement_type, reference_type, reference_id, notes, performed_by
      ) values (
        p_business_id, v_item.id, v_item.location_id, -v_qty,
        'manual_adjustment', 'inventory_import_rollback', p_import_id,
        'Rollback of CSV import stock increment', p_user_id
      );
    end if;
    update public.inventory_import_rows
    set status = 'reverted',
        review_reason = 'Rolled back: stock increment reversed',
        updated_at = now()
    where id = p_row_id;
    return jsonb_build_object('ok', true, 'operation', 'merge_reversed', 'item_id', v_item.id);
  else
    return jsonb_build_object('ok', false, 'reason', 'Unsupported applied action');
  end if;
end;
$$;

revoke all on function public.rollback_inventory_import_row(uuid, uuid, uuid, uuid) from public;
grant execute on function public.rollback_inventory_import_row(uuid, uuid, uuid, uuid) to authenticated;
