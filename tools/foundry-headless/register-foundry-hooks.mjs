import fs from "node:fs";
import path from "node:path";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_FOUNDRY_APP_DIR = "/Applications/Foundry Virtual Tabletop.app/Contents/Resources/app";
export const FOUNDRY_APP_DIR = process.env.FOUNDRY_APP_DIR ?? DEFAULT_FOUNDRY_APP_DIR;

const VIRTUAL_EMPTY_PREFIX = "data:text/javascript;base64,";
// eslint-disable-next-line unicorn/prefer-uint8array-base64
const toBase64 = (text) => Buffer.from(text).toString("base64");
const EMPTY_ESM_URL = `${VIRTUAL_EMPTY_PREFIX}${toBase64("export default {}; export const __headlessStub = true;\n")}`;
const PROSEMIRROR_STUB_URL = `${VIRTUAL_EMPTY_PREFIX}${toBase64(`
class StubClass {}
export class Plugin extends StubClass {}
export class PluginKey extends StubClass {}
export class EditorState extends StubClass {}
export class EditorView extends StubClass {}
export class ProseMirrorMenu extends StubClass {}
export class ProseMirrorHighlightMatchesPlugin extends StubClass {}
export const defaultPlugins = {};
export const defaultSchema = {};
export default {};
`)}`;

const CODEMIRROR_STUB_URL = `${VIRTUAL_EMPTY_PREFIX}${toBase64(`
export default class HTMLCodeMirrorElement extends globalThis.HTMLElement {
  static tagName = "code-mirror";
}
`)}`;

let _hooksRegistered = false;
let _peggy = null;
let _registeredAppDir = null;

function getPeggy(appDir) {
  if (_peggy) return _peggy;
  const req = createRequire(path.join(appDir, "package.json"));
  _peggy = req("peggy");
  return _peggy;
}

/**
 * Determine whether a module specifier targets a browser/renderer-only external
 * dependency that cannot execute in headless Node.js.
 *
 * @param {string} specifier - Raw import specifier.
 * @returns {boolean} True if the specifier should be replaced with an empty ESM stub.
 */
function isBrowserOnlySpecifier(specifier) {
  return (
    specifier === "pixi.js"
    || specifier.startsWith("@pixi/")
    || specifier.startsWith("prosemirror-")
    || specifier.startsWith("@massifrg/")
    || specifier === "codemirror"
    || specifier.startsWith("@codemirror/")
    || specifier === "socket.io-client"
    || specifier === "simple-peer"
    || specifier === "@foundryvtt/pdfjs"
    || specifier === "jquery"
    || specifier === "eslint-linter-browserify"
  );
}

/**
 * Register Node 24 synchronous module hooks that map Foundry v14 `@common/*` and
 * `@client/*` path aliases straight to `FOUNDRY_APP_DIR` without copying or vendoring
 * any Foundry source files.
 *
 * Also compiles Foundry's `client/dice/grammar.pegjs` on load using Foundry's own
 * installed `peggy` package, and stubs missing `setup/_module.mjs` (stripped from
 * packaged Foundry builds) and renderer-only browser packages.
 *
 * @param {object} [options] - Hook registration options.
 * @param {string} [options.foundryAppDir] - Override path to Foundry's `Resources/app` directory.
 * @returns {{ foundryAppDir: string, alreadyRegistered: boolean }} Registration metadata.
 */
export function registerFoundryHooks(options = {}) {
  if (_hooksRegistered) {
    return { foundryAppDir: _registeredAppDir, alreadyRegistered: true };
  }

  const appDir = options.foundryAppDir ?? FOUNDRY_APP_DIR;
  if (!fs.existsSync(appDir)) {
    throw new Error(`Foundry VTT app directory not found: ${appDir}`);
  }

  const commonRoot = path.join(appDir, "common");
  const clientRoot = path.join(appDir, "client");
  const setupRoot = path.join(appDir, "setup");

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.endsWith("/codemirror/element.mjs") || specifier === "./codemirror/element.mjs") {
        return { url: CODEMIRROR_STUB_URL, shortCircuit: true };
      }
      if (specifier === "@common/prosemirror/_module.mjs" || specifier.endsWith("/common/prosemirror/_module.mjs")) {
        return { url: PROSEMIRROR_STUB_URL, shortCircuit: true };
      }
      if (specifier.startsWith("@common/")) {
        const target = path.join(commonRoot, specifier.slice("@common/".length));
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
      if (specifier.startsWith("@client/")) {
        const target = path.join(clientRoot, specifier.slice("@client/".length));
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
      if (specifier.startsWith("@setup/")) {
        const target = path.join(setupRoot, specifier.slice("@setup/".length));
        if (fs.existsSync(target)) {
          return { url: pathToFileURL(target).href, shortCircuit: true };
        }
        return { url: EMPTY_ESM_URL, shortCircuit: true };
      }
      if (isBrowserOnlySpecifier(specifier)) {
        return { url: EMPTY_ESM_URL, shortCircuit: true };
      }

      // Packaged Foundry builds omit `setup/_module.mjs` and `setup/setup.mjs`.
      if (specifier === "../setup/_module.mjs" || specifier === "../setup/setup.mjs") {
        const parentUrl = context.parentURL ?? "";
        if (parentUrl.startsWith(pathToFileURL(clientRoot).href)) {
          const candidate = path.resolve(path.dirname(fileURLToPath(parentUrl)), specifier);
          if (!fs.existsSync(candidate)) {
            return { url: EMPTY_ESM_URL, shortCircuit: true };
          }
        }
      }

      return nextResolve(specifier, context);
    },

    load(url, context, nextLoad) {
      if (url.endsWith(".pegjs")) {
        const filePath = fileURLToPath(url);
        const grammar = fs.readFileSync(filePath, "utf8");
        const peggy = getPeggy(appDir);
        const generated = peggy.generate(grammar, {
          output: "source",
          format: "es",
          allowedStartRules: ["Expression"],
        });
        // Foundry's `client/dice/_module.mjs` uses `import Parser from "./grammar.pegjs"`.
        const source = `${generated}\nexport default { parse: peg$parse, SyntaxError: peg$SyntaxError, StartRules: peg$allowedStartRules };\n`;
        return { format: "module", source, shortCircuit: true };
      }

      return nextLoad(url, context);
    },
  });

  _hooksRegistered = true;
  _registeredAppDir = appDir;
  return { foundryAppDir: appDir, alreadyRegistered: false };
}
