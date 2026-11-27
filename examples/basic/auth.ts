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
const tenantMembers = new Map<string, { tenantId: string; role: "admin" | "sales" }>();

/** Admins: everything in their tenant. Sales: companies and contacts, assigned to tenant members. */
const authorize: CrmAuthorize = ({ action, session, scope, entity, targetUserId }) => {
  const member = tenantMembers.get(session.user.id);
  if (member?.tenantId !== scope) return false;
  if (targetUserId != null && tenantMembers.get(targetUserId)?.tenantId !== scope) return false;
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

export const auth = betterAuth({
  // Any Better Auth database adapter works; memory keeps the example self-contained.
  database: memoryAdapter({}),
  emailAndPassword: { enabled: true },
  plugins: [
    crm({
      companies: true,
      deals: true,
      activities: true,
      notes: true,
      tags: true,
      lifecycle: { models: lifecycleModels },
      // The tenant comes from trusted server-side data, never from the client.
      scope: { resolve: ({ session }) => tenantMembers.get(session.user.id)?.tenantId ?? null },
      // Secure by default: without this, every HTTP CRM action is denied.
      authorize,
      events: {
        "deal.won": ({ deal }) => {
          console.info(`Deal ${deal.name} won in ${deal.pipeline}`);
        },
      },
    }),
  ],
});

/** Server-side calls on behalf of a signed-in user (pass their request headers). */
export async function demo(headers: Headers, salesRepUserId: string) {
  const acme = await auth.api.crmCreateCompany({
    body: { name: "Acme Corp", domain: "acme.com", industry: "Manufacturing" },
    headers,
  });
  // Assigning an owner needs `company:assign`.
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

export type ContactStage = (typeof auth.$Infer)["CrmLifecycleStages"]["contact"];
