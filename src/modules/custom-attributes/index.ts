import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";

/**
 * Custom attributes — **planned**. No schema is contributed until the storage
 * decision (ADR 0008) is accepted. Enabling the module throws.
 */
export const customAttributesModule = defineCrmModule({
  id: "customAttributes",
  status: "planned",
  requiresAnyOf: SUBJECT_MODULES,
});

export type { CrmAttributeDefinition, CrmAttributeEntity, CrmAttributeType } from "./types";
