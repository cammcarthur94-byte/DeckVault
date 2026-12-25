-- DeckLedger Migration 0039: Database guard for active inventory variants
--
-- Two server instances can save two scan items for the same card variant at
-- the same time. Application checks alone cannot stop both from inserting a
-- new stock row. This migration adds:
--   1. A normalized scan variant key that mirrors the app's exact-variant match.
--   2. A partial unique index on active scan-created rows with that key.
--   3. An advisory-lock merge inside add_scan_item_to_inventory.
--
-- Only rows created by add_scan_item_to_inventory receive a scan_variant_key.
-- Existing duplicate rows and manual duplicate rows keep a null key and are
-- NOT merged, blocked, or deleted. This keeps the duplicate-combine workflow
-- working while new scan saves cannot create duplicate stock rows.

alter table public.inventory_items
  add column if not exists scan_variant_key text;

create or replace function public.inventory_variant_base_text(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select regexp_replace(btrim(lower(coalesce(p_value, ''))), '\s+', ' ', 'g')
$$;

create or replace function public.inventory_variant_alias_key(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select btrim(
    regexp_replace(
      regexp_replace(public.inventory_variant_base_text(p_value), '[_/-]+', ' ', 'g'),
      '\s+', ' ', 'g'
    )
  )
$$;

create or replace function public.inventory_variant_finish(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select case public.inventory_variant_alias_key(p_value)
    when 'nonfoil' then 'non_foil'
    when 'non foil' then 'non_foil'
    when 'nonfoil holo' then 'non_foil'
    when 'normal' then 'non_foil'
    when 'standard' then 'non_foil'
    when 'regular' then 'non_foil'
    when 'plain' then 'non_foil'
    when 'holo' then 'holo_foil'
    when 'foil' then 'holo_foil'
    when 'holofoil' then 'holo_foil'
    when 'holo foil' then 'holo_foil'
    when 'foil holo' then 'holo_foil'
    when 'reverse holo' then 'reverse_holo'
    when 'reverse holofoil' then 'reverse_holo'
    when 'reverse holo foil' then 'reverse_holo'
    when 'reverse foil' then 'reverse_holo'
    when 'rev holo' then 'reverse_holo'
    when 'etched' then 'etched'
    when 'etched holo' then 'etched'
    when 'etched foil' then 'etched'
    else public.inventory_variant_base_text(p_value)
  end
$$;

create or replace function public.inventory_variant_condition(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select case public.inventory_variant_alias_key(p_value)
    when 'nm' then 'near_mint'
    when 'near mint' then 'near_mint'
    when 'nearmint' then 'near_mint'
    when 'mint' then 'near_mint'
    when 'gem mint' then 'near_mint'
    when 'lp' then 'lightly_played'
    when 'sp' then 'lightly_played'
    when 'light played' then 'lightly_played'
    when 'lightly played' then 'lightly_played'
    when 'slightly played' then 'lightly_played'
    when 'excellent' then 'lightly_played'
    when 'mp' then 'moderately_played'
    when 'moderately played' then 'moderately_played'
    when 'mid played' then 'moderately_played'
    when 'good' then 'moderately_played'
    when 'hp' then 'heavily_played'
    when 'heavily played' then 'heavily_played'
    when 'played' then 'heavily_played'
    when 'dmg' then 'damaged'
    when 'damaged' then 'damaged'
    when 'damage' then 'damaged'
    when 'poor' then 'damaged'
    else public.inventory_variant_base_text(p_value)
  end
$$;

create or replace function public.inventory_variant_language(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select case public.inventory_variant_alias_key(p_value)
    when 'en' then 'en' when 'eng' then 'en' when 'english' then 'en'
    when 'ja' then 'ja' when 'jp' then 'ja' when 'jpn' then 'ja' when 'japanese' then 'ja'
    when 'zh' then 'zh' when 'chi' then 'zh' when 'chinese' then 'zh'
    when 'chs' then 'zh' when 'cht' then 'zh'
    when 'ko' then 'ko' when 'kr' then 'ko' when 'kor' then 'ko' when 'korean' then 'ko'
    when 'de' then 'de' when 'ger' then 'de' when 'deu' then 'de'
    when 'german' then 'de' when 'deutsch' then 'de'
    when 'fr' then 'fr' when 'fra' then 'fr' when 'fre' then 'fr' when 'french' then 'fr'
    when 'es' then 'es' when 'spa' then 'es' when 'spanish' then 'es'
    when 'it' then 'it' when 'ita' then 'it' when 'italian' then 'it'
    when 'pt' then 'pt' when 'por' then 'pt' when 'portuguese' then 'pt'
    when 'ru' then 'ru' when 'rus' then 'ru' when 'russian' then 'ru'
    when 'nl' then 'nl' when 'dut' then 'nl' when 'dutch' then 'nl'
    when 'pl' then 'pl' when 'pol' then 'pl' when 'polish' then 'pl'
    else public.inventory_variant_base_text(p_value)
  end
$$;

create or replace function public.inventory_variant_edition(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select case public.inventory_variant_alias_key(p_value)
    when '1st edition' then 'first_edition'
    when 'first edition' then 'first_edition'
    when '1st ed' then 'first_edition'
    when 'first ed' then 'first_edition'
    when '1st' then 'first_edition'
    when 'first' then 'first_edition'
    when '1 edition' then 'first_edition'
    when 'unlimited' then 'unlimited'
    when 'unlimited edition' then 'unlimited'
    when 'unl' then 'unlimited'
    else public.inventory_variant_base_text(p_value)
  end
$$;

create or replace function public.inventory_variant_grading_status(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select case public.inventory_variant_alias_key(p_value)
    when 'raw' then 'raw'
    when 'ungraded' then 'raw'
    when 'not graded' then 'raw'
    when 'none' then 'raw'
    when 'graded' then 'graded'
    when 'slabbed' then 'graded'
    when 'encased' then 'graded'
    else public.inventory_variant_base_text(p_value)
  end
$$;

create or replace function public.inventory_variant_collector_key(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select upper(coalesce(string_agg(
    case
      when part ~ '^[0-9]+$' then coalesce(nullif(ltrim(part, '0'), ''), '0')
      else part
    end,
    '/' order by ord
  ), ''))
  from unnest(string_to_array(
    regexp_replace(
      regexp_replace(public.inventory_variant_base_text(p_value), '^#', ''),
      '\s+', '', 'g'
    ),
    '/'
  )) with ordinality as t(part, ord)
  where p_value is not null
$$;

create or replace function public.inventory_variant_key(
  p_card_catalog_id text,
  p_game_slug text,
  p_set_name text,
  p_set_code text,
  p_card_number text,
  p_rarity text,
  p_finish text,
  p_printing text,
  p_edition text,
  p_language text,
  p_condition text,
  p_grading_status text,
  p_grading_company text,
  p_grade_value text,
  p_currency text
) returns text
language plpgsql
immutable
parallel safe
as $$
declare
  v_catalog text := public.inventory_variant_base_text(p_card_catalog_id);
  v_set text := public.inventory_variant_base_text(p_set_name);
  v_number text := public.inventory_variant_collector_key(p_card_number);
  v_finish text := public.inventory_variant_finish(p_finish);
  v_language text := public.inventory_variant_language(p_language);
  v_condition text := public.inventory_variant_condition(p_condition);
begin
  if v_catalog = '' and (v_set = '' or v_number = '') then
    return null;
  end if;
  if v_finish = '' or v_finish in ('unknown', 'needs_review') then
    return null;
  end if;
  if v_language = '' or v_language in ('unknown', 'needs_review') then
    return null;
  end if;
  if v_condition = '' or v_condition in ('unknown', 'needs_review') then
    return null;
  end if;
  return jsonb_build_array(
    nullif(v_catalog, ''),
    public.inventory_variant_base_text(p_game_slug),
    v_set,
    public.inventory_variant_alias_key(p_set_code),
    v_number,
    public.inventory_variant_base_text(p_rarity),
    v_finish,
    public.inventory_variant_base_text(p_printing),
    public.inventory_variant_edition(p_edition),
    v_language,
    v_condition,
    public.inventory_variant_grading_status(p_grading_status),
    public.inventory_variant_base_text(p_grading_company),
    public.inventory_variant_base_text(p_grade_value),
    public.inventory_variant_base_text(p_currency)
  )::text;
end;
$$;

-- Keep scan-created keys correct if an item is edited later. Direct inserts
-- leave scan_variant_key null so manual entries and imports keep their
-- existing duplicate-combine workflow.
create or replace function public.sync_inventory_scan_variant_key()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.scan_variant_key is not null then
    new.scan_variant_key := public.inventory_variant_key(
      new.card_catalog_id::text,
      new.game_slug,
      new.set_name,
      new.set_code,
      new.card_number,
      new.rarity,
      new.finish,
      new.printing,
      new.edition,
      coalesce(new.language, 'en'),
      coalesce(new.condition, 'near_mint'),
      new.grading_status,
      new.grading_company,
      new.grade_value,
      coalesce(new.currency, 'USD')
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_inventory_items_sync_scan_variant_key on public.inventory_items;
create trigger trg_inventory_items_sync_scan_variant_key
  before update of
    card_catalog_id, game_slug, set_name, set_code, card_number, rarity,
    finish, printing, edition, language, condition, grading_status,
    grading_company, grade_value, currency, archived_at, merged_into_item_id
  on public.inventory_items
  for each row execute function public.sync_inventory_scan_variant_key();

create unique index if not exists idx_inventory_items_active_scan_variant_unique
  on public.inventory_items (business_id, scan_variant_key)
  where scan_variant_key is not null
    and archived_at is null
    and merged_into_item_id is null;

-- Replace the scan-add RPC so two different scan items for the same variant
-- merge into one stock row even when two server instances run at once. The
-- advisory lock is scoped to the transaction and the business + variant key.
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
  v_variant_key text;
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

    v_variant_key := public.inventory_variant_key(
      nullif(p_new_item->>'card_catalog_id', ''),
      coalesce(nullif(p_new_item->>'game_slug', ''), 'pokemon'),
      nullif(p_new_item->>'set_name', ''),
      nullif(p_new_item->>'set_code', ''),
      nullif(p_new_item->>'card_number', ''),
      nullif(p_new_item->>'rarity', ''),
      nullif(p_new_item->>'finish', ''),
      nullif(p_new_item->>'printing', ''),
      nullif(p_new_item->>'edition', ''),
      coalesce(nullif(p_new_item->>'language', ''), 'en'),
      coalesce(nullif(p_new_item->>'condition', ''), 'near_mint'),
      nullif(p_new_item->>'grading_status', ''),
      nullif(p_new_item->>'grading_company', ''),
      nullif(p_new_item->>'grade_value', ''),
      coalesce(nullif(p_new_item->>'currency', ''), 'USD')
    );

    if v_variant_key is not null then
      perform pg_advisory_xact_lock(
        hashtextextended(p_business_id::text || '|' || v_variant_key, 0)
      );

      select * into v_inv
      from public.inventory_items
      where business_id = p_business_id
        and scan_variant_key = v_variant_key
        and archived_at is null
        and merged_into_item_id is null
      order by created_at asc, id asc
      limit 1
      for update;

      if found then
        update public.inventory_items
          set quantity = coalesce(quantity, 0) + v_qty
          where id = v_inv.id
            and business_id = p_business_id;
        v_inventory_item_id := v_inv.id;
        v_sku := v_inv.sku;
      end if;
    end if;

    if v_inventory_item_id is null then
      begin
        insert into public.inventory_items (
          business_id, sku, card_catalog_id, card_name, game_slug, set_name,
          card_number, printing, language, rarity, finish, condition, quantity,
          reserved_quantity, acquisition_cost, estimated_market_value, currency,
          location_id, listing_status, image_url, scan_variant_key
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
          nullif(p_new_item->>'image_url', ''),
          v_variant_key
        )
        returning id, sku into v_inventory_item_id, v_sku;
      exception when unique_violation then
        -- Last line of defense for a direct insert that bypassed the lock.
        if v_variant_key is null then
          raise;
        end if;
        select * into v_inv
        from public.inventory_items
        where business_id = p_business_id
          and scan_variant_key = v_variant_key
          and archived_at is null
          and merged_into_item_id is null
        order by created_at asc, id asc
        limit 1
        for update;
        if not found then
          raise;
        end if;
        update public.inventory_items
          set quantity = coalesce(quantity, 0) + v_qty
          where id = v_inv.id
            and business_id = p_business_id;
        v_inventory_item_id := v_inv.id;
        v_sku := v_inv.sku;
      end;
    end if;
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
) is 'Atomically and idempotently adds one verified scan item to inventory with stock, movement, allocation and scan status updates. Merges same-variant concurrent saves through a database lock and unique variant guard.';

revoke all on function public.add_scan_item_to_inventory(
  uuid, uuid, uuid, uuid, jsonb, integer, uuid, text
) from public, anon, authenticated;
grant execute on function public.add_scan_item_to_inventory(
  uuid, uuid, uuid, uuid, jsonb, integer, uuid, text
) to authenticated, service_role;

comment on column public.inventory_items.scan_variant_key is
  'Normalized card variant key for scan-created active-row uniqueness. Null for manual or imported rows, and for scan rows with incomplete identity or unknown finish, condition, or language.';
