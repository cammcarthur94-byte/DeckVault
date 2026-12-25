import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSessionReadBlock } from "@/lib/scanning/session-policy";
import {
  buildSessionVariantKey,
  resolveEffectiveFinish,
} from "@/lib/scanning/finish";
import {
  compareMobileCursor,
  encodeMobileCursor,
  parseMobileCursor,
  type MobileSyncItem,
} from "@/lib/scanning/mobile-cursor";

export const maxDuration = 30;

const PAGE_SIZE = 50;

const SYNC_SELECT =
  "id, status, matched_catalog_id, finish_override, language_override, vision_raw, confidence_score, review_reason, created_at, updated_at, front_image_path, inventory_item_id, card_catalog:matched_catalog_id(id, card_name, set_name, card_number, rarity, finish, language)";

async function resolveMobileClient(token: string) {
  if (token.trim().length >= 32) {
    const admin = createSupabaseAdminClient();
    if (admin) {
      return { supabase: admin, user: null, viaQrToken: true as const };
    }
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { supabase: null, user: null, viaQrToken: false as const };
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user, viaQrToken: false as const };
}

type RawSyncRow = Record<string, unknown> & {
  id: string;
  status: string;
  matched_catalog_id?: string | null;
  finish_override?: string | null;
  language_override?: string | null;
  vision_raw?: unknown;
  confidence_score?: number | null;
  review_reason?: string | null;
  created_at?: string;
  updated_at?: string;
  front_image_path?: string | null;
  inventory_item_id?: string | null;
  card_catalog?: Record<string, unknown> | Record<string, unknown>[] | null;
  matched_card?: Record<string, unknown> | Record<string, unknown>[] | null;
};

function firstRelation(
  value: Record<string, unknown> | Record<string, unknown>[] | null | undefined
): Record<string, unknown> | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

function mapSyncRow(row: RawSyncRow): MobileSyncItem | null {
  if (typeof row.id !== "string") return null;
  const cat = firstRelation(row.card_catalog ?? row.matched_card);
  const catCard = cat
    ? {
        id: typeof cat.id === "string" ? cat.id : row.matched_catalog_id ?? null,
        finish: typeof cat.finish === "string" ? cat.finish : null,
        language: typeof cat.language === "string" ? cat.language : null,
      }
    : { id: row.matched_catalog_id ?? null, finish: null, language: null };
  const finish = resolveEffectiveFinish(row, catCard);
  const vision =
    row.vision_raw && typeof row.vision_raw === "object"
      ? (row.vision_raw as Record<string, unknown>)
      : null;
  const createdAt =
    typeof row.created_at === "string"
      ? row.created_at
      : typeof row.updated_at === "string"
        ? row.updated_at
        : new Date(0).toISOString();
  const updatedAt =
    typeof row.updated_at === "string" ? row.updated_at : createdAt;

  return {
    id: row.id,
    status: row.status,
    cardName:
      (typeof cat?.card_name === "string" ? cat.card_name : null) ??
      (typeof vision?.cardName === "string" ? vision.cardName : null),
    setName:
      (typeof cat?.set_name === "string" ? cat.set_name : null) ??
      (typeof vision?.setName === "string" ? vision.setName : null),
    cardNumber:
      (typeof cat?.card_number === "string" ? cat.card_number : null) ??
      (typeof vision?.cardNumber === "string" ? vision.cardNumber : null),
    rarity: typeof cat?.rarity === "string" ? cat.rarity : null,
    finish,
    confidenceScore:
      typeof row.confidence_score === "number" ? row.confidence_score : null,
    verificationTier:
      typeof vision?.verificationTier === "string"
        ? vision.verificationTier
        : null,
    reviewReason: typeof row.review_reason === "string" ? row.review_reason : null,
    createdAt,
    updatedAt,
    frontImageUrl: null,
    inventoryItemId:
      typeof row.inventory_item_id === "string" ? row.inventory_item_id : null,
    variantKey: buildSessionVariantKey(row, catCard, row.matched_catalog_id),
  };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const { supabase, user, viaQrToken } = await resolveMobileClient(token);
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!viaQrToken && !user) {
    return NextResponse.json(
      { error: "Sign in on your mobile device to pair with this scanning session." },
      { status: 401 }
    );
  }

  const url = new URL(request.url);
  const afterRaw = url.searchParams.get("after");
  const after = parseMobileCursor(afterRaw);
  if (afterRaw && afterRaw.trim().length > 0 && !after) {
    return NextResponse.json({ error: "Invalid sync cursor." }, { status: 400 });
  }

  const { data: session, error } = await supabase
    .from("scan_sessions")
    .select("id, business_id, status, created_at, updated_at")
    .eq("qr_token", token)
    .maybeSingle();

  if (error || !session) {
    return NextResponse.json(
      { error: "Scanning session not found or you do not have access." },
      { status: 404 }
    );
  }

  const readBlock = getSessionReadBlock(session);
  if (readBlock) {
    return NextResponse.json({ error: readBlock.message }, { status: readBlock.status });
  }

  const baseQuery = () =>
    supabase
      .from("scan_items")
      .select(SYNC_SELECT)
      .eq("session_id", session.id)
      .eq("business_id", session.business_id)
      .eq("status", "matched")
      .order("updated_at", { ascending: true })
      .order("id", { ascending: true });

  let rows: RawSyncRow[] = [];
  if (!after) {
    const first = await baseQuery().limit(PAGE_SIZE + 1);
    if (first.error) {
      return NextResponse.json({ error: first.error.message }, { status: 500 });
    }
    rows = (first.data ?? []) as unknown as RawSyncRow[];
  } else {
    // Keyset pagination over (updated_at, id) without relying on a combined
    // OR expression: strictly newer timestamps plus same-timestamp larger ids.
    const [newerResult, sameTimestampResult] = await Promise.all([
      baseQuery().gt("updated_at", after.updatedAt).limit(PAGE_SIZE + 1),
      baseQuery()
        .eq("updated_at", after.updatedAt)
        .gt("id", after.id)
        .limit(PAGE_SIZE + 1),
    ]);
    if (newerResult.error) {
      return NextResponse.json(
        { error: newerResult.error.message },
        { status: 500 }
      );
    }
    if (sameTimestampResult.error) {
      return NextResponse.json(
        { error: sameTimestampResult.error.message },
        { status: 500 }
      );
    }
    const combined = [
      ...((newerResult.data ?? []) as unknown as RawSyncRow[]),
      ...((sameTimestampResult.data ?? []) as unknown as RawSyncRow[]),
    ];
    // The database sorts within each branch. Merge by the composite key so
    // equal timestamps stay deterministic.
    combined.sort((a, b) =>
      compareMobileCursor(
        {
          updatedAt: String(a.updated_at ?? a.created_at ?? ""),
          id: String(a.id),
        },
        {
          updatedAt: String(b.updated_at ?? b.created_at ?? ""),
          id: String(b.id),
        }
      )
    );
    rows = combined;
  }

  const hasMore = rows.length > PAGE_SIZE;
  const pageRows = rows.slice(0, PAGE_SIZE);
  const items = pageRows
    .map(mapSyncRow)
    .filter((item): item is MobileSyncItem => item !== null);
  const last = pageRows[pageRows.length - 1];
  const nextCursor = last
    ? encodeMobileCursor({
        updatedAt:
          typeof last.updated_at === "string"
            ? last.updated_at
            : typeof last.created_at === "string"
              ? last.created_at
              : new Date(0).toISOString(),
        id: String(last.id),
      })
    : after
      ? encodeMobileCursor(after)
      : null;

  return NextResponse.json({ items, nextCursor, hasMore });
}
