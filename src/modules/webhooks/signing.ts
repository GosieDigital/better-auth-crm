/**
 * Webhook secrets and signatures (docs/guides/webhooks.md › Verifying
 * signatures). Web Crypto only (`globalThis.crypto`), so this runs on Node,
 * Deno, Bun and edge runtimes without dependencies.
 *
 * Signature scheme `v1`:
 *
 *     signed content = `${timestamp}.${body}`
 *     signature      = hex(HMAC-SHA256(key = UTF-8 bytes of the secret, signed content))
 *     header         = X-CRM-Signature: v1=<signature>[, v1=<signature of the previous secret>]
 *
 * `timestamp` is the `X-CRM-Timestamp` header (Unix seconds) and `body` the
 * exact request body bytes, before any JSON parsing.
 */

const encoder = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

/** Prefix of webhook signing secrets. */
export const CRM_WEBHOOK_SECRET_PREFIX = "whsec_";

/** Version tag of the signature scheme, the prefix of each signature in the header. */
export const CRM_WEBHOOK_SIGNATURE_VERSION = "v1";

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A new signing secret: `whsec_` and 32 random bytes (256 bits), base64url. */
export function generateCrmWebhookSecret(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return `${CRM_WEBHOOK_SECRET_PREFIX}${toBase64Url(bytes)}`;
}

/** `v1=<hex HMAC-SHA256 of "<timestamp>.<body>">` for one secret. */
export async function signCrmWebhookPayload(
  secret: string,
  timestamp: number | string,
  body: string,
): Promise<string> {
  const key = await subtle().importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await subtle().sign("HMAC", key, encoder.encode(`${timestamp}.${body}`));
  return `${CRM_WEBHOOK_SIGNATURE_VERSION}=${toHex(mac)}`;
}

/** The `X-CRM-Signature` value: one `v1=` entry per secret, comma-separated. */
export async function crmWebhookSignatureHeader(
  secrets: readonly string[],
  timestamp: number,
  body: string,
): Promise<string> {
  const signatures = await Promise.all(
    secrets.map((secret) => signCrmWebhookPayload(secret, timestamp, body)),
  );
  return signatures.join(", ");
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Verifies a webhook request — the receiving side of the scheme, exported
 * for applications that receive CRM webhooks in TypeScript:
 *
 * ```ts
 * const body = await request.text(); // the raw body, before JSON.parse
 * const valid = await verifyCrmWebhookSignature({
 *   secret: process.env.CRM_WEBHOOK_SECRET!,
 *   body,
 *   timestamp: request.headers.get("x-crm-timestamp"),
 *   signature: request.headers.get("x-crm-signature"),
 * });
 * ```
 *
 * `true` when one `v1=` entry of `signature` matches `secret` and the
 * timestamp is within `toleranceSeconds` (default 300) of `now`. Comparison
 * is constant-time. Missing or malformed headers are `false`, never a throw.
 */
export async function verifyCrmWebhookSignature(input: {
  secret: string;
  body: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  toleranceSeconds?: number;
  now?: Date;
}): Promise<boolean> {
  const { secret, body, timestamp, signature } = input;
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  const tolerance = input.toleranceSeconds ?? 300;
  const now = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(now - Number(timestamp)) > tolerance) return false;
  const expected = await signCrmWebhookPayload(secret, timestamp, body);
  let matched = false;
  for (const entry of signature.split(",")) {
    // No early exit: every entry is compared.
    if (constantTimeEqual(entry.trim(), expected)) matched = true;
  }
  return matched;
}

/**
 * Encryption of stored signing secrets (AES-256-GCM). The key is derived
 * with HKDF-SHA256 from the Better Auth secret, so a database dump alone
 * does not reveal webhook secrets. Changing the Better Auth secret makes
 * stored webhook secrets unreadable: rotate every webhook's secret after
 * changing it (docs/architecture/webhooks.md › Secrets).
 */
const ENCRYPTION_VERSION = "v1";
type WebCryptoKey = Awaited<ReturnType<typeof globalThis.crypto.subtle.deriveKey>>;
const keyCache = new Map<string, Promise<WebCryptoKey>>();

function encryptionKey(authSecret: string): Promise<WebCryptoKey> {
  let key = keyCache.get(authSecret);
  if (!key) {
    key = (async () => {
      const material = await subtle().importKey("raw", encoder.encode(authSecret), "HKDF", false, [
        "deriveKey",
      ]);
      return subtle().deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: encoder.encode("better-auth-crm"),
          info: encoder.encode("crm-webhook-secret-v1"),
        },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    })();
    keyCache.set(authSecret, key);
  }
  return key;
}

/** `v1.<iv>.<ciphertext+tag>` (base64url). */
export async function encryptCrmWebhookSecret(authSecret: string, secret: string): Promise<string> {
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const ciphertext = await subtle().encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(authSecret),
    encoder.encode(secret),
  );
  return `${ENCRYPTION_VERSION}.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

/** Thrown when a stored secret cannot be decrypted (e.g. the Better Auth secret changed). */
export class CrmWebhookSecretError extends Error {
  constructor() {
    super("the webhook signing secret cannot be decrypted; rotate the webhook's secret");
    this.name = "CrmWebhookSecretError";
  }
}

export async function decryptCrmWebhookSecret(authSecret: string, stored: string): Promise<string> {
  const [version, iv, ciphertext] = stored.split(".");
  if (version !== ENCRYPTION_VERSION || !iv || !ciphertext) throw new CrmWebhookSecretError();
  try {
    const plaintext = await subtle().decrypt(
      { name: "AES-GCM", iv: fromBase64Url(iv) },
      await encryptionKey(authSecret),
      fromBase64Url(ciphertext),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new CrmWebhookSecretError();
  }
}
