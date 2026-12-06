#!/usr/bin/env bash
# IMP-15 / D-106: PostgreSQL plan of the contact.deleted lookup
# (findCrmContactDeletedEvent) with the new index present.
# Prerequisite: `run.sh postgres <outdir> 10000` has built database imp15
# (20 scopes x 10,000 crmOutbox rows) on localhost:5432 (user/password).
# This script changes evidence data: it makes 3 rows of scope s07
# contact.deleted events (idempotent), creates the index if missing, runs
# ANALYZE, then EXPLAIN ANALYZE for s05 (0 matches) and s07 (3 matches),
# each also with enable_sort=off to show the alternative plan's cost.
# Usage: pg-lookup-probe.sh <outfile>
set -euo pipefail
export PGPASSWORD=password
P="psql -h localhost -U user -d imp15 -At"
q() { echo "select \"primary\".* from (select * from \"crmOutbox\" where (\"crmOutbox\".\"scopeId\" = '$1' and \"crmOutbox\".\"event\" = 'contact.deleted') order by \"createdAt\" asc limit 102) as \"primary\" order by \"createdAt\" asc"; }
{
  echo "# PostgreSQL: findCrmContactDeletedEvent with crmOutbox_scopeId_createdAt_idx present"
  $P -c "select version()"
  $P -c 'create index if not exists "crmOutbox_scopeId_createdAt_idx" on "crmOutbox" ("scopeId", "createdAt")'
  $P -c 'update "crmOutbox" set event = $$contact.deleted$$ where id in (select id from "crmOutbox" where "scopeId" = $$s07$$ order by "createdAt", id offset 5000 limit 3)'
  $P -c 'analyze "crmOutbox"'
  $P -c 'select "scopeId", count(*) filter (where event = $$contact.deleted$$) as deleted_events, count(*) as rows from "crmOutbox" where "scopeId" in ($$s05$$, $$s07$$) group by 1 order by 1'
  $P -c 'select indexname from pg_indexes where tablename = $$crmOutbox$$ order by 1'
  for s in s05 s07; do
    echo "== scope $s, planner's choice"
    $P -c "explain (analyze, buffers, costs off, timing off) $(q $s)"
    echo "== scope $s, enable_sort = off (alternative plan, comparison only)"
    $P -c "set enable_sort = off" -c "explain (analyze, buffers, costs off, timing off) $(q $s)"
  done
} > "$1" 2>&1
grep -E "^==|Index Scan|Execution Time" "$1"
