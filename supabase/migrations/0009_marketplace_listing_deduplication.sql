-- DeckLedger Migration 0009: Marketplace listing deduplication
-- Prevents duplicate internal listing rows for the same verified external
-- listing and duplicate unlinked publish placeholders, without deleting any
-- external marketplace products, orders, or audit history.

begin;

alter table public.marketplace_listings
  add column if not exists ended_at timestamptz;

-- 1. Archive confirmed duplicate open internal rows that share one external
--    listing/product/offer pointer on the same business + connection.
--    Keeps the most complete row (active, product/variant/inventory mappings,
--    newest sync), archives the rest. Distinct external listing IDs are NOT
--    touched and remain available for manual review.
with scored as (
  select
    id,
    business_id,
    connection_id,
    first_value(id) over (
      partition by
        business_id,
        connection_id,
        coalesce(
          nullif(external_product_id, ''),
          nullif(external_listing_id, ''),
          nullif(external_offer_id, '')
        )
      order by
        case lower(coalesce(status, ''))
          when 'active' then 100
          when 'draft' then 40
          when 'error' then 20
          else 0
        end
        + case when external_product_id is not null then 25 else 0 end
        + case when external_variant_id is not null then 25 else 0 end
        + case when metadata ->> 'shopifyInventoryItemId' is not null then 40 else 0 end
        + case when last_synced_at is not null then 5 else 0 end desc,
        last_synced_at desc nulls last,
        id asc
    ) as keep_listing_id,
    row_number() over (
      partition by
        business_id,
        connection_id,
        coalesce(
          nullif(external_product_id, ''),
          nullif(external_listing_id, ''),
          nullif(external_offer_id, '')
        )
      order by
        case lower(coalesce(status, ''))
          when 'active' then 100
          when 'draft' then 40
          when 'error' then 20
          else 0
        end
        + case when external_product_id is not null then 25 else 0 end
        + case when external_variant_id is not null then 25 else 0 end
        + case when metadata ->> 'shopifyInventoryItemId' is not null then 40 else 0 end
        + case when last_synced_at is not null then 5 else 0 end desc,
        last_synced_at desc nulls last,
        id asc
    ) as rn
  from public.marketplace_listings
  where lower(coalesce(status, '')) <> 'ended'
    and coalesce(
      nullif(external_product_id, ''),
      nullif(external_listing_id, ''),
      nullif(external_offer_id, '')
    ) is not null
)
update public.marketplace_listings ml
set
  status = 'ended',
  ended_at = coalesce(ml.ended_at, now()),
  last_error = null,
  metadata = coalesce(ml.metadata, '{}'::jsonb) || jsonb_build_object(
    'reconciledDuplicateOf', s.keep_listing_id,
    'reconciledAt', now(),
    'reconciliationNote',
    'Unlinked redundant local DB row pointing to the same external listing; live marketplace listing preserved.'
  )
from scored s
where ml.id = s.id
  and s.rn > 1;

-- 1b. Archive duplicate unlinked draft/error placeholders for the same
--     item + account (no external listing exists, so no live listing is touched).
with unlinked_scored as (
  select
    id,
    first_value(id) over (
      partition by business_id, connection_id, inventory_item_id
      order by
        case lower(coalesce(status, ''))
          when 'active' then 100
          when 'draft' then 40
          when 'error' then 20
          else 0
        end desc,
        last_synced_at desc nulls last,
        id asc
    ) as keep_listing_id,
    row_number() over (
      partition by business_id, connection_id, inventory_item_id
      order by
        case lower(coalesce(status, ''))
          when 'active' then 100
          when 'draft' then 40
          when 'error' then 20
          else 0
        end desc,
        last_synced_at desc nulls last,
        id asc
    ) as rn
  from public.marketplace_listings
  where lower(coalesce(status, '')) in ('draft', 'error', 'publishing')
    and coalesce(
      nullif(external_product_id, ''),
      nullif(external_listing_id, ''),
      nullif(external_offer_id, '')
    ) is null
)
update public.marketplace_listings ml
set
  status = 'ended',
  ended_at = coalesce(ml.ended_at, now()),
  last_error = null,
  metadata = coalesce(ml.metadata, '{}'::jsonb) || jsonb_build_object(
    'reconciledDuplicateOf', u.keep_listing_id,
    'reconciledAt', now(),
    'reconciliationNote',
    'Unlinked redundant local placeholder with no external marketplace listing; canonical local placeholder preserved.'
  )
from unlinked_scored u
where ml.id = u.id
  and u.rn > 1;

-- Close conflicts attached to archived duplicate rows.
update public.inventory_conflicts ic
set
  status = 'resolved',
  resolved_at = coalesce(ic.resolved_at, now()),
  details = coalesce(ic.details, '{}'::jsonb) || jsonb_build_object(
    'resolution', 'Duplicate local listing record archived during deduplication migration.'
  )
where ic.status = 'open'
  and ic.listing_id in (
    select id from public.marketplace_listings
    where status = 'ended'
      and metadata ? 'reconciledDuplicateOf'
  );

-- 2. One open internal row per verified external pointer on an account.
create unique index if not exists idx_marketplace_listings_external_pointer_unique
  on public.marketplace_listings (
    business_id,
    connection_id,
    coalesce(
      nullif(external_product_id, ''),
      nullif(external_listing_id, ''),
      nullif(external_offer_id, '')
    )
  )
  where lower(coalesce(status, '')) <> 'ended'
    and coalesce(
      nullif(external_product_id, ''),
      nullif(external_listing_id, ''),
      nullif(external_offer_id, '')
    ) is not null;

-- 3. One unlinked draft/publishing claim per inventory item + connected
--    account. Active rows with distinct external listing IDs remain allowed
--    so intentionally separate legitimate listings are never merged.
create unique index if not exists idx_marketplace_listings_one_unlinked_claim
  on public.marketplace_listings (business_id, connection_id, inventory_item_id)
  where lower(coalesce(status, '')) in ('draft', 'publishing')
    and coalesce(
      nullif(external_product_id, ''),
      nullif(external_listing_id, ''),
      nullif(external_offer_id, '')
    ) is null;

commit;

-- Rollback (manual):
-- drop index if exists public.idx_marketplace_listings_one_unlinked_claim;
-- drop index if exists public.idx_marketplace_listings_external_pointer_unique;
