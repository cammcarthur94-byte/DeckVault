-- DeckLedger Migration 0037: Safe pricing, manual overrides, zero-price protection
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI
--
-- Adds canonical price columns to inventory_items and scan_items:
--   market_price      live market price, NULL when no price is available (never 0)
--   manual_price      user-entered override, NULL when not overridden (never 0)
--   price_status      'market' | 'manual' | 'unavailable'
--   price_updated_at  when the market price was last fetched
--
-- Legacy columns (estimated_market_value, market_price_snapshot) stay in sync
-- with the effective price so older readers never see $0.00 or stale data.

-- 1. Add columns.
alter table public.inventory_items
  add column if not exists market_price numeric(12, 2),
  add column if not exists manual_price numeric(12, 2),
  add column if not exists price_status text,
  add column if not exists price_updated_at timestamptz;

alter table public.scan_items
  add column if not exists market_price numeric(12, 2),
  add column if not exists manual_price numeric(12, 2),
  add column if not exists price_status text,
  add column if not exists price_updated_at timestamptz;

-- 2. Zero-price protection: prices are NULL or strictly greater than 0.00.
alter table public.inventory_items
  drop constraint if exists inventory_items_market_price_positive,
  drop constraint if exists inventory_items_manual_price_positive,
  drop constraint if exists inventory_items_price_status_check;

alter table public.inventory_items
  add constraint inventory_items_market_price_positive
    check (market_price is null or market_price > 0),
  add constraint inventory_items_manual_price_positive
    check (manual_price is null or manual_price > 0),
  add constraint inventory_items_price_status_check
    check (price_status in ('market', 'manual', 'unavailable'));

alter table public.scan_items
  drop constraint if exists scan_items_market_price_positive,
  drop constraint if exists scan_items_manual_price_positive,
  drop constraint if exists scan_items_price_status_check;

alter table public.scan_items
  add constraint scan_items_market_price_positive
    check (market_price is null or market_price > 0),
  add constraint scan_items_manual_price_positive
    check (manual_price is null or manual_price > 0),
  add constraint scan_items_price_status_check
    check (price_status in ('market', 'manual', 'unavailable'));

-- 3. Backfill from legacy snapshots. Non-destructive; zero/negative values become NULL.
update public.inventory_items
set market_price = estimated_market_value
where market_price is null
  and estimated_market_value is not null
  and estimated_market_value > 0;

update public.inventory_items
set estimated_market_value = null
where estimated_market_value is not null
  and estimated_market_value <= 0;

update public.inventory_items
set price_status = case
  when manual_price is not null then 'manual'
  when market_price is not null then 'market'
  else 'unavailable'
end
where price_status is null
   or price_status not in ('market', 'manual', 'unavailable');

update public.scan_items
set market_price = market_price_snapshot
where market_price is null
  and market_price_snapshot is not null
  and market_price_snapshot > 0;

update public.scan_items
set market_price_snapshot = null
where market_price_snapshot is not null
  and market_price_snapshot <= 0;

update public.scan_items
set price_updated_at = coalesce(price_updated_at, price_retrieved_at)
where market_price is not null;

update public.scan_items
set price_status = case
  when manual_price is not null then 'manual'
  when market_price is not null then 'market'
  else 'unavailable'
end
where price_status is null
   or price_status not in ('market', 'manual', 'unavailable');

alter table public.inventory_items
  alter column price_status set default 'unavailable',
  alter column price_status set not null;

alter table public.scan_items
  alter column price_status set default 'unavailable',
  alter column price_status set not null;

-- 4. Single source of truth for the active price.
--    Manual override wins; otherwise market price; otherwise NULL.
create or replace function public.get_effective_price(
  p_manual numeric,
  p_market numeric
) returns numeric
language sql
immutable
as $$
  select coalesce(
    case when p_manual is not null and p_manual > 0 then p_manual end,
    case when p_market is not null and p_market > 0 then p_market end
  );
$$;

-- 5. Keep price_status, legacy columns, and market price refresh behavior safe.
--    - Zero/negative prices are stored as NULL.
--    - market_price writes update price_updated_at.
--    - manual_price is NEVER cleared by a market refresh.
create or replace function public.sync_item_price_fields() returns trigger
language plpgsql
as $$
begin
  if new.manual_price is not null and new.manual_price <= 0 then
    new.manual_price := null;
  end if;

  if tg_table_name = 'inventory_items' then
    if new.market_price is not null and new.market_price <= 0 then
      new.market_price := null;
    end if;
    if new.estimated_market_value is not null and new.estimated_market_value <= 0 then
      new.estimated_market_value := null;
    end if;

    if new.market_price is null
       or (tg_op = 'UPDATE' and new.estimated_market_value is distinct from old.estimated_market_value) then
      if new.estimated_market_value is not null then
        if tg_op = 'INSERT' or new.market_price is null
           or new.estimated_market_value is distinct from old.estimated_market_value then
          new.market_price := new.estimated_market_value;
          new.price_updated_at := coalesce(new.price_updated_at, now());
        end if;
      elsif tg_op = 'UPDATE'
        and old.estimated_market_value is not null
        and new.market_price is not distinct from old.market_price
        and new.manual_price is null then
        new.market_price := null;
      end if;
    end if;
  else
    if new.market_price is not null and new.market_price <= 0 then
      new.market_price := null;
    end if;
    if new.market_price_snapshot is not null and new.market_price_snapshot <= 0 then
      new.market_price_snapshot := null;
    end if;

    if new.market_price is null
       or (tg_op = 'UPDATE' and new.market_price_snapshot is distinct from old.market_price_snapshot) then
      if new.market_price_snapshot is not null then
        if tg_op = 'INSERT' or new.market_price is null
           or new.market_price_snapshot is distinct from old.market_price_snapshot then
          new.market_price := new.market_price_snapshot;
          new.price_updated_at := coalesce(new.price_updated_at, now());
        end if;
      elsif tg_op = 'UPDATE'
        and old.market_price_snapshot is not null
        and new.market_price is not distinct from old.market_price
        and new.manual_price is null then
        new.market_price := null;
      end if;
    end if;
  end if;

  if new.manual_price is not null then
    new.price_status := 'manual';
  elsif new.market_price is not null then
    new.price_status := 'market';
  else
    new.price_status := 'unavailable';
  end if;

  if tg_table_name = 'inventory_items' then
    new.estimated_market_value := public.get_effective_price(new.manual_price, new.market_price);
  else
    new.market_price_snapshot := public.get_effective_price(new.manual_price, new.market_price);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_inventory_items_sync_price on public.inventory_items;
create trigger trg_inventory_items_sync_price
  before insert or update on public.inventory_items
  for each row execute function public.sync_item_price_fields();

drop trigger if exists trg_scan_items_sync_price on public.scan_items;
create trigger trg_scan_items_sync_price
  before insert or update on public.scan_items
  for each row execute function public.sync_item_price_fields();

-- 6. Repricing queue: record skipped items and large-drop warnings.
alter table public.repricing_logs
  add column if not exists large_drop_warning boolean not null default false,
  add column if not exists price_status text;

alter table public.repricing_logs
  drop constraint if exists repricing_logs_status_check;

alter table public.repricing_logs
  add constraint repricing_logs_status_check check (
    status in ('pending_approval', 'applied', 'rejected', 'blocked_safeguard', 'failed', 'skipped')
  );
