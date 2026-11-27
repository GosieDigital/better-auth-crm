import { defineCrmModule } from "../../core/module";
import { accountSchema } from "./schema";

export const accountsModule = defineCrmModule({
  id: "accounts",
  status: "available",
  // Accounts reference the `organization` model owned by that plugin.
  requiresPlugins: ["organization"],
  schema: accountSchema,
});

export type { CrmAccount } from "./types";
