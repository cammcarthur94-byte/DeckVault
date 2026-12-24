/**
 * Deterministic TCG Set Symbol, Printed Set Code, and Rarity Symbol Resolver.
 *
 * Bridges visual card iconography (expansion icons, printed 3-letter set codes,
 * colored/multi-star rarity symbols, MTG symbol colors, Lorcana icons, and
 * edition/stamp cues) with official catalog API identifiers (Pokémon TCG API,
 * TCGdex, Scryfall, YGOPRODeck, Lorcast, SWU-DB).
 */

import { expandSetCodeToName } from "@/lib/scanning/set-code-expansion";

export interface SetSymbolEntry {
  apiCode: string; // e.g. "SV2", "EX2", "SWSH7"
  printedCodes: string[]; // e.g. ["PAL"], ["SSP"], ["EVS"]
  setName: string;
  aliases?: string[];
  symbolKeywords: string[]; // visual descriptions of the set icon
}

const POKEMON_SET_CATALOG: readonly SetSymbolEntry[] = [
  // WOTC / Classic Era
  {
    apiCode: "BASE1",
    printedCodes: ["BS"],
    setName: "Base Set",
    symbolKeywords: ["no set symbol", "blank set symbol", "base set"],
  },
  {
    apiCode: "BASE2",
    printedCodes: ["JU"],
    setName: "Jungle",
    symbolKeywords: ["vileplume", "flower", "jungle flower", "petals"],
  },
  {
    apiCode: "BASE3",
    printedCodes: ["FO"],
    setName: "Fossil",
    symbolKeywords: ["fossil", "aerodactyl", "dinosaur claw", "skeletal hand", "fossil hand"],
  },
  {
    apiCode: "BASE4",
    printedCodes: ["B2"],
    setName: "Base Set 2",
    symbolKeywords: ["pokeball with 2", "pokeball 2", "number 2", "base set 2"],
  },
  {
    apiCode: "BASE5",
    printedCodes: ["TR"],
    setName: "Team Rocket",
    symbolKeywords: ["bold r", "letter r", "rocket r", "team rocket"],
  },
  {
    apiCode: "GYM1",
    printedCodes: ["G1"],
    setName: "Gym Heroes",
    symbolKeywords: ["amphitheater", "stadium", "gym heroes"],
  },
  {
    apiCode: "GYM2",
    printedCodes: ["G2"],
    setName: "Gym Challenge",
    symbolKeywords: ["black amphitheater", "dark stadium", "gym challenge"],
  },
  {
    apiCode: "NEO1",
    printedCodes: ["N1"],
    setName: "Neo Genesis",
    symbolKeywords: ["two stars", "overlapping stars", "neo genesis"],
  },
  {
    apiCode: "NEO2",
    printedCodes: ["N2"],
    setName: "Neo Discovery",
    symbolKeywords: ["pyramid", "ruins", "temple", "neo discovery"],
  },
  {
    apiCode: "NEO3",
    printedCodes: ["N3"],
    setName: "Neo Revelation",
    symbolKeywords: ["rocket ship", "suicune", "entei", "raikou", "neo revelation"],
  },
  {
    apiCode: "NEO4",
    printedCodes: ["N4"],
    setName: "Neo Destiny",
    symbolKeywords: ["sparkle", "four-pointed star", "light and dark star", "neo destiny"],
  },
  {
    apiCode: "BASE6",
    printedCodes: ["LC"],
    setName: "Legendary Collection",
    symbolKeywords: ["medal", "ribbon", "trophy", "legendary collection"],
  },
  {
    apiCode: "ECARD1",
    printedCodes: ["EX", "EXP"],
    setName: "Expedition Base Set",
    symbolKeywords: ["pokeball e", "expedition", "e-reader pokeball"],
  },
  {
    apiCode: "ECARD2",
    printedCodes: ["AQ"],
    setName: "Aquapolis",
    symbolKeywords: ["towers", "city skyline", "aquapolis", "castle"],
  },
  {
    apiCode: "ECARD3",
    printedCodes: ["SK"],
    setName: "Skyridge",
    symbolKeywords: ["mountain", "mountain peaks", "skyridge"],
  },

  // EX Era
  {
    apiCode: "EX1",
    printedCodes: ["RS"],
    setName: "Ruby & Sapphire",
    aliases: ["EX Ruby & Sapphire"],
    symbolKeywords: ["gem", "ruby", "jewel", "octagon gem"],
  },
  {
    apiCode: "EX2",
    printedCodes: ["SS"],
    setName: "Sandstorm",
    aliases: ["EX Sandstorm"],
    symbolKeywords: [
      "claw marks",
      "two claw",
      "three claw",
      "desert claw",
      "fossil claw",
      "curved claws",
      "sandstorm",
      "fossilized claw",
    ],
  },
  {
    apiCode: "EX3",
    printedCodes: ["DR"],
    setName: "Dragon",
    aliases: ["EX Dragon"],
    symbolKeywords: ["crosshair", "dragon reticle", "target", "four arrows"],
  },
  {
    apiCode: "EX4",
    printedCodes: ["MA"],
    setName: "Team Magma vs Team Aqua",
    aliases: ["EX Team Magma vs Team Aqua"],
    symbolKeywords: ["magma", "aqua", "m and a", "crossed m a", "magma aqua"],
  },
  {
    apiCode: "EX5",
    printedCodes: ["HL"],
    setName: "Hidden Legends",
    aliases: ["EX Hidden Legends"],
    symbolKeywords: ["six dots", "braille", "regi", "hidden legends"],
  },
  {
    apiCode: "EX6",
    printedCodes: ["RG", "FRLG"],
    setName: "FireRed & LeafGreen",
    aliases: ["EX FireRed & LeafGreen"],
    symbolKeywords: ["pokeball leaf", "pokeball flame", "firered", "leafgreen"],
  },
  {
    apiCode: "EX7",
    printedCodes: ["TRR"],
    setName: "Team Rocket Returns",
    aliases: ["EX Team Rocket Returns"],
    symbolKeywords: ["shield r", "r in shield", "team rocket returns"],
  },
  {
    apiCode: "EX8",
    printedCodes: ["DX"],
    setName: "Deoxys",
    aliases: ["EX Deoxys"],
    symbolKeywords: ["meteor", "comet", "shooting star", "deoxys"],
  },
  {
    apiCode: "EX9",
    printedCodes: ["EM"],
    setName: "Emerald",
    aliases: ["EX Emerald"],
    symbolKeywords: ["emerald gem", "diamond gem", "faceted gem", "emerald"],
  },
  {
    apiCode: "EX10",
    printedCodes: ["UF"],
    setName: "Unseen Forces",
    aliases: ["EX Unseen Forces"],
    symbolKeywords: ["unown", "silhouetted wings", "unseen forces"],
  },
  {
    apiCode: "EX11",
    printedCodes: ["DS"],
    setName: "Delta Species",
    aliases: ["EX Delta Species"],
    symbolKeywords: ["tower", "holon tower", "delta", "delta species"],
  },
  {
    apiCode: "EX12",
    printedCodes: ["LM"],
    setName: "Legend Maker",
    aliases: ["EX Legend Maker"],
    symbolKeywords: ["egg", "mew egg", "ancient tablet", "legend maker"],
  },
  {
    apiCode: "EX13",
    printedCodes: ["HP"],
    setName: "Holon Phantoms",
    aliases: ["EX Holon Phantoms"],
    symbolKeywords: ["trident", "holon symbol", "holon phantoms"],
  },
  {
    apiCode: "EX14",
    printedCodes: ["CG"],
    setName: "Crystal Guardians",
    aliases: ["EX Crystal Guardians"],
    symbolKeywords: ["crystal", "shards", "crystal guardians"],
  },
  {
    apiCode: "EX15",
    printedCodes: ["DF"],
    setName: "Dragon Frontiers",
    aliases: ["EX Dragon Frontiers"],
    symbolKeywords: ["two mountains", "island", "dragon frontiers"],
  },
  {
    apiCode: "EX16",
    printedCodes: ["PK"],
    setName: "Power Keepers",
    aliases: ["EX Power Keepers"],
    symbolKeywords: ["stadium", "pokeball dome", "power keepers"],
  },

  // Notable XY / Sun & Moon / Special Sets
  {
    apiCode: "XY1",
    printedCodes: ["XY", "XY1"],
    setName: "XY",
    aliases: ["XY Base Set"],
    symbolKeywords: ["xy", "xy base"],
  },
  {
    apiCode: "G1",
    printedCodes: ["GEN", "G1"],
    setName: "Generations",
    symbolKeywords: ["generations", "20th anniversary"],
  },
  {
    apiCode: "XY12",
    printedCodes: ["EVO"],
    setName: "Evolutions",
    symbolKeywords: ["evolutions", "xy evolutions", "stylized x"],
  },
  {
    apiCode: "SM115",
    printedCodes: ["HIF"],
    setName: "Hidden Fates",
    symbolKeywords: ["hidden fates", "three triangles", "bird trio"],
  },
  {
    apiCode: "SM12",
    printedCodes: ["CEC"],
    setName: "Cosmic Eclipse",
    symbolKeywords: ["eclipse", "sun and moon", "cosmic eclipse"],
  },
  {
    apiCode: "CEL25",
    printedCodes: ["CEL"],
    setName: "Celebrations",
    symbolKeywords: ["pikachu 25", "25th anniversary", "pikachu head 25", "celebrations"],
  },
  {
    apiCode: "CEL25C",
    printedCodes: ["CEL"],
    setName: "Celebrations: Classic Collection",
    symbolKeywords: ["pikachu 25", "25th anniversary", "celebrations classic"],
  },

  // Sword & Shield Era (printed 3-letter codes -> API swsh* codes)
  { apiCode: "SWSH1", printedCodes: ["SSH", "SWSH", "SWSH1"], setName: "Sword & Shield", symbolKeywords: ["shield", "sword and shield"] },
  { apiCode: "SWSH2", printedCodes: ["RCL"], setName: "Rebel Clash", symbolKeywords: ["rebel clash", "spiky"] },
  { apiCode: "SWSH3", printedCodes: ["DAA"], setName: "Darkness Ablaze", symbolKeywords: ["darkness ablaze", "eternatus"] },
  { apiCode: "SWSH35", printedCodes: ["CPA"], setName: "Champion's Path", symbolKeywords: ["champions path"] },
  { apiCode: "SWSH4", printedCodes: ["VIV"], setName: "Vivid Voltage", symbolKeywords: ["vivid voltage", "pikachu lightning"] },
  { apiCode: "SWSH45", printedCodes: ["SHF"], setName: "Shining Fates", symbolKeywords: ["shining fates"] },
  { apiCode: "SWSH5", printedCodes: ["BST"], setName: "Battle Styles", symbolKeywords: ["battle styles", "urshifu"] },
  { apiCode: "SWSH6", printedCodes: ["CRE"], setName: "Chilling Reign", symbolKeywords: ["chilling reign", "calyrex crown"] },
  { apiCode: "SWSH7", printedCodes: ["EVS"], setName: "Evolving Skies", symbolKeywords: ["evolving skies", "dragon wings"] },
  { apiCode: "SWSH8", printedCodes: ["FST"], setName: "Fusion Strike", symbolKeywords: ["fusion strike"] },
  { apiCode: "SWSH9", printedCodes: ["BRS"], setName: "Brilliant Stars", symbolKeywords: ["brilliant stars", "arceus star"] },
  { apiCode: "SWSH10", printedCodes: ["ASR"], setName: "Astral Radiance", symbolKeywords: ["astral radiance"] },
  { apiCode: "PGO", printedCodes: ["PGO"], setName: "Pokémon GO", symbolKeywords: ["pokemon go", "pokestop"] },
  { apiCode: "SWSH11", printedCodes: ["LOR"], setName: "Lost Origin", symbolKeywords: ["lost origin", "giratina"] },
  { apiCode: "SWSH12", printedCodes: ["SIT"], setName: "Silver Tempest", symbolKeywords: ["silver tempest", "lugia"] },
  { apiCode: "SWSH12PT5", printedCodes: ["CRZ", "SWSH125", "SWSH12.5"], setName: "Crown Zenith", symbolKeywords: ["crown zenith", "crown"] },
  { apiCode: "SWSHP", printedCodes: ["SWSHP", "PR-SW"], setName: "SWSH Black Star Promos", symbolKeywords: ["black star promo", "swsh promo"] },

  // Scarlet & Violet Era (printed 3-letter codes -> API sv* codes)
  { apiCode: "SV1", printedCodes: ["SVI", "SV1"], setName: "Scarlet & Violet", symbolKeywords: ["svi", "scarlet violet"] },
  { apiCode: "SV2", printedCodes: ["PAL", "SV2"], setName: "Paldea Evolved", symbolKeywords: ["pal", "paldea evolved"] },
  { apiCode: "SV3", printedCodes: ["OBF", "SV3"], setName: "Obsidian Flames", symbolKeywords: ["obf", "obsidian flames"] },
  { apiCode: "SV3PT5", printedCodes: ["MEW", "SV3.5"], setName: "151", aliases: ["Scarlet & Violet—151", "Pokémon 151"], symbolKeywords: ["mew", "151"] },
  { apiCode: "SV4", printedCodes: ["PAR", "SV4"], setName: "Paradox Rift", symbolKeywords: ["par", "paradox rift"] },
  { apiCode: "SV4PT5", printedCodes: ["PAF", "SV4.5"], setName: "Paldean Fates", symbolKeywords: ["paf", "paldean fates"] },
  { apiCode: "SV5", printedCodes: ["TEF", "SV5"], setName: "Temporal Forces", symbolKeywords: ["tef", "temporal forces"] },
  { apiCode: "SV6", printedCodes: ["TWM", "SV6"], setName: "Twilight Masquerade", symbolKeywords: ["twm", "twilight masquerade"] },
  { apiCode: "SV6PT5", printedCodes: ["SFA", "SV6.5"], setName: "Shrouded Fable", symbolKeywords: ["sfa", "shrouded fable"] },
  { apiCode: "SV7", printedCodes: ["SCR", "SV7"], setName: "Stellar Crown", symbolKeywords: ["scr", "stellar crown"] },
  { apiCode: "SV8", printedCodes: ["SSP", "SV8"], setName: "Surging Sparks", symbolKeywords: ["ssp", "surging sparks"] },
  { apiCode: "SV8PT5", printedCodes: ["PRE", "SV8.5"], setName: "Prismatic Evolutions", symbolKeywords: ["pre", "prismatic evolutions"] },
  { apiCode: "SV9", printedCodes: ["JTG", "SV9"], setName: "Journey Together", symbolKeywords: ["jtg", "journey together"] },
  { apiCode: "SV10", printedCodes: ["DRI", "SV10"], setName: "Destined Rivals", symbolKeywords: ["dri", "destined rivals"] },
  { apiCode: "SV10PT5B", printedCodes: ["BLK", "SV10.5B", "SV105B"], setName: "Black Bolt", symbolKeywords: ["blk", "black bolt"] },
  { apiCode: "SV10PT5W", printedCodes: ["WHT", "SV10.5W", "SV105W"], setName: "White Flare", symbolKeywords: ["wht", "white flare"] },
  { apiCode: "SVP", printedCodes: ["SVP", "PR-SV"], setName: "Scarlet & Violet Black Star Promos", symbolKeywords: ["svp", "black star promo"] },

  // Mega Evolution Era (2025-2026)
  { apiCode: "ME01", printedCodes: ["MEG", "ME01", "ME1"], setName: "Mega Evolution", symbolKeywords: ["meg", "mega evolution"] },
  { apiCode: "ME02", printedCodes: ["PFL", "ME02", "ME2"], setName: "Phantasmal Flames", symbolKeywords: ["pfl", "phantasmal flames"] },
  { apiCode: "ME025", printedCodes: ["ASC", "ME025", "ME02.5", "ME2PT5"], setName: "Ascended Heroes", symbolKeywords: ["asc", "ascended heroes"] },
  { apiCode: "ME03", printedCodes: ["POR", "ME03", "ME3"], setName: "Perfect Order", symbolKeywords: ["por", "perfect order"] },
  { apiCode: "ME04", printedCodes: ["CRI", "ME04", "ME4"], setName: "Chaos Rising", symbolKeywords: ["cri", "chaos rising"] },
  { apiCode: "ME05", printedCodes: ["PBL", "ME05", "ME5"], setName: "Pitch Black", symbolKeywords: ["pbl", "pitch black"] },
  { apiCode: "ME30C", printedCodes: ["30C"], setName: "30th Celebration", aliases: ["30th Celebration: Classic Collection"], symbolKeywords: ["30c", "30th celebration"] },
  { apiCode: "ME07", printedCodes: ["DLR", "ME07", "ME7"], setName: "Delta Reign", symbolKeywords: ["dlr", "delta reign"] },
  { apiCode: "MEP", printedCodes: ["MEP", "PR-ME"], setName: "Mega Evolution Black Star Promos", symbolKeywords: ["mep", "mega promo"] },
];

function cleanCode(value: string | null | undefined): string {
  return (value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .trim();
}

function cleanText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findPokemonSetByCode(code: string | null | undefined): SetSymbolEntry | null {
  const c = cleanCode(code);
  if (!c) return null;
  for (const entry of POKEMON_SET_CATALOG) {
    if (cleanCode(entry.apiCode) === c) return entry;
    if (entry.printedCodes.some((pc) => cleanCode(pc) === c)) return entry;
  }
  // Handle modern Pokémon regulation mark prefix glued onto 3-letter set code
  // (e.g. "HASC" -> "ASC", "GSVI" -> "SVI", "HSSP" -> "SSP", "GPAL" -> "PAL").
  if (c.length === 4 && /^[D-J][A-Z]{3}$/.test(c)) {
    const stripped = c.slice(1);
    for (const entry of POKEMON_SET_CATALOG) {
      if (entry.printedCodes.some((pc) => cleanCode(pc) === stripped)) {
        return entry;
      }
    }
  }
  return null;
}

function findPokemonSetByName(name: string | null | undefined): SetSymbolEntry | null {
  const n = cleanText(name);
  if (!n) return null;
  for (const entry of POKEMON_SET_CATALOG) {
    const names = [entry.setName, ...(entry.aliases ?? [])].map(cleanText);
    if (names.some((en) => en === n || (en.length >= 4 && (n.includes(en) || en.includes(n))))) {
      return entry;
    }
  }
  return null;
}

function findPokemonSetBySymbolDescription(
  description: string | null | undefined
): SetSymbolEntry | null {
  const desc = cleanText(description);
  if (!desc) return null;
  let best: { entry: SetSymbolEntry; score: number } | null = null;
  for (const entry of POKEMON_SET_CATALOG) {
    let score = 0;
    for (const kw of entry.symbolKeywords) {
      const cleanKw = cleanText(kw);
      if (cleanKw && desc.includes(cleanKw)) {
        score += cleanKw.length;
      }
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { entry, score };
    }
  }
  return best?.entry ?? null;
}

export interface ResolvedSetInfo {
  canonicalSetCode: string | null;
  canonicalSetName: string | null;
  matchedBy: "printed_code" | "api_code" | "symbol_description" | "set_name" | null;
}

export function resolveSetFromSymbols(input: {
  gameSlug?: string | null;
  setCode?: string | null;
  setName?: string | null;
  setSymbolDescription?: string | null;
}): ResolvedSetInfo {
  const game = (input.gameSlug ?? "").toLowerCase();

  if (game === "pokemon" || !game) {
    const byCode = findPokemonSetByCode(input.setCode);
    if (byCode) {
      const isApi = cleanCode(input.setCode) === cleanCode(byCode.apiCode);
      return {
        canonicalSetCode: byCode.apiCode,
        canonicalSetName: byCode.setName,
        matchedBy: isApi ? "api_code" : "printed_code",
      };
    }

    const bySymbol = findPokemonSetBySymbolDescription(
      input.setSymbolDescription
    );
    if (bySymbol) {
      return {
        canonicalSetCode: bySymbol.apiCode,
        canonicalSetName: bySymbol.setName,
        matchedBy: "symbol_description",
      };
    }

    const byName = findPokemonSetByName(input.setName);
    if (byName) {
      return {
        canonicalSetCode: byName.apiCode,
        canonicalSetName: byName.setName,
        matchedBy: "set_name",
      };
    }
  }

  const printedCode = input.setCode?.trim().toUpperCase() || null;
  return {
    canonicalSetCode: printedCode,
    canonicalSetName:
      input.setName?.trim() ||
      expandSetCodeToName(game, printedCode) ||
      null,
    matchedBy: null,
  };
}

export function areSetCodesEquivalent(
  gameSlug: string | null | undefined,
  codeA: string | null | undefined,
  codeB: string | null | undefined
): boolean {
  const a = cleanCode(codeA);
  const b = cleanCode(codeB);
  if (!a || !b) return false;
  if (a === b) return true;

  if ((gameSlug ?? "").toLowerCase() === "pokemon" || !gameSlug) {
    const entryA = findPokemonSetByCode(a);
    const entryB = findPokemonSetByCode(b);
    if (entryA && entryB) {
      if (entryA.apiCode === entryB.apiCode) return true;
      // Handle Celebrations vs Celebrations Classic Collection sharing printed code CEL
      if (
        entryA.printedCodes.some((pc) => entryB.printedCodes.includes(pc))
      ) {
        return true;
      }
    }
  }
  return false;
}

export function matchesSetSymbolDescription(
  gameSlug: string | null | undefined,
  description: string | null | undefined,
  catalogSetName: string | null | undefined,
  catalogSetCode: string | null | undefined
): boolean {
  const desc = cleanText(description);
  if (!desc) return false;

  if ((gameSlug ?? "").toLowerCase() === "pokemon" || !gameSlug) {
    const resolved = findPokemonSetBySymbolDescription(desc);
    if (resolved) {
      if (
        catalogSetCode &&
        areSetCodesEquivalent("pokemon", resolved.apiCode, catalogSetCode)
      ) {
        return true;
      }
      const catName = cleanText(catalogSetName);
      if (
        catName &&
        (catName.includes(cleanText(resolved.setName)) ||
          cleanText(resolved.setName).includes(catName))
      ) {
        return true;
      }
    }
  }

  // Generic fallback: description directly mentions set name or set code (e.g., MTG/Lorcana/SWU)
  const catName = cleanText(catalogSetName);
  const catCode = cleanText(catalogSetCode);
  if (catCode && catCode.length >= 2 && desc.split(" ").includes(catCode)) {
    return true;
  }
  if (catName && catName.length >= 4 && desc.includes(catName)) {
    return true;
  }
  return false;
}

/**
 * Normalizes visual rarity symbols, colored/multi-star descriptions (including
 * solid vs hollow/outlined gold stars, pink/magenta Ace Spec star, silver/white
 * stars), Japanese Pokémon codes (C, U, R, RR, ACE, AR, SR, SAR, UR, S, SSR, PROMO),
 * MTG expansion symbol colors, and Lorcana icons into canonical rarity buckets.
 */
export function normalizeRaritySymbol(
  value: string | null | undefined,
  language?: string | null
): string {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  const r = raw.toLowerCase();
  const isJa = (language ?? "").toLowerCase() === "ja";

  // 0. Mega-era rarities (check before generic star rules)
  if (
    r.includes("mega hyper") ||
    r.includes("four-pointed") ||
    r.includes("four pointed") ||
    r.includes("diamond star")
  ) {
    return "mega_hyper_rare";
  }
  if (
    r.includes("mega attack") ||
    (r.includes("purple") && r.includes("green")) ||
    (r.includes("magenta") && r.includes("green"))
  ) {
    return "mega_attack_rare";
  }
  if (
    r.includes("black white") ||
    r.includes("black and white") ||
    r.includes("black white rare")
  ) {
    return "black_white_rare";
  }

  // 1. Hollow / Outlined Gold Stars & Shiny rarities (check BEFORE solid gold stars!)
  if (
    r.includes("shiny ultra") ||
    r === "ssr" ||
    r.includes("shiny super rare") ||
    r.includes("two hollow gold star") ||
    r.includes("2 hollow gold star") ||
    r.includes("two outlined gold star") ||
    r.includes("2 outlined gold star") ||
    r.includes("double hollow gold star")
  ) {
    return "shiny_ultra_rare";
  }

  if (
    r.includes("shiny rare") ||
    r.includes("radiant") ||
    r === "s" ||
    r.includes("one hollow gold star") ||
    r.includes("1 hollow gold star") ||
    r.includes("single hollow gold star") ||
    r.includes("hollow gold star") ||
    r.includes("one outlined gold star") ||
    r.includes("1 outlined gold star") ||
    r.includes("outlined gold star")
  ) {
    return "shiny_rare";
  }

  // 2. Ace Spec Rare (1 pink/magenta star or JP "ACE")
  if (
    r.includes("ace spec") ||
    r === "ace" ||
    r.includes("pink star") ||
    r.includes("magenta star") ||
    r.includes("magenta")
  ) {
    return "ace_spec_rare";
  }

  // 3. Special Illustration Rare (2 solid gold stars or JP "SAR" / "SIR")
  if (
    r.includes("special illustration") ||
    r.includes("special art rare") ||
    r === "sar" ||
    r === "sir" ||
    r.includes("two solid gold star") ||
    r.includes("two gold star") ||
    r.includes("double gold star") ||
    r.includes("2 gold star")
  ) {
    return "special_illustration_rare";
  }

  // 4. Hyper Rare (3 solid gold stars or JP "UR")
  if (
    r.includes("hyper rare") ||
    r === "hr" ||
    (isJa && r === "ur") ||
    r.includes("three solid gold star") ||
    r.includes("three gold star") ||
    r.includes("triple gold star") ||
    r.includes("3 gold star") ||
    raw.includes("★★★")
  ) {
    return "hyper_rare";
  }

  // 5. Illustration Rare (1 solid gold star or JP "AR" / "IR")
  if (
    r.includes("illustration") ||
    r.includes("art rare") ||
    r === "ar" ||
    r === "ir" ||
    r.includes("one solid gold star") ||
    r.includes("one gold star") ||
    r.includes("single gold star") ||
    r.includes("1 gold star") ||
    r === "gold star"
  ) {
    return "illustration_rare";
  }

  // 6. Ultra Rare (2 solid silver/white stars or JP "SR" / EN "UR")
  if (
    r.includes("ultra rare") ||
    r === "ur" ||
    (isJa && r === "sr") ||
    r.includes("two silver star") ||
    r.includes("two solid silver star") ||
    r.includes("double silver star") ||
    r.includes("2 silver star") ||
    r.includes("silver stars") ||
    r.includes("two white star") ||
    r.includes("2 white star") ||
    r.includes("white stars")
  ) {
    return "ultra_rare";
  }

  // 7. Double Rare (2 solid black stars or JP "RR")
  if (
    r.includes("double rare") ||
    r === "rr" ||
    r.includes("two black star") ||
    r.includes("double black star") ||
    r.includes("2 black star") ||
    raw.includes("★★")
  ) {
    return "double_rare";
  }

  // 8. Secret Rare (classic secret / QCSR / Starlight / Ghost)
  if (
    r.includes("secret") ||
    r === "sec" ||
    r.includes("quarter century") ||
    r.includes("starlight") ||
    r.includes("ghost rare")
  ) {
    return "secret_rare";
  }

  // 9. Lorcana & MTG & YGO specific rarities
  if (r.includes("enchanted") || r.includes("rainbow hexagon")) {
    return "enchanted";
  }

  if (r.includes("legendary") || r.includes("gold pentagon")) {
    return "legendary";
  }

  if (
    r.includes("mythic") ||
    r === "m" ||
    r.includes("orange symbol") ||
    r.includes("red-orange symbol") ||
    r.includes("red orange symbol") ||
    r.includes("orange-red")
  ) {
    return "mythic";
  }

  if (
    r.includes("super rare") ||
    r === "sr" ||
    r.includes("silver diamond")
  ) {
    return "super_rare";
  }

  if (r.includes("promo") || r.includes("black star promo")) {
    return "promo";
  }

  if (
    r.includes("uncommon") ||
    r === "u" ||
    r === "◆" ||
    r.includes("black diamond") ||
    r.includes("diamond") ||
    r.includes("silver symbol") ||
    r.includes("white book")
  ) {
    return "uncommon";
  }

  if (
    r.includes("common") ||
    r === "c" ||
    r === "●" ||
    r.includes("black circle") ||
    r.includes("circle") ||
    r.includes("grey circle") ||
    r.includes("gray circle") ||
    r.includes("black symbol")
  ) {
    return "common";
  }

  if (
    r.includes("rare") ||
    r === "r" ||
    r === "★" ||
    r.includes("black star") ||
    r.includes("single star") ||
    r.includes("holo star") ||
    r.includes("gold symbol") ||
    r.includes("bronze triangle")
  ) {
    return "rare";
  }

  if (
    r.includes("special") ||
    r.includes("purple symbol") ||
    r.includes("timeshifted")
  ) {
    return "special";
  }

  return r;
}

/**
 * Checks whether a collector number indicates a Secret Rare (numerator > set total),
 * e.g. "152/151", "215/203", "276/217".
 */
export function isSecretRareNumber(
  cardNumber: string | null | undefined
): boolean {
  if (!cardNumber) return false;
  const parts = cardNumber.trim().split("/");
  if (parts.length !== 2) return false;
  const num = Number.parseInt(parts[0].replace(/[^\d]/g, ""), 10);
  const total = Number.parseInt(parts[1].replace(/[^\d]/g, ""), 10);
  return Number.isInteger(num) && Number.isInteger(total) && total > 0 && num > total;
}

/**
 * Checks whether an extracted rarity bucket matches a catalog rarity bucket,
 * allowing official EN/JP equivalences (e.g. Hyper Rare <-> Secret Rare / JP UR,
 * EN Ultra Rare <-> JP SR).
 */
export function areRaritiesCompatible(
  extBucket: string,
  catBucket: string
): boolean {
  if (!extBucket || !catBucket) return false;
  if (extBucket === catBucket) return true;

  // Hyper Rare (3 gold stars / JP UR) and Secret Rare are often labeled interchangeably
  if (
    (extBucket === "hyper_rare" && catBucket === "secret_rare") ||
    (extBucket === "secret_rare" && catBucket === "hyper_rare")
  ) {
    return true;
  }

  // JP UR can be extracted as ultra_rare if language wasn't tagged yet, matching hyper_rare
  if (
    (extBucket === "ultra_rare" && catBucket === "hyper_rare") ||
    (extBucket === "hyper_rare" && catBucket === "ultra_rare")
  ) {
    return true;
  }

  // EN Ultra Rare (2 silver stars) <-> JP SR ("super rare")
  if (
    (extBucket === "super_rare" && catBucket === "ultra_rare") ||
    (extBucket === "ultra_rare" && catBucket === "super_rare")
  ) {
    return true;
  }

  // Double Rare (RR / two black stars) <-> pre-SV Holo Rare V / Rare Holo EX / GX (normalized to "rare")
  if (
    (extBucket === "double_rare" && catBucket === "rare") ||
    (extBucket === "rare" && catBucket === "double_rare")
  ) {
    return true;
  }

  return false;
}

/**
 * Deterministically infers a card's rarity from its printed card identifiers
 * (collector number vs set denominator, Pokémon mechanic suffixes like ex/V/VMAX/GX/EX,
 * promo codes, and frame/variant hints) when the tiny rarity symbol is missing,
 * glare-obscured, or ambiguous.
 */
export function inferRarityFromCardIdentifiers(input: {
  gameSlug?: string | null;
  cardName?: string | null;
  cardNumber?: string | null;
  setCode?: string | null;
  variantHints?: string[] | null;
}): string | null {
  const game = (input.gameSlug ?? "").toLowerCase();
  if (game && game !== "pokemon") return null;

  const name = (input.cardName ?? "").trim();
  const numRaw = (input.cardNumber ?? "").trim();
  const setCode = (input.setCode ?? "").trim().toUpperCase();
  const variants = new Set(
    (input.variantHints ?? []).map((v) => v.toLowerCase().trim())
  );

  // 1. Promo identifiers
  if (
    variants.has("promo") ||
    /^(SWSH|SVP|SM|XY|BW|DP|PR-)\d*/i.test(numRaw) ||
    setCode === "SWSHP" ||
    setCode === "SVP" ||
    setCode === "PR-SV" ||
    setCode === "PR-SW"
  ) {
    return "black star promo";
  }

  // 2. ACE SPEC / Radiant
  if (/\bace\s*spec\b/i.test(name) || variants.has("ace_spec")) {
    return "ace spec rare";
  }
  if (/^radiant\s+/i.test(name)) {
    return "shiny rare";
  }

  // Parse collector number fraction (e.g. "057/191", "276/217")
  let numVal: number | null = null;
  let totalVal: number | null = null;
  const fracMatch = numRaw.match(/^0*(\d+)\s*\/\s*0*(\d+)$/);
  if (fracMatch) {
    numVal = Number.parseInt(fracMatch[1], 10);
    totalVal = Number.parseInt(fracMatch[2], 10);
  }
  const isSecretNumber =
    numVal !== null && totalVal !== null && totalVal > 0 && numVal > totalVal;
  const isRegularNumber =
    numVal !== null && totalVal !== null && totalVal > 0 && numVal <= totalVal;

  const isLowercaseEx = /\bex$/i.test(name) && /\bex$/.test(name);
  const isUltraMechanic = /\b(V|VMAX|VSTAR|GX|EX|ex)$/.test(name);

  // 3. Secret Rare range (numerator > set denominator)
  if (isSecretNumber) {
    if (variants.has("gold") || variants.has("hyper_rare")) {
      return "hyper rare";
    }
    if (isUltraMechanic && variants.has("alt_art")) {
      return "special illustration rare";
    }
    if (isUltraMechanic && variants.has("full_art")) {
      return "ultra rare";
    }
    if (!isUltraMechanic && (variants.has("alt_art") || variants.has("full_art"))) {
      return "illustration rare";
    }
    return "secret rare";
  }

  // 4. Regular set range (numerator <= denominator) with mechanic suffix
  if (isRegularNumber || numVal === null) {
    if (isLowercaseEx || isUltraMechanic) {
      return "double rare";
    }
  }

  return null;
}
