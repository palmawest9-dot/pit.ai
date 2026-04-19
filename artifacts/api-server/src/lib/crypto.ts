import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_HEX_LENGTH = 64; // 32 bytes = 64 hex chars

function getKey(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (!raw || raw.length !== KEY_HEX_LENGTH || !/^[0-9a-fA-F]+$/.test(raw)) {
    throw new Error(
      `APP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes). ` +
      `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`,
    );
  }
  return Buffer.from(raw, "hex");
}

// Validate on startup (called once from index.ts).
// Throws in production if the key is missing or malformed — admin features require it.
// In development, logs a clear warning so the server can still start for non-key-dependent work.
export function assertEncryptionKeyConfigured(): void {
  const raw = process.env.APP_ENCRYPTION_KEY;
  const valid = !!raw && raw.length === KEY_HEX_LENGTH && /^[0-9a-fA-F]+$/.test(raw);
  if (!valid) {
    const msg =
      "APP_ENCRYPTION_KEY is missing or invalid. " +
      "Generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\" " +
      "and set it as a Replit Secret. Provider API keys cannot be stored until this is set.";
    if (process.env.NODE_ENV === "production") {
      throw new Error(`[crypto] FATAL: ${msg}`);
    }
    console.warn(`[crypto] WARNING: ${msg}`);
  }
}

/**
 * Encrypts a plaintext string.
 * Returns a compact base64url string: `<iv>.<tag>.<ciphertext>` (all base64url).
 */
export function encryptKey(plaintext: string): string {
  const key = getKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

/**
 * Decrypts a ciphertext string produced by `encryptKey`.
 * Throws on any integrity or format error.
 */
export function decryptKey(ciphertext: string): string {
  const key = getKey();
  const parts = ciphertext.split(".");
  if (parts.length !== 3) throw new Error("Invalid ciphertext format");
  const [ivB64, tagB64, encB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const encrypted = Buffer.from(encB64, "base64url");
  if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) {
    throw new Error("Invalid ciphertext dimensions");
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

/**
 * Returns a masked version of a plaintext key for display in the UI.
 * Shows only the last 4 characters. Safe to send to the browser.
 */
export function maskKey(plaintext: string): string {
  if (!plaintext || plaintext.length <= 4) return "****";
  return `**** **** **** ${plaintext.slice(-4)}`;
}
