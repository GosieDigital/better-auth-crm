import type { BetterAuthPlugin } from "better-auth";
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
import { type CrmOptions, resolveCrmOptions } from "./core/options";
import { crmReferences } from "./core/relationships";
import { clearDeletedUserReferences } from "./core/user-cleanup";
import { type CrmCompanyEndpoints, createCompanyEndpoints } from "./modules/companies/endpoints";
import type { CrmCompany } from "./modules/companies/types";
import { type CrmContactEndpoints, createContactEndpoints } from "./modules/contacts/endpoints";
import type { CrmContact } from "./modules/contacts/types";
import { type CrmDealEndpoints, createDealEndpoints } from "./modules/deals/endpoints";
import type { CrmDeal } from "./modules/deals/types";

/**
 * Endpoints present for a given configuration. Contact endpoints exist unless
 * contacts are disabled (`C = false`, the `contacts: false` overloads).
 * Company endpoints exist when companies are enabled (`Co = true`, the
 * `companies: true` overloads). Deal endpoints exist (at runtime and in the
 * type) only when at least one deal pipeline is configured — which
 * `resolveCrmOptions` requires whenever deals are enabled.
 */
export type CrmEndpoints<M, C extends boolean = true, Co extends boolean = false> = (C extends false
  ? EmptyObject
  : CrmContactEndpoints<M>) &
  (Co extends true ? CrmCompanyEndpoints<M> : EmptyObject) &
  ([PipelineOf<M>] extends [never] ? EmptyObject : CrmDealEndpoints<M>);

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
export interface CrmPlugin<M = EmptyObject, C extends boolean = true, Co extends boolean = false> {
  id: typeof CRM_PLUGIN_ID;
  version: string;
  init: NonNullable<BetterAuthPlugin["init"]>;
  schema: CrmSchema;
  endpoints: CrmEndpoints<KnownModels<M>, C, Co>;
  $ERROR_CODES: typeof CRM_ERROR_CODES;
  options: CrmOptions<KnownModels<M>> | undefined;
  $Infer: {
    CrmContact: CrmContact<ContactStageOf<KnownModels<M>>>;
    CrmCompany: CrmCompany<CompanyStageOf<KnownModels<M>>>;
    CrmDeal: CrmDeal<PipelineStagePair<KnownModels<M>>>;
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
  } as CrmEndpoints<KnownModels<LifecycleModelsInput>>;

  return {
    id: CRM_PLUGIN_ID,
    version: CRM_VERSION,
    init(ctx) {
      for (const pluginId of requiredPlugins) {
        if (!ctx.hasPlugin(pluginId)) {
          throw new CrmConfigurationError(
            `crm(): the configuration (modules or scope resolver) requires the Better Auth "${pluginId}" plugin. ` +
              `Add ${pluginId}() to the plugins array.`,
          );
        }
      }
      if (!resolved.modules.contacts && !resolved.modules.companies) return;
      const { adapter } = ctx;
      return {
        options: {
          databaseHooks: {
            user: {
              delete: {
                // After the user row is gone (and its transaction committed):
                // contacts and companies stay, their references to the user are cleared.
                after: async (user: { id: string }) => {
                  await clearDeletedUserReferences(adapter, resolved, user.id);
                },
              },
            },
          },
        },
      };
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
 * Each form has variants for literal module toggles that change the
 * endpoints: `contacts: false` removes the contact endpoints and
 * `companies: true` adds the company endpoints. A non-literal boolean falls
 * back to the default (contacts present, companies absent from the type).
 */
export function crm(
  options: CrmOptionsWithoutModels & { contacts: false; companies: true },
): CrmPlugin<EmptyObject, false, true>;
export function crm(
  options: CrmOptionsWithoutModels & { contacts: false },
): CrmPlugin<EmptyObject, false>;
export function crm(
  options: CrmOptionsWithoutModels & { companies: true },
): CrmPlugin<EmptyObject, true, true>;
export function crm(options?: CrmOptionsWithoutModels): CrmPlugin<EmptyObject>;
export function crm<const M extends LifecycleModelsInput>(
  options: CrmOptions<M> & { contacts: false; companies: true },
): CrmPlugin<M, false, true>;
export function crm<const M extends LifecycleModelsInput>(
  options: CrmOptions<M> & { contacts: false },
): CrmPlugin<M, false>;
export function crm<const M extends LifecycleModelsInput>(
  options: CrmOptions<M> & { companies: true },
): CrmPlugin<M, true, true>;
export function crm<const M extends LifecycleModelsInput>(options: CrmOptions<M>): CrmPlugin<M>;
export function crm(options?: CrmOptions): CrmPlugin<LifecycleModelsInput, boolean, boolean> {
  return createCrmPlugin(options);
}
