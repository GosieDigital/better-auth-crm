import { buildCrmSchema } from "./compose";
import type { ResolvedCrmOptions } from "./options";

const cache = new WeakMap<ResolvedCrmOptions, Map<string, readonly string[]>>();

/** Optional (nullable) fields of a CRM model, from the composed schema. */
function optionalFields(options: ResolvedCrmOptions, model: string): readonly string[] {
  let byModel = cache.get(options);
  if (!byModel) {
    byModel = new Map();
    for (const [name, table] of Object.entries(buildCrmSchema(options))) {
      byModel.set(
        name,
        Object.entries(table.fields)
          // A field with a default (the `version` counter) gets its default.
          .filter(
            ([, attribute]) => attribute.required === false && attribute.defaultValue === undefined,
          )
          .map(([field]) => field),
      );
    }
    cache.set(options, byModel);
  }
  return byModel.get(model) ?? [];
}

/**
 * `data` for creating a `model` row, with every optional field it leaves out
 * set to `null`.
 *
 * SQL databases store an omitted column as `NULL` and return it as `null`.
 * Document stores (MongoDB) and the memory adapter store nothing, and return
 * the field as missing. Writing the `null` explicitly makes a record look the
 * same on every adapter: `contact.jobTitle === null` holds everywhere, and
 * compare-and-set guards on `null` match. Activities and notes already write
 * their link columns this way.
 */
export function withExplicitNulls(
  options: ResolvedCrmOptions,
  model: string,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const field of optionalFields(options, model)) {
    if (out[field] === undefined) out[field] = null;
  }
  return out;
}
