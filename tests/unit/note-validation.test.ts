import { describe, expect, it } from "vitest";
import { NOTE_MAX_LENGTH } from "../../src";
import type { CrmAccess } from "../../src/core/access";
import { crmEntityRef } from "../../src/core/access";
import { resolveCrmOptions } from "../../src/core/options";
import { createNote, listNotes } from "../../src/modules/notes/service";
import {
  createNoteInputSchema,
  listNotesInputSchema,
  updateNoteInputSchema,
} from "../../src/modules/notes/validation";

describe("note input validation", () => {
  it("accepts exactly one subject and trims the content", () => {
    for (const subject of [{ contactId: "c" }, { companyId: "co" }, { dealId: "d" }]) {
      expect(createNoteInputSchema.parse({ ...subject, content: "  hi \n" })).toEqual({
        ...subject,
        content: "hi",
      });
    }
  });

  it.each([
    ["no subject", { content: "x" }],
    ["two subjects", { contactId: "c", dealId: "d", content: "x" }],
    ["three subjects", { contactId: "c", companyId: "co", dealId: "d", content: "x" }],
    ["empty subject id", { contactId: "", content: "x" }],
    ["overlong subject id", { contactId: "x".repeat(256), content: "x" }],
    ["missing content", { contactId: "c" }],
    ["empty content", { contactId: "c", content: "" }],
    ["whitespace content", { contactId: "c", content: " \t\n " }],
    ["too long", { contactId: "c", content: "x".repeat(NOTE_MAX_LENGTH + 1) }],
    ["non-string content", { contactId: "c", content: ["x"] }],
  ])("rejects a create with %s", (_, input) => {
    expect(createNoteInputSchema.safeParse(input).success).toBe(false);
  });

  it("counts the bound after trimming", () => {
    const padded = `  ${"x".repeat(NOTE_MAX_LENGTH)}  `;
    expect(createNoteInputSchema.parse({ contactId: "c", content: padded }).content).toHaveLength(
      NOTE_MAX_LENGTH,
    );
  });

  it("strips fields a client must never set", () => {
    const parsed = createNoteInputSchema.parse({
      contactId: "c",
      content: "x",
      authorUserId: "u",
      scopeId: "s",
      id: "n",
      createdAt: new Date(),
    });
    expect(Object.keys(parsed).sort()).toEqual(["contactId", "content"]);
    const update = updateNoteInputSchema.parse({
      noteId: "n",
      content: "x",
      contactId: "other",
      authorUserId: "u",
    });
    expect(update).toEqual({ noteId: "n", content: "x" });
  });

  it("requires exactly one subject to list", () => {
    expect(listNotesInputSchema.safeParse({ dealId: "d", limit: "10" }).success).toBe(true);
    expect(listNotesInputSchema.safeParse({}).success).toBe(false);
    expect(listNotesInputSchema.safeParse({ dealId: "d", contactId: "c" }).success).toBe(false);
  });
});

describe("note service guards", () => {
  const options = resolveCrmOptions({ notes: true, authorize: () => true });
  const access = {
    options,
    caller: { kind: "trusted" },
    scopeId: "default",
    adapter: new Proxy(
      {},
      {
        get: () => () => {
          throw new Error("no database access expected");
        },
      },
    ),
    getOrganizationMember: async () => null,
  } as unknown as CrmAccess;

  it("refuses a call that bypassed the subject validation, before touching the database", async () => {
    await expect(createNote(access, { content: "x" })).rejects.toThrow(/exactly one subject/);
    await expect(createNote(access, { contactId: "c", dealId: "d", content: "x" })).rejects.toThrow(
      /exactly one subject/,
    );
    await expect(listNotes(access, {})).rejects.toThrow(/exactly one subject/);
  });
});

describe("policy reference of a note", () => {
  it("carries the author, never content or subject", () => {
    const note = {
      id: "n1",
      scopeId: "s",
      contactId: "c1",
      authorUserId: "u1",
      content: "private",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(crmEntityRef("note", note)).toEqual({
      type: "note",
      id: "n1",
      scopeId: "s",
      authorUserId: "u1",
    });
    expect(crmEntityRef("note", { ...note, authorUserId: undefined })).toMatchObject({
      authorUserId: null,
    });
  });
});
