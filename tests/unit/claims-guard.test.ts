import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listRepoFiles, repoRoot } from "../helpers/repo-files";
import {
  ALLOWLIST_END,
  ALLOWLIST_START,
  findClaims,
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
