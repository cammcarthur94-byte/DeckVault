-- DeckLedger Migration 0029: server-only marketplace credential access.
--
-- Signed-in server routes read marketplace_credentials through the server-only
-- service-role client after checking the tenant and user role. Browser clients
-- must never read credential rows. Remove all client policies and table
-- privileges so direct anon/authenticated queries fail closed, even if a
-- future policy is added by mistake.

alter table public.marketplace_credentials enable row level security;

do $$
declare
  v_policy record;
begin
  for v_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'marketplace_credentials'
  loop
    execute format(
      'drop policy if exists %I on public.marketplace_credentials',
      v_policy.policyname
    );
  end loop;
end
$$;

revoke all on table public.marketplace_credentials from public, anon, authenticated;
grant all on table public.marketplace_credentials to service_role;
