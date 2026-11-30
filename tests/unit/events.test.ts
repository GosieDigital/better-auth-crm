import { describe, expect, it, vi } from "vitest";
import { emitCrmAccessEvent, emitCrmEvent } from "../../src/core/events";

const tag = {
  id: "t1",
  scopeId: "default",
  name: "VIP",
  slug: "vip",
  color: null,
  description: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("emitCrmEvent", () => {
  it("calls the matching handler with the payload", async () => {
    const handler = vi.fn();
    await emitCrmEvent({ "tag.created": handler }, "tag.created", { tag });
    expect(handler).toHaveBeenCalledWith({ tag });
  });

  it("isolates handler failures from the caller", async () => {
    const onError = vi.fn();
    const failing = () => {
      throw new Error("boom");
    };
    await expect(
      emitCrmEvent({ "tag.created": failing }, "tag.created", { tag }, onError),
    ).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(expect.any(Error), "tag.created");
  });
});

describe("emitCrmAccessEvent", () => {
  const failing = () => {
    throw new Error("boom");
  };
  const access = (logger?: { warn: () => void; error?: () => void }) => ({
    options: { events: { "tag.created": failing } },
    logger,
  });

  // Regression: endpoint code emitted with the no-op default `onError`, so a
  // throwing handler failed silently.
  it("reports a handler failure to the logger's error level", async () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    await expect(
      emitCrmAccessEvent(access(logger), "tag.created", { tag }),
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      '[crm] the "tag.created" event handler threw',
      expect.objectContaining({ message: "boom" }),
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("falls back to warn, and never throws without a logger", async () => {
    const logger = { warn: vi.fn() };
    await emitCrmAccessEvent(access(logger), "tag.created", { tag });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    await expect(emitCrmAccessEvent(access(), "tag.created", { tag })).resolves.toBeUndefined();
    const broken = {
      warn: () => {
        throw new Error("logger down");
      },
    };
    await expect(
      emitCrmAccessEvent(access(broken), "tag.created", { tag }),
    ).resolves.toBeUndefined();
  });
});
