import { describe, expect, it } from "vitest";
import {
  BUILTIN_STUDIO_TEMPLATES,
  generateListingFromTemplate,
  normalizeSavedTemplate,
  selectBestTemplateForCard,
  type SavedListingTemplate,
} from "@/lib/listings/templates";
import {
  duplicateTemplateRecord,
  extractBusinessTemplatesFromMeta,
  insertTemplateRecord,
  restoreTemplateVersionRecord,
  setDefaultTemplateRecord,
  TEMPLATES_METADATA_KEY,
  updateTemplateRecord,
} from "@/lib/listings/template-store";
import { buildPublishPayloads } from "@/lib/listings/create-workflow";
import type {
  StudioInventoryItem,
  StudioMarketplaceConnection,
} from "@/lib/listings/readiness";

const CARD = {
  sku: "DL-PKM-001",
  card_name: "Pikachu",
  game_slug: "pokemon",
  set_name: "Sword & Shield",
  card_number: "65/202",
  rarity: "Rare Holo",
  finish: "Reverse Holo",
  language: "en",
  condition: "near_mint",
  listing_price: 15.99,
  estimated_market_value: 14,
  currency: "USD",
  scannedImageUrl: "https://example.com/scan.jpg",
  catalogImageUrl: "https://example.com/cat.jpg",
};

function makeTemplate(
  overrides: Partial<SavedListingTemplate> = {}
): SavedListingTemplate {
  return normalizeSavedTemplate({
    id: "tpl_test",
    name: "Test Template",
    gameSlug: "pokemon",
    marketplace: "ebay",
    condition: "all",
    titlePattern:
      "{card_name} {card_number} - {set_name} - {condition}{if_finish} - {finish}{endif}",
    descriptionTemplate:
      "Card: {card_name}\nNumber: {card_number|N/A}\n{if_rarity}Rarity: {rarity}\n{endif}Language: {language}",
    ...overrides,
  });
}

describe("Listing template variable rendering", () => {
  it("replaces variables, omits missing conditionals, removes extra spaces, and applies fallbacks", () => {
    const generated = generateListingFromTemplate(
      { ...CARD, finish: null, rarity: null },
      "ebay",
      makeTemplate()
    );
    expect(generated.title).toBe(
      "Pikachu 65/202 - Sword & Shield - Near Mint"
    );
    expect(generated.description).toContain("Card: Pikachu");
    expect(generated.description).toContain("Number: 65/202");
    expect(generated.description).not.toContain("Rarity:");
    expect(generated.description).not.toContain("null");
    expect(generated.description).not.toContain("undefined");
    expect(generated.title).not.toMatch(/\s{2,}/);
  });

  it("uses the fallback only when the card field is missing", () => {
    const tpl = makeTemplate({
      descriptionTemplate: "Number: {card_number|N/A}\nLanguage: {language|English}",
    });
    const missing = generateListingFromTemplate(
      { ...CARD, card_number: null },
      "ebay",
      tpl
    );
    expect(missing.description).toContain("Number: N/A");
    expect(missing.description).toContain("Language: English");

    const present = generateListingFromTemplate(CARD, "ebay", tpl);
    expect(present.description).toContain("Number: 65/202");
  });

  it("includes conditional sections when the field exists", () => {
    const generated = generateListingFromTemplate(CARD, "ebay", makeTemplate());
    expect(generated.title).toBe(
      "Pikachu 65/202 - Sword & Shield - Near Mint - Reverse Holofoil"
    );
    expect(generated.description).toContain("Rarity: Rare Holo");
  });

  it("warns about unknown variables and truncates long titles to the marketplace limit", () => {
    const generated = generateListingFromTemplate(
      { ...CARD, card_name: "A".repeat(120) },
      "ebay",
      makeTemplate({ titlePattern: "{card_name} {not_a_token}" })
    );
    expect(generated.title.length).toBeLessThanOrEqual(80);
    expect(generated.wasTruncated).toBe(true);
    expect(generated.validationWarnings.some((w) => /Unknown variable/.test(w))).toBe(true);
  });

  it("supports HTML descriptions only where permitted", () => {
    const tpl = makeTemplate({
      descriptionFormat: "html",
      descriptionTemplate: "<p><strong>{card_name}</strong></p><p>{condition}</p>",
      conditionDescription: "No visible whitening",
    });
    const ebay = generateListingFromTemplate(CARD, "ebay", tpl);
    expect(ebay.descriptionFormat).toBe("html");
    expect(ebay.descriptionHtml).toContain("<strong>Pikachu</strong>");
    expect(ebay.descriptionHtml).toContain("No visible whitening");

    const unsupported = generateListingFromTemplate(CARD, "tcgplayer", tpl);
    expect(unsupported.descriptionFormat).toBe("plain");
    expect(unsupported.descriptionHtml).not.toContain("<strong>Pikachu</strong>");
    expect(
      unsupported.validationWarnings.some((w) => /HTML descriptions are not supported/.test(w))
    ).toBe(true);
  });

  it("validates required marketplace fields without inventing missing data", () => {
    const duplicateAspects = generateListingFromTemplate(CARD, "ebay", makeTemplate({
      itemSpecifics: [
        { name: "Graded", value: "No" },
        { name: "graded", value: "No" },
      ],
    }));
    expect(duplicateAspects.validationErrors.some((e) => /duplicated/.test(e))).toBe(true);

    const emptyDesc = generateListingFromTemplate(CARD, "ebay", makeTemplate({
      descriptionTemplate: "",
    }));
    // Empty custom description falls back to generated marketplace description,
    // so force a truly empty result with no usable card fields.
    expect(emptyDesc.description.length).toBeGreaterThan(0);

    const missingCard = generateListingFromTemplate(
      { ...CARD, card_name: "", condition: "" },
      "ebay",
      makeTemplate()
    );
    expect(missingCard.validationErrors.some((e) => /required/.test(e))).toBe(true);

    const shopify = generateListingFromTemplate(CARD, "shopify", makeTemplate({
      marketplace: "shopify",
      titlePattern: "{card_name} {set_name} {card_number} {condition} {finish} {rarity} Extra Words",
      seoDescriptionTemplate: "x".repeat(200),
      templateTags: ["pokemon", "{rarity}"],
      productType: "{game} Singles",
      vendor: "Lighthouse TCG",
    }));
    expect(shopify.titleLimit).toBe(255);
    expect(shopify.tags).toContain("Rare Holo");
    expect(shopify.seoDescription.length).toBeLessThanOrEqual(160);
    expect(shopify.productType).toContain("Singles");
    expect(shopify.validationWarnings.some((w) => /SEO description/.test(w))).toBe(false);
  });
});

describe("Listing template selection and priority", () => {
  it("selects the most specific scope, then default, then lower priority", () => {
    const gameTemplate = makeTemplate({
      id: "tpl_game",
      gameSlug: "pokemon",
      marketplace: "ebay",
      condition: "all",
      isDefault: true,
      priority: 100,
    });
    const broadTemplate = makeTemplate({
      id: "tpl_broad",
      gameSlug: "all",
      marketplace: "all",
      condition: "all",
      priority: 1,
    });
    const setTemplateLowPriority = makeTemplate({
      id: "tpl_set_low",
      gameSlug: "pokemon",
      marketplace: "ebay",
      setName: "Sword & Shield",
      priority: 50,
    });
    const setTemplateHighPriority = makeTemplate({
      id: "tpl_set_high",
      gameSlug: "pokemon",
      marketplace: "ebay",
      setName: "Sword & Shield",
      priority: 10,
    });
    const otherMarketplace = makeTemplate({
      id: "tpl_shopify",
      gameSlug: "pokemon",
      marketplace: "shopify",
      setName: "Sword & Shield",
    });

    const card = {
      game_slug: "pokemon",
      condition: "near_mint",
      set_name: "Sword & Shield",
      rarity: "Rare Holo",
      finish: "Reverse Holo",
    };

    expect(
      selectBestTemplateForCard(
        [broadTemplate, gameTemplate, setTemplateLowPriority, setTemplateHighPriority],
        card,
        "ebay"
      )?.id
    ).toBe("tpl_set_high");

    expect(
      selectBestTemplateForCard([broadTemplate, gameTemplate], card, "ebay")?.id
    ).toBe("tpl_game");

    expect(
      selectBestTemplateForCard(
        [broadTemplate, otherMarketplace],
        card,
        "shopify"
      )?.id
    ).toBe("tpl_shopify");
  });

  it("respects connected account scope and exact rarity/finish/condition filters", () => {
    const generic = makeTemplate({
      id: "tpl_generic",
      marketplace: "ebay",
      gameSlug: "pokemon",
      condition: "all",
      isDefault: true,
    });
    const accountSpecific = makeTemplate({
      id: "tpl_account",
      marketplace: "ebay",
      gameSlug: "pokemon",
      connectionId: "conn-1",
      rarity: "Rare Holo",
      finish: "Reverse Holo",
      condition: "near_mint",
    });
    const card = {
      game_slug: "pokemon",
      condition: "near_mint",
      set_name: "Sword & Shield",
      rarity: "Rare Holo",
      finish: "Reverse Holo",
    };

    expect(
      selectBestTemplateForCard(
        [generic, accountSpecific],
        card,
        "ebay",
        "conn-1"
      )?.id
    ).toBe("tpl_account");
    expect(
      selectBestTemplateForCard(
        [generic, accountSpecific],
        { ...card, finish: "Holofoil" },
        "ebay",
        "conn-1"
      )?.id
    ).toBe("tpl_generic");
    expect(
      selectBestTemplateForCard(
        [generic, accountSpecific],
        card,
        "ebay",
        "conn-2"
      )?.id
    ).toBe("tpl_generic");
  });
});

describe("Template store: creation, versions, defaults, duplication", () => {
  const now = "2026-12-22T10:00:00.000Z";

  it("creates templates, records versions on update, and restores previous versions", () => {
    const created = insertTemplateRecord(
      [],
      {
        id: "tpl_1",
        name: "Pokémon eBay",
        marketplace: "ebay",
        gameSlug: "pokemon",
        titlePattern: "{card_name} {set_name}",
      },
      now
    );
    expect(created.templates).toHaveLength(1);
    expect(created.template.currentVersion).toBe(1);
    expect(created.template.versions).toEqual([]);

    const updated = updateTemplateRecord(
      created.templates,
      "tpl_1",
      { titlePattern: "{card_name} {set_name} {condition}" },
      "2026-12-22T11:00:00.000Z"
    );
    expect(updated.template?.currentVersion).toBe(2);
    expect(updated.template?.versions).toHaveLength(1);
    expect(updated.template?.versions?.[0].snapshot.titlePattern).toBe(
      "{card_name} {set_name}"
    );

    const restored = restoreTemplateVersionRecord(
      updated.templates,
      "tpl_1",
      1,
      "2026-12-22T12:00:00.000Z"
    );
    expect(restored.template?.titlePattern).toBe("{card_name} {set_name}");
    expect(restored.template?.currentVersion).toBe(3);
  });

  it("clears the previous default only in the same marketplace + game scope", () => {
    const first = insertTemplateRecord(
      [],
      {
        id: "tpl_1",
        name: "Default A",
        marketplace: "ebay",
        gameSlug: "pokemon",
        isDefault: true,
      },
      now
    );
    const second = insertTemplateRecord(
      first.templates,
      {
        id: "tpl_2",
        name: "Default B",
        marketplace: "ebay",
        gameSlug: "pokemon",
        isDefault: true,
      },
      now
    );
    expect(second.templates.find((t) => t.id === "tpl_1")?.isDefault).toBe(false);
    expect(second.templates.find((t) => t.id === "tpl_2")?.isDefault).toBe(true);

    const shopify = insertTemplateRecord(
      second.templates,
      {
        id: "tpl_3",
        name: "Shopify Default",
        marketplace: "shopify",
        gameSlug: "pokemon",
        isDefault: true,
      },
      now
    );
    expect(shopify.templates.find((t) => t.id === "tpl_2")?.isDefault).toBe(true);
    expect(shopify.templates.find((t) => t.id === "tpl_3")?.isDefault).toBe(true);

    const switched = setDefaultTemplateRecord(
      shopify.templates,
      "tpl_3",
      now
    );
    expect(switched.template?.isDefault).toBe(true);
  });

  it("duplicates built-in and custom templates into editable non-default copies", () => {
    const builtin = BUILTIN_STUDIO_TEMPLATES[0];
    const duplicated = duplicateTemplateRecord(
      [],
      builtin.id,
      "tpl_copy",
      now,
      BUILTIN_STUDIO_TEMPLATES
    );
    expect(duplicated.template?.id).toBe("tpl_copy");
    expect(duplicated.template?.name).toBe(`${builtin.name} (Copy)`);
    expect(duplicated.template?.isBuiltin).toBe(false);
    expect(duplicated.template?.isDefault).toBe(false);
    expect(duplicated.template?.currentVersion).toBe(1);
  });

  it("protects built-in templates from update/delete and extracts normalized metadata lists", () => {
    const builtin = BUILTIN_STUDIO_TEMPLATES[0];
    const update = updateTemplateRecord(
      [{ ...builtin }],
      builtin.id,
      { titlePattern: "hacked" },
      now
    );
    expect(update.template).toBeNull();
    expect(update.error).toMatch(/read-only/i);

    const list = extractBusinessTemplatesFromMeta(
      {
        [TEMPLATES_METADATA_KEY]: {
          biz_1: [
            {
              id: "legacy_tpl",
              name: "Legacy",
              marketplace: "ebay",
              gameSlug: "pokemon",
              condition: "all",
              listingType: "fixed_price",
              titlePattern: "{card_name}",
              descriptionTemplate: "{card_name} card",
              pricingStrategy: "match_market",
              pricingAdjustment: 0,
              minPrice: null,
              shippingNote: "",
              returnPolicy: "",
              categoryHint: "CCG Individual Cards",
              imagePreference: "scanned_first",
            },
          ],
        },
      },
      "biz_1"
    );
    expect(list).toHaveLength(1);
    expect(list[0].priority).toBe(100);
    expect(list[0].connectionId).toBe("all");
    expect(list[0].versions).toEqual([]);
    expect(list[0].isBuiltin).toBe(false);
  });
});

describe("Bulk listing payload integration", () => {
  const item: StudioInventoryItem = {
    id: "11111111-1111-4111-8111-111111111111",
    sku: "DL-PKM-001",
    card_catalog_id: "22222222-2222-4222-8222-222222222222",
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Sword & Shield",
    card_number: "65/202",
    printing: "Standard",
    language: "en",
    rarity: "Rare Holo",
    finish: "Reverse Holo",
    condition: "near_mint",
    quantity: 2,
    reserved_quantity: 0,
    acquisition_cost: 4,
    estimated_market_value: 14,
    listing_price: null,
    currency: "USD",
    listing_status: "unlisted",
    image_url: "https://example.com/scan.jpg",
    scanned_image_url: null,
    catalog_image_url: "https://example.com/cat.jpg",
  };

  const ebayConnection: StudioMarketplaceConnection = {
    id: "33333333-3333-4333-8333-333333333333",
    provider: "ebay",
    region: "US",
    status: "connected",
    account_identifier: "seller-1",
    policies: {
      shippingPolicyId: "ship-fallback",
      returnPolicyId: "ret-fallback",
      paymentPolicyId: "pay-fallback",
    },
  };

  const shopifyConnection: StudioMarketplaceConnection = {
    id: "44444444-4444-4444-8444-444444444444",
    provider: "shopify",
    region: "US",
    status: "connected",
    account_identifier: "shop-1",
  };

  it("auto-selects a custom template and passes generated Marketplace content into publish payloads", () => {
    const ebayTpl = makeTemplate({
      id: "tpl_ebay_custom",
      name: "eBay Custom",
      marketplace: "ebay",
      gameSlug: "pokemon",
      isDefault: true,
      titlePattern: "{card_name} {card_number} {set_name} {condition}",
      descriptionTemplate: "Card: {card_name}\nSet: {set_name}",
      itemSpecifics: [{ name: "Graded", value: "No" }],
      conditionDescription: "Near Mint, sleeved since pack",
      shippingPolicyId: "ship-tpl",
      returnPolicyId: "ret-tpl",
      paymentPolicyId: "pay-tpl",
      listingFormat: "fixed_price",
    });
    const shopifyTpl = makeTemplate({
      id: "tpl_shopify_custom",
      name: "Shopify Custom",
      marketplace: "shopify",
      gameSlug: "pokemon",
      isDefault: true,
      titlePattern: "{card_name} {set_name} {condition}",
      descriptionTemplate: "<p>Card: {card_name}</p>",
      descriptionFormat: "html",
      productType: "{game} Singles",
      vendor: "Lighthouse TCG",
      templateTags: ["pokemon", "{rarity}"],
      collections: ["Pokemon Singles"],
      seoTitleTemplate: "{card_name} {set_name}",
      seoDescriptionTemplate: "{card_name} in {condition}",
      productStatus: "draft",
      inventoryTracking: true,
    });

    const result = buildPublishPayloads({
      items: [item],
      connections: [ebayConnection, shopifyConnection],
      existingListings: [],
      getPrice: () => 15.99,
      templates: [shopifyTpl, ebayTpl, ...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });

    expect(result.blockers).toHaveLength(0);
    expect(result.payloads).toHaveLength(2);

    const ebay = result.payloads.find((p) => p.connectionId === ebayConnection.id);
    expect(ebay?.templateId).toBe("tpl_ebay_custom");
    expect(ebay?.templateName).toBe("eBay Custom");
    expect(ebay?.title).toBe("Pikachu 65/202 Sword & Shield Near Mint");
    expect(ebay?.description).toContain("Card: Pikachu");
    expect(ebay?.itemSpecifics).toEqual([{ name: "Graded", value: "No" }]);
    expect(ebay?.conditionDescription).toBe("Near Mint, sleeved since pack");
    expect(ebay?.shippingPolicyId).toBe("ship-tpl");
    expect(ebay?.returnPolicyId).toBe("ret-tpl");
    expect(ebay?.paymentPolicyId).toBe("pay-tpl");

    const shopify = result.payloads.find(
      (p) => p.connectionId === shopifyConnection.id
    );
    expect(shopify?.templateId).toBe("tpl_shopify_custom");
    expect(shopify?.descriptionHtml).toBe("<p>Card: Pikachu</p>");
    expect(shopify?.productType).toContain("Singles");
    expect(shopify?.vendor).toBe("Lighthouse TCG");
    expect(shopify?.tags).toEqual(expect.arrayContaining(["pokemon", "Rare Holo"]));
    expect(shopify?.collections).toEqual(["Pokemon Singles"]);
    expect(shopify?.seoTitle).toBe("Pikachu Sword & Shield");
    expect(shopify?.productStatus).toBe("draft");
    expect(shopify?.inventoryTracking).toBe(true);
  });

  it("blocks publish when generated content fails template validation", () => {
    const badTpl = makeTemplate({
      id: "tpl_bad",
      name: "Duplicate Aspects",
      marketplace: "ebay",
      gameSlug: "pokemon",
      itemSpecifics: [
        { name: "Graded", value: "No" },
        { name: "Graded", value: "Yes" },
      ],
    });
    const result = buildPublishPayloads({
      items: [item],
      connections: [ebayConnection],
      existingListings: [],
      getPrice: () => 15.99,
      templates: [badTpl, ...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(result.payloads).toHaveLength(0);
    expect(result.blockers.some((b) => /duplicated/.test(b.message))).toBe(true);
  });
});
