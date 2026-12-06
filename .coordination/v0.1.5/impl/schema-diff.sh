#!/usr/bin/env bash
# Regenerates the plugin schema of tag v0.1.4 and of the working tree and
# diffs them (audit §R4.3 item 7). Run from the repository root after
# `pnpm install`. Exit status 0 = identical.
set -euo pipefail
root=$(pwd)
work=$(mktemp -d)
out=$(mktemp -d)
trap 'git worktree remove --force "$work" >/dev/null 2>&1 || true; rm -rf "$out"' EXIT
git worktree add -q --force "$work" v0.1.4
ln -s "$root/node_modules" "$work/node_modules"
dump='import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { crm } from "../../src";
const lifecycle = { models: { contact: { stages: ["lead", "customer"] }, company: { stages: ["prospect", "client"] }, deal: { stages: ["open", "won", "lost"], outcomes: { won: "won", lost: "lost" } } } };
const plugin = crm({ companies: true, deals: true, activities: true, notes: true, tags: true, customAttributes: true, segments: true, lifecycle, webhooks: true } as never);
writeFileSync(process.env.OUT as string, JSON.stringify(plugin.schema, (_k, v) => (typeof v === "function" ? "[function]" : v), 2));
it("dump", () => {});'
for tree in "$work" "$root"; do
  name=$([ "$tree" = "$root" ] && echo head || echo v0.1.4)
  printf '%s\n' "$dump" > "$tree/tests/unit/zz-dump-schema.test.ts"
  (cd "$tree" && OUT="$out/$name.json" ./node_modules/.bin/vitest run tests/unit/zz-dump-schema.test.ts --typecheck.enabled=false >/dev/null)
  rm -f "$tree/tests/unit/zz-dump-schema.test.ts"
done
sha256sum "$out/v0.1.4.json" "$out/head.json"
diff "$out/v0.1.4.json" "$out/head.json" && echo "plugin schema identical to v0.1.4"
