import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import {
  type CreateNoteInput,
  type CrmEntityRef,
  type CrmEventMap,
  type CrmNote,
  type CrmPage,
  crm,
  type ListNotesInput,
} from "../../src";
import { crmClient } from "../../src/client";

const auth = betterAuth({ plugins: [crm({ notes: true })] });
const headers = new Headers();

describe("note endpoint types", () => {
  it("exist only when notes are enabled with a literal `true`", () => {
    const without = betterAuth({ plugins: [crm()] });
    expectTypeOf<
      "crmCreateNote" extends keyof typeof without.api ? true : false
    >().toEqualTypeOf<false>();
    for (const key of [
      "crmCreateNote",
      "crmGetNote",
      "crmListNotes",
      "crmUpdateNote",
      "crmDeleteNote",
    ] as const) {
      expectTypeOf<typeof key extends keyof typeof auth.api ? true : false>().toEqualTypeOf<true>();
    }
    const flag = Boolean(process.env.NOTES);
    const dynamic = betterAuth({ plugins: [crm({ notes: flag })] });
    expectTypeOf<
      "crmCreateNote" extends keyof typeof dynamic.api ? true : false
    >().toEqualTypeOf<false>();
    const off = betterAuth({ plugins: [crm({ notes: false, tags: true })] });
    expectTypeOf<
      "crmListNotes" extends keyof typeof off.api ? true : false
    >().toEqualTypeOf<false>();
    // Combined with every other toggle and lifecycle models.
    const all = betterAuth({
      plugins: [
        crm({
          contacts: false,
          companies: true,
          deals: true,
          activities: true,
          tags: true,
          notes: true,
          lifecycle: { models: { deal: { stages: ["open", "won"] } } },
        }),
      ],
    });
    for (const key of [
      "crmCreateNote",
      "crmAssignTag",
      "crmListTimeline",
      "crmMoveDealStage",
    ] as const) {
      expectTypeOf<typeof key extends keyof typeof all.api ? true : false>().toEqualTypeOf<true>();
    }
    expectTypeOf<
      "crmCreateContact" extends keyof typeof all.api ? true : false
    >().toEqualTypeOf<false>();
  });

  it("types inputs and protects server fields", () => {
    auth.api.crmCreateNote({ body: { contactId: "c", content: "Hello" }, headers });
    auth.api.crmCreateNote({ body: { dealId: "d", content: "Hello" }, headers });
    // @ts-expect-error content is required
    auth.api.crmCreateNote({ body: { contactId: "c" }, headers });
    // @ts-expect-error the author is the caller
    auth.api.crmCreateNote({ body: { contactId: "c", content: "x", authorUserId: "u" }, headers });
    // @ts-expect-error the scope is resolved server-side
    auth.api.crmCreateNote({ body: { contactId: "c", content: "x", scopeId: "s" }, headers });
    auth.api.crmUpdateNote({ body: { noteId: "n", content: "x" }, headers });
    // @ts-expect-error the subject never changes
    auth.api.crmUpdateNote({ body: { noteId: "n", content: "x", contactId: "c" }, headers });
    auth.api.crmListNotes({ query: { companyId: "co", limit: "10", cursor: "x" }, headers });
    auth.api.crmGetNote({ query: { noteId: "n" }, headers });
    auth.api.crmDeleteNote({ body: { noteId: "n" }, headers });
  });

  it("returns notes", async () => {
    const note = await auth.api.crmCreateNote({
      body: { contactId: "c", content: "x" },
      headers,
    });
    expectTypeOf(note).toEqualTypeOf<CrmNote>();
    const page = await auth.api.crmListNotes({ query: { contactId: "c" }, headers });
    expectTypeOf(page).toEqualTypeOf<CrmPage<CrmNote>>();
    const deleted = await auth.api.crmDeleteNote({ body: { noteId: "n" }, headers });
    expectTypeOf(deleted).toEqualTypeOf<{ success: true }>();
    expectTypeOf<CrmNote["authorUserId"]>().toEqualTypeOf<string | null | undefined>();
  });

  it("documents exactly one subject in the exported input types", () => {
    const create: CreateNoteInput = { contactId: "c", content: "x" };
    // @ts-expect-error exactly one subject
    const two: CreateNoteInput = { contactId: "c", dealId: "d", content: "x" };
    const list: ListNotesInput = { dealId: "d", limit: 10 };
    // @ts-expect-error a subject is required
    const none: ListNotesInput = { limit: 10 };
    void [create, two, list, none];
  });

  it("types events and the policy reference", () => {
    expectTypeOf<CrmEventMap["note.created"]>().toEqualTypeOf<{ note: CrmNote }>();
    expectTypeOf<CrmEventMap["note.deleted"]>().toEqualTypeOf<{
      noteId: string;
      scopeId: string;
    }>();
    expectTypeOf<CrmEntityRef["authorUserId"]>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<"note">().toExtend<CrmEntityRef["type"]>();
    crm({ notes: true, events: { "note.updated": ({ note, changes }) => void [note, changes] } });
  });

  it("exposes note endpoints on the client when the server enables them", () => {
    const client = createAuthClient({
      plugins: [crmClient<Record<never, never>, { notes: true }>()],
    });
    expectTypeOf(client.crm.note.create).toBeFunction();
    expectTypeOf(client.crm.note.list).toBeFunction();
    client.crm.note.create({ companyId: "co", content: "x" });
    client.crm.note.update({ noteId: "n", content: "y" });
    // @ts-expect-error content is required
    client.crm.note.create({ companyId: "co" });
    const defaults = createAuthClient({ plugins: [crmClient()] });
    expectTypeOf<"note" extends keyof typeof defaults.crm ? true : false>().toEqualTypeOf<false>();
  });
});
