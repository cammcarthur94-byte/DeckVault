import type {
  FoilDetectionResult,
  VisionRegionalFoilCues,
} from "@/lib/scanning/foil-detection";
import type {
  CardIdentification,
  SportsMetadata,
} from "@/config/games/types";

export type {
  CardIdentification,
  CardIdentificationCandidate,
  SportsMetadata,
} from "@/config/games/types";

export type CardCondition =
  | "near_mint"
  | "lightly_played"
  | "moderately_played"
  | "heavily_played"
  | "damaged";

export type ConditionEstimate = CardCondition | "review_required";

export type PokemonFinish =
  | "Non-Holo"
  | "Reverse Holo"
  | "Holo"
  | "Full Art / Textured"
  | "Poké Ball / Master Ball Foil";

export type PokemonCondition = "NM" | "LP" | "MP" | "HP" | "DMG";

export interface PokemonRarityObservation {
  /** Which ROI was inspected: "bottom_left" | "bottom_right" | "other". */
  crop: string | null;
  /** Symbol shape: circle | diamond | star | four-pointed star. */
  shape: string | null;
  count: number | null;
  /** solid | hollow | mixed */
  fill: string | null;
  /** black | gold | silver | magenta | green | white | mixed */
  color: string | null;
  outline: string | null;
  mappedRarity: string | null;
}

export interface PokemonFinishObservation {
  artworkSheen: boolean | null;
  textBoxSheen: boolean | null;
  borderSheen: boolean | null;
  reverseHoloPattern: boolean | null;
  texturedLines: boolean | null;
  fullArt: boolean | null;
  specialPattern: string | null;
}

export interface PokemonConditionObservation {
  cornerWhitening: string | null;
  edgeWhitening: string | null;
  creases: boolean | null;
  scratches: boolean | null;
  heavyWear: boolean | null;
}

export interface PokemonObservations {
  setCodeBoxDetected: boolean | null;
  rarity: PokemonRarityObservation | null;
  finish: PokemonFinishObservation | null;
  condition: PokemonConditionObservation | null;
}

/** Strict Pokémon TCG (English) identification output contract. */
export interface PokemonIdentification {
  game: "Pokémon";
  name: string | null;
  card_number: string | null;
  set: string | null;
  set_code: string | null;
  rarity: string | null;
  year: number | null;
  finish: PokemonFinish;
  condition: PokemonCondition;
  confidence_score: number;
  needs_manual_review: boolean;
  review_reason: string | null;
}

export interface CatalogCardResult {
  gameSlug: string;
  externalProvider: string;
  externalId: string;
  cardName: string;
  setName: string;
  setCode: string | null;
  setSymbolUrl: string | null;
  cardNumber: string | null;
  rarity: string | null;
  raritySymbol: string | null;
  language: string;
  language_source?: "provider_verified" | "provider_default" | "unknown";
  printing: string | null;
  finish: string | null;
  edition: string | null;
  imageUrl: string | null;
  imageSignature?: string | null;
  releaseYear?: number | null;
  marketValue: number | null;
  currency: string | null;
  priceSource: string | null;
  priceRetrievedAt: string | null;
  metadata: Record<string, unknown>;
}

export interface CatalogSearchResponse {
  gameSlug: string;
  provider: string;
  providerStatus: "ok" | "not_connected" | "rate_limited" | "error";
  cards: CatalogCardResult[];
  totalCount?: number;
  page?: number;
  pageSize?: number;
  hasMore?: boolean;
  cached?: boolean;
  message?: string;
}

export type VerificationTier =
  | "verified_match"
  | "possible_match"
  | "unidentified";

export interface VisualComparisonBreakdown {
  overall: number;
  artwork: number;
  frame: number;
  setSymbol: number;
  collectorFooter: number;
  color: number;
}

export interface VisionEvidence {
  visibleCardName: string | null;
  visibleCollectorNumber: string | null;
  visibleSetCode: string | null;
  visibleSetSymbol: string | null;
  visibleRaritySymbol: string | null;
  visibleCopyright: string | null;
  uncertainFields: string[];
  modelUsed?: string | null;
  usedEnlargedCrops?: boolean;
}

export interface ImageQualityAssessment {
  isAdequateForCondition: boolean;
  hasBackImage: boolean;
  notes: string[];
  sharpnessScore?: number;
  glareRatio?: number;
  isBlurry?: boolean;
  isGlared?: boolean;
  wasTrimmed?: boolean;
}

export interface VisionExtractionResult {
  provider: "gemini" | "openai" | "import" | "none";
  gameSlug: string | null;
  cardName: string | null;
  cardNumber: string | null;
  hp?: string | null;
  setName: string | null;
  setCode: string | null;
  setSymbolDescription?: string | null;
  raritySymbol?: string | null;
  language: string | null;
  finishHint: string | null;
  editionHint: string | null;
  variantHints?: string[];
  copyrightYear?: number | null;
  imageSignature?: string | null;
  independentOcrLines?: string[];
  ocrConfidence?: number | null;
  ocrNameCandidate?: string | null;
  ocrCollectorNumbers?: string[];
  ocrSetCodes?: string[];
  ocrAvailable?: boolean;
  isGraded: boolean;
  ocrLines: string[];
  evidence?: VisionEvidence;
  pokemonObservations?: PokemonObservations | null;
  sportsMetadata?: SportsMetadata | null;
  foilCues?: VisionRegionalFoilCues | null;
  conditionEstimate: ConditionEstimate;
  imageQuality: ImageQualityAssessment;
  raw?: unknown;
  usage?: {
    inputTokens?: number | null;
    outputTokens?: number | null;
  } | null;
  apiCalls?: number;
  error?: string;
  diagnosticReason?: string;
  retryable?: boolean;
  rateLimitTelemetry?: {
    http429Count: number;
    retryCount: number;
    quotaExhausted: boolean;
    fallbackProvider: string | null;
  };
}

export interface ConfidenceBreakdown {
  cardIdentityConfidence: number | null;
  setConfidence: number | null;
  collectorNumberConfidence?: number | null;
  rarityConfidence?: number | null;
  exactVariantConfidence: number | null;
  finishConfidence: number | null;
  conditionConfidence: number | null;
}

export interface RankedCandidate {
  card: CatalogCardResult;
  confidenceScore: number;
  confidenceBreakdown?: ConfidenceBreakdown;
  visualBreakdown?: VisualComparisonBreakdown | null;
  matchedSignals: string[];
  conflicts: string[];
  uncertainties?: string[];
  distinguishingNotes: string;
}

export interface RecognitionDecision {
  status: "matched" | "needs_review" | "failed";
  retryable?: boolean;
  verificationTier?: VerificationTier;
  confidenceScore: number | null;
  confidenceBreakdown?: ConfidenceBreakdown;
  bestMatch: CatalogCardResult | null;
  candidates: RankedCandidate[];
  conditionEstimate: ConditionEstimate;
  imageQualityNotes: string;
  reviewReason: string | null;
  uncertainFields?: string[];
  foilDetection?: FoilDetectionResult | null;
  pokemonIdentification?: PokemonIdentification | null;
  cardIdentification?: CardIdentification | null;
  referencePriceRange?: {
    min: number;
    max: number;
    currency: string;
    source: string | null;
  } | null;
  extraction: VisionExtractionResult;
  catalogProvider: string;
  diagnosticReason?: string;
  processingTimeMs?: number;
}
