import { promises as fs } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";

const BOOTSTRAP_SQL = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);

create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create or replace function auth.role() returns text
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    current_user
  )
$$;

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  owner uuid
);
create or replace function storage.foldername(name text) returns text[]
language sql immutable
as $$
  select string_to_array(name, '/')
$$;

create publication supabase_realtime;

-- Mirror Supabase default privileges for the public API roles. RLS policies and
-- explicit migration revokes still control effective access.
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

export type TestAuthRole = "authenticated" | "service_role" | "anon";

export interface PglitePostgresHarness {
  db: PGlite;
  pool: pg.Pool;
  port: number;
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<pg.QueryResult<T>>;
  withAuth<T>(
    options: { role: TestAuthRole; userId?: string | null },
    fn: (client: pg.PoolClient) => Promise<T>
  ): Promise<T>;
  close(): Promise<void>;
}

/**
 * Starts a disposable PostgreSQL 16 database (PGlite WASM), applies every
 * Supabase migration in filename order, and exposes real `pg` connections over
 * localhost. Only the pgcrypto extension line is skipped because PGlite does not
 * bundle it; Postgres 16 provides gen_random_uuid() in core.
 */
export async function startPglitePostgres(): Promise<PglitePostgresHarness> {
  const db = await PGlite.create();
  await db.exec(BOOTSTRAP_SQL);

  const migrationsDir = path.resolve(process.cwd(), "supabase", "migrations");
  const files = (await fs.readdir(migrationsDir))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const raw = await fs.readFile(path.join(migrationsDir, file), "utf8");
    const sql = raw
      .replace(
        /create extension if not exists "pgcrypto";/gi,
        "-- pgcrypto skipped in disposable PGlite database (gen_random_uuid is built in)"
      )
      .replace(
        /create extension if not exists pg_cron with schema pg_catalog;/gi,
        "-- pg_cron skipped in disposable PGlite database"
      )
      .replace(
        /create extension if not exists pg_net with schema extensions;/gi,
        "-- pg_net skipped in disposable PGlite database"
      );
    try {
      await db.exec(sql);
    } catch (error) {
      throw new Error(
        `Migration ${file} failed on disposable PostgreSQL: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  const server = new PGLiteSocketServer({
    db,
    port: 0,
    host: "127.0.0.1",
    maxConnections: 16,
  });
  await server.start();
  const address = server.getServerConn();
  const port = Number(address.slice(address.lastIndexOf(":") + 1));
  if (!Number.isInteger(port) || port <= 0) {
    await server.stop();
    await db.close();
    throw new Error(`Could not determine PGlite socket port from: ${address}`);
  }

  const pool = new pg.Pool({
    host: "127.0.0.1",
    port,
    user: "postgres",
    database: "postgres",
    max: 16,
  });
  const probe = await pool.connect();
  probe.release();

  return {
    db,
    pool,
    port,
    query<T extends pg.QueryResultRow = pg.QueryResultRow>(
      text: string,
      values?: unknown[]
    ) {
      return pool.query<T>(text, values);
    },
    async withAuth<T>(
      options: { role: TestAuthRole; userId?: string | null },
      fn: (client: pg.PoolClient) => Promise<T>
    ): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          "select set_config('request.jwt.claim.sub', $1, true)",
          [options.userId ?? ""]
        );
        await client.query(
          "select set_config('request.jwt.claim.role', $1, true)",
          [options.role]
        );
        await client.query(`set local role ${options.role}`);
        const result = await fn(client);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
      await server.stop();
      await db.close();
    },
  };
}
