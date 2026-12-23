import { NextResponse } from "next/server";
import { getTenantContext } from "@/lib/tenant/context";
import { searchCatalogByGame } from "@/lib/scanning/catalog-adapters";
import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rate = await enforceRateLimit(request, null, {
    scope: "catalog_search",
    businessId: tenant.activeBusiness.id,
    userId: tenant.user?.id ?? null,
  });
  if (rate.blocked) return rate.blocked;

  const { searchParams } = new URL(request.url);
  const gameSlug = (searchParams.get("game") || "pokemon").trim().toLowerCase();
  const query = (searchParams.get("q") || "").trim();
  const cardNumber = searchParams.get("number")?.trim() || null;
  const setParam = searchParams.get("set")?.trim() || null;
  const rarity = searchParams.get("rarity")?.trim() || null;
  const finish = searchParams.get("finish")?.trim() || null;
  const printing = searchParams.get("printing")?.trim() || null;
  const language = searchParams.get("lang")?.trim() || null;
  const rawYear = searchParams.get("year")?.trim();
  const parsedYear = rawYear ? Number.parseInt(rawYear, 10) : NaN;
  const releaseYear =
    Number.isInteger(parsedYear) && parsedYear >= 1990 && parsedYear <= 2035
      ? parsedYear
      : null;

  const rawPage = Number.parseInt(searchParams.get("page") || "1", 10);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const rawLimit = Number.parseInt(searchParams.get("limit") || "24", 10);
  const limit = Number.isInteger(rawLimit)
    ? Math.min(50, Math.max(1, rawLimit))
    : 24;

  if (!SUPPORTED_GAME_SLUGS.has(gameSlug)) {
    return NextResponse.json(
      { error: `Unsupported game category: ${gameSlug}` },
      { status: 400 }
    );
  }

  if (
    !query &&
    !cardNumber &&
    !setParam &&
    !rarity &&
    !releaseYear &&
    !printing
  ) {
    return NextResponse.json(
      {
        error:
          "Provide at least one search filter (card name, number, set, rarity, printing, or year).",
      },
      { status: 400 }
    );
  }

  const result = await searchCatalogByGame({
    gameSlug,
    query,
    cardNumber,
    setName: setParam,
    rarity,
    finish,
    printing,
    language,
    releaseYear,
    page,
    limit,
    fuzzy: true,
  });

  return NextResponse.json(result, { headers: rate.headers });
}
