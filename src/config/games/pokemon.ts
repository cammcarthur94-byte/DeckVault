import type { GameConfig } from "./types";

export const POKEMON_GAME_CONFIG: GameConfig = {
  id: "pokemon",
  slug: "pokemon",
  displayName: "Pokémon",
  aliases: ["pokemon", "pokémon", "pokemon tcg", "pokemontcg", "pkmn"],
  routerLabel: "Pokemon",
  catalogProvider: "tcgdex",
  rois: [
    {
      name: "header_crop",
      label: "header_crop — top 15% of card (card name, HP, stage):",
      box: { left: 0, top: 0, width: 1, height: 0.15 },
      targetWidth: 1200,
    },
    {
      name: "bottom_left_crop",
      label:
        "bottom_left_crop — bottom-left 25% width x 15% height (2023-2026 set code box, card number, rarity symbol):",
      box: { left: 0, top: 0.85, width: 0.25, height: 0.15 },
      targetWidth: 900,
    },
    {
      name: "bottom_right_crop",
      label:
        "bottom_right_crop — bottom-right 25% width x 15% height (legacy set symbol, card number, rarity symbol):",
      box: { left: 0.75, top: 0.85, width: 0.25, height: 0.15 },
      targetWidth: 900,
    },
    {
      name: "footer_crop",
      label: "footer_crop — bottom-center copyright strip (copyright year):",
      box: { left: 0.2, top: 0.92, width: 0.6, height: 0.08 },
      targetWidth: 1200,
    },
  ],
  rarityEnum: [
    "Common",
    "Uncommon",
    "Rare",
    "Double Rare",
    "ACE SPEC Rare",
    "Shiny Rare",
    "Shiny Ultra Rare",
    "Ultra Rare",
    "Mega Attack Rare",
    "Illustration Rare",
    "Special Illustration Rare",
    "Hyper Rare",
    "Black White Rare",
    "Mega Hyper Rare",
    "Promo",
  ],
  rarityAliases: {
    c: "Common",
    u: "Uncommon",
    r: "Rare",
    rr: "Double Rare",
    ace: "ACE SPEC Rare",
    ar: "Illustration Rare",
    sar: "Special Illustration Rare",
    sr: "Ultra Rare",
    ur: "Hyper Rare",
    promo: "Promo",
    "black star promo": "Promo",
    "secret rare": "Hyper Rare",
  },
  regexes: {
    setCode: /\b(?:[A-Z]{2,3}\d?|30C|[A-Z]{3})\b/,
    cardNumber: /\b(?:\d{1,3}\/\d{1,3}|[A-Z]{1,3}\d{2,3}\/[A-Z]{1,3}\d{2,3})\b/i,
  },
  extractionRules: [
    "Pokémon ROI crops: header_crop (name/HP/stage), bottom_left_crop (modern 3-letter set code box, number, rarity), bottom_right_crop (legacy set symbol, number, rarity), footer_crop (copyright year).",
    "Inspect the bottom-left footer (modern Scarlet & Violet / Sword & Shield) or bottom-right footer (older eras) for the 3-letter set code (e.g. SVI, PAL, OBF, MEW, PRE, SVP) or set symbol, plus the collector number (e.g. 123/198). Put the printed code in setCode and expand known set codes to full set names (e.g. SVP → Scarlet & Violet Black Star Promos).",
    "Read the rarity symbol beside the collector number: Circle = Common, Diamond = Uncommon, 1 Black Star = Rare, 2 Black Stars = Double Rare, 2 Silver/White Stars = Ultra Rare, 1 Gold Star = Illustration Rare, 2 Gold Stars = Special Illustration Rare, 3 Gold Stars = Hyper Rare, PROMO = Promo.",
    "Distinguish finish: Reverse Holo (foil on text/border, not art), Holo (foil on art), or Non-Holo. Record symbol shape, count, fill, color and outline before mapping rarity.",
  ].join("\n"),
};
