export type GameConfigId =
  | "pokemon"
  | "mtg"
  | "yugioh"
  | "lorcana"
  | "riftbound"
  | "one-piece"
  | "dragon-ball-super"
  | "sports";

export type GameRoiSide = "front" | "back";

/** Normalized ROI coordinates (fractions of the full card image, 0..1). */
export interface GameRoiBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GameRoiSpec {
  name: string;
  /** Label sent to Vision with the crop so the model knows what to read. */
  label: string;
  box: GameRoiBox;
  targetWidth?: number;
  side?: GameRoiSide;
  optional?: boolean;
}

export interface GameRegexes {
  setCode?: RegExp;
  cardNumber?: RegExp;
  serialNumber?: RegExp;
  year?: RegExp;
  slabLabel?: RegExp;
  passcode?: RegExp;
  rarityCode?: RegExp;
}

export interface GameConfig {
  id: GameConfigId;
  slug: GameConfigId;
  displayName: string;
  /** Routed labels and user filter aliases for Step 0. */
  aliases: readonly string[];
  routerLabel: string;
  catalogProvider: string;
  rois: readonly GameRoiSpec[];
  /** Strict enum. Any rarity/display value must map into this list or null. */
  rarityEnum: readonly string[];
  /** Codes, gem descriptions, and common synonyms mapped into rarityEnum. */
  rarityAliases: Readonly<Record<string, string>>;
  regexes: GameRegexes;
  extractionRules: string;
}

export interface SportsMetadata {
  player_name: string | null;
  sport: string | null;
  team: string | null;
  brand: string | null;
  set_name: string | null;
  year: number | null;
  card_number: string | null;
  parallel_color: string | null;
  serial_number: string | null;
  is_rookie: boolean | null;
  is_autograph: boolean | null;
  is_graded: boolean | null;
  slab_company?: string | null;
  slab_grade?: string | null;
}

export interface CardIdentificationCandidate {
  game: string;
  name: string | null;
  card_number: string | null;
  set: string | null;
  set_code: string | null;
  rarity: string | null;
  year: number | null;
  finish: string | null;
  confidence_score: number | null;
  market_value?: number | null;
  currency?: string | null;
  price_source?: string | null;
  external_provider?: string | null;
  external_id?: string | null;
  image_url?: string | null;
}

/** Unified identification response shared by every supported game. */
export interface CardIdentification {
  game: string;
  name: string | null;
  card_number: string | null;
  set: string | null;
  set_code: string | null;
  rarity: string | null;
  year: number | null;
  finish: string | null;
  condition: string | null;
  confidence_score: number;
  needs_manual_review: boolean;
  review_reason: string | null;
  top_candidates: CardIdentificationCandidate[];
  sports_metadata?: SportsMetadata | null;
  /** Dragon Ball Super sub-game tag: Masters or Fusion World. */
  sub_game?: string | null;
}
