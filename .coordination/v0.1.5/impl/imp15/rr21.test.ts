/**
 * IMP-15 / RR-21: MySQL database first migrated with Better Auth 1.6, then
 * Better Auth 1.7.28 with the head code. Does the failing migration stop
 * before the new index is created, and does the documented manual statement
 * create it there? Run by rr21.sh, one STEP per call:
 * - migrate16 (tree with better-auth 1.6.0): create the tables;
 * - migrate17 (head tree, 1.7.28): runMigrations, expected to fail;
 *   records the error and the indexes / tables before and after;
 * - manual: the statement from docs/guides/upgrading.md, 1.6 section;
 * - plan17: plan again with 1.7.28 (records the error or the SQL).
 * Env: STEP, OUT (directory). Database: imp15_rr21 on 127.0.0.1:3306.
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { getMigrations } from "better-auth/db/migration";
import { createPool } from "mysql2";
import { it } from "vitest";
import { crm } from "../../src";

const STEP = process.env.STEP as "migrate16" | "migrate17" | "manual" | "plan17";
const OUT = process.env.OUT as string;
const log = (line: string) => appendFileSync(join(OUT, "rr21-mysql-log.txt"), `${line}\n`);
const options = {
  companies: true,
  deals: true,
  activities: true,
  notes: true,
  tags: true,
  customAttributes: true,
  segments: true,
  lifecycle: { models: { deal: { stages: ["open", "won"] } } },
  webhooks: true,
} as never;

it(`RR-21 ${STEP}`, { timeout: 300_000 }, async () => {
  const pool = createPool({
    uri: "mysql://root:root_password@127.0.0.1:3306/imp15_rr21",
  }).promise();
  const raw = async (sql: string) => (await pool.query(sql))[0] as Record<string, unknown>[];
  const outboxIndexes = async () =>
    (
      await raw(
        "select distinct index_name as n from information_schema.statistics where table_schema = database() and table_name = 'crmOutbox' order by 1",
      )
    ).map((r) => r.n);
  const allIndexes = async () =>
    Number(
      (
        await raw(
          "select count(distinct table_name, index_name) as c from information_schema.statistics where table_schema = database()",
        )
      )[0]?.c,
    );
  try {
    log(`## ${STEP}`);
    log(
      `before: crmOutbox indexes ${JSON.stringify(await outboxIndexes())}; indexes in database: ${await allIndexes()}`,
    );
    if (STEP === "manual") {
      // Exactly as in docs/guides/upgrading.md (Better Auth 1.6, MySQL).
      const statement =
        "CREATE INDEX `crmOutbox_scopeId_createdAt_idx` ON `crmOutbox` (`scopeId`, `createdAt`);";
      log(`statement: ${statement}`);
      await raw(statement);
    } else {
      try {
        const m = await getMigrations({
          database: pool as never,
          plugins: [crm(options)],
        } as never);
        const sql = await m.compileMigrations();
        log(
          `plan: ${sql.split(";").filter((s) => s.trim()).length} statements; mentions scopeId_createdAt: ${sql.includes("scopeId_createdAt")}`,
        );
        if (STEP !== "plan17") await m.runMigrations();
        log("result: ok");
      } catch (error) {
        log(
          `result: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
        );
      }
    }
    log(
      `after: crmOutbox indexes ${JSON.stringify(await outboxIndexes())}; indexes in database: ${await allIndexes()}`,
    );
    const columns = await raw(
      "select column_name as c, column_type as t from information_schema.columns where table_schema = database() and table_name = 'crmOutbox' and column_name in ('scopeId','status','createdAt') order by 1",
    );
    log(`crmOutbox columns: ${columns.map((r) => `${r.c} ${r.t}`).join(", ")}`);
  } finally {
    await pool.end();
  }
});
