import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EXPECTED_CASCADE_LAYERS = [
  "variables.themes",
  "system.legacy",
  "pf1n.reset",
  "pf1n.tokens",
  "pf1n.base",
  "pf1n.layout",
  "pf1n.components",
  "pf1n.surfaces",
  "pf1n.utilities",
  "pf1n.overrides",
];

const APP_LOCAL_DIALECT_PREFIXES = [
  "--pf1b-",
  "--pf1-insp-",
  "--sub-",
  "--rh-",
  "--poly-",
  "--pm-",
  "--mw-",
  "--pf1-cm-",
  "--gm-",
  "--strike-",
  "--pf1n-card-",
  "--pf1-next-",
];

const LEGACY_DECORATIVE_FONTS = [
  "NewRocker",
  "ModernAntiqua",
  "EagleLake",
  "MedievalSharp",
  "ModernAntiquaNumbers",
];

const LEGACY_TOOL_CLASSES = new Set(["app", "pf1alt", "pf1-alt"]);

const RAW_DEV_TEXT_LEAKS = [
  "original_book_verified",
  "legacyBackup",
  "CHARACTER FLAG",
  "Timeworn Battery",
  "Compiled reference data",
  "verify against official Paizo sourcebooks",
  "Unverified Source",
  "Calibrated against 3,658",
  "Standard-30",
  "A_ARCH_",
  "A_METAMAGIC_",
  "Trap_118",
  "Trap_135",
];

/**
 * Exact allowlist for triple-stash Handlebars expressions that emit safe,
 * static core PF1/Foundry HTML (not user-supplied prose).
 */
const ALLOWED_TRIPLE_STASH_BY_FILE = Object.freeze({
  "public/templates/actors/alt/parts/actor-inventory.hbs": new Set([
    "item.labels.identified",
    "item.labels.carried",
    "item.labels.equipped",
  ]),
});

/**
 * Narrow per-file allowlist for static `data-action` attributes whose templates
 * are either class-delegated in `module/ux-next/foundry-bindings.ts` or not yet
 * mounted to a live ApplicationV2 class.
 */
const ALLOWED_UNWIRED_ACTIONS_BY_FILE = Object.freeze({
  "public/templates/ux-next/turn-start-strip.hbs": new Set([
    // Delegated via .pf1-next-turn-strip__btn and .pf1-next-turn-strip__dismiss in foundry-bindings.ts.
    "turnStripPrompt",
    "dismissTurnStrip",
  ]),
});

const TURN_STRIP_DELEGATION_SELECTORS = [
  ".pf1-next-turn-strip__btn",
  ".pf1-next-turn-strip__dismiss",
];

const BROAD_INLINE_COLOR_TAGS = new Set(["span", "strong", "em", "b", "small", "code", "*"]);

const BROAD_CONTAINER_TOKENS = new Set([
  ":root",
  "html",
  "body",
  ".theme-dark",
  ".theme-light",
  ".theme-default",
  ".pf1",
  ".pf1alt",
  ".pf1n-app",
  ".sheet",
  ".app",
  ".actor",
  ".npc",
  ".character",
  ".window-content",
  "&",
]);

/**
 * Split a CSS selector list by top-level commas (outside parentheses/brackets).
 *
 * @param {string} selectorText
 * @returns {string[]}
 */
function splitTopLevelCommas(selectorText) {
  const parts = [];
  let depthParen = 0;
  let depthBracket = 0;
  let start = 0;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i];
    switch (ch) {
      case "(":
        depthParen += 1;
        break;
      case ")":
        depthParen = Math.max(0, depthParen - 1);
        break;
      case "[":
        depthBracket += 1;
        break;
      case "]":
        depthBracket = Math.max(0, depthBracket - 1);
        break;
      default: if (ch === "," && depthParen === 0 && depthBracket === 0) {
        const part = selectorText.slice(start, i).trim();
        if (part) parts.push(part);
        start = i + 1;
      }
    }
  }
  const tail = selectorText.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Split a single selector into top-level compound segments separated by combinators.
 *
 * @param {string} selector
 * @returns {string[]}
 */
function splitCompoundSegments(selector) {
  const segments = [];
  let depthParen = 0;
  let depthBracket = 0;
  let buf = "";
  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed) segments.push(trimmed);
    buf = "";
  };
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    switch (ch) {
      case "(":
        depthParen += 1;
        buf += ch;

        break;
      case ")":
        depthParen = Math.max(0, depthParen - 1);
        buf += ch;

        break;
      case "[":
        depthBracket += 1;
        buf += ch;

        break;
      case "]":
        depthBracket = Math.max(0, depthBracket - 1);
        buf += ch;

        break;
      default: if (depthParen === 0 && depthBracket === 0 && /[\s>+~]/.test(ch)) {
        flush();
      }
      else {
        buf += ch;
      }
    }
  }
  flush();
  return segments;
}

/**
 * Check whether a terminal compound selector targets a bare unqualified inline tag (or `*`),
 * including inside `:where(...)` or `:is(...)`.
 *
 * @param {string} compound
 * @returns {boolean}
 */
function targetsBareInlineTag(compound) {
  const normalized = compound.trim().toLowerCase();
  if (BROAD_INLINE_COLOR_TAGS.has(normalized)) return true;
  const wrapped = normalized.match(/^:(?:where|is)\(([\s\S]+)\)$/);
  if (!wrapped) return false;
  return splitTopLevelCommas(wrapped[1]).some((branch) => {
    const segs = splitCompoundSegments(branch);
    return segs.length > 0 && targetsBareInlineTag(segs.at(-1));
  });
}

/**
 * Check whether a compound segment consists solely of top-level sheet/app/theme container selectors.
 *
 * @param {string} segment
 * @returns {boolean}
 */
function isBroadContainerSegment(segment) {
  const trimmed = segment.trim();
  if (!trimmed) return true;
  // Unwrap :where(...), :is(...), :not(...)
  const stripped = trimmed.replaceAll(/:(?:where|is|not)\(([^()]*)\)/gi, (_, inner) => ` ${inner.replaceAll(",", " ")} `);
  const tokens = stripped.match(/(?::root|\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\]|[a-zA-Z][a-zA-Z0-9_-]*|&)/g) ?? [];
  if (tokens.length === 0) return false;
  return tokens.every((tok) => BROAD_CONTAINER_TOKENS.has(tok.toLowerCase()));
}

/**
 * Walk all CSS rules (supporting nested CSS blocks and @-rule wrappers) and report
 * container-wide bare inline `color:` overrides that break CSS color inheritance.
 *
 * @param {string} css
 * @returns {Array<{ selector: string, colorValue: string, index: number }>}
 */
function findInlineColorHijacks(css) {
  const hits = [];
  /** @type {Array<{ isAtRule: boolean, selectors: string[] }>} */
  const stack = [];
  let i = 0;
  const len = css.length;
  let tokenStart = 0;

  while (i < len) {
    const ch = css[i];
    if (ch === "{") {
      const header = css.slice(tokenStart, i).trim();
      const isAtRule = header.startsWith("@");
      const selectors = isAtRule ? [] : splitTopLevelCommas(header);
      stack.push({ isAtRule, selectors });
      i += 1;
      tokenStart = i;
      continue;
    }
    if (ch === "}") {
      const declSlice = css.slice(tokenStart, i);
      const top = stack.pop();
      if (top && !top.isAtRule && declSlice) {
        for (const colorMatch of declSlice.matchAll(/(?:^|[;\s])color\s*:\s*([^;}{]+)/gi)) {
          const rawVal = colorMatch[1].trim();
          const lowerVal = rawVal.toLowerCase().replace(/\s*!important\s*$/, "");
          if (lowerVal === "inherit" || lowerVal === "currentcolor") continue;

          const ancestorSelectors = stack
            .filter((frame) => !frame.isAtRule && frame.selectors.length > 0)
            .map((frame) => frame.selectors);
          const ancestorAllBroad = ancestorSelectors.every((sels) =>
            sels.some((sel) => splitCompoundSegments(sel).every((seg) => isBroadContainerSegment(seg))),
          );

          for (const sel of top.selectors) {
            const segments = splitCompoundSegments(sel);
            if (segments.length === 0) continue;
            const last = segments.at(-1);
            if (!targetsBareInlineTag(last)) continue;
            const prefix = segments.slice(0, -1);
            const prefixBroad = prefix.every((seg) => isBroadContainerSegment(seg));
            if (ancestorAllBroad && prefixBroad) {
              const fullSel = [
                ...ancestorSelectors.map((s) => s.join(", ")),
                sel,
              ].join(" ");
              hits.push({
                selector: fullSel.trim(),
                colorValue: rawVal,
                index: tokenStart + (colorMatch.index ?? 0),
              });
              break;
            }
          }
        }
      }
      i += 1;
      tokenStart = i;
      continue;
    }
    if (ch === ";" && stack.length > 0) {
      // Advance past declarations so nested rule headers don't include prior declarations
      const nextOpen = css.indexOf("{", i + 1);
      const nextClose = css.indexOf("}", i + 1);
      if (nextOpen !== -1 && (nextClose === -1 || nextOpen < nextClose)) {
        // Check if current statement before `;` is a color declaration on the enclosing rule
        const stmt = css.slice(tokenStart, i);
        const top = stack.at(-1);
        if (top && !top.isAtRule) {
          for (const colorMatch of stmt.matchAll(/(?:^|[;\s])color\s*:\s*([^;}{]+)/gi)) {
            const rawVal = colorMatch[1].trim();
            const lowerVal = rawVal.toLowerCase().replace(/\s*!important\s*$/, "");
            if (lowerVal === "inherit" || lowerVal === "currentcolor") continue;

            const ancestorSelectors = stack
              .slice(0, -1)
              .filter((frame) => !frame.isAtRule && frame.selectors.length > 0)
              .map((frame) => frame.selectors);
            const ancestorAllBroad = ancestorSelectors.every((sels) =>
              sels.some((sel) => splitCompoundSegments(sel).every((seg) => isBroadContainerSegment(seg))),
            );

            for (const sel of top.selectors) {
              const segments = splitCompoundSegments(sel);
              if (segments.length === 0) continue;
              const last = segments.at(-1);
              if (!targetsBareInlineTag(last)) continue;
              const prefix = segments.slice(0, -1);
              const prefixBroad = prefix.every((seg) => isBroadContainerSegment(seg));
              if (ancestorAllBroad && prefixBroad) {
                const fullSel = [
                  ...ancestorSelectors.map((s) => s.join(", ")),
                  sel,
                ].join(" ");
                hits.push({
                  selector: fullSel.trim(),
                  colorValue: rawVal,
                  index: tokenStart + (colorMatch.index ?? 0),
                });
                break;
              }
            }
          }
        }
        tokenStart = i + 1;
      }
    }
    i += 1;
  }

  return hits;
}

/**
 * Strip CSS block comments without altering newlines for line reporting.
 *
 * @param {string} cssText
 * @returns {string}
 */
function stripCssComments(cssText) {
  return cssText.replaceAll(/\/\*[\s\S]*?\*\//g, (match) => match.replaceAll(/[^\n]/g, " "));
}

/**
 * Strip Handlebars comments without altering newlines for line reporting.
 *
 * @param {string} hbsText
 * @returns {string}
 */
function stripHbsComments(hbsText) {
  return hbsText
    .replaceAll(/\{\{!--[\s\S]*?--\}\}/g, (match) => match.replaceAll(/[^\n]/g, " "))
    .replaceAll(/\{\{![\s\S]*?\}\}/g, (match) => match.replaceAll(/[^\n]/g, " "));
}

/**
 * Walk a directory recursively and return sorted POSIX-relative file paths.
 *
 * @param {string} rootDir
 * @param {string} relDir
 * @param {string} ext
 * @returns {string[]}
 */
function walkFiles(rootDir, relDir, ext) {
  const absDir = path.join(rootDir, relDir);
  if (!fs.existsSync(absDir)) return [];
  const out = [];
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    const childRel = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(rootDir, childRel, ext));
    }
    else if (entry.name.endsWith(ext)) {
      out.push(childRel);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

/**
 * Compute 1-based line number for a character offset.
 *
 * @param {string} text
 * @param {number} index
 * @returns {number}
 */
function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.codePointAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Escape a string for safe inclusion in a RegExp.
 *
 * @param {string} raw
 * @returns {string}
 */
function escapeRegExp(raw) {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolve `*_CONFIG.classes` string arrays from `module/ux-next/` TS files.
 *
 * @param {string} rootDir
 * @param {string[]} uxNextTsFiles
 * @returns {Map<string, string[]>}
 */
function collectConfigClassLists(rootDir, uxNextTsFiles) {
  const map = new Map();
  for (const rel of uxNextTsFiles) {
    const text = fs.readFileSync(path.join(rootDir, rel), "utf8");
    const matches = text.matchAll(
      /export\s+const\s+([A-Z0-9_]+_CONFIG)\s*=\s*Object\.freeze\(\{[\s\S]*?classes\s*:\s*(?:Object\.freeze\()?\s*\[([^\]]*)\]/g,
    );
    for (const match of matches) {
      const name = match[1];
      const body = match[2] ?? "";
      const classes = [...body.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
      map.set(name, classes);
    }
  }
  return map;
}

/**
 * Extract the source slice for a named class declaration (used for per-surface
 * `data-action` verification so uncalled helpers in other files cannot mask dead buttons).
 *
 * @param {string} source
 * @param {string} className
 * @returns {string}
 */
function extractClassBody(source, className) {
  const re = new RegExp(`\\bclass\\s+${escapeRegExp(className)}\\b[^{]*\\{`);
  const match = re.exec(source);
  if (!match) return "";
  let depth = 0;
  for (let i = match.index + match[0].length - 1; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  return source.slice(match.index);
}

/**
 * Check whether an action identifier maps to a real handler in surface-scoped module sources.
 *
 * @param {string} action
 * @param {string} handlerText
 * @returns {boolean}
 */
function hasActionHandler(action, handlerText) {
  const esc = escapeRegExp(action);
  const patterns = [
    new RegExp(`(?:^|[{,\\s])${esc}\\s*:\\s*(?:\\{|async\\s+|function\\b|\\(|[A-Za-z_$][\\w$]*\\b)`, "m"),
    new RegExp(`["']${esc}["']\\s*:\\s*(?:\\{|async\\s+|function\\b|\\(|[A-Za-z_$][\\w$]*\\b)`),
    new RegExp(`\\bcase\\s+["']${esc}["']\\s*:`),
    new RegExp(`===?\\s*["']${esc}["']|["']${esc}["']\\s*===?`),
    new RegExp(`["']${esc}["']\\s*(?:,|\\])`),
    new RegExp(`data-action=["']${esc}["']`),
    new RegExp(`^\\s*(?:static\\s+|async\\s+|#)*${esc}\\s*\\(`, "m"),
  ];
  return patterns.some((re) => re.test(handlerText));
}

/**
 * Run full-corpus PF1e-Next design idiom checks against `rootDir`.
 *
 * @param {string} [rootDir=process.cwd()]
 * @returns {{
 *   violations: Array<{ rule: string, file: string, line: number, message: string }>,
 *   counts: { cssFiles: number, hbsFiles: number, mjsFiles: number, toolWindowFiles: number, staticActions: number, totalFiles: number }
 * }}
 */
export function runDesignIdiomChecks(rootDir = process.cwd()) {
  const violations = [];
  const addViolation = (rule, file, line, message) => {
    violations.push({ rule, file, line, message });
  };

  const singleCssFiles = [
    "css/apps/dialogs/actor-rest.css",
    "css/pf1.css",
    "css/pf1.system.css",
  ].filter((rel) => fs.existsSync(path.join(rootDir, rel)));

  const cssNextFiles = walkFiles(rootDir, "css/next", ".css");
  const cssAltFiles = walkFiles(rootDir, "css/alt-sheet", ".css");
  const cssFiles = [...new Set([...cssNextFiles, ...cssAltFiles, ...singleCssFiles])].sort((a, b) => a.localeCompare(b));

  const hbsUxNextFiles = walkFiles(rootDir, "public/templates/ux-next", ".hbs");
  const hbsAltFiles = walkFiles(rootDir, "public/templates/actors/alt", ".hbs");
  const hbsActorNextParts = walkFiles(rootDir, "public/templates/actors/parts", ".hbs").filter((rel) =>
    rel.endsWith("-next.hbs") || rel === "public/templates/actors/parts/roll-options-dock.hbs",
  );
  const hbsChatNextFiles = walkFiles(rootDir, "public/templates/chat", ".hbs").filter((rel) =>
    /-next[^/]*\.hbs$/.test(rel),
  );
  const hbsAuthoringFiles = [
    "public/templates/items/parts/item-effects.hbs",
    "public/templates/items/parts/item-forge.hbs",
    "public/templates/widgets/item-create.hbs",
  ].filter((rel) => fs.existsSync(path.join(rootDir, rel)));
  const hbsSingleFiles = [
    "public/templates/apps/actor-rest.hbs",
    "public/templates/actors/npc-compact-next.hbs",
  ].filter((rel) => fs.existsSync(path.join(rootDir, rel)));
  const hbsFiles = [
    ...new Set([
      ...hbsUxNextFiles,
      ...hbsAltFiles,
      ...hbsActorNextParts,
      ...hbsChatNextFiles,
      ...hbsAuthoringFiles,
      ...hbsSingleFiles,
    ]),
  ].sort((a, b) => a.localeCompare(b));

  const mjsUxNextFiles = walkFiles(rootDir, "module/applications/ux-next", ".mjs");
  const actorDir = path.join(rootDir, "module/applications/actor");
  const mjsAltActorFiles = fs.existsSync(actorDir)
    ? fs
        .readdirSync(actorDir)
        .filter((name) => name.startsWith("alt-") && name.endsWith(".mjs"))
        .sort((a, b) => a.localeCompare(b))
        .map((name) => path.posix.join("module/applications/actor", name))
    : [];
  const mjsFiles = [...new Set([...mjsUxNextFiles, ...mjsAltActorFiles])].sort((a, b) => a.localeCompare(b));

  const toolWindowFiles = [
    ...mjsUxNextFiles,
    "module/applications/actor/alt-next-apps.mjs",
    "module/applications/actor/alt-attack-dialog.mjs",
    "module/applications/actor/alt-note-editor.mjs",
    "module/applications/actor/alt-settings.mjs",
  ].filter((rel) => fs.existsSync(path.join(rootDir, rel)));

  const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), "utf8");

  // ---------------------------------------------------------------------------
  // Rule 1: Cascade layers (pf1.css 10 ordered layers, _index.css routing, no nested @layer)
  // ---------------------------------------------------------------------------
  const pf1CssPath = "css/pf1.css";
  if (fs.existsSync(path.join(rootDir, pf1CssPath))) {
    const pf1Css = stripCssComments(readFile(pf1CssPath));
    const layerDeclRegex = new RegExp(
      `@layer\\s+${EXPECTED_CASCADE_LAYERS.map((l) => escapeRegExp(l)).join("\\s*,\\s*")}\\s*;`,
    );
    if (!layerDeclRegex.test(pf1Css)) {
      addViolation(
        "cascade-layers",
        pf1CssPath,
        1,
        `Missing ordered 10-layer declaration: ${EXPECTED_CASCADE_LAYERS.join(", ")}`,
      );
    }
    if (!pf1Css.includes("layer(system.legacy)")) {
      addViolation("cascade-layers", pf1CssPath, 1, "pf1.system.css must be imported into layer(system.legacy)");
    }
  }
  else {
    addViolation("cascade-layers", pf1CssPath, 1, "Missing css/pf1.css");
  }

  const nextIndexPath = "css/next/_index.css";
  if (fs.existsSync(path.join(rootDir, nextIndexPath))) {
    const nextIndex = stripCssComments(readFile(nextIndexPath));
    const importMap = new Map();
    for (const match of nextIndex.matchAll(/@import\s+"([^"]+)"(?:\s+layer\(([^)]+)\))?\s*;/g)) {
      const target = match[1];
      const layer = match[2]?.trim() ?? null;
      if (importMap.has(target)) {
        addViolation(
          "cascade-layers",
          nextIndexPath,
          lineOf(nextIndex, match.index ?? 0),
          `Duplicate @import "${target}" in css/next/_index.css`,
        );
      }
      importMap.set(target, layer);
    }

    for (const rel of cssNextFiles) {
      const base = path.posix.basename(rel);
      if (base === "_index.css") continue;
      if (!importMap.has(base)) {
        addViolation("cascade-layers", nextIndexPath, 1, `css/next/${base} is not imported by css/next/_index.css`);
        continue;
      }
      const importedLayer = importMap.get(base);
      const css = stripCssComments(readFile(rel));
      const nestedLayers = [...css.matchAll(/@layer\s+([^;{]+)/g)];
      if (importedLayer && nestedLayers.length > 0) {
        for (const match of nestedLayers) {
          addViolation(
            "cascade-layers",
            rel,
            lineOf(css, match.index ?? 0),
            `Nested @layer ${match[1].trim()} inside file already imported into layer(${importedLayer})`,
          );
        }
      }
      else if (!importedLayer && nestedLayers.length === 0) {
        addViolation(
          "cascade-layers",
          rel,
          1,
          "File imported without layer(...) in _index.css must declare explicit @layer blocks",
        );
      }
      else if (importedLayer && !EXPECTED_CASCADE_LAYERS.includes(importedLayer)) {
        addViolation(
          "cascade-layers",
          nextIndexPath,
          1,
          `css/next/${base} imported into unknown layer(${importedLayer})`,
        );
      }
    }
  }
  else {
    addViolation("cascade-layers", nextIndexPath, 1, "Missing css/next/_index.css");
  }

  // ---------------------------------------------------------------------------
  // Rule 2: Zero duplicate @import lines in css/pf1.system.css
  // ---------------------------------------------------------------------------
  const pf1SystemCssPath = "css/pf1.system.css";
  if (fs.existsSync(path.join(rootDir, pf1SystemCssPath))) {
    const pf1SystemCss = stripCssComments(readFile(pf1SystemCssPath));
    const seenImports = new Set();
    for (const match of pf1SystemCss.matchAll(/@import\s+"([^"]+)"[^;]*;/g)) {
      const target = match[1];
      if (seenImports.has(target)) {
        addViolation(
          "duplicate-imports",
          pf1SystemCssPath,
          lineOf(pf1SystemCss, match.index ?? 0),
          `Duplicate @import "${target}" in css/pf1.system.css`,
        );
      }
      seenImports.add(target);
    }
  }

  // ---------------------------------------------------------------------------
  // Rules 3-6: CSS corpus purity checks
  // ---------------------------------------------------------------------------
  const dialectRegex = new RegExp(
    `(${APP_LOCAL_DIALECT_PREFIXES.map((p) => escapeRegExp(p)).join("|")})[a-zA-Z0-9-]*`,
    "g",
  );
  const legacyFontRegex = new RegExp(`\\b(?:${LEGACY_DECORATIVE_FONTS.join("|")})\\b`, "g");

  for (const rel of cssFiles) {
    const css = stripCssComments(readFile(rel));
    const isTokensFile = rel === "css/next/tokens.css";

    // Rule 3: Zero app-local token dialects (declarations and references)
    for (const match of css.matchAll(dialectRegex)) {
      addViolation(
        "app-local-tokens",
        rel,
        lineOf(css, match.index ?? 0),
        `Forbidden app-local token dialect "${match[0]}"`,
      );
    }

    // Rule 4: Zero literal colors outside css/next/tokens.css
    if (!isTokensFile) {
      for (const match of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        addViolation(
          "literal-color",
          rel,
          lineOf(css, match.index ?? 0),
          `Raw hex color literal "${match[0]}" outside css/next/tokens.css`,
        );
      }
      for (const match of css.matchAll(/\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\s*\(/gi)) {
        addViolation(
          "literal-color",
          rel,
          lineOf(css, match.index ?? 0),
          `Raw color function "${match[0].trim()}" outside css/next/tokens.css`,
        );
      }
      for (const match of css.matchAll(/var\(\s*--[a-zA-Z0-9-]+\s*,\s*(?:#[0-9a-fA-F]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\s*\()/gi)) {
        addViolation(
          "literal-color",
          rel,
          lineOf(css, match.index ?? 0),
          `Color fallback literal "${match[0]}" outside css/next/tokens.css`,
        );
      }
    }

    // Rule 5: Typography floor >= 0.75rem / 12px & Option A font discipline
    for (const match of css.matchAll(/font-size\s*:\s*([^;}{]+)/gi)) {
      const value = match[1].trim();
      const line = lineOf(css, match.index ?? 0);
      for (const pxMatch of value.matchAll(/([\d.]+)px\b/gi)) {
        const px = Number.parseFloat(pxMatch[1]);
        if (px < 12) {
          addViolation("typography-floor", rel, line, `font-size "${value}" is below 12px floor`);
        }
      }
      for (const remMatch of value.matchAll(/([\d.]+)rem\b/gi)) {
        const rem = Number.parseFloat(remMatch[1]);
        if (rem < 0.75) {
          addViolation("typography-floor", rel, line, `font-size "${value}" is below 0.75rem floor`);
        }
      }
    }
    for (const match of css.matchAll(/--font-size-(?:10|11)\b/g)) {
      addViolation(
        "typography-floor",
        rel,
        lineOf(css, match.index ?? 0),
        `Forbidden sub-12px font size token "${match[0]}"`,
      );
    }
    for (const match of css.matchAll(legacyFontRegex)) {
      addViolation(
        "legacy-font",
        rel,
        lineOf(css, match.index ?? 0),
        `Forbidden legacy decorative font "${match[0]}"`,
      );
    }

    // Rule 6: Zero banned idioms
    for (const match of css.matchAll(/\b999\d*px\b/gi)) {
      addViolation(
        "banned-idiom",
        rel,
        lineOf(css, match.index ?? 0),
        `Forbidden pill border-radius literal "${match[0]}"`,
      );
    }
    for (const match of css.matchAll(/--pf1n-radius-pill\b/g)) {
      addViolation(
        "banned-idiom",
        rel,
        lineOf(css, match.index ?? 0),
        `Forbidden removed token "${match[0]}"`,
      );
    }
    for (const match of css.matchAll(/\bopacity\s*:\s*([^;}{]+)/gi)) {
      const rawValue = match[1].trim();
      const cleaned = rawValue.replace(/\s*!important\s*$/i, "").trim();
      const pctMatch = cleaned.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))%$/);
      const num = pctMatch ? Number(pctMatch[1]) / 100 : Number(cleaned);
      // Allow opacity: 0 ONLY in css/next/tooltips.css for hidden tooltip fade-in endpoints;
      // keep all other CSS files strict (opacity < 1 rejected) and ban fractional/negative values everywhere.
      const allowZero = rel === "css/next/tooltips.css";
      if (!Number.isNaN(num) && (num < 0 || (num === 0 && !allowZero) || (num > 0 && num < 1))) {
        addViolation(
          "banned-idiom",
          rel,
          lineOf(css, match.index ?? 0),
          `Forbidden opacity < 1 ("opacity: ${rawValue}")`,
        );
      }
    }
    for (const match of css.matchAll(/\btransition(?:-property)?\s*:\s*[^;}{]*\ball\b/gi)) {
      addViolation(
        "banned-idiom",
        rel,
        lineOf(css, match.index ?? 0),
        `Forbidden "transition: all" (${match[0].trim()})`,
      );
    }
    for (const block of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = block[1].trim();
      const body = block[2];
      if (/(?:^|[\s,>+~])(?:th|td)(?:$|[\s,>+~.:#[{])/i.test(selector)) {
        const flexMatch = body.match(/\bdisplay\s*:\s*(?:inline-)?flex\b/i);
        if (flexMatch) {
          addViolation(
            "banned-idiom",
            rel,
            lineOf(css, (block.index ?? 0) + block[0].indexOf(flexMatch[0])),
            `Forbidden "${flexMatch[0]}" on table cell selector "${selector}"`,
          );
        }
      }
    }

    // Rule 6b: Zero container-wide bare inline `color:` overrides (breaks inheritance inside buttons/chips/tags)
    for (const hit of findInlineColorHijacks(css)) {
      addViolation(
        "inline-color-hijack",
        rel,
        lineOf(css, hit.index),
        `Broad bare-inline color override "${hit.selector} { color: ${hit.colorValue} }" breaks CSS color inheritance for nested buttons/chips/tags`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Rule 7: Zero legacy "app"/"pf1alt"/"pf1-alt" on AppV2 tool windows
  // ---------------------------------------------------------------------------
  const uxNextTsFiles = walkFiles(rootDir, "module/ux-next", ".ts");
  const configClassLists = collectConfigClassLists(rootDir, uxNextTsFiles);

  for (const rel of toolWindowFiles) {
    const src = readFile(rel);
    const matches = [...src.matchAll(/classes\s*:\s*\[([^\]]*)\]/g)];
    if (matches.length === 0) {
      addViolation("tool-window-classes", rel, 1, "No classes: [...] declaration found on AppV2 tool window module");
      continue;
    }
    for (const match of matches) {
      const line = lineOf(src, match.index ?? 0);
      const body = match[1];
      const literals = [...body.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
      const resolved = [...literals];
      for (const spreadMatch of body.matchAll(/\.\.\.\s*([A-Z0-9_]+_CONFIG)\.classes/g)) {
        const configName = spreadMatch[1];
        const fromConfig = configClassLists.get(configName);
        if (fromConfig) {
          resolved.push(...fromConfig);
        }
        else {
          addViolation(
            "tool-window-classes",
            rel,
            line,
            `Could not resolve spread "...${configName}.classes"`,
          );
        }
      }
      if (!resolved.includes("pf1n-app")) {
        addViolation(
          "tool-window-classes",
          rel,
          line,
          `Tool window classes [${resolved.join(", ")}] must include "pf1n-app"`,
        );
      }
      for (const cls of resolved) {
        if (LEGACY_TOOL_CLASSES.has(cls)) {
          addViolation(
            "tool-window-classes",
            rel,
            line,
            `Forbidden legacy window class "${cls}" on AppV2 tool window`,
          );
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Rule 8: Template hygiene (style=, raw title=, unsafe {{{, raw dev text leaks)
  // ---------------------------------------------------------------------------
  for (const rel of hbsFiles) {
    const hbs = stripHbsComments(readFile(rel));

    for (const match of hbs.matchAll(/(?<![a-zA-Z0-9-])style\s*=/gi)) {
      addViolation("template-hygiene", rel, lineOf(hbs, match.index ?? 0), "Forbidden inline style= attribute");
    }
    for (const match of hbs.matchAll(/(?<![a-zA-Z0-9-])title\s*=/gi)) {
      addViolation(
        "template-hygiene",
        rel,
        lineOf(hbs, match.index ?? 0),
        "Forbidden raw title= attribute (use data-pf1n-tooltip, data-tt-ref, data-tooltip, or aria-label)",
      );
    }

    const allowedTriple = ALLOWED_TRIPLE_STASH_BY_FILE[rel] ?? new Set();
    for (const match of hbs.matchAll(/\{\{\{([\s\S]*?)\}\}\}/g)) {
      const expr = match[1].trim();
      const isEnrichedHelper = /^enriched[A-Z]\w*$/.test(expr);
      if (!isEnrichedHelper && !allowedTriple.has(expr)) {
        addViolation(
          "template-hygiene",
          rel,
          lineOf(hbs, match.index ?? 0),
          `Unsafe triple-stash {{{${expr}}}} outside allowlist`,
        );
      }
    }

    // Strip data-* attributes before checking visible text for dev leaks.
    const visibleText = hbs.replaceAll(
      /\bdata-[a-z0-9-]+\s*=\s*(?:"[^"]*"|'[^']*')/gi,
      (m) => m.replaceAll(/[^\n]/g, " "),
    );
    for (const leak of RAW_DEV_TEXT_LEAKS) {
      let fromIndex = 0;
      while (fromIndex < visibleText.length) {
        const idx = visibleText.indexOf(leak, fromIndex);
        if (idx === -1) break;
        addViolation(
          "template-hygiene",
          rel,
          lineOf(visibleText, idx),
          `Raw developer text leak "${leak}" in visible template output`,
        );
        fromIndex = idx + leak.length;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Rule 9: Per-surface dead data-action guard across all PF1e-Next & Alt templates
  // ---------------------------------------------------------------------------
  const appHandlerFiles = walkFiles(rootDir, "module/applications", ".mjs");
  const actorAppHandlerFiles = walkFiles(rootDir, "module/applications/actor", ".mjs");
  const itemAppHandlerFiles = walkFiles(rootDir, "module/applications/item", ".mjs");
  const uxNextAppHandlerFiles = walkFiles(rootDir, "module/applications/ux-next", ".mjs");
  const readJoined = (files) => files.filter((rel) => fs.existsSync(path.join(rootDir, rel))).map((rel) => readFile(rel)).join("\n");

  const bindingsPath = "module/ux-next/foundry-bindings.ts";
  const bindingsText = fs.existsSync(path.join(rootDir, bindingsPath)) ? readFile(bindingsPath) : "";

  // Confirm turn-start-strip class delegation selectors remain present in foundry-bindings.ts.
  if (bindingsText) {
    for (const selector of TURN_STRIP_DELEGATION_SELECTORS) {
      if (!bindingsText.includes(selector)) {
        addViolation(
          "dead-data-action",
          bindingsPath,
          1,
          `Expected turn-start-strip delegation selector "${selector}" missing`,
        );
      }
    }
  }

  const npcCompactSurfaceText = extractClassBody(bindingsText, "NPCCompactSheetPF");
  const nextCharSurfaceText = extractClassBody(bindingsText, "PF1NextCharacterSheet");
  const chatNextSurfaceText = readJoined([
    "module/ux-next/foundry-bindings.ts",
    "module/ux-next/spell-card-controller.ts",
    "module/ux-next/public-privacy-serializer.ts",
  ]);
  const altSheetSurfaceText = readJoined([...actorAppHandlerFiles, ...uxNextAppHandlerFiles]);
  const itemSheetSurfaceText = readJoined([...itemAppHandlerFiles, ...uxNextAppHandlerFiles]);
  const itemCreateSurfaceText = readJoined(["module/applications/item/item-create.mjs"]);
  const uxNextToolSurfaceText = readJoined([
    ...uxNextAppHandlerFiles,
    ...appHandlerFiles,
  ]);

  const resolveSurfaceHandlerText = (rel) => {
    if (rel === "public/templates/actors/npc-compact-next.hbs") {
      return npcCompactSurfaceText;
    }
    if (rel === "public/templates/ux-next/character-sheet.hbs") {
      return nextCharSurfaceText;
    }
    if (rel.startsWith("public/templates/chat/")) {
      return chatNextSurfaceText;
    }
    if (rel === "public/templates/widgets/item-create.hbs") {
      return itemCreateSurfaceText;
    }
    if (rel.startsWith("public/templates/items/")) {
      return itemSheetSurfaceText;
    }
    if (
      rel.startsWith("public/templates/actors/alt/")
      || rel.startsWith("public/templates/actors/parts/")
    ) {
      return altSheetSurfaceText;
    }
    return uxNextToolSurfaceText;
  };

  const actionTemplates = [
    ...new Set([
      ...hbsUxNextFiles,
      ...hbsAltFiles,
      ...hbsActorNextParts,
      ...hbsChatNextFiles,
      ...hbsAuthoringFiles,
      ...(fs.existsSync(path.join(rootDir, "public/templates/actors/npc-compact-next.hbs"))
        ? ["public/templates/actors/npc-compact-next.hbs"]
        : []),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  const staticActions = new Set();
  for (const rel of actionTemplates) {
    const hbs = stripHbsComments(readFile(rel));
    const allowedUnwired = ALLOWED_UNWIRED_ACTIONS_BY_FILE[rel] ?? new Set();
    const surfaceHandlerText = resolveSurfaceHandlerText(rel);
    for (const match of hbs.matchAll(/\bdata-action\s*=\s*(["'])([^"']+)\1/g)) {
      const action = match[2].trim();
      if (!action || action.includes("{{")) continue;
      staticActions.add(action);
      if (allowedUnwired.has(action)) continue;
      if (!hasActionHandler(action, surfaceHandlerText)) {
        addViolation(
          "dead-data-action",
          rel,
          lineOf(hbs, match.index ?? 0),
          `Unwired data-action="${action}" (no matching handler in surface owner for ${rel})`,
        );
      }
    }
  }

  const allScannedFiles = new Set([...cssFiles, ...hbsFiles, ...mjsFiles]);
  return {
    violations,
    counts: {
      cssFiles: cssFiles.length,
      hbsFiles: hbsFiles.length,
      mjsFiles: mjsFiles.length,
      toolWindowFiles: toolWindowFiles.length,
      staticActions: staticActions.size,
      totalFiles: allScannedFiles.size,
    },
  };
}

function main() {
  const { violations, counts } = runDesignIdiomChecks(process.cwd());
  if (violations.length > 0) {
    console.error(
      `Design idiom check FAILED: ${violations.length} violation(s) across ${counts.totalFiles} files (${counts.cssFiles} CSS, ${counts.hbsFiles} HBS, ${counts.mjsFiles} MJS).`,
    );
    for (const v of violations) {
      console.error(`  [${v.rule}] ${v.file}:${v.line} — ${v.message}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Design idiom check PASSED: 0 violations across ${counts.totalFiles} files (${counts.cssFiles} CSS, ${counts.hbsFiles} HBS, ${counts.mjsFiles} MJS, ${counts.toolWindowFiles} tool windows, ${counts.staticActions} static data-actions).`,
  );
}

const isCli = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  main();
}
