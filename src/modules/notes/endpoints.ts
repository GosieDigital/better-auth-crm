import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { createNote, deleteNote, getNote, listNotes, updateNote } from "./service";
import type { CrmNote } from "./types";
import {
  createNoteInputSchema,
  deleteNoteInputSchema,
  getNoteInputSchema,
  listNotesInputSchema,
  updateNoteInputSchema,
} from "./validation";

/**
 * Note endpoints (ADR 0030) — **HTTP** (session + server-resolved CRM scope +
 * `authorize` policy), also callable from server code through `auth.api.*`
 * with the caller's `headers`. Registered only with `notes: true`. Handlers
 * are thin: validated input → `crmSessionAccess` → service. The schemas do
 * not depend on configuration, so no type assertions are needed.
 */
export function createNoteEndpoints(options: ResolvedCrmOptions) {
  return {
    crmCreateNote: createAuthEndpoint(
      crmPath("/note/create"),
      { method: "POST", body: createNoteInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmNote> => createNote(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmGetNote: createAuthEndpoint(
      crmPath("/note/get"),
      { method: "GET", query: getNoteInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmNote> => getNote(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmListNotes: createAuthEndpoint(
      crmPath("/note/list"),
      { method: "GET", query: listNotesInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<CrmNote>> =>
        listNotes(await crmSessionAccess(ctx, options), ctx.query),
    ),
    crmUpdateNote: createAuthEndpoint(
      crmPath("/note/update"),
      { method: "POST", body: updateNoteInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmNote> => updateNote(await crmSessionAccess(ctx, options), ctx.body),
    ),
    crmDeleteNote: createAuthEndpoint(
      crmPath("/note/delete"),
      { method: "POST", body: deleteNoteInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteNote(await crmSessionAccess(ctx, options), ctx.body),
    ),
  };
}

export type CrmNoteEndpoints = ReturnType<typeof createNoteEndpoints>;
