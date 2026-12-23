---
"@gosiedigital/better-auth-crm": patch
---

**Breaking: Better Auth 1.7.16 or later is required.** The peer range is now `>=1.7.16 <1.8.0 || >=1.8.0-beta.11 <1.8.0`. On an older version `crm()` refuses to start, with `CrmConfigurationError` and a fixed message. Better Auth 1.6 is no longer supported. Older versions have published security advisories of Better Auth itself, some of them critical ([which advisories](docs/architecture/better-auth-compatibility.md#minimum-version-1716)).

- **Update Better Auth first, with CRM 0.1.4 still installed**, and install the newest 1.7.x. On PostgreSQL use 1.7.23 or later: with 1.7.0 to 1.7.22, 0.1.4 cannot create webhooks or `enum` attributes.
- **`^0.1.4` also matches 0.1.5**, so an ordinary `npm update` can bring you this change.
- **If you install the CRM first**, npm can raise Better Auth to the newest 1.7.x without telling you, or stop with `ERESOLVE` if you pinned an older version.
- **Databases created with Better Auth 1.7.0, 1.7.1 or 1.7.2** have a required `account.issuer` column that later versions do not write: sign-up fails until you have removed the requirement ([how](docs/architecture/better-auth-compatibility.md#which-17-version-to-install)).
- **Create tables with `npx auth@<your better-auth version> migrate`**, not with the older, deprecated CLI package, which leaves out indexes.
- **Updating Better Auth is not always enough.** If you used its Phone Number, Expo, Electron, Organization or Stripe plugin, or serial ids on MySQL, there is something to clear, rotate or check afterwards, for example unverified phone numbers ([what to do](docs/architecture/better-auth-compatibility.md#minimum-version-1716)).
- **Databases migrated with Better Auth 1.6** lack the indexes over several columns. Run `migrate` after the update; if duplicates are already stored, creating a unique index can fail until you have resolved them.
