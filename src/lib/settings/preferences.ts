import {
  SUPPORTED_GAMES,
  SUPPORTED_GAME_SLUGS,
  type SupportedGame,
} from "@/lib/config/games";

export const SETTINGS_METADATA_KEY = "deckledger_settings";

export const CARD_CONDITIONS = [
  "near_mint",
  "lightly_played",
  "moderately_played",
  "heavily_played",
  "damaged",
] as const;

export type CardCondition = (typeof CARD_CONDITIONS)[number];

export const CONDITION_LABELS: Record<CardCondition, string> = {
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
};

export const LANGUAGE_OPTIONS = [
  { value: "auto", label: "Auto Detect" },
  { value: "en", label: "English" },
  { value: "ja", label: "Japanese" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "es", label: "Spanish" },
  { value: "it", label: "Italian" },
  { value: "pt", label: "Portuguese" },
  { value: "ko", label: "Korean" },
  { value: "zh", label: "Chinese" },
] as const;

export const CURRENCY_OPTIONS = [
  { value: "USD", label: "USD — US Dollar" },
  { value: "EUR", label: "EUR — Euro" },
  { value: "GBP", label: "GBP — British Pound" },
  { value: "CAD", label: "CAD — Canadian Dollar" },
  { value: "AUD", label: "AUD — Australian Dollar" },
  { value: "JPY", label: "JPY — Japanese Yen" },
] as const;

export type ConditionMode = "manual_confirmation" | "ai_assisted";

export interface UserPreferences {
  defaultGame: string;
  defaultLanguage: string;
  continuousMobileScanning: boolean;
  showRecognitionSuggestions: boolean;
  showLatestRecognizedCard: boolean;
  conditionMode: ConditionMode;
  preferredGames: string[];
  defaultInventoryLocationId: string | null;
  defaultCondition: CardCondition;
  defaultCurrency: string | null;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultGame: "auto",
  defaultLanguage: "auto",
  continuousMobileScanning: false,
  showRecognitionSuggestions: true,
  showLatestRecognizedCard: true,
  conditionMode: "ai_assisted",
  preferredGames: [],
  defaultInventoryLocationId: null,
  defaultCondition: "near_mint",
  defaultCurrency: null,
};

const LANGUAGE_CODES = new Set<string>(
  LANGUAGE_OPTIONS.map((option) => option.value)
);
const CURRENCY_CODES = new Set<string>(
  CURRENCY_OPTIONS.map((option) => option.value)
);

export const DEFAULT_MARKETPLACE_REGIONS = [
  { value: "US", label: "United States" },
  { value: "CA", label: "Canada" },
  { value: "GB", label: "United Kingdom" },
  { value: "EU", label: "Europe" },
  { value: "AU", label: "Australia" },
  { value: "JP", label: "Japan" },
] as const;

export function normalizeUserPreferences(raw: unknown): UserPreferences {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  const defaultGame =
    typeof input.defaultGame === "string" &&
    (input.defaultGame === "auto" ||
      SUPPORTED_GAME_SLUGS.has(input.defaultGame))
      ? input.defaultGame
      : DEFAULT_USER_PREFERENCES.defaultGame;

  const defaultLanguage =
    typeof input.defaultLanguage === "string" &&
    LANGUAGE_CODES.has(input.defaultLanguage)
      ? input.defaultLanguage
      : DEFAULT_USER_PREFERENCES.defaultLanguage;

  const defaultCondition =
    typeof input.defaultCondition === "string" &&
    (CARD_CONDITIONS as readonly string[]).includes(input.defaultCondition)
      ? (input.defaultCondition as CardCondition)
      : DEFAULT_USER_PREFERENCES.defaultCondition;

  const preferredGames = Array.isArray(input.preferredGames)
    ? Array.from(
        new Set(
          input.preferredGames.filter(
            (slug): slug is string =>
              typeof slug === "string" && SUPPORTED_GAME_SLUGS.has(slug)
          )
        )
      )
    : DEFAULT_USER_PREFERENCES.preferredGames;

  const defaultInventoryLocationId =
    typeof input.defaultInventoryLocationId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      input.defaultInventoryLocationId
    )
      ? input.defaultInventoryLocationId
      : null;

  const defaultCurrency =
    typeof input.defaultCurrency === "string" &&
    CURRENCY_CODES.has(input.defaultCurrency.toUpperCase())
      ? input.defaultCurrency.toUpperCase()
      : null;

  return {
    defaultGame,
    defaultLanguage,
    continuousMobileScanning:
      typeof input.continuousMobileScanning === "boolean"
        ? input.continuousMobileScanning
        : DEFAULT_USER_PREFERENCES.continuousMobileScanning,
    showRecognitionSuggestions:
      typeof input.showRecognitionSuggestions === "boolean"
        ? input.showRecognitionSuggestions
        : DEFAULT_USER_PREFERENCES.showRecognitionSuggestions,
    showLatestRecognizedCard:
      typeof input.showLatestRecognizedCard === "boolean"
        ? input.showLatestRecognizedCard
        : DEFAULT_USER_PREFERENCES.showLatestRecognizedCard,
    conditionMode:
      input.conditionMode === "manual_confirmation" ||
      input.conditionMode === "ai_assisted"
        ? input.conditionMode
        : DEFAULT_USER_PREFERENCES.conditionMode,
    preferredGames,
    defaultInventoryLocationId,
    defaultCondition,
    defaultCurrency,
  };
}

interface SettingsMetadataShape {
  version?: number;
  businesses?: Record<string, unknown>;
}

export function getPreferencesForBusiness(
  metadata: unknown,
  businessId: string | null | undefined
): UserPreferences {
  if (!businessId) return DEFAULT_USER_PREFERENCES;
  const root =
    metadata && typeof metadata === "object"
      ? (metadata as Record<string, unknown>)
      : {};
  const settings = root[SETTINGS_METADATA_KEY];
  if (!settings || typeof settings !== "object") {
    return DEFAULT_USER_PREFERENCES;
  }
  const shape = settings as SettingsMetadataShape;
  return normalizeUserPreferences(shape.businesses?.[businessId]);
}

export function mergeSettingsMetadata(
  metadata: unknown,
  businessId: string,
  preferences: UserPreferences
): SettingsMetadataShape {
  const root =
    metadata && typeof metadata === "object"
      ? (metadata as Record<string, unknown>)
      : {};
  const existing = root[SETTINGS_METADATA_KEY];
  const shape: SettingsMetadataShape =
    existing && typeof existing === "object"
      ? (existing as SettingsMetadataShape)
      : {};
  return {
    version: 1,
    businesses: {
      ...(shape.businesses ?? {}),
      [businessId]: preferences,
    },
  };
}

export function orderGamesByPreference(
  preferredGames: string[]
): SupportedGame[] {
  if (!preferredGames.length) return [...SUPPORTED_GAMES];
  const preferred = new Set(preferredGames);
  return [...SUPPORTED_GAMES].sort((a, b) => {
    const aPreferred = preferred.has(a.slug) ? 0 : 1;
    const bPreferred = preferred.has(b.slug) ? 0 : 1;
    return aPreferred - bPreferred;
  });
}

export function getDefaultGamePreference(
  preferences: UserPreferences
): string {
  if (preferences.defaultGame !== "auto") return preferences.defaultGame;
  if (preferences.preferredGames.length > 0) {
    return preferences.preferredGames[0];
  }
  return "auto";
}
