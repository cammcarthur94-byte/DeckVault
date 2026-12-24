-- Concise reason shown under review, unidentified, and failed scan rows.
alter table public.scan_items
  add column if not exists diagnostic_reason text;
