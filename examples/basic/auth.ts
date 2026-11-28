/**
 * Server setup: a multi-tenant CRM with the application's own tenancy — no
 * Better Auth organization plugin. Framework-agnostic: mount `auth.handler`
 * in any Fetch-API runtime (see Better Auth's integration guides).
 *
 * For a single-tenant CRM, remove the `scope` option: every record then
 * lives in one shared scope and `authorize` alone decides access.
 */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { type CrmAuthorize, crm } from "../../src";

/** Stand-in for your own tenant membership table (user → tenant → role). */
export const tenantMembers = new Map<string, { tenantId: string; role: "admin" | "sales" }>();

/**
 * Admins: everything in their tenant. Sales: companies and contacts. That
 * owners belong to the tenant is enforced by `scope.isUserInScope` below.
 */
const authorize: CrmAuthorize = ({ action, session, scope, entity }) => {
  const member = tenantMembers.get(session.user.id);
  if (member?.tenantId !== scope) return false;
  if (member.role === "admin") return true;
  if (action.endsWith(":read") || action.endsWith(":list") || action.endsWith(":create")) {
    return true;
  }
  return action.endsWith(":update") && entity?.ownerUserId === session.user.id;
};

export const lifecycleModels = {
  // Lifecycle stages are yours to define — these are only examples.
  contact: { stages: ["lead", "trial", "customer", "churned"] },
  company: { stages: ["prospect", "customer", { id: "churned", final: true }] },
  deal: {
    label: "Sales pipeline",
    stages: [
      "discovery",
      { id: "proposal", label: "Proposal sent" },
      "negotiation",
      { id: "won", outcome: "won", final: true },
      { id: "lost", outcome: "lost", final: true },
    ],
    transitions: {
      discovery: ["proposal", "lost"],
      proposal: ["negotiation", "won", "lost"],
      negotiation: ["won", "lost"],
    },
  },
} as const;

const crmPlugin = crm({
  companies: true,
  deals: true,
  activities: true,
  notes: true, // notes on contacts, companies and deals (docs/architecture/notes.md)
  tags: true,
  lifecycle: { models: lifecycleModels },
  scope: {
    // The tenant comes from trusted server-side data, never from the client.
    resolve: ({ session }) => tenantMembers.get(session.user.id)?.tenantId ?? null,
    // Owners and linked users must belong to the tenant — the same membership
    // data as `resolve`. Without it, only the caller could be assigned.
    isUserInScope: ({ userId, scopeId }) => tenantMembers.get(userId)?.tenantId === scopeId,
  },
  // Secure by default: without this, every HTTP CRM action is denied.
  authorize,
  events: {
    "deal.won": ({ deal }) => {
      console.info(`Deal ${deal.name} won in ${deal.pipeline}`);
    },
  },
});

/** In-memory tables for Better Auth's core models and the CRM's models. */
const memoryTables = Object.fromEntries(
  ["user", "session", "account", "verification", ...Object.keys(crmPlugin.schema)].map((table) => [
    table,
    [] as Record<string, unknown>[],
  ]),
);

export const auth = betterAuth({
  // Any Better Auth database adapter works; memory keeps the example self-contained.
  database: memoryAdapter(memoryTables),
  emailAndPassword: { enabled: true },
  plugins: [crmPlugin],
});

/** Server-side calls on behalf of a signed-in user (pass their request headers). */
export async function demo(headers: Headers, salesRepUserId: string) {
  const acme = await auth.api.crmCreateCompany({
    body: { name: "Acme Corp", domain: "acme.com", industry: "Manufacturing" },
    headers,
  });
  // Assigning an owner needs `company:assign`, and the owner must be a member of the tenant.
  await auth.api.crmUpdateCompany({
    body: { companyId: acme.id, ownerUserId: salesRepUserId, lifecycleStage: "customer" },
    headers,
  });
  const { items: manufacturers } = await auth.api.crmListCompanies({
    query: { industry: "Manufacturing", limit: 25 },
    headers,
  });

  // A contact needs no Better Auth user; it can belong to one company.
  const ada = await auth.api.crmCreateContact({
    body: { firstName: "Ada", lastName: "Lovelace", email: "ada@acme.com", companyId: acme.id },
    headers,
  });
  const { items: acmeContacts } = await auth.api.crmListContacts({
    query: { companyId: acme.id },
    headers,
  });

  // A deal at the company, with the contact as a participant.
  const deal = await auth.api.crmCreateDeal({
    body: { name: "ACME rollout", amount: 120_000, currency: "EUR", companyId: acme.id },
    headers,
  });
  await auth.api.crmLinkDealContact({
    body: { dealId: deal.id, contactId: ada.id, role: "champion" },
    headers,
  });
  await auth.api.crmMoveDealStage({
    body: { dealId: deal.id, pipeline: "deal", stage: "proposal" },
    headers,
  });
  return { manufacturers, ada, acmeContacts };
}

/**
 * Server-side tracking: your backend records an application event on a
 * contact's timeline. `crmTrackActivity` is server-only — no HTTP route, no
 * client method, no session and no `authorize` check — so call it only from
 * trusted code (here: after your own code has established the event and the
 * tenant), never from a route that forwards client input.
 */
export async function trackFeatureUsage(tenantId: string, contactId: string, feature: string) {
  return auth.api.crmTrackActivity({
    body: { scopeId: tenantId, contactId, type: "feature_used", properties: { feature } },
  });
}

export type ContactStage = (typeof auth.$Infer)["CrmLifecycleStages"]["contact"];
