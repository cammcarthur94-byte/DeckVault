import type { SupabaseClient } from "@supabase/supabase-js";
import type { VisionExtractionResult } from "@/lib/scanning/types";

export interface KnownCardIdentity {
  gameSlug?: string | null;
  cardName?: string | null;
  cardNumber?: string | null;
}

export interface KnownCardInput extends KnownCardIdentity {
  setName?: string | null;
  rarity?: string | null;
}

export interface KnownCard {
  setName: string | null;
  rarity: string | null;
}

/** Case- and punctuation-tolerant key for a card name. */
export function normalizeKnownCardName(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+/g, " ")
    .trim();
}

/** Case-insensitive key for a collector number; drops leading zeros per part. */
export function normalizeKnownCardNumber(
  value: string | null | undefined
): string {
  const raw = (value ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!raw) return "";
  return raw
    .split("/")
    .map((part) => part.replace(/^0+(?=\d)/, ""))
    .join("/");
}

function normalizeGameSlug(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : null;
}

function toKeyFields(input: KnownCardIdentity) {
  return {
    gameSlug: normalizeGameSlug(input.gameSlug),
    cardNameKey: normalizeKnownCardName(input.cardName),
    cardNumberKey: normalizeKnownCardNumber(input.cardNumber),
  };
}

/** Finds a learned set/rarity for this exact game + name + number, if any. */
export async function lookupKnownCard(
  supabase: SupabaseClient | null | undefined,
  input: KnownCardIdentity
): Promise<KnownCard | null> {
  if (!supabase) return null;
  const { gameSlug, cardNameKey, cardNumberKey } = toKeyFields(input);
  if (!gameSlug || !cardNameKey || !cardNumberKey) return null;

  const { data, error } = await supabase
    .from("known_cards")
    .select("set_name, rarity")
    .eq("game_slug", gameSlug)
    .eq("card_name_key", cardNameKey)
    .eq("card_number_key", cardNumberKey)
    .maybeSingle();

  if (error || !data) return null;
  const row = data as { set_name?: string | null; rarity?: string | null };
  return {
    setName: cleanText(row.set_name),
    rarity: cleanText(row.rarity),
  };
}

/** Saves a user's manual fix so future scans can reuse it. Never throws. */
export async function rememberKnownCard(
  supabase: SupabaseClient | null | undefined,
  input: KnownCardInput
): Promise<void> {
  if (!supabase) return;
  const cardName = cleanText(input.cardName);
  const cardNumber = cleanText(input.cardNumber);
  const setName = cleanText(input.setName);
  const rarity = cleanText(input.rarity);
  const { gameSlug, cardNameKey, cardNumberKey } = toKeyFields(input);

  if (
    !gameSlug ||
    !cardName ||
    !cardNumber ||
    !cardNameKey ||
    !cardNumberKey ||
    (!setName && !rarity)
  ) {
    return;
  }

  const { error } = await supabase.from("known_cards").upsert(
    {
      game_slug: gameSlug,
      card_name: cardName,
      card_number: cardNumber,
      card_name_key: cardNameKey,
      card_number_key: cardNumberKey,
      set_name: setName,
      rarity,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "game_slug,card_name_key,card_number_key" }
  );

  if (error) {
    console.warn(
      JSON.stringify({
        event: "known_cards_write_failed",
        error: error.message.slice(0, 160),
      })
    );
  }
}

/**
 * Fills only the set/rarity fields that Vision left empty from a learned
 * correction. Existing Vision values are never overwritten.
 */
export async function fillKnownCardFields(
  supabase: SupabaseClient | null | undefined,
  extraction: VisionExtractionResult
): Promise<{ setFilled: boolean; rarityFilled: boolean }> {
  const result = { setFilled: false, rarityFilled: false };
  if (!supabase) return result;

  const needsSet = !cleanText(extraction.setName);
  const needsRarity = !cleanText(extraction.raritySymbol);
  if (!needsSet && !needsRarity) return result;

  const known = await lookupKnownCard(supabase, {
    gameSlug: extraction.gameSlug,
    cardName: extraction.cardName,
    cardNumber: extraction.cardNumber,
  });
  if (!known) return result;

  if (needsSet && known.setName) {
    extraction.setName = known.setName;
    result.setFilled = true;
  }
  if (needsRarity && known.rarity) {
    extraction.raritySymbol = known.rarity;
    result.rarityFilled = true;
  }

  if (result.setFilled || result.rarityFilled) {
    const filled = new Set<string>();
    if (result.setFilled) {
      filled.add("set");
      filled.add("setname");
    }
    if (result.rarityFilled) {
      filled.add("rarity");
      filled.add("raritysymbol");
    }
    const cleanUncertain = (fields?: string[]) =>
      fields?.filter(
        (field) =>
          !filled.has(field.toLowerCase().replace(/[\s_-]+/g, ""))
      );
    extraction.evidence = {
      visibleCardName:
        extraction.evidence?.visibleCardName ?? extraction.cardName ?? null,
      visibleCollectorNumber:
        extraction.evidence?.visibleCollectorNumber ??
        extraction.cardNumber ??
        null,
      visibleSetCode: extraction.evidence?.visibleSetCode ?? null,
      visibleSetSymbol: extraction.evidence?.visibleSetSymbol ?? null,
      visibleRaritySymbol: extraction.evidence?.visibleRaritySymbol ?? null,
      visibleCopyright: extraction.evidence?.visibleCopyright ?? null,
      uncertainFields: cleanUncertain(extraction.evidence?.uncertainFields) ?? [],
      modelUsed: extraction.evidence?.modelUsed ?? null,
      usedEnlargedCrops: extraction.evidence?.usedEnlargedCrops,
    };
  }

  return result;
}
