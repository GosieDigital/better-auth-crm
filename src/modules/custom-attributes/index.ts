import { defineCrmModule } from "../../core/module";

/**
 * Custom attributes — **planned**. No schema is contributed until the storage
 * decision (ADR 0008) is accepted. Enabling the module throws.
 */
export const customAttributesModule = defineCrmModule({
  id: "customAttributes",
  status: "planned",
  requiresAnyOf: ["contacts", "accounts"],
});

export type { CrmAttributeDefinition, CrmAttributeEntity, CrmAttributeType } from "./types";
