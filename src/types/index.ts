/**
 * Public type surface. Types are defined next to the code that owns them;
 * this barrel is the single place consumers import them from (via the root).
 */

export type { CrmClientModules } from "../client";
export type {
  CrmActivityProperties,
  CrmActivityTypeRegistry,
  CrmBuiltInActivityProperties,
} from "../core/activity-log";
export type {
  CrmEventEnvelope,
  CrmEventHandler,
  CrmEventHandlers,
  CrmEventMap,
  CrmEventMetadata,
  CrmEventName,
  CrmSerialized,
  LifecycleStageChangedEvent,
} from "../core/events";
export type {
  CrmActivityTrackHooks,
  CrmContactLinkHooks,
  CrmDealOperationHooks,
  CrmDeepReadonly,
  CrmHookContext,
  CrmHookList,
  CrmHookName,
  CrmHookOperation,
  CrmHookResource,
  CrmHooks,
  CrmResourceHooks,
  CrmTagAssignmentHooks,
  CrmTrackHookInput,
} from "../core/hooks";
export type { ResolvedLifecycleModel, ResolvedStage, TransitionCheck } from "../core/lifecycle";
export type {
  AllowedTransitionOf,
  CompanyStageOf,
  ContactStageOf,
  DealStageOf,
  LifecycleEntity,
  LifecycleModelInput,
  LifecycleModelsInput,
  PipelineOf,
  PipelineStagePair,
  StageDefinition,
  StageIdOf,
  StageInput,
  StageList,
  StageOf,
  StageOutcome,
  StagesByModel,
} from "../core/lifecycle/types";
export type { CrmListConstraint } from "../core/list-constraint";
export type { CrmPage } from "../core/listing";
export type { CrmModuleId, CrmModuleStatus } from "../core/module";
export type { CrmLifecycleOptions, CrmOptions, CrmSchemaOverrides } from "../core/options";
export type {
  CrmQueryCondition,
  CrmQueryFilter,
  CrmQueryInput,
  CrmQueryOperator,
  CrmQuerySort,
  CrmQueryValue,
} from "../core/query/types";
export type { CrmModelName } from "../core/schema";
export type {
  CrmScopeOptions,
  CrmScopeResolveContext,
  CrmScopeUserContext,
  CrmUserReferenceKind,
} from "../core/scope";
export type {
  CreateActivityInput,
  CrmActivity,
  CrmActivityRecord,
  CrmActivityRecordType,
  CrmTaskStatus,
  ListActivitiesInput,
  ListTimelineInput,
  TrackActivityInput,
  UpdateActivityInput,
} from "../modules/activities/types";
export type {
  CreateCompanyInput,
  CrmCompany,
  CrmCompanyBase,
  ListCompaniesInput,
  UpdateCompanyInput,
} from "../modules/companies/types";
export type {
  CreateContactInput,
  CrmContact,
  CrmContactBase,
  GetContactInput,
  LinkContactUserInput,
  ListContactsInput,
  UnlinkContactUserInput,
  UpdateContactInput,
} from "../modules/contacts/types";
export type {
  CreateAttributeInput,
  CrmAttributeDefinition,
  CrmAttributeEntity,
  CrmAttributeRegistry,
  CrmAttributesInput,
  CrmAttributesOf,
  CrmAttributeType,
  CrmAttributeValue,
  ListAttributesInput,
  UpdateAttributeInput,
} from "../modules/custom-attributes/types";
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
} from "../modules/deals/types";
export type {
  CreateNoteInput,
  CrmNote,
  ListNotesInput,
  UpdateNoteInput,
} from "../modules/notes/types";
export type { CrmSegmentMembersPage } from "../modules/segments/endpoints";
export type {
  CreateSegmentInput,
  CrmSegment,
  CrmSegmentCondition,
  CrmSegmentEntity,
  CrmSegmentFilter,
  CrmSegmentOperator,
  ListSegmentMembersInput,
  ListSegmentsInput,
  UpdateSegmentInput,
} from "../modules/segments/types";
export type {
  CreateTagInput,
  CrmActivityRecordTag,
  CrmCompanyTag,
  CrmContactTag,
  CrmDealTag,
  CrmTag,
  CrmTagAssignment,
  CrmTaggableType,
  ListRecordTagsInput,
  ListTaggedRecordsInput,
  ListTagsInput,
  TagAssignmentInput,
  UpdateTagInput,
} from "../modules/tags/types";
export type { CrmWebhookEndpoints } from "../modules/webhooks/endpoints";
export type {
  CrmWebhookFailure,
  CrmWebhookPruneInput,
  CrmWebhookPruneResult,
  CrmWebhookStats,
  CrmWebhookStatsInput,
} from "../modules/webhooks/maintenance";
export type {
  CreateWebhookInput,
  CrmWebhook,
  CrmWebhookDelivery,
  CrmWebhookDeliveryStatus,
  CrmWebhookDispatchAttempt,
  CrmWebhookDispatchResult,
  CrmWebhookEventSelector,
  CrmWebhookNetworkPolicy,
  CrmWebhookOptions,
  CrmWebhookRequest,
  CrmWebhookResponse,
  CrmWebhookRetryOptions,
  CrmWebhookTestResult,
  CrmWebhookTransport,
  CrmWebhookWithSecret,
  ListWebhookDeliveriesInput,
  ListWebhooksInput,
  RotateWebhookSecretInput,
  UpdateWebhookInput,
} from "../modules/webhooks/types";
export type {
  CrmAuthorize,
  CrmAuthorizeContext,
  CrmEntityRef,
  CrmEntityType,
  CrmOrganizationMember,
} from "../permissions/authorize";
export type { CrmAction, CrmResource, CrmStatements } from "../permissions/statements";
export type { CrmEndpoints, CrmPlugin, CrmWebhooksToggle } from "../plugin";
