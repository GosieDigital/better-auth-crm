import { createAuthClient } from "better-auth/client";
import { crmClient } from "../../src/client";
import type { lifecycleModels } from "./auth";

/** `{ accounts: true }` mirrors the server's `crm({ accounts: true })`. */
export const authClient = createAuthClient({
  baseURL: "http://localhost:3000",
  plugins: [crmClient<typeof lifecycleModels, { accounts: true }>()],
});

export async function listCustomers() {
  const { data } = await authClient.crm.account.list({
    query: { lifecycleStage: "customer", limit: 25 },
  });
  return data?.items ?? [];
}
