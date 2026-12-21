-- DeckLedger Migration 0002: Storage bucket for card scans, realtime publication, and mobile QR helper
-- Idempotent: safe to re-run in Supabase SQL Editor or via CLI

-- 1. Create private storage bucket for card scan images (front & back)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'card-scans',
  'card-scans',
  false,
  15728640, -- 15 MB per image
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do nothing;

-- Storage RLS policies: path convention is "{business_id}/{session_id}/{filename}"
drop policy if exists "card_scans_tenant_select" on storage.objects;
create policy "card_scans_tenant_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'card-scans'
    and public.is_business_member((storage.foldername(name))[1]::uuid)
  );

drop policy if exists "card_scans_tenant_insert" on storage.objects;
create policy "card_scans_tenant_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'card-scans'
    and public.has_business_role((storage.foldername(name))[1]::uuid, array['owner', 'admin', 'staff'])
  );

drop policy if exists "card_scans_tenant_delete" on storage.objects;
create policy "card_scans_tenant_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'card-scans'
    and public.has_business_role((storage.foldername(name))[1]::uuid, array['owner', 'admin'])
  );

-- 2. Allow authenticated users to cache verified external card catalog entries & prices
drop policy if exists "card_catalog_insert_authenticated" on public.card_catalog;
create policy "card_catalog_insert_authenticated" on public.card_catalog
  for insert to authenticated
  with check (true);

drop policy if exists "card_catalog_update_authenticated" on public.card_catalog;
create policy "card_catalog_update_authenticated" on public.card_catalog
  for update to authenticated
  using (true);

drop policy if exists "market_prices_insert_authenticated" on public.market_prices;
create policy "market_prices_insert_authenticated" on public.market_prices
  for insert to authenticated
  with check (true);

-- 3. Add optional inventory location & manual metadata columns to scan_items
alter table public.scan_items
  add column if not exists game_hint text references public.games(slug),
  add column if not exists target_location_id uuid references public.inventory_locations(id) on delete set null,
  add column if not exists finish_override text,
  add column if not exists language_override text,
  add column if not exists image_quality_notes text,
  add column if not exists review_reason text;

-- 4. Enable Supabase Realtime on scan_items and scan_sessions for live mobile -> desktop updates
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'scan_items'
  ) then
    alter publication supabase_realtime add table public.scan_items;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'scan_sessions'
  ) then
    alter publication supabase_realtime add table public.scan_sessions;
  end if;
end $$;
