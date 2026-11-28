---
"better-auth-crm": patch
---

Contact and company lifecycle stage changes are now compare-and-set, like deal
stage moves. `crmUpdateContact` / `crmUpdateCompany` with a `lifecycleStage`
change apply only while the record is still in the stage the transition was
validated against. Of two concurrent transitions from the same stage, the
second now fails with `409 STAGE_CONFLICT` and writes nothing (including the
other fields of that update) instead of overwriting the first, so a contact or
company in a final stage can no longer be moved out of it by a racing request.
A record deleted between the check and the write is `404 CONTACT_NOT_FOUND` /
`COMPANY_NOT_FOUND`. Updates without a stage change are unchanged.
