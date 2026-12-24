import type { GameConfig } from "./types";

export const LORCANA_GAME_CONFIG: GameConfig = {
  id: "lorcana",
  slug: "lorcana",
  displayName: "Disney Lorcana",
  aliases: ["lorcana", "disney lorcana", "disney-lorcana"],
  routerLabel: "Disney Lorcana",
  catalogProvider: "lorcast",
  rois: [
    {
      name: "mid_left_crop",
      label:
        "mid_left_crop — middle-left area (Character Name & Version subtitle):",
      box: { left: 0, top: 0.3, width: 0.58, height: 0.2 },
      targetWidth: 1100,
    },
    {
      name: "bottom_left_crop",
      label:
        "bottom_left_crop — bottom-left footer (###/204 · EN · Set#):",
      box: { left: 0, top: 0.83, width: 0.48, height: 0.17 },
      targetWidth: 1100,
    },
    {
      name: "bottom_center_crop",
      label:
        "bottom_center_crop — bottom-center rarity gem symbol:",
      box: { left: 0.32, top: 0.82, width: 0.36, height: 0.18 },
      targetWidth: 720,
    },
  ],
  rarityEnum: [
    "Common",
    "Uncommon",
    "Rare",
    "Super Rare",
    "Legendary",
    "Enchanted",
    "Promo",
  ],
  rarityAliases: {
    common: "Common",
    "grey circle": "Common",
    "gray circle": "Common",
    "grey circle gem": "Common",
    uncommon: "Uncommon",
    "white book": "Uncommon",
    "white book gem": "Uncommon",
    rare: "Rare",
    "bronze triangle": "Rare",
    "super rare": "Super Rare",
    "silver diamond": "Super Rare",
    legendary: "Legendary",
    "gold pentagon": "Legendary",
    enchanted: "Enchanted",
    "rainbow hexagon": "Enchanted",
    promo: "Promo",
  },
  regexes: {
    cardNumber: /\b\d{1,3}\/\d{2,3}\b/,
    setCode: /[·•|]\s*(\d{1,2})\b/,
  },
  extractionRules: [
    "Disney Lorcana ROI crops: mid_left_crop (Character Name & Version subtitle), bottom_left_crop (###/204 · EN · Set#), bottom_center_crop (rarity gem symbol).",
    "Read the full name as 'Character - Version' (for example 'Elsa - Spirit of Winter'). Preserve the collector fraction, language, and trailing set number.",
    "Map the bottom-center gem strictly: Grey circle=Common, White book=Uncommon, Bronze triangle=Rare, Silver diamond=Super Rare, Gold pentagon=Legendary, Rainbow hexagon=Enchanted, Promo marker=Promo.",
    "If the gem is hidden or unclear, return raritySymbol=null and add raritySymbol to uncertainFields.",
  ].join("\n"),
};
