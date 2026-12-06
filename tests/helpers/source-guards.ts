import ts from "typescript";

/**
 * Pure scanners behind the T-CLAIMS and T-EGRESS guards
 * (tests/unit/claims-guard.test.ts, tests/unit/egress-guard.test.ts).
 * They take file contents, not paths, so their fixtures need no files.
 */

// ---------------------------------------------------------------------------
// T-CLAIMS — legal register §9.1 (AUD-015-D02, R-03, LEG-009)
// ---------------------------------------------------------------------------

/** The §9.1 forbidden patterns, verbatim, matched case-insensitively. */
export const CLAIM_PATTERNS: readonly RegExp[] = [
  /\b(GDPR|DSGVO|CCPA|CPRA|BDSG|DSG|nDSG|revDSG|FADP)[- ]?(compliant|compliance|konform|konformität)\b/giu,
  /\bcompli(ant|ance) with (the )?(GDPR|DSGVO|CCPA|CPRA|BDSG|DSG|nDSG|FADP|data protection|privacy)/giu,
  /\b(ensures?|guarantees?|makes? you|achieves?) (full |legal )?compli(ant|ance)\b/giu,
  /\b(privacy[- ])?certified\b/giu,
  /\bfully eras(e|es|ed|ure)\b/giu,
];

export const ALLOWLIST_START = "<!-- claims-allowlist:start -->";
export const ALLOWLIST_END = "<!-- claims-allowlist:end -->";

export interface ClaimFinding {
  file: string;
  match: string;
}

/** `docs/legal/**` may quote the phrases (§9.1 allowlist item 1). */
export function isClaimsExempt(relativePath: string): boolean {
  return relativePath.replaceAll("\\", "/").startsWith("docs/legal/");
}

/**
 * Removes every allowlisted region (§9.1 allowlist item 2). Throws when a
 * marker is unpaired or nested, or when a pair spans more than one section:
 * a Markdown heading between the two markers.
 */
export function stripAllowlisted(file: string, text: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  let openedAt: number | undefined;
  for (const [index, line] of lines.entries()) {
    const hasStart = line.includes(ALLOWLIST_START);
    const hasEnd = line.includes(ALLOWLIST_END);
    if (hasStart && hasEnd) {
      throw new Error(`${file}:${index + 1}: put claims-allowlist markers on their own lines`);
    }
    if (hasStart) {
      if (openedAt !== undefined) {
        throw new Error(`${file}:${index + 1}: nested claims-allowlist:start`);
      }
      openedAt = index;
      continue;
    }
    if (hasEnd) {
      if (openedAt === undefined) {
        throw new Error(`${file}:${index + 1}: claims-allowlist:end without a start`);
      }
      openedAt = undefined;
      continue;
    }
    if (openedAt === undefined) {
      kept.push(line);
    } else if (/^#{1,6}\s/u.test(line)) {
      throw new Error(
        `${file}:${index + 1}: a claims-allowlist pair must not span more than one section`,
      );
    }
  }
  if (openedAt !== undefined) {
    throw new Error(`${file}:${openedAt + 1}: claims-allowlist:start without an end`);
  }
  return kept.join("\n");
}

/**
 * Text as a reader sees it: Markdown emphasis and code marks removed and
 * whitespace (including line breaks inside a paragraph) collapsed, so that
 * `**GDPR** compliant` or a phrase wrapped over two lines is still caught.
 */
function normalise(text: string): string {
  return text.replace(/[*_`]/gu, "").replace(/\s+/gu, " ");
}

export function findClaims(file: string, text: string): ClaimFinding[] {
  if (isClaimsExempt(file)) return [];
  const visible = normalise(stripAllowlisted(file, text));
  const findings: ClaimFinding[] = [];
  for (const pattern of CLAIM_PATTERNS) {
    for (const match of visible.matchAll(pattern)) findings.push({ file, match: match[0] });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// T-EGRESS — R-10, VETO-LEG-002, TGAP-16
// ---------------------------------------------------------------------------

/** The only source file allowed to reach the network. */
export const EGRESS_ALLOWED_FILE = "src/modules/webhooks/transport.ts";

/**
 * Node built-ins that open connections, with or without the `node:` prefix
 * and with any subpath (`node:dns/promises`). The §9.1-adjacent list from the
 * backlog (IMP-01) is http, https, net, tls, dns, dgram; http2 is added
 * because it opens connections the same way.
 */
const NETWORK_BUILTIN = /^(node:)?(http|https|http2|net|tls|dns|dgram)(\/.*)?$/u;
/** Third-party HTTP clients a contributor could add instead. */
const NETWORK_PACKAGE = /^(undici|axios|got|node-fetch|ky|ws|superagent|cross-fetch)(\/.*)?$/u;
/** Globals that send data over the network. */
const NETWORK_GLOBALS = new Set(["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]);
const GLOBAL_OBJECTS = new Set(["globalThis", "window", "self", "global"]);

export interface EgressFinding {
  file: string;
  line: number;
  reason: string;
}

function isSpecifierText(value: string): boolean {
  return NETWORK_BUILTIN.test(value) || NETWORK_PACKAGE.test(value);
}

/**
 * True when `node` is the name being declared or a member name, not a
 * reference to a global: `{ fetch: … }`, `options.fetch`, `function fetch`.
 */
function isNonReferenceName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isBindingElement(parent) ||
      ts.isParameter(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent)) &&
    parent.name === node
  ) {
    return true;
  }
  if (ts.isBindingElement(parent) && parent.propertyName === node) return true;
  if (ts.isQualifiedName(parent) && parent.right === node) return true;
  return false;
}

/**
 * Every place in `text` that could open a network connection: an import,
 * export, `import()`, `import("…")` type or `require` of a network module;
 * any string or template text that is such a specifier (including the
 * `node:` head of a template such as `` `node:${name}` ``); an `import()` or
 * `require()` whose specifier is not a plain string (it could name anything);
 * and a reference to a network global (`fetch`, `globalThis.fetch`, …).
 * Comments are not code and are ignored.
 */
export function findEgress(file: string, text: string): EgressFinding[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const findings: EgressFinding[] = [];
  const report = (node: ts.Node, reason: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    findings.push({ file, line: line + 1, reason });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (isSpecifierText(node.text)) report(node, `network module specifier "${node.text}"`);
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
      if (parts.some((part) => /(^|[^a-z])node:$/u.test(part) || isSpecifierText(part))) {
        report(node, "template literal builds a node: module specifier");
      }
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === "require";
      if (isImport || isRequire) {
        const [specifier] = node.arguments;
        if (
          specifier === undefined ||
          !(ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier))
        ) {
          report(node, `${isImport ? "import()" : "require()"} with a non-literal specifier`);
        }
      }
      if (ts.isIdentifier(callee) && callee.text === "createRequire") {
        report(node, "createRequire()");
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      if (
        ts.isIdentifier(node.expression) &&
        GLOBAL_OBJECTS.has(node.expression.text) &&
        (NETWORK_GLOBALS.has(node.name.text) || node.name.text === "navigator")
      ) {
        report(node, `network global ${node.expression.text}.${node.name.text}`);
      }
      if (node.name.text === "sendBeacon") report(node, "navigator.sendBeacon");
    } else if (ts.isIdentifier(node)) {
      if (NETWORK_GLOBALS.has(node.text) && !isNonReferenceName(node)) {
        report(node, `network global ${node.text}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

export function isEgressAllowed(relativePath: string): boolean {
  return relativePath.replaceAll("\\", "/") === EGRESS_ALLOWED_FILE;
}
