import { createAccessControl } from "better-auth/plugins/access";

/**
 * Resources and actions governed by CRM authorization.
 *
 * Expressed in Better Auth's access-control statement format so applications
 * can build roles with the same tooling they use for the `admin` and
 * `organization` plugins:
 *
 * ```ts
 * const supportAgent = crmAccessControl.newRole({ contact: ["read"], note: ["read", "create"] });
 * ```
 *
 * `list` is separate from `read`: being allowed to read one record never
 * implies enumerating records (docs/architecture/crm-api-foundation.md).
 * `contact:assign` governs setting or clearing a contact's `ownerUserId` (the
 * CRM operator responsible for it); it is checked in addition to
 * `contact:create` / `contact:update`. `contact:link` governs linking a
 * contact to a Better Auth user (`linkedUserId`) and unlinking it; it is
 * separate because self-service policies usually key off that link.
 * `company:assign` / `deal:assign` govern setting or clearing a company's /
 * deal's `ownerUserId`, in addition to the create / update action.
 * `activity:*` governs activity records (calls, meetings, emails, tasks);
 * `activity:assign` sets or clears their `ownerUserId`. Linking an activity
 * to a contact, company or deal also needs `<entity>:read` on that record.
 * `note:*` governs notes (ADR 0030); `note:read`, `note:update` and
 * `note:delete` see the note's `authorUserId`. Adding a note also needs
 * `<entity>:read` on its contact, company or deal — for every note
 * operation, so notes are visible only where their record is — and listing
 * a record's notes needs `note:list` and `<entity>:read` on that record.
 * `tag:*` governs the scope's shared tags; `tag:assign` (checked against the
 * tag) adds or removes a tag on a record, together with `<entity>:update` on
 * that record. Listing a record's tags needs `<entity>:read` and `tag:list`;
 * listing a tag's records needs `tag:read` and `<entity>:list`; listing a
 * deal's contacts needs `deal:read` and `contact:list`, and listing a
 * contact's deals needs `contact:read` and `deal:list`. A list never returns
 * a record whose `<entity>:read` is denied: restrict lists by returning a
 * `CrmListConstraint` for `<entity>:list` (ADR 0025).
 * `attribute:*` governs custom attribute **definitions** (ADR 0033); attribute
 * values follow their record (`<entity>:update` to write, readable wherever
 * the record is). `segment:*` governs saved filters (ADR 0033); reading a
 * segment's members also needs the record type's `list` and `read`.
 * `webhook:*` governs webhooks (docs/architecture/webhooks.md): `rotate`
 * issues a new signing secret (returned once, like on `create`), `test`
 * sends a signed test request, `retry` re-queues a delivery. A webhook
 * receives every event of its scope it subscribes to, whatever the policy
 * lets its creator read — grant `webhook:create` / `webhook:update` only to
 * roles trusted with all of the scope's CRM data. Listing a webhook's
 * deliveries needs `webhook:read`.
 */
export const crmStatements = {
  contact: ["read", "list", "create", "update", "delete", "assign", "link"],
  company: ["read", "list", "create", "update", "delete", "assign"],
  deal: ["read", "list", "create", "update", "delete", "assign"],
  activity: ["read", "list", "create", "update", "delete", "assign"],
  note: ["read", "list", "create", "update", "delete"],
  tag: ["read", "list", "create", "update", "delete", "assign"],
  attribute: ["read", "list", "create", "update", "delete"],
  segment: ["read", "list", "create", "update", "delete"],
  webhook: ["read", "list", "create", "update", "delete", "rotate", "test", "retry"],
} as const;

export type CrmStatements = typeof crmStatements;
export type CrmResource = keyof CrmStatements;

/** `"<resource>:<action>"`, e.g. `"note:create"`. */
export type CrmAction = {
  [R in CrmResource]: `${R}:${CrmStatements[R][number]}`;
}[CrmResource];

export const crmAccessControl = createAccessControl(crmStatements);
