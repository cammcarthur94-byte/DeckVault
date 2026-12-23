import { createHash, createHmac, timingSafeEqual } from "crypto";

export interface OAuthStatePayload {
  provider: string;
  state: string;
  businessId: string;
  userId: string;
  exp: number;
  region?: string;
  marketplaceId?: string;
  reconnectConnectionId?: string | null;
  shopDomain?: string;
}

export type OAuthStateInput = Omit<OAuthStatePayload, "exp">;

function getOAuthStateSecret(): string | null {
  return (
    process.env.OAUTH_STATE_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.MARKETPLACE_ENCRYPTION_KEY?.trim() ||
    null
  );
}

function signingKey(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

/**
 * Signs an OAuth state payload with HMAC-SHA256. Returns null when no server
 * signing secret is configured; callers must fail closed.
 */
export function signOAuthState(
  payload: OAuthStateInput,
  ttlMs = 10 * 60 * 1000
): string | null {
  const secret = getOAuthStateSecret();
  if (!secret) return null;
  const full: OAuthStatePayload = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString(
    "base64url"
  );
  const signature = createHmac("sha256", signingKey(secret))
    .update(encoded, "utf8")
    .digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifyOAuthState(
  token: string | null | undefined,
  expectedProvider: string
): OAuthStatePayload | null {
  const secret = getOAuthStateSecret();
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, receivedSig] = parts;
  if (!encoded || !receivedSig) return null;

  const expectedSig = createHmac("sha256", signingKey(secret))
    .update(encoded, "utf8")
    .digest("base64url");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  const receivedBuf = Buffer.from(receivedSig, "utf8");
  if (
    expectedBuf.length !== receivedBuf.length ||
    !timingSafeEqual(expectedBuf, receivedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as Partial<OAuthStatePayload>;
    if (
      parsed.provider !== expectedProvider ||
      typeof parsed.state !== "string" ||
      parsed.state.length < 16 ||
      typeof parsed.businessId !== "string" ||
      !parsed.businessId ||
      typeof parsed.userId !== "string" ||
      !parsed.userId ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return parsed as OAuthStatePayload;
  } catch {
    return null;
  }
}

export function oauthStateStringsMatch(
  expected: string,
  received: string
): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
