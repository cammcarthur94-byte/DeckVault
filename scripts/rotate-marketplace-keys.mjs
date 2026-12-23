#!/usr/bin/env node
/**
 * Re-encrypts marketplace OAuth tokens from the previous encryption key to the
 * current MARKETPLACE_ENCRYPTION_KEY.
 *
 * Required environment variables:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)
 *   MARKETPLACE_ENCRYPTION_KEY          (new key)
 *   MARKETPLACE_ENCRYPTION_KEY_PREVIOUS (old key)
 *
 * Usage:
 *   node scripts/rotate-marketplace-keys.mjs            # dry run (default)
 *   node scripts/rotate-marketplace-keys.mjs --apply    # write new ciphertext
 *
 * The script never prints token values or keys.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const KEY_VERSION = "v1";

function deriveKey(raw) {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
  const b64 = Buffer.from(trimmed, "base64");
  if (b64.length === 32) return b64;
  return createHash("sha256").update(trimmed, "utf8").digest();
}

function decrypt(payload, key) {
  const parts = String(payload).split(":");
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error("Unsupported or malformed token format.");
  }
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(parts[1], "base64"));
  decipher.setAuthTag(Buffer.from(parts[2], "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(parts[3], "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function encrypt(plaintext, key) {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [
    KEY_VERSION,
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, "");
const serviceKey = (
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ""
).trim();
const newRaw = process.env.MARKETPLACE_ENCRYPTION_KEY?.trim();
const oldRaw = process.env.MARKETPLACE_ENCRYPTION_KEY_PREVIOUS?.trim();
const apply = process.argv.includes("--apply");

if (!url || !serviceKey || !newRaw || !oldRaw) {
  console.error(
    "Missing env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, MARKETPLACE_ENCRYPTION_KEY, MARKETPLACE_ENCRYPTION_KEY_PREVIOUS."
  );
  process.exit(1);
}

const oldKey = deriveKey(oldRaw);
const newKey = deriveKey(newRaw);
if (oldKey.equals(newKey)) {
  console.error("The new key equals the previous key. Nothing to rotate.");
  process.exit(1);
}

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "Content-Type": "application/json",
};

const res = await fetch(
  `${url}/rest/v1/marketplace_credentials?select=id,encrypted_access_token,encrypted_refresh_token`,
  { headers }
);
if (!res.ok) {
  console.error(`Could not load credentials: HTTP ${res.status}`);
  process.exit(1);
}
const rows = await res.json();

function rotate(payload) {
  if (typeof payload !== "string" || !payload) return payload;
  try {
    return encrypt(decrypt(payload, oldKey), newKey);
  } catch {
    // Already written with the new key; leave it as-is.
    decrypt(payload, newKey);
    return payload;
  }
}

let rotated = 0;
let skipped = 0;
for (const row of rows) {
  let nextAccess;
  let nextRefresh;
  try {
    nextAccess = rotate(row.encrypted_access_token);
    nextRefresh = rotate(row.encrypted_refresh_token);
  } catch {
    console.error(`Credential row ${row.id} cannot be decrypted with either key.`);
    process.exitCode = 1;
    continue;
  }
  if (nextAccess === row.encrypted_access_token && nextRefresh === row.encrypted_refresh_token) {
    skipped += 1;
    continue;
  }
  if (!apply) {
    rotated += 1;
    continue;
  }
  const patch = await fetch(
    `${url}/rest/v1/marketplace_credentials?id=eq.${encodeURIComponent(row.id)}`,
    {
      method: "PATCH",
      headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify({
        encrypted_access_token: nextAccess,
        ...(nextRefresh ? { encrypted_refresh_token: nextRefresh } : {}),
        key_version: 1,
      }),
    }
  );
  if (!patch.ok) {
    console.error(`Could not update credential row ${row.id}: HTTP ${patch.status}`);
    process.exitCode = 1;
    continue;
  }
  rotated += 1;
}

console.log(
  `${apply ? "Rotated" : "Would rotate"} ${rotated} credential row(s); ${skipped} already use the new key.`
);
if (!apply) console.log("Dry run only. Re-run with --apply to write changes.");
