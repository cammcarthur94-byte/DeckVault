import type { GameConfig } from "./types";

export const MTG_GAME_CONFIG: GameConfig = {
  id: "mtg",
  slug: "mtg",
  displayName: "Magic: The Gathering",
  aliases: [
    "mtg",
    "magic",
    "magic the gathering",
    "magic: the gathering",
    "magic-the-gathering",
  ],
  routerLabel: "Magic: The Gathering",
  catalogProvider: "scryfall",
  rois: [
    {
      name: "header_crop",
      label: "header_crop — top 12% of card (card name):",
      box: { left: 0, top: 0, width: 1, height: 0.12 },
      targetWidth: 1200,
    },
    {
      name: "mid_right_crop",
      label:
        "mid_right_crop — middle-right area of the card (set symbol and color indicator):",
      box: { left: 0.6, top: 0.42, width: 0.4, height: 0.28 },
      targetWidth: 760,
    },
    {
      name: "bottom_left_crop",
      label:
        "bottom_left_crop — bottom-left corner (3-letter set code, collector #, rarity letter C/U/R/M, foil star ★ vs non-foil dot •):",
      box: { left: 0, top: 0.86, width: 0.4, height: 0.14 },
      targetWidth: 1100,
    },
  ],
  rarityEnum: [
    "Common",
    "Uncommon",
    "Rare",
    "Mythic Rare",
    "Special",
    "Bonus",
    "Promo",
  ],
  rarityAliases: {
    c: "Common",
    "black symbol": "Common",
    u: "Uncommon",
    "silver symbol": "Uncommon",
    r: "Rare",
    "gold symbol": "Rare",
    m: "Mythic Rare",
    mythic: "Mythic Rare",
    "mythic rare": "Mythic Rare",
    "orange-red symbol": "Mythic Rare",
    s: "Special",
    "special": "Special",
    b: "Bonus",
    "bonus": "Bonus",
    p: "Promo",
    promo: "Promo",
  },
  regexes: {
    setCode: /\b[A-Z0-9]{3,4}\b/,
    cardNumber: /\b\d{3,4}[a-z★*]?\b/i,
    rarityCode: /\b([CURMSBP])\b/,
  },
  extractionRules: [
    "Magic: The Gathering ROI crops: header_crop (Name), mid_right_crop (set symbol + color), bottom_left_crop (3-letter set code, collector #, rarity letter, foil star ★ vs non-foil dot •).",
    "Inspect the bottom-left collector block for the 3-letter set code, the single-letter rarity (C = Common, U = Uncommon, R = Rare, M = Mythic Rare, S = Special, L = Land), and the collector number (e.g. 1932). Expand known set codes into full set names (e.g. SLD → Secret Lair Drop).",
    "For Universes Beyond / Secret Lair reskins, keep game as Magic: The Gathering, use the top flavor name as cardName, and pull Set and Rarity from the bottom-left footer.",
    "Strict rarity enum: Common, Uncommon, Rare, Mythic Rare, Special, Bonus, Promo (report Land for L). Map rarity letters C/U/R/M/S/B/P into this enum.",
    "Set code must match /\\b[A-Z0-9]{3,4}\\b/ and collector number is a 3-4 digit number (optional letter/star suffix). Treat a ★ next to the set code as foil and a • as non-foil. Keep frame treatments (borderless, showcase, extended art, retro) in variantHints, not rarity.",
  ].join("\n"),
};
