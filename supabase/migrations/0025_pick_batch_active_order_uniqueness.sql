-- DECKLEDGER: enforce one active pick batch per order
-- Adds an order-to-batch assignment table with a partial unique index for active
-- batches, an audit event table for picking actions, and a safe backfill that
-- identifies existing duplicates without deleting any production records.

create table if not exists public.pick_batch_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  pick_list_id uuid not null references public.pick_lists(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  is_active boolean not null default true,
  deactivated_at timestamptz,
  deactivated_reason text,
  superseded_by_pick_list_id uuid references public.pick_lists(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (pick_list_id, order_id)
);

create index if not exists idx_pick_batch_orders_business_active
  on public.pick_batch_orders (business_id, is_active, order_id);

-- Existing historical rows can be recorded once per batch/order pair.
insert into public.pick_batch_orders (
  business_id,
  pick_list_id,
  order_id,
  is_active,
  deactivated_at,
  deactivated_reason,
  created_at
)
select distinct
  pli.business_id,
  pli.pick_list_id,
  pli.order_id,
  false,
  coalesce(pl.completed_at, pl.created_at, now()),
  'batch_closed',
  coalesce(pl.created_at, now())
from public.pick_list_items pli
join public.pick_lists pl on pl.id = pli.pick_list_id
where pl.status in ('packed', 'completed', 'canceled')
on conflict (pick_list_id, order_id) do nothing;

-- Choose one canonical active batch per order: the oldest active batch.
insert into public.pick_batch_orders (
  business_id,
  pick_list_id,
  order_id,
  is_active,
  created_at
)
select distinct on (pli.order_id)
  pli.business_id,
  pli.pick_list_id,
  pli.order_id,
  true,
  coalesce(pl.created_at, now())
from public.pick_list_items pli
join public.pick_lists pl on pl.id = pli.pick_list_id
where pl.status in ('ready', 'picking', 'picked', 'open', 'in_progress')
order by pli.order_id, pl.created_at asc, pl.id asc
on conflict (pick_list_id, order_id) do nothing;

-- Keep a record of duplicate active assignments for review, but mark them
-- inactive so the new unique index can protect all new writes. Nothing is deleted.
insert into public.pick_batch_orders (
  business_id,
  pick_list_id,
  order_id,
  is_active,
  deactivated_at,
  deactivated_reason,
  superseded_by_pick_list_id,
  created_at
)
select distinct
  pli.business_id,
  pli.pick_list_id,
  pli.order_id,
  false,
  now(),
  'duplicate_active_order',
  canonical.pick_list_id,
  coalesce(pl.created_at, now())
from public.pick_list_items pli
join public.pick_lists pl on pl.id = pli.pick_list_id
join lateral (
  select pbo.pick_list_id
  from public.pick_batch_orders pbo
  where pbo.order_id = pli.order_id
    and pbo.is_active = true
  limit 1
) canonical on true
where pl.status in ('ready', 'picking', 'picked', 'open', 'in_progress')
  and pli.pick_list_id <> canonical.pick_list_id
on conflict (pick_list_id, order_id) do nothing;

create unique index if not exists idx_pick_batch_orders_one_active_order
  on public.pick_batch_orders (order_id)
  where is_active;

-- Audit events for production picking actions.
create table if not exists public.pick_batch_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  pick_list_id uuid not null references public.pick_lists(id) on delete cascade,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  performed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pick_batch_events_pick_list
  on public.pick_batch_events (pick_list_id, created_at desc);

alter table public.pick_batch_orders enable row level security;
alter table public.pick_batch_events enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pick_batch_orders'
      and policyname = 'pick_batch_orders_tenant_select'
  ) then
    create policy "pick_batch_orders_tenant_select" on public.pick_batch_orders
      for select using (public.is_business_member(business_id));
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pick_batch_orders'
      and policyname = 'pick_batch_orders_tenant_insert'
  ) then
    create policy "pick_batch_orders_tenant_insert" on public.pick_batch_orders
      for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pick_batch_orders'
      and policyname = 'pick_batch_orders_tenant_update'
  ) then
    create policy "pick_batch_orders_tenant_update" on public.pick_batch_orders
      for update using (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pick_batch_orders'
      and policyname = 'pick_batch_orders_tenant_delete'
  ) then
    create policy "pick_batch_orders_tenant_delete" on public.pick_batch_orders
      for delete using (public.has_business_role(business_id, array['owner', 'admin']));
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pick_batch_events'
      and policyname = 'pick_batch_events_tenant_select'
  ) then
    create policy "pick_batch_events_tenant_select" on public.pick_batch_events
      for select using (public.is_business_member(business_id));
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pick_batch_events'
      and policyname = 'pick_batch_events_tenant_insert'
  ) then
    create policy "pick_batch_events_tenant_insert" on public.pick_batch_events
      for insert with check (public.has_business_role(business_id, array['owner', 'admin', 'staff']));
  end if;
end $$;

-- Replace old UUID-based batch numbers with readable date-based numbers.
with ranked as (
  select
    id,
    business_id,
    to_char(created_at, 'YYYYMMDD') as day,
    row_number() over (
      partition by business_id, to_char(created_at, 'YYYYMMDD')
      order by created_at asc, id asc
    ) as rn
  from public.pick_lists
  where batch_number ~ '^PL-[0-9]{8}-[0-9A-F]{6}$'
)
update public.pick_lists pl
set batch_number = 'PL-' || r.day || '-' || lpad(r.rn::text, 3, '0')
from ranked r
where pl.id = r.id;
