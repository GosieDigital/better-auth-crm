import { type CrmAccess, crmScopeWhere, findCrmRecord } from "../../core/access";
import { type CrmPage, crmListWhere, findCrmPage } from "../../core/listing";
import { CRM_MODELS } from "../../core/schema";
import type { CrmActivity } from "./types";
import { TIMELINE_SUBJECT_FIELDS } from "./validation";

/**
 * Timeline read path (ADR 0028): the system timeline entries (`crmActivity`)
 * that the CRM writes through `recordActivity`, read back for one subject
 * record.
 *
 * Authorization is `<entity>:read` on the subject (roadmap decision D2): the
 * timeline is part of the record's own history. Built-in entries hold ids,
 * stage ids and field names, never field values. There is no separate
 * timeline action and no list grant, because the query is always confined to
 * one record the caller may read.
 */

export interface ListTimelineData {
  contactId?: string | undefined;
  companyId?: string | undefined;
  dealId?: string | undefined;
  type?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

type SubjectField = (typeof TIMELINE_SUBJECT_FIELDS)[number];

/** Each subject field: the entity it addresses and the read action it needs. */
const SUBJECTS: {
  [F in SubjectField]: {
    type: "contact" | "company" | "deal";
    action: "contact:read" | "company:read" | "deal:read";
  };
} = {
  contactId: { type: "contact", action: "contact:read" },
  companyId: { type: "company", action: "company:read" },
  dealId: { type: "deal", action: "deal:read" },
};

/**
 * Lists one subject's timeline entries, newest first (`occurredAt`
 * descending), optionally filtered by `type`.
 *
 * - The subject is loaded within the access's scope and authorized with
 *   `<entity>:read`. A missing, other-scope or denied subject, and a subject
 *   whose module is disabled, are all `404 <ENTITY>_NOT_FOUND`, as for
 *   `crmGet<Entity>`.
 * - Entries are read with `scopeId = scope AND <subject>Id = id`, so entries
 *   of other records or scopes cannot appear. The result is re-checked
 *   against both (defense in depth).
 * - Pagination uses the shared cursor (`findCrmPage`), so its ordering
 *   guarantees are those of every other CRM list.
 */
export async function listTimeline(
  access: CrmAccess,
  data: ListTimelineData,
): Promise<CrmPage<CrmActivity>> {
  const given = TIMELINE_SUBJECT_FIELDS.filter((field) => data[field] !== undefined);
  const field = given[0];
  const id = field ? data[field] : undefined;
  // The input schema guarantees exactly one subject; re-checked so a call
  // that bypassed it can never read an unconstrained timeline.
  if (given.length !== 1 || !field || id === undefined) {
    throw new Error("listTimeline: exactly one subject is required");
  }
  const subject = SUBJECTS[field];
  const record = await findCrmRecord(access, { type: subject.type, id, action: subject.action });

  const page = await findCrmPage<CrmActivity>(access.adapter, {
    model: CRM_MODELS.activity,
    where: crmListWhere(crmScopeWhere(access), { [field]: record.id, type: data.type }),
    sortBy: { field: "occurredAt", direction: "desc" },
    limit: data.limit,
    cursor: data.cursor,
  });
  // Defense in depth: never return an entry of another scope or record, even
  // if an adapter ignored a clause.
  if (page.items.some((entry) => entry.scopeId !== access.scopeId || entry[field] !== record.id)) {
    throw new Error("listTimeline: adapter returned an entry outside the subject");
  }
  return page;
}
