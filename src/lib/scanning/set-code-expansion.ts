/**
 * Deterministic printed set-code expansion and card-number prefix inference.
 * These mappings only translate visibly printed codes into their official
 * set names; they never infer a set that is not printed on the card.
 */

const SET_NAMES_BY_GAME: Record<string, Record<string, string>> = {
  mtg: {
    SLD: "Secret Lair Drop",
    M10: "Magic 2010",
    FDN: "Foundations",
    NEO: "Kamigawa: Neon Dynasty",
    MH3: "Modern Horizons 3",
    MOM: "March of the Machine",
    ONE: "Phyrexia: All Will Be One",
    BRO: "The Brothers' War",
    DMU: "Dominaria United",
    SNC: "Streets of New Capenna",
    LTR: "The Lord of the Rings: Tales of Middle-earth",
    WOE: "Wilds of Eldraine",
    LCI: "The Lost Caverns of Ixalan",
    OTJ: "Outlaws of Thunder Junction",
    BLB: "Bloomburrow",
    DSK: "Duskmourn: House of Horror",
  },
  "one-piece": {
    P: "Promotion Cards",
    OP01: "Romance Dawn",
    OP02: "Paramount War",
    OP03: "Pillars of Strength",
    OP04: "Kingdoms of Intrigue",
    OP05: "Awakening of the New Era",
    OP06: "Wings of the Captain",
    OP07: "500 Years in the Future",
    OP08: "Two Legends",
    OP09: "Emperors in the New World",
    OP10: "Royal Blood",
    OP11: "A Fist of Divine Speed",
    OP12: "Legacy of the Master",
    OP13: "Carry On! His Will",
    ST01: "Straw Hat Crew",
    ST02: "Worst Generation",
    ST03: "The Seven Warlords of the Sea",
    ST04: "Animal Kingdom Pirates",
    ST05: "One Piece Film Red",
    ST06: "Absolute Justice",
    ST07: "Big Mom Pirates",
    EB01: "Extra Booster: Memorial Collection",
    EB02: "Anime 25th Collection",
    PRB01: "Premium Booster",
    PRB02: "Premium Booster Vol. 2",
  },
  riftbound: {
    OGN: "Origins",
    SFD: "Spiritforged",
    PRO: "Promo",
  },
  yugioh: {
    LOB: "Legend of Blue Eyes White Dragon",
    RA01: "25th Anniversary Rarity Collection",
    MP24: "2024 Mega-Tins",
  },
};

function normalizeCode(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

export function expandSetCodeToName(
  gameSlug: string | null | undefined,
  setCode: string | null | undefined
): string | null {
  const game = (gameSlug ?? "").trim().toLowerCase();
  if (!game || game === "pokemon" || game === "pokémon") return null;
  const code = normalizeCode(setCode);
  if (!code) return null;

  const direct = SET_NAMES_BY_GAME[game]?.[code];
  if (direct) return direct;

  if (game === "one-piece") {
    if (/^OP\d{2,}$/.test(code)) return `One Piece Set ${code}`;
    if (/^ST\d{2,}$/.test(code)) return `Starter Deck ${code}`;
    if (/^EB\d{2,}$/.test(code)) return `Extra Booster ${code}`;
    if (/^PRB\d{2,}$/.test(code)) return `Premium Booster ${code}`;
  }

  return null;
}

/** Reads the printed set prefix from a card number when Gemini left setCode empty. */
export function inferSetCodeFromCardNumber(
  gameSlug: string | null | undefined,
  cardNumber: string | null | undefined
): string | null {
  const game = (gameSlug ?? "").trim().toLowerCase();
  const raw = normalizeCode(cardNumber);
  if (!game || !raw) return null;

  if (game === "one-piece") {
    return raw.match(/^([A-Z]+\d*)-/)?.[1] ?? null;
  }
  if (game === "yugioh") {
    return (
      raw.match(
        /^([A-Z0-9]{2,6})-(?:EN|DE|FR|IT|SP|ES|PT|JP|KR|AE|TC|SC)\d{2,4}/
      )?.[1] ?? null
    );
  }
  if (game === "riftbound") {
    return raw.match(/^([A-Z]{2,4})[\s-]?\d{2,3}/)?.[1] ?? null;
  }
  return null;
}
