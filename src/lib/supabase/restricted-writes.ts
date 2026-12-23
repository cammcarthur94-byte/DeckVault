import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Tables whose direct client writes are blocked by migrations 0026-0028.
 * Server routes may still mutate them through explicit server operations,
 * which this wrapper routes to the service-role client after the route has
 * authenticated the tenant and checked the user's role.
 */
export const RESTRICTED_WRITE_TABLES = new Set([
  "orders",
  "order_items",
  "inventory_items",
  "inventory_movements",
  "inventory_locations",
  "inventory_item_locations",
  "pick_lists",
  "pick_list_items",
  "pick_batch_orders",
  "pick_batch_events",
  "marketplace_connections",
  "marketplace_credentials",
  "marketplace_listings",
  "marketplace_sync_jobs",
  "marketplace_sync_logs",
  "marketplace_publish_claims",
  "ebay_business_policies",
  "ebay_selling_profiles",
  "inventory_imports",
  "inventory_import_rows",
  "inventory_merges",
  "inventory_cost_lots",
  "repricing_rules",
  "repricing_logs",
  "repricing_settings",
  "background_jobs",
  "order_fulfillments",
]);

const WRITE_METHODS = new Set(["insert", "update", "upsert", "delete"]);

/**
 * Tables that contain encrypted server-side secrets. Browser roles have no
 * SELECT policy or table privilege, so reads in authenticated server routes
 * must use the service-role client after the route checks tenant access.
 */
export const SERVER_ONLY_READ_TABLES = new Set(["marketplace_credentials"]);

/**
 * Wraps a user-scoped Supabase server client so writes to restricted tables
 * use the admin client when it is available. If the admin client is blocked
 * or unavailable (for example in preview against production), the original
 * user client is used so RLS rejects the write.
 */
export function wrapClientForRestrictedWrites<T extends SupabaseClient>(
  userClient: T,
  getAdminClient: () => SupabaseClient | null
): T {
  let cachedAdmin: SupabaseClient | null | undefined;
  const resolveAdmin = () => {
    if (cachedAdmin === undefined) {
      cachedAdmin = getAdminClient();
    }
    return cachedAdmin;
  };

  return new Proxy(userClient, {
    get(target, property, receiver) {
      if (property === "from") {
        return (table: string) => {
          const userBuilder = target.from(table as never);
          if (!RESTRICTED_WRITE_TABLES.has(table)) return userBuilder;
          const routeReadsToAdmin = SERVER_ONLY_READ_TABLES.has(table);

          return new Proxy(userBuilder, {
            get(builderTarget, builderProp, builderReceiver) {
              if (
                typeof builderProp === "string" &&
                (WRITE_METHODS.has(builderProp) ||
                  (routeReadsToAdmin && builderProp === "select"))
              ) {
                return (...args: unknown[]) => {
                  const admin = resolveAdmin();
                  if (!admin) {
                    const original = Reflect.get(
                      builderTarget,
                      builderProp,
                      builderReceiver
                    ) as (...methodArgs: unknown[]) => unknown;
                    return original.apply(builderTarget, args);
                  }
                  const adminBuilder = admin.from(table as never) as unknown as Record<
                    string,
                    (...methodArgs: unknown[]) => unknown
                  >;
                  return adminBuilder[builderProp](...args);
                };
              }
              const value = Reflect.get(builderTarget, builderProp, builderReceiver);
              return typeof value === "function"
                ? value.bind(builderTarget)
                : value;
            },
          });
        };
      }

      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as T;
}

/**
 * Browser-side guard: when preview/development is pointed at production, block
 * direct table writes and RPC calls. Reads, auth, and realtime stay available.
 */
export function wrapBrowserClientReadOnly<T extends SupabaseClient>(
  client: T,
  reason: string
): T {
  const blocked = () => {
    throw new Error(reason);
  };
  return new Proxy(client, {
    get(target, property, receiver) {
      if (property === "from") {
        return (table: string) => {
          const builder = target.from(table as never);
          return new Proxy(builder, {
            get(builderTarget, builderProp, builderReceiver) {
              if (
                typeof builderProp === "string" &&
                WRITE_METHODS.has(builderProp)
              ) {
                return blocked;
              }
              const value = Reflect.get(builderTarget, builderProp, builderReceiver);
              return typeof value === "function"
                ? value.bind(builderTarget)
                : value;
            },
          });
        };
      }
      if (property === "rpc") {
        return blocked;
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as T;
}
