#!/usr/bin/env bash
# IMP-15 evidence item 8: erasure perf tests (tests/perf) on every adapter,
# head code (fresh databases, so the new index exists on the SQL adapters
# and MongoDB; the memory adapter has no indexes). Usage: perf.sh <outdir>
set -uo pipefail
out=$(realpath -m "$1"); mkdir -p "$out"; rm -f "$out/perf-"*
for a in sqlite postgres mysql mongodb; do
  CRM_PERF=1 CRM_PERF_ROWS=1000,10000 CRM_TEST_ADAPTERS=$a CRM_PERF_OUT="$out/perf-$a.jsonl" \
    ./node_modules/.bin/vitest run tests/perf --typecheck.enabled=false > "$out/perf-$a-vitest.txt" 2>&1
  echo "perf $a exit $?"
done
