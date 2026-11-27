import type { CrmAccount } from "../modules/accounts/types";
import type { CrmActivity } from "../modules/activities/types";
import type { CrmContact } from "../modules/contacts/types";
import type { CrmNote } from "../modules/notes/types";
import type { CrmTag } from "../modules/tags/types";

type Awaitable<T> = T | Promise<T>;

/**
 * Typed map of CRM domain events.
 *
 * Status: **design foundation**. No module emits these yet; they are emitted
 * once the corresponding module operations are implemented. The map is the
 * single extension point that future webhooks and automations will consume,
 * so payloads must stay serializable (plain objects, dates, primitives).
 */
export interface CrmEventMap {
  "contact.created": { contact: CrmContact };
  "contact.lifecycleChanged": { contact: CrmContact; from: string; to: string };
  "account.created": { account: CrmAccount };
  "account.lifecycleChanged": { account: CrmAccount; from: string; to: string };
  "activity.tracked": { activity: CrmActivity };
  "note.created": { note: CrmNote };
  "tag.assigned": { tag: CrmTag; contactId?: string; accountId?: string };
  "tag.unassigned": { tag: CrmTag; contactId?: string; accountId?: string };
}

export type CrmEventName = keyof CrmEventMap;

export type CrmEventHandlers = {
  [E in CrmEventName]?: (payload: CrmEventMap[E]) => Awaitable<void>;
};

/**
 * Invokes the configured handler for `event`, if any.
 *
 * Handlers run after the triggering write. A failing handler must not undo or
 * fail the write that caused it, so errors are reported to `onError` instead
 * of being thrown. Delivery guarantees (retries, outbox) are intentionally out
 * of scope until webhooks are designed — see docs/architecture/extensibility.md.
 */
export async function emitCrmEvent<E extends CrmEventName>(
  handlers: CrmEventHandlers,
  event: E,
  payload: CrmEventMap[E],
  onError: (error: unknown, event: CrmEventName) => void = () => {},
): Promise<void> {
  const handler = handlers[event] as ((payload: CrmEventMap[E]) => Awaitable<void>) | undefined;
  if (!handler) return;
  try {
    await handler(payload);
  } catch (error) {
    onError(error, event);
  }
}
