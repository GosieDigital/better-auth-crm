import type { CrmModuleDefinition, CrmModuleId } from "../core/module";
import { activitiesModule } from "./activities";
import { companiesModule } from "./companies";
import { contactsModule } from "./contacts";
import { customAttributesModule } from "./custom-attributes";
import { dealsModule } from "./deals";
import { notesModule } from "./notes";
import { segmentsModule } from "./segments";
import { tagsModule } from "./tags";
import { webhooksModule } from "./webhooks";

/**
 * Static registry of all CRM modules. The mapped type guarantees that every
 * `CrmModuleId` has exactly one definition with a matching `id`.
 */
export const CRM_MODULES = {
  contacts: contactsModule,
  companies: companiesModule,
  deals: dealsModule,
  activities: activitiesModule,
  notes: notesModule,
  tags: tagsModule,
  customAttributes: customAttributesModule,
  segments: segmentsModule,
  webhooks: webhooksModule,
} as const satisfies { [K in CrmModuleId]: CrmModuleDefinition & { id: K } };
