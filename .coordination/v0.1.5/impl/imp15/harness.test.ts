/**
 * IMP-15 evidence harness (D-100 Q-05 as amended by D-104). Copied by
 * run.sh into a tree's tests/unit/ as zz-imp15.test.ts, run there, deleted.
 * It runs in the v0.1.4 tree and in the head tree: it imports only `crm`.
 *
 * Env: DB (postgres|mysql|sqlite|mongodb), PHASE, OUT (a directory).
 * Phases:
 * - v014:     (v0.1.4 tree) create the v0.1.4 tables with Better Auth's
 *             migrator and fill the outbox: 20 scopes × ROWS events.
 * - head:     (head tree) plan the migration, erase once BEFORE it (works,
 *             EXPLAIN without the index), run it, erase again (EXPLAIN with).
 * - rollback: (head tree) drop the index, EXPLAIN and erase again, then
 *             re-plan the migration (it must offer the index again).
 * - v014check:(v0.1.4 tree) the v0.1.4 code plans no change on this DB.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { getMigrations } from "better-auth/db/migration";
import { MongoClient } from "mongodb";
import { createPool as createMysqlPool } from "mysql2";
import { Pool } from "pg";
import { it } from "vitest";
import { crm } from "../../src";

const DB = process.env.DB as "postgres" | "mysql" | "sqlite" | "mongodb";
const PHASE = process.env.PHASE as string;
const OUT = process.env.OUT as string;
const ROWS = Number(process.env.ROWS ?? 10_000);
const SCOPES = 20;
const TARGET_SCOPE = "s05";
const TARGET = "ctarget";
const INDEX = "crmOutbox_scopeId_createdAt_idx";
mkdirSync(OUT, { recursive: true });
const file = (name: string) => join(OUT, `${DB}-${PHASE}-${name}`);
const log = (line: string) => appendFileSync(file("log.txt"), `${line}\n`);

const PG_URL = "postgres://user:password@localhost:5432/imp15";
const MYSQL_URL = "mysql://root:root_password@127.0.0.1:3306/imp15";
const MONGO_URL = "mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true";
const SQLITE_FILE = join(OUT, "imp15.sqlite");

const captured: { sql: string; params: unknown[] }[] = [];
const isOutboxSelect = (sql: string) => /^select/i.test(sql.trim()) && /crmOutbox/.test(sql);

function pgPool() {
  const pool = new Pool({ connectionString: PG_URL, max: 4 });
  const connect = pool.connect.bind(pool);
  const wrapClient = (client: import("pg").PoolClient) => {
    const query = client.query.bind(client);
    if (!(client as { __wrapped?: boolean }).__wrapped) {
      (client as { __wrapped?: boolean }).__wrapped = true;
      // Pass every argument on: `pool.query` calls `client.query(text, values, callback)`.
      client.query = ((sql: unknown, ...rest: unknown[]) => {
        const params = rest[0];
        const text = typeof sql === "string" ? sql : (sql as { text?: string })?.text;
        if (typeof text === "string" && isOutboxSelect(text))
          captured.push({
            sql: text,
            params:
              (Array.isArray(params) ? params : undefined) ??
              (sql as { values?: unknown[] })?.values ??
              [],
          });
        return (query as (...a: unknown[]) => unknown)(sql, ...rest);
      }) as typeof client.query;
    }
    return client;
  };
  // `pool.query` calls `connect` with a callback; Kysely awaits it.
  pool.connect = ((
    callback?: (err: Error | undefined, client?: unknown, done?: unknown) => void,
  ) => {
    if (callback)
      return connect((err, client, done) =>
        callback(err, client ? wrapClient(client) : client, done),
      );
    return connect().then(wrapClient);
  }) as typeof pool.connect;
  return pool;
}

function mysqlPool() {
  // Better Auth takes a mysql2/promise pool; Kysely uses its callback `.pool`.
  const promisePool = createMysqlPool({
    uri: MYSQL_URL,
    connectionLimit: 4,
    timezone: "Z",
  }).promise();
  const pool = (promisePool as unknown as { pool: ReturnType<typeof createMysqlPool> }).pool;
  const getConnection = pool.getConnection.bind(pool);
  pool.getConnection = ((cb: (err: unknown, conn: unknown) => void) =>
    getConnection((err, conn) => {
      if (conn && !(conn as { __wrapped?: boolean }).__wrapped) {
        (conn as { __wrapped?: boolean }).__wrapped = true;
        const q = conn.query.bind(conn);
        conn.query = ((sql: unknown, params: unknown, cb2: unknown) => {
          const text = typeof sql === "string" ? sql : (sql as { sql?: string })?.sql;
          if (typeof text === "string" && isOutboxSelect(text))
            captured.push({ sql: text, params: Array.isArray(params) ? params : [] });
          return (q as (...a: unknown[]) => unknown)(sql, params, cb2);
        }) as typeof conn.query;
      }
      cb(err, conn);
    })) as typeof pool.getConnection;
  return promisePool;
}

const mongoCommands: Record<string, unknown>[] = [];
async function mongo() {
  const client = new MongoClient(MONGO_URL, { monitorCommands: true });
  client.on("commandStarted", (event) => {
    // Better Auth's MongoDB adapter reads with `aggregate` (findMany).
    if (
      (event.commandName === "find" && event.command.find === "crmOutbox") ||
      (event.commandName === "aggregate" && event.command.aggregate === "crmOutbox")
    )
      mongoCommands.push({ ...event.command });
  });
  await client.connect();
  return { client, db: client.db("imp15") };
}

const options = () =>
  ({
    companies: true,
    deals: true,
    activities: true,
    notes: true,
    tags: true,
    customAttributes: true,
    segments: true,
    lifecycle: { models: { deal: { stages: ["open", "won"] } } },
    webhooks: { transport: async () => ({ status: 200 }) },
    scope: { resolve: () => null },
  }) as never;

async function setup() {
  if (DB === "postgres") {
    const pool = pgPool();
    return {
      database: pool,
      raw: (sql: string, p: unknown[] = []) => pool.query(sql, p).then((r) => r.rows),
      close: () => pool.end(),
    };
  }
  if (DB === "mysql") {
    const pool = mysqlPool();
    return {
      database: pool,
      raw: (sql: string, p: unknown[] = []) => pool.query(sql, p).then((r) => r[0] as unknown[]),
      close: () => pool.end(),
    };
  }
  if (DB === "sqlite") {
    const db = new DatabaseSync(SQLITE_FILE);
    const prepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      const statement = prepare(sql);
      if (isOutboxSelect(sql)) {
        const all = statement.all.bind(statement);
        statement.all = ((...params: never[]) => {
          captured.push({ sql, params });
          return all(...params);
        }) as typeof statement.all;
      }
      return statement;
    }) as typeof db.prepare;
    return {
      database: db,
      raw: async (sql: string, p: unknown[] = []) => {
        const stmt = db.prepare(sql);
        return /^\s*(select|explain|pragma)/i.test(sql)
          ? stmt.all(...(p as never[]))
          : [stmt.run(...(p as never[]))];
      },
      close: async () => db.close(),
    };
  }
  const { client, db } = await mongo();
  return {
    database: mongodbAdapter(db, { client }),
    raw: async () => [],
    close: () => client.close(),
    client,
    db,
  };
}

let sqliteHandle: DatabaseSync | undefined;
async function setupSqliteOnly() {
  sqliteHandle ??= new DatabaseSync(SQLITE_FILE);
  return sqliteHandle;
}

const q = (name: string) => (DB === "mysql" ? `\`${name}\`` : `"${name}"`);

async function populate(
  raw: (sql: string, p?: unknown[]) => Promise<unknown[]>,
  mongoDb?: unknown,
) {
  const base = Date.UTC(2026, 0, 1);
  const cols = [
    "id",
    "scopeId",
    "eventId",
    "event",
    "payload",
    "status",
    "attempts",
    "availableAt",
    "createdAt",
    "updatedAt",
  ];
  const row = (s: number, i: number) => {
    const scopeId = `s${String(s).padStart(2, "0")}`;
    const contactId = scopeId === TARGET_SCOPE && i % 333 === 0 ? TARGET : `c${s}_${i}`;
    const payload = JSON.stringify({
      json: JSON.stringify({
        contact: { id: contactId, email: `p${i}@example.com` },
        changes: ["email"],
      }),
    });
    // Three events share each second: tie groups for the keyset's id order.
    const createdAt = new Date(base + Math.floor(i / 3) * 1000);
    return [
      `o${s}_${i}`,
      scopeId,
      `evt_${s}_${i}`,
      "contact.updated",
      payload,
      "processed",
      0,
      createdAt,
      createdAt,
      createdAt,
    ];
  };
  if (DB === "mongodb") {
    const db = mongoDb as import("mongodb").Db;
    for (let s = 0; s < SCOPES; s++) {
      const docs = [];
      for (let i = 0; i < ROWS; i++) {
        const [
          id,
          scopeId,
          eventId,
          event,
          payload,
          status,
          attempts,
          availableAt,
          createdAt,
          updatedAt,
        ] = row(s, i);
        docs.push({
          _id: new (await import("mongodb")).ObjectId(),
          legacyId: id,
          scopeId,
          eventId,
          event,
          payload: JSON.parse(payload as string),
          status,
          attempts,
          availableAt,
          createdAt,
          updatedAt,
        });
      }
      await db.collection("crmOutbox").insertMany(docs);
    }
    return;
  }
  // SQLite has no date type: store what Better Auth's adapter stores.
  let sqliteDate = (d: Date): unknown => d.toISOString();
  if (DB === "sqlite") {
    const auth = betterAuth({
      database: (await setupSqliteOnly()) as never,
      secret: "imp15-evidence-secret-0123456789abcdef",
      plugins: [crm(options())],
    }) as unknown as {
      $context: Promise<{ adapter: { create: (a: unknown) => Promise<unknown> } }>;
    };
    const { adapter } = await auth.$context;
    const probe = new Date(Date.UTC(2020, 0, 1));
    await adapter.create({
      model: "crmOutbox",
      data: {
        scopeId: "probe",
        eventId: "probe",
        event: "x",
        payload: { json: "{}" },
        status: "processed",
        attempts: 0,
        availableAt: probe,
        createdAt: probe,
        updatedAt: probe,
      },
    });
    const stored = (
      (await raw(`select "createdAt" as c from "crmOutbox" where "scopeId" = 'probe'`)) as {
        c: unknown;
      }[]
    )[0]?.c;
    log(`sqlite stores dates as ${typeof stored}: ${String(stored)}`);
    if (typeof stored === "number") sqliteDate = (d) => d.getTime();
    else if (typeof stored === "string" && !stored.includes("T"))
      sqliteDate = (d) => d.toISOString().replace("T", " ").replace("Z", "");
    await raw(`delete from "crmOutbox" where "scopeId" = 'probe'`);
  }
  const batch = 500;
  for (let s = 0; s < SCOPES; s++) {
    for (let start = 0; start < ROWS; start += batch) {
      const values: unknown[] = [];
      const tuples: string[] = [];
      for (let i = start; i < Math.min(ROWS, start + batch); i++) {
        const r = row(s, i).map((v) => (DB === "sqlite" && v instanceof Date ? sqliteDate(v) : v));
        const n = values.length;
        tuples.push(`(${r.map((_, k) => (DB === "postgres" ? `$${n + k + 1}` : "?")).join(",")})`);
        values.push(...r);
      }
      await raw(
        `insert into ${q("crmOutbox")} (${cols.map(q).join(",")}) values ${tuples.join(",")}`,
        values,
      );
    }
  }
}

async function indexes(raw: (sql: string, p?: unknown[]) => Promise<unknown[]>, db?: unknown) {
  if (DB === "postgres")
    return raw(
      `select indexname, indexdef from pg_indexes where tablename = 'crmOutbox' order by indexname`,
    );
  if (DB === "mysql")
    return raw(
      `select index_name, group_concat(column_name order by seq_in_index) as cols from information_schema.statistics where table_schema = 'imp15' and table_name = 'crmOutbox' group by index_name order by index_name`,
    );
  if (DB === "sqlite")
    return raw(
      `select name, sql from sqlite_master where type = 'index' and tbl_name = 'crmOutbox' order by name`,
    );
  return (db as import("mongodb").Db).collection("crmOutbox").indexes();
}

async function count(raw: (sql: string, p?: unknown[]) => Promise<unknown[]>, db?: unknown) {
  if (DB === "mongodb")
    return (db as import("mongodb").Db).collection("crmOutbox").countDocuments();
  const rows = (await raw(`select count(*) as n from ${q("crmOutbox")}`)) as { n: unknown }[];
  return Number(rows[0]?.n);
}

type ExplainStage = {
  queryPlanner?: { winningPlan?: unknown };
  executionStats?: Record<string, unknown>;
};
type Explained = ExplainStage & { stages?: { $cursor?: ExplainStage }[] };

/** EXPLAIN of each distinct captured statement shape (first occurrence). */
async function explain(
  label: string,
  raw: (sql: string, p?: unknown[]) => Promise<unknown[]>,
  db?: unknown,
) {
  const out: string[] = [];
  if (DB === "mongodb") {
    const seen = new Set<string>();
    const { EJSON } = (await import("mongodb")).BSON;
    if (label === "after")
      writeFileSync(join(OUT, "mongodb-find-commands.json"), EJSON.stringify(mongoCommands));
    const commands =
      mongoCommands.length > 0
        ? mongoCommands
        : (EJSON.parse(
            (await import("node:fs")).readFileSync(join(OUT, "mongodb-find-commands.json"), "utf8"),
          ) as Record<string, unknown>[]);
    for (const command of commands) {
      const {
        lsid,
        $clusterTime,
        $db,
        txnNumber,
        startTransaction,
        autocommit,
        readConcern,
        ...cmd
      } = command as Record<string, unknown>;
      void lsid;
      void $clusterTime;
      void $db;
      void txnNumber;
      void startTransaction;
      void autocommit;
      void readConcern;
      const shape = JSON.stringify(cmd, (_k, v) =>
        typeof v === "string" && _k !== "aggregate" && _k !== "find" ? "?" : v,
      );
      if (seen.has(shape)) continue;
      seen.add(shape);
      const explainable = cmd.aggregate
        ? { aggregate: cmd.aggregate, pipeline: cmd.pipeline, cursor: {} }
        : cmd;
      const result = (await (db as import("mongodb").Db).command({
        explain: explainable,
        verbosity: "executionStats",
      })) as Explained;
      const stage = result.stages?.[0]?.$cursor ?? result;
      const stats: Record<string, unknown> = stage.executionStats ?? result.executionStats ?? {};
      out.push(
        `## ${EJSON.stringify(explainable)}\nwinningPlan: ${JSON.stringify(stage.queryPlanner?.winningPlan)}\nexecutionStats: totalKeysExamined=${stats.totalKeysExamined} totalDocsExamined=${stats.totalDocsExamined} nReturned=${stats.nReturned} ms=${stats.executionTimeMillis}`,
      );
    }
  } else {
    const seen = new Set<string>();
    for (const { sql, params } of captured) {
      const shape = sql.replace(/\$\d+/g, "?");
      if (seen.has(shape)) continue;
      seen.add(shape);
      const prefix =
        DB === "postgres"
          ? "explain (analyze, buffers, costs off, timing off)"
          : DB === "mysql"
            ? "explain analyze"
            : "explain query plan";
      const plan = (await raw(`${prefix} ${sql}`, params)) as Record<string, unknown>[];
      out.push(
        `## ${sql}\nparams: ${JSON.stringify(params.map((p) => (p instanceof Date ? p.toISOString() : p)))}\n${plan.map((r) => Object.values(r).join(" | ")).join("\n")}`,
      );
    }
  }
  writeFileSync(file(`explain-${label}.txt`), `${out.join("\n\n")}\n`);
}

async function erase(
  auth: { api: Record<string, (a: unknown) => Promise<unknown>> },
  label: string,
) {
  captured.length = 0;
  mongoCommands.length = 0;
  const started = performance.now();
  const result = await auth.api.crmEraseContact({
    body: { scopeId: TARGET_SCOPE, contactId: TARGET },
  });
  const ms = Math.round(performance.now() - started);
  log(
    `erase ${label}: ${ms} ms; outbox selects ${DB === "mongodb" ? mongoCommands.length : captured.length}; result ${JSON.stringify(result)}`,
  );
}

it(`IMP-15 ${DB} ${PHASE}`, { timeout: 1_800_000 }, async () => {
  const env = await setup();
  const opts = {
    database: env.database as never,
    secret: "imp15-evidence-secret-0123456789abcdef",
    plugins: [crm(options())],
  };
  try {
    if (PHASE === "v014") {
      if (DB !== "mongodb") {
        const m = await getMigrations(opts as never);
        writeFileSync(file("migration.sql"), await m.compileMigrations());
        await m.runMigrations();
      }
      await populate(env.raw, (env as { db?: unknown }).db);
      if (DB === "mongodb") {
        // As an application on v0.1.4 would: a write through Better Auth's
        // adapter creates the indexes this version declares.
        const auth = betterAuth(opts as never) as unknown as {
          $context: Promise<{
            adapter: {
              create: (a: unknown) => Promise<{ id: string }>;
              delete: (a: unknown) => Promise<void>;
            };
          }>;
        };
        const { adapter } = await auth.$context;
        const now = new Date();
        const probe = await adapter.create({
          model: "crmOutbox",
          data: {
            scopeId: "probe",
            eventId: "probe",
            event: "x",
            payload: { json: "{}" },
            status: "processed",
            attempts: 0,
            availableAt: now,
            createdAt: now,
            updatedAt: now,
          },
        });
        await adapter.delete({ model: "crmOutbox", where: [{ field: "id", value: probe.id }] });
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (DB === "postgres") await env.raw("analyze");
      if (DB === "mysql") await env.raw("analyze table `crmOutbox`");
      if (DB === "sqlite") await env.raw("analyze");
      log(`outbox rows: ${await count(env.raw, (env as { db?: unknown }).db)}`);
      writeFileSync(
        file("indexes.json"),
        JSON.stringify(await indexes(env.raw, (env as { db?: unknown }).db), null, 2),
      );
      return;
    }
    if (PHASE === "v014check") {
      if (DB !== "mongodb") {
        const m = await getMigrations(opts as never);
        log(
          `v0.1.4 plan: toBeCreated=${m.toBeCreated.length} toBeAdded=${m.toBeAdded.length}; sql=${JSON.stringify(await m.compileMigrations())}`,
        );
      }
      writeFileSync(
        file("indexes.json"),
        JSON.stringify(await indexes(env.raw, (env as { db?: unknown }).db), null, 2),
      );
      return;
    }
    const auth = betterAuth(opts as never) as unknown as {
      api: Record<string, (a: unknown) => Promise<unknown>>;
    };
    const db = (env as { db?: unknown }).db;
    if (PHASE === "head") {
      log(`outbox rows before: ${await count(env.raw, db)}`);
      if (DB !== "mongodb") {
        const m = await getMigrations(opts as never);
        log(`plan: toBeCreated=${m.toBeCreated.length} toBeAdded=${m.toBeAdded.length}`);
        writeFileSync(file("migration.sql"), await m.compileMigrations());
        writeFileSync(
          file("indexes-before.json"),
          JSON.stringify(await indexes(env.raw, db), null, 2),
        );
        await erase(auth, "before migration");
        await explain("before", env.raw);
        const started = performance.now();
        await m.runMigrations();
        log(`migration ran in ${Math.round(performance.now() - started)} ms`);
        if (DB === "postgres") await env.raw("analyze");
        if (DB === "mysql") await env.raw("analyze table `crmOutbox`");
        if (DB === "sqlite") await env.raw("analyze");
      } else {
        writeFileSync(
          file("indexes-before.json"),
          JSON.stringify(await indexes(env.raw, db), null, 2),
        );
        // Better Auth 1.7's adapter creates the index on its first write to
        // the outbox: this erasure's scan runs before that write.
        await erase(auth, "first after upgrade (scan runs before the adapter creates the index)");
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      await erase(auth, "after migration (1st)");
      await erase(auth, "after migration (2nd)");
      await explain("after", env.raw, db);
      writeFileSync(
        file("indexes-after.json"),
        JSON.stringify(await indexes(env.raw, db), null, 2),
      );
      log(`outbox rows after: ${await count(env.raw, db)}`);
      return;
    }
    if (PHASE === "rollback") {
      if (DB === "postgres") await env.raw(`drop index "${INDEX}"`);
      if (DB === "mysql") await env.raw(`drop index \`${INDEX}\` on \`crmOutbox\``);
      if (DB === "sqlite") await env.raw(`drop index "${INDEX}"`);
      if (DB === "mongodb")
        await (db as import("mongodb").Db).collection("crmOutbox").dropIndex(INDEX);
      writeFileSync(
        file("indexes-dropped.json"),
        JSON.stringify(await indexes(env.raw, db), null, 2),
      );
      if (DB !== "mongodb") {
        await erase(auth, "after rollback");
        await explain("rolledback", env.raw, db);
        const m = await getMigrations(opts as never);
        log(`re-plan after rollback: ${JSON.stringify(await m.compileMigrations())}`);
      } else {
        // The head phase's find commands, explained without the index.
        await explain("rolledback", env.raw, db);
        // Better Auth 1.7's MongoDB adapter creates the index again on use.
        await erase(auth, "after rollback (adapter recreates the index)");
        writeFileSync(
          file("indexes-recreated.json"),
          JSON.stringify(await indexes(env.raw, db), null, 2),
        );
      }
      log(`outbox rows: ${await count(env.raw, db)}`);
      return;
    }
    throw new Error(`unknown PHASE ${PHASE}`);
  } finally {
    await env.close();
  }
});
