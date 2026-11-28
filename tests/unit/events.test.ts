import { describe, expect, it, vi } from "vitest";
import { emitCrmEvent } from "../../src/core/events";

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
