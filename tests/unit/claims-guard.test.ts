import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listRepoFiles, repoRoot } from "../helpers/repo-files";
import {
  ALLOWLIST_END,
  ALLOWLIST_START,
  findClaims,
  stripAllowlisted,
} from "../helpers/source-guards";

/**
 * T-CLAIMS (legal register §9.1; R-03, LEG-009, AUD-015-D02, IMP-01).
 * Shipped and published text must not claim legal compliance or
 * certification. Scanned: README.md, CHANGELOG.md, .changeset/*.md,
 * docs/**\/*.md and package.json `description` and `keywords`.
 * `.coordination/` and `tests/` are not shipped and not scanned.
 */

function scannedDocuments(): { file: string; text: string }[] {
  const files = [
    "README.md",
    "CHANGELOG.md",
    ...listRepoFiles(".changeset", (name) => name.endsWith(".md")),
    ...listRepoFiles("docs", (name) => name.endsWith(".md")),
  ].filter((file) => existsSync(join(repoRoot, file)));
  const docs = files.map((file) => ({ file, text: readFileSync(join(repoRoot, file), "utf8") }));
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    description?: string;
    keywords?: string[];
  };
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
