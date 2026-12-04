import type { Where } from "better-auth/types";
import type { CrmEntityType } from "../permissions/authorize";
import type { CrmModuleId } from "./module";

/**
 * Policy list constraints (ADR 0025): what an `authorize` policy may return
 * for a `<entity>:list` action instead of `true`, to restrict a list to the
 * records the caller may read.
 *
 * ```ts
 * if (action === "deal:list") return { where: { ownerUserId: session.user.id } };
 * ```
 *
 * A constraint can only **narrow** a list: its clauses are AND-ed with the
 * server-resolved scope and with the client's filters. It is never read from
 * the request. Anything malformed fails closed (`INVALID_LIST_CONSTRAINT`).
 */
export interface CrmListConstraint {
  /**
   * Field → value (equality) or non-empty list of values (membership). All
   * entries must hold (AND). An empty list matches no record. Only the
   * fields in `CRM_LIST_CONSTRAINT_FIELDS` for the listed entity are allowed.
   */
  where: Readonly<Record<string, string | readonly string[]>>;
}

/** Maximum number of values in one membership (`[...]`) constraint entry. */
export const CRM_LIST_CONSTRAINT_MAX_VALUES = 1000;

type ConstraintField = { field: string; module?: CrmModuleId };

/**
 * Fields a constraint may use, per listed entity: identity, ownership and
 * relationship columns — the attributes record-level policies are written
 * against. A field of a disabled module is accepted and matches nothing (no
 * record can have such a reference), like the corresponding list filters.
 */
export const CRM_LIST_CONSTRAINT_FIELDS: {
  readonly [T in CrmEntityType]: readonly ConstraintField[];
} = {
  contact: [
    { field: "id" },
    { field: "ownerUserId" },
    { field: "linkedUserId" },
    { field: "companyId", module: "companies" },
  ],
  company: [{ field: "id" }, { field: "ownerUserId" }],
  deal: [
    { field: "id" },
    { field: "ownerUserId" },
    { field: "pipeline" },
    { field: "companyId", module: "companies" },
  ],
  activity: [
    { field: "id" },
    { field: "ownerUserId" },
    { field: "type" },
    { field: "contactId", module: "contacts" },
    { field: "companyId", module: "companies" },
    { field: "dealId", module: "deals" },
  ],
  note: [
    { field: "id" },
    { field: "authorUserId" },
    { field: "contactId", module: "contacts" },
    { field: "companyId", module: "companies" },
    { field: "dealId", module: "deals" },
  ],
  tag: [{ field: "id" }],
  attribute: [{ field: "id" }, { field: "entityType" }],
  segment: [{ field: "id" }, { field: "entityType" }, { field: "createdByUserId" }],
  webhook: [{ field: "id" }, { field: "createdByUserId" }],
};

/** Result of interpreting a policy's answer to a list action. */
export type CrmParsedListConstraint =
  | { kind: "denied" }
  | { kind: "invalid"; reason: string }
  | { kind: "granted"; where: Where[]; matchesNothing: boolean };

const MAX_VALUE_LENGTH = 255;

function isValue(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_VALUE_LENGTH;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Interprets a policy's answer to `<type>:list`. Pure.
 *
 * - `true` → granted, unrestricted.
 * - an object with a `where` key → a constraint: validated strictly; any
 *   deviation is `invalid` (the caller fails closed with a server error, as
 *   this is a policy bug, not a client error).
 * - anything else → denied (the secure default: only an explicit grant allows).
 */
export function parseCrmListConstraint(
  type: CrmEntityType,
  modules: Readonly<Record<CrmModuleId, boolean>>,
  answer: unknown,
): CrmParsedListConstraint {
  if (answer === true) return { kind: "granted", where: [], matchesNothing: false };
  if (!isPlainObject(answer) || !("where" in answer)) return { kind: "denied" };

  const keys = Object.keys(answer);
  if (keys.length !== 1) return { kind: "invalid", reason: `unexpected keys: ${keys.join(", ")}` };
  const where = answer.where;
  if (!isPlainObject(where)) return { kind: "invalid", reason: "`where` must be a plain object" };

  const allowed = new Map(CRM_LIST_CONSTRAINT_FIELDS[type].map((entry) => [entry.field, entry]));
  const clauses: Where[] = [];
  let matchesNothing = false;
  for (const [field, value] of Object.entries(where)) {
    const entry = allowed.get(field);
    if (!entry) return { kind: "invalid", reason: `"${field}" cannot constrain ${type} lists` };
    if (Array.isArray(value)) {
      if (value.length > CRM_LIST_CONSTRAINT_MAX_VALUES) {
        return {
          kind: "invalid",
          reason: `"${field}" has more than ${CRM_LIST_CONSTRAINT_MAX_VALUES} values`,
        };
      }
      if (!value.every(isValue)) {
        return { kind: "invalid", reason: `"${field}" must contain non-empty strings` };
      }
      const values = [...new Set(value)];
      if (values.length === 0) matchesNothing = true;
      else clauses.push({ field, operator: "in", value: values, connector: "AND" });
    } else if (isValue(value)) {
      clauses.push({ field, operator: "eq", value, connector: "AND" });
    } else {
      return { kind: "invalid", reason: `"${field}" must be a non-empty string or a string list` };
    }
    if (entry.module && !modules[entry.module]) matchesNothing = true;
  }
  return { kind: "granted", where: clauses, matchesNothing };
}
