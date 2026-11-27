import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import type * as z from "zod";
import { crmSessionAccess } from "../../core/access";
import { crmPath } from "../../core/endpoints";
import type { ContactStageOf } from "../../core/lifecycle/types";
import type { CrmPage } from "../../core/listing";
import type { ResolvedCrmOptions } from "../../core/options";
import { createContact, deleteContact, getContact, listContacts, updateContact } from "./service";
import type {
  CreateContactInput,
  CrmContact,
  ListContactsInput,
  UpdateContactInput,
} from "./types";
import {
  createContactInputSchema,
  deleteContactInputSchema,
  getContactInputSchema,
  listContactsInputSchema,
  updateContactInputSchema,
} from "./validation";

/**
 * Contact endpoints — **HTTP** (session + `authorize` policy), also callable
 * from server code through `auth.api.*` with the caller's `headers`.
 * Handlers are thin: validated input → `crmSessionAccess` → service.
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

  return {
    crmCreateContact: createAuthEndpoint(
      crmPath("/contact/create"),
      { method: "POST", body: createBody, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await createContact(crmSessionAccess(ctx, options), ctx.body);
        return contact as Contact;
      },
    ),
    crmGetContact: createAuthEndpoint(
      crmPath("/contact/get"),
      { method: "GET", query: getContactInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await getContact(crmSessionAccess(ctx, options), ctx.query);
        return contact as Contact;
      },
    ),
    crmListContacts: createAuthEndpoint(
      crmPath("/contact/list"),
      { method: "GET", query: listQuery, use: [sessionMiddleware] },
      async (ctx): Promise<CrmPage<Contact>> => {
        const page = await listContacts(crmSessionAccess(ctx, options), ctx.query);
        return page as CrmPage<Contact>;
      },
    ),
    crmUpdateContact: createAuthEndpoint(
      crmPath("/contact/update"),
      { method: "POST", body: updateBody, use: [sessionMiddleware] },
      async (ctx): Promise<Contact> => {
        const contact = await updateContact(crmSessionAccess(ctx, options), ctx.body);
        return contact as Contact;
      },
    ),
    crmDeleteContact: createAuthEndpoint(
      crmPath("/contact/delete"),
      { method: "POST", body: deleteContactInputSchema, use: [sessionMiddleware] },
      async (ctx): Promise<{ success: true }> =>
        deleteContact(crmSessionAccess(ctx, options), ctx.body),
    ),
  };
}

export type CrmContactEndpoints<M> = ReturnType<typeof createContactEndpoints<M>>;
