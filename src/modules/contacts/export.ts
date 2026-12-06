import { APIError } from "better-auth/api";
import type { Where } from "better-auth/types";
import { type CrmAccess, crmScopeWhere } from "../../core/access";
import { isCrmErasureMarker } from "../../core/erasure";
import { CRM_ERROR_CODES } from "../../core/errors";
import { findCrmPage } from "../../core/listing";
import { CRM_MODELS } from "../../core/schema";
import { attachRecordAttributes } from "../custom-attributes/service";
import { isCrmContactEventRow, parseStoredOutboxPayload } from "../webhooks/erasure";
import type { StoredOutboxEvent } from "../webhooks/records";
import type { StoredContact } from "./service";

/**
 * `crmExportContactData` (IMP-06; R-05, LEG-002, DSR-01/02; legal §15
 * Q-L-02, §16 AQ-06, M-1, M-6, §24): the server-only, read-only export of
 * the data the CRM holds about one contact, as machine-readable JSON.
 *
 * Raw material for the deployer's answer to an access or portability
 * request, not that answer: the deployer verifies the requester's identity,
 * adds what the CRM does not hold or cannot find (see the docs' exclusion
 * list), reviews other people's data (AQ-06) and names the recipients.
 *
 * - Every read is limited to the trusted scope. A contact of another scope
 *   and an unknown id give the same `404 CONTACT_NOT_FOUND`.
 * - List sections are read oldest first, at most `maxRecords` rows each; a
 *   longer section is cut and marked (`truncated`, `complete: false`),
 *   never silently and never with an error.
 * - Sections are separate queries, not one snapshot (§24 Q9).
 * - Nothing of the content is logged; an unexpected failure is
 *   `500 CONTACT_EXPORT_FAILED` with the error's class name logged only.
 */

/** Default of `maxRecords`, per list section (legal §24 Q1, M-6). */
export const CRM_EXPORT_MAX_RECORDS_DEFAULT = 10_000;

export const CRM_CONTACT_EXPORT_FORMAT = "better-auth-crm/contact-export";
export const CRM_CONTACT_EXPORT_VERSION = 1;

const PAGE = 100;

type Row = Record<string, unknown> & { id: string };

/** How much of one list section the export holds. */
export interface CrmContactExportSection {
  /** Rows in the export. */
  count: number;
  /** `true` when the section has more rows than `maxRecords`: the export is incomplete. */
  truncated: boolean;
}

/** A receiver of a stored event (legal §16 M-1, §24 Q8). */
export interface CrmContactExportRecipient {
  webhookId: string;
  /**
   * The webhook URL's origin only (scheme, host, port): the path, query,
   * fragment and credentials are left out, as they can carry a receiver's
   * credential (AUD-015-A09). `null` if the webhook was deleted.
   */
  origin: string | null;
  description: string | null;
  deliveryStatus: string;
  deliveredAt: Date | null;
}

export interface CrmContactExportWebhookEvent {
  eventId: string;
  event: string;
  createdAt: Date;
  status: string;
  /** The stored payload: the data that was or will be sent. */
  data: unknown;
  recipients: CrmContactExportRecipient[];
}

/** An event about the contact whose data was erased; only its receivers remain (§24 Q3). */
export interface CrmContactExportErasedEvent {
  eventId: string;
  event: string;
  createdAt: Date;
  recipients: CrmContactExportRecipient[];
}

export interface CrmContactExportDeal {
  dealId: string;
  role: string | null;
  name: string;
  pipeline: string | null;
  stage: string | null;
  status: string | null;
  amount: number | null;
  currency: string | null;
  expectedCloseDate: Date | null;
  closedAt: Date | null;
}

export type CrmContactExportSectionName =
  | "notes"
  | "timeline"
  | "activityRecords"
  | "webhookEvents"
  | "erasedEvents";

export interface CrmContactExport {
  format: typeof CRM_CONTACT_EXPORT_FORMAT;
  version: typeof CRM_CONTACT_EXPORT_VERSION;
  /** When the export started; sections are read one after another. */
  exportedAt: Date;
  scopeId: string;
  /** `false` if any section is truncated: not a complete answer. */
  complete: boolean;
  limits: { maxRecords: number };
  /** The contact row with its custom attributes (`attributes`, by key). */
  contact: StoredContact & { attributes?: Record<string, unknown> };
  /** The contact's company (`companyId`), name only. */
  company: { companyId: string; name: string } | null;
  tags: { tagId: string; name: string }[];
  /** Deals the contact is linked to, with their core fields (legal §24 "deals"). */
  deals: CrmContactExportDeal[];
  /** Notes about the contact; `authorUserId` names another person (AQ-06). */
  notes: Row[];
  /** Timeline entries with the contact's `contactId`; `actorUserId` and ids in `properties` name others. */
  timeline: Row[];
  /** Activity records linked to the contact, with their tags; `ownerUserId` names another person. */
  activityRecords: (Row & { tags: { tagId: string; name: string }[] })[];
  /** Stored webhook events about the contact (§16.6), with their receivers. */
  webhookEvents: CrmContactExportWebhookEvent[];
  /** Number of stored events about the contact whose data was erased. */
  erasedEventCount: number;
  erasedEvents: CrmContactExportErasedEvent[];
  sections: Record<CrmContactExportSectionName, CrmContactExportSection>;
}

/** The contact in the access's scope, or the same `404` whatever the reason. */
async function loadContact(access: CrmAccess, contactId: string): Promise<StoredContact> {
  const contact = await access.adapter.findOne<StoredContact>({
    model: CRM_MODELS.contact,
    where: [{ field: "id", value: contactId }, ...crmScopeWhere(access)],
  });
  // Same error for "another scope" and "never existed": no scope leak.
  if (!contact || contact.scopeId !== access.scopeId) {
    throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.CONTACT_NOT_FOUND);
  }
  return contact;
}

/**
 * Up to `max` rows of `model` matching `where` and the scope, oldest first,
 * and whether more exist. At most `max + 1` matching rows are kept.
 */
async function section(
  access: CrmAccess,
  model: string,
  where: Where[],
  max: number,
): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: Row[]; nextCursor: string | null } = await findCrmPage<Row>(
      access.adapter,
      {
        model,
        where: [...where, ...crmScopeWhere(access)],
        sortBy: { field: "createdAt", direction: "asc", type: "date" },
        limit: Math.min(PAGE, max + 1 - rows.length),
        ...(cursor === null ? {} : { cursor }),
      },
    );
    for (const item of page.items) {
      if (item.scopeId === access.scopeId) rows.push(item);
    }
    cursor = page.nextCursor;
  } while (cursor !== null && rows.length <= max);
  const truncated = rows.length > max;
  return { rows: truncated ? rows.slice(0, max) : rows, truncated };
}

/** Rows of `model` whose `field` is one of `ids`, read in chunks. */
async function rowsIn(
  access: CrmAccess,
  model: string,
  field: string,
  ids: readonly string[],
  scoped: boolean,
): Promise<Row[]> {
  const unique = [...new Set(ids)];
  const rows: Row[] = [];
  for (let i = 0; i < unique.length; i += PAGE) {
    const chunk = unique.slice(i, i + PAGE);
    const found = await access.adapter.findMany<Row>({
      model,
      where: [{ field, value: chunk, operator: "in" }, ...(scoped ? crmScopeWhere(access) : [])],
      limit: Number.MAX_SAFE_INTEGER,
    });
    rows.push(...(scoped ? found.filter((row) => row.scopeId === access.scopeId) : found));
  }
  return rows;
}

/** Rows of a scoped table by id, only those of the access's scope. */
async function scopedById(access: CrmAccess, model: string, ids: readonly string[]) {
  const rows = await rowsIn(access, model, "id", ids, true);
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * The origin only (scheme, host, port). A path can carry a receiver's
 * credential (for example `/services/T0/B0/<token>`), and so can a query,
 * fragment or user info, so none of them is exported (§24 Q8, §24.2;
 * AUD-015-A09). Opaque origins (`null`) are not exported either.
 */
export function crmExportOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const origin = new URL(value).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

const orNull = <T>(value: unknown): T | null => (value ?? null) as T | null;

/** The stored webhook events about the contact and their receivers. */
async function webhookSections(access: CrmAccess, contactId: string, max: number) {
  const live: Row[] = [];
  const erased: Row[] = [];
  let erasedCount = 0;
  let liveTruncated = false;
  let erasedTruncated = false;
  let cursor: string | null = null;
  do {
    const page: { items: Row[]; nextCursor: string | null } = await findCrmPage<Row>(
      access.adapter,
      {
        model: CRM_MODELS.outbox,
        where: crmScopeWhere(access),
        sortBy: { field: "createdAt", direction: "asc", type: "date" },
        limit: PAGE,
        ...(cursor === null ? {} : { cursor }),
      },
    );
    for (const row of page.items) {
      if (row.scopeId !== access.scopeId) continue;
      const stored = row as unknown as Pick<StoredOutboxEvent, "event" | "payload">;
      // The IMP-02 matcher: the events `crmEraseContact` would erase.
      if (!isCrmContactEventRow(stored, contactId)) continue;
      const payload = parseStoredOutboxPayload(stored.payload);
      if (isCrmErasureMarker(payload)) {
        erasedCount++;
        if (erased.length < max) erased.push(row);
        else erasedTruncated = true;
      } else if (live.length < max) {
        live.push({ ...row, payload });
      } else {
        liveTruncated = true;
      }
    }
    cursor = page.nextCursor;
  } while (cursor !== null);

  const outboxIds = [...live, ...erased].map((row) => row.id);
  const deliveries = await rowsIn(access, CRM_MODELS.webhookDelivery, "outboxId", outboxIds, true);
  const webhooks = await scopedById(
    access,
    CRM_MODELS.webhook,
    deliveries.map((delivery) => String(delivery.webhookId)),
  );
  const recipients = new Map<string, CrmContactExportRecipient[]>();
  for (const delivery of deliveries) {
    const webhook = webhooks.get(String(delivery.webhookId));
    const list = recipients.get(String(delivery.outboxId)) ?? [];
    list.push({
      webhookId: String(delivery.webhookId),
      origin: webhook ? crmExportOrigin(webhook.url) : null,
      description: webhook ? orNull<string>(webhook.description) : null,
      deliveryStatus: String(delivery.status),
      deliveredAt: orNull<Date>(delivery.deliveredAt),
    });
    recipients.set(String(delivery.outboxId), list);
  }
  const of = (row: Row) =>
    (recipients.get(row.id) ?? []).sort((a, b) => a.webhookId.localeCompare(b.webhookId));
  return {
    webhookEvents: live.map(
      (row): CrmContactExportWebhookEvent => ({
        eventId: String(row.eventId),
        event: String(row.event),
        createdAt: row.createdAt as Date,
        status: String(row.status),
        data: row.payload,
        recipients: of(row),
      }),
    ),
    erasedEvents: erased.map(
      (row): CrmContactExportErasedEvent => ({
        eventId: String(row.eventId),
        event: String(row.event),
        createdAt: row.createdAt as Date,
        recipients: of(row),
      }),
    ),
    erasedEventCount: erasedCount,
    liveTruncated,
    erasedTruncated,
  };
}

async function buildExport(
  access: CrmAccess,
  data: { contactId: string; maxRecords?: number | undefined },
): Promise<CrmContactExport> {
  const exportedAt = new Date();
  const max = data.maxRecords ?? CRM_EXPORT_MAX_RECORDS_DEFAULT;
  const modules = access.options.modules;
  const stored = await loadContact(access, data.contactId);
  const contact = await attachRecordAttributes(access, "contact", stored);
  const byContact: Where[] = [{ field: "contactId", value: stored.id }];

  let company: CrmContactExport["company"] = null;
  const companyId = (stored as { companyId?: string | null }).companyId;
  if (modules.companies && companyId) {
    const found = (await scopedById(access, CRM_MODELS.company, [companyId])).get(companyId);
    if (found) company = { companyId, name: String(found.name) };
  }

  const tagNames = (tagIds: readonly string[]) => scopedById(access, CRM_MODELS.tag, tagIds);

  let tags: CrmContactExport["tags"] = [];
  if (modules.tags) {
    // Join tables carry no scopeId: read by the scope-checked contact's id,
    // and the tags they point to with the scope again.
    const links = await rowsIn(access, CRM_MODELS.contactTag, "contactId", [stored.id], false);
    const named = await tagNames(links.map((link) => String(link.tagId)));
    tags = links
      .map((link) => named.get(String(link.tagId)))
      .filter((tag): tag is Row => tag !== undefined)
      .map((tag) => ({ tagId: tag.id, name: String(tag.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  let deals: CrmContactExportDeal[] = [];
  if (modules.deals) {
    const links = await rowsIn(access, CRM_MODELS.dealContact, "contactId", [stored.id], false);
    const found = await scopedById(
      access,
      CRM_MODELS.deal,
      links.map((link) => String(link.dealId)),
    );
    deals = links.flatMap((link): CrmContactExportDeal[] => {
      const deal = found.get(String(link.dealId));
      if (!deal) return [];
      return [
        {
          dealId: deal.id,
          role: orNull<string>(link.role),
          name: String(deal.name),
          pipeline: orNull<string>(deal.pipeline),
          stage: orNull<string>(deal.stage),
          status: orNull<string>(deal.status),
          amount: orNull<number>(deal.amount),
          currency: orNull<string>(deal.currency),
          expectedCloseDate: orNull<Date>(deal.expectedCloseDate),
          closedAt: orNull<Date>(deal.closedAt),
        },
      ];
    });
  }

  const empty = { rows: [] as Row[], truncated: false };
  const notes = modules.notes ? await section(access, CRM_MODELS.note, byContact, max) : empty;
  const timeline = modules.activities
    ? await section(access, CRM_MODELS.activity, byContact, max)
    : empty;
  const records = modules.activities
    ? await section(access, CRM_MODELS.activityRecord, byContact, max)
    : empty;

  const recordTags = new Map<string, { tagId: string; name: string }[]>();
  if (modules.tags && records.rows.length > 0) {
    const links = await rowsIn(
      access,
      CRM_MODELS.activityRecordTag,
      "activityId",
      records.rows.map((row) => row.id),
      false,
    );
    const named = await tagNames(links.map((link) => String(link.tagId)));
    for (const link of links) {
      const tag = named.get(String(link.tagId));
      if (!tag) continue;
      const list = recordTags.get(String(link.activityId)) ?? [];
      list.push({ tagId: tag.id, name: String(tag.name) });
      recordTags.set(String(link.activityId), list);
    }
  }

  const events = access.options.webhooks
    ? await webhookSections(access, stored.id, max)
    : {
        webhookEvents: [],
        erasedEvents: [],
        erasedEventCount: 0,
        liveTruncated: false,
        erasedTruncated: false,
      };

  const sections: CrmContactExport["sections"] = {
    notes: { count: notes.rows.length, truncated: notes.truncated },
    timeline: { count: timeline.rows.length, truncated: timeline.truncated },
    activityRecords: { count: records.rows.length, truncated: records.truncated },
    webhookEvents: { count: events.webhookEvents.length, truncated: events.liveTruncated },
    erasedEvents: { count: events.erasedEvents.length, truncated: events.erasedTruncated },
  };
  return {
    format: CRM_CONTACT_EXPORT_FORMAT,
    version: CRM_CONTACT_EXPORT_VERSION,
    exportedAt,
    scopeId: access.scopeId,
    complete: Object.values(sections).every((s) => !s.truncated),
    limits: { maxRecords: max },
    contact,
    company,
    tags,
    deals,
    notes: notes.rows,
    timeline: timeline.rows,
    activityRecords: records.rows.map((row) => ({
      ...row,
      tags: (recordTags.get(row.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
    })),
    webhookEvents: events.webhookEvents,
    erasedEventCount: events.erasedEventCount,
    erasedEvents: events.erasedEvents,
    sections,
  };
}

/** See the module comment. Throws `404 CONTACT_NOT_FOUND` or `500 CONTACT_EXPORT_FAILED`. */
export async function exportContactData(
  access: CrmAccess,
  data: { contactId: string; maxRecords?: number | undefined },
): Promise<CrmContactExport> {
  try {
    return await buildExport(access, data);
  } catch (error) {
    if (error instanceof APIError) throw error;
    // Never the content, the database message or the contact id.
    const name = error instanceof Error ? error.name : typeof error;
    access.logger?.error?.(`[crm] contacts: export failed (${name})`);
    throw APIError.from("INTERNAL_SERVER_ERROR", CRM_ERROR_CODES.CONTACT_EXPORT_FAILED);
  }
}
