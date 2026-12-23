-- DeckLedger Migration 0018: Supabase Cron primary scheduler
-- Idempotent and forward-safe. Replaces the duplicate Vercel Cron schedules.
--
-- Schedules:
--   deckledger-scan-jobs         */2 * * * *   POST /api/cron/scan-jobs
--   deckledger-marketplace-sync  */10 * * * *  POST /api/cron/marketplace-sync
--   deckledger-cron-log-sync     */2 * * * *   collects pg_net responses
--
-- Required Supabase Vault secrets (create them outside SQL, never in source):
--   deckledger_app_url      = production HTTPS origin, for example https://deckvault-seven.vercel.app
--   deckledger_cron_secret  = the same value as the production CRON_SECRET
--
-- If both secrets are present when this migration runs, the jobs are scheduled.
-- If they are missing, this migration creates the functions only and prints a
-- notice. After adding the secrets, run:
--   select public.configure_deckledger_cron_jobs();

-- Do not add custom grants or revokes on the cron or net schemas here.
-- Supabase manages those extension privileges. Extra grants cause pg_cron
-- extension repairs and upgrades to fail with "dependent privileges exist".
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table if not exists public.cron_execution_log (
  id uuid primary key default gen_random_uuid(),
  job_name text not null check (job_name in ('scan-jobs', 'marketplace-sync')),
  endpoint_path text not null check (
    endpoint_path in ('/api/cron/scan-jobs', '/api/cron/marketplace-sync')
  ),
  request_id bigint,
  status text not null default 'queued' check (
    status in ('queued', 'succeeded', 'failed', 'timed_out', 'no_response', 'skipped_overlap')
  ),
  http_status integer,
  timeout_ms integer not null default 90000 check (timeout_ms between 1000 and 120000),
  duration_ms integer,
  error_message text,
  response_excerpt text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create unique index if not exists idx_cron_execution_log_request_id
  on public.cron_execution_log(request_id)
  where request_id is not null;

create index if not exists idx_cron_execution_log_job_created
  on public.cron_execution_log(job_name, created_at desc);

create index if not exists idx_cron_execution_log_open
  on public.cron_execution_log(status, created_at desc)
  where status in ('queued', 'timed_out');

alter table public.cron_execution_log enable row level security;

revoke all on table public.cron_execution_log from public, anon, authenticated;
grant select on table public.cron_execution_log to service_role;

create or replace function public.sync_deckledger_cron_responses()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_updated integer := 0;
  v_no_response integer := 0;
begin
  if to_regclass('net._http_response') is null then
    return 0;
  end if;

  update public.cron_execution_log as log
  set
    status = case
      when response.timed_out is true then 'timed_out'
      when response.error_msg is not null then 'failed'
      when response.status_code between 200 and 299 then 'succeeded'
      else 'failed'
    end,
    http_status = response.status_code,
    completed_at = coalesce(response.created, now()),
    duration_ms = greatest(
      0,
      floor(extract(epoch from (coalesce(response.created, now()) - log.created_at)) * 1000)::integer
    ),
    error_message = case
      when response.timed_out is true then 'Scheduled endpoint request timed out in pg_net.'
      when response.error_msg is not null then left(response.error_msg, 1000)
      when response.status_code between 200 and 299 then null
      else 'Scheduled endpoint returned HTTP ' || coalesce(response.status_code::text, 'unknown') || '.'
    end,
    response_excerpt = left(coalesce(response.content, ''), 2000),
    details = coalesce(log.details, '{}'::jsonb) || jsonb_build_object(
      'timed_out', coalesce(response.timed_out, false),
      'content_type', response.content_type,
      'pg_net_response_created', response.created
    )
  from net._http_response as response
  where log.request_id = response.id
    and log.status = 'queued';

  get diagnostics v_updated = row_count;

  update public.cron_execution_log
  set
    status = 'no_response',
    completed_at = now(),
    error_message = 'No pg_net response was recorded within the timeout window.'
  where status = 'queued'
    and created_at < now() - make_interval(
      secs => ((timeout_ms + 120000)::double precision / 1000.0)
    );

  get diagnostics v_no_response = row_count;

  return v_updated + v_no_response;
end;
$function$;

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

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'deckledger_cron_secret'
  limit 1;

  if v_secret is null or length(trim(v_secret)) = 0 then
    raise exception 'Missing Vault secret deckledger_cron_secret. Add the production CRON_SECRET to Supabase Vault first.';
  end if;

  select decrypted_secret into v_base_url
  from vault.decrypted_secrets
  where name = 'deckledger_app_url'
  limit 1;

  v_base_url := regexp_replace(coalesce(trim(v_base_url), ''), '/+$', '');
  if v_base_url !~ '^https://[^/]+' then
    raise exception 'Missing or invalid Vault secret deckledger_app_url. Use the production HTTPS origin.';
  end if;

  select net.http_post(
    url := v_base_url || p_endpoint_path,
    body := jsonb_build_object(
      'source', 'supabase_cron',
      'job', p_job_name,
      'queued_at', now()
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || trim(v_secret)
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
  v_secret text;
  v_base_url text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'pg_cron is not enabled. Apply migration 0018 before configuring Supabase Cron.';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise exception 'pg_net is not enabled. Apply migration 0018 before configuring Supabase Cron.';
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'deckledger_cron_secret'
  limit 1;
  if v_secret is null or length(trim(v_secret)) = 0 then
    raise exception 'Missing Vault secret deckledger_cron_secret. Add the production CRON_SECRET first.';
  end if;

  select decrypted_secret into v_base_url
  from vault.decrypted_secrets
  where name = 'deckledger_app_url'
  limit 1;
  v_base_url := regexp_replace(coalesce(trim(v_base_url), ''), '/+$', '');
  if v_base_url !~ '^https://[^/]+' then
    raise exception 'Missing or invalid Vault secret deckledger_app_url. Use the production HTTPS origin.';
  end if;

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
        'name', 'deckledger-cron-log-sync',
        'schedule', '*/2 * * * *',
        'job_id', v_sync_job_id,
        'endpoint', null
      )
    )
  );
end;
$function$;

revoke all on function public.sync_deckledger_cron_responses() from public, anon, authenticated;
revoke all on function public.queue_deckledger_cron_request(text, text, integer) from public, anon, authenticated;
revoke all on function public.configure_deckledger_cron_jobs() from public, anon, authenticated;

grant execute on function public.sync_deckledger_cron_responses() to service_role;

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
