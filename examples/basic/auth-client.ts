import { createAuthClient } from "better-auth/client";
import { crmClient } from "../../src/client";
import type { lifecycleModels } from "./auth";

/** `{ companies: true }` mirrors the server's `crm({ companies: true })`. */
export const authClient = createAuthClient({
  baseURL: "http://localhost:3000",
  plugins: [crmClient<typeof lifecycleModels, { companies: true }>()],
});

export async function listCustomers() {
  const { data } = await authClient.crm.company.list({
    query: { lifecycleStage: "customer", limit: 25 },
  });
  return data?.items ?? [];
}
