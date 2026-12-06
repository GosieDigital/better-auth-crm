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
 * a Markdown heading (ATX `#` or setext `===` / `---`) between the markers.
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
    const setext =
      /^ {0,3}(=+|-+)\s*$/u.test(line) && index > 0 && (lines[index - 1] ?? "").trim() !== "";
    if (openedAt === undefined) {
      kept.push(line);
    } else if (/^ {0,3}#{1,6}(\s|$)/u.test(line) || setext) {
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

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  hyphen: "-",
  dash: "-",
  ndash: "-",
  mdash: "-",
  minus: "-",
  shy: "",
};

/**
 * Text as a reader sees it, so that formatting cannot split a phrase
 * (AUD-015-D02, audit §R4.6 cases 9–13):
 *
 * - JSDoc `{@link target label}` / `{@link target | label}` become their
 *   label (`target` when there is none), as TypeDoc and editors show them;
 * - Markdown links and images keep their text (`[GDPR](url)`, `[GDPR][ref]`,
 *   `![GDPR](url)` → `GDPR`); emphasis and code marks are removed;
 * - HTML comment delimiters and tags become spaces (`GDPR<br>compliant`);
 * - HTML entities are decoded (`&nbsp;`, `&#8209;`, `&#x2011;`, …);
 * - Unicode spaces become spaces, Unicode hyphens and dashes (U+2010–U+2015,
 *   U+2212) become `-`, invisible characters are removed;
 * - whitespace (including line breaks inside a paragraph) is collapsed and
 *   spaces around `-` are removed (`GDPR – compliant` → `GDPR-compliant`).
 */
export function normaliseClaimText(text: string): string {
  return text
    .replace(
      /\{@link(?:code|plain)?\s+([^}|\s]+)(?:\s*\|\s*|\s+)?([^}]*)\}/gu,
      (_, target: string, label: string) => (label.trim() === "" ? target : label),
    )
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/gu, "$1")
    .replace(/<!--|-->/gu, " ")
    .replace(/<\/?[A-Za-z][^>]*>/gu, " ")
    .replace(/&#x([0-9a-f]+);/giu, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#([0-9]+);/gu, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(
      /&([a-z]+);/giu,
      (entity, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? entity,
    )
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/gu, "")
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/gu, " ")
    .replace(/[\u2010-\u2015\u2212]/gu, "-")
    .replace(/[*_`]/gu, "")
    .replace(/\s+/gu, " ")
    .replace(/ ?- ?/gu, "-");
}

/**
 * `text` without HTML comments (`<!-- … -->`; an unclosed one runs to the
 * end, as a renderer hides it), each replaced by a space.
 */
export function dropHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?(?:-->|$)/gu, " ");
}

/**
 * The §9.1 phrases in `text`. Two readings are scanned and every phrase
 * found in either is reported (IMP-01b): the rendered one, without HTML
 * comments (so `GDPR<!-- x -->compliant` is caught), and the source one,
 * with comment text kept (so a phrase inside a comment is still caught).
 */
export function findClaims(file: string, text: string): ClaimFinding[] {
  if (isClaimsExempt(file)) return [];
  const source = stripAllowlisted(file, text);
  const counts = new Map<string, number>();
  for (const reading of [dropHtmlComments(source), source]) {
    const visible = normaliseClaimText(reading);
    const found = new Map<string, number>();
    for (const pattern of CLAIM_PATTERNS) {
      for (const match of visible.matchAll(pattern)) {
        found.set(match[0], (found.get(match[0]) ?? 0) + 1);
      }
    }
    for (const [match, n] of found) counts.set(match, Math.max(counts.get(match) ?? 0, n));
  }
  const findings: ClaimFinding[] = [];
  for (const [match, n] of counts) {
    for (let i = 0; i < n; i += 1) findings.push({ file, match });
  }
  return findings;
}

/**
 * The comment text of a TypeScript source (JSDoc and line/block comments):
 * declarations ship with their JSDoc in the published `.d.ts` files, so
 * T-CLAIMS scans it (audit §R4.3 item 3). Comment markers are removed.
 */
export function sourceComments(text: string): string {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  const parts: string[] = [];
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      parts.push(
        scanner
          .getTokenText()
          .replace(/^\/\*\*?|\*\/$|^\/\//gu, "")
          .replace(/^\s*\* ?/gmu, ""),
      );
    }
  }
  return parts.join("\n\n");
}

// ---------------------------------------------------------------------------
// T-EGRESS — R-10, VETO-LEG-002, TGAP-16, AUD-015-Q03
// ---------------------------------------------------------------------------

/** The only source file allowed to reach the network. */
export const EGRESS_ALLOWED_FILE = "src/modules/webhooks/transport.ts";

/**
 * Node built-ins that open connections or run other programs, with or
 * without the `node:` prefix and with any subpath (`node:dns/promises`):
 * http, https, net, tls, dns, dgram (backlog IMP-01), http2 (same risk), and
 * child_process (a subprocess such as `curl` is egress too; audit §R4.3),
 * and vm / worker_threads (they run code built from strings; IMP-01b).
 */
const NETWORK_BUILTIN =
  /^(node:)?(http|https|http2|net|tls|dns|dgram|child_process|vm|worker_threads)(\/.*)?$/u;
/** Third-party HTTP clients a contributor could add instead. */
const NETWORK_PACKAGE = /^(undici|axios|got|node-fetch|ky|ws|superagent|cross-fetch)(\/.*)?$/u;
/** Globals that send data over the network. */
const NETWORK_GLOBALS = new Set(["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]);
/** Objects through which any global can be reached. */
const GLOBAL_OBJECTS = new Set(["globalThis", "window", "self", "global"]);
/** Globals that run code built from strings. */
const CODE_GLOBALS = new Set(["eval", "Function"]);
/** `process` members that load built-in or native modules. */
const PROCESS_LOADERS = new Set(["getBuiltinModule", "binding", "_linkedBinding", "dlopen"]);
/** `Reflect` methods that read a member chosen by a key argument. */
const REFLECT_ACCESS = new Set(["get", "getOwnPropertyDescriptor"]);

export interface EgressFinding {
  file: string;
  line: number;
  reason: string;
}

/** A `data:` or `blob:` URL: as a specifier it imports code built from a string. */
const INLINE_MODULE = /^\s*(data|blob):/iu;

function isSpecifierText(value: string): boolean {
  return NETWORK_BUILTIN.test(value) || NETWORK_PACKAGE.test(value) || INLINE_MODULE.test(value);
}

function isStringLiteralLike(node: ts.Node | undefined): boolean {
  return (
    node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
  );
}

/** True when `node` sits in a type (`typeof globalThis.crypto`, `: Function`). */
function inTypePosition(node: ts.Node): boolean {
  for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
    if (ts.isTypeNode(current)) return true;
    if (ts.isExpression(current) || ts.isStatement(current)) return false;
  }
  return false;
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
 * Whether a reference to a global object (`globalThis`, …) is the one
 * allowed form: `X.<name>` with a plain, non-network member name (as in
 * `globalThis.crypto`), in code or in a type. Anything else (element access,
 * an alias, an argument, a network member) can reach any global.
 */
function isPlainGlobalMember(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
    return (
      !NETWORK_GLOBALS.has(parent.name.text) &&
      parent.name.text !== "navigator" &&
      parent.name.text !== "process"
    );
  }
  if (ts.isQualifiedName(parent) && parent.left === node) {
    return !NETWORK_GLOBALS.has(parent.right.text);
  }
  return false;
}

/**
 * Every place in `text` that could open a network connection or run code
 * that might, outside the transport:
 *
 * - an import, export, `import()`, `import("…")` type or `require` of a
 *   network module, and any string or template text that is such a specifier
 *   (including the `node:` head of a template such as `` `node:${name}` ``);
 * - `import()`, `require()` or `<any>.require()` with a non-literal
 *   specifier, and `createRequire()`;
 * - a reference to a network global (`fetch`, `WebSocket`, …), bare or as a
 *   member of a global object, and `sendBeacon`;
 * - any use of a global object other than `X.<plain member>`: element
 *   access (`globalThis["fetch"]`), aliases, arguments (`Reflect.get(
 *   globalThis, …)`);
 * - `eval` and `Function` used as values;
 * - `process.getBuiltinModule`, `process.binding` (and `_linkedBinding`,
 *   `dlopen`), element access on `process`, `process` used other than as
 *   `process.<member>` or `typeof process` (an alias, an argument, a
 *   destructuring), and `process` as a member of a global object;
 * - `data:` / `blob:` URLs as string or template text (inline modules);
 * - `Reflect.get` / `Reflect.getOwnPropertyDescriptor` whose key is not a
 *   string literal (`Reflect.apply` / `construct` on a global are caught by
 *   the global-object rule).
 *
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
      const [first, second] = node.arguments;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire =
        (ts.isIdentifier(callee) && callee.text === "require") ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === "require");
      if ((isImport || isRequire) && !isStringLiteralLike(first)) {
        report(node, `${isImport ? "import()" : "require()"} with a non-literal specifier`);
      }
      if (ts.isIdentifier(callee) && callee.text === "createRequire") {
        report(node, "createRequire()");
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "Reflect" &&
        REFLECT_ACCESS.has(callee.name.text) &&
        !isStringLiteralLike(second)
      ) {
        report(node, `Reflect.${callee.name.text}() with a run-time key`);
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      if (
        ts.isIdentifier(node.expression) &&
        GLOBAL_OBJECTS.has(node.expression.text) &&
        (NETWORK_GLOBALS.has(node.name.text) ||
          node.name.text === "navigator" ||
          node.name.text === "process")
      ) {
        report(node, `network global ${node.expression.text}.${node.name.text}`);
      }
      if (node.name.text === "sendBeacon") report(node, "navigator.sendBeacon");
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "process" &&
        PROCESS_LOADERS.has(node.name.text)
      ) {
        report(node, `process.${node.name.text}`);
      }
    } else if (ts.isElementAccessExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "process") {
        report(node, "element access on process");
      }
    } else if (ts.isIdentifier(node)) {
      if (GLOBAL_OBJECTS.has(node.text) && !isNonReferenceName(node)) {
        if (ts.isElementAccessExpression(node.parent) && node.parent.expression === node) {
          report(node, `element access on ${node.text}`);
        } else if (!isPlainGlobalMember(node)) {
          report(node, `${node.text} used other than as ${node.text}.<member>`);
        }
      } else if (
        node.text === "process" &&
        !isNonReferenceName(node) &&
        !inTypePosition(node) &&
        !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node) &&
        !(ts.isElementAccessExpression(node.parent) && node.parent.expression === node) &&
        !ts.isTypeOfExpression(node.parent)
      ) {
        report(node, "process used other than as process.<member>");
      } else if (NETWORK_GLOBALS.has(node.text) && !isNonReferenceName(node)) {
        report(node, `network global ${node.text}`);
      } else if (
        CODE_GLOBALS.has(node.text) &&
        !isNonReferenceName(node) &&
        !inTypePosition(node)
      ) {
        report(node, `${node.text} (runs code built from strings)`);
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
