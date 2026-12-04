import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CRM_WEBHOOK_DEFAULTS,
  CrmConfigurationError,
  CrmEventSerializationError,
  crmWebhookRetryDelay,
  serializeCrmEventPayload,
  signCrmWebhookPayload,
  verifyCrmWebhookSignature,
} from "../../src";
import { createCrmEventMetadata } from "../../src/core/events";
import {
  describeWebhookError,
  envelopeOf,
  sendWebhookRequest,
} from "../../src/modules/webhooks/delivery";
import { CrmWebhookUrlError } from "../../src/modules/webhooks/network";
import { resolveWebhookOptions } from "../../src/modules/webhooks/options";
import { decodeOutboxPayload, encodeOutboxPayload } from "../../src/modules/webhooks/outbox";
import {
  CrmWebhookSecretError,
  crmWebhookSignatureHeader,
  decryptCrmWebhookSecret,
  encryptCrmWebhookSecret,
  generateCrmWebhookSecret,
} from "../../src/modules/webhooks/signing";
import { CrmWebhookTimeoutError } from "../../src/modules/webhooks/transport";

const SECRET = "whsec_test-secret";
const BODY = '{"id":"evt_1","type":"tag.created","data":{"name":"Zoë 🚀"}}';

describe("webhook signatures", () => {
  it('is HMAC-SHA256 over "<timestamp>.<body>", hex-encoded with a v1= prefix', async () => {
    const expected = createHmac("sha256", SECRET).update(`1700000000.${BODY}`).digest("hex");
    expect(await signCrmWebhookPayload(SECRET, 1_700_000_000, BODY)).toBe(`v1=${expected}`);
  });

  it("lists one entry per secret", async () => {
    const header = await crmWebhookSignatureHeader([SECRET, "whsec_old"], 1, BODY);
    expect(header.split(", ")).toEqual([
      await signCrmWebhookPayload(SECRET, 1, BODY),
      await signCrmWebhookPayload("whsec_old", 1, BODY),
    ]);
  });

  it("verifies valid signatures and rejects everything else without throwing", async () => {
    const now = new Date(1_700_000_000_000);
    const timestamp = "1700000000";
    const signature = await crmWebhookSignatureHeader(["whsec_other", SECRET], 1_700_000_000, BODY);
    const verify = (overrides: Partial<Parameters<typeof verifyCrmWebhookSignature>[0]>) =>
      verifyCrmWebhookSignature({
        secret: SECRET,
        body: BODY,
        timestamp,
        signature,
        now,
        ...overrides,
      });
    expect(await verify({})).toBe(true);
    expect(await verify({ body: `${BODY} ` })).toBe(false);
    expect(await verify({ secret: "whsec_wrong" })).toBe(false);
    expect(await verify({ timestamp: "1700000001" })).toBe(false);
    expect(await verify({ now: new Date(1_700_000_301_000) })).toBe(false);
    expect(await verify({ now: new Date(1_700_000_301_000), toleranceSeconds: 600 })).toBe(true);
    expect(await verify({ signature: null })).toBe(false);
    expect(await verify({ timestamp: undefined })).toBe(false);
    expect(await verify({ timestamp: "17e8" })).toBe(false);
    expect(await verify({ signature: "v1=zz" })).toBe(false);
    expect(await verify({ signature: "garbage, , ," })).toBe(false);
  });

  it("generates distinct, high-entropy secrets", () => {
    const secrets = new Set(Array.from({ length: 50 }, generateCrmWebhookSecret));
    expect(secrets.size).toBe(50);
    for (const secret of secrets) expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
  });
});

describe("stored secret encryption", () => {
  it("round-trips, with a fresh IV each time", async () => {
    const a = await encryptCrmWebhookSecret("auth-secret", SECRET);
    const b = await encryptCrmWebhookSecret("auth-secret", SECRET);
    expect(a).not.toBe(b);
    expect(a).not.toContain(SECRET);
    expect(await decryptCrmWebhookSecret("auth-secret", a)).toBe(SECRET);
    expect(await decryptCrmWebhookSecret("auth-secret", b)).toBe(SECRET);
  });

  it("fails closed with another key or tampered data", async () => {
    const stored = await encryptCrmWebhookSecret("auth-secret", SECRET);
    await expect(decryptCrmWebhookSecret("other-secret", stored)).rejects.toBeInstanceOf(
      CrmWebhookSecretError,
    );
    const [v, iv, ct] = stored.split(".") as [string, string, string];
    const flipped = `${ct.slice(0, -2)}${ct.at(-2) === "A" ? "B" : "A"}${ct.at(-1)}`;
    await expect(
      decryptCrmWebhookSecret("auth-secret", `${v}.${iv}.${flipped}`),
    ).rejects.toBeInstanceOf(CrmWebhookSecretError);
    await expect(decryptCrmWebhookSecret("auth-secret", "plain")).rejects.toBeInstanceOf(
      CrmWebhookSecretError,
    );
  });
});

describe("crmWebhookRetryDelay", () => {
  const retry = { maxAttempts: 8, initialDelayMs: 1000, maxDelayMs: 10_000 };

  it("grows exponentially with equal jitter and a cap", () => {
    expect(crmWebhookRetryDelay(1, retry, null, () => 0)).toBe(500);
    expect(crmWebhookRetryDelay(1, retry, null, () => 1)).toBe(1000);
    expect(crmWebhookRetryDelay(2, retry, null, () => 1)).toBe(2000);
    expect(crmWebhookRetryDelay(3, retry, null, () => 0)).toBe(2000);
    expect(crmWebhookRetryDelay(10, retry, null, () => 1)).toBe(10_000);
    expect(crmWebhookRetryDelay(1000, retry, null, () => 0)).toBe(5000);
    for (let i = 0; i < 100; i++) {
      const delay = crmWebhookRetryDelay(2, retry);
      expect(delay).toBeGreaterThanOrEqual(1000);
      expect(delay).toBeLessThanOrEqual(2000);
    }
  });

  it("honors Retry-After up to the cap", () => {
    expect(crmWebhookRetryDelay(1, retry, 7000, () => 0)).toBe(7000);
    expect(crmWebhookRetryDelay(1, retry, 60_000, () => 0)).toBe(10_000);
    expect(crmWebhookRetryDelay(4, retry, 10, () => 1)).toBe(8000);
  });
});

describe("serializeCrmEventPayload", () => {
  it("produces plain JSON: dates as ISO strings, undefined keys dropped", () => {
    const date = new Date("2026-01-02T03:04:05.678Z");
    expect(
      serializeCrmEventPayload({ a: 1, b: "x", c: null, d: undefined, e: date, f: [date, true] }),
    ).toEqual({
      a: 1,
      b: "x",
      c: null,
      e: "2026-01-02T03:04:05.678Z",
      f: ["2026-01-02T03:04:05.678Z", true],
    });
    expect(serializeCrmEventPayload(Object.create(null))).toEqual({});
  });

  it.each([
    ["NaN", { n: Number.NaN }],
    ["Infinity", { n: Number.POSITIVE_INFINITY }],
    ["bigint", { n: 1n }],
    ["function", { f: () => 1 }],
    ["symbol", { s: Symbol("x") }],
    ["class instance", { m: new Map() }],
    ["invalid date", { d: new Date(Number.NaN) }],
    ["undefined array item", { a: [undefined] }],
  ])("rejects %s", (_name, value) => {
    expect(() => serializeCrmEventPayload(value)).toThrow(CrmEventSerializationError);
  });

  it("rejects cycles but accepts shared references", () => {
    const shared = { x: 1 };
    expect(serializeCrmEventPayload({ a: shared, b: shared })).toEqual({
      a: { x: 1 },
      b: { x: 1 },
    });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => serializeCrmEventPayload(cyclic)).toThrow(CrmEventSerializationError);
  });
});

describe("event metadata and envelopes", () => {
  it("creates unique, versioned metadata", () => {
    const at = new Date("2026-01-01T00:00:00.000Z");
    const meta = createCrmEventMetadata("tag.created", "scope-1", at);
    expect(meta).toEqual({
      id: expect.stringMatching(/^evt_[0-9a-f]{32}$/),
      event: "tag.created",
      version: 1,
      createdAt: at,
      scopeId: "scope-1",
    });
    expect(createCrmEventMetadata("tag.created", "s").id).not.toBe(meta.id);
  });

  it("embeds the stored payload text verbatim", () => {
    const payload = encodeOutboxPayload({ tag: { name: "2024-01-01T00:00:00Z", n: 1.5 } });
    const text = envelopeOf({
      eventId: "evt_1",
      event: "tag.created",
      scopeId: "s",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      payload,
    });
    expect(JSON.parse(text)).toEqual({
      id: "evt_1",
      type: "tag.created",
      version: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      scopeId: "s",
      data: { tag: { name: "2024-01-01T00:00:00Z", n: 1.5 } },
    });
    // Accepts the stored form as an object or as JSON text (drivers differ).
    expect(decodeOutboxPayload(JSON.stringify(payload))).toBe(payload.json);
    expect(() => decodeOutboxPayload({ tag: {} })).toThrow(/malformed/);
  });
});

describe("delivery outcomes", () => {
  const settings = resolveWebhookOptions(true);
  if (!settings) throw new Error("unreachable");
  const request = { url: "https://x.example.com", headers: {}, body: "{}", timeoutMs: 1000 };
  const send = (transport: NonNullable<typeof settings.transport>) =>
    sendWebhookRequest({ ...settings, transport }, request);

  it("classifies responses", async () => {
    expect(await send(async () => ({ status: 204 }))).toMatchObject({ ok: true, error: null });
    expect(await send(async () => ({ status: 410 }))).toMatchObject({
      ok: false,
      responseStatus: 410,
      error: "HTTP 410",
      retryAfterMs: null,
    });
    expect(await send(async () => ({ status: 301 }))).toMatchObject({
      ok: false,
      error: "HTTP 301: redirects are not followed",
    });
    expect(await send(async () => ({ status: 429, retryAfter: "30" }))).toMatchObject({
      retryAfterMs: 30_000,
    });
    const date = new Date(Date.now() + 60_000).toUTCString();
    const fromDate = await send(async () => ({ status: 503, retryAfter: date }));
    expect(fromDate.retryAfterMs).toBeGreaterThan(50_000);
    // Retry-After is only honored for 429 and 503.
    expect(await send(async () => ({ status: 500, retryAfter: "30" }))).toMatchObject({
      retryAfterMs: null,
    });
  });

  it("reports sanitized errors, never messages", async () => {
    const failing = (error: unknown) => send(async () => Promise.reject(error));
    expect((await failing(new Error("token=abc123 in message"))).error).toBe("request failed");
    expect((await failing(Object.assign(new Error("x"), { code: "ECONNRESET" }))).error).toBe(
      "network error: ECONNRESET",
    );
    expect(
      (await failing(new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }))).error,
    ).toBe("network error: ENOTFOUND");
    expect((await failing(Object.assign(new Error("x"), { code: "a b; <script>" }))).error).toBe(
      "request failed",
    );
    expect(describeWebhookError(new CrmWebhookTimeoutError(1000))).toBe("timed out after 1000 ms");
    expect(describeWebhookError(new CrmWebhookUrlError("URL must use https"))).toBe(
      "blocked: URL must use https",
    );
  });
});

describe("resolveWebhookOptions", () => {
  it("is null when disabled and defaults when true", () => {
    expect(resolveWebhookOptions(undefined)).toBeNull();
    expect(resolveWebhookOptions(false)).toBeNull();
    expect(resolveWebhookOptions(true)).toEqual({
      outbox: "transactional",
      timeoutMs: CRM_WEBHOOK_DEFAULTS.timeoutMs,
      leaseMs: CRM_WEBHOOK_DEFAULTS.leaseMs,
      maxWebhooksPerScope: CRM_WEBHOOK_DEFAULTS.maxWebhooksPerScope,
      retry: { ...CRM_WEBHOOK_DEFAULTS.retry },
      network: { allowHttp: false, allowPrivateNetworks: false },
      transport: undefined,
    });
  });

  it.each([
    ["a string", "yes"],
    ["an array", []],
    ["an unknown outbox mode", { outbox: "sometimes" }],
    ["a timeout below 1 s", { timeoutMs: 999 }],
    ["a fractional timeout", { timeoutMs: 1500.5 }],
    ["a lease not above the timeout", { timeoutMs: 10_000, leaseMs: 10_000 }],
    ["zero attempts", { retry: { maxAttempts: 0 } }],
    ["too many attempts", { retry: { maxAttempts: 26 } }],
    ["maxDelay below initialDelay", { retry: { initialDelayMs: 5000, maxDelayMs: 2000 } }],
    ["a webhook limit above 100", { maxWebhooksPerScope: 101 }],
    ["a non-boolean allowHttp", { allowHttp: "true" }],
    ["a non-function transport", { transport: "fetch" }],
  ])("rejects %s", (_name, value) => {
    expect(() => resolveWebhookOptions(value)).toThrow(CrmConfigurationError);
  });
});
