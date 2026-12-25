import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
type Filter = {
  column: string;
  op: "eq" | "neq" | "is" | "not" | "lt" | "lte" | "gt" | "gte" | "in";
  value: unknown;
};
type RpcHandler = (
  fn: string,
  args: Record<string, unknown>,
  tables: Record<string, Row[]>
) => { data: unknown; error: { message: string } | null } | Promise<{ data: unknown; error: { message: string } | null }>;
type Mode = "select" | "insert" | "update" | "upsert" | "delete";

interface StoredFile {
  bytes: Uint8Array;
  contentType: string;
}

export interface FakeSupabase {
  client: SupabaseClient;
  tables: Record<string, Row[]>;
  storage: Record<string, Record<string, StoredFile>>;
  uploads: Array<{ bucket: string; path: string; contentType: string }>;
  addStoredFile: (path: string, bytes: Uint8Array, contentType?: string) => void;
}

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every(({ column, op, value }) => {
    const actual = row[column];
    if (op === "eq") return actual === value;
    if (op === "neq") return actual !== value;
    if (op === "is") return value === null ? actual === null || actual === undefined : actual === value;
    if (op === "not") {
      return value === null
        ? actual !== null && actual !== undefined
        : actual !== value;
    }
    if (op === "in") return Array.isArray(value) && value.includes(actual);
    const left = typeof actual === "string" ? Date.parse(actual) : Number(actual);
    const right = typeof value === "string" ? Date.parse(value) : Number(value);
    if (op === "lt") return left < right;
    if (op === "lte") return left <= right;
    if (op === "gt") return left > right;
    return left >= right;
  });
}

function cloneRow(row: Row): Row {
  return { ...row, payload: row.payload ? { ...(row.payload as Row) } : row.payload };
}

export interface FakeUniqueConstraint {
  table: string;
  columns: string[];
  where?: (row: Row) => boolean;
  name?: string;
}

export function createFakeSupabase(options?: {
  tables?: Record<string, Row[]>;
  storedFiles?: Record<string, { bytes: Uint8Array; contentType?: string }>;
  rpc?: RpcHandler;
  uniqueConstraints?: FakeUniqueConstraint[];
}): FakeSupabase {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(options?.tables ?? {})) {
    tables[name] = rows.map(cloneRow);
  }
  const storage: Record<string, Record<string, StoredFile>> = { "card-scans": {} };
  const uploads: Array<{ bucket: string; path: string; contentType: string }> = [];
  let idCounter = 0;

  function addStoredFile(path: string, bytes: Uint8Array, contentType = "image/jpeg") {
    storage["card-scans"][path] = { bytes: new Uint8Array(bytes), contentType };
  }

  for (const [path, file] of Object.entries(options?.storedFiles ?? {})) {
    addStoredFile(path, file.bytes, file.contentType);
  }

  const client = {
    from(table: string) {
      const filters: Filter[] = [];
      let mode: Mode = "select";
      let payload: Row | Row[] | null = null;
      let upsertConflict = "";
      let selectRequested = false;
      let selectOptions: { count?: string; head?: boolean } | undefined;
      let singleMode: "single" | "maybeSingle" | null = null;
      let orderBy: Array<{ column: string; ascending: boolean }> = [];
      let maxRows: number | null = null;
      let rangeBounds: { from: number; to: number } | null = null;

      const builder = {
        select(_columns?: string, opts?: { count?: string; head?: boolean }) {
          selectRequested = true;
          selectOptions = opts;
          return builder;
        },
        insert(rows: Row | Row[]) {
          mode = "insert";
          payload = rows;
          return builder;
        },
        update(values: Row) {
          mode = "update";
          payload = values;
          return builder;
        },
        upsert(row: Row, opts?: { onConflict?: string }) {
          mode = "upsert";
          payload = row;
          upsertConflict = opts?.onConflict ?? "";
          return builder;
        },
        delete() {
          mode = "delete";
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push({ column, op: "eq", value });
          return builder;
        },
        neq(column: string, value: unknown) {
          filters.push({ column, op: "neq", value });
          return builder;
        },
        is(column: string, value: unknown) {
          filters.push({ column, op: "is", value });
          return builder;
        },
        not(column: string, operator: string, value: unknown) {
          // Supports the common `.not(column, "is", null)` pattern.
          filters.push({
            column,
            op: "not",
            value: operator === "is" ? value : `__unsupported__:${operator}`,
          });
          return builder;
        },
        lt(column: string, value: unknown) {
          filters.push({ column, op: "lt", value });
          return builder;
        },
        lte(column: string, value: unknown) {
          filters.push({ column, op: "lte", value });
          return builder;
        },
        gt(column: string, value: unknown) {
          filters.push({ column, op: "gt", value });
          return builder;
        },
        gte(column: string, value: unknown) {
          filters.push({ column, op: "gte", value });
          return builder;
        },
        in(column: string, values: unknown[]) {
          filters.push({ column, op: "in", value: values });
          return builder;
        },
        order(column: string, opts?: { ascending?: boolean }) {
          orderBy.push({ column, ascending: opts?.ascending !== false });
          return builder;
        },
        limit(count: number) {
          maxRows = count;
          return builder;
        },
        range(from: number, to: number) {
          rangeBounds = { from, to };
          return builder;
        },
        single() {
          singleMode = "single";
          return builder;
        },
        maybeSingle() {
          singleMode = "maybeSingle";
          return builder;
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
          return Promise.resolve()
            .then(() => execute())
            .then(onfulfilled, onrejected);
        },
      };

      function execute(): {
        data: unknown;
        error: { message: string } | null;
        count?: number | null;
      } {
        const tableRows = (tables[table] ??= []);
        const now = new Date().toISOString();

        if (mode === "select") {
          let rows = tableRows.filter((row) => matches(row, filters));
          if (orderBy.length > 0) {
            rows = [...rows].sort((a, b) => {
              for (const { column, ascending } of orderBy) {
                const cmp = String(a[column] ?? "").localeCompare(
                  String(b[column] ?? "")
                );
                if (cmp !== 0) return ascending ? cmp : -cmp;
              }
              return 0;
            });
          }
          const totalCount = rows.length;
          if (rangeBounds) {
            rows = rows.slice(rangeBounds.from, rangeBounds.to + 1);
          }
          if (maxRows !== null) rows = rows.slice(0, maxRows);
          const count = selectOptions?.count === "exact" ? totalCount : rows.length;
          if (selectOptions?.head) {
            return { data: null, error: null, count };
          }
          const data = rows.map(cloneRow);
          if (singleMode === "maybeSingle") {
            return { data: data[0] ?? null, error: null };
          }
          if (singleMode === "single") {
            if (data.length !== 1) {
              return { data: null, error: { message: "Expected a single row" } };
            }
            return { data: data[0], error: null };
          }
          return { data, error: null };
        }

        if (mode === "insert") {
          const incoming = Array.isArray(payload) ? payload : [payload as Row];
          const prepared: Row[] = incoming.map((row) => ({
            id: row.id ?? `${table}-${++idCounter}`,
            created_at: row.created_at ?? now,
            updated_at: row.updated_at ?? now,
            ...row,
          }));
          const constraints = (options?.uniqueConstraints ?? []).filter(
            (constraint) => constraint.table === table
          );
          for (const constraint of constraints) {
            const seen = new Set<string>();
            for (const row of tableRows) {
              if (constraint.where && !constraint.where(row)) continue;
              seen.add(
                constraint.columns.map((column) => String(row[column] ?? "")).join("|")
              );
            }
            for (const row of prepared) {
              if (constraint.where && !constraint.where(row)) continue;
              const key = constraint.columns
                .map((column) => String(row[column] ?? ""))
                .join("|");
              if (seen.has(key)) {
                return {
                  data: null,
                  error: {
                    message: `duplicate key value violates unique constraint "${constraint.name ?? `${table}_unique`}"`,
                  },
                };
              }
              seen.add(key);
            }
          }
          const inserted = prepared.map((next) => {
            tableRows.push(next);
            return cloneRow(next);
          });
          if (singleMode === "single") {
            return {
              data: inserted[0] ?? null,
              error: inserted.length === 1 ? null : { message: "Expected a single row" },
            };
          }
          return { data: selectRequested ? inserted : null, error: null };
        }

        if (mode === "update") {
          const values = payload as Row;
          const updated: Row[] = [];
          for (const row of tableRows) {
            if (!matches(row, filters)) continue;
            for (const [key, value] of Object.entries(values)) {
              if (value !== undefined) row[key] = value;
            }
            row.updated_at = values.updated_at ?? now;
            updated.push(cloneRow(row));
          }
          if (singleMode === "single") {
            return {
              data: updated[0] ?? null,
              error: updated.length === 1 ? null : { message: "Expected a single row" },
            };
          }
          return { data: selectRequested ? updated : null, error: null };
        }

        if (mode === "upsert") {
          const row = payload as Row;
          const conflictColumns = upsertConflict.split(",").map((c) => c.trim()).filter(Boolean);
          const existing = conflictColumns.length
            ? tableRows.find((candidate) =>
                conflictColumns.every((column) => candidate[column] === row[column])
              )
            : undefined;
          if (existing) {
            Object.assign(existing, row, { updated_at: now });
            return { data: selectRequested ? cloneRow(existing) : null, error: null };
          }
          const next: Row = {
            id: row.id ?? `${table}-${++idCounter}`,
            created_at: row.created_at ?? now,
            updated_at: row.updated_at ?? now,
            ...row,
          };
          tableRows.push(next);
          return { data: selectRequested ? cloneRow(next) : null, error: null };
        }

        const before = tableRows.length;
        tables[table] = tableRows.filter((row) => !matches(row, filters));
        return { data: null, error: null, count: before - tables[table].length };
      }

      return builder;
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      return Promise.resolve().then(() => {
        if (!options?.rpc) {
          return { data: null, error: { message: `RPC ${fn} is not stubbed` } };
        }
        return options.rpc(fn, args ?? {}, tables);
      });
    },
    storage: {
      from(bucket: string) {
        storage[bucket] ??= {};
        return {
          async upload(path: string, bytes: Uint8Array, opts?: { contentType?: string }) {
            const contentType = opts?.contentType ?? "application/octet-stream";
            storage[bucket][path] = { bytes: new Uint8Array(bytes), contentType };
            uploads.push({ bucket, path, contentType });
            return { data: { path }, error: null };
          },
          async download(path: string) {
            const file = storage[bucket][path];
            if (!file) {
              return { data: null, error: { message: `Object not found: ${path}` } };
            }
            return {
              data: new Blob([file.bytes as unknown as BlobPart], { type: file.contentType }),
              error: null,
            };
          },
        };
      },
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    tables,
    storage,
    uploads,
    addStoredFile,
  };
}
