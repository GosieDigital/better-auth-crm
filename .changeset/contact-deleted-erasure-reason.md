---
"@gosiedigital/better-auth-crm": patch
---

`contact.deleted` gains an optional field: `{ contactId, scopeId, reason?: "erasure" }`.

- **`reason: "erasure"` means only that `crmEraseContact` recorded the event.** The field is absent on every other path, including `crmDeleteContact`; the key is then missing, not `null`, so receivers built for 0.1.4 see the same payload as before ([erasure guide §4](docs/guides/erasure.md#reason-erasure-on-contactdeleted)).
- **Its absence does not mean that the receiver may keep the contact's data, nor that no erasure request exists.** A controller can answer an erasure request with `crmDeleteContact`; that event has no `reason`. The field is a help for telling recipients, not a notification under GDPR Art. 19: telling recipients of an erasure remains the controller's duty ([erasure guide §4](docs/guides/erasure.md#reason-erasure-on-contactdeleted)).
- **A receiver can get `contact.deleted` more than once for one contact.** When a contact was deleted with `crmDeleteContact` and its `contact.deleted` is still stored, a later `crmEraseContact` with that id records a second `contact.deleted` with `reason: "erasure"`. A repeated call records nothing more while that event is still stored in the outbox; once pruning has removed it, a repeated `crmEraseContact` records and delivers another `contact.deleted` with `reason`. The events arrive in either order. Receivers must be idempotent and handle every one of them: the one with `reason` is not an error, and the one without it is not a request to keep the data ([erasure guide §4](docs/guides/erasure.md#reason-erasure-on-contactdeleted)).
- `crmEraseContact`'s `deletedEventRecorded` is `true` whenever the call stored a `contact.deleted` with `reason`, including that second event ([contacts](docs/architecture/contacts.md#completing-an-erasure-crmerasecontact-server-only)).
- The TypeScript type of the `contact.deleted` event data adds `reason?: "erasure"`. Code that builds that type itself, or that checks the payload's keys exactly, must allow the optional field.
