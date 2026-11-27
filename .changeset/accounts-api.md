---
"better-auth-crm": minor
---

Accounts API and contacts ↔ accounts (ADR 0020).

- New HTTP endpoints with `accounts: true` (session + scope + `authorize`,
  also on `auth.api` and `authClient.crm.account.*`): `crmCreateAccount`,
  `crmGetAccount`, `crmListAccounts`, `crmUpdateAccount`, `crmDeleteAccount`.
  They appear in `auth.api`'s type with a literal `accounts: true`; on the
  client use `crmClient<M, { accounts: true }>()`.
- `crmAccount` gains nullable `description`, `domain`, `industry`, `website`,
  `phone` and `ownerUserId` columns. Run your Better Auth migration.
- New `account:create`, `account:delete` and `account:assign` actions;
  owner changes require `account:assign` (with `targetUserId`).
- Contacts can belong to one account: `accountId` on create/update (needs
  `account:read` on an account of the same scope) and as a list filter.
  Deleting an account keeps its contacts and deals and detaches them.
- New events `account.updated` and `account.deleted`; `account.created` and
  `lifecycle.stageChanged` are now emitted for accounts. New activities
  `crm.account.created/updated/owner_changed` and
  `crm.contact.account_changed`.
- Deleting a Better Auth user also clears `crmAccount.ownerUserId`.
