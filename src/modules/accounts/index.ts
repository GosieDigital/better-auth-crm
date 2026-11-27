import { defineCrmModule } from "../../core/module";
import { accountSchema } from "./schema";

/**
 * Accounts module — companies and other business entities, with HTTP CRUD
 * endpoints (`crmCreateAccount` …). Accounts are independent CRM entities,
 * so the module has no Better Auth plugin dependency. See
 * docs/architecture/accounts.md.
 */
export const accountsModule = defineCrmModule({
  id: "accounts",
  status: "available",
  schema: accountSchema,
});

export type {
  CreateAccountInput,
  CrmAccount,
  CrmAccountBase,
  ListAccountsInput,
  UpdateAccountInput,
} from "./types";
