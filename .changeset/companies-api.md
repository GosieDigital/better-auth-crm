---
"better-auth-crm": minor
---

Companies API and contacts ↔ companies (ADR 0020).

- New HTTP endpoints with `companies: true` (session + scope + `authorize`,
  also on `auth.api` and `authClient.crm.company.*`): `crmCreateCompany`,
  `crmGetCompany`, `crmListCompanies`, `crmUpdateCompany`, `crmDeleteCompany`.
  They appear in `auth.api`'s type with a literal `companies: true`; on the
  client use `crmClient<M, { companies: true }>()`.
- `crmCompany` gains nullable `description`, `domain`, `industry`, `website`,
  `phone` and `ownerUserId` columns. Run your Better Auth migration.
- New `company:create`, `company:delete` and `company:assign` actions;
  owner changes require `company:assign` (with `targetUserId`).
- Contacts can belong to one company: `companyId` on create/update (needs
  `company:read` on a company of the same scope) and as a list filter.
  Deleting a company keeps its contacts and deals and detaches them.
- New events `company.updated` and `company.deleted`; `company.created` and
  `lifecycle.stageChanged` are now emitted for companies. New activities
  `crm.company.created/updated/owner_changed` and
  `crm.contact.company_changed`.
- Deleting a Better Auth user also clears `crmCompany.ownerUserId`.
