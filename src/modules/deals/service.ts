import { APIError } from "better-auth/api";
import { type CrmAccess, crmScopeWhere, findCrmRecord } from "../../core/access";
import { CRM_ACTIVITY_TYPES, recordActivity } from "../../core/activity-log";
import { CRM_ERROR_CODES } from "../../core/errors";
import { emitCrmEvent } from "../../core/events";
import { getStage, type ResolvedLifecycleModel } from "../../core/lifecycle/configuration";
import { checkTransition } from "../../core/lifecycle/transitions";
import type { ResolvedCrmOptions } from "../../core/options";
import { CRM_MODELS } from "../../core/schema";
import type { CrmDeal, DealStatus } from "./types";

/**
 * Deal business logic. No HTTP concepts beyond `APIError` (Better Auth's
 * error type, which endpoints rethrow unchanged). Every function takes a
 * `CrmAccess`, so reads and writes are confined to its CRM scope.
 */

export interface CreateDealData {
  name: string;
  pipeline?: string;
  stage?: string;
  amount?: number;
  currency?: string;
  expectedCloseDate?: Date;
  description?: string;
  ownerUserId?: string;
}

export interface MoveDealStageData {
  dealId: string;
  stage: string;
  pipeline?: string;
}

function actorOf(access: CrmAccess): string | null {
  return access.caller.kind === "session" ? access.caller.session.user.id : null;
}

function statusOf(model: ResolvedLifecycleModel, stage: string): DealStatus {
  return getStage(model, stage)?.outcome ?? "open";
}

function pipelineModel(options: ResolvedCrmOptions, pipeline: string): ResolvedLifecycleModel {
  const model = options.lifecycle.models[pipeline];
  if (model?.entity !== "deal") {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.PIPELINE_NOT_CONFIGURED);
  }
  return model;
}

async function emitDealEvents(
  options: ResolvedCrmOptions,
  deal: CrmDeal,
  from: string | null,
  created: boolean,
): Promise<void> {
  const { events } = options;
  if (created) await emitCrmEvent(events, "deal.created", { deal });
  await emitCrmEvent(events, "lifecycle.stageChanged", {
    model: deal.pipeline,
    entity: "deal",
    recordId: deal.id,
    from,
    to: deal.stage,
  });
  if (deal.status === "won") await emitCrmEvent(events, "deal.won", { deal });
  if (deal.status === "lost") await emitCrmEvent(events, "deal.lost", { deal });
}

export async function createDeal(ctx: CrmAccess, data: CreateDealData): Promise<CrmDeal> {
  const pipeline = data.pipeline ?? ctx.options.lifecycle.pipelines[0];
  if (!pipeline) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.PIPELINE_NOT_CONFIGURED);
  const model = pipelineModel(ctx.options, pipeline);
  const stage = data.stage ?? model.defaultStage;
  if (!getStage(model, stage)) throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_STAGE);
  const status = statusOf(model, stage);

  const deal = await ctx.adapter.transaction(async (trx) => {
    const created = await trx.create<Record<string, unknown>, CrmDeal>({
      model: CRM_MODELS.deal,
      data: {
        ...data,
        scopeId: ctx.scopeId,
        pipeline,
        stage,
        status,
        closedAt: status === "open" ? null : new Date(),
      },
    });
    await recordActivity(trx, ctx.options, {
      scopeId: ctx.scopeId,
      dealId: created.id,
      type: CRM_ACTIVITY_TYPES.dealCreated,
      properties: { pipeline, stage },
      actorUserId: actorOf(ctx),
    });
    return created;
  });

  await emitDealEvents(ctx.options, deal, null, true);
  return deal;
}

export async function moveDealStage(ctx: CrmAccess, data: MoveDealStageData): Promise<CrmDeal> {
  const current = (await findCrmRecord(ctx, {
    type: "deal",
    id: data.dealId,
    action: "deal:update",
  })) as CrmDeal;
  if (data.pipeline !== undefined && data.pipeline !== current.pipeline) {
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.PIPELINE_MISMATCH);
  }
  const model = pipelineModel(ctx.options, current.pipeline);

  const check = checkTransition(model, current.stage, data.stage);
  if (!check.allowed) {
    if (check.reason === "same_stage") return current; // idempotent no-op
    if (check.reason === "unknown_stage") {
      throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_STAGE);
    }
    throw APIError.from("BAD_REQUEST", CRM_ERROR_CODES.INVALID_TRANSITION);
  }

  const status = statusOf(model, data.stage);
  const from = current.stage;
  const updated = await ctx.adapter.transaction(async (trx) => {
    const deal = await trx.update<CrmDeal>({
      model: CRM_MODELS.deal,
      where: [{ field: "id", value: current.id }, ...crmScopeWhere(ctx)],
      update: {
        stage: data.stage,
        status,
        closedAt: status === "open" ? null : new Date(),
      },
    });
    if (!deal) throw APIError.from("NOT_FOUND", CRM_ERROR_CODES.DEAL_NOT_FOUND);
    if (ctx.options.lifecycle.recordTransitions) {
      await recordActivity(trx, ctx.options, {
        scopeId: ctx.scopeId,
        dealId: deal.id,
        type: CRM_ACTIVITY_TYPES.lifecycleStageChanged,
        properties: { model: deal.pipeline, from, to: deal.stage },
        actorUserId: actorOf(ctx),
      });
    }
    if (status !== "open") {
      await recordActivity(trx, ctx.options, {
        scopeId: ctx.scopeId,
        dealId: deal.id,
        type: status === "won" ? CRM_ACTIVITY_TYPES.dealWon : CRM_ACTIVITY_TYPES.dealLost,
        properties: { pipeline: deal.pipeline, stage: deal.stage },
        actorUserId: actorOf(ctx),
      });
    }
    return deal;
  });

  await emitDealEvents(ctx.options, updated, from, false);
  return updated;
}
