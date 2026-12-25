-- DeckLedger Migration 0043: Telemetry write lockdown and retention support.
--
-- Telemetry inserts now come only from the server-side service-role/admin
-- client. Signed-in browser clients no longer have an insert policy or INSERT
-- grant on scan_telemetry_events.

drop policy if exists "scan_telemetry_events_authenticated_insert"
  on public.scan_telemetry_events;

revoke insert on table public.scan_telemetry_events from authenticated;
revoke all on table public.scan_telemetry_events from public, anon;

grant select, insert, delete on table public.scan_telemetry_events to service_role;

-- Supports retention pruning by age.
create index if not exists idx_scan_telemetry_events_created_at
  on public.scan_telemetry_events (created_at);

-- Deletes telemetry rows older than the retention window and returns the
-- number of deleted rows. Callable by the service role only (cron/admin SQL).
create or replace function public.prune_scan_telemetry_events(
  p_retention_days integer default 30
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(1, coalesce(p_retention_days, 30));
  v_deleted integer;
begin
  delete from public.scan_telemetry_events
  where created_at < now() - make_interval(days => v_days);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_scan_telemetry_events(integer)
  from public, anon, authenticated;
grant execute on function public.prune_scan_telemetry_events(integer)
  to service_role;

-- Example scheduled pruning (run from an admin/cron context):
-- select public.prune_scan_telemetry_events(30);
