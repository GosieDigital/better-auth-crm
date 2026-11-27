import { defineCrmModule } from "../../core/module";
import { accountSchema } from "./schema";

/**
 * Accounts module — schema foundation only (no endpoints yet). Accounts are
 * independent CRM entities, so the module has no Better Auth plugin
 * dependency.
 */
export const accountsModule = defineCrmModule({
  id: "accounts",
  status: "available",
  schema: accountSchema,
});

export type { CrmAccount } from "./types";
