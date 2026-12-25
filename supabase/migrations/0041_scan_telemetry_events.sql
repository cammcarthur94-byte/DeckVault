create table if not exists public.scan_telemetry_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid null,
  scan_item_id uuid null,
  stage text not null check (stage in (
    'upload',
    'preprocess',
    'game_router',
    'card_extraction',
    'catalog_match',
    'inventory_save',
    'poll_sync',
    'camera_start'
  )),
  outcome text not null check (outcome in ('ok', 'skipped', 'retry', 'error')),
  duration_ms integer not null check (duration_ms >= 0),

  -- Size & API cost fields (nullable per stage)
  raw_bytes integer null,
  processed_bytes integer null,
  api_calls integer not null default 0,
  input_tokens integer null,
  output_tokens integer null,

  -- Lightweight context for slicing
  detected_game text null,
  device_platform text null,
  error_code text null,
  meta jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now()
);

create index if not exists idx_scan_telemetry_session_stage
  on public.scan_telemetry_events (session_id, stage, created_at desc);

create index if not exists idx_scan_telemetry_scan_item
  on public.scan_telemetry_events (scan_item_id)
  where scan_item_id is not null;

-- Telemetry is server-managed. Anonymous clients have no access. Signed-in
-- server routes may append rows through the user client, but nobody except the
-- service role can read, update, or delete telemetry rows.
alter table public.scan_telemetry_events enable row level security;

revoke all on table public.scan_telemetry_events from public, anon, authenticated, service_role;
grant insert on table public.scan_telemetry_events to authenticated;
grant select, insert, delete on table public.scan_telemetry_events to service_role;

create policy "scan_telemetry_events_authenticated_insert"
  on public.scan_telemetry_events
  for insert
  to authenticated
  with check (true);

-- Telemetry rows are append-only and can be pruned after the retention window:
-- delete from public.scan_telemetry_events where created_at < now() - interval '30 days';
