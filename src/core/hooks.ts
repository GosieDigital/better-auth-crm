import { APIError } from "better-auth/api";
import type {
  CreateActivityInput,
  CrmActivity,
  UpdateActivityInput,
} from "../modules/activities/types";
import type { CreateCompanyInput, UpdateCompanyInput } from "../modules/companies/types";
import type { CreateContactInput, UpdateContactInput } from "../modules/contacts/types";
import type {
  CreateAttributeInput,
  UpdateAttributeInput,
} from "../modules/custom-attributes/types";
import type { CreateDealInput, CrmDealContact, UpdateDealInput } from "../modules/deals/types";
import type { CreateNoteInput, UpdateNoteInput } from "../modules/notes/types";
import type { CreateSegmentInput, UpdateSegmentInput } from "../modules/segments/types";
import type {
  CreateTagInput,
  CrmTagAssignment,
  CrmTaggableType,
  UpdateTagInput,
} from "../modules/tags/types";
import type { CrmAccess, CrmLogger } from "./access";
import { type CrmVersionGuard, crmRecordVersion } from "./compare-and-set";
import { CRM_ERROR_CODES, CrmConfigurationError } from "./errors";
import type { CrmEventMap } from "./events";
import type { CompanyStageOf, ContactStageOf, LifecycleModelsInput } from "./lifecycle/types";
import type { CrmModuleId } from "./module";
import { crmReferences } from "./relationships";
import { CRM_MODELS } from "./schema";

/**
 * Lifecycle hooks (docs/guides/hooks.md, ADR 0035): application code that runs
 * as part of a CRM write: create, update and delete of every resource, plus
 * deal stage moves, contact ↔ user links, deal ↔ contact links, tag
 * assignments and server-side activity tracking.
 *
 * - `before*` hooks run after the caller is authorized for the operation and
 *   (update / delete) the record is loaded, **before any write and outside
 *   the database transaction**. They may veto the operation by throwing, and
 *   `beforeCreate` / `beforeUpdate` may return replacement input, which is
 *   validated again with the endpoint's schema and then goes through the
 *   service's own checks (references, authorization of assignments,
 *   lifecycle transitions, attributes).
 * - `after*` hooks run after the write has committed, before the in-process
 *   `events` handlers. A failure is logged and never fails the operation.
 */

type Awaitable<T> = T | Promise<T>;

/** Resources with lifecycle hooks, and the CRM module each belongs to. */
export const CRM_HOOK_RESOURCES = {
  contact: "contacts",
  company: "companies",
  deal: "deals",
  activity: "activities",
  note: "notes",
  tag: "tags",
  attribute: "customAttributes",
  segment: "segments",
} as const satisfies Record<string, CrmModuleId>;

export type CrmHookResource = keyof typeof CRM_HOOK_RESOURCES;

const CRUD_HOOKS = [
  "beforeCreate",
  "afterCreate",
  "beforeUpdate",
  "afterUpdate",
  "beforeDelete",
  "afterDelete",
] as const;

/**
 * The hooks each resource supports. Every resource has the six create /
 * update / delete hooks; some have hooks for their own operations.
 */
export const CRM_HOOK_NAMES = {
  contact: [
    ...CRUD_HOOKS,
    "beforeLinkUser",
    "afterLinkUser",
    "beforeUnlinkUser",
    "afterUnlinkUser",
  ],
  company: CRUD_HOOKS,
  deal: [
    ...CRUD_HOOKS,
    "beforeMoveStage",
    "afterMoveStage",
    "beforeLinkContact",
    "afterLinkContact",
    "beforeUnlinkContact",
    "afterUnlinkContact",
  ],
  activity: [...CRUD_HOOKS, "beforeTrack", "afterTrack"],
  note: CRUD_HOOKS,
  tag: [...CRUD_HOOKS, "beforeAssign", "afterAssign", "beforeUnassign", "afterUnassign"],
  attribute: CRUD_HOOKS,
  segment: CRUD_HOOKS,
} as const satisfies Record<CrmHookResource, readonly string[]>;

/** Every hook name of any resource. */
export type CrmHookName = (typeof CRM_HOOK_NAMES)[CrmHookResource][number];

/** The operation a hook belongs to: its name without `before` / `after`. */
export type CrmHookOperation =
  | "create"
  | "update"
  | "delete"
  | "moveStage"
  | "linkUser"
  | "unlinkUser"
  | "linkContact"
  | "unlinkContact"
  | "assign"
  | "unassign"
  | "track";

/** What every hook receives as `ctx`. Read-only; no database handle, no request. */
export interface CrmHookContext<
  R extends CrmHookResource = CrmHookResource,
  O extends CrmHookOperation = CrmHookOperation,
> {
  readonly resource: R;
  readonly operation: O;
  /** CRM scope of the operation. */
  readonly scopeId: string;
  /**
   * Id of the signed-in caller. `null` for trusted server calls without a
   * session; today only `crmTrackActivity` (`beforeTrack` / `afterTrack`).
   */
  readonly userId: string | null;
}

/** One hook function, or several run in array order. */
export type CrmHookList<Args, Result = void> =
  | ((args: Args) => Awaitable<Result>)
  | readonly ((args: Args) => Awaitable<Result>)[];

/** Recursively read-only: hooks receive frozen copies and must return new objects. */
export type CrmDeepReadonly<T> = T extends Date
  ? Date
  : T extends (...args: never[]) => unknown
    ? T
    : T extends readonly (infer U)[]
      ? readonly CrmDeepReadonly<U>[]
      : T extends object
        ? { readonly [K in keyof T]: CrmDeepReadonly<T[K]> }
        : T;

/** Arguments of a hook: `Args` (read-only) and its `ctx`. */
type HookArgs<R extends CrmHookResource, O extends CrmHookOperation, Args> = {
  readonly [K in keyof Args]: CrmDeepReadonly<Args[K]>;
} & { ctx: CrmHookContext<R, O> };

/** A record passed under its resource's name (`contact`, `deal`, …). */
type Named<Name extends string, Record> = { [K in Name]: Record };

/**
 * A hook that may only veto: throw to reject the operation. Its return value
 * is ignored.
 */
type VetoHook<R extends CrmHookResource, O extends CrmHookOperation, Args> = CrmHookList<
  HookArgs<R, O, Args>
>;

/** An `after*` hook: runs after the commit; its failures are logged. */
type AfterHook<R extends CrmHookResource, O extends CrmHookOperation, Args> = CrmHookList<
  HookArgs<R, O, Args>
>;

/**
 * The create / update / delete hooks of one resource. `Name` is the key the
 * record is passed under (`contact`, `company`, …), as in the resource's
 * event payloads.
 */
export type CrmResourceHooks<
  R extends CrmHookResource,
  Name extends string,
  Record,
  CreateInput,
  UpdateInput,
> = {
  /**
   * Before the record is created. Throw to reject the request; return a new
   * input object to replace it (validated again), or nothing to keep it.
   */
  beforeCreate?: CrmHookList<
    HookArgs<R, "create", { input: CreateInput }>,
    // biome-ignore lint/suspicious/noConfusingVoidType: hooks that return nothing (`async () => {}`) must type-check
    CrmDeepReadonly<CreateInput> | undefined | void
  >;
  /** After the record was created and committed. Failures are logged, not thrown. */
  afterCreate?: AfterHook<R, "create", Named<Name, Record>>;
  /**
   * Before the record is updated. `input` is the requested change (without
   * the record id); the record is its current state. Throw to reject; return
   * a new change object to replace `input`, or nothing to keep it. Runs also
   * when the request turns out to change nothing.
   */
  beforeUpdate?: CrmHookList<
    HookArgs<R, "update", { input: UpdateInput } & Named<Name, Record>>,
    // biome-ignore lint/suspicious/noConfusingVoidType: hooks that return nothing (`async () => {}`) must type-check
    CrmDeepReadonly<UpdateInput> | undefined | void
  >;
  /**
   * After an update that changed the record was committed. `previous` is the
   * record as loaded at the start of the operation; `changes` lists the
   * changed fields, as in the `<resource>.updated` event.
   */
  afterUpdate?: AfterHook<
    R,
    "update",
    { previous: Record; changes: string[] } & Named<Name, Record>
  >;
  /** Before the record is deleted. Throw to reject. */
  beforeDelete?: VetoHook<R, "delete", Named<Name, Record>>;
  /** After the record (and its dependent rows) was deleted and committed. */
  afterDelete?: AfterHook<R, "delete", Named<Name, Record>>;
};

/** Hooks of contact ↔ Better Auth user links (`crmLinkContactUser` / `crmUnlinkContactUser`). */
export type CrmContactLinkHooks<Contact> = {
  /** Before a contact is linked to `userId`. Throw to reject. */
  beforeLinkUser?: VetoHook<"contact", "linkUser", { contact: Contact; userId: string }>;
  /** After the link was committed; `contact` is the linked contact. */
  afterLinkUser?: AfterHook<"contact", "linkUser", { contact: Contact; userId: string }>;
  /** Before the contact's link to `userId` is removed. Throw to reject. */
  beforeUnlinkUser?: VetoHook<"contact", "unlinkUser", { contact: Contact; userId: string }>;
  /** After the unlink was committed; `userId` is the user that was linked. */
  afterUnlinkUser?: AfterHook<"contact", "unlinkUser", { contact: Contact; userId: string }>;
};

/** Hooks of deal stage moves (`crmMoveDealStage`) and deal ↔ contact links. */
export type CrmDealOperationHooks<Deal extends { stage: unknown }> = {
  /**
   * Before a deal moves from stage `from` to `to`. Runs only for an allowed
   * transition (not for a move to the current stage). Throw to reject.
   */
  beforeMoveStage?: VetoHook<
    "deal",
    "moveStage",
    { deal: Deal; from: Deal["stage"]; to: Deal["stage"] }
  >;
  /** After the move was committed. `previous` is the deal before the move. */
  afterMoveStage?: AfterHook<
    "deal",
    "moveStage",
    { deal: Deal; previous: Deal; from: Deal["stage"]; to: Deal["stage"] }
  >;
  /** Before contact `contactId` is linked to the deal. Throw to reject. */
  beforeLinkContact?: VetoHook<
    "deal",
    "linkContact",
    { deal: Deal; contactId: string; role: string | null }
  >;
  /** After the link was committed. */
  afterLinkContact?: AfterHook<
    "deal",
    "linkContact",
    { deal: Deal; contactId: string; link: CrmDealContact }
  >;
  /** Before contact `contactId` is unlinked from the deal. Throw to reject. */
  beforeUnlinkContact?: VetoHook<"deal", "unlinkContact", { deal: Deal; contactId: string }>;
  /** After a link that existed was removed and committed. */
  afterUnlinkContact?: AfterHook<"deal", "unlinkContact", { deal: Deal; contactId: string }>;
};

/** Input of server-side activity tracking, as `beforeTrack` sees it. */
export interface CrmTrackHookInput {
  type: string;
  properties: Record<string, unknown>;
  contactId?: string | undefined;
  companyId?: string | undefined;
  dealId?: string | undefined;
  occurredAt?: Date | undefined;
  actorUserId?: string | undefined;
}

/** Hooks of server-side tracking (`crmTrackActivity`, no session: `ctx.userId` is `null`). */
export type CrmActivityTrackHooks = {
  /** Before a timeline entry is tracked. Throw to reject. */
  beforeTrack?: VetoHook<"activity", "track", { input: CrmTrackHookInput }>;
  /** After the timeline entry was committed. */
  afterTrack?: AfterHook<"activity", "track", { activity: CrmActivity }>;
};

/** Hooks of tag assignments (`crmAssignTag` / `crmUnassignTag`). */
export type CrmTagAssignmentHooks<Tag> = {
  /** Before `tag` is assigned to a record. Throw to reject. */
  beforeAssign?: VetoHook<
    "tag",
    "assign",
    { tag: Tag; entityType: CrmTaggableType; entityId: string }
  >;
  /** After a new assignment was committed (not when it already existed). */
  afterAssign?: AfterHook<
    "tag",
    "assign",
    { tag: Tag; entityType: CrmTaggableType; entityId: string; assignment: CrmTagAssignment }
  >;
  /** Before `tag` is removed from a record. Throw to reject. */
  beforeUnassign?: VetoHook<
    "tag",
    "unassign",
    { tag: Tag; entityType: CrmTaggableType; entityId: string }
  >;
  /** After an assignment that existed was removed and committed. */
  afterUnassign?: AfterHook<
    "tag",
    "unassign",
    { tag: Tag; entityType: CrmTaggableType; entityId: string }
  >;
};

type Events<M> = CrmEventMap<M>;
type ContactOf<M> = Events<M>["contact.created"]["contact"];
type DealOf<M> = Events<M>["deal.created"]["deal"];
type TagOf<M> = Events<M>["tag.created"]["tag"];

/** `hooks` option of `crm()`: lifecycle hooks per resource, all optional. */
export interface CrmHooks<M = LifecycleModelsInput> {
  contact?: CrmResourceHooks<
    "contact",
    "contact",
    ContactOf<M>,
    CreateContactInput<ContactStageOf<M>>,
    Omit<UpdateContactInput<ContactStageOf<M>>, "contactId">
  > &
    CrmContactLinkHooks<ContactOf<M>>;
  company?: CrmResourceHooks<
    "company",
    "company",
    Events<M>["company.created"]["company"],
    CreateCompanyInput<CompanyStageOf<M>>,
    Omit<UpdateCompanyInput<CompanyStageOf<M>>, "companyId">
  >;
  deal?: CrmResourceHooks<
    "deal",
    "deal",
    DealOf<M>,
    CreateDealInput<M>,
    Omit<UpdateDealInput, "dealId">
  > &
    CrmDealOperationHooks<DealOf<M>>;
  activity?: CrmResourceHooks<
    "activity",
    "activity",
    Events<M>["activity.created"]["activity"],
    CreateActivityInput,
    Omit<UpdateActivityInput, "activityId">
  > &
    CrmActivityTrackHooks;
  note?: CrmResourceHooks<
    "note",
    "note",
    Events<M>["note.created"]["note"],
    CreateNoteInput,
    Omit<UpdateNoteInput, "noteId">
  >;
  tag?: CrmResourceHooks<"tag", "tag", TagOf<M>, CreateTagInput, Omit<UpdateTagInput, "tagId">> &
    CrmTagAssignmentHooks<TagOf<M>>;
  attribute?: CrmResourceHooks<
    "attribute",
    "attribute",
    Events<M>["attribute.created"]["attribute"],
    CreateAttributeInput,
    Omit<UpdateAttributeInput, "attributeId">
  >;
  segment?: CrmResourceHooks<
    "segment",
    "segment",
    Events<M>["segment.created"]["segment"],
    CreateSegmentInput,
    Omit<UpdateSegmentInput, "segmentId">
  >;
}

/** Internal, untyped form: resource → hook name → functions (in order). */
export type ResolvedCrmHooks = {
  [R in CrmHookResource]?: { [H in CrmHookName]?: readonly ((args: never) => unknown)[] };
};

/**
 * Validates the `hooks` option: an object of known resources, each an object
 * of known hook names whose values are functions or arrays of functions, for
 * resources whose module is enabled (a hook that can never run is a
 * configuration error, like an `events` handler: ADR 0027). `undefined`
 * entries are ignored.
 */
export function resolveCrmHooks(
  hooks: unknown,
  modules: Readonly<Record<CrmModuleId, boolean>>,
): ResolvedCrmHooks {
  if (hooks === undefined || hooks === null) return {};
  if (typeof hooks !== "object" || Array.isArray(hooks)) {
    throw new CrmConfigurationError("hooks must be an object of resource hooks.");
  }
  const resolved: ResolvedCrmHooks = {};
  for (const [resource, entry] of Object.entries(hooks)) {
    if (entry === undefined) continue;
    if (!Object.hasOwn(CRM_HOOK_RESOURCES, resource)) {
      throw new CrmConfigurationError(
        `hooks.${resource}: unknown resource; expected one of ${Object.keys(CRM_HOOK_RESOURCES).join(", ")}.`,
      );
    }
    const module = CRM_HOOK_RESOURCES[resource as CrmHookResource];
    if (!modules[module]) {
      throw new CrmConfigurationError(
        `hooks.${resource} requires the "${module}" module, which is disabled; the hooks would never run.`,
      );
    }
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new CrmConfigurationError(`hooks.${resource} must be an object of hooks.`);
    }
    const target: Record<string, readonly ((args: never) => unknown)[]> = {};
    for (const [name, value] of Object.entries(entry)) {
      if (value === undefined) continue;
      const names: readonly string[] = CRM_HOOK_NAMES[resource as CrmHookResource];
      if (!names.includes(name)) {
        throw new CrmConfigurationError(
          `hooks.${resource}.${name}: unknown hook; expected one of ${names.join(", ")}.`,
        );
      }
      const list = Array.isArray(value) ? value : [value];
      if (list.some((fn) => typeof fn !== "function")) {
        throw new CrmConfigurationError(
          `hooks.${resource}.${name} must be a function or an array of functions.`,
        );
      }
      if (list.length > 0) target[name] = Object.freeze([...list]);
    }
    resolved[resource as CrmHookResource] = target;
  }
  return resolved;
}

// ── runtime ────────────────────────────────────────────────────────────────

type HookAccess = Pick<CrmAccess, "options" | "scopeId" | "caller" | "logger">;

function hooksOf(access: HookAccess, resource: CrmHookResource, name: CrmHookName) {
  return (access.options.hooks[resource]?.[name] ?? []) as readonly ((args: unknown) => unknown)[];
}

/** Whether any `name` hook is registered for `resource` (to skip preparing its arguments). */
export function hasCrmHook(
  access: HookAccess,
  resource: CrmHookResource,
  name: CrmHookName,
): boolean {
  return hooksOf(access, resource, name).length > 0;
}

function contextOf(
  access: HookAccess,
  resource: CrmHookResource,
  operation: CrmHookOperation,
): CrmHookContext {
  return Object.freeze({
    resource,
    operation,
    scopeId: access.scopeId,
    userId: access.caller.kind === "session" ? access.caller.session.user.id : null,
  });
}

/**
 * A deep, frozen copy: hooks can neither change the caller's input nor the
 * service's state, and an accidental mutation throws (ES modules are strict).
 */
function frozenCopy<T>(value: T): T {
  return deepFreeze(structuredClone(value));
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !(value instanceof Date) && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

/** `beforeMoveStage` → `moveStage`. */
function operationOf(name: CrmHookName): CrmHookOperation {
  const rest = name.replace(/^(before|after)/, "");
  return `${rest.charAt(0).toLowerCase()}${rest.slice(1)}` as CrmHookOperation;
}

/** Result of validating a hook's replacement input. */
export type CrmHookValidation<T> = { success: true; data: T } | { success: false; paths: string[] };

/** Adapts a zod schema's `safeParse` to `CrmHookValidation`. */
export function crmHookSchemaValidator<T>(schema: {
  safeParse: (
    value: unknown,
  ) =>
    | { success: true; data: unknown }
    | { success: false; error: { issues: readonly { path: readonly PropertyKey[] }[] } };
}): (value: unknown) => CrmHookValidation<T> {
  return (value) => {
    const result = schema.safeParse(value);
    if (result.success) return { success: true, data: result.data as T };
    return {
      success: false,
      paths: result.error.issues.map((issue) => issue.path.map(String).join(".") || "(root)"),
    };
  };
}

function safeLog(logger: CrmLogger | undefined, message: string, ...args: unknown[]): void {
  const log = logger?.error ?? logger?.warn;
  try {
    log?.call(logger, message, ...args);
  } catch {
    // A failing logger must not change the outcome of the operation.
  }
}

/**
 * Runs the `before*` hooks of `resource` in order. Each `beforeCreate` /
 * `beforeUpdate` hook receives the (frozen copy of the) current input and
 * may return a replacement, which is validated with `validate` before the
 * next hook sees it. Returns the final input. Errors thrown by a hook
 * propagate unchanged and abort the operation; nothing has been written.
 * A replacement that fails validation is a server error (500
 * `INVALID_HOOK_RESULT`); the log names only the invalid fields.
 */
export async function runCrmBeforeHooks<T>(
  access: HookAccess,
  resource: CrmHookResource,
  name: "beforeCreate" | "beforeUpdate",
  input: {
    /** The input the hooks may replace (`beforeCreate` / `beforeUpdate`). */
    value?: T;
    /** The record (`beforeUpdate` / `beforeDelete`). */
    record?: unknown;
    validate?: (value: unknown) => CrmHookValidation<T>;
  },
): Promise<T | undefined> {
  const hooks = hooksOf(access, resource, name);
  let value = input.value;
  if (hooks.length === 0) return value;
  const ctx = contextOf(access, resource, operationOf(name));
  const record = input.record === undefined ? undefined : frozenCopy(input.record);
  for (const hook of hooks) {
    const args: Record<string, unknown> = { ctx };
    args.input = frozenCopy(value);
    if (record !== undefined) args[resource] = record;
    const returned = await hook(args);
    if (returned === undefined) continue;
    if (typeof returned !== "object" || returned === null || Array.isArray(returned)) {
      safeLog(
        access.logger,
        `[crm] the "${resource}.${name}" hook returned a value that is not an input object`,
      );
      throw APIError.from("INTERNAL_SERVER_ERROR", CRM_ERROR_CODES.INVALID_HOOK_RESULT);
    }
    // Validate a copy: the hook may keep a reference to what it returned.
    const checked = input.validate
      ? input.validate(structuredClone(returned))
      : { success: true as const, data: returned as T };
    if (!checked.success) {
      safeLog(
        access.logger,
        `[crm] the "${resource}.${name}" hook returned invalid input (fields: ${checked.paths.join(", ")})`,
      );
      throw APIError.from("INTERNAL_SERVER_ERROR", CRM_ERROR_CODES.INVALID_HOOK_RESULT);
    }
    value = checked.data;
  }
  return value;
}

/**
 * Runs veto-only `before*` hooks (every `before*` hook except `beforeCreate`
 * / `beforeUpdate`) in order, each with a frozen copy of `args` and `ctx`.
 * Return values are ignored; an error propagates unchanged and aborts the
 * operation before anything is written.
 */
export async function runCrmVetoHooks(
  access: HookAccess,
  resource: CrmHookResource,
  name: CrmHookName,
  args: Record<string, unknown>,
): Promise<void> {
  const hooks = hooksOf(access, resource, name);
  if (hooks.length === 0) return;
  const ctx = contextOf(access, resource, operationOf(name));
  const frozen = frozenCopy(args);
  for (const hook of hooks) await hook({ ...frozen, ctx });
}

/**
 * Runs the `after*` hooks of `resource` in order, after the write committed.
 * Each hook gets its own frozen copy of the arguments. A hook that throws
 * (or rejects) is logged with the resource and hook name — the error is
 * passed to the logger, like a failing `events` handler's, and the record
 * is never logged — and the remaining hooks still run. Never throws.
 */
export async function runCrmAfterHooks(
  access: HookAccess,
  resource: CrmHookResource,
  name: CrmHookName,
  args: Record<string, unknown>,
): Promise<void> {
  const hooks = hooksOf(access, resource, name);
  if (hooks.length === 0) return;
  const ctx = contextOf(access, resource, operationOf(name));
  for (const hook of hooks) {
    try {
      await hook({ ...frozenCopy(args), ctx });
    } catch (error) {
      safeLog(access.logger, `[crm] the "${resource}.${name}" hook threw`, error);
    }
  }
}

type SafeParser = Parameters<typeof crmHookSchemaValidator>[0];

/**
 * `beforeCreate` for a service: runs the hooks on the validated `data` and
 * returns the final input, validated again with the endpoint's `schema`
 * when a hook replaced it.
 */
export async function crmBeforeCreate<T>(
  access: HookAccess,
  resource: CrmHookResource,
  data: T,
  schema: SafeParser | (() => SafeParser),
): Promise<T> {
  if (!hasCrmHook(access, resource, "beforeCreate")) return data;
  const parser = typeof schema === "function" ? schema() : schema;
  return (await runCrmBeforeHooks<T>(access, resource, "beforeCreate", {
    value: data,
    validate: crmHookSchemaValidator<T>(parser),
  })) as T;
}

/**
 * `beforeUpdate` for a service: the hooks see the change without its id
 * field (`idField`), the record as `record`, and may return a replacement
 * change; the id is always the requested one. A replacement is validated
 * with the endpoint's `schema` (id included). Returns the final input.
 */
export async function crmBeforeUpdate<T extends object>(
  access: HookAccess,
  resource: CrmHookResource,
  record: unknown,
  data: T,
  idField: keyof T & string,
  schema: SafeParser | (() => SafeParser),
): Promise<T> {
  if (!hasCrmHook(access, resource, "beforeUpdate")) return data;
  const id = data[idField];
  const { [idField]: _id, ...patch } = data as Record<string, unknown>;
  const parser = typeof schema === "function" ? schema() : schema;
  const validate = crmHookSchemaValidator<Record<string, unknown>>(parser);
  const final = await runCrmBeforeHooks<Record<string, unknown>>(access, resource, "beforeUpdate", {
    value: patch,
    record,
    validate: (value) => {
      const checked = validate({ ...(value as object), [idField]: id });
      if (!checked.success) return checked;
      const { [idField]: _ignored, ...rest } = checked.data;
      return { success: true, data: rest };
    },
  });
  return { ...(final as object), [idField]: id } as T;
}

/** The model of each hooked resource's records. */
const HOOK_RESOURCE_MODELS = {
  contact: CRM_MODELS.contact,
  company: CRM_MODELS.company,
  deal: CRM_MODELS.deal,
  activity: CRM_MODELS.activityRecord,
  note: CRM_MODELS.note,
  tag: CRM_MODELS.tag,
  attribute: CRM_MODELS.attributeDefinition,
  segment: CRM_MODELS.segment,
} as const satisfies Record<CrmHookResource, string>;

/**
 * Optimistic concurrency for hooked operations (ADR 0035 decision 8, ADR
 * 0037): when a `name` hook decided on `record`, the write must find the
 * record unchanged since the hook saw it — the same `version`, and the same
 * values of the reference fields that are cleared (`set null`) when the
 * referenced record or user is deleted, since such a clear can happen in the
 * database itself and writes no version. `undefined` when no such hook is
 * registered (the operation then behaves exactly as without hooks).
 */
export function crmHookGuard(
  access: HookAccess,
  resource: CrmHookResource,
  name: CrmHookName,
  record: { version?: unknown },
): CrmVersionGuard | undefined {
  if (!hasCrmHook(access, resource, name)) return undefined;
  const model = HOOK_RESOURCE_MODELS[resource];
  const stored = record as Record<string, unknown>;
  const references: Record<string, string | null> = {};
  for (const reference of crmReferences(access.options)) {
    if (reference.model !== model || reference.onDelete !== "set null") continue;
    const value = stored[reference.field];
    references[reference.field] = value === null || value === undefined ? null : String(value);
  }
  return { version: crmRecordVersion(record), references };
}

/** `beforeDelete` for a service: runs the hooks with the record; a throw aborts. */
export async function crmBeforeDelete(
  access: HookAccess,
  resource: CrmHookResource,
  record: unknown,
): Promise<void> {
  await runCrmVetoHooks(access, resource, "beforeDelete", { [resource]: record });
}
