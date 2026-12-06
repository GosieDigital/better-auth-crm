import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listRepoFiles, repoRoot } from "../helpers/repo-files";

/**
 * IMP-13 (Legal M-5, F-8; Orchestrator D-72): the release text cites its
 * evidence as links to doc sections, which in turn cite tests (checked by
 * erasure-contract-docs.test.ts). Each link must name an existing file and,
 * with a `#fragment`, an existing heading, so renaming a section breaks this
 * test instead of leaving a dead link in the CHANGELOG.
 */

/** GitHub's heading anchor: lowercase, punctuation dropped, spaces as hyphens. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");
}

function anchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const result = new Set<string>();
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const match = !fenced && /^#{1,6}\s+(.*)$/.exec(line);
    if (!match) continue;
    const base = slug(match[1] as string);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    result.add(count === 0 ? base : `${base}-${count}`);
  }
  return result;
}

function links(markdown: string): { file: string; fragment?: string }[] {
  return [...markdown.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => {
    const [file, fragment] = (m[1] as string).split("#");
    return { file: file as string, fragment };
  });
}

/** Top-level list items (`- ` at column 0), joined with their continuation lines. */
function bullets(markdown: string): string[] {
  const items: string[] = [];
  for (const line of markdown.split("\n")) {
    if (line.startsWith("- ")) items.push(line);
    else if (line.startsWith("  ") && items.length > 0) items[items.length - 1] += `\n${line}`;
  }
  return items;
}

const changesets = listRepoFiles(".changeset", (name) => name.endsWith(".md")).filter(
  (file) => !file.endsWith("README.md"),
);

/** The release-text changesets whose every bullet must cite a doc section. */
const BULLETED = [
  ".changeset/contact-delete-erases-webhook-events.md",
  ".changeset/upgrade-notes-0-1-5.md",
];

describe.each(changesets)("IMP-13 citations in %s", (file) => {
  const text = readFileSync(join(repoRoot, file), "utf8");

  it("cites at least one doc section", () => {
    expect(links(text).length).toBeGreaterThan(0);
  });

  it.each(links(text).map((l) => [`${l.file}${l.fragment ? `#${l.fragment}` : ""}`, l]))(
    "%s resolves",
    (_label, { file: target, fragment }) => {
      expect(target.startsWith("docs/"), target).toBe(true);
      const path = join(repoRoot, target);
      expect(existsSync(path), target).toBe(true);
      if (fragment) expect([...anchors(readFileSync(path, "utf8"))]).toContain(fragment);
    },
  );
});

describe.each(BULLETED.filter((file) => existsSync(join(repoRoot, file))))(
  "IMP-13 every bullet cites a doc section in %s",
  (file) => {
    const items = bullets(readFileSync(join(repoRoot, file), "utf8"));

    it("has bullets", () => {
      expect(items.length).toBeGreaterThan(3);
    });

    it.each(items.map((item) => [item.slice(0, 60), item]))("%s…", (_label, item) => {
      // The closing "No migration" line cites §9 next to its PENDING marker.
      expect(links(item).length, item).toBeGreaterThan(0);
    });
  },
);

describe("IMP-13 citation checker", () => {
  it("builds GitHub anchors", () => {
    expect(slug("8. Contacts deleted before 0.1.5")).toBe("8-contacts-deleted-before-015");
    expect(slug('Outbox modes: use `"transactional"`')).toBe("outbox-modes-use-transactional");
    expect(slug("Exporting a contact's data (`crmExportContactData`, server-only)")).toBe(
      "exporting-a-contacts-data-crmexportcontactdata-server-only",
    );
    expect([...anchors("# A\n## A\n```\n# B\n```\n")]).toEqual(["a", "a-1"]);
  });

  it("flags a missing heading", () => {
    const text = readFileSync(join(repoRoot, "docs/guides/erasure.md"), "utf8");
    expect(anchors(text).has("3-stored-webhook-events")).toBe(true);
    expect(anchors(text).has("3-stored-events")).toBe(false);
  });
});
