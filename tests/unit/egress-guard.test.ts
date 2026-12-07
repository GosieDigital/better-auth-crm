import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listRepoFiles, repoRoot } from "../helpers/repo-files";
import { EGRESS_ALLOWED_FILE, findEgress, isEgressAllowed } from "../helpers/source-guards";

/**
 * T-EGRESS (R-10, VETO-LEG-002, TGAP-16, IMP-01). The library sends data
 * only to webhook endpoints the deployer configures, through
 * `src/modules/webhooks/transport.ts`. No other source file may name a
 * network module (as an import, an `import()`, a `require` or any specifier
 * string, including one built in a template such as `` `node:${name}` ``),
 * load a module through a non-literal specifier, or reference a network
 * global such as `fetch`. A new outbound transmission therefore fails this
 * test until it is reviewed (the legal veto VETO-LEG-002 covers telemetry
 * and any transmission the deployer did not configure).
 */

const sources = listRepoFiles("src", (name) => /\.(c|m)?tsx?$/u.test(name));

describe("T-EGRESS: only the webhook transport reaches the network", () => {
  it("scans the source tree, which contains the transport", () => {
    expect(sources.length).toBeGreaterThan(20);
    expect(sources).toContain(EGRESS_ALLOWED_FILE);
  });

  it("finds no network access outside the transport", () => {
    const findings = sources
      .filter((file) => !isEgressAllowed(file))
      .flatMap((file) => findEgress(file, readFileSync(join(repoRoot, file), "utf8")));
    expect(findings).toEqual([]);
  });

  it("detects the transport's own network access (the guard is not blind)", () => {
    const text = readFileSync(join(repoRoot, EGRESS_ALLOWED_FILE), "utf8");
    const reasons = findEgress(EGRESS_ALLOWED_FILE, text).map((finding) => finding.reason);
    // `node:${name}` and the dynamic import() it feeds.
    expect(reasons).toContain("template literal builds a node: module specifier");
    expect(reasons).toContain("import() with a non-literal specifier");
    // `globalThis.fetch` in crmFetchWebhookTransport.
    expect(reasons).toContain("network global globalThis.fetch");
  });

  describe("fixtures", () => {
    it.each([
      ['import http from "node:http";', "static import"],
      ['import { request } from "https";', "unprefixed builtin"],
      ['export * from "node:dns/promises";', "re-export with subpath"],
      ['const tls = await import("node:tls");', "dynamic import, literal"],
      ['const s = "node:net"; await import(s);', "specifier in a variable"],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
      ["const n = 'dgram'; await import(`node:${n}`);", "template specifier"],
      ["await import(moduleName);", "dynamic import, non-literal"],
      ['const net = require("net");', "require"],
      ["const r = createRequire(import.meta.url);", "createRequire"],
      ['type H = typeof import("node:http2");', "import type"],
      ['import { fetch } from "undici";', "HTTP client package"],
      ["await fetch(url);", "global fetch"],
      ["await globalThis.fetch(url);", "globalThis.fetch"],
      ["const f = fetch; f(url);", "fetch alias"],
      ["new WebSocket(url);", "WebSocket"],
      ["navigator.sendBeacon(url, body);", "sendBeacon"],
      // Audit §R4.6 cases 1–8 (AUD-015-Q03) and their variants.
      ['globalThis["fetch"](url);', "element access on a global object"],
      ["window[name](url);", "element access with a run-time key"],
      ["const g = globalThis; g.fetch(url);", "global object through an alias"],
      ["use(globalThis);", "global object as an argument"],
      ['const h = process.getBuiltinModule("node:" + n);', "process.getBuiltinModule"],
      ["const b = process.binding(n);", "process.binding"],
      ['const l = process["getBuiltinModule"];', "element access on process"],
      ['import { execFileSync } from "node:child_process";', "node:child_process"],
      ['import { spawn } from "child_process";', "child_process"],
      ['eval("fetch")(url);', "eval"],
      ['new Function("return fetch")();', "new Function"],
      ['Function("return fetch")();', "Function call"],
      ["const h = module.require(n);", "module.require, non-literal"],
      ['const f = Reflect.get(globalThis, "fe" + "tch");', "Reflect.get on a global object"],
      ["const f = Reflect.get(target, key);", "Reflect.get with a run-time key"],
      ["const d = Reflect.getOwnPropertyDescriptor(o, k);", "Reflect.getOwnPropertyDescriptor"],
      // IMP-01b (audit §R4.8, `70` §2.3).
      ['import { runInNewContext } from "node:vm";', "node:vm"],
      ['const vm = await import("vm");', "vm, dynamic"],
      ['import { Worker } from "node:worker_threads";', "node:worker_threads"],
      ['new Worker(new URL("data:text/javascript,fetch(u)"));', "data: URL"],
      ['await import("data:text/javascript,export default fetch");', "data: import"],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
      ["await import(`data:text/javascript,${code}`);", "data: template"],
      ['await import("blob:nodedata:1234");', "blob: import"],
      ["const p = globalThis.process; p.getBuiltinModule(n);", "globalThis.process"],
      ["const p = process; p.getBuiltinModule(n);", "process alias"],
      ["const { getBuiltinModule } = process;", "process destructuring"],
      ["use(process);", "process as an argument"],
      ["const m = (0, process).binding;", "process in a comma expression"],
    ])("flags %j (%s)", (code) => {
      expect(findEgress("src/x.ts", code)).not.toEqual([]);
    });

    it.each([
      ["// uses node:http under the hood\nexport const a = 1;", "comment"],
      ['/** @see "node:https" */\nexport const a = 1;', "doc comment"],
      ['const url = "https://example.com/hook";', "URL string"],
      ['const scheme = "https:";', "URL scheme with its colon"],
      ['import { z } from "zod";', "ordinary import"],
      ['const { a } = await import("./local");', "literal relative import()"],
      ["const o = { fetch: 1 }; o.fetch;", "member named fetch"],
      ["function f(options: { fetch?: unknown }) { return options.fetch; }", "option named fetch"],
      ["globalThis.crypto.getRandomValues(bytes);", "plain member of globalThis"],
      ["type K = Awaited<ReturnType<typeof globalThis.crypto.subtle.deriveKey>>;", "type query"],
      ["const run = (fn: Function) => fn;", "Function as a type"],
      ['const v = Reflect.get(target, "name");', "Reflect.get with a literal key"],
      ["const keys = Reflect.ownKeys(target);", "other Reflect method"],
      ['const p = process.env["CRM_SECRET"];', "process.env, not a loader"],
      ['const node = typeof process !== "undefined";', "typeof process"],
      ["type E = typeof process.env;", "process in a type"],
      ['const s = "metadata: value";', "data: not at the start"],
    ])("passes %j (%s)", (code) => {
      expect(findEgress("src/x.ts", code)).toEqual([]);
    });

    it('flags a bare "http" string: it cannot be told apart from a specifier', () => {
      // Outside the transport, write URL schemes with their colon ("http:").
      expect(findEgress("src/x.ts", 'const scheme = "http";')).toEqual([
        { file: "src/x.ts", line: 1, reason: 'network module specifier "http"' },
      ]);
    });
  });
});
