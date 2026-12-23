import { createHmac, timingSafeEqual } from "crypto";
import {
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
} from "@/lib/marketplaces/listing-templates";

function parseIpv4(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (
    octets.some(
      (n, i) =>
        !Number.isInteger(n) ||
        n < 0 ||
        n > 255 ||
        parts[i] === "" ||
        !/^\d{1,3}$/.test(parts[i])
    )
  ) {
    return null;
  }
  return octets;
}

function isPublicIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return false; // "this" network
  if (a === 10) return false; // private
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 127) return false; // loopback
  if (a === 169 && b === 254) return false; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 168) return false; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // documentation
  if (a === 203 && b === 0 && c === 113) return false; // documentation
  if (a >= 224) return false; // multicast / reserved / broadcast
  return true;
}

function parseIpv6(address: string): number[] | null {
  let addr = address.toLowerCase();
  if (!addr || addr.includes("%")) return null;
  // Convert an embedded dotted IPv4 tail into two hex groups.
  if (addr.includes(".")) {
    const lastColon = addr.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4 = parseIpv4(addr.slice(lastColon + 1));
    if (!v4) return null;
    addr = `${addr.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const groups: number[] = [];
    for (const part of side.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups;
  };
  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!left || !right) return null;
  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }
  const bytes: number[] = [];
  for (const group of groups) bytes.push(group >> 8, group & 0xff);
  return bytes;
}

function isPublicIpv6(address: string): boolean {
  const bytes = parseIpv6(address);
  if (!bytes) return false;
  const [b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10, b11] = bytes;
  const allZeroBefore12 = bytes.slice(0, 12).every((b) => b === 0);
  if (allZeroBefore12) {
    if (bytes.slice(12).every((b) => b === 0)) return false; // ::
    if (bytes.slice(12, 15).every((b) => b === 0) && bytes[15] === 1) {
      return false; // ::1
    }
    // IPv4-compatible ::a.b.c.d
    return isPublicIpv4(bytes.slice(12));
  }
  // IPv4-mapped ::ffff:a.b.c.d
  if (
    bytes.slice(0, 10).every((b) => b === 0) &&
    b10 === 0xff &&
    b11 === 0xff
  ) {
    return isPublicIpv4(bytes.slice(12));
  }
  if ((b0 & 0xfe) === 0xfc) return false; // unique local fc00::/7
  if (b0 === 0xfe && (b1 & 0xc0) !== 0x00) return false; // link-local / site-local
  if (b0 === 0xff) return false; // multicast
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x0d && b3 === 0xb8) {
    return false; // documentation 2001:db8::/32
  }
  if (b0 === 0x20 && b1 === 0x02) return false; // 6to4 can embed private IPv4
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) {
    return false; // Teredo
  }
  if (
    b0 === 0x00 &&
    b1 === 0x64 &&
    b2 === 0xff &&
    b3 === 0x9b &&
    bytes.slice(4, 12).every((b) => b === 0)
  ) {
    return false; // NAT64 can map to private hosts
  }
  // Unused destructuring slots silence noUnusedLocals without changing clarity.
  void b4;
  void b5;
  void b6;
  void b7;
  void b8;
  void b9;
  return true;
}

/** Returns true only for globally routable IPv4/IPv6 literals. */
export function isPublicIpAddress(address: string): boolean {
  const host = address.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = parseIpv4(host);
  if (v4) return isPublicIpv4(v4);
  if (host.includes(":")) return isPublicIpv6(host);
  return false;
}

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".lan",
  ".localdomain",
];

/**
 * Validates and normalizes a WooCommerce store URL to an HTTPS public origin
 * with optional public path/port. Rejects credentials, non-HTTPS schemes,
 * localhost, metadata hostnames, private/reserved IP literals, and unsafe
 * ports to prevent SSRF.
 */
export function normalizeWooCommerceStoreUrl(
  input: string | null | undefined
): string | null {
  if (!input) return null;
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https:\/\//i.test(raw)) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return null;
    raw = `https://${raw}`;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;

    const rawHost = parsed.hostname.toLowerCase();
    if (!rawHost) return null;
    const host = rawHost.replace(/\.+$/, "");
    if (!host || host.length > 253) return null;

    const isIpv6Literal = host.startsWith("[") && host.endsWith("]");
    if (isIpv6Literal) {
      const inner = host.slice(1, -1);
      if (!isPublicIpAddress(inner)) return null;
    } else if (parseIpv4(host)) {
      if (!isPublicIpAddress(host)) return null;
    } else {
      if (
        host === "localhost" ||
        host === "metadata" ||
        host === "instance-data" ||
        BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
      ) {
        return null;
      }
      if (!host.includes(".")) return null;
      if (!/^[a-z0-9.-]+$/.test(host)) return null;
      const labels = host.split(".");
      if (
        labels.some(
          (label) =>
            label.length === 0 ||
            label.length > 63 ||
            label.startsWith("-") ||
            label.endsWith("-")
        )
      ) {
        return null;
      }
    }

    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    const port = parsed.port ? `:${parsed.port}` : "";
    return `https://${host}${port}${cleanPath}`;
  } catch {
    return null;
  }
}

export function getWooCommerceAppUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000"
  ).replace(/\/+$/, "");
}

function getSigningSecret(): string | null {
  return (
    process.env.OAUTH_STATE_SECRET?.trim() ||
    process.env.MARKETPLACE_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    null
  );
}

export interface WooAuthStatePayload {
  businessId: string;
  storeUrl: string;
  connectionId?: string | null;
  userId?: string | null;
  exp: number;
}

/**
 * Signs a compact state token passed as WooCommerce's `user_id` parameter in
 * `/wc-auth/v1/authorize`, verified when WordPress POSTs keys to our callback.
 * Returns null when no signing secret is configured (fail closed).
 */
export function signWooCommerceAuthState(
  payload: Omit<WooAuthStatePayload, "exp">,
  ttlMs = 15 * 60 * 1000
): string | null {
  const secret = getSigningSecret();
  if (!secret) return null;
  const full: WooAuthStatePayload = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString(
    "base64url"
  );
  const sig = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyWooCommerceAuthState(
  token: string | null | undefined
): WooAuthStatePayload | null {
  const secret = getSigningSecret();
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, receivedSig] = parts;
  if (!encoded || !receivedSig) return null;

  const expectedSig = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");

  const a = Buffer.from(expectedSig, "utf8");
  const b = Buffer.from(receivedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as WooAuthStatePayload;
    if (!parsed.businessId || !parsed.storeUrl || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    if (!normalizeWooCommerceStoreUrl(parsed.storeUrl)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface DeckLedgerCardForWooCommerce {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  set_code?: string | null;
  card_number: string | null;
  rarity: string | null;
  finish: string | null;
  printing?: string | null;
  edition?: string | null;
  language: string;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
  currency: string;
  image_url?: string | null;
}

export interface WooCommerceProductPayload {
  name: string;
  description: string;
  shortDescription: string;
  sku: string;
  regularPrice: string;
  priceNum: number;
  currency: string;
  stockQuantity: number;
  imageUrl: string | null;
}

export function buildWooCommerceProductPayload(
  item: DeckLedgerCardForWooCommerce,
  options?: {
    overridePrice?: number | null;
    currency?: string | null;
    templateOverrides?: CustomListingTemplateOverrides | null;
  }
): WooCommerceProductPayload {
  const rendered = renderMarketplaceListingTemplate(
    item,
    "shopify",
    options?.templateOverrides
  );

  const resolvedPrice =
    options?.overridePrice !== undefined && options?.overridePrice !== null
      ? options.overridePrice
      : item.listing_price !== null
        ? Number(item.listing_price)
        : item.estimated_market_value !== null
          ? Number(item.estimated_market_value)
          : 0;

  const safePrice = Number(
    Math.max(0, Number.isFinite(resolvedPrice) ? resolvedPrice : 0).toFixed(2)
  );
  const stockQuantity = Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );
  const currency = (options?.currency || item.currency || "USD").toUpperCase();

  return {
    name: rendered.title.slice(0, 200),
    description: rendered.descriptionHtml || rendered.title,
    shortDescription: rendered.seoDescription || rendered.title,
    sku: item.sku,
    regularPrice: safePrice.toFixed(2),
    priceNum: safePrice,
    currency,
    stockQuantity,
    imageUrl:
      item.image_url && item.image_url.startsWith("https://")
        ? item.image_url
        : null,
  };
}
