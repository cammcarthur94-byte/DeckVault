import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

const ALLOWED_HOSTS = new Set(["images.ygoprodeck.com"]);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const CACHE_DIR = path.join(os.tmpdir(), "deckledger-catalog-images");
const memoryCache = new Map<string, { body: Uint8Array; contentType: string }>();

function contentTypeFor(url: URL): string {
  const ext = path.extname(url.pathname).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

function extensionFor(contentType: string): string {
  if (contentType === "image/png") return ".png";
  if (contentType === "image/webp") return ".webp";
  if (contentType === "image/gif") return ".gif";
  return ".jpg";
}

export async function GET(request: Request) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const clientIp = forwardedFor?.split(",")[0]?.trim() || "unknown";
  const clientKey = createHash("sha256").update(clientIp).digest("hex").slice(0, 16);
  const rate = await enforceRateLimit(request, null, {
    scope: "catalog_image",
    businessId: "public",
    userId: clientKey,
  });
  if (rate.blocked) return rate.blocked;

  const requestUrl = new URL(request.url);
  const provider = requestUrl.searchParams.get("provider");
  const rawImageUrl = requestUrl.searchParams.get("url");
  if (provider !== "ygoprodeck" || !rawImageUrl) {
    return NextResponse.json({ error: "Invalid image request." }, { status: 400 });
  }

  let imageUrl: URL;
  try {
    imageUrl = new URL(rawImageUrl);
  } catch {
    return NextResponse.json({ error: "Invalid image URL." }, { status: 400 });
  }
  if (imageUrl.protocol !== "https:" || !ALLOWED_HOSTS.has(imageUrl.hostname)) {
    return NextResponse.json({ error: "Image host not allowed." }, { status: 400 });
  }

  const cacheKey = createHash("sha256").update(imageUrl.toString()).digest("hex");
  const memory = memoryCache.get(cacheKey);
  if (memory) {
    return new Response(Buffer.from(memory.body), {
      headers: {
        "Content-Type": memory.contentType,
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  }

  const contentType = contentTypeFor(imageUrl);
  const cachePath = path.join(CACHE_DIR, `${cacheKey}${extensionFor(contentType)}`);
  try {
    const cached = await fs.readFile(cachePath);
    memoryCache.set(cacheKey, { body: cached, contentType });
    return new Response(new Uint8Array(cached), {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  } catch {
    // Cache miss; fetch and store locally.
  }

  try {
    const res = await fetch(imageUrl, {
      headers: {
        "User-Agent":
          process.env.CATALOG_CONTACT_EMAIL?.trim()
            ? `DeckLedger/1.0 (contact: ${process.env.CATALOG_CONTACT_EMAIL.trim()})`
            : "DeckLedger/1.0 (TCG inventory catalog client)",
        Accept: "image/*",
      },
      cache: "no-store",
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: `Image provider returned HTTP ${res.status}.` },
        { status: 502 }
      );
    }
    const contentLength = Number(res.headers.get("content-length") ?? "0");
    if (contentLength > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: "Image too large." }, { status: 413 });
    }
    const buffer = new Uint8Array(await res.arrayBuffer());
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: "Image too large." }, { status: 413 });
    }
    const responseType = res.headers.get("content-type")?.startsWith("image/")
      ? res.headers.get("content-type")!.split(";")[0]
      : contentType;
    memoryCache.set(cacheKey, { body: buffer, contentType: responseType });
    if (memoryCache.size > 200) {
      const oldest = memoryCache.keys().next().value;
      if (oldest) memoryCache.delete(oldest);
    }
    try {
      await fs.mkdir(CACHE_DIR, { recursive: true });
      await fs.writeFile(
        path.join(CACHE_DIR, `${cacheKey}${extensionFor(responseType)}`),
        buffer
      );
    } catch {
      // Disk caching is best-effort; memory cache still avoids hotlinking.
    }
    return new Response(Buffer.from(buffer), {
      headers: {
        "Content-Type": responseType,
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Could not load provider image." },
      { status: 502 }
    );
  }
}
