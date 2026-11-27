/**
 * Display name of a contact: "First Last", else the email, else `null`.
 * Derived, never stored, so it cannot drift from the underlying fields.
 * Pure and dependency-free: safe for client bundles.
 */
export function crmContactDisplayName(contact: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}): string | null {
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ").trim();
  return name || contact.email || null;
}
