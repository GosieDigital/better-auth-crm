import { defineCrmModule } from "../../core/module";
import { webhookSchema } from "./schema";

/**
 * Webhooks (docs/architecture/webhooks.md): the transactional outbox, the
 * webhook management API and the dispatcher. Enabled with `webhooks: true`
 * or `webhooks: { … }`. Webhooks carry the events of whichever modules are
 * enabled.
 */
export const webhooksModule = defineCrmModule({
  id: "webhooks",
  status: "available",
  schema: webhookSchema,
});

export type {
  CreateWebhookInput,
  CrmWebhook,
  CrmWebhookDelivery,
  CrmWebhookDeliveryStatus,
  CrmWebhookDispatchAttempt,
  CrmWebhookDispatchResult,
  CrmWebhookEventSelector,
  CrmWebhookNetworkPolicy,
  CrmWebhookOptions,
  CrmWebhookRequest,
  CrmWebhookResponse,
  CrmWebhookRetryOptions,
  CrmWebhookTestResult,
  CrmWebhookTransport,
  CrmWebhookWithSecret,
  ListWebhookDeliveriesInput,
  ListWebhooksInput,
  RotateWebhookSecretInput,
  UpdateWebhookInput,
} from "./types";
