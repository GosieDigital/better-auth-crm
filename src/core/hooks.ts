import { APIError } from "better-auth/api";
import type { CreateActivityInput, UpdateActivityInput } from "../modules/activities/types";
import type { CreateCompanyInput, UpdateCompanyInput } from "../modules/companies/types";
import type { CreateContactInput, UpdateContactInput } from "../modules/contacts/types";
import type {
  CreateAttributeInput,
  UpdateAttributeInput,
} from "../modules/custom-attributes/types";
import type { CreateDealInput, UpdateDealInput } from "../modules/deals/types";
import type { CreateNoteInput, UpdateNoteInput } from "../modules/notes/types";
import type { CreateSegmentInput, UpdateSegmentInput } from "../modules/segments/types";
import type { CreateTagInput, UpdateTagInput } from "../modules/tags/types";
import type { CrmAccess, CrmLogger } from "./access";
import { CRM_ERROR_CODES, CrmConfigurationError } from "./errors";
import type { CrmEventMap } from "./events";
import type { CompanyStageOf, ContactStageOf, LifecycleModelsInput } from "./lifecycle/types";
import type { CrmModuleId } from "./module";

/**
 * Lifecycle hooks (docs/guides/hooks.md, ADR 0035): application code that runs
 * as part of a CRM create, update or delete.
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

export const CRM_HOOK_NAMES = [
  "beforeCreate",
  "afterCreate",
  "beforeUpdate",
  "afterUpdate",
  "beforeDelete",
  "afterDelete",
] as const;

export type CrmHookName = (typeof CRM_HOOK_NAMES)[number];

export type CrmHookOperation = "create" | "update" | "delete";

/** What every hook receives as `ctx`. Read-only; no database handle, no request. */
export interface CrmHookContext<R extends CrmHookResource = CrmHookResource> {
  readonly resource: R;
  readonly operation: CrmHookOperation;
  /** CRM scope of the operation. */
  readonly scopeId: string;
  /** Id of the signed-in caller; `null` when the operation has no session. */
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

/**
 * The hooks of one resource. `Name` is the key the record is passed under
 * (`contact`, `company`, …), as in the resource's event payloads.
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
    { input: CrmDeepReadonly<CreateInput>; ctx: CrmHookContext<R> },
    // biome-ignore lint/suspicious/noConfusingVoidType: hooks that return nothing (`async () => {}`) must type-check
    CrmDeepReadonly<CreateInput> | undefined | void
  >;
  /** After the record was created and committed. Failures are logged, not thrown. */
  afterCreate?: CrmHookList<{ ctx: CrmHookContext<R> } & { [K in Name]: CrmDeepReadonly<Record> }>;
  /**
   * Before the record is updated. `input` is the requested change (without
   * the record id); the record is its current state. Throw to reject; return
   * a new change object to replace `input`, or nothing to keep it. Runs also
   * when the request turns out to change nothing.
   */
  beforeUpdate?: CrmHookList<
    { input: CrmDeepReadonly<UpdateInput>; ctx: CrmHookContext<R> } & {
      [K in Name]: CrmDeepReadonly<Record>;
    },
    // biome-ignore lint/suspicious/noConfusingVoidType: hooks that return nothing (`async () => {}`) must type-check
    CrmDeepReadonly<UpdateInput> | undefined | void
  >;
  /**
   * After an update that changed the record was committed. `previous` is the
   * record as loaded at the start of the operation; `changes` lists the
   * changed fields, as in the `<resource>.updated` event.
   */
  afterUpdate?: CrmHookList<
    {
      previous: CrmDeepReadonly<Record>;
      changes: readonly string[];
      ctx: CrmHookContext<R>;
    } & { [K in Name]: CrmDeepReadonly<Record> }
  >;
  /** Before the record is deleted. Throw to reject. */
  beforeDelete?: CrmHookList<{ ctx: CrmHookContext<R> } & { [K in Name]: CrmDeepReadonly<Record> }>;
  /** After the record (and its dependent rows) was deleted and committed. */
  afterDelete?: CrmHookList<{ ctx: CrmHookContext<R> } & { [K in Name]: CrmDeepReadonly<Record> }>;
};

type Events<M> = CrmEventMap<M>;

/** `hooks` option of `crm()`: lifecycle hooks per resource, all optional. */
export interface CrmHooks<M = LifecycleModelsInput> {
  contact?: CrmResourceHooks<
    "contact",
    "contact",
    Events<M>["contact.created"]["contact"],
    CreateContactInput<ContactStageOf<M>>,
    Omit<UpdateContactInput<ContactStageOf<M>>, "contactId">
  >;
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
    Events<M>["deal.created"]["deal"],
    CreateDealInput<M>,
    Omit<UpdateDealInput, "dealId">
  >;
  activity?: CrmResourceHooks<
    "activity",
    "activity",
    Events<M>["activity.created"]["activity"],
    CreateActivityInput,
    Omit<UpdateActivityInput, "activityId">
  >;
  note?: CrmResourceHooks<
    "note",
    "note",
    Events<M>["note.created"]["note"],
    CreateNoteInput,
    Omit<UpdateNoteInput, "noteId">
  >;
  tag?: CrmResourceHooks<
    "tag",
    "tag",
    Events<M>["tag.created"]["tag"],
    CreateTagInput,
    Omit<UpdateTagInput, "tagId">
  >;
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
      if (!(CRM_HOOK_NAMES as readonly string[]).includes(name)) {
        throw new CrmConfigurationError(
          `hooks.${resource}.${name}: unknown hook; expected one of ${CRM_HOOK_NAMES.join(", ")}.`,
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

const OPERATION: Record<CrmHookName, CrmHookOperation> = {
  beforeCreate: "create",
  afterCreate: "create",
  beforeUpdate: "update",
  afterUpdate: "update",
  beforeDelete: "delete",
  afterDelete: "delete",
};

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
  name: "beforeCreate" | "beforeUpdate" | "beforeDelete",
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
  const ctx = contextOf(access, resource, OPERATION[name]);
  const record = input.record === undefined ? undefined : frozenCopy(input.record);
  for (const hook of hooks) {
    const args: Record<string, unknown> = { ctx };
    if (name !== "beforeDelete") args.input = frozenCopy(value);
    if (record !== undefined) args[resource] = record;
    const returned = await hook(args);
    if (returned === undefined || name === "beforeDelete") continue;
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
 * Runs the `after*` hooks of `resource` in order, after the write committed.
 * Each hook gets its own frozen copy of the arguments. A hook that throws
 * (or rejects) is logged with the resource and hook name — the error is
 * passed to the logger, like a failing `events` handler's, and the record
 * is never logged — and the remaining hooks still run. Never throws.
 */
export async function runCrmAfterHooks(
  access: HookAccess,
  resource: CrmHookResource,
  name: "afterCreate" | "afterUpdate" | "afterDelete",
  args: Record<string, unknown>,
): Promise<void> {
  const hooks = hooksOf(access, resource, name);
  if (hooks.length === 0) return;
  const ctx = contextOf(access, resource, OPERATION[name]);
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

/** `beforeDelete` for a service: runs the hooks with the record; a throw aborts. */
export async function crmBeforeDelete(
  access: HookAccess,
  resource: CrmHookResource,
  record: unknown,
): Promise<void> {
  if (!hasCrmHook(access, resource, "beforeDelete")) return;
  await runCrmBeforeHooks(access, resource, "beforeDelete", { record });
}
