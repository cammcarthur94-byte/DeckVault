-- DeckLedger Migration 0034: Scheduled retention cleanup
-- Adds a daily Supabase Cron job for /api/cron/retention-cleanup:
--   deckledger-retention-cleanup  40 3 * * *  POST /api/cron/retention-cleanup
--
-- The endpoint deletes pending privacy requests older than 30 days, handled
-- privacy requests marked handled 30+ days ago, and data for Shopify stores
-- uninstalled 30+ days ago when shop/redact was missed.
--
-- Idempotent and forward-safe. If Vault secrets are present when this
-- migration runs, all DeckLedger cron jobs are rescheduled automatically.
-- After adding the secrets, run:
--   select public.configure_deckledger_cron_jobs();

alter table public.cron_execution_log
  drop constraint if exists cron_execution_log_job_name_check;

alter table public.cron_execution_log
  add constraint cron_execution_log_job_name_check
  check (job_name in ('scan-jobs', 'marketplace-sync', 'retention-cleanup'));

alter table public.cron_execution_log
  drop constraint if exists cron_execution_log_endpoint_path_check;

alter table public.cron_execution_log
  add constraint cron_execution_log_endpoint_path_check
  check (
    endpoint_path in (
      '/api/cron/scan-jobs',
      '/api/cron/marketplace-sync',
      '/api/cron/retention-cleanup'
    )
  );

create or replace function public.queue_deckledger_cron_request(
  p_job_name text,
  p_endpoint_path text,
  p_timeout_ms integer default 90000
)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_secret text;
  v_base_url text;
  v_request_id bigint;
  v_previous_id uuid;
  v_previous_status text;
  v_previous_created_at timestamptz;
begin
  if not (
    (p_job_name = 'scan-jobs' and p_endpoint_path = '/api/cron/scan-jobs')
    or (p_job_name = 'marketplace-sync' and p_endpoint_path = '/api/cron/marketplace-sync')
    or (p_job_name = 'retention-cleanup' and p_endpoint_path = '/api/cron/retention-cleanup')
  ) then
    raise exception 'Unsupported DeckLedger cron target: % %', p_job_name, p_endpoint_path;
  end if;

  if p_timeout_ms is null or p_timeout_ms < 1000 or p_timeout_ms > 120000 then
    raise exception 'DeckLedger cron timeout must be between 1000 and 120000 ms.';
  end if;

  if to_regclass('net.http_request_queue') is null then
    raise exception 'pg_net is not enabled; cannot queue DeckLedger cron request.';
  end if;

  perform public.sync_deckledger_cron_responses();

  select log.id, log.status, log.created_at
    into v_previous_id, v_previous_status, v_previous_created_at
  from public.cron_execution_log as log
  where log.job_name = p_job_name
    and (
      log.status = 'queued'
      or (log.status = 'timed_out' and log.created_at > now() - interval '5 minutes')
    )
  order by log.created_at desc
  limit 1;

  if v_previous_id is not null then
    insert into public.cron_execution_log (
      job_name, endpoint_path, status, timeout_ms, error_message, details, completed_at
    ) values (
      p_job_name,
      p_endpoint_path,
      'skipped_overlap',
      p_timeout_ms,
      'Previous scheduled execution is still in progress or recently timed out. This tick was skipped to prevent overlap.',
      jsonb_build_object(
        'previous_log_id', v_previous_id,
        'previous_status', v_previous_status,
        'previous_created_at', v_previous_created_at
      ),
      now()
    );
    return null;
  end if;

  select config.base_url, config.cron_secret
    into v_base_url, v_secret
  from public.deckledger_cron_config() as config;

  select net.http_post(
    url := v_base_url || p_endpoint_path,
    body := jsonb_build_object(
      'source', 'supabase_cron',
      'job', p_job_name,
      'queued_at', now()
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    timeout_milliseconds := p_timeout_ms
  ) into v_request_id;

  if v_request_id is null then
    raise exception 'pg_net did not return a request id for DeckLedger cron job %.', p_job_name;
  end if;

  insert into public.cron_execution_log (
    job_name, endpoint_path, request_id, status, timeout_ms, details
  ) values (
    p_job_name,
    p_endpoint_path,
    v_request_id,
    'queued',
    p_timeout_ms,
    jsonb_build_object('source', 'supabase_cron', 'scheduled_at', now())
  );

  return v_request_id;
end;
$function$;

create or replace function public.configure_deckledger_cron_jobs()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_scan_job_id bigint;
  v_market_job_id bigint;
  v_sync_job_id bigint;
  v_retention_job_id bigint;
  v_base_url text;
  v_secret text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'pg_cron is not enabled. Apply migration 0018 before configuring Supabase Cron.';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise exception 'pg_net is not enabled. Apply migration 0018 before configuring Supabase Cron.';
  end if;

  select config.base_url, config.cron_secret
    into v_base_url, v_secret
  from public.deckledger_cron_config() as config;

  v_scan_job_id := cron.schedule(
    'deckledger-scan-jobs',
    '*/2 * * * *',
    $command$select public.queue_deckledger_cron_request('scan-jobs', '/api/cron/scan-jobs', 90000);$command$
  );

  v_market_job_id := cron.schedule(
    'deckledger-marketplace-sync',
    '*/10 * * * *',
    $command$select public.queue_deckledger_cron_request('marketplace-sync', '/api/cron/marketplace-sync', 90000);$command$
  );

  v_retention_job_id := cron.schedule(
    'deckledger-retention-cleanup',
    '40 3 * * *',
    $command$select public.queue_deckledger_cron_request('retention-cleanup', '/api/cron/retention-cleanup', 90000);$command$
  );

  v_sync_job_id := cron.schedule(
    'deckledger-cron-log-sync',
    '*/2 * * * *',
    $command$select public.sync_deckledger_cron_responses();$command$
  );

  return jsonb_build_object(
    'scheduled', true,
    'jobs', jsonb_build_array(
      jsonb_build_object(
        'name', 'deckledger-scan-jobs',
        'schedule', '*/2 * * * *',
        'job_id', v_scan_job_id,
        'endpoint', '/api/cron/scan-jobs'
      ),
      jsonb_build_object(
        'name', 'deckledger-marketplace-sync',
        'schedule', '*/10 * * * *',
        'job_id', v_market_job_id,
        'endpoint', '/api/cron/marketplace-sync'
      ),
      jsonb_build_object(
        'name', 'deckledger-retention-cleanup',
        'schedule', '40 3 * * *',
        'job_id', v_retention_job_id,
        'endpoint', '/api/cron/retention-cleanup'
      ),
      jsonb_build_object(
        'name', 'deckledger-cron-log-sync',
        'schedule', '*/2 * * * *',
        'job_id', v_sync_job_id,
        'endpoint', null
      )
    )
  );
end;
$function$;

revoke all on function public.queue_deckledger_cron_request(text, text, integer) from public, anon, authenticated;
revoke all on function public.configure_deckledger_cron_jobs() from public, anon, authenticated;

do $do$
declare
  v_ready boolean := false;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net')
     and to_regclass('vault.decrypted_secrets') is not null then
    execute $check$
      select exists (
        select 1 from vault.decrypted_secrets where name = 'deckledger_cron_secret'
      ) and exists (
        select 1 from vault.decrypted_secrets where name = 'deckledger_app_url'
      )
    $check$ into v_ready;
  end if;

  if v_ready then
    perform public.configure_deckledger_cron_jobs();
  else
    raise notice 'DeckLedger Supabase Cron jobs were not scheduled. Add Vault secrets deckledger_app_url and deckledger_cron_secret, then call public.configure_deckledger_cron_jobs().';
  end if;
end
$do$;
