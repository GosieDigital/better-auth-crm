import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listRepoFiles, repoRoot } from "../helpers/repo-files";
import {
  ALLOWLIST_END,
  ALLOWLIST_START,
  type ClaimFinding,
  dropHtmlComments,
  findClaims,
  normaliseClaimText,
  sourceComments,
  stripAllowlisted,
} from "../helpers/source-guards";

/**
 * T-CLAIMS (legal register §9.1; R-03, LEG-009, AUD-015-D02, IMP-01).
 * Shipped and published text must not claim legal compliance or
 * certification. Scanned: README.md, CHANGELOG.md, SECURITY.md,
 * CONTRIBUTING.md, .changeset/*.md, docs/**\/*.md, package.json
 * `description` and `keywords`, and the comments (JSDoc) of src/**\/*.ts,
 * which ship in the published `.d.ts` files (audit §R4.3 item 3, §R4.6).
 * `.coordination/` and `tests/` are not shipped and not scanned.
 */

function scannedDocuments(): { file: string; text: string }[] {
  const files = [
    "README.md",
    "CHANGELOG.md",
    "SECURITY.md",
    "CONTRIBUTING.md",
    ...listRepoFiles(".changeset", (name) => name.endsWith(".md")),
    ...listRepoFiles("docs", (name) => name.endsWith(".md")),
  ].filter((file) => existsSync(join(repoRoot, file)));
  const docs = files.map((file) => ({ file, text: readFileSync(join(repoRoot, file), "utf8") }));
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    description?: string;
    keywords?: string[];
  };
  for (const file of listRepoFiles("src", (name) => name.endsWith(".ts"))) {
    docs.push({
      file: `${file}#comments`,
      text: sourceComments(readFileSync(join(repoRoot, file), "utf8")),
    });
  }
  docs.push({
    file: "package.json#description,keywords",
    text: [pkg.description ?? "", ...(pkg.keywords ?? [])].join("\n"),
  });
  return docs;
}

describe("T-CLAIMS: no compliance or certification claims (legal §9.1)", () => {
  it("scans the shipped documents", () => {
    const files = scannedDocuments().map((doc) => doc.file);
    expect(files).toContain("README.md");
    expect(files).toContain("CHANGELOG.md");
    expect(files).toContain("SECURITY.md");
    expect(files).toContain("CONTRIBUTING.md");
    expect(files).toContain("src/modules/contacts/service.ts#comments");
    expect(files.some((file) => file.startsWith("docs/"))).toBe(true);
    expect(files).toContain("package.json#description,keywords");
  });

  it("finds no forbidden phrase outside the allowlist", () => {
    const findings = scannedDocuments().flatMap((doc) => findClaims(doc.file, doc.text));
    expect(findings).toEqual([]);
  });

  describe("fixtures", () => {
    const positives = [
      "GDPR compliant",
      "compliant with the GDPR",
      "GDPR compliance",
      "ensures compliance",
      "privacy-certified",
      "fully erases",
      // Variants of the same phrases.
      "DSGVO-konform",
      "guarantees full compliance",
      "makes you compliant",
      "Compliance with data protection law",
      "certified",
      "fully erased",
    ];

    it.each(positives)("catches %j", (phrase) => {
      expect(findClaims("docs/guides/x.md", `Intro.\n\nThis library is ${phrase}.\n`)).not.toEqual(
        [],
      );
    });

    it("catches a phrase wrapped over two lines or set in emphasis", () => {
      expect(findClaims("README.md", "It is compliant\nwith the GDPR.")).not.toEqual([]);
      expect(findClaims("README.md", "It is **GDPR** compliant.")).not.toEqual([]);
    });

    // Audit §R4.6 cases 9–13 (AUD-015-D02): formatting must not split a phrase.
    it.each([
      ["Markdown link", "This plugin is [GDPR](https://gdpr.eu) compliant."],
      ["reference link", "This plugin is [GDPR][gdpr] compliant."],
      ["image alt text", "![GDPR compliant](badge.svg)"],
      ["HTML tag", "This plugin is GDPR<br>compliant."],
      ["HTML tag with attributes", 'This plugin is <span class="x">GDPR compliant</span>.'],
      ["HTML entity space", "This plugin is GDPR&nbsp;compliant."],
      ["numeric entity hyphen", "A GDPR&#8209;compliant CRM."],
      ["hex entity dash", "A GDPR&#x2013;compliant CRM."],
      ["Unicode non-breaking hyphen", "A GDPR\u2011compliant CRM."],
      ["Unicode non-breaking space", "A GDPR\u00A0compliant CRM."],
      ["spaced en dash", "A GDPR \u2013 compliant CRM."],
      ["em dash", "A GDPR\u2014compliant CRM."],
      ["minus sign", "A GDPR\u2212compliant CRM."],
      ["zero-width space", "A GDPR\u200B compliant CRM."],
      ["soft hyphen inside a word", "fully er\u00ADases the contact"],
      ["HTML comment text", "<!-- GDPR compliant -->"],
      // IMP-01b (audit §R4.8, `70` §2.3).
      ["HTML comment between the words", "This plugin is GDPR<!-- note -->compliant."],
      ["unclosed HTML comment after the phrase", "GDPR compliant<!-- the rest"],
      ["JSDoc link label", "This plugin is {@link https://gdpr.eu GDPR} compliant."],
      ["JSDoc link with a bar", "This plugin is {@link GdprDoc | GDPR compliant}."],
      ["JSDoc linkplain", "Makes the CRM {@linkplain Gdpr GDPR}-compliant."],
      ["JSDoc link target only", "{@link GDPR} compliant"],
    ])("catches a phrase split by %s", (_label, text) => {
      expect(findClaims("README.md", text)).not.toEqual([]);
    });

    it("catches a phrase in a source comment (shipped JSDoc)", () => {
      const source = "/**\n * This plugin is GDPR\n * compliant.\n */\nexport const x = 1;";
      expect(findClaims("src/x.ts#comments", sourceComments(source))).not.toEqual([]);
      expect(sourceComments('const s = "GDPR compliant";')).toBe("");
    });

    it("catches package.json keywords", () => {
      expect(findClaims("package.json#description,keywords", "crm\ngdpr-compliant")).not.toEqual(
        [],
      );
    });

    it.each(positives)("allows %j inside an allowlist marker pair", (phrase) => {
      const text = `## What this library does not claim\n\n${ALLOWLIST_START}\nWe do not say "${phrase}".\n${ALLOWLIST_END}\n`;
      expect(findClaims("docs/guides/privacy.md", text)).toEqual([]);
    });

    it.each(positives)("allows %j in a file under docs/legal/", (phrase) => {
      expect(findClaims("docs/legal/register.md", phrase)).toEqual([]);
    });

    it.each([
      "helps you meet GDPR obligations",
      "TLS certificate",
      "the certificate is verified",
      "erases the contact's events from the outbox",
      "compliance teams can export a contact",
    ])("passes ordinary text %j", (text) => {
      expect(findClaims("docs/guides/x.md", text)).toEqual([]);
    });

    it("still catches a phrase after the allowlist section ends", () => {
      const text = `${ALLOWLIST_START}\nGDPR compliant\n${ALLOWLIST_END}\n\nThis is GDPR compliant.\n`;
      expect(findClaims("README.md", text)).toEqual([
        { file: "README.md", match: "GDPR compliant" },
      ]);
    });

    it("rejects an allowlist pair that spans more than one section", () => {
      const text = `## A\n${ALLOWLIST_START}\nx\n## B\nGDPR compliant\n${ALLOWLIST_END}\n`;
      expect(() => stripAllowlisted("README.md", text)).toThrow(/more than one section/);
    });

    it("rejects an allowlist pair that spans a setext heading", () => {
      for (const underline of ["===========", "-----------"]) {
        const text = `${ALLOWLIST_START}\nA quotation.\n\nNew section\n${underline}\nGDPR compliant\n${ALLOWLIST_END}\n`;
        expect(() => stripAllowlisted("README.md", text)).toThrow(/more than one section/);
      }
    });

    it("rejects unpaired and nested markers", () => {
      expect(() => stripAllowlisted("a.md", `${ALLOWLIST_START}\nx\n`)).toThrow(/without an end/);
      expect(() => stripAllowlisted("a.md", `x\n${ALLOWLIST_END}\n`)).toThrow(/without a start/);
      expect(() =>
        stripAllowlisted("a.md", `${ALLOWLIST_START}\n${ALLOWLIST_START}\n${ALLOWLIST_END}\n`),
      ).toThrow(/nested/);
      expect(() => stripAllowlisted("a.md", `${ALLOWLIST_START} x ${ALLOWLIST_END}`)).toThrow(
        /own lines/,
      );
    });
  });
});

/**
 * IMP-19 (Legal §32.4, VETO-LEG-001 condition 4): the exact phrase "No
 * migration is needed" (any case) is no longer true for 0.1.5 (it adds an
 * outbox index) and must not appear in any scanned document. Exclusions,
 * and nothing else (the general `docs/legal/` exemption and the allowlist
 * markers do not apply here):
 * - the legal register, which quotes the phrase as a record;
 * - CHANGELOG.md below its first "## 0.1.4" heading: released entries are
 *   history and may say it truthfully (0.1.3 does). Without that heading
 *   the whole file is checked (fail closed).
 */
const NO_MIGRATION_PHRASE = /\bno migration is needed\b/giu;
const NO_MIGRATION_EXCLUDED = "docs/legal/privacy-requirements-v0.1.5.md";
/** The heading that ends the newest CHANGELOG section (the released 0.1.4). */
const LAST_RELEASED_HEADING = "## 0.1.4";

/**
 * The part of CHANGELOG.md that IMP-19 checks: from the top to the first
 * line that is exactly "## 0.1.4". Fails closed (Legal §35.5): without
 * that line, the whole file is checked.
 */
function newestChangelogSection(text: string): string {
  const lines = text.split("\n");
  const released = lines.indexOf(LAST_RELEASED_HEADING);
  return released === -1 ? text : lines.slice(0, released).join("\n");
}

function findNoMigrationPhrase(file: string, text: string): ClaimFinding[] {
  const path = file.replaceAll("\\", "/");
  if (path === NO_MIGRATION_EXCLUDED) return [];
  const scanned = path === "CHANGELOG.md" ? newestChangelogSection(text) : text;
  let most = 0;
  for (const reading of [dropHtmlComments(scanned), scanned]) {
    most = Math.max(most, [...normaliseClaimText(reading).matchAll(NO_MIGRATION_PHRASE)].length);
  }
  return Array.from({ length: most }, () => ({ file, match: "No migration is needed" }));
}

describe('T-CLAIMS: "No migration is needed" (IMP-19, legal §32.4)', () => {
  it("scans the legal register, so the exclusion is real", () => {
    expect(scannedDocuments().map((doc) => doc.file)).toContain(NO_MIGRATION_EXCLUDED);
  });

  it("finds the phrase in no scanned document, outside the exclusions", () => {
    const findings = scannedDocuments().flatMap((doc) => findNoMigrationPhrase(doc.file, doc.text));
    expect(findings).toEqual([]);
  });

  describe("fixtures", () => {
    const changelog = (newest: string) =>
      `# Changelog\n\n## 0.1.5\n\n### Patch Changes\n\n- ${newest}\n\n## 0.1.4\n\n- Older.\n\n## 0.1.3\n\n- Hooks: no migration is needed.\n`;

    it.each([
      ["a changeset", ".changeset/x.md", "No migration is needed."],
      ["a guide, lower case", "docs/guides/x.md", "no migration is needed"],
      ["another file under docs/legal", "docs/legal/data-inventory.md", "No migration is needed."],
      ["a line wrap and emphasis", "README.md", "**No migration\nis needed.**"],
      [
        "an allowlist marker pair",
        "README.md",
        `${ALLOWLIST_START}\nNo migration is needed.\n${ALLOWLIST_END}\n`,
      ],
      ["a source comment", "src/x.ts#comments", "No migration is needed."],
      ["the 0.1.5 section of CHANGELOG.md", "CHANGELOG.md", changelog("No migration is needed.")],
      [
        'the "## 0.1.5" section of a CHANGELOG without "## 0.1.4"',
        "CHANGELOG.md",
        "# Changelog\n\n## 0.1.5\n\n- No migration is needed.\n\n## 0.1.3\n\n- x\n",
      ],
      [
        "a CHANGELOG with no headings at all",
        "CHANGELOG.md",
        "Notes.\n\nNo migration is needed.\n",
      ],
      [
        'a CHANGELOG without "## 0.1.4", phrase in an old section (fail closed)',
        "CHANGELOG.md",
        "# Changelog\n\n## 0.1.5\n\n- x\n\n## 0.1.3\n\n- No migration is needed.\n",
      ],
    ])("flags the phrase in %s", (_label, file, text) => {
      expect(findNoMigrationPhrase(file, text)).toEqual([
        { file, match: "No migration is needed" },
      ]);
    });

    it('does not flag the phrase below "## 0.1.4" in CHANGELOG.md', () => {
      expect(findNoMigrationPhrase("CHANGELOG.md", changelog("Adds an index."))).toEqual([]);
    });

    it("does not flag the excluded legal register", () => {
      expect(findNoMigrationPhrase(NO_MIGRATION_EXCLUDED, "No migration is needed.")).toEqual([]);
    });

    it.each(["A migration is needed.", "No migration needed for the index.", "migrations"])(
      "passes %j",
      (text) => {
        expect(findNoMigrationPhrase("docs/guides/x.md", text)).toEqual([]);
      },
    );
  });
});
