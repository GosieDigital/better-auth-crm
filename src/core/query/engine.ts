import { APIError } from "better-auth/api";
import type { Where } from "better-auth/types";
import { loadAttributeDefinitions } from "../../modules/custom-attributes/service";
import type { CrmAttributeDefinition } from "../../modules/custom-attributes/types";
import {
  authorizeCrmList,
  type CrmAccess,
  type CrmEntityRecords,
  type CrmListGrant,
  crmScopeWhere,
  findCrmScopedPage,
} from "../access";
import { CRM_ERROR_CODES } from "../errors";
import type { CrmPage, CrmSortBy } from "../listing";
import type { ResolvedCrmOptions } from "../options";
import { CRM_MODELS } from "../schema";
import {
  CRM_QUERY_LIMITS,
  type CrmQueryCondition,
  type CrmQueryFilter,
  type CrmQueryInput,
  type CrmQueryOperator,
} from "./types";

/**
 * Query execution (ADR 0033 › Query model).
 *
 * 1. `<entity>:list` is authorized first, exactly as for the entity's list
 *    endpoint, and the policy's list constraint applies.
 * 2. The filter is resolved: every field must be a standard field of the
 *    record type or a custom attribute of the scope, every operator must suit
 *    the field's type, and every value must have that type.
 * 3. Top-level AND conditions on standard fields become AND clauses of the
 *    final page query. Everything else (attribute conditions, `or` groups) is
 *    evaluated to a bounded set of record ids, one indexed query per
 *    condition, and the page query is narrowed with `id in (…)` /
 *    `id not_in (…)`.
 * 4. The page is read with `findCrmScopedPage`: the scope clause, the list
 *    constraint and the per-record `<entity>:read` check apply unchanged.
 *
 * Only AND clauses ever reach the adapter. Adapters may combine mixed
 * AND/OR clause lists differently, so OR is always evaluated here, and no
 * adapter's connector semantics can widen the scope.
 */

export type CrmQueryEntity = "contact" | "company" | "deal";

type FieldType = "string" | "id" | "enum" | "number" | "date" | "boolean" | "multiEnum";

interface FieldSpec {
  type: FieldType;
  /** Allowed values of an `enum` (standard enums and attribute options). */
  values?: readonly string[];
  /** Sort type, for fields a query can sort by (required columns only). */
  sort?: "date" | "string";
}

const OPERATORS: Record<FieldType, readonly CrmQueryOperator[]> = {
  string: ["eq", "neq", "in", "notIn", "contains", "startsWith", "endsWith", "isNull", "isNotNull"],
  id: ["eq", "neq", "in", "notIn", "isNull", "isNotNull"],
  enum: ["eq", "neq", "in", "notIn", "isNull", "isNotNull"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "in", "notIn", "isNull", "isNotNull"],
  date: ["eq", "neq", "gt", "gte", "lt", "lte", "isNull", "isNotNull"],
  boolean: ["eq", "neq", "isNull", "isNotNull"],
  multiEnum: ["in", "isNull", "isNotNull"],
};

const ENTITY_MODEL: Record<CrmQueryEntity, string> = {
  contact: CRM_MODELS.contact,
  company: CRM_MODELS.company,
  deal: CRM_MODELS.deal,
};

const VALUE_FIELD: Record<CrmQueryEntity, string> = {
  contact: "contactId",
  company: "companyId",
  deal: "dealId",
};

/** The standard fields a query can use, per record type and configuration. */
export function crmQueryFields(
  options: ResolvedCrmOptions,
  entity: CrmQueryEntity,
): Map<string, FieldSpec> {
  const fields = new Map<string, FieldSpec>([
    ["id", { type: "id" }],
    ["createdAt", { type: "date", sort: "date" }],
    ["updatedAt", { type: "date", sort: "date" }],
    ["ownerUserId", { type: "id" }],
  ]);
  const stageOf = (key: string) => options.lifecycle.models[key]?.stageIds;
  if (entity === "contact") {
    for (const field of ["firstName", "lastName", "email", "phone", "jobTitle"]) {
      fields.set(field, { type: "string" });
    }
    fields.set("linkedUserId", { type: "id" });
    if (options.modules.companies) fields.set("companyId", { type: "id" });
    const stages = stageOf("contact");
    if (stages) fields.set("lifecycleStage", { type: "enum", values: stages });
  } else if (entity === "company") {
    fields.set("name", { type: "string", sort: "string" });
    for (const field of ["domain", "industry", "website", "phone"]) {
      fields.set(field, { type: "string" });
    }
    const stages = stageOf("company");
    if (stages) fields.set("lifecycleStage", { type: "enum", values: stages });
  } else {
    fields.set("name", { type: "string", sort: "string" });
    fields.set("currency", { type: "string" });
    fields.set("amount", { type: "number" });
    fields.set("expectedCloseDate", { type: "date" });
    fields.set("closedAt", { type: "date" });
    fields.set("status", { type: "enum", values: ["open", "won", "lost"] });
    const pipelines = options.lifecycle.pipelines;
    fields.set("pipeline", { type: "enum", values: pipelines });
    const stages = [...new Set(pipelines.flatMap((key) => stageOf(key) ?? []))];
    fields.set("stage", { type: "enum", values: stages });
    if (options.modules.companies) fields.set("companyId", { type: "id" });
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

function invalid(message: string): APIError {
  return APIError.from("BAD_REQUEST", {
    code: CRM_ERROR_CODES.INVALID_QUERY.code,
    message: `${CRM_ERROR_CODES.INVALID_QUERY.message}: ${message}`,
  });
}

function tooBroad(): APIError {
  return APIError.from("BAD_REQUEST", CRM_ERROR_CODES.QUERY_TOO_BROAD);
}

type Value = string | number | boolean | Date;

type Resolved =
  | { kind: "standard"; field: string; op: CrmQueryOperator; value: Value | Value[] | undefined }
  | {
      kind: "attribute";
      definition: CrmAttributeDefinition;
      op: CrmQueryOperator;
      value: Value | Value[] | undefined;
    }
  | { kind: "and"; members: Resolved[] }
  | { kind: "or"; members: Resolved[] };

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** Characters SQL `LIKE` treats as wildcards or escapes; the adapter does not escape them. */
const PATTERN_CHARACTERS = /[%_\\]/;

function parseOne(spec: FieldSpec, op: CrmQueryOperator, raw: unknown, field: string): Value {
  const bad = (expected: string) => invalid(`"${field}" expects ${expected}`);
  switch (spec.type) {
    case "string":
    case "id": {
      if (typeof raw !== "string" || raw.length === 0) throw bad("a non-empty string");
      if (["contains", "startsWith", "endsWith"].includes(op) && PATTERN_CHARACTERS.test(raw)) {
        throw invalid(`pattern values must not contain %, _ or \\ ("${field}")`);
      }
      return raw;
    }
    case "enum":
    case "multiEnum": {
      if (typeof raw !== "string" || !(spec.values ?? []).includes(raw)) {
        throw bad(`one of: ${(spec.values ?? []).join(", ")}`);
      }
      return raw;
    }
    case "number":
      if (typeof raw !== "number" || !Number.isFinite(raw)) throw bad("a finite number");
      return raw;
    case "boolean":
      if (typeof raw !== "boolean") throw bad("a boolean");
      return raw;
    case "date": {
      const date =
        raw instanceof Date
          ? raw
          : typeof raw === "string" && ISO_DATE_TIME.test(raw)
            ? new Date(raw)
            : null;
      if (!date || Number.isNaN(date.getTime())) throw bad("an ISO 8601 date-time");
      return date;
    }
    default:
      throw bad("a supported value");
  }
}

function parseValue(spec: FieldSpec, condition: CrmQueryCondition): Value | Value[] | undefined {
  const { op, value, field } = condition;
  if (op === "isNull" || op === "isNotNull") {
    if (value !== undefined) throw invalid(`"${op}" takes no value ("${field}")`);
    return undefined;
  }
  if (op === "in" || op === "notIn") {
    if (!Array.isArray(value) || value.length === 0) {
      throw invalid(`"${op}" expects a non-empty list ("${field}")`);
    }
    return [...new Set(value.map((one) => parseOne(spec, op, one, field)))];
  }
  if (value === undefined || Array.isArray(value)) {
    throw invalid(`"${op}" expects a single value ("${field}")`);
  }
  return parseOne(spec, op, value, field);
}

const ATTRIBUTE_FIELD = /^attributes\.([a-z][a-z0-9_]{0,62})$/;

function attributeSpec(definition: CrmAttributeDefinition): FieldSpec {
  switch (definition.type) {
    case "enum":
      return { type: "enum", values: definition.options ?? [] };
    case "multiEnum":
      return { type: "multiEnum", values: definition.options ?? [] };
    default:
      return { type: definition.type };
  }
}

/** Resolves a filter against the record type's fields and the scope's attributes. */
function resolveFilter(
  filter: CrmQueryFilter,
  fields: Map<string, FieldSpec>,
  attributes: Map<string, CrmAttributeDefinition> | null,
): Resolved {
  let conditions = 0;
  const visit = (node: CrmQueryFilter, depth: number): Resolved => {
    if (depth > CRM_QUERY_LIMITS.maxDepth) {
      throw invalid(`groups nest at most ${CRM_QUERY_LIMITS.maxDepth} levels`);
    }
    if ("and" in node) return { kind: "and", members: node.and.map((m) => visit(m, depth + 1)) };
    if ("or" in node) return { kind: "or", members: node.or.map((m) => visit(m, depth + 1)) };
    conditions += 1;
    if (conditions > CRM_QUERY_LIMITS.maxConditions) {
      throw invalid(`at most ${CRM_QUERY_LIMITS.maxConditions} conditions`);
    }
    const attributeKey = node.field.match(ATTRIBUTE_FIELD)?.[1];
    if (attributeKey !== undefined) {
      const definition = attributes?.get(attributeKey);
      if (!definition) throw invalid(`unknown field "${node.field}"`);
      const spec = attributeSpec(definition);
      if (!OPERATORS[spec.type].includes(node.op)) {
        throw invalid(`"${node.op}" does not apply to "${node.field}" (${definition.type})`);
      }
      return { kind: "attribute", definition, op: node.op, value: parseValue(spec, node) };
    }
    const spec = fields.get(node.field);
    if (!spec) throw invalid(`unknown field "${node.field}"`);
    if (!OPERATORS[spec.type].includes(node.op)) {
      throw invalid(`"${node.op}" does not apply to "${node.field}" (${spec.type})`);
    }
    return { kind: "standard", field: node.field, op: node.op, value: parseValue(spec, node) };
  };
  return visit(filter, 1);
}

// ---------------------------------------------------------------------------
// Compilation
// ---------------------------------------------------------------------------

const AND = "AND" as const;

/**
 * AND clauses for one comparison on `field`. Every comparison except
 * `isNull` first requires a value (`ne null`): SQL already excludes NULL from
 * `<>`, `<`, `NOT IN` and `LIKE`, but MongoDB's `$ne` / `$nin` and the
 * memory adapter's `<` match missing values. Missing values never match a
 * comparison, on every adapter. The guard comes first, because the memory
 * adapter evaluates clauses in order and its pattern operators fail on null.
 */
function comparisonClauses(field: string, op: CrmQueryOperator, value: unknown): Where[] {
  const notNull: Where = { field, operator: "ne", value: null, connector: AND };
  const clause = (operator: Where["operator"]): Where => ({
    field,
    operator,
    value: value as Where["value"],
    connector: AND,
  });
  switch (op) {
    case "eq":
      return [notNull, clause("eq")];
    case "neq":
      return [notNull, clause("ne")];
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return [notNull, clause(op)];
    case "in":
      return [notNull, clause("in")];
    case "notIn":
      return [notNull, clause("not_in")];
    case "contains":
      return [notNull, clause("contains")];
    case "startsWith":
      return [notNull, clause("starts_with")];
    case "endsWith":
      return [notNull, clause("ends_with")];
    case "isNull":
      return [{ field, operator: "eq", value: null, connector: AND }];
    case "isNotNull":
      return [notNull];
    default:
      throw new Error(`crm query: unhandled operator ${String(op)}`);
  }
}

/** The value column of an attribute type. */
function valueColumn(definition: CrmAttributeDefinition): string {
  switch (definition.type) {
    case "number":
      return "valueNumber";
    case "boolean":
      return "valueBoolean";
    case "date":
      return "valueDate";
    default:
      return "valueString";
  }
}

/** Evaluation context of one query: scope, grant and bounded id sets. */
interface Context {
  access: CrmAccess;
  entity: CrmQueryEntity;
  grant: CrmListGrant<CrmQueryEntity>;
  /** Records the caller may list, when the grant is restricted (computed once). */
  allowed?: Promise<string[]>;
}

async function ids(rows: Promise<Record<string, unknown>[]>, field: string): Promise<Set<string>> {
  const found = await rows;
  if (found.length > CRM_QUERY_LIMITS.maxMatches) throw tooBroad();
  return new Set(found.map((row) => String(row[field])));
}

/**
 * Better Auth's memory adapter evaluates every clause of a `where` (no
 * short-circuit) and calls `startsWith` / `endsWith` on the stored value, so
 * a record without the field throws even behind a `ne null` guard. On that
 * adapter, which reads whole tables anyway, these two operators on standard
 * fields are evaluated here instead.
 */
function evaluatedInMemory(context: Context, node: Resolved): boolean {
  return (
    context.access.adapter.id === "memory" &&
    node.kind === "standard" &&
    (node.op === "startsWith" || node.op === "endsWith")
  );
}

async function memoryPatternIds(
  context: Context,
  node: Extract<Resolved, { kind: "standard" }>,
): Promise<Set<string>> {
  const { access, entity, grant } = context;
  const rows = await access.adapter.findMany<Record<string, unknown>>({
    model: ENTITY_MODEL[entity],
    where: [...crmScopeWhere(access), ...grant.where],
    limit: Number.MAX_SAFE_INTEGER,
  });
  const value = node.value as string;
  const matches = rows.filter((row) => {
    const stored = row[node.field];
    if (typeof stored !== "string") return false;
    return node.op === "startsWith" ? stored.startsWith(value) : stored.endsWith(value);
  });
  return ids(Promise.resolve(matches), "id");
}

/** Ids of records of the scope (and the grant) that match standard AND clauses. */
function recordIds(context: Context, where: Where[]): Promise<Set<string>> {
  const { access, entity, grant } = context;
  return ids(
    access.adapter.findMany<Record<string, unknown>>({
      model: ENTITY_MODEL[entity],
      where: [...crmScopeWhere(access), ...grant.where, ...where],
      limit: CRM_QUERY_LIMITS.maxMatches + 1,
    }),
    "id",
  );
}

/**
 * The records a restricted list grant allows, so attribute conditions never
 * evaluate (or count) records the caller may not list: `QUERY_TOO_BROAD`
 * must not reveal how many hidden records match.
 */
function allowedRecords(context: Context): Promise<string[]> | undefined {
  if (context.grant.where.length === 0) return undefined;
  context.allowed ??= recordIds(context, []).then((set) => [...set]);
  return context.allowed;
}

/** Ids of records with a value of `definition` matching the condition (any value without one). */
async function attributeIds(
  context: Context,
  definition: CrmAttributeDefinition,
  op: CrmQueryOperator,
  value: Value | Value[] | undefined,
): Promise<Set<string>> {
  const { access, entity } = context;
  const field = VALUE_FIELD[entity];
  const allowed = await allowedRecords(context);
  if (allowed && allowed.length === 0) return new Set();
  const column = valueColumn(definition);
  const where: Where[] = [
    ...crmScopeWhere(access),
    { field: "definitionId", value: definition.id, connector: AND },
    ...(allowed ? [{ field, operator: "in", value: allowed, connector: AND } as Where] : []),
    ...(op === "isNotNull" || op === "isNull" ? [] : comparisonClauses(column, op, value)),
  ];
  return ids(
    access.adapter.findMany<Record<string, unknown>>({
      model: CRM_MODELS.attributeValue,
      where,
      limit: CRM_QUERY_LIMITS.maxMatches + 1,
    }),
    field,
  );
}

function intersect(sets: Set<string>[]): Set<string> {
  const [first, ...rest] = [...sets].sort((a, b) => a.size - b.size);
  if (!first) return new Set();
  return new Set([...first].filter((id) => rest.every((set) => set.has(id))));
}

/** Evaluates a node to the set of record ids it matches (bounded). */
async function evaluate(context: Context, node: Resolved): Promise<Set<string>> {
  if (evaluatedInMemory(context, node) && node.kind === "standard") {
    return memoryPatternIds(context, node);
  }
  switch (node.kind) {
    case "standard":
      return recordIds(context, comparisonClauses(node.field, node.op, node.value));
    case "attribute":
      if (node.op === "isNull") {
        throw invalid(
          `"isNull" on "attributes.${node.definition.key}" is only supported at the top level of a filter`,
        );
      }
      return attributeIds(context, node.definition, node.op, node.value);
    case "and": {
      // Standard members of one group are one query; the rest is intersected.
      const pushable = (m: Resolved) => m.kind === "standard" && !evaluatedInMemory(context, m);
      const standard = node.members.filter(pushable);
      const others = node.members.filter((m) => !pushable(m));
      const sets: Set<string>[] = [];
      if (standard.length > 0) {
        sets.push(
          await recordIds(
            context,
            standard.flatMap((m) =>
              m.kind === "standard" ? comparisonClauses(m.field, m.op, m.value) : [],
            ),
          ),
        );
      }
      for (const member of others) {
        if (sets.some((set) => set.size === 0)) break;
        sets.push(await evaluate(context, member));
      }
      return intersect(sets);
    }
    case "or": {
      const union = new Set<string>();
      for (const member of node.members) {
        for (const id of await evaluate(context, member)) union.add(id);
      }
      if (union.size > CRM_QUERY_LIMITS.maxMatches) throw tooBroad();
      return union;
    }
    default:
      throw new Error("crm query: unhandled node");
  }
}

/** Top-level AND members, with nested `and` groups flattened into them. */
function conjuncts(node: Resolved | undefined): Resolved[] {
  if (!node) return [];
  if (node.kind !== "and") return [node];
  return node.members.flatMap(conjuncts);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function usesAttributes(filter: CrmQueryFilter | undefined): boolean {
  if (!filter) return false;
  if ("and" in filter) return filter.and.some(usesAttributes);
  if ("or" in filter) return filter.or.some(usesAttributes);
  return filter.field.startsWith("attributes.");
}

/**
 * Validates a filter for `entity` against the configuration and the scope's
 * custom attributes, as a query would, without running it. Throws
 * `400 INVALID_QUERY`. Used to check stored filters (segments) on write.
 */
export async function validateCrmFilter(
  access: CrmAccess,
  entity: CrmQueryEntity,
  filter: CrmQueryFilter,
): Promise<void> {
  const fields = crmQueryFields(access.options, entity);
  let attributes: Map<string, CrmAttributeDefinition> | null = null;
  if (usesAttributes(filter) && access.options.modules.customAttributes) {
    const definitions = await loadAttributeDefinitions(access.adapter, access, entity);
    attributes = new Map(definitions.map((definition) => [definition.key, definition]));
  }
  resolveFilter(filter, fields, attributes);
}

/**
 * Runs a query over the records of `entity` in the access's scope and returns
 * one page, newest first unless `sortBy` says otherwise. Authorization is that
 * of the entity's list endpoint; see the module comment for the rest.
 */
export async function queryCrmRecords<E extends CrmQueryEntity>(
  access: CrmAccess,
  entity: E,
  input: CrmQueryInput,
): Promise<CrmPage<CrmEntityRecords[E]>> {
  const grant = await authorizeCrmList(access, entity);
  const fields = crmQueryFields(access.options, entity);

  let attributes: Map<string, CrmAttributeDefinition> | null = null;
  if (usesAttributes(input.filter) && access.options.modules.customAttributes) {
    const definitions = await loadAttributeDefinitions(access.adapter, access, entity);
    attributes = new Map(definitions.map((definition) => [definition.key, definition]));
  }
  const resolved = input.filter ? resolveFilter(input.filter, fields, attributes) : undefined;

  const sortField = input.sortBy?.field ?? "createdAt";
  const sortType = fields.get(sortField)?.sort;
  if (!sortType) throw invalid(`cannot sort by "${sortField}"`);
  const sortBy: CrmSortBy = {
    field: sortField,
    direction: input.sortBy?.direction ?? "desc",
    type: sortType,
  };

  if (grant.matchesNothing) return { items: [], nextCursor: null };
  const context: Context = { access, entity, grant: grant as CrmListGrant<CrmQueryEntity> };

  const where: Where[] = [];
  const include: Set<string>[] = [];
  const exclude = new Set<string>();
  for (const member of conjuncts(resolved)) {
    if (member.kind === "standard" && !evaluatedInMemory(context, member)) {
      where.push(...comparisonClauses(member.field, member.op, member.value));
    } else if (member.kind === "attribute" && member.op === "isNull") {
      // Top level: "has no value" = not among the records that have one.
      for (const id of await attributeIds(context, member.definition, "isNotNull", undefined)) {
        exclude.add(id);
      }
    } else {
      include.push(await evaluate(context, member));
    }
    if (include.some((set) => set.size === 0)) return { items: [], nextCursor: null };
  }
  if (include.length > 0) {
    const matching = intersect(include);
    // Never send an empty `in` list: some databases reject `IN ()`.
    if (matching.size === 0) return { items: [], nextCursor: null };
    where.push({ field: "id", operator: "in", value: [...matching], connector: AND });
  }
  if (exclude.size > 0) {
    where.push({ field: "id", operator: "not_in", value: [...exclude], connector: AND });
  }

  return findCrmScopedPage<E, CrmEntityRecords[E]>(access, grant, {
    where,
    sortBy,
    limit: input.limit,
    cursor: input.cursor,
  });
}
