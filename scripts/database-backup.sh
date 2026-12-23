#!/usr/bin/env bash
set -euo pipefail

# DeckLedger encrypted logical backup and restore verification.
#
# Usage:
#   bash scripts/database-backup.sh backup [work-dir]
#   bash scripts/database-backup.sh verify [work-dir]
#
# Required environment:
#   SUPABASE_DB_URL          direct PostgreSQL connection string (backup mode)
#   BACKUP_ENCRYPTION_KEY    32+ character passphrase; store offline
#   POSTGRES_IMAGE           optional, default postgres:17
#
# Backup mode creates a custom-format pg_dump, records row counts, encrypts the
# dump with AES-256-CBC + PBKDF2, writes a SHA-256 checksum, and deletes the
# plaintext dump. Verify mode checks the checksum, decrypts, lists the archive,
# restores public + supabase_migrations into a temporary PostgreSQL 17
# container, matches row counts, and deletes the plaintext restore before exit.

MODE="${1:-backup}"
WORK_DIR="${2:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/deckledger-db-backup-${GITHUB_RUN_ID:-manual}}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:17}"
BACKUP_NAME="deckledger-backup.dump"
ENCRYPTED_NAME="${BACKUP_NAME}.enc"
CHECKSUM_NAME="${ENCRYPTED_NAME}.sha256"
COUNTS_NAME="expected-counts.txt"
COUNTS_SQL_NAME="expected-counts.sql"
RESTORE_NAME="restore.dump"
RESTORE_LIST="restore-list.txt"
ACTUAL_COUNTS_NAME="actual-counts.txt"

mkdir -p "$WORK_DIR"
chmod 700 "$WORK_DIR"
WORK_DIR_ABS="$(cd "$WORK_DIR" && pwd)"

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

require_env() {
  local name="$1"
  if [ -z "${!name:-}" ]; then
    echo "Missing required environment variable: $name" >&2
    exit 1
  fi
}

counts_query() {
  cat <<'SQL'
select 'businesses=' || count(*) from public.businesses
union all select 'business_members=' || count(*) from public.business_members
union all select 'inventory_items=' || count(*) from public.inventory_items
union all select 'orders=' || count(*) from public.orders
union all select 'order_items=' || count(*) from public.order_items
union all select 'marketplace_connections=' || count(*) from public.marketplace_connections
union all select 'marketplace_credentials=' || count(*) from public.marketplace_credentials
union all select 'pick_lists=' || count(*) from public.pick_lists
union all select 'schema_migrations=' || count(*) from supabase_migrations.schema_migrations
order by 1;
SQL
}

PG_NETWORK=""
run_pg_tools() {
  local script="$1"
  shift
  local network_args=()
  if [ -n "$PG_NETWORK" ]; then
    network_args=(--network "$PG_NETWORK")
  fi
  docker run --rm -i "${network_args[@]}" \
    -e DATABASE_URL -e PGPASSWORD \
    -v "$WORK_DIR_ABS:/backup" "$@" \
    "$POSTGRES_IMAGE" sh -ec "$script"
}

require_command docker
require_command openssl
require_command sha256sum

if [ "$MODE" = "backup" ]; then
  require_env SUPABASE_DB_URL
  require_env BACKUP_ENCRYPTION_KEY
  if [ "${#BACKUP_ENCRYPTION_KEY}" -lt 32 ]; then
    echo "BACKUP_ENCRYPTION_KEY must be at least 32 characters." >&2
    exit 1
  fi

  export DATABASE_URL="$SUPABASE_DB_URL"
  counts_query > "$WORK_DIR_ABS/$COUNTS_SQL_NAME"

  echo "Creating logical backup..."
  run_pg_tools 'pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --file=/backup/'"$BACKUP_NAME"
  test -s "$WORK_DIR_ABS/$BACKUP_NAME"

  echo "Recording expected row counts..."
  run_pg_tools 'psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -At -f /backup/'"$COUNTS_SQL_NAME"' > /backup/'"$COUNTS_NAME"
  test -s "$WORK_DIR_ABS/$COUNTS_NAME"

  echo "Encrypting backup..."
  openssl enc -aes-256-cbc -pbkdf2 -salt -md sha256 \
    -pass env:BACKUP_ENCRYPTION_KEY \
    -in "$WORK_DIR_ABS/$BACKUP_NAME" \
    -out "$WORK_DIR_ABS/$ENCRYPTED_NAME"
  (cd "$WORK_DIR_ABS" && sha256sum "$ENCRYPTED_NAME" > "$CHECKSUM_NAME")
  rm -f "$WORK_DIR_ABS/$BACKUP_NAME"

  echo "Encrypted backup ready: $ENCRYPTED_NAME"
  exit 0
fi

if [ "$MODE" != "verify" ]; then
  echo "Unknown mode: $MODE (expected backup or verify)" >&2
  exit 1
fi

require_env BACKUP_ENCRYPTION_KEY
test -s "$WORK_DIR_ABS/$ENCRYPTED_NAME"
test -s "$WORK_DIR_ABS/$CHECKSUM_NAME"
test -s "$WORK_DIR_ABS/$COUNTS_NAME"

counts_query > "$WORK_DIR_ABS/$COUNTS_SQL_NAME"

echo "Checking encrypted backup checksum..."
(cd "$WORK_DIR_ABS" && sha256sum -c "$CHECKSUM_NAME")

CONTAINER="deckledger-restore-${GITHUB_RUN_ID:-$$}-${RANDOM}"
NETWORK="deckledger-restore-net-${GITHUB_RUN_ID:-$$}-${RANDOM}"
cleanup() {
  rm -f "$WORK_DIR_ABS/$RESTORE_NAME" "$WORK_DIR_ABS/$ACTUAL_COUNTS_NAME"
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Decrypting backup..."
openssl enc -d -aes-256-cbc -pbkdf2 -md sha256 \
  -pass env:BACKUP_ENCRYPTION_KEY \
  -in "$WORK_DIR_ABS/$ENCRYPTED_NAME" \
  -out "$WORK_DIR_ABS/$RESTORE_NAME"

echo "Checking archive contents..."
run_pg_tools 'pg_restore --list /backup/'"$RESTORE_NAME"' > /backup/'"$RESTORE_LIST"
grep -q "TABLE DATA public orders" "$WORK_DIR_ABS/$RESTORE_LIST"
grep -q "TABLE DATA public inventory_items" "$WORK_DIR_ABS/$RESTORE_LIST"
grep -q "TABLE DATA public marketplace_credentials" "$WORK_DIR_ABS/$RESTORE_LIST"
grep -q "TABLE DATA supabase_migrations schema_migrations" "$WORK_DIR_ABS/$RESTORE_LIST"

echo "Restoring into temporary PostgreSQL 17..."
docker network create "$NETWORK" >/dev/null
docker run -d --name "$CONTAINER" --network "$NETWORK" \
  -e POSTGRES_PASSWORD=deckledger_restore_check \
  "$POSTGRES_IMAGE" >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$CONTAINER" pg_isready -U postgres >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec "$CONTAINER" pg_isready -U postgres >/dev/null

# Minimal Supabase compatibility objects for a public + migrations restore.
# This is a restore drill, not a replacement for a full Supabase restore.
cat <<'SQL' | docker exec -i "$CONTAINER" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create function auth.role() returns text language sql stable as $$ select 'service_role'::text $$;
SQL

PG_NETWORK="$NETWORK"
export PGPASSWORD=deckledger_restore_check
run_pg_tools 'pg_restore --clean --if-exists --no-owner --no-privileges --section=pre-data --section=data --schema=public --schema=supabase_migrations --host='"$CONTAINER"' --username=postgres --dbname=postgres /backup/'"$RESTORE_NAME"

echo "Comparing restored row counts..."
run_pg_tools 'psql --host='"$CONTAINER"' --username=postgres --dbname=postgres -X -v ON_ERROR_STOP=1 -At -f /backup/'"$COUNTS_SQL_NAME"' > /backup/'"$ACTUAL_COUNTS_NAME"

diff -u "$WORK_DIR_ABS/$COUNTS_NAME" "$WORK_DIR_ABS/$ACTUAL_COUNTS_NAME"

echo "Backup verified: checksum, archive contents, restore, and row counts match."
