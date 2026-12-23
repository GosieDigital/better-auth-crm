/** The parts of the two database handles Better Auth's test helper passes. */
type SqlHandle = {
  /** `node:sqlite`. */
  prepare?(text: string): { all(...values: string[]): Record<string, unknown>[] };
  /** Kysely, for PostgreSQL (`pg`) and MySQL (`mysql2`). */
  type?: "postgres" | "mysql";
  db?: { executeQuery(query: unknown): Promise<{ rows: Record<string, unknown>[] }> };
};

export interface RawSql {
  type: "sqlite" | "postgres" | "mysql";
  /** Runs one statement on the instance's own database, past Better Auth and the CRM. */
  query(text: string, values?: string[]): Promise<Record<string, unknown>[]>;
}

/** Raw SQL on the database of a test instance (`createCrmTestInstance`, not MongoDB). */
export function rawSql(auth: unknown): RawSql {
  const { database } = (auth as { options: { database: SqlHandle } }).options;
  const { db, type } = database;
  if (db && type) {
    return {
      type,
      query: async (text, values = []) => {
        const query = { kind: "RawNode", sqlFragments: [text], parameters: [] };
        const run = { sql: text, parameters: values, query, queryId: {} };
        return (await db.executeQuery(run)).rows;
      },
    };
  }
  if (!database.prepare) throw new Error("not an SQL database");
  return {
    type: "sqlite",
    query: async (text, values = []) => database.prepare?.(text).all(...values) ?? [],
  };
}
