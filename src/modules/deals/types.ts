import type {
  DealStageOf,
  PipelineOf,
  PipelineStagePair,
  StageOf,
  UnionToIntersectionHelper,
} from "../../core/lifecycle/types";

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
  createdAt: Date;
  updatedAt: Date;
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

/**
 * Server-only deal endpoints are called by trusted code, which names the
 * scope explicitly. Optional in single-scope mode (defaults to `"default"`),
 * required when a `scope` resolver is configured.
 */
interface TrustedScopeInput {
  scopeId?: string;
}

interface CreateDealFields extends TrustedScopeInput {
  name: string;
  amount?: number;
  currency?: string;
  expectedCloseDate?: Date;
  description?: string;
  ownerUserId?: string;
}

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
export type MoveDealStageInput<M> = { dealId: string } & TrustedScopeInput &
  (PipelineStagePair<M> | { pipeline?: undefined; stage: DealStageOf<M> });
