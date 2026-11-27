import { defineCrmModule } from "../../core/module";
import { dealSchema } from "./schema";

/**
 * Deals — first-class CRM entity governed by one or more lifecycle pipelines.
 * Status: schema, create, and stage moves (server-only). Read/list/update,
 * HTTP endpoints and relationship management are planned.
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
  MoveDealStageInput,
} from "./types";
