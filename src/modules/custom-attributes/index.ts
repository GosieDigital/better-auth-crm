import { defineCrmModule } from "../../core/module";
import { SUBJECT_MODULES } from "../../core/schema";
import { customAttributeSchema } from "./schema";

/**
 * Custom attributes (ADR 0033): runtime-defined, typed fields on contacts,
 * companies and deals, per scope. Definitions in `crmAttributeDefinition`
 * (`crmCreateAttribute` …), values in `crmAttributeValue`, written and read
 * through the records' own endpoints (`attributes`). Enabled with
 * `customAttributes: true`. See docs/architecture/custom-attributes.md.
 */
export const customAttributesModule = defineCrmModule({
  id: "customAttributes",
  status: "available",
  requiresAnyOf: SUBJECT_MODULES,
  schema: customAttributeSchema,
});

export type {
  CreateAttributeInput,
  CrmAttributeDefinition,
  CrmAttributeEntity,
  CrmAttributeRegistry,
  CrmAttributesInput,
  CrmAttributesOf,
  CrmAttributeType,
  CrmAttributeValue,
  ListAttributesInput,
  UpdateAttributeInput,
} from "./types";
