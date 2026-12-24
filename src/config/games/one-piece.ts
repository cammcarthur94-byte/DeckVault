import type { GameConfig } from "./types";

export const ONE_PIECE_GAME_CONFIG: GameConfig = {
  id: "one-piece",
  slug: "one-piece",
  displayName: "One Piece",
  aliases: [
    "one-piece",
    "one piece",
    "onepiece",
    "one piece card game",
    "opcg",
  ],
  routerLabel: "One Piece",
  catalogProvider: "optcg",
  rois: [
    {
      name: "bottom_center_crop",
      label: "bottom_center_crop — bottom-center card name:",
      box: { left: 0.12, top: 0.68, width: 0.76, height: 0.22 },
      targetWidth: 1100,
    },
    {
      name: "bottom_right_crop",
      label:
        "bottom_right_crop — bottom-right card ID (OP01-001, ST01-001, EB01-001, PRB01-001, P-001), rarity box, and Parallel ★ star:",
      box: { left: 0.64, top: 0.78, width: 0.36, height: 0.22 },
      targetWidth: 900,
    },
  ],
  rarityEnum: [
    "Common",
    "Uncommon",
    "Rare",
    "Super Rare",
    "Secret Rare",
    "Leader",
    "Special",
    "Treasure Rare",
    "Promo",
  ],
  rarityAliases: {
    c: "Common",
    uc: "Uncommon",
    r: "Rare",
    sr: "Super Rare",
    "super rare": "Super Rare",
    sec: "Secret Rare",
    "secret rare": "Secret Rare",
    l: "Leader",
    leader: "Leader",
    sp: "Special",
    special: "Special",
    tr: "Treasure Rare",
    "treasure rare": "Treasure Rare",
    p: "Promo",
    promo: "Promo",
  },
  regexes: {
    setCode: /^(?:OP|ST|EB|PRB)\d{2}$|^P$/i,
    cardNumber: /^(?:(?:OP|ST|EB|PRB)\d{2}-\d{3}|P-\d{3})$/i,
  },
  extractionRules: [
    "One Piece Card Game ROI crops: bottom_center_crop (Card Name), bottom_right_crop (Card ID like OP01-001, ST01-001, EB01-001, PRB01-001, P-001 + rarity box + Parallel ★ star).",
    "Strict rarity enum: Common, Uncommon, Rare, Super Rare, Secret Rare, Leader, Special, Treasure Rare, Promo. Map rarity codes C/UC/R/SR/SEC/L/SP/TR/P into this enum.",
    "If a ★ star appears above the rarity box, put 'parallel' in variantHints and append 'Parallel / Alternate Art' to finish metadata.",
    "Read the exact printed card ID and keep it in cardNumber; put the prefix (OP01, ST01, EB01, PRB01, P) in setCode.",
  ].join("\n"),
};
