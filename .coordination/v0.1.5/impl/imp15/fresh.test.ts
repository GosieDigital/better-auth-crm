/**
 * IMP-15 evidence item 2: what the head code generates on a FRESH database
 * per adapter (copied by fresh.sh into tests/unit/zz-imp15-fresh.test.ts).
 * SQL adapters: Better Auth's compiled migration. MongoDB: the crmOutbox
 * indexes after the plugin initialized. Memory: the adapter has no indexes;
 * the table definition Better Auth resolves for crmOutbox is dumped.
 * Env: DB (postgres|mysql|sqlite|mongodb|memory), OUT (directory).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { getAuthTables } from "better-auth/db";
import { getMigrations } from "better-auth/db/migration";
import { MongoClient } from "mongodb";
import { createPool as createMysqlPool } from "mysql2";
import { Pool } from "pg";
import { it } from "vitest";
import { crm } from "../../src";

const DB = process.env.DB as string;
const OUT = process.env.OUT as string;
const out = (name: string) => join(OUT, `fresh-${DB}-${name}`);
const secret = "imp15-evidence-secret-0123456789abcdef";
const plugins = [crm({ webhooks: true } as never)];

it(`fresh ${DB}`, { timeout: 120_000 }, async () => {
  if (DB === "mongodb") {
    const client = new MongoClient(
      "mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true",
    );
    await client.connect();
    const db = client.db("imp15fresh");
    await db.dropDatabase();
    const auth = betterAuth({ database: mongodbAdapter(db, { client }), secret, plugins });
    await (auth as unknown as { $context: Promise<unknown> }).$context;
    // The plugin's init (warm-up) runs on Better Auth's init; give it a request.
    await auth.api.getSession({ headers: new Headers() }).catch(() => undefined);
    const indexes = await db
      .collection("crmOutbox")
      .indexes()
      .catch((e) => String(e));
    writeFileSync(out("crmOutbox-indexes.json"), JSON.stringify(indexes, null, 2));
    await client.close();
    return;
  }
  if (DB === "memory") {
    const tables = getAuthTables({ database: memoryAdapter({}), plugins } as never);
    writeFileSync(
      out("crmOutbox-table.json"),
      JSON.stringify(tables.crmOutbox, (_k, v) => (typeof v === "function" ? "[function]" : v), 2),
    );
    return;
  }
  const database =
    DB === "postgres"
      ? new Pool({ connectionString: "postgres://user:password@localhost:5432/imp15fresh" })
      : DB === "mysql"
        ? createMysqlPool("mysql://root:root_password@127.0.0.1:3306/imp15fresh").promise()
        : new DatabaseSync(":memory:");
  const m = await getMigrations({ database: database as never, secret, plugins } as never);
  writeFileSync(out("migration.sql"), await m.compileMigrations());
  await (database as { end?: () => Promise<void> }).end?.();
});
