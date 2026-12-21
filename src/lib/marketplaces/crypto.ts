import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const KEY_VERSION = "v1";

/**
 * Derives a 32-byte AES-256 key from MARKETPLACE_ENCRYPTION_KEY.
 * Accepts:
 *  - 64-char hex string (32 bytes)
 *  - 44-char base64 string (32 bytes)
 *  - Any passphrase (hashed via SHA-256 to 32 bytes)
 *
 * In production, MARKETPLACE_ENCRYPTION_KEY must be explicitly set.
 * In local development/tests, falls back to a deterministic dev-only derivation
 * from SUPABASE_SECRET_KEY or a local warning key so unit tests & local dev work smoothly.
 */
function resolveEncryptionKey(): Buffer {
  const raw = process.env.MARKETPLACE_ENCRYPTION_KEY?.trim();
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, "hex");
    }
    try {
      const b64 = Buffer.from(raw, "base64");
      if (b64.length === 32) return b64;
    } catch {
      // fall through to sha256 derivation
    }
    return createHash("sha256").update(raw, "utf8").digest();
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "MARKETPLACE_ENCRYPTION_KEY is required in production to encrypt marketplace OAuth tokens."
    );
  }

  const fallbackSeed =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    "deckledger-local-dev-encryption-key";
  return createHash("sha256").update(fallbackSeed, "utf8").digest();
}

export function encryptMarketplaceToken(plaintext: string): string {
  const key = resolveEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [
    KEY_VERSION,
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

export function decryptMarketplaceToken(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error("Unsupported or malformed encrypted marketplace token.");
  }
  const key = resolveEncryptionKey();
  const iv = Buffer.from(parts[1], "base64");
  const authTag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
