import { defineCrmModule } from "../../core/module";
import { dealSchema } from "./schema";

/**
 * Deals — first-class CRM entity governed by one or more lifecycle pipelines.
 * HTTP API: create, get, list (filters), update, stage moves, delete, and
 * contact links (`crmDealContact`); optional company via `companyId`.
 */
export const dealsModule = defineCrmModule({
  id: "deals",
  status: "available",
  schema: dealSchema,
});

export type {
  CreateDealInput,
  CrmDeal,
  CrmDealBase,
  CrmDealContact,
  DealStatus,
  LinkDealContactInput,
  ListContactDealsInput,
  ListDealContactsInput,
  ListDealsInput,
  MoveDealStageInput,
  UnlinkDealContactInput,
  UpdateDealInput,
} from "./types";
