/**
 * Normalizes a human label into a stable, URL-safe slug.
 * Used for tag (and later segment) identifiers.
 *
 * "  Enterprise Lead! " → "enterprise-lead"
 */
export function toSlug(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
