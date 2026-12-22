-- DeckLedger Migration 0005: Centralized inventory stock events, marketplace sync queue,
-- oversell conflict tracking, and atomic stock updates.
--
-- Stock model (adapts the existing schema without double counting):
--   quantity        = on-hand units remaining (existing meaning in the app)
--   reserved        = units held for open orders
--   sold_quantity   = units sold since this migration (cumulative)
--   total_stock     = quantity + sold_quantity
--   available       = total_stock - reserved_quantity - sold_quantity
--                   = quantity - reserved_quantity
-- Existing inventory rows start with sold_quantity = 0; their current quantity
-- remains the on-hand amount, so no historical sale is counted twice.

alter table public.inventory_items
  add column if not exists sold_quantity integer not null default 0
  check (sold_quantity >= 0);

alter table public.order_items
  add column if not exists external_line_id text,
  add column if not exists quantity_restored integer not null default 0
  check (quantity_restored >= 0 and quantity_restored <= quantity);


-- Existing marketplace sync code already emits these movement types.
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
      'marketplace_sale'
    )
  );

create table if not exists public.inventory_order_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  marketplace text not null,
  external_order_id text not null,
  event_key text not null,
  event_type text not null check (event_type in ('sale', 'cancellation', 'refund', 'restock')),
  connection_id uuid references public.marketplace_connections(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  quantity integer not null default 0,
  status text not null default 'processed' check (status in ('processed', 'conflict', 'failed')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (business_id, marketplace, event_key)
);

create index if not exists idx_inventory_order_events_order
  on public.inventory_order_events(business_id, marketplace, external_order_id);

create table if not exists public.inventory_sync_queue (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.marketplace_connections(id) on delete cascade,
  listing_id uuid not null references public.marketplace_listings(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete cascade,
  provider text not null,
  action text not null check (action in ('set_quantity', 'end_listing')),
  target_quantity integer not null default 0 check (target_quantity >= 0),
  reason text,
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts > 0),
  last_error text,
  next_attempt_at timestamptz not null default now(),
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_inventory_sync_queue_due
  on public.inventory_sync_queue(status, next_attempt_at);
create index if not exists idx_inventory_sync_queue_item
  on public.inventory_sync_queue(business_id, inventory_item_id, status);
create unique index if not exists idx_inventory_sync_queue_active_unique
  on public.inventory_sync_queue(listing_id, action)
  where status in ('pending', 'processing');

create table if not exists public.inventory_conflicts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  inventory_item_id uuid references public.inventory_items(id) on delete cascade,
  listing_id uuid references public.marketplace_listings(id) on delete set null,
  connection_id uuid references public.marketplace_connections(id) on delete set null,
  conflict_type text not null check (
    conflict_type in (
      'oversell',
      'sync_failure',
      'quantity_mismatch',
      'duplicate_listing',
      'missing_sale',
      'orphaned_listing',
      'unmatched_order'
    )
  ),
  severity text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  status text not null default 'open' check (status in ('open', 'resolved', 'ignored')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_inventory_conflicts_open
  on public.inventory_conflicts(business_id, status, severity);

-- Row level security for tenant-scoped browser reads.
alter table public.inventory_order_events enable row level security;
alter table public.inventory_sync_queue enable row level security;
alter table public.inventory_conflicts enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array[
    'inventory_order_events',
    'inventory_sync_queue',
    'inventory_conflicts'
  ] loop
    execute format('drop policy if exists "%s_tenant_select" on public.%I;', t, t);
    execute format('drop policy if exists "%s_tenant_insert" on public.%I;', t, t);
    execute format('drop policy if exists "%s_tenant_update" on public.%I;', t, t);

    execute format('create policy "%s_tenant_select" on public.%I for select using (public.is_business_member(business_id));', t, t);
    execute format('create policy "%s_tenant_insert" on public.%I for insert with check (public.has_business_role(business_id, array[''owner'', ''admin'', ''staff'']));', t, t);
    execute format('create policy "%s_tenant_update" on public.%I for update using (public.has_business_role(business_id, array[''owner'', ''admin'', ''staff'']));', t, t);
  end loop;
end $$;

-- Atomic, idempotent stock event application. Locks the inventory row before
-- changing stock. Repeated event keys return {"status":"duplicate"}.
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
) is 'Applies one idempotent marketplace stock event with row locks and oversell conflict recording.';
