import { defineCrmModule } from "../../core/module";
import { companySchema } from "./schema";

/**
 * Companies module — companies and other business entities, with HTTP CRUD
 * endpoints (`crmCreateCompany` …). Companies are independent CRM entities,
 * so the module has no Better Auth plugin dependency. See
 * docs/architecture/companies.md.
 */
export const companiesModule = defineCrmModule({
  id: "companies",
  status: "available",
  schema: companySchema,
});

export type {
  CreateCompanyInput,
  CrmCompany,
  CrmCompanyBase,
  ListCompaniesInput,
  UpdateCompanyInput,
} from "./types";
