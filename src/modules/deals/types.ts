import type {
  DealStageOf,
  PipelineOf,
  PipelineStagePair,
  StageOf,
  UnionToIntersectionHelper,
} from "../../core/lifecycle/types";
import type { CrmAttributesInput, CrmAttributesOf } from "../custom-attributes/types";

/** Derived from the current stage's `outcome`: no outcome → `open`. */
export type DealStatus = "open" | "won" | "lost";

export interface CrmDealBase {
  id: string;
  /** CRM scope the deal belongs to. Never changes. */
  scopeId: string;
  name: string;
  status: DealStatus;
  /** Integer amount in the currency's minor unit (e.g. cents). */
  amount?: number | null;
  /** ISO 4217 code, e.g. `EUR`. */
  currency?: string | null;
  expectedCloseDate?: Date | null;
  /** Set when the deal enters a won/lost stage; cleared if it is reopened. */
  closedAt?: Date | null;
  description?: string | null;
  /** Better Auth user (CRM operator) responsible for the deal. */
  ownerUserId?: string | null;
  /** Optional company; present only when the companies module is enabled. */
  companyId?: string | null;
  /** Custom attribute values (ADR 0033). Present when `customAttributes` is enabled. */
  attributes?: CrmAttributesOf<"deal">;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Concurrency counter: `0` when created, incremented by every CRM write
   * of the record. `null` for records created before 0.1.4 that were not
   * written since. Read-only.
   */
  version?: number | null;
}

/**
 * A deal. `P` correlates `pipeline` with its own stages, so narrowing on
 * `deal.pipeline` narrows `deal.stage`.
 */
export type CrmDeal<
  P extends { pipeline: string; stage: string } = { pipeline: string; stage: string },
> = CrmDealBase & P;

/** Relationship entity: deal ↔ contact (many-to-many, optional role). */
export interface CrmDealContact {
  id: string;
  dealId: string;
  contactId: string;
  /** Free-form role, e.g. `decision_maker`. */
  role?: string | null;
  createdAt: Date;
}

// Input shapes are type aliases, not interfaces: Better Auth's client infers a
// request body only when it extends `Record<string, unknown>`, which
// interfaces (no implicit index signature) do not.
type CreateDealFields = {
  name: string;
  amount?: number;
  currency?: string;
  expectedCloseDate?: Date | string;
  description?: string;
  /** CRM operator to assign; needs `deal:assign`. */
  ownerUserId?: string;
  /** Company of the same scope; needs `company:read`. Requires `companies: true`. */
  companyId?: string;
  /** Custom attribute values (`customAttributes: true`); `null` leaves one unset. */
  attributes?: CrmAttributesInput<"deal">;
};

type IsUnion<T> = [T] extends [UnionToIntersectionHelper<T>] ? false : true;

/**
 * `pipeline` is optional when exactly one pipeline is configured; otherwise it
 * is required and `stage` is narrowed to that pipeline's stages.
 */
type PipelineSelection<M> =
  IsUnion<PipelineOf<M>> extends true
    ? { [P in PipelineOf<M>]: { pipeline: P; stage?: StageOf<M, P> } }[PipelineOf<M>]
    : { pipeline?: PipelineOf<M>; stage?: StageOf<M, PipelineOf<M>> };

export type CreateDealInput<M> = CreateDealFields & PipelineSelection<M>;

/**
 * Stage move. If `pipeline` is passed, `stage` is narrowed to it and the
 * server verifies the deal is in that pipeline. Without it, `stage` is the
 * union of all pipelines' stages — the deal's pipeline is only known at
 * runtime, so the server validates the pairing.
 */
export type MoveDealStageInput<M> = { dealId: string } & (
  | PipelineStagePair<M>
  | { pipeline?: undefined; stage: DealStageOf<M> }
);

/**
 * Input of `crmUpdateDeal`: every field except the pipeline and stage, which
 * change only through `crmMoveDealStage` (it owns `status` and `closedAt`).
 * `null` clears an optional field; omitted fields are unchanged.
 */
export type UpdateDealInput = {
  dealId: string;
  name?: string;
  amount?: number | null;
  currency?: string | null;
  expectedCloseDate?: Date | string | null;
  description?: string | null;
  /** Assign, reassign (`deal:assign`) or unassign (`null`). */
  ownerUserId?: string | null;
  /** Move to another company of the same scope (`company:read`), or `null` to detach. */
  companyId?: string | null;
  /** Custom attribute values to set; `null` clears one. Keys not given are unchanged. */
  attributes?: CrmAttributesInput<"deal">;
};

/** Query of `crmListDeals`. Dates accept `Date` or ISO 8601 strings. */
export type ListDealsInput<M> = {
  limit?: number | string;
  cursor?: string;
  pipeline?: PipelineOf<M>;
  stage?: DealStageOf<M>;
  status?: DealStatus;
  ownerUserId?: string;
  companyId?: string;
  createdAfter?: Date | string;
  createdBefore?: Date | string;
};

/** Body of `crmLinkDealContact`. */
export type LinkDealContactInput = {
  dealId: string;
  contactId: string;
  /** Free-form role, e.g. `decision_maker`. */
  role?: string;
};

/** Body of `crmUnlinkDealContact`. */
export type UnlinkDealContactInput = {
  dealId: string;
  contactId: string;
};

/** Query of `crmListDealContacts`. */
export type ListDealContactsInput = {
  dealId: string;
  limit?: number | string;
  cursor?: string;
};

/** Query of `crmListContactDeals`. */
export type ListContactDealsInput = {
  contactId: string;
  limit?: number | string;
  cursor?: string;
};
