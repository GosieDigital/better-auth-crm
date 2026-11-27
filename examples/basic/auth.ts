/**
 * Minimal server setup. Framework-agnostic: mount `auth.handler` in any
 * runtime that speaks the Fetch API (see Better Auth's integration guides).
 *
 * Status: this compiles and produces the CRM tables via Better Auth's
 * migrations. CRM endpoints are not implemented yet.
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
      contacts: true,
      accounts: true,
      activities: true,
      notes: true,
      tags: true,
      lifecycle: { stages: ["lead", "trial", "customer", "churned"] },
      // Secure by default: without this, every HTTP CRM action is denied.
      authorize: ({ session }) => session.user.email.endsWith("@example.com"),
    }),
  ],
});

export type LifecycleStage = (typeof auth.$Infer)["LifecycleStage"];
