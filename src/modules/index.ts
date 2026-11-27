import type { CrmModuleDefinition, CrmModuleId } from "../core/module";
import { accountsModule } from "./accounts";
import { activitiesModule } from "./activities";
import { contactsModule } from "./contacts";
import { customAttributesModule } from "./custom-attributes";
import { dealsModule } from "./deals";
import { notesModule } from "./notes";
import { segmentsModule } from "./segments";
import { tagsModule } from "./tags";

/**
 * Static registry of all CRM modules. The mapped type guarantees that every
 * `CrmModuleId` has exactly one definition with a matching `id`.
 */
export const CRM_MODULES = {
  contacts: contactsModule,
  accounts: accountsModule,
  deals: dealsModule,
  activities: activitiesModule,
  notes: notesModule,
  tags: tagsModule,
  customAttributes: customAttributesModule,
  segments: segmentsModule,
} as const satisfies { [K in CrmModuleId]: CrmModuleDefinition & { id: K } };
