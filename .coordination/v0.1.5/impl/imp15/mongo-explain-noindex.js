// IMP-15: explain the captured erasure commands on MongoDB WITHOUT the new
// index, with no application connected (so nothing recreates it).
// Run: docker exec -i imp15-mongo mongosh --quiet imp15 < this file,
// after copying mongodb-find-commands.json to /tmp/commands.json.
const commands = EJSON.parse(fs.readFileSync("/tmp/commands.json", "utf8"));
const INDEX = "crmOutbox_scopeId_createdAt_idx";
if (db.crmOutbox.getIndexes().some((i) => i.name === INDEX)) db.crmOutbox.dropIndex(INDEX);
print(
  `indexes: ${db.crmOutbox
    .getIndexes()
    .map((i) => i.name)
    .join(", ")}`,
);
const seen = new Set();
for (const c of commands) {
  const cmd = { aggregate: c.aggregate, pipeline: c.pipeline, cursor: {} };
  const shape = JSON.stringify(cmd, (k, v) =>
    typeof v === "string" && k !== "aggregate" ? "?" : v,
  );
  if (seen.has(shape)) continue;
  seen.add(shape);
  const r = db.runCommand({ explain: cmd, verbosity: "executionStats" });
  const s = r.stages ? r.stages[0].$cursor : r;
  const st = s.executionStats;
  print(`## ${EJSON.stringify(cmd)}`);
  print(`winningPlan: ${JSON.stringify(s.queryPlanner.winningPlan)}`);
  print(
    `executionStats: totalKeysExamined=${st.totalKeysExamined} totalDocsExamined=${st.totalDocsExamined} nReturned=${st.nReturned} ms=${st.executionTimeMillis}`,
  );
}
print(
  `indexes after: ${db.crmOutbox
    .getIndexes()
    .map((i) => i.name)
    .join(", ")}`,
);
