/**
 * Custom attributes (ADR 0033): fields that CRM users define at runtime, per
 * scope, on contacts, companies and deals — without a database migration per
 * field. Definitions live in `crmAttributeDefinition`, values in
 * `crmAttributeValue` (one typed column per value type).
 */

/** Value types an attribute can have. Fixed when the attribute is created. */
export const CRM_ATTRIBUTE_TYPES = [
  "string",
  "number",
  "boolean",
  "date",
  "enum",
  "multiEnum",
] as const;

export type CrmAttributeType = (typeof CRM_ATTRIBUTE_TYPES)[number];

/** Record types that can carry custom attributes. */
export const CRM_ATTRIBUTE_ENTITIES = ["contact", "company", "deal"] as const;

export type CrmAttributeEntity = (typeof CRM_ATTRIBUTE_ENTITIES)[number];

/** A stored attribute definition. `key`, `entityType` and `type` never change. */
export interface CrmAttributeDefinition {
  id: string;
  scopeId: string;
  entityType: CrmAttributeEntity;
  /** Stable machine key, unique per scope and record type (`^[a-z][a-z0-9_]{0,62}$`). */
  key: string;
  label: string;
  type: CrmAttributeType;
  /** Allowed values of `enum` / `multiEnum` attributes; `null` for other types. */
  options: string[] | null;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

/**
 * A stored attribute value: `string` (also `enum`), `number` (a safe
 * integer), `boolean`, `Date`, or `string[]` (`multiEnum`).
 */
export type CrmAttributeValue = string | number | boolean | Date | string[];

/**
 * Optional compile-time types for attributes whose definitions the
 * application keeps in code. Augment it per record type:
 *
 * ```ts
 * declare module "@gosiedigital/better-auth-crm" {
 *   interface CrmAttributeRegistry {
 *     contact: { industry: "saas" | "fintech"; seats: number };
 *   }
 * }
 * ```
 *
 * Types only: definitions live in the database, and the server validates
 * every value against them at runtime.
 */
// biome-ignore lint/suspicious/noEmptyInterface: augmentation target
export interface CrmAttributeRegistry {}

/** The `attributes` of a record of type `E`, typed by `CrmAttributeRegistry` where declared. */
export type CrmAttributesOf<E extends CrmAttributeEntity> = (E extends keyof CrmAttributeRegistry
  ? Partial<CrmAttributeRegistry[E]>
  : unknown) &
  Record<string, CrmAttributeValue>;

/**
 * Attribute values in a create or update: a value sets the attribute,
 * `null` (or `[]` for `multiEnum`) clears it. Over HTTP, dates are ISO 8601
 * date-time strings.
 */
export type CrmAttributesInput<E extends CrmAttributeEntity> = {
  [K in keyof CrmAttributesOf<E>]?: CrmAttributesOf<E>[K] | null;
};

export interface CreateAttributeInput {
  entityType: CrmAttributeEntity;
  key: string;
  label: string;
  type: CrmAttributeType;
  /** Required for `enum` / `multiEnum`, rejected for other types. */
  options?: string[];
}

export interface UpdateAttributeInput {
  attributeId: string;
  label?: string;
  /** Replaces the options. Removing an option still in use is `409 ATTRIBUTE_OPTION_IN_USE`. */
  options?: string[];
}

export interface ListAttributesInput {
  entityType?: CrmAttributeEntity;
  limit?: number | string;
  cursor?: string;
}
