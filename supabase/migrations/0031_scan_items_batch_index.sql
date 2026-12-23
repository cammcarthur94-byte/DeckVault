-- Preserve the client upload order for desktop batch scans.
-- batch_index is assigned by the uploader (0, 1, 2, ...) so placeholders and
-- finished rows stay in the same order regardless of processing completion.

alter table public.scan_items
  add column if not exists batch_index integer;

create index if not exists idx_scan_items_session_batch_order
  on public.scan_items (session_id, batch_index, created_at);
