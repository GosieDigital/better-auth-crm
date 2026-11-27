---
"better-auth-crm": patch
---

`crmMoveDealStage` is now compare-and-set: the update applies only while the
deal is still in the stage the transition was validated against. Of two
concurrent moves from the same stage, the second now fails with the new
`409 STAGE_CONFLICT` error instead of overwriting the first, so a deal in a
final stage can no longer be moved out of it by a racing request. A deal
deleted between the check and the write is `404 DEAL_NOT_FOUND`.
