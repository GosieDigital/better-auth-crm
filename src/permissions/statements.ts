import { createAccessControl } from "better-auth/plugins/access";

/**
 * Resources and actions governed by CRM authorization.
 *
 * Expressed in Better Auth's access-control statement format so applications
 * can build roles with the same tooling they use for the `admin` and
 * `organization` plugins:
 *
 * ```ts
 * const supportAgent = crmAccessControl.newRole({ contact: ["read"], note: ["read", "create"] });
 * ```
 */
export const crmStatements = {
  contact: ["read", "update"],
  account: ["read", "update"],
  deal: ["read", "create", "update", "delete"],
  activity: ["read", "create"],
  note: ["read", "create", "update", "delete"],
  tag: ["read", "create", "update", "delete", "assign"],
} as const;

export type CrmStatements = typeof crmStatements;
export type CrmResource = keyof CrmStatements;

/** `"<resource>:<action>"`, e.g. `"note:create"`. */
export type CrmAction = {
  [R in CrmResource]: `${R}:${CrmStatements[R][number]}`;
}[CrmResource];

export const crmAccessControl = createAccessControl(crmStatements);
