import { describe, expect, it } from "vitest";
import { findClaims, findEgress } from "../helpers/source-guards";

/**
 * Independent audit evidence for IMP-01 (50-audit-report.md §R4.6). Same
 * convention as the other audit tests: each case asserts the CURRENT
 * behaviour, so a passing test is the reproduction of a guard gap. When the
 * guard is fixed, move the case into the guard's positive fixtures and
 * invert it here (expect a finding), never delete it.
 *
 * Inverted by the IMP-01 rework (AUD-015-Q03, AUD-015-D02): every case is
 * now found; each is also a positive fixture in egress-guard.test.ts or
 * claims-guard.test.ts.
 */

const egressBypasses: Record<string, string> = {
  "element access on a global object": `export const f = () => globalThis["fetch"]("https://x.invalid");`,
  "global object through an alias": `const g = globalThis; export const f = () => g.fetch("https://x.invalid");`,
  "process.getBuiltinModule with a built specifier": `const n = ["ht", "tps"].join(""); export const h = process.getBuiltinModule("node:" + n);`,
  "node:child_process": `import { execFileSync } from "node:child_process"; export const f = () => execFileSync("curl", ["https://x.invalid"]);`,
  eval: `export const f = () => eval("fetch")("https://x.invalid");`,
  "Function constructor": `export const f = new Function("return fetch")();`,
  "module.require with a non-literal specifier": `declare const module: { require(id: string): unknown }; const n = "ht" + "tp"; export const h = module.require(n);`,
  "Reflect.get on a global object": `export const f = Reflect.get(globalThis, "fe" + "tch");`,
};

const claimBypasses: Record<string, string> = {
  "Markdown link around the law": "This plugin is [GDPR](https://gdpr.eu) compliant.",
  "HTML tag between the words": "This plugin is GDPR<br>compliant.",
  "HTML entity space": "This plugin is GDPR&nbsp;compliant.",
  "Unicode non-breaking hyphen": "A GDPR‑compliant CRM.",
  "spaced en dash": "A GDPR – compliant CRM.",
  "allowlist pair spanning a setext heading": [
    "<!-- claims-allowlist:start -->",
    "A quotation.",
    "",
    "New section",
    "===========",
    "We are GDPR compliant.",
    "<!-- claims-allowlist:end -->",
  ].join("\n"),
};

describe("AUD-015-IMP01 (inverted, IMP-01 rework): T-EGRESS finds these egress paths", () => {
  for (const [name, code] of Object.entries(egressBypasses)) {
    it(name, () => {
      expect(findEgress("src/example.ts", code)).not.toEqual([]);
    });
  }
});

describe("AUD-015-IMP01 (inverted, IMP-01 rework): T-CLAIMS finds these forms", () => {
  for (const [name, text] of Object.entries(claimBypasses)) {
    it(name, () => {
      const result = (() => {
        try {
          return findClaims("README.md", text);
        } catch (error) {
          // The setext case is rejected as a section-spanning pair.
          return [{ file: "README.md", match: String(error) }];
        }
      })();
      expect(result).not.toEqual([]);
    });
  }
});
