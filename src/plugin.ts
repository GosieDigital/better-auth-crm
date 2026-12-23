import type { BetterAuthPlugin } from "better-auth";
import { assertSupportedBetterAuthVersion } from "./core/better-auth-version";
import type { CrmSchema } from "./core/compat";
import { assertValidModuleSelection, buildCrmSchema, getRequiredPlugins } from "./core/compose";
import { CRM_PLUGIN_ID, CRM_VERSION } from "./core/constants";
import { CRM_ERROR_CODES, CrmConfigurationError } from "./core/errors";
import type {
  CompanyStageOf,
  ContactStageOf,
  EmptyObject,
  KnownModels,
  LifecycleModelsInput,
  PipelineOf,
  PipelineStagePair,
  StagesByModel,
} from "./core/lifecycle/types";
import { MONGODB_ADAPTER_ID, warmUpMongoIndexes } from "./core/mongodb";
import { type CrmOptions, resolveCrmOptions } from "./core/options";
import { crmReferences, crmReferencesTo } from "./core/relationships";
import { clearDeletedUserReferences } from "./core/user-cleanup";
import { type CrmActivityEndpoints, createActivityEndpoints } from "./modules/activities/endpoints";
import type { CrmActivityRecord } from "./modules/activities/types";
import { type CrmCompanyEndpoints, createCompanyEndpoints } from "./modules/companies/endpoints";
import type { CrmCompany } from "./modules/companies/types";
import { type CrmContactEndpoints, createContactEndpoints } from "./modules/contacts/endpoints";
import type { CrmContact } from "./modules/contacts/types";
import {
  type CrmAttributeEndpoints,
  createAttributeEndpoints,
} from "./modules/custom-attributes/endpoints";
import type { CrmAttributeDefinition } from "./modules/custom-attributes/types";
import {
  type CrmContactDealEndpoints,
  type CrmDealEndpoints,
  createContactDealEndpoints,
  createDealEndpoints,
} from "./modules/deals/endpoints";
import type { CrmDeal } from "./modules/deals/types";
import { type CrmNoteEndpoints, createNoteEndpoints } from "./modules/notes/endpoints";
import type { CrmNote } from "./modules/notes/types";
import { type CrmSegmentEndpoints, createSegmentEndpoints } from "./modules/segments/endpoints";
import type { CrmSegment } from "./modules/segments/types";
import { type CrmTagEndpoints, createTagEndpoints } from "./modules/tags/endpoints";
import { type CrmWebhookEndpoints, createWebhookEndpoints } from "./modules/webhooks/endpoints";
import type { CrmWebhook, CrmWebhookDelivery, CrmWebhookOptions } from "./modules/webhooks/types";

/**
 * Endpoints present for a given configuration. Contact endpoints exist unless
 * contacts are disabled (`C = false`, the `contacts: false` overloads).
 * Company endpoints exist when companies are enabled (`Co = true`, the
 * `companies: true` overloads). Deal endpoints exist (at runtime and in the
 * type) only when at least one deal pipeline is configured — which
 * `resolveCrmOptions` requires whenever deals are enabled. The contact → deals
 * read (`crmListContactDeals`) needs both: contacts and a pipeline. Activity, tag and
 * note endpoints exist when their module is enabled with a literal `true`
 * (`A = true`, `T = true`, `N = true`), and so do custom attribute
 * definition endpoints (`CA = true`), segment endpoints (`S = true`) and
 * webhook endpoints (`W = true`).
 */
export type CrmEndpoints<
  M,
  C extends boolean = true,
  Co extends boolean = false,
  A extends boolean = false,
  T extends boolean = false,
  N extends boolean = false,
  CA extends boolean = false,
  S extends boolean = false,
  W extends boolean = false,
> = (C extends false ? EmptyObject : CrmContactEndpoints<M>) &
  (Co extends true ? CrmCompanyEndpoints<M> : EmptyObject) &
  ([PipelineOf<M>] extends [never] ? EmptyObject : CrmDealEndpoints<M>) &
  (C extends false
    ? EmptyObject
    : [PipelineOf<M>] extends [never]
      ? EmptyObject
      : CrmContactDealEndpoints) &
  (A extends true ? CrmActivityEndpoints : EmptyObject) &
  (T extends true ? CrmTagEndpoints : EmptyObject) &
  (N extends true ? CrmNoteEndpoints : EmptyObject) &
  (CA extends true ? CrmAttributeEndpoints : EmptyObject) &
  (S extends true ? CrmSegmentEndpoints : EmptyObject) &
  (W extends true ? CrmWebhookEndpoints : EmptyObject);

/**
 * The endpoint presence encoded by a toggle's inferred type `V`: `true` or
 * `false` for that literal, `Default` when the option is absent or a
 * non-literal `boolean` (the type cannot know which endpoints exist).
 */
export type CrmToggle<V, Default extends boolean> = [V] extends [true]
  ? true
  : [V] extends [false]
    ? false
    : Default;

/**
 * Endpoint presence of the `webhooks` option: `true` for a literal `true`
 * or an options object, `false` otherwise (absent, `false`, or a
 * non-literal `boolean`).
 */
export type CrmWebhooksToggle<V> = [V] extends [true]
  ? true
  : [V] extends [false]
    ? false
    : [V] extends [boolean]
      ? false
      : [V] extends [CrmWebhookOptions]
        ? true
        : false;

/** Options without lifecycle models: selects the non-generic `crm()` overload. */
export type CrmOptionsWithoutModels = Omit<CrmOptions<EmptyObject>, "lifecycle"> & {
  lifecycle?: { models?: undefined; recordTransitions?: boolean };
};

/**
 * The plugin object type, declared structurally on purpose.
 *
 * Deriving it as `ReturnType<typeof someGenericFn<M>>` leaves the conditional
 * `CrmEndpoints<M>` deferred inside the generic signature; when Better Auth
 * later `infer`s plugin endpoints from such a type it receives the conditional's
 * constraint (`{} | CrmDealEndpoints<M>`), leaking deal endpoints into
 * `auth.api` for configs without pipelines. A plain generic interface is
 * instantiated eagerly with a concrete `M` and avoids that.
 */
export interface CrmPlugin<
  M = EmptyObject,
  C extends boolean = true,
  Co extends boolean = false,
  A extends boolean = false,
  T extends boolean = false,
  N extends boolean = false,
  CA extends boolean = false,
  S extends boolean = false,
  W extends boolean = false,
> {
  id: typeof CRM_PLUGIN_ID;
  version: string;
  init: NonNullable<BetterAuthPlugin["init"]>;
  schema: CrmSchema;
  endpoints: CrmEndpoints<KnownModels<M>, C, Co, A, T, N, CA, S, W>;
  $ERROR_CODES: typeof CRM_ERROR_CODES;
  options: CrmOptions<KnownModels<M>> | undefined;
  $Infer: {
    CrmContact: CrmContact<ContactStageOf<KnownModels<M>>>;
    CrmCompany: CrmCompany<CompanyStageOf<KnownModels<M>>>;
    CrmDeal: CrmDeal<PipelineStagePair<KnownModels<M>>>;
    CrmActivityRecord: CrmActivityRecord;
    CrmNote: CrmNote;
    CrmAttributeDefinition: CrmAttributeDefinition;
    CrmSegment: CrmSegment;
    CrmWebhook: CrmWebhook;
    CrmWebhookDelivery: CrmWebhookDelivery;
    CrmLifecycleStages: StagesByModel<KnownModels<M>>;
  };
}

/** Implementation behind both `crm()` overloads. Runtime only; types come from `CrmPlugin`. */
function createCrmPlugin(options: CrmOptions | undefined): CrmPlugin<LifecycleModelsInput> {
  const resolved = resolveCrmOptions(options);
  assertValidModuleSelection(resolved);
  // Validates the declared relationships (fail at configuration time).
  crmReferences(resolved);
  const requiredPlugins = getRequiredPlugins(resolved);

  // Deal endpoints exist iff a pipeline is configured (enforced by
  // resolveCrmOptions); `CrmEndpoints<M>` encodes the same rule in types.
  const endpoints = {
    ...(resolved.modules.contacts ? createContactEndpoints(resolved) : {}),
    ...(resolved.modules.companies ? createCompanyEndpoints(resolved) : {}),
    ...(resolved.modules.deals ? createDealEndpoints(resolved) : {}),
    ...(resolved.modules.contacts && resolved.modules.deals
      ? createContactDealEndpoints(resolved)
      : {}),
    ...(resolved.modules.activities ? createActivityEndpoints(resolved) : {}),
    ...(resolved.modules.tags ? createTagEndpoints(resolved) : {}),
    ...(resolved.modules.notes ? createNoteEndpoints(resolved) : {}),
    ...(resolved.modules.customAttributes ? createAttributeEndpoints(resolved) : {}),
    ...(resolved.modules.segments ? createSegmentEndpoints(resolved) : {}),
    ...(resolved.modules.webhooks ? createWebhookEndpoints(resolved) : {}),
  } as CrmEndpoints<KnownModels<LifecycleModelsInput>>;
  // Any declared reference to a Better Auth user (owners, linked users,
  // actors, authors) must be cleared when that user is deleted.
  const referencesUsers = crmReferencesTo(resolved, "user").length > 0;

  return {
    id: CRM_PLUGIN_ID,
    version: CRM_VERSION,
    async init(ctx) {
      // Better Auth < 1.7.16 is refused before anything else runs
      // (core/better-auth-version.ts).
      assertSupportedBetterAuthVersion(ctx.version);
      for (const pluginId of requiredPlugins) {
        if (!ctx.hasPlugin(pluginId)) {
          throw new CrmConfigurationError(
            `crm(): the configuration (modules or scope resolver) requires the Better Auth "${pluginId}" plugin. ` +
              `Add ${pluginId}() to the plugins array.`,
          );
        }
      }
      const { adapter } = ctx;
      if (resolved.webhooks?.outbox === "transactional") {
        // Better Auth runs the callback with the adapter itself when the
        // adapter has no transactions (`createAsIsTransaction`): events
        // could then not be written atomically with their change.
        const atomic = await adapter.transaction(async (trx) => (trx as unknown) !== adapter);
        if (!atomic) {
          throw new CrmConfigurationError(
            "crm(): webhooks need a database adapter that runs transactions, so that every CRM change and its " +
              "webhook event are stored atomically, and this adapter runs none. Enable the adapter's transactions " +
              '(e.g. `transaction: true` for Kysely, Drizzle or Prisma adapters), or set webhooks.outbox to "best-effort" ' +
              "to accept that a crash between a change and its event can lose the event (docs/architecture/webhooks.md).",
          );
        }
      }
      const result = referencesUsers
        ? {
            options: {
              databaseHooks: {
                user: {
                  delete: {
                    // After the user row is gone (and its transaction committed):
                    // CRM records stay, their references to the user are cleared.
                    after: async (user: { id: string }) => {
                      await clearDeletedUserReferences(adapter, resolved, user.id);
                    },
                  },
                },
              },
            },
          }
        : {};
      // MongoDB only: build the CRM's compound indexes before the first
      // transactional write needs them (core/mongodb.ts).
      if (adapter.id === MONGODB_ADAPTER_ID) {
        await warmUpMongoIndexes(adapter, resolved, ctx.logger);
      }
      return result;
    },
    schema: buildCrmSchema(resolved),
    endpoints,
    $ERROR_CODES: CRM_ERROR_CODES,
    options,
    // Type-only carriers for `auth.$Infer`; never read at runtime.
    $Infer: {} as CrmPlugin<LifecycleModelsInput>["$Infer"],
  } satisfies BetterAuthPlugin;
}

/**
 * The CRM plugin for Better Auth.
 *
 * ```ts
 * betterAuth({
 *   plugins: [crm({
 *     deals: true,
 *     lifecycle: { models: { deal: { stages: ["discovery", "proposal", "won", "lost"] } } },
 *   })],
 * });
 * ```
 *
 * Two overloads. Without lifecycle models the signature is non-generic: a
 * generic call with nothing to infer from, nested inside
 * `betterAuth({ plugins: [...] })`, is instantiated by TypeScript's outer
 * inference such that conditional types resolve to *both* branches (deal
 * endpoints would leak into `auth.api`). With models present, `M` is inferred
 * from `lifecycle.models` and drives every stage type.
 *
 * Module toggles that add or remove endpoints are read from the options'
 * literal types (`CrmToggle`): `contacts: false` removes the contact
 * endpoints; `companies: true`, `activities: true`, `tags: true` and
 * `notes: true` add theirs. A non-literal boolean falls back to the default (contacts present,
 * the others absent from the type).
 */
export function crm<
  const C extends boolean = true,
  const Co extends boolean = false,
  const A extends boolean = false,
  const T extends boolean = false,
  const N extends boolean = false,
  const CA extends boolean = false,
  const S extends boolean = false,
  const W extends boolean | CrmWebhookOptions = false,
>(
  options?: CrmOptionsWithoutModels & {
    contacts?: C;
    companies?: Co;
    activities?: A;
    tags?: T;
    notes?: N;
    customAttributes?: CA;
    segments?: S;
    webhooks?: W;
  },
): CrmPlugin<
  EmptyObject,
  CrmToggle<C, true>,
  CrmToggle<Co, false>,
  CrmToggle<A, false>,
  CrmToggle<T, false>,
  CrmToggle<N, false>,
  CrmToggle<CA, false>,
  CrmToggle<S, false>,
  CrmWebhooksToggle<W>
>;
export function crm<
  const M extends LifecycleModelsInput,
  const C extends boolean = true,
  const Co extends boolean = false,
  const A extends boolean = false,
  const T extends boolean = false,
  const N extends boolean = false,
  const CA extends boolean = false,
  const S extends boolean = false,
  const W extends boolean | CrmWebhookOptions = false,
>(
  options: CrmOptions<M> & {
    contacts?: C;
    companies?: Co;
    activities?: A;
    tags?: T;
    notes?: N;
    customAttributes?: CA;
    segments?: S;
    webhooks?: W;
  },
): CrmPlugin<
  M,
  CrmToggle<C, true>,
  CrmToggle<Co, false>,
  CrmToggle<A, false>,
  CrmToggle<T, false>,
  CrmToggle<N, false>,
  CrmToggle<CA, false>,
  CrmToggle<S, false>,
  CrmWebhooksToggle<W>
>;
export function crm(
  options?: CrmOptions,
): CrmPlugin<
  LifecycleModelsInput,
  boolean,
  boolean,
  boolean,
  boolean,
  boolean,
  boolean,
  boolean,
  boolean
> {
  return createCrmPlugin(options);
}
