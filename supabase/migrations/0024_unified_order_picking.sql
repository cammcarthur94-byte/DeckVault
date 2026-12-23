-- DECKLEDGER: unified order management and picking
-- Adds separate payment and picking status fields, and extends pick batches
-- with stable batch numbers, idempotency keys, and lifecycle timestamps.
-- Existing marketplace order statuses and inventory movement logic stay intact.

alter table public.orders
  add column if not exists payment_status text not null default 'unknown';

alter table public.orders
  add column if not exists picking_status text not null default 'ready';

alter table public.orders
  drop constraint if exists orders_picking_status_check;

alter table public.orders
  add constraint orders_picking_status_check
  check (picking_status in ('ready', 'picking', 'picked', 'packed'));

alter table public.pick_lists
  add column if not exists batch_number text;

alter table public.pick_lists
  add column if not exists idempotency_key text;

alter table public.pick_lists
  add column if not exists started_at timestamptz;

alter table public.pick_lists
  add column if not exists picked_at timestamptz;

alter table public.pick_lists
  add column if not exists printed_at timestamptz;

alter table public.pick_lists
  add column if not exists print_count integer not null default 0;

alter table public.pick_lists
  add column if not exists settings jsonb not null default '{}'::jsonb;

alter table public.pick_lists
  drop constraint if exists pick_lists_status_check;

alter table public.pick_lists
  add constraint pick_lists_status_check
  check (
    status in (
      'open',
      'in_progress',
      'completed',
      'ready',
      'picking',
      'picked',
      'packed',
      'canceled'
    )
  );

create unique index if not exists idx_pick_lists_batch_number
  on public.pick_lists (business_id, batch_number)
  where batch_number is not null;

create unique index if not exists idx_pick_lists_idempotency_key
  on public.pick_lists (business_id, idempotency_key)
  where idempotency_key is not null;

-- Backfill payment status from normalized marketplace payload snapshots.
update public.orders
set payment_status = case
  when upper(coalesce(
    raw_payload->>'paymentStatus',
    raw_payload->>'payment_status',
    raw_payload->>'financial_status',
    raw_payload->>'displayFinancialStatus',
    raw_payload->>'orderPaymentStatus',
    raw_payload->>'order_payment_status',
    ''
  )) in ('PAID', 'AUTHORIZED', 'CAPTURED', 'COMPLETED', 'SETTLED', 'APPROVED') then 'paid'
  when upper(coalesce(
    raw_payload->>'paymentStatus',
    raw_payload->>'payment_status',
    raw_payload->>'financial_status',
    raw_payload->>'displayFinancialStatus',
    raw_payload->>'orderPaymentStatus',
    raw_payload->>'order_payment_status',
    ''
  )) in ('PARTIALLY_PAID', 'PARTIAL_PAID') then 'partially_paid'
  when upper(coalesce(
    raw_payload->>'paymentStatus',
    raw_payload->>'payment_status',
    raw_payload->>'financial_status',
    raw_payload->>'displayFinancialStatus',
    raw_payload->>'orderPaymentStatus',
    raw_payload->>'order_payment_status',
    ''
  )) in ('NOT_PAID', 'UNPAID') then 'unpaid'
  when upper(coalesce(
    raw_payload->>'paymentStatus',
    raw_payload->>'payment_status',
    raw_payload->>'financial_status',
    raw_payload->>'displayFinancialStatus',
    raw_payload->>'orderPaymentStatus',
    raw_payload->>'order_payment_status',
    ''
  )) in ('PENDING', 'PENDING_PAYMENT', 'OPEN', 'PROCESSING') then 'pending'
  when upper(coalesce(
    raw_payload->>'paymentStatus',
    raw_payload->>'payment_status',
    raw_payload->>'financial_status',
    raw_payload->>'displayFinancialStatus',
    raw_payload->>'orderPaymentStatus',
    raw_payload->>'order_payment_status',
    ''
  )) in ('FULLY_REFUNDED', 'REFUNDED', 'VOIDED') then
    case
      when upper(coalesce(raw_payload->>'paymentStatus', raw_payload->>'financial_status', '')) = 'VOIDED' then 'voided'
      else 'refunded'
    end
  when upper(coalesce(
    raw_payload->>'paymentStatus',
    raw_payload->>'payment_status',
    raw_payload->>'financial_status',
    raw_payload->>'displayFinancialStatus',
    raw_payload->>'orderPaymentStatus',
    raw_payload->>'order_payment_status',
    ''
  )) in ('PARTIALLY_REFUNDED', 'PARTIAL_REFUND') then 'partially_refunded'
  when upper(coalesce(
    raw_payload->>'paymentStatus',
    raw_payload->>'payment_status',
    raw_payload->>'financial_status',
    raw_payload->>'displayFinancialStatus',
    raw_payload->>'orderPaymentStatus',
    raw_payload->>'order_payment_status',
    ''
  )) in ('FAILED', 'DECLINED') then 'failed'
  else payment_status
end
where payment_status = 'unknown';

-- Backfill picking status: shipped/completed marketplace orders count as packed.
-- Orders already in legacy picking state stay picking.
update public.orders
set picking_status = 'packed'
where picking_status = 'ready'
  and order_status in ('shipped', 'completed');

update public.orders
set picking_status = 'picking'
where picking_status = 'ready'
  and order_status = 'picking';

-- Give existing pick batches a stable batch number when one is missing.
update public.pick_lists
set batch_number = 'PL-' || to_char(created_at, 'YYYYMMDD') || '-' || upper(substr(id::text, 1, 6))
where batch_number is null;
