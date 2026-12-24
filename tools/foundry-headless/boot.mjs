/* eslint-disable unicorn/no-global-object-property-assignment, unicorn/numeric-separators-style, unicorn/no-unnecessary-global-this */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FOUNDRY_APP_DIR, registerFoundryHooks } from "./register-foundry-hooks.mjs";
import { MemoryCompendiumStore } from "./memory-compendium.mjs";
import { MemoryDatabaseStore, createMemorySocket } from "./memory-backend.mjs";

export { FOUNDRY_APP_DIR };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const DIST_DIR = path.join(REPO_ROOT, "dist");
const PACKS_DIR = path.join(REPO_ROOT, "packs");
const NEXT_OVERRIDES_DIR = path.join(PACKS_DIR, "next-overrides");

let _bootState = null;
let _bootPromise = null;

/**
 * Read Foundry VTT version and release metadata dynamically from `FOUNDRY_APP_DIR/package.json`.
 *
 * @param {string} [foundryAppDir] - Path to Foundry `Resources/app`.
 * @returns {{ version: string, coreVersion: string, release: object }} Parsed Foundry metadata.
 */
export function readFoundryPackageMeta(foundryAppDir = FOUNDRY_APP_DIR) {
  const pkgPath = path.join(foundryAppDir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const version = String(pkg.version ?? "");
  const [majorStr, minorStr] = version.split(".");
  const parsedMajor = Number.parseInt(majorStr ?? "", 10);
  const parsedMinor = Number.parseInt(minorStr ?? "", 10);
  const pkgRelease = pkg.release && typeof pkg.release === "object" ? pkg.release : {};
  const generation = Number.isInteger(pkgRelease.generation) ? pkgRelease.generation : parsedMajor;
  const build = Number.isInteger(pkgRelease.build) ? pkgRelease.build : parsedMinor;
  const coreVersion = Number.isInteger(generation) && Number.isInteger(build)
    ? `${generation}.${build}`
    : version;
  return {
    version,
    coreVersion,
    release: {
      generation,
      build,
      channel: pkgRelease.channel ?? "stable",
      version: coreVersion,
      node_version: pkgRelease.node_version ?? Number.parseInt(process.versions.node.split(".", 1)[0], 10),
    },
  };
}

/**
 * Create an in-memory Web Storage implementation (`localStorage` / `sessionStorage`).
 *
 * @returns {Storage} In-memory storage instance.
 */
function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.has(String(key)) ? map.get(String(key)) : null;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key) {
      map.delete(String(key));
    },
    setItem(key, value) {
      map.set(String(key), String(value));
    },
  };
}

/**
 * Install minimal non-rendering DOM/browser globals required so real Foundry v14
 * `client/` modules and `dist/pf1.mjs` import cleanly inside Node.js 24.
 */
function installMinimalHeadlessGlobals() {
  const g = globalThis;
  g.logger ??= console;
  if (!("window" in g)) g.window = g;
  if (!("self" in g)) g.self = g;
  if (!("parent" in g)) g.parent = g;
  if (!("top" in g)) g.top = g;

  const makeClassList = () => {
    const set = new Set();
    return {
      add(...cls) {
        for (const c of cls) set.add(c);
      },
      remove(...cls) {
        for (const c of cls) set.delete(c);
      },
      toggle(c, force) {
        const next = force ?? !set.has(c);
        if (next) set.add(c);
        else set.delete(c);
        return next;
      },
      contains(c) {
        return set.has(c);
      },
      get length() {
        return set.size;
      },
      [Symbol.iterator]() {
        return set.values();
      },
    };
  };

  const makeElement = (tagName = "div") => ({
    tagName: String(tagName).toUpperCase(),
    nodeType: 1,
    style: { setProperty() {}, getPropertyValue: () => "", removeProperty() {} },
    dataset: {},
    classList: makeClassList(),
    children: [],
    childNodes: [],
    attributes: {},
    innerHTML: "",
    textContent: "",
    value: "",
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    },
    getAttribute(k) {
      return this.attributes[k] ?? null;
    },
    removeAttribute(k) {
      delete this.attributes[k];
    },
    hasAttribute(k) {
      return k in this.attributes;
    },
    appendChild(child) {
      this.children.push(child);
      this.childNodes.push(child);
      return child;
    },
    append(...children) {
      for (const c of children) this.children.push(c);
      for (const c of children) this.childNodes.push(c);
    },
    prepend(...children) {
      this.children.unshift(...children);
      this.childNodes.unshift(...children);
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      return child;
    },
    remove() {},
    cloneNode() {
      return makeElement(tagName);
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    matches() {
      return false;
    },
    getBoundingClientRect() {
      return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    },
    getContext() {
      return null;
    },
    focus() {},
    blur() {},
    click() {},
  });

  if (!g.document) {
    g.document = {
      documentElement: makeElement("html"),
      body: makeElement("body"),
      head: makeElement("head"),
      activeElement: null,
      readyState: "complete",
      fonts: { ready: Promise.resolve(), add() {} },
      createElement: makeElement,
      createElementNS: (_ns, tag) => makeElement(tag),
      createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
      createDocumentFragment: () => makeElement("#fragment"),
      createRange: () => ({
        createContextualFragment: () => makeElement("#fragment"),
        selectNodeContents() {},
      }),
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      getElementsByClassName: () => [],
      getElementsByTagName: () => [],
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => true,
    };
  }

  g.getComputedStyle ??= () => ({ getPropertyValue: () => "" });
  g.HTMLElement ??= class HTMLElement {};
  g.HTMLDivElement ??= class HTMLDivElement extends g.HTMLElement {};
  g.HTMLFormElement ??= class HTMLFormElement extends g.HTMLElement {};
  g.HTMLInputElement ??= class HTMLInputElement extends g.HTMLElement {};
  g.HTMLButtonElement ??= class HTMLButtonElement extends g.HTMLElement {};
  g.HTMLSelectElement ??= class HTMLSelectElement extends g.HTMLElement {};
  g.HTMLTextAreaElement ??= class HTMLTextAreaElement extends g.HTMLElement {};
  g.HTMLAnchorElement ??= class HTMLAnchorElement extends g.HTMLElement {};
  g.HTMLImageElement ??= class HTMLImageElement extends g.HTMLElement {};
  g.HTMLCanvasElement ??= class HTMLCanvasElement extends g.HTMLElement {};
  g.HTMLTemplateElement ??= class HTMLTemplateElement extends g.HTMLElement {};
  g.SVGElement ??= class SVGElement {};
  g.Node ??= class Node {};
  g.Element ??= g.HTMLElement;
  g.DocumentFragment ??= class DocumentFragment {};
  g.Event ??= class Event {
    constructor(type) {
      this.type = type;
    }
  };
  g.CustomEvent ??= class CustomEvent extends g.Event {
    constructor(type, init = {}) {
      super(type);
      this.detail = init.detail;
    }
  };
  g.MouseEvent ??= class MouseEvent extends g.Event {};
  g.KeyboardEvent ??= class KeyboardEvent extends g.Event {};
  g.DragEvent ??= class DragEvent extends g.Event {};
  g.FocusEvent ??= class FocusEvent extends g.Event {};
  g.MutationObserver ??= class MutationObserver {
    observe() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
  g.ResizeObserver ??= class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IntersectionObserver ??= class IntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.DOMParser ??= class DOMParser {
    parseFromString() {
      return { body: makeElement("body"), documentElement: makeElement("html"), querySelector: () => null, querySelectorAll: () => [] };
    }
  };
  g.customElements ??= {
    _defs: new Map(),
    define(name, ctor) {
      this._defs.set(name, ctor);
    },
    get(name) {
      return this._defs.get(name);
    },
    whenDefined() {
      return Promise.resolve();
    },
  };
  g.localStorage ??= createMemoryStorage();
  g.sessionStorage ??= createMemoryStorage();
  g.location ??= new URL("http://localhost:30000/game");
  g.history ??= { pushState() {}, replaceState() {} };
  g.innerWidth ??= 1920;
  g.innerHeight ??= 1080;
  g.devicePixelRatio ??= 1;
  g.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.ROUTE_PREFIX ??= "";
  g.SIGNED_EULA ??= true;
  g.MESSAGES ??= [];
  g.requestAnimationFrame ??= (cb) => {
    const id = setTimeout(() => cb(Date.now()), 16);
    id.unref?.();
    return id;
  };
  g.cancelAnimationFrame ??= (id) => clearTimeout(id);
  g.AudioContext ??= class AudioContext {};
  g.webkitAudioContext ??= g.AudioContext;
  g.BiquadFilterNode ??= class BiquadFilterNode {};
  g.ConvolverNode ??= class ConvolverNode {};
  g.Worker ??= class Worker {
    postMessage() {}
    terminate() {}
    addEventListener() {}
    removeEventListener() {}
  };
  g.Image ??= class Image {};
  g.FileReader ??= class FileReader {};
  g.ClipboardItem ??= class ClipboardItem {};
  g.CSS ??= { escape: String, supports: () => false };
  g.WebGL2RenderingContext ??= {
    ZERO: 0,
    ONE: 1,
    SRC_COLOR: 0x0300,
    ONE_MINUS_SRC_COLOR: 0x0301,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    DST_ALPHA: 0x0304,
    ONE_MINUS_DST_ALPHA: 0x0305,
    DST_COLOR: 0x0306,
    ONE_MINUS_DST_COLOR: 0x0307,
    FUNC_ADD: 0x8006,
    FUNC_SUBTRACT: 0x800a,
    FUNC_REVERSE_SUBTRACT: 0x800b,
    MIN: 0x8007,
    MAX: 0x8008,
  };
  g.WebGLRenderingContext ??= g.WebGL2RenderingContext;
  if (g.navigator && typeof g.navigator.appVersion !== "string") {
    Object.defineProperty(g.navigator, "appVersion", { value: "5.0 (Headless Node)", configurable: true });
  }
  if (g.navigator && !g.navigator.clipboard) {
    Object.defineProperty(g.navigator, "clipboard", {
      value: { writeText: async () => {}, readText: async () => "" },
      configurable: true,
    });
  }

  // Minimal geometric/renderer PIXI shim so Foundry's `client/documents/token.mjs`
  // and `client/canvas/*` modules load cleanly without WebGL.
  /* eslint-disable @stylistic/lines-between-class-members */
  if (!g.PIXI) {
    class Point {
      constructor(x = 0, y = 0) {
        this.x = x;
        this.y = y;
      }
      copyFrom(p) {
        this.x = p.x;
        this.y = p.y;
        return this;
      }
      clone() {
        return new Point(this.x, this.y);
      }
      set(x = 0, y = x) {
        this.x = x;
        this.y = y;
        return this;
      }
    }
    class Rectangle {
      constructor(x = 0, y = 0, width = 0, height = 0) {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
      }
      static EMPTY = new Rectangle(0, 0, 0, 0);
      get left() {
        return this.x;
      }
      get right() {
        return this.x + this.width;
      }
      get top() {
        return this.y;
      }
      get bottom() {
        return this.y + this.height;
      }
      contains(x, y) {
        return x >= this.x && x < this.x + this.width && y >= this.y && y < this.y + this.height;
      }
      clone() {
        return new Rectangle(this.x, this.y, this.width, this.height);
      }
    }
    class Circle {
      constructor(x = 0, y = 0, radius = 0) {
        this.x = x;
        this.y = y;
        this.radius = radius;
      }
      clone() {
        return new Circle(this.x, this.y, this.radius);
      }
    }
    class Ellipse {
      constructor(x = 0, y = 0, halfWidth = 0, halfHeight = 0) {
        this.x = x;
        this.y = y;
        this.width = halfWidth;
        this.height = halfHeight;
      }
      clone() {
        return new Ellipse(this.x, this.y, this.width, this.height);
      }
    }
    class Polygon {
      constructor(...points) {
        this.points = Array.isArray(points[0]) ? points[0] : points;
      }
      clone() {
        return new Polygon([...this.points]);
      }
    }
    class Matrix {
      constructor(a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0) {
        Object.assign(this, { a, b, c, d, tx, ty });
      }
      static IDENTITY = new Matrix();
    }
    class DisplayObject {}
    class Container extends DisplayObject {
      constructor() {
        super();
        this.children = [];
      }
      addChild(...items) {
        this.children.push(...items);
        return items[0];
      }
      removeChild(item) {
        const idx = this.children.indexOf(item);
        if (idx !== -1) this.children.splice(idx, 1);
        return item;
      }
      destroy() {}
    }
    class Graphics extends Container {}
    class Sprite extends Container {}
    class Mesh extends Container {}
    class Text extends Sprite {}
    class Shader {
      constructor(program, uniforms = {}) {
        this.program = program;
        this.uniforms = uniforms;
      }
    }
    class Program {
      static defaultVertexPrecision = "highp";
      static defaultFragmentPrecision = "highp";
      static from() {
        return new Program();
      }
    }
    class Filter extends Shader {
      constructor(vertexSrc, fragmentSrc, uniforms = {}) {
        super(new Program(), uniforms);
        this.vertexSrc = vertexSrc;
        this.fragmentSrc = fragmentSrc;
      }
    }
    class Transform {
      constructor() {
        this.worldTransform = new Matrix();
        this.localTransform = new Matrix();
        this.position = new Point();
        this.scale = new Point(1, 1);
        this.pivot = new Point();
        this.skew = new Point();
        this.rotation = 0;
      }
      updateTransform() {}
      updateLocalTransform() {}
    }
    class AbstractBatchRenderer {}
    class BatchRenderer extends AbstractBatchRenderer {}
    class BatchShaderGenerator {}
    class SmoothGraphics extends Graphics {}
    class SmoothGraphicsShader extends Shader {}
    class Color {
      static shared = new Color();
      constructor(value = 0) {
        this.value = value;
      }
    }
    g.PIXI = {
      Point,
      ObservablePoint: Point,
      Rectangle,
      RoundedRectangle: Rectangle,
      Circle,
      Ellipse,
      Polygon,
      Matrix,
      Transform,
      DisplayObject,
      Container,
      Graphics,
      Sprite,
      TilingSprite: Sprite,
      NineSlicePlane: Mesh,
      Mesh,
      Text,
      TextStyle: class TextStyle {},
      BitmapText: Text,
      Shader,
      Program,
      Filter,
      Color,
      AbstractBatchRenderer,
      BatchRenderer,
      BatchShaderGenerator,
      smooth: {
        SmoothGraphics,
        SmoothGraphicsShader,
      },
      Bounds: class Bounds {},
      MaskData: class MaskData {},
      TYPES: { FLOAT: 5126, UNSIGNED_BYTE: 5121, UNSIGNED_SHORT: 5123, HALF_FLOAT: 5131 },
      FORMATS: { RGBA: 6408, RGB: 6407, RG: 33319, RED: 6403, ALPHA: 6406, LUMINANCE: 6409 },
      INTERNAL_FORMATS: { RGBA: 6408, RGB: 6407, RG8: 33323, R8: 33321 },
      CLEAR_MODES: { NO: 0, YES: 1, AUTO: 2, BLEND: 1, CLEAR: 1, MANUAL: 0 },
      BUFFER_BITS: { COLOR: 16384, DEPTH: 256, STENCIL: 1024 },
      COLOR_MASK_BITS: { RED: 1, GREEN: 2, BLUE: 4, ALPHA: 8 },
      MASK_TYPES: { NONE: 0, SCISSOR: 1, STENCIL: 2, SPRITE: 3, COLOR: 4 },
      MSAA_QUALITY: { NONE: 0, LOW: 2, MEDIUM: 4, HIGH: 8 },
      LINE_CAP: { BUTT: "butt", ROUND: "round", SQUARE: "square" },
      LINE_JOIN: { MITER: "miter", BEVEL: "bevel", ROUND: "round" },
      UPDATE_PRIORITY: { INTERACTION: 50, HIGH: 25, NORMAL: 0, LOW: -25, UTILITY: -50 },
      ENV: { WEBGL_LEGACY: 0, WEBGL: 1, WEBGL2: 2 },
      BufferResource: class BufferResource {},
      Texture: class Texture {
        static EMPTY = {};
        static WHITE = {};
        static from() {
          return new Texture();
        }
        static fromBuffer() {
          return new Texture();
        }
      },
      ExtensionType: {
        DetectionParser: "detection-parser",
        LoadParser: "load-parser",
        RendererPlugin: "renderer-plugin",
        ResolveParser: "resolve-parser",
      },
      LoaderParserPriority: { High: 2, Normal: 1, Low: 0 },
      extensions: { add() {}, remove() {} },
      Assets: { cache: new Map(), get: () => null, init: async () => {}, load: async () => null, unload: async () => {} },
      EventBoundary: class EventBoundary {},
      RenderTexture: { create: () => ({}) },
      BaseTexture: class BaseTexture {
        static defaultOptions = {};
      },
      BatchGeometry: class BatchGeometry {},
      Geometry: class Geometry {},
      UniformGroup: class UniformGroup {},
      Renderer: class Renderer {},
      Application: class Application {},
      Ticker: class Ticker {
        static shared = { add() {}, remove() {}, stop() {}, start() {} };
      },
      PRECISION: { LOW: "lowp", MEDIUM: "mediump", HIGH: "highp" },
      BLEND_MODES: { NORMAL: 0, ADD: 1, MULTIPLY: 2, SCREEN: 3 },
      DRAW_MODES: { TRIANGLES: 4, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3, POINTS: 0 },
      SCALE_MODES: { LINEAR: 1, NEAREST: 0 },
      WRAP_MODES: { CLAMP: 33071, REPEAT: 10497, MIRRORED_REPEAT: 33648 },
      MIPMAP_MODES: { OFF: 0, POW2: 1, ON: 2 },
      ALPHA_MODES: { NPM: 0, UNPACK: 1, PMA: 2 },
      SHAPES: { POLY: 0, RECT: 1, CIRC: 2, ELIP: 3, RREC: 4 },
      GC_MODES: { AUTO: 0, MANUAL: 1 },
      settings: { RENDER_OPTIONS: {}, SCALE_MODE: 1, FILTER_RESOLUTION: 1 },
      utils: {
        EventEmitter: class EventEmitter {
          on() {
            return this;
          }
          off() {
            return this;
          }
          emit() {
            return false;
          }
        },
        hex2rgb: (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255],
        rgb2hex: (rgb) => ((Math.round(rgb[0] * 255) << 16) + (Math.round(rgb[1] * 255) << 8) + Math.round(rgb[2] * 255)),
        string2hex: (s) => parseInt(String(s).replace(/^#/, ""), 16) || 0,
      },
      filters: {
        AlphaFilter: Filter,
        BlurFilter: Filter,
        ColorMatrixFilter: Filter,
        DisplacementFilter: Filter,
        FXAAFilter: Filter,
        NoiseFilter: Filter,
      },
      DEG_TO_RAD: Math.PI / 180,
      RAD_TO_DEG: 180 / Math.PI,
      PI_2: Math.PI * 2,
    };
  }
  /* eslint-enable @stylistic/lines-between-class-members */
}

/**
 * Intercept `fetch()` for local PF1e-Next assets (`next-overrides/*.json`, `lang/*.json`,
 * `system.json`, `help.json`) so `dist/pf1.mjs` preloads all 13 compiled packs cleanly
 * from disk with zero HTTP server and zero network traffic.
 *
 * @param {string} systemId - System ID (e.g. `"pf1-next"`).
 * @returns {Function} Restore function for original `fetch`.
 */
function installLocalAssetFetch(systemId) {
  const originalFetch = globalThis.fetch?.bind(globalThis);
  const sysPrefix = `systems/${systemId}/`;

  const resolveLocalFile = (urlStr) => {
    let pathname = urlStr;
    try {
      if (/^https?:\/\//.test(urlStr)) {
        pathname = new URL(urlStr).pathname;
      }
    }
    catch {
      // Keep raw urlStr for relative path matching.
    }
    const clean = pathname.replace(/^\/+/, "");
    if (!clean.startsWith(sysPrefix)) return null;

    const rel = clean.slice(sysPrefix.length);
    if (rel.startsWith("next-overrides/")) {
      const fileName = rel.slice("next-overrides/".length);
      const fromPacks = path.join(NEXT_OVERRIDES_DIR, fileName);
      if (fs.existsSync(fromPacks)) return fromPacks;
      const fromDist = path.join(DIST_DIR, rel);
      if (fs.existsSync(fromDist)) return fromDist;
      return null;
    }
    const fromDist = path.join(DIST_DIR, rel);
    if (fs.existsSync(fromDist)) return fromDist;
    return null;
  };

  globalThis.fetch = async (input, init) => {
    const rawUrl = typeof input === "string"
      ? input
      : (input instanceof URL ? input.href : String(input?.url ?? ""));

    const localPath = resolveLocalFile(rawUrl);
    if (localPath) {
      const body = fs.readFileSync(localPath);
      const ext = path.extname(localPath).toLowerCase();
      let contentType = "application/octet-stream";
      switch (ext) {
        case ".json":
          contentType = "application/json; charset=utf-8";
          break;
        case ".html":
        case ".hbs":
          contentType = "text/html; charset=utf-8";
          break;
        case ".txt":
        case ".md":
          contentType = "text/plain; charset=utf-8";
          break;
      }
      return new Response(body, {
        status: 200,
        headers: { "content-type": contentType },
      });
    }

    if (rawUrl.startsWith("systems/") || rawUrl.startsWith("/systems/")) {
      return Response.json(
        { error: `Not found in headless store: ${rawUrl}` },
        { status: 404 },
      );
    }

    if (originalFetch) return originalFetch(input, init);
    throw new Error(`No fetch handler for URL: ${rawUrl}`);
  };

  return () => {
    if (originalFetch) globalThis.fetch = originalFetch;
  };
}

/**
 * Wrap `setInterval` briefly so Foundry's `GameTime` sync timer does not keep the
 * Node.js event loop alive after tests or benchmarks finish.
 *
 * @template T
 * @param {() => T} fn - Function to execute.
 * @returns {T} Return value of `fn`.
 */
function withUnrefIntervals(fn) {
  const orig = setInterval;
  globalThis.setInterval = (...args) => {
    const handle = orig(...args);
    handle?.unref?.();
    return handle;
  };
  try {
    return fn();
  }
  finally {
    globalThis.setInterval = orig;
  }
}

/**
 * Boot a REAL headless Foundry VTT v14 runtime in Node.js 24, load the compiled
 * `dist/pf1.mjs` system, fire `init` / `setup` / `ready`, and preload all 13
 * PF1e-Next compiled rule packs from `packs/next-overrides/`.
 *
 * Idempotent: repeated calls return the cached runtime unless `force: true`.
 *
 * @param {object} [options] - Boot options.
 * @param {string} [options.foundryAppDir] - Override path to Foundry v14 `Resources/app`.
 * @param {string} [options.rulesetVariant] - Initial `rulesetVariant` setting (`"paizo_1pp"` or `"eitr_2021"`).
 * @param {string[]} [options.preloadPacks] - Optional pack names to parse eagerly (e.g. `["classes"]`).
 * @param {boolean} [options.force] - Force re-initializing world state if already booted.
 * @returns {Promise<object>} Headless runtime handle.
 */
export async function bootHeadlessFoundry(options = {}) {
  if (_bootState && !options.force) {
    if (options.rulesetVariant) {
      await globalThis.game.settings.set(globalThis.game.system.id, "rulesetVariant", options.rulesetVariant);
    }
    return _bootState;
  }
  if (_bootPromise && !options.force) {
    return _bootPromise;
  }

  _bootPromise = (async () => {
    const bootStart = performance.now();
    const foundryAppDir = options.foundryAppDir ?? FOUNDRY_APP_DIR;
    const foundryMeta = readFoundryPackageMeta(foundryAppDir);

    registerFoundryHooks({ foundryAppDir });
    installMinimalHeadlessGlobals();

    // Load Foundry's own installed Handlebars & Showdown so helpers called at boot work authentically.
    const foundryRequire = createRequire(path.join(foundryAppDir, "package.json"));
    globalThis.Handlebars ??= foundryRequire("handlebars");
    globalThis.HandlebarsIntl ??= foundryRequire("handlebars-intl");
    globalThis.showdown ??= foundryRequire("showdown");
    globalThis.SparkMD5 ??= foundryRequire("spark-md5");

    // 1. Load REAL Foundry v14 common server entrypoint.
    const foundryUrl = (rel) => pathToFileURL(path.join(foundryAppDir, rel)).href;
    const commonServer = await import(/* @vite-ignore */ foundryUrl("common/server.mjs"));
    // `client/applications/detached/window-manager.mjs` expects `foundry.applications` if `globalThis.foundry` is already set.
    globalThis.foundry.applications ??= {};

    // 2. Load REAL Foundry v14 client modules directly from FOUNDRY_APP_DIR.
    // Using `file://` URLs with `@vite-ignore` ensures Node's native ESM loader (and our
    // `node:module` `registerHooks()`) handles Foundry even when invoked inside Vitest.
    const clientModule = await import(/* @vite-ignore */ foundryUrl("client/_module.mjs"));
    const globalConfig = await import(/* @vite-ignore */ foundryUrl("client/config.mjs"));
    const Hooks = (await import(/* @vite-ignore */ foundryUrl("client/helpers/hooks.mjs"))).default;
    const Localization = (await import(/* @vite-ignore */ foundryUrl("client/helpers/localization.mjs"))).default;
    const ClientSettings = (await import(/* @vite-ignore */ foundryUrl("client/helpers/client-settings.mjs"))).default;
    const GameTime = (await import(/* @vite-ignore */ foundryUrl("client/helpers/time.mjs"))).default;
    const {
      CONST,
      applications,
      appv1,
      data,
      dice,
      documents,
      helpers,
      utils,
    } = clientModule;

    const CONFIG = { ...globalConfig };
    const prosemirror = { ...clientModule.prosemirror };

    // 3. Expose authentic Foundry v14 globals matching `client/client.mjs`.
    Object.assign(globalThis, {
      foundry: {
        ...clientModule,
        CONFIG,
        prosemirror,
      },
      CONST,
      CONFIG,
      ui: clientModule.ui ?? {
        notifications: {
          info() {},
          warn() {},
          error(msg) {
            console.error("[Foundry UI Error]", msg);
          },
        },
        chat: null,
        combat: null,
        actors: null,
        items: null,
        nav: null,
        sidebar: null,
        controls: null,
      },
      _del: new data.operators.ForcedDeletion(),
      _replace: data.operators.ForcedReplacement.create,
      _loc: (id) => (globalThis.game?.i18n ? globalThis.game.i18n.localize(id) : String(id)),

      vtt: CONST.vtt,
      logger: console,

      // Real Foundry v14 Document Classes
      ActiveEffect: documents.ActiveEffect,
      Actor: documents.Actor,
      ActorDelta: documents.ActorDelta,
      Adventure: documents.Adventure,
      AmbientLightDocument: documents.AmbientLightDocument,
      AmbientSoundDocument: documents.AmbientSoundDocument,
      Card: documents.Card,
      Cards: documents.Cards,
      ChatMessage: documents.ChatMessage,
      Combat: documents.Combat,
      Combatant: documents.Combatant,
      CombatantGroup: documents.CombatantGroup,
      DrawingDocument: documents.DrawingDocument,
      FogExploration: documents.FogExploration,
      Folder: documents.Folder,
      Item: documents.Item,
      JournalEntry: documents.JournalEntry,
      JournalEntryCategory: documents.JournalEntryCategory,
      JournalEntryPage: documents.JournalEntryPage,
      Level: documents.Level,
      Macro: documents.Macro,
      MeasuredTemplateDocument: documents.MeasuredTemplateDocument,
      NoteDocument: documents.NoteDocument,
      Playlist: documents.Playlist,
      PlaylistSound: documents.PlaylistSound,
      RegionBehavior: documents.RegionBehavior,
      RegionDocument: documents.RegionDocument,
      RollTable: documents.RollTable,
      Scene: documents.Scene,
      Setting: documents.Setting,
      TableResult: documents.TableResult,
      TileDocument: documents.TileDocument,
      TokenDocument: documents.TokenDocument,
      User: documents.User,
      WallDocument: documents.WallDocument,

      // Real Global Helpers
      Color: utils.Color,
      Collection: utils.Collection,
      fromUuid: utils.fromUuid,
      fromUuidSync: utils.fromUuidSync,
      getDocumentClass: utils.getDocumentClass,
      Hooks,
      ProseMirror: prosemirror,
      Roll: dice.Roll,
      TextEditor: applications?.ux?.TextEditor,
      Application: appv1?.api?.Application,
      Dialog: appv1?.api?.Dialog,
      FormApplication: appv1?.api?.FormApplication,
      DocumentSheet: appv1?.api?.DocumentSheet,
      _token: null,
    });

    // Ensure `ui.notifications` exists with Foundry v14 notification methods.
    globalThis.ui.notifications ??= {
      info() {
        return { id: "noop" };
      },
      warn() {
        return { id: "noop" };
      },
      notify() {
        return { id: "noop" };
      },
      remove() {},
      update() {},
      error(msg) {
        console.error("[Foundry UI Error]", msg);
        return { id: "noop" };
      },
    };
    globalThis.ui.notifications.remove ??= () => {};
    globalThis.ui.notifications.notify ??= () => ({ id: "noop" });
    globalThis.ui.notifications.update ??= () => {};
    globalThis.ui.notifications.success ??= () => ({ id: "noop" });
    // Minimal non-DOM sidebar tab stubs referenced by real Foundry document `_onCreate` / `_onDelete` hooks.
    globalThis.ui.combat ??= { viewed: null, render() {}, initialize() {} };
    globalThis.ui.actors ??= { render() {} };
    globalThis.ui.items ??= { render() {} };
    globalThis.ui.chat ??= { render() {}, processMessage() {} };

    // Real Foundry v14 `ClientDatabaseBackend` wired to our in-memory socket store.
    CONFIG.DatabaseBackend = new data.ClientDatabaseBackend();

    // Load PF1e-Next `system.json` metadata.
    const systemJson = JSON.parse(fs.readFileSync(path.join(DIST_DIR, "system.json"), "utf8"));
    const systemId = systemJson.id;
    const enLang = JSON.parse(fs.readFileSync(path.join(DIST_DIR, "lang/en.json"), "utf8"));

    installLocalAssetFetch(systemId);

    // Prepare in-memory compendium + database store.
    const compendiums = new MemoryCompendiumStore({
      packsRoot: PACKS_DIR,
      systemId,
      packDefs: systemJson.packs ?? [],
    });
    const dbStore = new MemoryDatabaseStore({ compendiums });
    const sysPrefix = `systems/${systemId}/`;
    const templateLoader = (templatePath) => {
      const clean = String(templatePath ?? "").replace(/^\/+/, "");
      if (clean.startsWith(sysPrefix)) {
        const localFile = path.join(DIST_DIR, clean.slice(sysPrefix.length));
        if (fs.existsSync(localFile)) {
          return { path: templatePath, html: fs.readFileSync(localFile, "utf8") };
        }
      }
      if (clean.startsWith("templates/")) {
        const coreFile = path.join(foundryAppDir, clean);
        if (fs.existsSync(coreFile)) {
          return { path: templatePath, html: fs.readFileSync(coreFile, "utf8") };
        }
      }
      return { path: templatePath, error: `Template not found in headless store: ${templatePath}` };
    };
    const socket = createMemorySocket(dbStore, { templateLoader });
    CONFIG.DatabaseBackend._activateSocketListeners(socket);

    // Seed core GM user matching Foundry v14 `User` schema.
    const gmUserData = {
      _id: "headlessGM000001",
      name: "Headless GM",
      role: CONST.USER_ROLES.GAMEMASTER,
      color: "#ff6400",
      avatar: null,
      character: null,
      flags: {},
      permissions: {},
      hotbar: {},
      _stats: {
        coreVersion: foundryMeta.coreVersion,
        systemId,
        systemVersion: systemJson.version,
        createdTime: Date.now(),
        modifiedTime: Date.now(),
        lastModifiedBy: "headlessGM000001",
      },
    };
    dbStore._getWorldMap("User").set(gmUserData._id, globalThis.foundry.utils.deepClone(gmUserData));

    // Construct real `Localization` instance with PF1e-Next `dist/lang/en.json`.
    const i18n = new Localization("en.core");
    i18n.translations = enLang;
    i18n._fallback = enLang;

    // Build complete `documentTypes` and `model` maps including `CONST.BASE_DOCUMENT_TYPE`
    // for all Foundry v14 document types (e.g. `Combat`, `Combatant`, `Scene`, etc.).
    const allDocumentTypes = {};
    const allModel = {};
    for (const [docType, subtypes] of Object.entries(systemJson.documentTypes ?? {})) {
      const list = Array.isArray(subtypes) ? [...subtypes] : Object.keys(subtypes);
      if (!list.includes(CONST.BASE_DOCUMENT_TYPE)) list.push(CONST.BASE_DOCUMENT_TYPE);
      allDocumentTypes[docType] = list;
      allModel[docType] = Object.fromEntries(list.map((st) => [st, {}]));
    }
    for (const coreDocType of CONST.ALL_DOCUMENT_TYPES ?? Object.keys(documents)) {
      if (!(coreDocType in allDocumentTypes)) {
        allDocumentTypes[coreDocType] = [CONST.BASE_DOCUMENT_TYPE];
        allModel[coreDocType] = { [CONST.BASE_DOCUMENT_TYPE]: {} };
      }
    }

    // Build minimal `game` instance backed by REAL Foundry v14 collections/helpers.
    const game = {
      view: "game",
      ready: false,
      active: true,
      paused: false,
      socket,
      version: foundryMeta.coreVersion,
      release: { ...foundryMeta.release },
      world: {
        id: "headless-world",
        title: "PF1e-Next Headless Runtime",
        system: systemId,
      },
      system: {
        ...systemJson,
        active: true,
        type: "system",
      },
      modules: new utils.Collection(),
      packs: new utils.Collection(),
      collections: new utils.Collection(),
      documentTypes: allDocumentTypes,
      data: {
        release: { generation: foundryMeta.release.generation, build: foundryMeta.release.build },
        world: { id: "headless-world", title: "PF1e-Next Headless Runtime", system: systemId },
        system: systemJson,
        modules: [],
        users: [gmUserData],
        packs: compendiums.getMetadataList(),
        actors: [],
        items: [],
        combats: [],
        scenes: [],
        messages: [],
        folders: [],
        journal: [],
        macros: [],
        tables: [],
        playlists: [],
        cards: [],
        settings: [],
        activeUsers: [gmUserData._id],
        coreUpdate: { hasUpdate: false },
        systemUpdate: { hasUpdate: false },
      },
      i18n,
      settings: null,
      users: null,
      user: null,
      userId: gmUserData._id,
      time: null,
      actors: null,
      items: null,
      combats: null,
      scenes: null,
      messages: null,
      folders: null,
      journal: null,
      macros: null,
      tables: null,
      playlists: null,
      cards: null,
      get combat() {
        return this.combats?.viewed ?? null;
      },
      canvas: null,
      audio: {
        locked: false,
        play() {},
      },
      video: {},
      keyboard: { downKeys: new Set() },
      keybindings: {
        register() {},
        initialize() {},
        get() {
          return [];
        },
      },
      tooltip: { activate() {}, deactivate() {} },
      permissions: {},
      model: allModel,
      compendiumArt: null,
      documentIndex: null,
      issues: null,
      tours: null,
      togglePause(pause) {
        this.paused = Boolean(pause);
        return this.paused;
      },
    };
    globalThis.game = game;
    game.compendiumArt = new helpers.media.CompendiumArt();
    game.documentIndex = new helpers.DocumentIndex();
    game.issues = new helpers.ClientIssues();
    game.tours = clientModule.nue?.ToursCollection
      ? new clientModule.nue.ToursCollection()
      : Object.assign(new utils.Collection(), { register() {} });

    // Populate `game.settings` with Foundry's REAL `ClientSettings` instance.
    game.settings = new ClientSettings([]);
    game.settings.register("core", "language", {
      scope: "client",
      config: false,
      type: String,
      default: "en",
    });
    game.settings.register("core", "compendiumConfiguration", {
      scope: "world",
      config: false,
      type: Object,
      default: {},
    });
    game.settings.register("core", "combatTrackerConfig", {
      scope: "world",
      config: false,
      type: Object,
      default: {},
    });
    game.settings.register("core", "time", {
      scope: "world",
      config: false,
      type: Number,
      default: 0,
    });
    game.settings.register("core", "noCanvas", {
      scope: "client",
      config: false,
      type: Boolean,
      default: true,
    });
    game.settings.register("core", "rollMode", {
      scope: "client",
      config: false,
      type: String,
      default: "publicroll",
    });
    game.settings.register("core", "messageMode", {
      scope: "client",
      config: false,
      type: String,
      default: "public",
    });
    game.settings.register("core", "sheetClasses", {
      scope: "world",
      config: false,
      type: Object,
      default: {},
    });
    game.settings.register("core", "tourProgress", {
      scope: "client",
      config: false,
      type: Object,
      default: {},
    });
    game.settings.register("core", "prototypeTokenOverrides", {
      scope: "world",
      config: false,
      type: Object,
      default: { base: {} },
    });
    game.settings.register("core", "collectionSortingModes", {
      scope: "client",
      config: false,
      type: Object,
      default: {},
    });
    game.settings.register("core", "diceConfiguration", {
      scope: "client",
      config: false,
      type: Object,
      default: {},
    });
    game.collections.set("Setting", game.settings.storage.get(CONST.SETTING_SCOPES.WORLD));

    // Populate `game.time` using Foundry's REAL `GameTime` (with unref'd sync interval).
    game.time = withUnrefIntervals(() => new GameTime());

    // Populate `game.users` and `game.user` with real Foundry `Users` collection + `User` doc.
    const Collections = documents.collections;
    game.users = new Collections.Users([gmUserData]);
    game.user = game.users.get(gmUserData._id);
    game.collections.set("User", game.users);

    // Populate real Foundry `CompendiumCollection`s for all packs in `dist/system.json`.
    for (const meta of game.data.packs) {
      const pack = new Collections.CompendiumCollection(meta);
      game.packs.set(meta.id, pack);
    }

    // Load `dist/pf1.mjs` so PF1e-Next registers its real document subclasses, data models,
    // settings, rules engine, and hooks against real Foundry v14 classes!
    await import(/* @vite-ignore */ pathToFileURL(path.join(DIST_DIR, "pf1.mjs")).href);

    // Initialize real Foundry `WorldCollection` instances using the classes registered by pf1-next.
    const collectionDefs = [
      ["actors", "Actor", Collections.Actors],
      ["items", "Item", Collections.Items],
      ["combats", "Combat", Collections.CombatEncounters],
      ["scenes", "Scene", Collections.Scenes],
      ["messages", "ChatMessage", Collections.ChatMessages],
      ["folders", "Folder", Collections.Folders],
      ["journal", "JournalEntry", Collections.Journal],
      ["macros", "Macro", Collections.Macros],
      ["tables", "RollTable", Collections.RollTables],
      ["playlists", "Playlist", Collections.Playlists],
      ["cards", "Cards", Collections.CardStacks],
    ];
    for (const [prop, docName, DefaultCollection] of collectionDefs) {
      const Ctor = CONFIG[docName]?.collection ?? DefaultCollection;
      const inst = new Ctor([]);
      game[prop] = inst;
      game.collections.set(docName, inst);
    }

    // Set `game.canvas` stub matching Foundry's non-canvas mode (`noCanvas: true`).
    globalThis.canvas = {
      ready: false,
      scene: null,
      grid: { distance: 5, units: "ft", size: 100 },
      tokens: { controlled: [], placeables: [] },
      lighting: {},
      perception: { update() {} },
    };
    game.canvas = globalThis.canvas;

    // Ensure `CONFIG.Dice.rolls` / `pf1-next` document type labels exist (normally done by `Localization#initialize`).
    for (const [docName, types] of Object.entries(game.documentTypes)) {
      const cfg = CONFIG[docName];
      if (!cfg) continue;
      cfg.typeLabels = cfg.typeLabels || {};
      cfg.typeHints = cfg.typeHints || {};
      for (const t of types) {
        cfg.typeLabels[t] ??= (t === CONST.BASE_DOCUMENT_TYPE ? "TYPES.Base" : `TYPES.${docName}.${t}`);
        cfg.typeHints[t] ??= "";
      }
    }

    // Ensure document `compendiumIndexFields` arrays exist.
    for (const docName of ["Actor", "Item", "ActiveEffect", "JournalEntry", "Macro", "RollTable"]) {
      const cls = CONFIG[docName]?.documentClass;
      if (cls?.metadata && !Array.isArray(cls.metadata.compendiumIndexFields)) {
        cls.metadata.compendiumIndexFields = [];
      }
    }

    // Fire Foundry v14 lifecycle hooks in exact live order.
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    Hooks.callAll("setup");
    game._documentsReady = true;
    game.ready = true;
    Hooks.callAll("ready");

    // Pre-mark changelog/firstLaunch? Keep settings authentic, just allow async ready hooks to flush.
    // Await PF1e-Next compiled rule index preload (all 13 packs from `packs/next-overrides/`).
    const ruleIndex = await globalThis.pf1eNext.rules.ensureDefaultCompiledRuleIndex(
      `systems/${systemId}/next-overrides`,
    );

    if (options.rulesetVariant) {
      await game.settings.set(systemId, "rulesetVariant", options.rulesetVariant);
    }

    // Optional eager pack preload.
    if (Array.isArray(options.preloadPacks)) {
      for (const name of options.preloadPacks) {
        const packId = name.includes(".") ? name : `${systemId}.${name}`;
        if (compendiums.registry.has(packId)) {
          compendiums.ensureLoaded(packId);
        }
      }
    }

    const bootMs = Math.round((performance.now() - bootStart) * 100) / 100;

    _bootState = {
      foundryAppDir,
      foundryVersion: foundryMeta.version,
      systemId,
      systemVersion: systemJson.version,
      bootMs,
      dbStore,
      compendiums,
      ruleIndex,
      realRefs: {
        mergeObject: commonServer.utils.mergeObject,
        Document: commonServer.abstract.Document,
        TypeDataModel: commonServer.abstract.TypeDataModel,
        ClientDatabaseBackend: data.ClientDatabaseBackend,
        Localization,
        ClientSettings,
      },
      helpers,
    };
    return _bootState;
  })();

  try {
    return await _bootPromise;
  }
  catch (err) {
    _bootPromise = null;
    throw err;
  }
}

/**
 * Create a real headless Foundry v14 `ActorPF` document through `Actor.create()`,
 * executing the full `ClientDatabaseBackend` + `prepareData()` pipeline in memory.
 *
 * @param {object} data - Actor creation payload.
 * @param {object} [options] - Foundry database create options.
 * @returns {Promise<object>} Created `ActorPF` instance.
 */
export async function createHeadlessActor(data, options = {}) {
  if (!_bootState) {
    await bootHeadlessFoundry();
  }
  return globalThis.Actor.create(data, options);
}

/**
 * Reset all mutable world collections and in-memory database state while keeping
 * Foundry classes, `pf1-next` registration, compiled rule index, and cached
 * compendium packs warm.
 *
 * @returns {Promise<void>}
 */
export async function resetHeadlessWorld() {
  if (!_bootState) return;
  const { dbStore } = _bootState;
  const { game } = globalThis;

  dbStore.resetWorld({ preserveTypes: ["Setting", "User"] });

  const clearProps = [
    "actors",
    "items",
    "combats",
    "scenes",
    "messages",
    "folders",
    "journal",
    "macros",
    "tables",
    "playlists",
    "cards",
  ];
  for (const prop of clearProps) {
    const col = game[prop];
    if (col && typeof col.clear === "function") {
      col.clear();
    }
  }
  if (globalThis.ui?.combat) globalThis.ui.combat.viewed = null;
}

/**
 * Return runtime statistics for the headless Foundry v14 instance.
 *
 * @returns {object} Boot, rule index, world, and compendium stats.
 */
export function getHeadlessStats() {
  if (!_bootState) {
    return { booted: false };
  }
  const { game, pf1eNext } = globalThis;
  const ruleStats = pf1eNext?.rules?.hasDefaultCompiledRuleIndex?.()
    ? _bootState.ruleIndex.getStats()
    : null;
  return {
    booted: true,
    foundryVersion: _bootState.foundryVersion,
    foundryAppDir: _bootState.foundryAppDir,
    systemId: _bootState.systemId,
    systemVersion: _bootState.systemVersion,
    bootMs: _bootState.bootMs,
    ruleIndex: ruleStats,
    world: {
      actors: game.actors?.size ?? 0,
      items: game.items?.size ?? 0,
      combats: game.combats?.size ?? 0,
      scenes: game.scenes?.size ?? 0,
      messages: game.messages?.size ?? 0,
    },
    compendiums: _bootState.compendiums.getStats(),
  };
}
