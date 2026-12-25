-- DeckLedger Migration 0042: Atomic duplicate-in-session guard for mobile saves.
--
-- Two phones can save the same card variant in one scan session at the same
-- time. The route's in-memory check cannot see the other request. This migration
-- adds a transaction-scoped advisory lock keyed on (business, session, variant)
-- and a guarded wrapper that checks for an already-added scan item in the same
-- session before it calls add_scan_item_to_inventory.

-- Normalize a language value the same way src/lib/scanning/language.ts does.
create or replace function public.normalize_scan_language(p_value text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text;
begin
  if p_value is null then
    return null;
  end if;
  v := btrim(lower(replace(p_value, '_', '-')));
  if v = '' then
    return null;
  end if;
  if v in ('english', 'eng', 'en-us', 'en-gb') then
    v := 'en';
  elsif v in ('japanese', 'jp', 'jpn', 'ja-jp') then
    v := 'ja';
  elsif v in ('korean', 'kor', 'kr', 'ko-kr') then
    v := 'ko';
  elsif v in ('chinese', 'simplified chinese', 'zh', 'zh-cn', 'zh-sg', 'zh-hans') then
    v := 'zh-hans';
  elsif v in ('traditional chinese', 'zh-tw', 'zh-hk', 'zh-hant') then
    v := 'zh-hant';
  elsif v in ('french', 'fra', 'fre') then
    v := 'fr';
  elsif v in ('german', 'deu', 'ger') then
    v := 'de';
  elsif v in ('spanish', 'spa') then
    v := 'es';
  elsif v in ('italian', 'ita') then
    v := 'it';
  elsif v in ('portuguese', 'por') then
    v := 'pt';
  else
    v := split_part(v, '-', 1);
  end if;
  if v in ('en', 'ja', 'ko', 'zh-hans', 'zh-hant', 'fr', 'de', 'es', 'it', 'pt') then
    return v;
  end if;
  return null;
end;
$$;

-- Mirrors buildSessionVariantKey in src/lib/scanning/finish.ts:
--   card_catalog_id | finish | language
create or replace function public.scan_item_session_variant_key(p_scan_item_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  with item as (
    select
      si.matched_catalog_id,
      nullif(btrim(si.finish_override), '') as finish_override_clean,
      coalesce(
        nullif(si.vision_raw -> 'foilDetection' ->> 'verification_status', ''),
        nullif(si.vision_raw -> 'foilDetection' ->> 'status', '')
      ) as finish_status,
      nullif(btrim(si.vision_raw ->> 'verifiedFinish'), '') as verified_finish,
      nullif(
        btrim(si.vision_raw -> 'foilDetection' ->> 'catalog_finish_label'),
        ''
      ) as foil_finish_label,
      nullif(btrim(si.language_override), '') as language_override,
      si.vision_raw ->> 'language' as vision_language,
      nullif(btrim(cc.finish), '') as catalog_finish,
      cc.language as catalog_language,
      si.vision_raw ->> 'catalogLanguageSource' as catalog_language_source
    from public.scan_items si
    left join public.card_catalog cc on cc.id = si.matched_catalog_id
    where si.id = p_scan_item_id
  ),
  resolved as (
    select
      i.*,
      case
        when i.finish_override_clean is not null then i.finish_override_clean
        when i.finish_status = 'verified' and i.verified_finish is not null
          then i.verified_finish
        when i.finish_status = 'verified' then i.foil_finish_label
        when i.finish_status in ('needs_review', 'unknown', 'likely') then 'unknown'
        else coalesce(i.catalog_finish, 'normal')
      end as finish_value,
      public.normalize_scan_language(i.language_override) as override_language,
      public.normalize_scan_language(i.vision_language) as vision_language_norm,
      public.normalize_scan_language(i.catalog_language) as catalog_language_norm
    from item i
  )
  select case
    when matched_catalog_id is null then null
    else
      matched_catalog_id::text || '|' ||
      case
        when finish_value is null or finish_value = '' then 'normal'
        else finish_value
      end || '|' ||
      case
        when override_language is not null then override_language
        when vision_language_norm is not null
          and (catalog_language_norm is null or catalog_language_source = 'provider_default')
          then vision_language_norm
        when vision_language_norm is not null
          and catalog_language_norm is not null
          and vision_language_norm <> catalog_language_norm
          then catalog_language_norm
        else coalesce(catalog_language_norm, vision_language_norm, 'en')
      end
  end
  from resolved
  limit 1
$$;

create or replace function public.add_scan_item_to_inventory_guarded(
  p_business_id uuid,
  p_user_id uuid,
  p_scan_item_id uuid,
  p_variant_key text,
  p_existing_inventory_item_id uuid,
  p_new_item jsonb,
  p_quantity integer,
  p_location_id uuid,
  p_notes text,
  p_allow_duplicate boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scan public.scan_items;
  v_duplicate_id uuid;
  v_variant_key text := nullif(btrim(p_variant_key), '');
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
    and business_id = p_business_id;

  if not found then
    return jsonb_build_object('status', 'not_found', 'error', 'Scan item not found.');
  end if;

  if v_variant_key is not null and not coalesce(p_allow_duplicate, false) then
    perform pg_advisory_xact_lock(
      hashtextextended(
        p_business_id::text || '|' || v_scan.session_id::text || '|' || v_variant_key,
        0
      )
    );

    select si.id into v_duplicate_id
    from public.scan_items si
    where si.business_id = p_business_id
      and si.session_id = v_scan.session_id
      and si.id <> p_scan_item_id
      and si.status = 'added_to_inventory'
      and public.scan_item_session_variant_key(si.id) = v_variant_key
    order by si.created_at asc
    limit 1;

    if v_duplicate_id is not null then
      return jsonb_build_object(
        'status', 'duplicate_blocked',
        'existing_scan_item_id', v_duplicate_id,
        'variant_key', v_variant_key,
        'error', 'Already scanned this card in this session.'
      );
    end if;
  end if;

  return public.add_scan_item_to_inventory(
    p_business_id,
    p_user_id,
    p_scan_item_id,
    p_existing_inventory_item_id,
    p_new_item,
    p_quantity,
    p_location_id,
    p_notes
  );
end;
$$;

revoke all on function public.normalize_scan_language(text) from public, anon, authenticated;
grant execute on function public.normalize_scan_language(text) to service_role;

revoke all on function public.scan_item_session_variant_key(uuid) from public, anon, authenticated;
grant execute on function public.scan_item_session_variant_key(uuid) to service_role;

revoke all on function public.add_scan_item_to_inventory_guarded(
  uuid, uuid, uuid, text, uuid, jsonb, integer, uuid, text, boolean
) from public, anon, authenticated;
grant execute on function public.add_scan_item_to_inventory_guarded(
  uuid, uuid, uuid, text, uuid, jsonb, integer, uuid, text, boolean
) to authenticated, service_role;
