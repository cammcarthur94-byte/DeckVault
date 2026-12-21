import { describe, expect, it } from "vitest";
import {
  DEFAULT_USER_PREFERENCES,
  getDefaultGamePreference,
  getPreferencesForBusiness,
  mergeSettingsMetadata,
  normalizeUserPreferences,
  orderGamesByPreference,
  SETTINGS_METADATA_KEY,
} from "@/lib/settings/preferences";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";

describe("settings preferences", () => {
  it("normalizes invalid values and keeps valid personal defaults", () => {
    const normalized = normalizeUserPreferences({
      defaultGame: "pokemon",
      defaultLanguage: "ja",
      continuousMobileScanning: true,
      showRecognitionSuggestions: false,
      showLatestRecognizedCard: false,
      conditionMode: "manual_confirmation",
      preferredGames: ["pokemon", "pokemon", "not-a-game", "mtg"],
      defaultInventoryLocationId: "not-a-uuid",
      defaultCondition: "lightly_played",
      defaultCurrency: "eur",
    });

    expect(normalized).toEqual({
      defaultGame: "pokemon",
      defaultLanguage: "ja",
      continuousMobileScanning: true,
      showRecognitionSuggestions: false,
      showLatestRecognizedCard: false,
      conditionMode: "manual_confirmation",
      preferredGames: ["pokemon", "mtg"],
      defaultInventoryLocationId: null,
      defaultCondition: "lightly_played",
      defaultCurrency: "EUR",
    });

    const invalid = normalizeUserPreferences({
      defaultGame: "unknown",
      defaultLanguage: "xx",
      conditionMode: "skip-review",
      preferredGames: "pokemon",
      defaultCurrency: "ZZZ",
    });
    expect(invalid).toEqual(DEFAULT_USER_PREFERENCES);
  });

  it("isolates personal preferences by business id in auth metadata", () => {
    const businessA = "11111111-1111-1111-1111-111111111111";
    const businessB = "22222222-2222-2222-2222-222222222222";
    const prefsA = normalizeUserPreferences({
      defaultGame: "one-piece",
      preferredGames: ["one-piece"],
    });
    const prefsB = normalizeUserPreferences({
      defaultGame: "mtg",
      preferredGames: ["mtg"],
    });

    const metadataA = mergeSettingsMetadata({}, businessA, prefsA);
    const metadataBoth = mergeSettingsMetadata(
      { [SETTINGS_METADATA_KEY]: metadataA },
      businessB,
      prefsB
    );

    const metadata = { [SETTINGS_METADATA_KEY]: metadataBoth };
    expect(getPreferencesForBusiness(metadata, businessA).defaultGame).toBe(
      "one-piece"
    );
    expect(getPreferencesForBusiness(metadata, businessB).defaultGame).toBe(
      "mtg"
    );
    expect(
      getPreferencesForBusiness(metadata, "33333333-3333-3333-3333-333333333333")
    ).toEqual(DEFAULT_USER_PREFERENCES);
  });

  it("orders preferred games first and derives the default game", () => {
    const ordered = orderGamesByPreference(["digimon", "one-piece"]);
    expect(ordered[0].slug).toBe("one-piece");
    expect(ordered[1].slug).toBe("digimon");
    expect(ordered[2].slug).toBe("pokemon");

    expect(
      getDefaultGamePreference(
        normalizeUserPreferences({ preferredGames: ["digimon"] })
      )
    ).toBe("digimon");
    expect(
      getDefaultGamePreference(normalizeUserPreferences({ defaultGame: "mtg" }))
    ).toBe("mtg");
  });

  it("restricts business-wide settings to owners and admins", () => {
    expect(canManageBusinessSettings("owner")).toBe(true);
    expect(canManageBusinessSettings("admin")).toBe(true);
    expect(canManageBusinessSettings("staff")).toBe(false);
    expect(canManageBusinessSettings("viewer")).toBe(false);
    expect(canManageBusinessSettings(null)).toBe(false);
  });
});
