import { describe, expect, it, vi } from "vitest";
import { emitCrmEvent } from "../../src/core/events";

const note = {
  id: "n1",
  scopeId: "default",
  contactId: "c1",
  content: "Interested in enterprise",
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("emitCrmEvent", () => {
  it("calls the matching handler with the payload", async () => {
    const handler = vi.fn();
    await emitCrmEvent({ "note.created": handler }, "note.created", { note });
    expect(handler).toHaveBeenCalledWith({ note });
  });

  it("isolates handler failures from the caller", async () => {
    const onError = vi.fn();
    const failing = () => {
      throw new Error("boom");
    };
    await expect(
      emitCrmEvent({ "note.created": failing }, "note.created", { note }, onError),
    ).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(expect.any(Error), "note.created");
  });
});
