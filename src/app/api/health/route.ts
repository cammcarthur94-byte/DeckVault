import { NextResponse } from "next/server";
import { getPublicEnv, isServiceRoleConfigured } from "@/lib/config/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { checkDatabaseReadiness, type DatabaseReadinessResult } from "@/lib/health/readiness";
import { resolveRequestId } from "@/lib/monitoring/request-id";

function emptyResult(): DatabaseReadinessResult {
  return {
    databaseReachable: false,
    schemaReady: false,
    missingTables: [],
    missingColumns: [],
    missingMigrations: [],
    tableChecks: {},
    columnChecks: {},
    diagnostic: null,
  };
}

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);
  const url = new URL(request.url);
  const mode = url.searchParams.get("mode");
  const env = getPublicEnv();

  // Liveness probe: the process is up and serving requests.
  if (mode === "live") {
    return NextResponse.json(
      { status: "ok", check: "liveness", timestamp: new Date().toISOString(), requestId },
      { headers: { "x-request-id": requestId, "cache-control": "no-store" } }
    );
  }

  const serviceRoleConfigured = isServiceRoleConfigured();
  let result = emptyResult();

  if (!env.isSupabaseConfigured) {
    result.diagnostic = "Supabase environment is not configured.";
  } else if (!serviceRoleConfigured) {
    result.diagnostic = "Server database credentials are not configured.";
  } else {
    try {
      // Readiness uses a trusted server-side client. It never depends on
      // anonymous table reads, so protected tables do not cause false failures.
      const supabase = createSupabaseAdminClient();
      if (!supabase) {
        result.diagnostic = "Server database client could not be created.";
      } else {
        result = await checkDatabaseReadiness(supabase);
      }
    } catch {
      result.diagnostic = "Database service is unavailable.";
    }
  }

  const ready =
    env.isSupabaseConfigured &&
    serviceRoleConfigured &&
    result.databaseReachable &&
    result.schemaReady;

  return NextResponse.json(
    {
      status: ready ? "ok" : "unavailable",
      check: "readiness",
      ready,
      phase: 4,
      timestamp: new Date().toISOString(),
      requestId,
      supabase: {
        configured: env.isSupabaseConfigured,
        serviceRoleConfigured,
        databaseReachable: result.databaseReachable,
        schemaReady: result.schemaReady,
        missingTables: result.missingTables,
        missingColumns: result.missingColumns,
        missingMigrations: result.missingMigrations,
        tableChecks: result.tableChecks,
        columnChecks: result.columnChecks,
        diagnostic: result.diagnostic,
      },
    },
    {
      status: ready ? 200 : 503,
      headers: { "x-request-id": requestId, "cache-control": "no-store" },
    }
  );
}
