import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { listRepoFiles, repoRoot } from "../helpers/repo-files";

/**
 * IMP-08 (R-02, M-4; acceptance "every statement backed by a test or code
 * reference"): the erasure and retention guides cite their evidence as
 * `` `tests/…` › "test name" `` or `` `src/…` ``. Each cited test file must
 * exist and still contain a test of exactly that name, so renaming or
 * removing a test breaks this test instead of silently orphaning the doc.
 */

const GUIDES = [
  "docs/guides/erasure.md",
  "docs/guides/retention.md",
  "docs/architecture/security.md",
  "docs/adr/0038-contact-erasure-contract.md",
  "docs/guides/privacy.md",
  "docs/guides/scope-purge.md",
];

/** Joins soft-wrapped lines so a citation split over lines is still found. */
function flatten(text: string): string {
  return text.replace(/\s*\n\s*/g, " ");
}

function citations(text: string) {
  const flat = flatten(text);
  const tests: { file: string; name: string }[] = [];
  // `file` › "name"; further names may follow as › "name" or ; › "name".
  for (const match of flat.matchAll(/`(tests\/[^`]+\.ts)`((?:\s*;?\s*›\s*"[^"]+")+)/g)) {
    const file = match[1] as string;
    for (const name of (match[2] as string).matchAll(/›\s*"([^"]+)"/g)) {
      tests.push({ file, name: name[1] as string });
    }
  }
  const sources = [...flat.matchAll(/`(src\/[^`]+\.ts)`/g)].map((m) => m[1] as string);
  return { tests, sources };
}

/** Removes block comments and whole-line `//` comments (a commented-out test is no evidence). */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** The index of the `)` closing the `(` at `open`, skipping string and template literals. */
function closingParen(source: string, open: number): number {
  let depth = 0;
  for (let k = open; k < source.length; k++) {
    const c = source[k];
    if (c === '"' || c === "'" || c === "`") {
      for (k++; k < source.length && source[k] !== c; k++) if (source[k] === "\\") k++;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return k;
  }
  return source.length;
}

const INACTIVE = new Set(["skip", "todo", "fails", "skipIf", "runIf"]);

/**
 * The titles of the active tests and suites a file declares (it/test/describe
 * with a string literal). Titles under `.skip`, `.todo` or `.fails`, inside
 * a skipped `describe`, or commented out are left out (AUD-015-D07).
 */
function titles(file: string): Set<string> {
  const source = stripComments(readFileSync(join(repoRoot, file), "utf8"));
  const skipped: [number, number][] = [];
  for (const m of source.matchAll(/\bdescribe\.(skip|todo|skipIf|runIf)\s*\(/g)) {
    let open = (m.index as number) + m[0].length - 1;
    // `describe.skipIf(cond)(name, fn)`: the suite is the second call. A
    // conditional suite may not run, so it is no evidence (Auditor R18).
    if (m[1] === "skipIf" || m[1] === "runIf") {
      open = source.indexOf("(", closingParen(source, open) + 1);
      if (open < 0) continue;
    }
    skipped.push([open, closingParen(source, open)]);
  }
  const found = new Set<string>();
  for (const m of source.matchAll(
    /\b(?:it|test|describe)(?:\.(each|for)\([^)]*\))?(?:\.(\w+))?\(\s*\n?\s*(["'`])((?:\\.|(?!\3).)*)\3/gs,
  )) {
    if (m[2] && INACTIVE.has(m[2])) continue;
    const at = m.index as number;
    if (skipped.some(([from, to]) => at > from && at < to)) continue;
    found.add((m[4] as string).replace(/\\(.)/g, "$1"));
  }
  return found;
}

/** The rows of the erasure guide's §2 store table: the store and its evidence cell. */
function storeRows(text: string): { store: string; evidence: string }[] {
  const start = text.indexOf("## 2. ");
  const section = text.slice(start, text.indexOf("\n## 3. ", start));
  return section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) => {
      const cells = line
        .split(/(?<!\\)\|/)
        .slice(1, -1)
        .map((cell) => cell.trim());
      return { store: cells[0] ?? "", evidence: cells[cells.length - 1] ?? "" };
    });
}

/** `tests/…ts` references in a text that are not followed by `›` and a quoted name. */
function malformed(text: string): string[] {
  return [...flatten(text).matchAll(/`(tests\/[^`]+\.ts)`(?!\s*›\s*")/g)].map((m) => m[0]);
}

describe.each(GUIDES.filter((guide) => existsSync(join(repoRoot, guide))))(
  "IMP-08 evidence in %s",
  (guide) => {
    const text = readFileSync(join(repoRoot, guide), "utf8");
    const { tests, sources } = citations(text);

    it("cites evidence", () => {
      expect(tests.length + sources.length).toBeGreaterThan(0);
    });

    it.each(tests.map((t) => [t.file, t.name]))("%s › %s exists", (file, name) => {
      expect(existsSync(join(repoRoot, file)), file).toBe(true);
      expect([...titles(file)]).toContain(name);
    });

    it.each(sources.map((s) => [s]))("%s exists", (file) => {
      expect(existsSync(join(repoRoot, file)), file).toBe(true);
    });
  },
);

describe("IMP-08 store table (AUD-015-D07)", () => {
  const rows = storeRows(readFileSync(join(repoRoot, "docs/guides/erasure.md"), "utf8"));

  it("has its rows", () => {
    expect(rows.length).toBeGreaterThanOrEqual(10);
  });

  it.each(rows.map((row) => [row.store, row.evidence]))(
    "%s: the evidence cell holds a well-formed citation",
    (_store, evidence) => {
      const { tests, sources } = citations(evidence);
      expect(tests.length + sources.length).toBeGreaterThan(0);
      expect(malformed(evidence)).toEqual([]);
    },
  );
});

describe("IMP-08 evidence checker", () => {
  it("finds citations split over lines and several names per file", () => {
    const { tests } = citations(
      '(`tests/a.test.ts` › "one\ntwo"; › "three") and `tests/b.test.ts`\n› "four"',
    );
    expect(tests).toEqual([
      { file: "tests/a.test.ts", name: "one two" },
      { file: "tests/a.test.ts", name: "three" },
      { file: "tests/b.test.ts", name: "four" },
    ]);
  });

  it("ignores skipped, todo, failing and commented-out tests (AUD-015-D07)", () => {
    const dir = mkdtempSync(join(tmpdir(), "evidence-"));
    const file = join(dir, "sample.test.ts");
    writeFileSync(
      file,
      [
        'it("active", () => {});',
        'it.skip("skipped", () => {});',
        'it.todo("todo");',
        'it.fails("failing", () => {});',
        '// it("commented", () => {});',
        '/* it("block", () => {}); */',
        'describe.skip("off", () => { it("inside skipped describe", () => {}); });',
        'describe.skipIf(true)("maybe", () => { it("inside skipIf describe", () => {}); });',
        'describe.runIf(flag())("maybe2", () => { it("inside runIf describe", () => {}); });',
      ].join("\n"),
    );
    const set = titles(relative(repoRoot, file));
    rmSync(dir, { recursive: true, force: true });
    expect([...set]).toEqual(["active"]);
  });

  it("flags a citation without › and an empty evidence cell (AUD-015-D07)", () => {
    expect(malformed('`tests/a.test.ts` "name"')).toHaveLength(1);
    expect(malformed('`tests/a.test.ts` › "name"')).toEqual([]);
    const rows = storeRows("## 2. x\n\n| a | b |\n| - | - |\n| row | |\n\n## 3. y\n");
    expect(rows).toEqual([{ store: "row", evidence: "" }]);
    expect(citations(rows[0]?.evidence ?? "").tests).toEqual([]);
  });

  it("reads test titles, including it.each and describe", () => {
    const set = titles("tests/integration/contact-erasure-activity-records.test.ts");
    expect(set.has("a %s veto fails the whole call before anything is written")).toBe(true);
    expect(set.has("hooks (AQ-04)")).toBe(true);
  });
});

/**
 * Legal §26 L-1 (A04-M1): a sentence saying that receivers learn of a
 * deletion, or act on `contact.deleted`, must say in the same sentence that
 * this needs a subscription. Legal's own register (docs/legal/) is excluded.
 */
const NOTIFY =
  /\blearns? of (?:the|an|a) (?:deletion|erasure)\b|\bact(?:s)? on `contact\.deleted`/i;

/** Sentences of a Markdown text: split at sentence ends, blank lines and list items. */
function sentences(text: string): string[] {
  return text
    .split(/\n\s*\n|\n\s*[-*]\s+|\n\s*\d+\.\s+/)
    .flatMap((block) => block.replace(/\s*\n\s*/g, " ").split(/(?<=[.!?])\s+(?=[A-Z`"(])/));
}

function unqualifiedNotifyClaims(text: string): string[] {
  return sentences(text).filter((s) => NOTIFY.test(s) && !/subscri/i.test(s));
}

describe("A04-M1 guard: receivers learn of a deletion only by subscription (legal §26 L-1)", () => {
  const files = [
    "README.md",
    ...listRepoFiles(".changeset", (name) => name.endsWith(".md")),
    ...listRepoFiles("docs", (name) => name.endsWith(".md")).filter(
      (file) => !file.startsWith("docs/legal/"),
    ),
  ].filter((file) => existsSync(join(repoRoot, file)));

  it("scans docs/, .changeset/ and README.md", () => {
    expect(files).toContain("README.md");
    expect(files).toContain("docs/guides/erasure.md");
    expect(files).toContain("docs/architecture/webhooks.md");
  });

  it.each(files.map((file) => [file]))("%s has no unqualified claim", (file) => {
    expect(unqualifiedNotifyClaims(readFileSync(join(repoRoot, file), "utf8"))).toEqual([]);
  });

  it("flags the old sentence and accepts the qualified one", () => {
    expect(
      unqualifiedNotifyClaims("Done. Receivers learn of the\ndeletion from `contact.deleted`."),
    ).toHaveLength(1);
    expect(unqualifiedNotifyClaims("Receivers act on `contact.deleted`.")).toHaveLength(1);
    expect(
      unqualifiedNotifyClaims(
        'A receiver learns of the deletion only if its webhook subscribes to `contact.deleted` (or `"*"`).',
      ),
    ).toEqual([]);
  });
});
