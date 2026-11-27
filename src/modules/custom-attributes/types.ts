/**
 * DRAFT types — the storage model for custom attributes is undecided
 * (see docs/adr/0008-custom-attribute-storage.md). These types describe the
 * intended *definition* contract and may change before the module ships.
 */
export type CrmAttributeType = "string" | "number" | "boolean" | "date" | "enum";

export type CrmAttributeEntity = "contact" | "company";

export interface CrmAttributeDefinition {
  id: string;
  entity: CrmAttributeEntity;
  /** Stable machine key, unique per entity. */
  key: string;
  label: string;
  type: CrmAttributeType;
  /** Allowed values when `type` is `"enum"`. */
  options?: readonly string[] | null;
  required: boolean;
  createdAt: Date;
  updatedAt: Date;
}
