import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  admin: null as FakeSupabase | null,
  server: null as FakeSupabase | null,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "staff" as const,
    user: { id: "user-1" },
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => mocks.admin?.client ?? null),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => mocks.server?.client ?? null),
}));

vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));

vi.mock("@/lib/scanning/foil-detection", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanning/foil-detection")>();
  return {
    ...actual,
    analyzeMultiAngleFoilFrames: vi.fn(async () => null),
    classifyCardFinish: vi.fn(),
  };
});

import { POST } from "@/app/api/scanning/items/[itemId]/verify-finish/route";
import {
  classifyCardFinish,
  type FoilDetectionResult,
} from "@/lib/scanning/foil-detection";

const TOKEN = "q".repeat(48);
const ITEM_ID = "item-1";
const NOW = new Date().toISOString();

function makeItem(overrides: Record<string, unknown> = {}) {
  return {
    id: ITEM_ID,
    business_id: "biz-1",
    session_id: "sess-1",
    status: "needs_review",
    finish_override: null,
    market_price_snapshot: null,
    currency: null,
    price_source: null,
    price_retrieved_at: null,
    matched_catalog_id: null,
    vision_raw: {
      foilDetection: {
        available_finishes: ["normal", "holofoil"],
        requires_multi_angle_hint: true,
      },
    },
    ...overrides,
  };
}

function makeFake(options?: {
  session?: Record<string, unknown> | null;
  item?: Record<string, unknown> | null;
}): FakeSupabase {
  const session =
    options?.session === undefined
      ? {
          id: "sess-1",
          business_id: "biz-1",
          status: "active",
          qr_token: TOKEN,
          created_at: NOW,
          updated_at: NOW,
        }
      : options.session;
  const item = options?.item === undefined ? makeItem() : options.item;
  const fake = createFakeSupabase({
    tables: {
      scan_sessions: session ? [session] : [],
      scan_items: item ? [item] : [],
    },
  });
  mocks.admin = fake;
  mocks.server = fake;
  return fake;
}

function makeRequest(fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new Request(
    `http://localhost/api/scanning/items/${ITEM_ID}/verify-finish`,
    { method: "POST", body: form }
  );
}

beforeEach(() => {
  mocks.admin = null;
  mocks.server = null;
});

afterEach(() => {
  mocks.admin = null;
  mocks.server = null;
});

function makeFailingUpdateFake(): FakeSupabase {
  const fake = makeFake();
  const originalClient = fake.client;
  const failingClient = {
    ...originalClient,
    from(table: string) {
      const builder = originalClient.from(table);
      if (table !== "scan_items") return builder;
      return new Proxy(builder, {
        get(target, prop, receiver) {
          if (prop === "update") {
            return () => ({
              eq() {
                return {
                  eq: async () => ({ error: { message: "update failed" } }),
                };
              },
            });
          }
          return Reflect.get(target, prop, receiver);
        },
      });
    },
  };
  return { ...fake, client: failingClient as unknown as typeof fake.client };
}

describe("mobile finish verification authorization", () => {
  it("rejects a completed QR session before reading or updating items", async () => {
    const fake = makeFake({
      session: {
        id: "sess-1",
        business_id: "biz-1",
        status: "completed",
        qr_token: TOKEN,
        created_at: NOW,
        updated_at: NOW,
      },
    });

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(410);
    expect(fake.tables.scan_items[0].finish_override).toBeNull();
  });

  it("rejects an item that does not belong to the QR token session", async () => {
    const fake = makeFake({
      item: makeItem({ session_id: "sess-other" }),
    });

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(404);
    expect(fake.tables.scan_items[0].finish_override).toBeNull();
  });

  it("rejects a manual finish outside the item's available finishes", async () => {
    const fake = makeFake();

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "starlight rare" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(400);
    expect(fake.tables.scan_items[0].finish_override).toBeNull();
  });

  it("allows a valid manual finish for an item in the active QR session", async () => {
    const fake = makeFake();

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      verified: true,
      finish: "holofoil",
    });
    expect(fake.tables.scan_items[0].finish_override).toBe("holofoil");
  });

  it("returns 500 when the manual finish update fails", async () => {
    const failing = makeFailingUpdateFake();
    mocks.admin = failing;
    mocks.server = failing;

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: "update failed",
    });
  });
});

function makeFramesRequest(fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  for (let i = 0; i < 2; i += 1) {
    form.append(
      "frames",
      new File([new Uint8Array([1, 2, 3, i])], `frame-${i}.jpg`, {
        type: "image/jpeg",
      })
    );
  }
  return new Request(
    `http://localhost/api/scanning/items/${ITEM_ID}/verify-finish`,
    { method: "POST", body: form }
  );
}

function legacyResult(
  overrides: Partial<FoilDetectionResult> = {}
): FoilDetectionResult {
  return {
    finish_type: "holo",
    catalog_finish_label: "holofoil",
    finish_confidence: 0.95,
    finish_evidence: ["multi-angle match"],
    verification_status: "verified",
    status: "verified",
    available_finishes: ["normal", "holofoil"],
    catalog_coverage_complete: true,
    requires_multi_angle_hint: false,
    pattern_subtype: "holofoil",
    foil_location: "art_window",
    surface_type: "laminate_full",
    has_swirl: null,
    has_set_logo_stamp: null,
    has_inverted_set_box: null,
    has_raised_texture: null,
    has_shooting_star: null,
    has_overlay_symbol: null,
    has_dark_oil_sheen: null,
    is_serialized: null,
    is_retro_frame_no_art_foil: null,
    rarity_marker: null,
    flags: { has_swirl: null },
    has_artist_foil_signature: null,
    is_overnumbered: null,
    has_spot_uv_texture: null,
    is_borderless: null,
    has_3d_hot_stamp: null,
    rarity_symbol: null,
    has_alt_art_star: null,
    foil_chromaticity: null,
    parallel_color: null,
    has_serial_number: null,
    serial_number_text: null,
    has_autograph: null,
    has_relic_memorabilia: null,
    language: null,
    frame_treatment: null,
    warning_notes: [],
    review_reason: null,
    multi_angle_delta: null,
    ...overrides,
  };
}

describe("multi-angle finish verification persistence", () => {
  afterEach(() => {
    vi.mocked(classifyCardFinish).mockReset();
  });

  it("persists normalized foil detection alongside legacy fields", async () => {
    const fake = makeFake({
      item: makeItem({
        status: "processing",
        vision_raw: {
          gameSlug: "pokemon",
          existingMarker: true,
          foilDetection: { available_finishes: ["normal", "reverse_holofoil"] },
        },
      }),
    });
    vi.mocked(classifyCardFinish).mockReturnValue(
      legacyResult({
        finish_type: "reverse_holo",
        catalog_finish_label: "reverse_holofoil",
        pattern_subtype: "plain_reverse",
        has_inverted_set_box: true,
        flags: { has_inverted_set_box: true },
      })
    );

    const res = await POST(makeFramesRequest({ qrToken: TOKEN }), {
      params: Promise.resolve({ itemId: ITEM_ID }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ verified: true, finish: "reverse_holofoil" });

    const item = fake.tables.scan_items[0];
    const vision = item.vision_raw as Record<string, unknown>;
    const persisted = vision.foilDetection as Record<string, unknown>;
    expect(vision.existingMarker).toBe(true);
    expect(persisted.game).toBe("pokemon");
    expect(persisted.status).toBe("verified");
    expect(persisted.catalog_finish_label).toBe("reverse_holofoil");
    expect(persisted.pattern_subtype).toBe("reverse_holofoil");
    expect(persisted.flags).toMatchObject({ has_inverted_set_box: true });
    expect(persisted.review_reason).toBeNull();
    expect(persisted.finish_type).toBe("reverse_holo");
    expect(persisted.finish_confidence).toBe(0.95);
    expect(persisted.finish_evidence).toEqual(["multi-angle match"]);
    expect(persisted.verification_status).toBe("verified");
    expect(persisted.available_finishes).toEqual(["normal", "holofoil"]);
    expect(persisted.multi_angle_delta).toBeNull();
    expect(item.finish_override).toBe("reverse_holofoil");
  });

  it("persists an uncertain result with a null label and keeps the review reason", async () => {
    const fake = makeFake({
      item: makeItem({
        status: "processing",
        vision_raw: { gameSlug: "pokemon" },
      }),
    });
    vi.mocked(classifyCardFinish).mockReturnValue(
      legacyResult({
        finish_type: "unknown",
        catalog_finish_label: null,
        finish_confidence: 0.3,
        verification_status: "needs_review",
        status: "uncertain",
        pattern_subtype: "uncertain",
        foil_location: "uncertain",
        surface_type: "uncertain",
        review_reason: "Glare hides the foil pattern.",
      })
    );

    const res = await POST(makeFramesRequest({ qrToken: TOKEN }), {
      params: Promise.resolve({ itemId: ITEM_ID }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.verified).toBe(false);
    expect(body.finish).toBeNull();

    const item = fake.tables.scan_items[0];
    const persisted = (item.vision_raw as Record<string, unknown>)
      .foilDetection as Record<string, unknown>;
    expect(persisted.status).toBe("uncertain");
    expect(persisted.catalog_finish_label).toBeNull();
    expect(persisted.review_reason).toBe("Glare hides the foil pattern.");
    expect(persisted.verification_status).toBe("needs_review");
    expect(persisted.finish_type).toBe("unknown");
    expect(item.finish_override).toBeNull();
  });

  it("routes an unconfigured Naruto result to review while preserving metadata", async () => {
    const fake = makeFake({
      item: makeItem({
        status: "processing",
        vision_raw: { gameSlug: "naruto" },
      }),
    });
    vi.mocked(classifyCardFinish).mockReturnValue(
      legacyResult({
        finish_type: "textured_foil",
        catalog_finish_label: null,
        finish_confidence: 0.45,
        verification_status: "needs_review",
        status: "uncertain",
        pattern_subtype: "gold_foil_stamp",
        rarity_marker: "SSR",
        flags: { has_raised_texture: true },
        has_raised_texture: true,
        language: "ja",
        review_reason: "unconfigured_adapter",
      })
    );

    const res = await POST(makeFramesRequest({ qrToken: TOKEN }), {
      params: Promise.resolve({ itemId: ITEM_ID }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.verified).toBe(false);

    const item = fake.tables.scan_items[0];
    const persisted = (item.vision_raw as Record<string, unknown>)
      .foilDetection as Record<string, unknown>;
    expect(persisted.game).toBe("naruto");
    expect(persisted.status).toBe("needs_review");
    expect(persisted.review_reason).toBe("unconfigured_adapter");
    expect(persisted.pattern_subtype).toBe("gold_foil_stamp");
    expect(persisted.rarity_marker).toBe("SSR");
    expect(persisted.flags).toMatchObject({ has_raised_texture: true });
    expect(item.status).toBe("needs_review");
    expect(item.review_reason).toBe("unconfigured_adapter");
    expect(item.finish_override).toBeNull();
  });
});
