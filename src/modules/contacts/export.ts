import { APIError } from "better-auth/api";
import type { Where } from "better-auth/types";
import { type CrmAccess, crmScopeWhere } from "../../core/access";
import { CRM_ERROR_CODES } from "../../core/errors";
import { findCrmPage } from "../../core/listing";
import { CRM_MODELS } from "../../core/schema";
import { attachRecordAttributes } from "../custom-attributes/service";
import type { StoredContact } from "./service";

/**
 * IMP-06 (R-05, LEG-002, DSR-01/02; legal §15 Q-L-02, §16 AQ-06, M-1, M-6):
 * the server-only export of the data the CRM holds about one contact.
 *
 * WORK IN PROGRESS: the `webhookEvents` section waits for Legal (IMP-06
 * Q1–Q9); this file holds the sections that do not depend on the answers.
 */

/** Default of `maxRecords` per list section (M-6). PROVISIONAL: Legal IMP-06 Q1/Q2. */
export const CRM_EXPORT_MAX_RECORDS_DEFAULT = 10_000;

const PAGE = 100;

type Row = Record<string, unknown> & { id: string };

/** How much of one list section the export holds. */
export interface CrmExportSection {
  count: number;
  truncated: boolean;
}

export interface CrmContactExportSections {
  contact: StoredContact;
  tags: { tagId: string; name: string }[];
  deals: { dealId: string; role: string | null }[];
  notes: Row[];
  timeline: Row[];
  activityRecords: (Row & { tags: { tagId: string; name: string }[] })[];
  sections: Record<"notes" | "timeline" | "activityRecords", CrmExportSection>;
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
 * and whether more exist. Never more than `max + 1` rows are read.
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

/** Rows of a scope-less join table, read in chunks of ids. */
async function joinRows(
  access: CrmAccess,
  model: string,
  field: string,
  ids: readonly string[],
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += PAGE) {
    const chunk = ids.slice(i, i + PAGE);
    rows.push(
      ...(await access.adapter.findMany<Row>({
        model,
        where: [{ field, value: chunk, operator: "in" }],
        limit: Number.MAX_SAFE_INTEGER,
      })),
    );
  }
  return rows;
}

/** Rows of a scoped table by id, only those of the access's scope. */
async function scopedById(access: CrmAccess, model: string, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  const rows: Row[] = [];
  for (let i = 0; i < unique.length; i += PAGE) {
    const chunk = unique.slice(i, i + PAGE);
    const found = await access.adapter.findMany<Row>({
      model,
      where: [{ field: "id", value: chunk, operator: "in" }, ...crmScopeWhere(access)],
      limit: Number.MAX_SAFE_INTEGER,
    });
    rows.push(...found.filter((row) => row.scopeId === access.scopeId));
  }
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * The sections of the export that hold the CRM's own records about the
 * contact. Every read is limited to the access's scope; join tables (which
 * carry no `scopeId`) are read by the contact's or its records' ids only
 * after those passed the scope check, and the rows they point to are read
 * with the scope again.
 */
export async function exportContactSections(
  access: CrmAccess,
  data: { contactId: string; maxRecords?: number | undefined },
): Promise<CrmContactExportSections> {
  const max = data.maxRecords ?? CRM_EXPORT_MAX_RECORDS_DEFAULT;
  const modules = access.options.modules;
  const stored = await loadContact(access, data.contactId);
  const contact = await attachRecordAttributes(access, "contact", stored);
  const byContact: Where[] = [{ field: "contactId", value: stored.id }];

  const tagNames = async (tagIds: readonly string[]) => scopedById(access, CRM_MODELS.tag, tagIds);

  let tags: CrmContactExportSections["tags"] = [];
  if (modules.tags) {
    const links = await joinRows(access, CRM_MODELS.contactTag, "contactId", [stored.id]);
    const named = await tagNames(links.map((link) => String(link.tagId)));
    tags = links
      .map((link) => named.get(String(link.tagId)))
      .filter((tag): tag is Row => tag !== undefined)
      .map((tag) => ({ tagId: tag.id, name: String(tag.name) }));
  }

  let deals: CrmContactExportSections["deals"] = [];
  if (modules.deals) {
    const links = await joinRows(access, CRM_MODELS.dealContact, "contactId", [stored.id]);
    const inScope = await scopedById(
      access,
      CRM_MODELS.deal,
      links.map((link) => String(link.dealId)),
    );
    // Only the link: never the deal's content (30 §5).
    deals = links
      .filter((link) => inScope.has(String(link.dealId)))
      .map((link) => ({
        dealId: String(link.dealId),
        role: (link.role as string | null | undefined) ?? null,
      }));
  }

  const empty = { rows: [] as Row[], truncated: false };
  const notes = modules.notes ? await section(access, CRM_MODELS.note, byContact, max) : empty;
  const timeline = modules.activities
    ? await section(access, CRM_MODELS.activity, byContact, max)
    : empty;
  const records = modules.activities
    ? await section(access, CRM_MODELS.activityRecord, byContact, max)
    : empty;

  let recordTags = new Map<string, { tagId: string; name: string }[]>();
  if (modules.tags && records.rows.length > 0) {
    const links = await joinRows(
      access,
      CRM_MODELS.activityRecordTag,
      "activityId",
      records.rows.map((row) => row.id),
    );
    const named = await tagNames(links.map((link) => String(link.tagId)));
    recordTags = new Map();
    for (const link of links) {
      const tag = named.get(String(link.tagId));
      if (!tag) continue;
      const list = recordTags.get(String(link.activityId)) ?? [];
      list.push({ tagId: tag.id, name: String(tag.name) });
      recordTags.set(String(link.activityId), list);
    }
  }

  const info = (s: { rows: Row[]; truncated: boolean }) => ({
    count: s.rows.length,
    truncated: s.truncated,
  });
  return {
    contact,
    tags,
    deals,
    notes: notes.rows,
    timeline: timeline.rows,
    activityRecords: records.rows.map((row) => ({ ...row, tags: recordTags.get(row.id) ?? [] })),
    sections: {
      notes: info(notes),
      timeline: info(timeline),
      activityRecords: info(records),
    },
  };
}
