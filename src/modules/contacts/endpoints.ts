import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import type * as z from "zod";
import { crmSessionAccess, crmTrustedAccess } from "../../core/access";
import { SERVER_ONLY_METADATA } from "../../core/compat";
import { crmPath } from "../../core/endpoints";
import type { ContactStageOf } from "../../core/lifecycle/types";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { queryInputSchema } from "../../core/query/schema";
import { type CrmContactExport, exportContactData } from "./export";
import {
  type CrmEraseContactResult,
  createContact,
  deleteContact,
  eraseContact,
  getContact,
  linkContactUser,
  listContacts,
  queryContacts,
  unlinkContactUser,
  updateContact,
} from "./service";
import type {
  CreateContactInput,
  CrmContact,
  GetContactInput,
  ListContactsInput,
  UpdateContactInput,
} from "./types";
import {
  createContactInputSchema,
  deleteContactInputSchema,
  eraseContactInputSchema,
  exportContactDataInputSchema,
  getContactInputSchema,
  linkContactUserInputSchema,
  listContactsInputSchema,
  unlinkContactUserInputSchema,
  updateContactInputSchema,
} from "./validation";

/**
 * Contact endpoints — **HTTP** (session + `authorize` policy), also callable
 * from server code through `auth.api.*` with the caller's `headers`.
 * Handlers are thin: validated input → `crmSessionAccess` (session +
 * server-resolved CRM scope) → service. No endpoint accepts a scope.
 *
 * Schemas that depend on the contact lifecycle are built at runtime, so the
 * static input types are attached with one documented assertion per schema
 * (as for deals); type tests guard that runtime and static types agree.
 * Zod v4: `ZodType<Output, Input>`; Better Auth derives the parameter type
 * from the *input* type.
 */
export function createContactEndpoints<M>(options: ResolvedCrmOptions) {
  type Stage = ContactStageOf<M>;
  type Contact = CrmContact<Stage>;
  const lifecycle = options.lifecycle.models.contact;

  const createBody = createContactInputSchema(lifecycle) as unknown as z.ZodType<
    CreateContactInput<Stage>,
    CreateContactInput<Stage>
  >;
  const updateBody = updateContactInputSchema(lifecycle) as unknown as z.ZodType<
    UpdateContactInput<Stage>,
    UpdateContactInput<Stage>
  >;
  const listQuery = listContactsInputSchema(lifecycle) as unknown as z.ZodType<
    Omit<ListContactsInput<Stage>, "limit" | "createdAfter" | "createdBefore"> & {
      limit?: number;
      createdAfter?: Date;
      createdBefore?: Date;
    },
    ListContactsInput<Stage>
  >;
  // Runtime: exactly one of the two (refined); statically a union.
  const getQuery = getContactInputSchema as unknown as z.ZodType<
    { contactId?: string; linkedUserId?: string },
    GetContactInput
  >;

  return {
    crmCreateContact: createAuthEndpoint(
      crmPath("/contact/create"),
      { method: "POST", body: createBody, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await createContact(await crmSessionAccess(ctx, options), ctx.body);
        return contact as Contact;
      },
    ),
    crmGetContact: createAuthEndpoint(
      crmPath("/contact/get"),
      { method: "GET", query: getQuery, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await getContact(await crmSessionAccess(ctx, options), ctx.query);
        return contact as Contact;
      },
    ),
    crmListContacts: createAuthEndpoint(
      crmPath("/contact/list"),
      { method: "GET", query: listQuery, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Contact>> => {
        const page = await listContacts(await crmSessionAccess(ctx, options), ctx.query);
        return page as CrmPage<Contact>;
      },
    ),
    /** Query model (ADR 0033): a validated filter over fields and custom attributes. */
    crmQueryContacts: createAuthEndpoint(
      crmPath("/contact/query"),
      { method: "POST", body: queryInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Contact>> => {
        const page = await queryContacts(await crmSessionAccess(ctx, options), ctx.body);
        return page as CrmPage<Contact>;
      },
    ),
    crmUpdateContact: createAuthEndpoint(
      crmPath("/contact/update"),
      { method: "POST", body: updateBody, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await updateContact(await crmSessionAccess(ctx, options), ctx.body);
        return contact as Contact;
      },
    ),
    crmLinkContactUser: createAuthEndpoint(
      crmPath("/contact/link-user"),
      { method: "POST", body: linkContactUserInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await linkContactUser(await crmSessionAccess(ctx, options), ctx.body);
        return contact as Contact;
      },
    ),
    crmUnlinkContactUser: createAuthEndpoint(
      crmPath("/contact/unlink-user"),
      { method: "POST", body: unlinkContactUserInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await unlinkContactUser(await crmSessionAccess(ctx, options), ctx.body);
        return contact as Contact;
      },
    ),
    crmDeleteContact: createAuthEndpoint(
      crmPath("/contact/delete"),
      { method: "POST", body: deleteContactInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteContact(await crmSessionAccess(ctx, options), ctx.body),
    ),
    /**
     * Server-only (no HTTP route, no client method): erases a contact, or
     * completes the erasure of one that is already deleted (legal §17.6).
     * Trusted code names the scope; the `authorize` policy is not consulted.
     */
    crmEraseContact: createAuthEndpoint(
      { method: "POST", body: eraseContactInputSchema, metadata: SERVER_ONLY_METADATA },
      async (ctx): Promise<CrmEraseContactResult> => {
        const { scopeId, ...data } = ctx.body;
        return eraseContact(crmTrustedAccess(ctx, options, scopeId), data);
      },
    ),
    /**
     * Server-only (no HTTP route, no client method), read-only: the data the
     * CRM holds about a contact as JSON (IMP-06, legal §24). Trusted code
     * names the scope; the `authorize` policy is not consulted. Raw material
     * for an access or portability answer, not that answer.
     */
    crmExportContactData: createAuthEndpoint(
      { method: "POST", body: exportContactDataInputSchema, metadata: SERVER_ONLY_METADATA },
      async (ctx): Promise<CrmContactExport> => {
        const { scopeId, ...data } = ctx.body;
        return exportContactData(crmTrustedAccess(ctx, options, scopeId), data);
      },
    ),
  };
}

export type CrmContactEndpoints<M> = ReturnType<typeof createContactEndpoints<M>>;
