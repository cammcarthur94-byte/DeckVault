import { promises as fs } from "node:fs";
import path from "node:path";

const migrationsDir = path.resolve(process.cwd(), "supabase", "migrations");
const entries = (await fs.readdir(migrationsDir))
  .filter((name) => name.endsWith(".sql"))
  .sort();

const errors = [];
const requiredMigration = "0015_saas_production_infrastructure.sql";
const correctiveMigration = "0016_critical_security_and_quota_fixes.sql";
const cronMigration = "0018_supabase_cron_scheduler.sql";
const cronSecurityMigration = "0019_cron_security_hardening.sql";
const credentialAccessMigration = "0029_restrict_marketplace_credential_reads.sql";
const seenVersions = new Map();

if (entries.length === 0) {
  errors.push("No migration files found.");
}

for (const name of entries) {
  if (!/^\d{4,}_[a-z0-9_]+\.sql$/.test(name)) {
    errors.push(`Invalid migration filename: ${name}`);
  }
  const version = /^(\d+)_/.exec(name)?.[1];
  if (version) {
    if (seenVersions.has(version)) {
      errors.push(`Duplicate migration version prefix ${version}: ${seenVersions.get(version)} and ${name}`);
    } else {
      seenVersions.set(version, name);
    }
  }
  const sql = await fs.readFile(path.join(migrationsDir, name), "utf8");
  if (!sql.trim()) {
    errors.push(`Migration is empty: ${name}`);
  }
  const dollarQuotes = (sql.match(/\$\$/g) ?? []).length;
  if (dollarQuotes % 2 !== 0) {
    errors.push(`Unbalanced $$ function delimiters in ${name}`);
  }
  if (/\b(drop\s+table|truncate\s+table)\b/i.test(sql)) {
    errors.push(`Destructive table statement found in ${name}; use a forward-safe migration.`);
  }
}

if (!entries.includes(requiredMigration)) {
  errors.push(`Missing required migration: ${requiredMigration}`);
} else {
  const sql = await fs.readFile(path.join(migrationsDir, requiredMigration), "utf8");
  const requiredSnippets = [
    "create table if not exists public.business_entitlements",
    "create table if not exists public.scan_usage_events",
    "create table if not exists public.api_rate_limits",
    "create table if not exists public.application_error_events",
    "create or replace function public.consume_scan_usage",
    "create or replace function public.consume_rate_limit",
    "unique (business_id, idempotency_key)",
    "enable row level security",
  ];
  for (const snippet of requiredSnippets) {
    if (!sql.toLowerCase().includes(snippet.toLowerCase())) {
      errors.push(`${requiredMigration} is missing required statement: ${snippet}`);
    }
  }
  const canonicalTables = [
    "public.business_entitlements",
    "public.scan_usage_events",
    "public.api_rate_limits",
    "public.application_error_events",
  ];
  for (const table of canonicalTables) {
    if (!new RegExp(table.replace(".", "\\."), "i").test(sql)) {
      errors.push(`Missing table definition reference: ${table}`);
    }
  }
}

if (!entries.includes(correctiveMigration)) {
  errors.push(`Missing required corrective migration: ${correctiveMigration}`);
} else {
  const sql = await fs.readFile(path.join(migrationsDir, correctiveMigration), "utf8");
  const requiredSnippets = [
    "add column if not exists unlimited_scans boolean not null default false",
    "business_entitlements_scan_quota_explicit",
    'drop policy if exists "business_entitlements_owner_update"',
    'drop policy if exists "scan_usage_events_owner_delete"',
    "revoke select, insert, update, delete, truncate",
    "grant select on public.business_entitlements to authenticated",
    "grant all on public.business_entitlements to service_role",
    "p_default_unlimited boolean",
    "to service_role;",
  ];
  for (const snippet of requiredSnippets) {
    if (!sql.toLowerCase().includes(snippet.toLowerCase())) {
      errors.push(`${correctiveMigration} is missing required statement: ${snippet}`);
    }
  }
}

if (!entries.includes(cronMigration)) {
  errors.push(`Missing required Supabase Cron migration: ${cronMigration}`);
} else {
  const sql = await fs.readFile(path.join(migrationsDir, cronMigration), "utf8");
  const requiredSnippets = [
    "create extension if not exists pg_cron with schema pg_catalog",
    "create extension if not exists pg_net with schema extensions",
    "public.cron_execution_log",
    "vault.decrypted_secrets",
    "deckledger_cron_secret",
    "deckledger_app_url",
    "cron.schedule(",
    "'deckledger-scan-jobs'",
    "'*/2 * * * *'",
    "'deckledger-marketplace-sync'",
    "'*/10 * * * *'",
    "'/api/cron/scan-jobs'",
    "'/api/cron/marketplace-sync'",
    "status in ('queued', 'succeeded', 'failed', 'timed_out', 'no_response', 'skipped_overlap')",
    "enable row level security",
    "revoke all on table public.cron_execution_log from public, anon, authenticated",
    "skipped_overlap",
  ];
  for (const snippet of requiredSnippets) {
    if (!sql.toLowerCase().includes(snippet.toLowerCase())) {
      errors.push(`${cronMigration} is missing required statement: ${snippet}`);
    }
  }
  if (/Bearer\s+[A-Za-z0-9._-]{12,}/i.test(sql)) {
    errors.push(`${cronMigration} appears to contain a hardcoded bearer credential.`);
  }
}

if (!entries.includes(cronSecurityMigration)) {
  errors.push(`Missing required Supabase Cron security migration: ${cronSecurityMigration}`);
} else {
  const sql = await fs.readFile(path.join(migrationsDir, cronSecurityMigration), "utf8");
  const requiredSnippets = [
    "public.deckledger_cron_config",
    "no path, query, or credentials",
    "revoke all on function public.deckledger_cron_config() from public, anon, authenticated",
    "create or replace function public.queue_deckledger_cron_request",
    "create or replace function public.configure_deckledger_cron_jobs",
  ];
  for (const snippet of requiredSnippets) {
    if (!sql.toLowerCase().includes(snippet.toLowerCase())) {
      errors.push(`${cronSecurityMigration} is missing required statement: ${snippet}`);
    }
  }
  if (/Bearer\s+[A-Za-z0-9._-]{12,}/i.test(sql)) {
    errors.push(`${cronSecurityMigration} appears to contain a hardcoded bearer credential.`);
  }
}

if (!entries.includes(credentialAccessMigration)) {
  errors.push(`Missing required credential access migration: ${credentialAccessMigration}`);
} else {
  const sql = await fs.readFile(path.join(migrationsDir, credentialAccessMigration), "utf8");
  const requiredSnippets = [
    "alter table public.marketplace_credentials enable row level security",
    "drop policy if exists %I on public.marketplace_credentials",
    "revoke all on table public.marketplace_credentials from public, anon, authenticated",
    "grant all on table public.marketplace_credentials to service_role",
  ];
  for (const snippet of requiredSnippets) {
    if (!sql.toLowerCase().includes(snippet.toLowerCase())) {
      errors.push(`${credentialAccessMigration} is missing required statement: ${snippet}`);
    }
  }
}

if (errors.length > 0) {
  console.error("Migration verification failed:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(
  `Migration verification passed: ${entries.length} files, canonical ${entries[0]} .. ${entries[entries.length - 1]}.`
);
