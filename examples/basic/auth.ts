/**
 * Server setup with custom lifecycle models. Framework-agnostic: mount
 * `auth.handler` in any Fetch-API runtime (see Better Auth's integration guides).
 *
 * Status: tables are created by Better Auth's migrations; deal creation and
 * stage moves work through `auth.api` (server-only). Other CRM endpoints are
 * not implemented yet.
 */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { organization } from "better-auth/plugins/organization";
import { crm } from "../../src";

export const auth = betterAuth({
  // Any Better Auth database adapter works; memory keeps the example self-contained.
  database: memoryAdapter({}),
  emailAndPassword: { enabled: true },
  plugins: [
    organization(),
    crm({
      accounts: true,
      deals: true,
      activities: true,
      notes: true,
      tags: true,
      lifecycle: {
        models: {
          // Lifecycle stages are yours to define — these are only examples.
          contact: { stages: ["lead", "trial", "customer", "churned"] },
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
        },
      },
      // Secure by default: without this, every HTTP CRM action is denied.
      authorize: ({ session }) => session.user.email.endsWith("@example.com"),
      events: {
        "deal.won": ({ deal }) => {
          console.info(`Deal ${deal.name} won in ${deal.pipeline}`);
        },
      },
    }),
  ],
});

export async function demo() {
  const deal = await auth.api.crmCreateDeal({
    body: { name: "ACME rollout", amount: 120_000, currency: "EUR" },
  });
  await auth.api.crmMoveDealStage({
    body: { dealId: deal.id, pipeline: "deal", stage: "proposal" },
  });
}

export type ContactStage = (typeof auth.$Infer)["CrmLifecycleStages"]["contact"];
