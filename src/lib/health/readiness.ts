import type { SupabaseClient } from "@supabase/supabase-js";

export const REQUIRED_TABLES = [
  "games",
  "businesses",
  "inventory_items",
  "scan_items",
  "marketplace_connections",
  "marketplace_publish_claims",
  "background_jobs",
  "business_entitlements",
  "scan_usage_events",
  "api_rate_limits",
  "application_error_events",
] as const;

export const REQUIRED_COLUMNS = [
  {
    table: "business_entitlements",
    column: "unlimited_scans",
    migration: "0016_critical_security_and_quota_fixes.sql",
  },
  {
    table: "scan_usage_events",
    column: "quota_period_start",
    migration: "0015_saas_production_infrastructure.sql",
  },
  {
    table: "marketplace_publish_claims",
    column: "idempotency_key",
    migration: "0014_marketplace_publishing_reliability.sql",
  },
  {
    table: "scan_items",
    column: "target_location_id",
    migration: "0013_inventory_accuracy_and_sync.sql",
  },
] as const;

export type ReadinessErrorKind =
  | "missing_table"
  | "missing_column"
  | "permission"
  | "invalid_credentials"
  | "unavailable"
  | "unknown";

export type SchemaCheckStatus = "ok" | "missing" | "restricted" | "error";

export interface DatabaseReadinessResult {
  databaseReachable: boolean;
  schemaReady: boolean;
  missingTables: string[];
  missingColumns: string[];
  missingMigrations: string[];
  tableChecks: Record<string, SchemaCheckStatus>;
  columnChecks: Record<string, SchemaCheckStatus>;
  diagnostic: string | null;
}

interface ErrorDetails {
  code: string;
  message: string;
  status: number;
}

function errorDetails(error: unknown): ErrorDetails {
  if (error instanceof Error) {
    return { code: "", message: error.message, status: 0 };
  }
  if (error && typeof error === "object") {
    const value = error as { code?: unknown; message?: unknown; status?: unknown };
    return {
      code: String(value.code ?? "").toUpperCase(),
      message: String(value.message ?? "").toLowerCase(),
      status: Number(value.status ?? 0),
    };
  }
  return { code: "", message: String(error ?? "").toLowerCase(), status: 0 };
}

export function classifyReadinessError(error: unknown): ReadinessErrorKind {
  const { code, message, status } = errorDetails(error);

  if (code === "42703" || code === "PGRST204") {
    return "missing_column";
  }
  if (code === "42P01" || code === "PGRST205") {
    return "missing_table";
  }
  if (
    message.includes("column") &&
    (message.includes("does not exist") || message.includes("could not find"))
  ) {
    return "missing_column";
  }
  if (
    message.includes("could not find the table") ||
    (message.includes("does not exist") &&
      (message.includes("relation") || message.includes("table")))
  ) {
    return "missing_table";
  }
  if (
    code === "42501" ||
    message.includes("permission denied") ||
    message.includes("row-level security") ||
    message.includes("row level security")
  ) {
    return "permission";
  }
  if (
    status === 401 ||
    status === 403 ||
    code === "401" ||
    code === "403" ||
    code === "PGRST301" ||
    code === "PGRST302" ||
    code === "PGRST303" ||
    message.includes("invalid api key") ||
    message.includes("invalid jwt") ||
    message.includes("jwt expired") ||
    message.includes("invalid token") ||
    message.includes("unauthorized") ||
    message.includes("forbidden")
  ) {
    return "invalid_credentials";
  }
  if (
    ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "EAI_AGAIN"].includes(
      code
    ) ||
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("timeout") ||
    message.includes("timed out") ||
    message.includes("econnrefused") ||
    message.includes("enotfound") ||
    message.includes("unavailable")
  ) {
    return "unavailable";
  }
  return "unknown";
}

interface SingleCheck {
  status: SchemaCheckStatus;
  kind?: ReadinessErrorKind;
}

async function runSchemaCheck(
  client: SupabaseClient,
  table: string,
  column: string
): Promise<SingleCheck> {
  try {
    const { error } = await client
      .from(table)
      .select(column, { head: true })
      .limit(1);
    if (!error) return { status: "ok" };

    const kind = classifyReadinessError(error);
    if (kind === "missing_table" || kind === "missing_column") {
      return { status: "missing", kind };
    }
    if (kind === "permission") {
      return { status: "restricted", kind };
    }
    return { status: "error", kind };
  } catch (error) {
    const kind = classifyReadinessError(error);
    if (kind === "permission") return { status: "restricted", kind };
    return { status: "error", kind: kind === "unknown" ? "unavailable" : kind };
  }
}

export async function checkDatabaseReadiness(
  client: SupabaseClient
): Promise<DatabaseReadinessResult> {
  const missingTables: string[] = [];
  const missingColumns: string[] = [];
  const missingMigrations = new Set<string>();
  const tableChecks: Record<string, SchemaCheckStatus> = {};
  const columnChecks: Record<string, SchemaCheckStatus> = {};

  let sawResponse = false;
  let unavailable = false;
  let invalidCredentials = false;
  let permissionDenied = false;
  let unknownError = false;

  await Promise.all(
    REQUIRED_TABLES.map(async (table) => {
      const result = await runSchemaCheck(client, table, "*");
      tableChecks[table] = result.status;
      if (result.kind === "unavailable") {
        unavailable = true;
        return;
      }
      if (result.kind === "invalid_credentials") {
        invalidCredentials = true;
        sawResponse = true;
        return;
      }
      if (result.kind === "permission") {
        permissionDenied = true;
        sawResponse = true;
        return;
      }
      if (result.kind === "unknown") {
        unknownError = true;
      }
      if (result.status === "missing") {
        missingTables.push(table);
      }
      sawResponse = true;
    })
  );

  await Promise.all(
    REQUIRED_COLUMNS.map(async (check) => {
      if (tableChecks[check.table] !== "ok") return;
      const key = `${check.table}.${check.column}`;
      const result = await runSchemaCheck(client, check.table, check.column);
      columnChecks[key] = result.status;
      if (result.kind === "unavailable") {
        unavailable = true;
        return;
      }
      if (result.kind === "invalid_credentials") {
        invalidCredentials = true;
        sawResponse = true;
        return;
      }
      if (result.kind === "permission") {
        permissionDenied = true;
        sawResponse = true;
        return;
      }
      if (result.kind === "unknown") {
        unknownError = true;
      }
      if (result.kind === "missing_table") {
        if (!missingTables.includes(check.table)) {
          missingTables.push(check.table);
        }
      } else if (result.status === "missing") {
        missingColumns.push(key);
        missingMigrations.add(check.migration);
      }
      sawResponse = true;
    })
  );

  missingTables.sort();
  missingColumns.sort();

  const allChecksOk =
    missingTables.length === 0 &&
    missingColumns.length === 0 &&
    Object.values(tableChecks).every((status) => status === "ok") &&
    Object.values(columnChecks).every((status) => status === "ok");

  let diagnostic: string | null = null;
  if (unavailable) {
    diagnostic = "Database service is unavailable.";
  } else if (invalidCredentials) {
    diagnostic = "Database credentials were rejected.";
  } else if (permissionDenied) {
    diagnostic = "Database authorization rejected a required schema check.";
  } else if (missingTables.length > 0) {
    diagnostic = `Missing required tables: ${missingTables.join(", ")}. Apply pending migrations.`;
  } else if (missingColumns.length > 0) {
    diagnostic = `Missing required schema: ${missingColumns.join(", ")}. Apply pending migrations.`;
  } else if (unknownError) {
    diagnostic = "Database schema check failed.";
  }

  return {
    databaseReachable: sawResponse,
    schemaReady: sawResponse && allChecksOk && !unavailable && !invalidCredentials && !permissionDenied && !unknownError,
    missingTables,
    missingColumns,
    missingMigrations: Array.from(missingMigrations).sort(),
    tableChecks,
    columnChecks,
    diagnostic,
  };
}
