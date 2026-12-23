import { createVerify } from "crypto";
import {
  fetchEbayNotificationPublicKey,
  type EbayNotificationPublicKey,
} from "@/lib/marketplaces/ebay-api";

export interface EbaySignatureHeader {
  kid: string;
  signature: string;
  alg?: string;
  digest?: string;
}

function normalizePem(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const body = trimmed
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  if (!body || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return null;
  const lines = body.match(/.{1,64}/g);
  if (!lines) return null;
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----`;
}

export function decodeEbaySignatureHeader(
  header: string | null | undefined
): EbaySignatureHeader | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(trimmed, "base64").toString("utf8")
    ) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const kid = typeof parsed.kid === "string" ? parsed.kid.trim() : "";
    const signature =
      typeof parsed.signature === "string" ? parsed.signature.trim() : "";
    if (!kid || kid.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(kid)) {
      return null;
    }
    if (!signature || signature.length > 4096) return null;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return null;
    const alg =
      typeof parsed.alg === "string" && parsed.alg.length <= 32
        ? parsed.alg
        : undefined;
    const digest =
      typeof parsed.digest === "string" && parsed.digest.length <= 32
        ? parsed.digest
        : undefined;
    return { kid, signature, alg, digest };
  } catch {
    return null;
  }
}

function resolveDigestAlgorithm(digest: string | undefined): string | null {
  const normalized = (digest || "SHA1").toUpperCase().replace(/[-_]/g, "");
  switch (normalized) {
    case "SHA1":
      return "sha1";
    case "SHA256":
      return "sha256";
    case "SHA384":
      return "sha384";
    case "SHA512":
      return "sha512";
    default:
      return null;
  }
}

export function verifyEbaySignatureBytes(
  rawBody: Buffer | string,
  signatureHeader: string | null | undefined,
  publicKey: string,
  meta?: Pick<EbayNotificationPublicKey, "algorithm" | "digest">
): boolean {
  const decoded = decodeEbaySignatureHeader(signatureHeader);
  if (!decoded) return false;
  const algorithm = meta?.algorithm ?? decoded.alg;
  if (algorithm && !algorithm.toUpperCase().includes("ECDSA")) return false;
  const digestName = resolveDigestAlgorithm(meta?.digest ?? decoded.digest);
  if (!digestName) return false;
  const pem = normalizePem(publicKey);
  if (!pem) return false;
  try {
    const verifier = createVerify(digestName);
    verifier.update(rawBody);
    verifier.end();
    return verifier.verify(pem, decoded.signature, "base64");
  } catch {
    return false;
  }
}

export async function verifyEbayNotificationRequest(
  rawBody: Buffer,
  signatureHeader: string | null
): Promise<
  | { ok: true; kid: string }
  | { ok: false; status: number; error: string }
> {
  const decoded = decodeEbaySignatureHeader(signatureHeader);
  if (!decoded) {
    return {
      ok: false,
      status: 412,
      error: "Missing or malformed eBay notification signature.",
    };
  }
  const keyRes = await fetchEbayNotificationPublicKey(decoded.kid);
  if (!keyRes.ok || !keyRes.data?.key) {
    return {
      ok: false,
      status: keyRes.status === 503 ? 503 : 412,
      error:
        keyRes.status === 503
          ? "eBay notification verification is not configured."
          : "Could not retrieve the eBay notification public key.",
    };
  }
  const valid = verifyEbaySignatureBytes(
    rawBody,
    signatureHeader,
    keyRes.data.key,
    { algorithm: keyRes.data.algorithm, digest: keyRes.data.digest }
  );
  if (!valid) {
    return {
      ok: false,
      status: 412,
      error: "eBay notification signature verification failed.",
    };
  }
  return { ok: true, kid: decoded.kid };
}
