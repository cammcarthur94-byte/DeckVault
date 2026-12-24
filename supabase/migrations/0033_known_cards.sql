-- Learned corrections: game + card name + card number -> set and rarity.
-- Used to auto-fill fields that Vision returns empty on future scans.
create table if not exists public.known_cards (
  id uuid primary key default gen_random_uuid(),
  game_slug text not null references public.games(slug),
  card_name text not null,
  card_number text not null,
  card_name_key text not null,
  card_number_key text not null,
  set_name text,
  rarity text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (game_slug, card_name_key, card_number_key)
);

alter table public.known_cards enable row level security;

revoke all on table public.known_cards from public, anon, authenticated;
grant select, insert, update on table public.known_cards to authenticated;
grant all on table public.known_cards to service_role;

drop policy if exists "known_cards_select_authenticated" on public.known_cards;
create policy "known_cards_select_authenticated" on public.known_cards
  for select to authenticated using (true);

drop policy if exists "known_cards_insert_authenticated" on public.known_cards;
create policy "known_cards_insert_authenticated" on public.known_cards
  for insert to authenticated with check (true);

drop policy if exists "known_cards_update_authenticated" on public.known_cards;
create policy "known_cards_update_authenticated" on public.known_cards
  for update to authenticated using (true) with check (true);
