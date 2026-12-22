-- DeckLedger Migration 0007: Alias-aware attribute comparison inside the
-- atomic combine_inventory_items RPC.
--
-- Verified aliases (for example "NM" and "near_mint", or "Holo Foil" and
-- "Holofoil") are compared as equal inside the database function itself.
-- Records are never rewritten before the merge: source rows keep their
-- original attribute values in the archive and in inventory_merges
-- .original_records, and only the canonical row receives the merged values.
-- The alias tables below must stay in sync with
-- src/lib/inventory/attributes.ts.

create or replace function public.normalize_inventory_duplicate_value(
  p_field text,
  p_value text
) returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_base text;
  v_alias text;
begin
  if p_value is null then
    return '';
  end if;

  -- Plain comparison key: lowercase, trimmed, single spaces.
  v_base := lower(btrim(regexp_replace(p_value, '\s+', ' ', 'g')));
  if v_base = '' then
    return '';
  end if;

  -- Alias lookup key: also treats "_", "-", and "/" as spaces.
  v_alias := lower(btrim(regexp_replace(p_value, '[_\-\/]+', ' ', 'g')));
  v_alias := btrim(regexp_replace(v_alias, '\s+', ' ', 'g'));

  if p_field = 'condition' then
    return coalesce(
      case v_alias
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
        else null
      end,
      v_base
    );
  elsif p_field = 'finish' then
    return coalesce(
      case v_alias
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
        else null
      end,
      v_base
    );
  elsif p_field = 'language' then
    return coalesce(
      case v_alias
        when 'en' then 'en'
        when 'eng' then 'en'
        when 'english' then 'en'
        when 'ja' then 'ja'
        when 'jp' then 'ja'
        when 'jpn' then 'ja'
        when 'japanese' then 'ja'
        when 'zh' then 'zh'
        when 'chi' then 'zh'
        when 'chinese' then 'zh'
        when 'chs' then 'zh'
        when 'cht' then 'zh'
        when 'ko' then 'ko'
        when 'kr' then 'ko'
        when 'kor' then 'ko'
        when 'korean' then 'ko'
        when 'de' then 'de'
        when 'ger' then 'de'
        when 'deu' then 'de'
        when 'german' then 'de'
        when 'deutsch' then 'de'
        when 'fr' then 'fr'
        when 'fra' then 'fr'
        when 'fre' then 'fr'
        when 'french' then 'fr'
        when 'es' then 'es'
        when 'spa' then 'es'
        when 'spanish' then 'es'
        when 'it' then 'it'
        when 'ita' then 'it'
        when 'italian' then 'it'
        when 'pt' then 'pt'
        when 'por' then 'pt'
        when 'portuguese' then 'pt'
        when 'ru' then 'ru'
        when 'rus' then 'ru'
        when 'russian' then 'ru'
        when 'nl' then 'nl'
        when 'dut' then 'nl'
        when 'dutch' then 'nl'
        when 'pl' then 'pl'
        when 'pol' then 'pl'
        when 'polish' then 'pl'
        else null
      end,
      v_base
    );
  elsif p_field = 'edition' then
    return coalesce(
      case v_alias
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
        else null
      end,
      v_base
    );
  elsif p_field = 'grading_status' then
    return coalesce(
      case v_alias
        when 'raw' then 'raw'
        when 'ungraded' then 'raw'
        when 'not graded' then 'raw'
        when 'none' then 'raw'
        when 'graded' then 'graded'
        when 'slabbed' then 'graded'
        when 'encased' then 'graded'
        else null
      end,
      v_base
    );
  elsif p_field = 'card_number' then
    -- Strip a leading "#", spaces, and leading zeros from each part.
    v_base := regexp_replace(v_base, '^#', '');
    v_base := regexp_replace(v_base, '\s+', '', 'g');
    v_base := regexp_replace(v_base, '(^|/)0+([0-9])', '\1\2', 'g');
    return upper(v_base);
  elsif p_field = 'set_code' then
    return v_alias;
  end if;

  return v_base;
end;
$$;

comment on function public.normalize_inventory_duplicate_value(text, text) is
  'Comparison key for one inventory identity field. Known aliases map to the same value; unknown values only use lowercase trimmed text.';

-- Atomic, idempotent duplicate merge. Same behavior as migration 0006, but
-- attribute conflicts compare verified aliases as equal so source rows keep
-- their original raw values.
create or replace function public.combine_inventory_items(
  p_business_id uuid,
  p_user_id uuid,
  p_request_key text,
  p_source_ids uuid[],
  p_canonical_id uuid,
  p_location_strategy text,
  p_destination_location_id uuid default null,
  p_expected jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.inventory_merges;
  v_merge_id uuid;
  v_user_id uuid := coalesce(auth.uid(), p_user_id);
  v_source_ids uuid[];
  v_checked_ids uuid[];
  v_count integer;
  v_row public.inventory_items;
  v_canonical public.inventory_items;
  v_dest public.inventory_locations;
  v_total_qty integer := 0;
  v_total_reserved integer := 0;
  v_total_sold integer := 0;
  v_cost numeric := 0;
  v_cost_weight integer := 0;
  v_market numeric := 0;
  v_market_weight integer := 0;
  v_price numeric := 0;
  v_price_weight integer := 0;
  v_avg_cost numeric;
  v_avg_market numeric;
  v_avg_price numeric;
  v_conflicts jsonb := '[]'::jsonb;
  v_original_records jsonb := '[]'::jsonb;
  v_original_locations jsonb := '[]'::jsonb;
  v_final_locations jsonb := '[]'::jsonb;
  v_marketplace_mappings jsonb := '[]'::jsonb;
  v_alloc record;
  v_loc_elem jsonb;
  v_canonical_location_id uuid;
  v_active_listings integer := 0;
  v_available integer := 0;
  v_now timestamptz := now();
  v_notes text;
begin
  if not public.has_business_role(p_business_id, array['owner', 'admin', 'staff']) then
    return jsonb_build_object('status', 'forbidden', 'error', 'Forbidden');
  end if;

  if p_request_key is null or length(btrim(p_request_key)) < 8 then
    return jsonb_build_object('status', 'invalid', 'error', 'A valid request key is required.');
  end if;

  if p_source_ids is null then
    return jsonb_build_object('status', 'invalid', 'error', 'Select at least two inventory records.');
  end if;

  select array_agg(distinct x order by x) into v_source_ids
  from unnest(p_source_ids) x
  where x is not null;

  if coalesce(array_length(v_source_ids, 1), 0) < 2 then
    return jsonb_build_object('status', 'invalid', 'error', 'Select at least two different inventory records.');
  end if;

  if p_canonical_id is null or not (p_canonical_id = any(v_source_ids)) then
    return jsonb_build_object('status', 'invalid', 'error', 'Choose one selected record as the canonical inventory record.');
  end if;

  if p_location_strategy not in ('keep', 'single') then
    return jsonb_build_object('status', 'invalid', 'error', 'Invalid location strategy.');
  end if;

  -- Replayed request returns the original result and never combines twice.
  -- The same key with a different selection or option is a conflict, not a retry.
  select * into v_existing
  from public.inventory_merges
  where business_id = p_business_id and request_key = p_request_key;
  if found then
    if v_existing.canonical_inventory_item_id is distinct from p_canonical_id
       or v_existing.source_inventory_item_ids is distinct from v_source_ids
       or v_existing.location_strategy is distinct from p_location_strategy
       or v_existing.destination_location_id is distinct from (
         case when p_location_strategy = 'single' then p_destination_location_id else null end
       ) then
      return jsonb_build_object(
        'status', 'conflict',
        'error', 'This request key was already used for a different combine. Start a new combine request.'
      );
    end if;
    return jsonb_build_object(
      'status', 'ok',
      'duplicate_request', true,
      'mergeId', v_existing.id,
      'canonicalInventoryItemId', v_existing.canonical_inventory_item_id,
      'sourceInventoryItemIds', to_jsonb(v_existing.source_inventory_item_ids),
      'combinedQuantity', v_existing.combined_quantity,
      'finalQuantity', v_existing.final_quantity,
      'reservedQuantity', v_existing.final_reserved,
      'availableQuantity', v_existing.final_available,
      'locations', v_existing.final_locations,
      'marketplaceMappings', v_existing.marketplace_mappings
    );
  end if;

  -- Lock every selected row in deterministic order before validating anything.
  perform 1
  from public.inventory_items
  where business_id = p_business_id and id = any(v_source_ids)
  order by id
  for update;

  select count(*), array_agg(id order by id)
  into v_count, v_checked_ids
  from public.inventory_items
  where business_id = p_business_id
    and id = any(v_source_ids)
    and archived_at is null
    and merged_into_item_id is null;

  if v_count <> array_length(v_source_ids, 1) then
    -- A concurrent retry may have completed while this request waited.
    select * into v_existing
    from public.inventory_merges
    where business_id = p_business_id and request_key = p_request_key;
    if found then
      if v_existing.canonical_inventory_item_id is distinct from p_canonical_id
         or v_existing.source_inventory_item_ids is distinct from v_source_ids
         or v_existing.location_strategy is distinct from p_location_strategy
         or v_existing.destination_location_id is distinct from (
           case when p_location_strategy = 'single' then p_destination_location_id else null end
         ) then
        return jsonb_build_object(
          'status', 'conflict',
          'error', 'This request key was already used for a different combine. Start a new combine request.'
        );
      end if;
      return jsonb_build_object(
        'status', 'ok',
        'duplicate_request', true,
        'mergeId', v_existing.id,
        'canonicalInventoryItemId', v_existing.canonical_inventory_item_id,
        'sourceInventoryItemIds', to_jsonb(v_existing.source_inventory_item_ids),
        'combinedQuantity', v_existing.combined_quantity,
        'finalQuantity', v_existing.final_quantity,
        'reservedQuantity', v_existing.final_reserved,
        'availableQuantity', v_existing.final_available,
        'locations', v_existing.final_locations,
        'marketplaceMappings', v_existing.marketplace_mappings
      );
    end if;
    select * into v_existing
    from public.inventory_merges
    where business_id = p_business_id
      and canonical_inventory_item_id = p_canonical_id
      and source_inventory_item_ids && v_source_ids
    order by created_at desc
    limit 1;
    if found then
      return jsonb_build_object(
        'status', 'already_merged',
        'error', 'One or more selected records were already combined. Refresh and review the inventory.',
        'mergeId', v_existing.id,
        'canonicalInventoryItemId', v_existing.canonical_inventory_item_id
      );
    end if;
    return jsonb_build_object(
      'status', 'already_merged',
      'error', 'One or more selected records are already archived or combined.'
    );
  end if;

  select * into v_canonical
  from public.inventory_items
  where business_id = p_business_id and id = p_canonical_id;
  if not found then
    return jsonb_build_object('status', 'invalid', 'error', 'Canonical inventory record not found.');
  end if;

  if p_location_strategy = 'single' then
    if p_destination_location_id is null then
      return jsonb_build_object('status', 'invalid', 'error', 'Choose a destination location.');
    end if;
    select * into v_dest
    from public.inventory_locations
    where business_id = p_business_id
      and id = p_destination_location_id
      and is_archived = false;
    if not found then
      return jsonb_build_object('status', 'invalid', 'error', 'Destination location was not found or is archived.');
    end if;
  end if;

  for v_row in
    select *
    from public.inventory_items
    where business_id = p_business_id
      and id = any(v_source_ids)
      and archived_at is null
    order by id
  loop
    -- Snapshot validation rejects stale previews after concurrent changes.
    if p_expected is not null and p_expected ? (v_row.id::text) then
      if coalesce((p_expected -> (v_row.id::text) ->> 'quantity')::integer, -1) <> coalesce(v_row.quantity, 0)
         or coalesce((p_expected -> (v_row.id::text) ->> 'reserved_quantity')::integer, -1) <> coalesce(v_row.reserved_quantity, 0) then
        return jsonb_build_object(
          'status', 'stale',
          'error', 'Inventory quantities changed after the preview. Refresh and review the merge again.'
        );
      end if;
    end if;

    if public.normalize_inventory_duplicate_value('game_slug', v_row.game_slug::text) is distinct from public.normalize_inventory_duplicate_value('game_slug', v_canonical.game_slug::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'game_slug', 'label', 'Game', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.game_slug, 'canonicalValue', v_canonical.game_slug));
    end if;
    if public.normalize_inventory_duplicate_value('card_name', v_row.card_name::text) is distinct from public.normalize_inventory_duplicate_value('card_name', v_canonical.card_name::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'card_name', 'label', 'Card name', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.card_name, 'canonicalValue', v_canonical.card_name));
    end if;
    if public.normalize_inventory_duplicate_value('set_name', v_row.set_name::text) is distinct from public.normalize_inventory_duplicate_value('set_name', v_canonical.set_name::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'set_name', 'label', 'Set', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.set_name, 'canonicalValue', v_canonical.set_name));
    end if;
    if public.normalize_inventory_duplicate_value('card_number', v_row.card_number::text) is distinct from public.normalize_inventory_duplicate_value('card_number', v_canonical.card_number::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'card_number', 'label', 'Collector number', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.card_number, 'canonicalValue', v_canonical.card_number));
    end if;
    if public.normalize_inventory_duplicate_value('rarity', v_row.rarity::text) is distinct from public.normalize_inventory_duplicate_value('rarity', v_canonical.rarity::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'rarity', 'label', 'Rarity', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.rarity, 'canonicalValue', v_canonical.rarity));
    end if;
    if public.normalize_inventory_duplicate_value('finish', v_row.finish::text) is distinct from public.normalize_inventory_duplicate_value('finish', v_canonical.finish::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'finish', 'label', 'Finish', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.finish, 'canonicalValue', v_canonical.finish));
    end if;
    if public.normalize_inventory_duplicate_value('printing', v_row.printing::text) is distinct from public.normalize_inventory_duplicate_value('printing', v_canonical.printing::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'printing', 'label', 'Printing', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.printing, 'canonicalValue', v_canonical.printing));
    end if;
    if public.normalize_inventory_duplicate_value('edition', v_row.edition::text) is distinct from public.normalize_inventory_duplicate_value('edition', v_canonical.edition::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'edition', 'label', 'Edition', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.edition, 'canonicalValue', v_canonical.edition));
    end if;
    if public.normalize_inventory_duplicate_value('language', v_row.language::text) is distinct from public.normalize_inventory_duplicate_value('language', v_canonical.language::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'language', 'label', 'Language', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.language, 'canonicalValue', v_canonical.language));
    end if;
    if public.normalize_inventory_duplicate_value('condition', v_row.condition::text) is distinct from public.normalize_inventory_duplicate_value('condition', v_canonical.condition::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'condition', 'label', 'Condition', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.condition, 'canonicalValue', v_canonical.condition));
    end if;
    if public.normalize_inventory_duplicate_value('grading_status', v_row.grading_status::text) is distinct from public.normalize_inventory_duplicate_value('grading_status', v_canonical.grading_status::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'grading_status', 'label', 'Grading status', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.grading_status, 'canonicalValue', v_canonical.grading_status));
    end if;
    if public.normalize_inventory_duplicate_value('grading_company', v_row.grading_company::text) is distinct from public.normalize_inventory_duplicate_value('grading_company', v_canonical.grading_company::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'grading_company', 'label', 'Grading company', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.grading_company, 'canonicalValue', v_canonical.grading_company));
    end if;
    if public.normalize_inventory_duplicate_value('grade_value', v_row.grade_value::text) is distinct from public.normalize_inventory_duplicate_value('grade_value', v_canonical.grade_value::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'grade_value', 'label', 'Grade', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.grade_value, 'canonicalValue', v_canonical.grade_value));
    end if;
    if public.normalize_inventory_duplicate_value('currency', v_row.currency::text) is distinct from public.normalize_inventory_duplicate_value('currency', v_canonical.currency::text) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('field', 'currency', 'label', 'Currency', 'inventoryItemId', v_row.id, 'sku', v_row.sku, 'value', v_row.currency, 'canonicalValue', v_canonical.currency));
    end if;

    -- Snapshot keeps each source row's original attribute values exactly.
    v_original_records := v_original_records || jsonb_build_array(to_jsonb(v_row));

    v_total_qty := v_total_qty + coalesce(v_row.quantity, 0);
    v_total_reserved := v_total_reserved + coalesce(v_row.reserved_quantity, 0);
    v_total_sold := v_total_sold + coalesce(v_row.sold_quantity, 0);

    if coalesce(v_row.quantity, 0) > 0 then
      if v_row.acquisition_cost is not null then
        v_cost := v_cost + v_row.acquisition_cost * v_row.quantity;
        v_cost_weight := v_cost_weight + v_row.quantity;
      end if;
      if v_row.estimated_market_value is not null then
        v_market := v_market + v_row.estimated_market_value * v_row.quantity;
        v_market_weight := v_market_weight + v_row.quantity;
      end if;
      if v_row.listing_price is not null then
        v_price := v_price + v_row.listing_price * v_row.quantity;
        v_price_weight := v_price_weight + v_row.quantity;
      end if;
    end if;

    if exists (
      select 1 from public.inventory_item_locations where inventory_item_id = v_row.id
    ) then
      for v_alloc in
        select location_id, quantity
        from public.inventory_item_locations
        where inventory_item_id = v_row.id and quantity > 0
        order by location_id nulls last
      loop
        v_original_locations := v_original_locations || jsonb_build_array(jsonb_build_object(
          'inventory_item_id', v_row.id,
          'sku', v_row.sku,
          'location_id', v_alloc.location_id,
          'quantity', v_alloc.quantity
        ));
      end loop;
    elsif coalesce(v_row.quantity, 0) > 0 then
      v_original_locations := v_original_locations || jsonb_build_array(jsonb_build_object(
        'inventory_item_id', v_row.id,
        'sku', v_row.sku,
        'location_id', v_row.location_id,
        'quantity', v_row.quantity
      ));
    end if;
  end loop;

  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object(
      'status', 'conflict',
      'error', 'Selected records have different card attributes. Resolve the conflicts before combining.',
      'conflicts', v_conflicts
    );
  end if;

  if p_location_strategy = 'single' then
    v_final_locations := jsonb_build_array(jsonb_build_object(
      'location_id', v_dest.id,
      'quantity', v_total_qty
    ));
    v_canonical_location_id := v_dest.id;
  else
    select coalesce(jsonb_agg(jsonb_build_object(
      'location_id', s.location_id,
      'quantity', s.qty
    ) order by s.location_id nulls last), '[]'::jsonb)
    into v_final_locations
    from (
      select (elem->>'location_id')::uuid as location_id, sum((elem->>'quantity')::integer) as qty
      from jsonb_array_elements(v_original_locations) elem
      group by 1
      having sum((elem->>'quantity')::integer) > 0
    ) s;
    v_canonical_location_id := v_canonical.location_id;
    for v_loc_elem in select value from jsonb_array_elements(v_final_locations) loop
      if (v_loc_elem->>'location_id') is not null then
        v_canonical_location_id := (v_loc_elem->>'location_id')::uuid;
        exit;
      end if;
    end loop;
  end if;

  v_avg_cost := case when v_cost_weight > 0 then round(v_cost / v_cost_weight, 2) else v_canonical.acquisition_cost end;
  v_avg_market := case when v_market_weight > 0 then round(v_market / v_market_weight, 2) else v_canonical.estimated_market_value end;
  v_avg_price := case when v_price_weight > 0 then round(v_price / v_price_weight, 2) else v_canonical.listing_price end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'listing_id', l.id,
    'connection_id', l.connection_id,
    'inventory_item_id', l.inventory_item_id,
    'external_listing_id', l.external_listing_id,
    'status', l.status,
    'quantity', l.quantity
  ) order by l.id), '[]'::jsonb)
  into v_marketplace_mappings
  from public.marketplace_listings l
  where l.business_id = p_business_id
    and l.inventory_item_id = any(v_source_ids);

  -- Reassign marketplace listings to the canonical item. Listings are never
  -- merged with each other and no new listings are created here.
  update public.marketplace_listings
    set inventory_item_id = p_canonical_id, updated_at = v_now
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids)
      and inventory_item_id <> p_canonical_id;

  update public.inventory_sync_queue
    set inventory_item_id = p_canonical_id, updated_at = v_now
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids)
      and inventory_item_id <> p_canonical_id;

  update public.inventory_conflicts
    set inventory_item_id = p_canonical_id
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids)
      and inventory_item_id <> p_canonical_id;

  update public.repricing_logs
    set inventory_item_id = p_canonical_id
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids)
      and inventory_item_id <> p_canonical_id;

  update public.order_items
    set inventory_item_id = p_canonical_id
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids)
      and inventory_item_id <> p_canonical_id;

  update public.pick_list_items
    set inventory_item_id = p_canonical_id
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids)
      and inventory_item_id <> p_canonical_id;

  update public.inventory_import_rows
    set applied_item_id = p_canonical_id, updated_at = v_now
    where business_id = p_business_id
      and applied_item_id = any(v_source_ids)
      and applied_item_id <> p_canonical_id;

  update public.scan_items
    set inventory_item_id = p_canonical_id
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids)
      and inventory_item_id <> p_canonical_id;

  -- Archive source rows instead of deleting them. Zero on-hand stock so normal
  -- stock totals are not double counted while history stays attached. Source
  -- attribute values are left untouched.
  update public.inventory_items
    set quantity = 0,
        reserved_quantity = 0,
        sold_quantity = 0,
        archived_at = v_now,
        archived_by = v_user_id,
        merged_into_item_id = p_canonical_id
    where business_id = p_business_id
      and id = any(v_source_ids)
      and id <> p_canonical_id;

  select count(*) into v_active_listings
  from public.marketplace_listings
  where business_id = p_business_id
    and inventory_item_id = p_canonical_id
    and status = 'active';

  v_available := greatest(0, v_total_qty - v_total_reserved);

  update public.inventory_items
    set quantity = v_total_qty,
        reserved_quantity = v_total_reserved,
        sold_quantity = v_total_sold,
        acquisition_cost = v_avg_cost,
        estimated_market_value = v_avg_market,
        listing_price = v_avg_price,
        location_id = v_canonical_location_id,
        listing_status = case
          when v_available <= 0 and v_active_listings > 0 then 'sold_out'
          when v_active_listings > 0 then 'listed'
          when v_available <= 0 and v_canonical.listing_status = 'sold_out' then 'sold_out'
          else v_canonical.listing_status
        end
    where business_id = p_business_id and id = p_canonical_id;

  -- Replace source allocations with the chosen final allocation strategy.
  delete from public.inventory_item_locations
    where business_id = p_business_id
      and inventory_item_id = any(v_source_ids);

  for v_loc_elem in select value from jsonb_array_elements(v_final_locations) loop
    if coalesce((v_loc_elem->>'quantity')::integer, 0) > 0 then
      insert into public.inventory_item_locations (
        business_id, inventory_item_id, location_id, quantity
      )
      values (
        p_business_id,
        p_canonical_id,
        nullif(v_loc_elem->>'location_id', '')::uuid,
        (v_loc_elem->>'quantity')::integer
      );
    end if;
  end loop;

  insert into public.inventory_merges (
    business_id,
    request_key,
    canonical_inventory_item_id,
    source_inventory_item_ids,
    location_strategy,
    destination_location_id,
    combined_quantity,
    final_quantity,
    final_reserved,
    final_available,
    original_records,
    original_locations,
    final_locations,
    marketplace_mappings,
    performed_by
  )
  values (
    p_business_id,
    btrim(p_request_key),
    p_canonical_id,
    v_source_ids,
    p_location_strategy,
    case when p_location_strategy = 'single' then v_dest.id else null end,
    v_total_qty,
    v_total_qty,
    v_total_reserved,
    v_available,
    v_original_records,
    v_original_locations,
    v_final_locations,
    v_marketplace_mappings,
    v_user_id
  )
  returning id into v_merge_id;

  v_notes := format(
    'Combined %s inventory records into %s. Quantity preserved at %s.',
    array_length(v_source_ids, 1),
    v_canonical.sku,
    v_total_qty
  );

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
    p_canonical_id,
    null,
    v_canonical_location_id,
    0,
    'inventory_merge',
    'inventory_merge',
    v_merge_id,
    v_notes,
    v_user_id
  );

  if p_location_strategy = 'single' then
    for v_loc_elem in
      select value
      from jsonb_array_elements(v_original_locations)
      group by value
    loop
      if coalesce((v_loc_elem->>'location_id')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
           <> v_dest.id
         and coalesce((v_loc_elem->>'quantity')::integer, 0) > 0 then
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
          p_canonical_id,
          (v_loc_elem->>'location_id')::uuid,
          v_dest.id,
          0,
          'location_move',
          'inventory_merge',
          v_merge_id,
          format('Combined transfer of %s unit(s) from SKU %s to %s', (v_loc_elem->>'quantity')::integer, v_loc_elem->>'sku', v_dest.code),
          v_user_id
        );
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'duplicate_request', false,
    'mergeId', v_merge_id,
    'canonicalInventoryItemId', p_canonical_id,
    'sourceInventoryItemIds', to_jsonb(v_source_ids),
    'combinedQuantity', v_total_qty,
    'finalQuantity', v_total_qty,
    'reservedQuantity', v_total_reserved,
    'availableQuantity', v_available,
    'canonicalLocationId', v_canonical_location_id,
    'locations', v_final_locations,
    'marketplaceMappings', v_marketplace_mappings
  );
end;
$$;

comment on function public.combine_inventory_items(
  uuid, uuid, text, uuid[], uuid, text, uuid, jsonb
) is 'Combines duplicate inventory records atomically with row locks, idempotency, alias-aware attribute validation, archive history, location allocations, marketplace reassignment, and audit logging.';
