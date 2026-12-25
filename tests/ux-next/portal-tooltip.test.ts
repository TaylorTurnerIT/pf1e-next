import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PORTAL_TOOLTIP_ID,
  DEFAULT_TOOLTIP_MAP_ID,
  TOOLTIP_CLOSE_GRACE_MS,
  classifySafeHref,
  clearGlobalTooltipDefinitions,
  computeTooltipPosition,
  ensureTooltipPortal,
  initPortalTooltips,
  installLazyPortalTooltips,
  registerGlobalTooltipDefinitions,
  renderSafeTooltipDesc,
  type TooltipDocumentLike,
  type TooltipDomParserCtor,
  type TooltipElementLike,
  type TooltipEventLike,
  type TooltipEventListenerOptionsLike,
  type TooltipMutationObserverLike,
  type TooltipNodeLike,
  type TooltipRectLike,
  type TooltipWindowLike,
} from "../../module/ux-next/components/portal-tooltip";
import {
  ALL_DEFAULT_TOOLTIP_DEFINITIONS,
  CONDITION_TOOLTIP_DEFS,
  GRIP_TOOLTIP_DEFS,
  MANEUVER_TOOLTIP_DEFS,
  TIER1_STATIC_TOOLTIP_DEFINITIONS,
  TIER2_TOOLTIP_DEFS,
  TIER3_TOOLTIP_DEFS,
  WEAPON_TRAIT_TOOLTIP_DEFS,
  buildStanceTooltip,
  getConditionTooltipRef,
  getGripTooltipRef,
  getManeuverTooltipRef,
  getNpcDefenseTooltipRef,
  getTraitTooltipRef,
  getUmrTooltipRef,
  registerDefaultTooltipDefinitions,
  registerTier1TooltipDefinitions,
} from "../../module/ux-next/components/tooltip-catalog";
import { PF1_CONDITION_IDS } from "../../module/combat-next/conditions-next";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import { prepareNpcCompactContext } from "../../module/ux-next/sheets/npc-compact-sheet";
import { buildCharacterScopedToggles } from "../../module/ux-next/sheets/roll-options-dock";
import { prepareStrikesContext } from "../../module/ux-next/sheets/strikes-part";
// @ts-expect-error -- tools/check-design-idioms.mjs is an untyped Node ESM guard script.
import { runDesignIdiomChecks as runDesignIdiomChecksRaw } from "../../tools/check-design-idioms.mjs";

interface DesignIdiomViolation {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

const runDesignIdiomChecks = runDesignIdiomChecksRaw as (
  rootDir?: string,
) => { readonly violations: readonly DesignIdiomViolation[] };

const ROOT = path.resolve(import.meta.dirname, "../..");

// ---------------------------------------------------------------------------
// Minimal Structural DOM Harness for Node Vitest (zero jsdom dependency)
// ---------------------------------------------------------------------------

class FakeTextNode implements TooltipNodeLike {
  readonly nodeType = 3;
  textContent: string | null;
  parent: FakeElement | null = null;
  constructor(text: string) {
    this.textContent = text;
  }
}

class FakeElement implements TooltipElementLike {
  readonly nodeType = 1;
  readonly tagName: string;
  id = "";
  readonly dataset: Record<string, string | undefined> = {};
  readonly attrs = new Map<string, string>();
  readonly classes = new Set<string>();
  readonly styleProps = new Map<string, string>();
  readonly style = {
    display: "",
    left: "",
    top: "",
    setProperty: (name: string, value: string) => {
      this.styleProps.set(name, value);
    },
  };
  readonly classList = {
    add: (...tokens: string[]) => {
      for (const t of tokens) if (t) this.classes.add(t);
    },
    remove: (...tokens: string[]) => {
      for (const t of tokens) this.classes.delete(t);
    },
    contains: (token: string) => this.classes.has(token),
  };
  children: TooltipNodeLike[] = [];
  parent: FakeElement | null = null;
  isConnected = true;
  offsetWidth = 180;
  offsetHeight = 48;
  rect: TooltipRectLike = { left: 400, top: 200, right: 440, bottom: 224, width: 40, height: 24 };
  popoverOpen = false;
  popoverThrows = false;
  hovered = false;
  focusedCount = 0;
  blurredCount = 0;
  showPopover?: () => void;
  hidePopover?: () => void;
  private docRef: FakeDocument | null;
  private _text = "";

  constructor(tagName: string, docRef: FakeDocument | null = null, withPopover = true) {
    this.tagName = tagName.toUpperCase();
    this.docRef = docRef;
    if (withPopover) {
      this.showPopover = () => {
        if (this.popoverThrows) throw new Error("Popover unsupported");
        this.popoverOpen = true;
      };
      this.hidePopover = () => {
        this.popoverOpen = false;
      };
    }
  }

  get childNodes(): readonly TooltipNodeLike[] {
    return this.children;
  }

  get textContent(): string | null {
    if (this.children.length > 0) {
      return this.children.map((c) => c.textContent ?? "").join("");
    }
    return this._text;
  }

  set textContent(value: string | null) {
    this.children = [];
    this._text = value ?? "";
  }

  appendChild(child: TooltipNodeLike): TooltipNodeLike {
    this.children.push(child);
    if (child instanceof FakeElement || child instanceof FakeTextNode) {
      child.parent = this;
    }
    return child;
  }

  replaceChildren(...nodes: TooltipNodeLike[]): void {
    this.children = [];
    this._text = "";
    for (const node of nodes) this.appendChild(node);
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    let cur = (other as { parent?: FakeElement | null } | null)?.parent ?? null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parent;
    }
    return false;
  }

  getAttribute(name: string): string | null {
    if (name === "id") return this.id || null;
    if (name === "class") return [...this.classes].join(" ") || null;
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    if (name === "id") {
      this.id = value;
      return;
    }
    if (name === "class") {
      this.classes.clear();
      for (const token of value.split(/\s+/).filter(Boolean)) this.classes.add(token);
      return;
    }
    this.attrs.set(name, value);
    if (name.startsWith("data-")) {
      const camel = name
        .slice(5)
        .replaceAll(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = value;
    }
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
    if (name.startsWith("data-")) {
      const camel = name
        .slice(5)
        .replaceAll(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      delete this.dataset[camel];
    }
  }

  private matchesSimpleSelector(selector: string): boolean {
    const sel = selector.trim();
    if (!sel) return false;
    if (sel === ":popover-open") return this.popoverOpen;
    if (sel === ":hover") return this.hovered;

    // Descendant selector support: "ancestor descendant"
    if (/\s+/.test(sel)) {
      const parts = sel.split(/\s+/);
      const last = parts[parts.length - 1]!;
      if (!this.matchesSimpleSelector(last)) return false;
      const ancestorSel = parts.slice(0, -1).join(" ");
      let cur = this.parent;
      while (cur) {
        if (cur.matchesSimpleSelector(ancestorSel)) return true;
        cur = cur.parent;
      }
      return false;
    }

    // Handle :hover suffix (e.g. ".info-tooltip:hover")
    if (sel.endsWith(":hover")) {
      return this.hovered && this.matchesSimpleSelector(sel.slice(0, -6));
    }

    // Parse compound tokens: tag, .class, [attr], [attr='val'], :not(...)
    let rest = sel;
    const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
    if (tagMatch) {
      if (this.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }

    // :not(...)
    const notRe = /:not\(([^)]+)\)/g;
    for (const m of rest.matchAll(notRe)) {
      if (this.matchesSimpleSelector(m[1]!)) return false;
    }
    rest = rest.replaceAll(notRe, "");

    // [attr] or [attr="val"]
    const attrRe = /\[([a-zA-Z0-9-]+)(?:=["']([^"']*)["'])?\]/g;
    for (const m of rest.matchAll(attrRe)) {
      const attrName = m[1]!;
      const expected = m[2];
      let present = this.attrs.has(attrName);
      let actual = this.attrs.get(attrName);
      if (attrName.startsWith("data-")) {
        const camel = attrName
          .slice(5)
          .replaceAll(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
        if (this.dataset[camel] !== undefined) {
          present = true;
          actual = this.dataset[camel];
        }
      }
      if (!present) return false;
      if (expected !== undefined && actual !== expected) return false;
    }
    rest = rest.replaceAll(attrRe, "");

    // .class tokens
    for (const clsMatch of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!this.classes.has(clsMatch[1]!)) return false;
    }

    // #id tokens
    for (const idMatch of rest.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
      if (this.id !== idMatch[1]) return false;
    }

    return true;
  }

  matches(selector: string): boolean {
    return selector
      .split(",")
      .some((part) => this.matchesSimpleSelector(part.trim()));
  }

  closest(selector: string): TooltipElementLike | null {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parent;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (child instanceof FakeElement) {
          if (child.matches(selector)) out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getBoundingClientRect(): TooltipRectLike {
    return this.rect;
  }

  focus(): void {
    this.focusedCount += 1;
    if (this.docRef) this.docRef.activeElement = this;
  }

  blur(): void {
    this.blurredCount += 1;
    if (this.docRef && this.docRef.activeElement === this) {
      this.docRef.activeElement = null;
    }
  }

  dispatchEvent(event: unknown): boolean {
    const evt = event as { type?: string; key?: string; relatedTarget?: unknown; shiftKey?: boolean; preventDefault?: () => void };
    if (this.docRef && evt.type) {
      this.docRef.dispatch(evt.type, {
        target: this,
        relatedTarget: evt.relatedTarget,
        key: evt.key,
        shiftKey: evt.shiftKey,
        preventDefault: evt.preventDefault,
      });
    }
    return true;
  }
}

class FakeDocument implements TooltipDocumentLike {
  readonly documentElement: FakeElement;
  readonly body: FakeElement;
  activeElement: FakeElement | null = null;
  readonly withPopover: boolean;
  private readonly listeners = new Map<
    string,
    Array<{ cb: (e: TooltipEventLike) => void; signal?: AbortSignal }>
  >();

  constructor(options: { withPopover?: boolean; themeClass?: "theme-dark" | "theme-light" } = {}) {
    this.withPopover = options.withPopover ?? true;
    this.documentElement = new FakeElement("html", this, this.withPopover);
    this.body = new FakeElement("body", this, this.withPopover);
    if (options.themeClass) this.body.classList.add(options.themeClass);
    this.documentElement.appendChild(this.body);
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this, this.withPopover);
  }

  createTextNode(text: string): FakeTextNode {
    return new FakeTextNode(text);
  }

  getElementById(id: string): FakeElement | null {
    return this.documentElement.querySelectorAll("*").find((el) => el.id === id) ?? null;
  }

  querySelector(selector: string): FakeElement | null {
    return this.documentElement.querySelector(selector);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector);
  }

  addEventListener(
    type: string,
    listener: (event: TooltipEventLike) => void,
    options?: TooltipEventListenerOptionsLike,
  ): void {
    const list = this.listeners.get(type) ?? [];
    const entry = { cb: listener, signal: options?.signal };
    list.push(entry);
    this.listeners.set(type, list);
    options?.signal?.addEventListener("abort", () => {
      const cur = this.listeners.get(type);
      if (!cur) return;
      const idx = cur.indexOf(entry);
      if (idx >= 0) cur.splice(idx, 1);
    });
  }

  dispatch(type: string, event: TooltipEventLike): void {
    const list = [...(this.listeners.get(type) ?? [])];
    for (const entry of list) {
      if (entry.signal?.aborted) continue;
      entry.cb(event);
    }
  }

  dispatchEvent(event: unknown): boolean {
    const evt = event as { type?: string; key?: string };
    if (evt.type) this.dispatch(evt.type, { target: this, key: evt.key });
    return true;
  }

  listenerCount(type: string): number {
    return (this.listeners.get(type) ?? []).filter((e) => !e.signal?.aborted).length;
  }
}

class FakeMutationObserver implements TooltipMutationObserverLike {
  disconnected = false;
  readonly callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
  }
  observe(): void {
    this.disconnected = false;
  }
  disconnect(): void {
    this.disconnected = true;
  }
  trigger(): void {
    if (!this.disconnected) this.callback();
  }
}

function createFakeWindow(options: { innerWidth?: number; innerHeight?: number; withPopover?: boolean } = {}): {
  win: TooltipWindowLike;
  flushRaf: () => void;
  dispatchScroll: (target: unknown) => void;
  dispatchResize: () => void;
  observers: FakeMutationObserver[];
} {
  let nextRaf = 1;
  const rafQueue = new Map<number, () => void>();
  const winListeners = new Map<string, Array<{ cb: (e: TooltipEventLike) => void; signal?: AbortSignal }>>();
  const observers: FakeMutationObserver[] = [];

  class TrackedMutationObserver extends FakeMutationObserver {
    constructor(cb: () => void) {
      super(cb);
      observers.push(this);
    }
  }

  class FakeMouseEvent {
    readonly type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  class FakeFocusEvent {
    readonly type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  class FakeKeyboardEvent {
    readonly type: string;
    readonly key: string;
    constructor(type: string, init?: { key?: string }) {
      this.type = type;
      this.key = init?.key ?? "";
    }
  }

  const win: TooltipWindowLike = {
    innerWidth: options.innerWidth ?? 1024,
    innerHeight: options.innerHeight ?? 768,
    HTMLElement: {
      prototype: options.withPopover === false ? {} : { showPopover: () => {} },
    },
    MutationObserver: TrackedMutationObserver,
    MouseEvent: FakeMouseEvent,
    FocusEvent: FakeFocusEvent,
    KeyboardEvent: FakeKeyboardEvent,
    requestAnimationFrame: (cb) => {
      const id = nextRaf++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      rafQueue.delete(id);
    },
    addEventListener: (type, cb, opts) => {
      const list = winListeners.get(type) ?? [];
      const entry = { cb, signal: opts?.signal };
      list.push(entry);
      winListeners.set(type, list);
      opts?.signal?.addEventListener("abort", () => {
        const cur = winListeners.get(type);
        if (!cur) return;
        const idx = cur.indexOf(entry);
        if (idx >= 0) cur.splice(idx, 1);
      });
    },
  };

  return {
    win,
    observers,
    flushRaf: () => {
      const items = [...rafQueue.values()];
      rafQueue.clear();
      for (const fn of items) fn();
    },
    dispatchScroll: (target) => {
      for (const entry of [...(winListeners.get("scroll") ?? [])]) {
        if (!entry.signal?.aborted) entry.cb({ target });
      }
    },
    dispatchResize: () => {
      for (const entry of [...(winListeners.get("resize") ?? [])]) {
        if (!entry.signal?.aborted) entry.cb({ target: win });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

afterEach(() => {
  clearGlobalTooltipDefinitions();
  vi.useRealTimers();
});

describe("PF1e-Next Shared Tooltip System — CSS, Tokens & Partials", () => {
  it("imports css/next/tooltips.css in pf1n.components with pure tokens, separate popover/fallback rules, double caret, and hover bridge", () => {
    const indexCss = fs.readFileSync(path.join(ROOT, "css/next/_index.css"), "utf8");
    expect(indexCss).toContain('@import "tooltips.css" layer(pf1n.components);');

    const rawCss = fs.readFileSync(path.join(ROOT, "css/next/tooltips.css"), "utf8");
    const css = rawCss.replaceAll(/\/\*[\s\S]*?\*\//g, "");

    // Pure token consumer: zero raw colors, zero nested @layer, zero fractional opacity, zero transition: all
    expect(css).not.toMatch(/@layer\b/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|oklch)\s*\(/i);
    expect(css).not.toMatch(/\bopacity\s*:\s*0?\.\d+/i);
    expect(css).not.toMatch(/\btransition(?:-property)?\s*:[^;]*\ball\b/i);

    // Separate :popover-open and .is-visible rules (never comma-grouped together)
    expect(css).toContain("#pf1n-global-tooltip:popover-open");
    expect(css).toContain("#pf1n-global-tooltip.is-visible");
    expect(css).not.toMatch(/:popover-open\s*,\s*[^\{]*\.is-visible/);

    // Entry spring motion, double-triangle 7px/6px caret, dynamic --tt-arrow-x, hover bridge, reduced motion
    expect(css).toContain("@starting-style");
    expect(css).toContain("cubic-bezier(0.175, 0.885, 0.32, 1.275)");
    expect(css).toContain("var(--tt-arrow-x, 50%)");
    expect(css).toContain("border-width: 7px");
    expect(css).toContain("border-width: 6px");
    expect(css).toContain(".pf1n-info-tooltip::after");
    expect(css).toContain('data-tooltip-dismissed="true"');
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");

    // Polarity-aware tokens in tokens.css
    const tokensCss = fs.readFileSync(path.join(ROOT, "css/next/tokens.css"), "utf8");
    expect(tokensCss).toContain("--pf1n-radius-tooltip: 10px;");
    expect(tokensCss).toContain("--pf1n-shadow-floating:");
    expect(tokensCss).toContain("--pf1n-tooltip-bg: var(--pf1n-bg-elevated);");
    expect(tokensCss).toContain("--pf1n-tooltip-border: var(--pf1n-border-strong);");
    expect(tokensCss).toContain("--pf1n-z-tooltip: 10000;");
  });

  it("provides clean, preloaded Handlebars partials for inline (i) and portal (i) tooltips", () => {
    const infoTpl = fs.readFileSync(
      path.join(ROOT, "public/templates/ux-next/parts/info-tooltip.hbs"),
      "utf8",
    );
    const detailTpl = fs.readFileSync(
      path.join(ROOT, "public/templates/ux-next/parts/detail-tooltip-button.hbs"),
      "utf8",
    );

    for (const hbs of [infoTpl, detailTpl]) {
      expect(hbs).not.toMatch(/\bstyle\s*=/i);
      expect(hbs).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
      expect(hbs).not.toContain("{{{");
      expect(hbs).not.toMatch(/<svg\b/i);
    }

    expect(infoTpl).toContain("pf1n-info-tooltip");
    expect(infoTpl).toContain('role="tooltip"');
    expect(detailTpl).toContain("pf1n-detail-tip");
    expect(detailTpl).toContain("data-pf1n-tooltip");

    const preloadMjs = fs.readFileSync(
      path.join(ROOT, "module/utils/handlebars/templates.mjs"),
      "utf8",
    );
    expect(preloadMjs).toContain("systems/pf1-next/templates/ux-next/parts/info-tooltip.hbs");
    expect(preloadMjs).toContain("systems/pf1-next/templates/ux-next/parts/detail-tooltip-button.hbs");
  });
  it("enforces hardened opacity guards in tools/check-design-idioms.mjs (50%, !important, negative, and opacity: 0 only in tooltips.css)", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pf1n-idioms-"));
    try {
      const writeFixture = (rel: string, content: string): void => {
        const full = path.join(tmpDir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, "utf8");
      };

      writeFixture(
        "css/next/_index.css",
        [
          "@layer variables.themes, system.legacy, pf1n.reset, pf1n.tokens, pf1n.base, pf1n.layout, pf1n.components, pf1n.surfaces, pf1n.utilities, pf1n.overrides;",
          '@import "tooltips.css" layer(pf1n.components);',
          '@import "other.css" layer(pf1n.components);',
        ].join("\n"),
      );
      writeFixture(
        "css/next/tooltips.css",
        [
          ".ok-hidden { opacity: 0; }",
          ".ok-visible { opacity: 1; }",
          ".ok-full-pct { opacity: 100%; }",
          ".bad-pct { opacity: 50%; }",
          ".bad-important { opacity: 0.5 !important; }",
          ".bad-neg { opacity: -0.1; }",
        ].join("\n"),
      );
      writeFixture(
        "css/next/other.css",
        [
          ".bad-zero { opacity: 0; }",
          ".bad-zero-pct { opacity: 0%; }",
          ".ok-one { opacity: 1; }",
        ].join("\n"),
      );

      const { violations } = runDesignIdiomChecks(tmpDir);
      const opacityViolations = violations.filter((v) => v.message.includes("Forbidden opacity < 1"));
      const messages = opacityViolations.map((v) => `${v.file}: ${v.message}`);

      expect(messages).toHaveLength(5);
      expect(messages).toContain('css/next/tooltips.css: Forbidden opacity < 1 ("opacity: 50%")');
      expect(messages).toContain('css/next/tooltips.css: Forbidden opacity < 1 ("opacity: 0.5 !important")');
      expect(messages).toContain('css/next/tooltips.css: Forbidden opacity < 1 ("opacity: -0.1")');
      expect(messages).toContain('css/next/other.css: Forbidden opacity < 1 ("opacity: 0")');
      expect(messages).toContain('css/next/other.css: Forbidden opacity < 1 ("opacity: 0%")');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Portal Tooltip Geometry & Safe Link Sanitizer", () => {
  it("positions above trigger when room exists and flips below near top viewport edge", () => {
    const above = computeTooltipPosition(
      { left: 400, top: 200, right: 440, bottom: 224, width: 40, height: 24 },
      { width: 200, height: 60 },
      { width: 1024 },
    );
    expect(above.placement).toBe("top");
    expect(above.top).toBe(200 - 8 - 60);
    expect(above.left).toBe(420 - 100);
    expect(above.arrowX).toBe(99); // cx(420) - left(320) - 1

    const below = computeTooltipPosition(
      { left: 400, top: 20, right: 440, bottom: 44, width: 40, height: 24 },
      { width: 200, height: 60 },
      { width: 1024 },
    );
    expect(below.placement).toBe("bottom");
    expect(below.top).toBe(44 + 8);
  });

  it("clamps bubble to viewport edges with symmetric 17px padding-box caret inset, bottom overflow clamp, and narrow widths", () => {
    const nearLeft = computeTooltipPosition(
      { left: 4, top: 200, right: 16, bottom: 220, width: 12, height: 20 },
      { width: 200, height: 48 },
      { width: 1024, height: 768 },
    );
    expect(nearLeft.left).toBe(8);
    expect(nearLeft.arrowX).toBe(17);

    const nearRight = computeTooltipPosition(
      { left: 1008, top: 200, right: 1020, bottom: 220, width: 12, height: 20 },
      { width: 200, height: 48 },
      { width: 1024, height: 768 },
    );
    expect(nearRight.left).toBe(1024 - 8 - 200);
    expect(nearRight.arrowX).toBe(200 - 2 - 17);

    // Tall trigger in short viewport: flips below, then clamps vertically to viewport bottom
    const bottomOverflow = computeTooltipPosition(
      { left: 400, top: 30, right: 440, bottom: 260, width: 40, height: 230 },
      { width: 200, height: 100 },
      { width: 1024, height: 300 },
    );
    expect(bottomOverflow.placement).toBe("bottom");
    expect(bottomOverflow.top).toBe(300 - 8 - 100);

    // Narrow tooltip (width < 2 * arrowInset): centers caret cleanly inside padding box
    const narrow = computeTooltipPosition(
      { left: 4, top: 200, right: 16, bottom: 220, width: 12, height: 20 },
      { width: 24, height: 28 },
      { width: 1024, height: 768 },
    );
    expect(narrow.arrowX).toBe(11); // (24 - 2) / 2
  });

  it("classifies only relative /... and http(s):// hrefs as safe", () => {
    expect(classifySafeHref("/rules/combat")).toBe("relative");
    expect(classifySafeHref("https://aonprd.com/Rules.aspx")).toBe("external");
    expect(classifySafeHref("http://example.com")).toBe("external");
    expect(classifySafeHref("//evil.example/phish")).toBeNull();
    expect(classifySafeHref("/\\evil.example")).toBeNull();
    expect(classifySafeHref("javascript:alert(1)")).toBeNull();
    expect(classifySafeHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(classifySafeHref("https://ok.test/\u0007bell")).toBeNull();
    expect(classifySafeHref("   ")).toBeNull();
  });

  it("strips dangerous subtrees, blocks nested anchors, and keeps plain '<' math without invoking DOMParser", () => {
    const doc = new FakeDocument();
    const descEl = doc.createElement("span");

    let parserCalls = 0;
    // Stub DOMParser producing text, script, noscript, unsafe link, nested link, safe relative & external links
    const FakeParser: TooltipDomParserCtor = class {
      parseFromString(_raw: string): { body: TooltipNodeLike } {
        parserCalls += 1;
        const body = doc.createElement("body");
        body.appendChild(doc.createTextNode("See "));
        const script = doc.createElement("script");
        script.appendChild(doc.createTextNode("alert('xss')"));
        body.appendChild(script);
        const noscript = doc.createElement("noscript");
        noscript.appendChild(doc.createTextNode("noscript-leak"));
        body.appendChild(noscript);
        const badLink = doc.createElement("a");
        badLink.setAttribute("href", "javascript:evil()");
        badLink.appendChild(doc.createTextNode("BadLink"));
        body.appendChild(badLink);
        body.appendChild(doc.createTextNode(" and "));
        const relLink = doc.createElement("a");
        relLink.setAttribute("href", "/rules/grappling");
        relLink.appendChild(doc.createTextNode("Grapple"));
        const nestedLink = doc.createElement("a");
        nestedLink.setAttribute("href", "/nested");
        nestedLink.appendChild(doc.createTextNode(" Sub"));
        relLink.appendChild(nestedLink);
        body.appendChild(relLink);
        body.appendChild(doc.createTextNode(" or "));
        const extLink = doc.createElement("a");
        extLink.setAttribute("href", "https://aonprd.com/");
        extLink.appendChild(doc.createTextNode("AoN"));
        body.appendChild(extLink);
        return { body };
      }
    };

    // Plain '<' comparisons never invoke DOMParser and render verbatim
    renderSafeTooltipDesc(descEl, "HP < 0 or BAB < 4 (<2-round spells)", doc, FakeParser);
    expect(parserCalls).toBe(0);
    expect(descEl.textContent).toBe("HP < 0 or BAB < 4 (<2-round spells)");

    // HTML tag markup invokes DOMParser and sanitizes dangerous subtrees & nested anchors
    renderSafeTooltipDesc(descEl, "<a>placeholder</a>", doc, FakeParser);
    expect(parserCalls).toBe(1);
    expect(descEl.textContent).toBe("See BadLink and Grapple Sub or AoN");
    expect(descEl.textContent).not.toContain("alert");
    expect(descEl.textContent).not.toContain("noscript-leak");
    const links = descEl.querySelectorAll("a[href]");
    expect(links).toHaveLength(2);
    expect(links[0]!.getAttribute("href")).toBe("/rules/grappling");
    expect(links[0]!.getAttribute("target")).toBeNull();
    expect(links[1]!.getAttribute("href")).toBe("https://aonprd.com/");
    expect(links[1]!.getAttribute("target")).toBe("_blank");
    expect(links[1]!.getAttribute("rel")).toBe("noopener noreferrer");
  });
});

describe("Portal Tooltip Runtime Behavior (Popover, Grace Timer, Dismissal, Foundry Coexistence)", () => {
  it("creates singleton manual popover, populates slots, runs dual-pass rAF positioning, and syncs theme polarity", () => {
    const doc = new FakeDocument({ themeClass: "theme-light" });
    const { win, flushRaf } = createFakeWindow({ innerWidth: 1024 });

    const darkWindow = doc.createElement("section");
    darkWindow.classList.add("pf1n-app", "theme-dark");
    const btn = doc.createElement("button");
    btn.setAttribute("data-pf1n-tooltip-title", "Two-Handed Grip");
    btn.setAttribute("data-pf1n-tooltip", "Adds 1.5x Strength modifier to melee damage rolls.");
    btn.setAttribute("data-pf1n-tooltip-meta", "CRB p. 179");
    btn.rect = { left: 500, top: 200, right: 540, bottom: 224, width: 40, height: 24 };
    darkWindow.appendChild(btn);
    doc.body.appendChild(darkWindow);

    const handle = initPortalTooltips({ doc, win });
    const portal = handle.portal as FakeElement;
    expect(portal.id).toBe(DEFAULT_PORTAL_TOOLTIP_ID);
    expect(portal.getAttribute("popover")).toBe("manual");
    expect(portal.getAttribute("role")).toBe("tooltip");
    expect(portal.getAttribute("aria-hidden")).toBe("true");
    // Singleton: ensureTooltipPortal returns exact same element
    expect(ensureTooltipPortal(doc)).toBe(portal);

    // Hover opens popover immediately and schedules second-pass rAF
    doc.dispatch("mouseover", { target: btn });
    expect(portal.popoverOpen).toBe(true);
    expect(portal.getAttribute("aria-hidden")).toBe("false");
    expect(portal.classList.contains("theme-dark")).toBe(true);
    expect(btn.getAttribute("aria-describedby")).toBe(DEFAULT_PORTAL_TOOLTIP_ID);
    expect(portal.querySelector(".pf1n-tooltip-title")?.textContent).toBe("Two-Handed Grip");
    expect(portal.querySelector(".pf1n-tooltip-desc")?.textContent).toBe(
      "Adds 1.5x Strength modifier to melee damage rolls.",
    );
    expect(portal.querySelector(".pf1n-tooltip-meta")?.textContent).toBe("CRB p. 179");
    expect(portal.style.top).toBe(`${200 - 8 - 48}px`);

    // Simulate multi-line wrap expanding tooltip height before rAF paint
    portal.offsetHeight = 84;
    flushRaf();
    expect(portal.style.top).toBe(`${200 - 8 - 84}px`);

    handle.cleanup();
    expect(portal.popoverOpen).toBe(false);
    expect(btn.getAttribute("aria-describedby")).toBeNull();
    expect(doc.listenerCount("mouseover")).toBe(0);
  });

  it("falls back to .is-visible when Popover API is absent and supports deduplicated tooltip maps", () => {
    const doc = new FakeDocument({ withPopover: false });
    const { win } = createFakeWindow({ withPopover: false });

    const mapScript = doc.createElement("script");
    mapScript.id = DEFAULT_TOOLTIP_MAP_ID;
    mapScript.textContent = JSON.stringify({
      extraordinary: {
        n: "Extraordinary Ability (Ex)",
        d: "Nonmagical ability that works inside an antimagic field.",
        s: "Core Rulebook",
      },
    });
    doc.body.appendChild(mapScript);

    registerGlobalTooltipDefinitions({
      supernatural: {
        n: "Supernatural Ability (Su)",
        d: "Magical ability suppressed inside an antimagic field.",
        s: "Core Rulebook",
      },
    });

    const exBadge = doc.createElement("span");
    exBadge.setAttribute("data-tt-ref", "extraordinary");
    const suBadge = doc.createElement("span");
    suBadge.setAttribute("data-tt-ref", "supernatural");
    doc.body.appendChild(exBadge);
    doc.body.appendChild(suBadge);

    const handle = initPortalTooltips({ doc, win });
    const portal = handle.portal as FakeElement;

    doc.dispatch("focusin", { target: exBadge });
    expect(portal.classList.contains("is-visible")).toBe(true);
    expect(portal.querySelector(".pf1n-tooltip-title")?.textContent).toBe("Extraordinary Ability (Ex)");
    expect(portal.querySelector(".pf1n-tooltip-meta")?.textContent).toBe("Core Rulebook");

    doc.dispatch("mouseover", { target: suBadge });
    expect(portal.querySelector(".pf1n-tooltip-title")?.textContent).toBe("Supernatural Ability (Su)");

    handle.cleanup();
    expect(portal.classList.contains("is-visible")).toBe(false);
  });

  it("preserves WCAG 1.4.13 100ms hover grace, Escape dismissal without jitter re-open, outside click, and scroll close", () => {
    vi.useFakeTimers();
    const doc = new FakeDocument();
    const { win } = createFakeWindow();

    const scrollPanel = doc.createElement("div");
    const btn = doc.createElement("button");
    btn.setAttribute("data-pf1n-tooltip", "Hoverable detail");
    scrollPanel.appendChild(btn);
    doc.body.appendChild(scrollPanel);

    const inlineWrap = doc.createElement("span");
    inlineWrap.classList.add("pf1n-info-tooltip");
    doc.body.appendChild(inlineWrap);

    const handle = initPortalTooltips({ doc, win });
    const portal = handle.portal as FakeElement;

    // Move pointer from trigger onto tooltip within 100ms -> stays open
    doc.dispatch("mouseover", { target: btn });
    expect(portal.popoverOpen).toBe(true);
    doc.dispatch("mouseout", { target: btn, relatedTarget: doc.body });
    vi.advanceTimersByTime(TOOLTIP_CLOSE_GRACE_MS / 2);
    doc.dispatch("mouseover", { target: portal });
    vi.advanceTimersByTime(TOOLTIP_CLOSE_GRACE_MS * 2);
    expect(portal.popoverOpen).toBe(true);

    // Leave tooltip -> closes after 100ms grace
    doc.dispatch("mouseout", { target: portal, relatedTarget: doc.body });
    vi.advanceTimersByTime(TOOLTIP_CLOSE_GRACE_MS - 1);
    expect(portal.popoverOpen).toBe(true);
    vi.advanceTimersByTime(1);
    expect(portal.popoverOpen).toBe(false);

    // Escape dismisses portal AND suppresses jitter re-open until pointer leaves
    doc.dispatch("mouseover", { target: btn });
    expect(portal.popoverOpen).toBe(true);
    doc.dispatch("keydown", { target: doc.body, key: "Escape" });
    expect(portal.popoverOpen).toBe(false);
    doc.dispatch("mouseover", { target: btn });
    expect(portal.popoverOpen).toBe(false); // still dismissed while hovered
    doc.dispatch("mouseout", { target: btn, relatedTarget: doc.body });
    doc.dispatch("mouseover", { target: btn });
    expect(portal.popoverOpen).toBe(true); // re-opens after clean exit + re-enter

    // Scroll on ancestor closes portal immediately; scroll on unrelated sibling keeps it open
    const unrelated = doc.createElement("aside");
    doc.body.appendChild(unrelated);
    doc.dispatch("scroll", { target: unrelated });
    expect(portal.popoverOpen).toBe(true);
    doc.dispatch("scroll", { target: scrollPanel });
    expect(portal.popoverOpen).toBe(false);

    // Escape dismisses hovered inline tooltip and clears dismissal on leave
    doc.dispatch("mouseover", { target: inlineWrap });
    doc.dispatch("keydown", { target: doc.body, key: "Escape" });
    expect(inlineWrap.dataset.tooltipDismissed).toBe("true");
    doc.dispatch("mouseout", { target: inlineWrap, relatedTarget: doc.body });
    expect(inlineWrap.dataset.tooltipDismissed).toBeUndefined();

    // Pointerdown outside closes portal
    doc.dispatch("mouseover", { target: btn });
    expect(portal.popoverOpen).toBe(true);
    doc.dispatch("pointerdown", { target: unrelated });
    expect(portal.popoverOpen).toBe(false);

    handle.cleanup();
  });

  it("scopes [data-tooltip] cleanly in Foundry mode and cancels Foundry TooltipManager on claimed triggers", () => {
    const doc = new FakeDocument();
    const { win } = createFakeWindow();
    const deactivateSpy = vi.fn();

    const foundrySidebarBtn = doc.createElement("button");
    foundrySidebarBtn.setAttribute("data-tooltip", "SIDEBAR.TabActors");
    doc.body.appendChild(foundrySidebarBtn);

    const legacyExtended = doc.createElement("div");
    legacyExtended.classList.add("pf1n-app");
    const extStat = doc.createElement("div");
    extStat.setAttribute("data-tooltip", "AC");
    extStat.setAttribute("data-tooltip-extended", "ac.normal");
    const nextBtn = doc.createElement("button");
    nextBtn.setAttribute("data-tooltip", "Undo last turn tick");
    legacyExtended.appendChild(extStat);
    legacyExtended.appendChild(nextBtn);
    doc.body.appendChild(legacyExtended);

    const handle = initPortalTooltips({
      doc,
      win,
      includeAllDataTooltip: false,
      onFoundryTooltipDeactivate: deactivateSpy,
    });
    const portal = handle.portal as FakeElement;

    // Foundry core sidebar button is untouched
    doc.dispatch("mouseover", { target: foundrySidebarBtn });
    expect(portal.popoverOpen).toBe(false);
    expect(deactivateSpy).not.toHaveBeenCalled();

    // Legacy PF1 extended tooltip element is untouched
    doc.dispatch("mouseover", { target: extStat });
    expect(portal.popoverOpen).toBe(false);

    // PF1e-Next scoped [data-tooltip] opens portal AND deactivates Foundry's TooltipManager
    doc.dispatch("pointerover", { target: nextBtn });
    doc.dispatch("mouseover", { target: nextBtn });
    expect(portal.popoverOpen).toBe(true);
    expect(portal.querySelector(".pf1n-tooltip-desc")?.textContent).toBe("Undo last turn tick");
    expect(deactivateSpy).toHaveBeenCalled();

    handle.cleanup();
  });

  it("defers portal creation until first trigger interaction via installLazyPortalTooltips and replays hover", () => {
    const doc = new FakeDocument();
    const { win } = createFakeWindow();

    const trigger = doc.createElement("button");
    trigger.setAttribute("data-pf1n-tooltip", "Lazy booted tooltip");
    doc.body.appendChild(trigger);

    const dispose = installLazyPortalTooltips({ doc, win });

    // 0 DOM nodes created on cold load
    expect(doc.getElementById(DEFAULT_PORTAL_TOOLTIP_ID)).toBeNull();

    // First hover boots runtime, creates portal, and replays mouseover
    doc.dispatch("mouseover", { target: trigger });
    const portal = doc.getElementById(DEFAULT_PORTAL_TOOLTIP_ID) as FakeElement | null;
    expect(portal).not.toBeNull();
    expect(portal!.popoverOpen).toBe(true);
    expect(portal!.querySelector(".pf1n-tooltip-desc")?.textContent).toBe("Lazy booted tooltip");

    dispose();
    expect(portal!.popoverOpen).toBe(false);
  });

  it("supports Tab / Shift+Tab traversal into safe tooltip links and returns focus on Escape", () => {
    const doc = new FakeDocument();
    const { win } = createFakeWindow();

    const trigger = doc.createElement("button");
    trigger.setAttribute("data-tt-name", "Grapple");
    trigger.setAttribute("data-tt-desc", "<a href=\"/rules/grapple\">Rules</a>");
    const nextBtn = doc.createElement("button");
    doc.body.appendChild(trigger);
    doc.body.appendChild(nextBtn);

    const FakeParser: TooltipDomParserCtor = class {
      parseFromString(): { body: TooltipNodeLike } {
        const body = doc.createElement("body");
        const link = doc.createElement("a");
        link.setAttribute("href", "/rules/grapple");
        link.appendChild(doc.createTextNode("Rules"));
        body.appendChild(link);
        return { body };
      }
    };
    const winWithParser: TooltipWindowLike = { ...win, DOMParser: FakeParser };

    const handle = initPortalTooltips({ doc, win: winWithParser });
    const portal = handle.portal as FakeElement;

    trigger.focus();
    doc.dispatch("focusin", { target: trigger });
    expect(portal.popoverOpen).toBe(true);
    const link = portal.querySelector("a[href]") as FakeElement | null;
    expect(link).not.toBeNull();

    // Tab from trigger enters tooltip link
    const preventTabIn = vi.fn();
    doc.dispatch("keydown", { target: trigger, key: "Tab", shiftKey: false, preventDefault: preventTabIn });
    expect(preventTabIn).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(link);

    // Shift+Tab from first link returns to trigger
    const preventShiftTab = vi.fn();
    doc.dispatch("keydown", { target: link, key: "Tab", shiftKey: true, preventDefault: preventShiftTab });
    expect(preventShiftTab).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(trigger);

    // Tab into link, then Escape closes tooltip and returns focus to trigger
    doc.dispatch("keydown", { target: trigger, key: "Tab", shiftKey: false });
    expect(doc.activeElement).toBe(link);
    doc.dispatch("keydown", { target: link, key: "Escape" });
    expect(portal.popoverOpen).toBe(false);
    expect(doc.activeElement).toBe(trigger);

    // Re-focus after focusout, Tab into link, then Tab past last link moves to nextBtn
    doc.dispatch("focusout", { target: trigger, relatedTarget: nextBtn });
    trigger.focus();
    doc.dispatch("focusin", { target: trigger });
    doc.dispatch("keydown", { target: trigger, key: "Tab", shiftKey: false });
    const link2 = portal.querySelector("a[href]") as FakeElement;
    expect(doc.activeElement).toBe(link2);
    const preventTabOut = vi.fn();
    doc.dispatch("keydown", { target: link2, key: "Tab", shiftKey: false, preventDefault: preventTabOut });
    expect(preventTabOut).toHaveBeenCalledTimes(1);
    expect(portal.popoverOpen).toBe(false);
    expect(doc.activeElement).toBe(nextBtn);

    handle.cleanup();
  });

  it("falls back to .is-visible when showPopover() throws, localizes Foundry i18n [data-tooltip] keys, and syncs dark chat / default :root theme polarity", () => {
    const doc = new FakeDocument({ themeClass: "theme-dark" });
    const { win } = createFakeWindow();

    // Foundry v14 hardcodes .theme-light on #chat .chat-log even under body.theme-dark
    const chatSection = doc.createElement("section");
    chatSection.id = "chat";
    const chatLog = doc.createElement("ol");
    chatLog.classList.add("chat-log", "theme-light");
    const card = doc.createElement("div");
    card.classList.add("pf1-next-card");
    const i18nBtn = doc.createElement("button");
    i18nBtn.setAttribute("data-tooltip", "PF1.Currency.Convert");
    card.appendChild(i18nBtn);
    chatLog.appendChild(card);
    chatSection.appendChild(chatLog);
    doc.body.appendChild(chatSection);

    const plainBtn = doc.createElement("button");
    plainBtn.setAttribute("data-pf1n-tooltip", "Default light surface");
    doc.body.appendChild(plainBtn);

    const handle = initPortalTooltips({
      doc,
      win,
      includeAllDataTooltip: false,
      localize: (key) => (key === "PF1.Currency.Convert" ? "Convert Currency" : key),
    });
    const portal = handle.portal as FakeElement;
    portal.popoverThrows = true;

    // showPopover throws -> falls back to .is-visible; i18n key localized; dark chat keeps .theme-dark
    doc.dispatch("mouseover", { target: i18nBtn });
    expect(portal.popoverOpen).toBe(false);
    expect(portal.classList.contains("is-visible")).toBe(true);
    expect(portal.querySelector(".pf1n-tooltip-desc")?.textContent).toBe("Convert Currency");
    expect(portal.classList.contains("theme-dark")).toBe(true);
    expect(portal.classList.contains("theme-light")).toBe(false);

    // Returning to default :root (neither .theme-dark nor .theme-light) clears both theme classes
    doc.body.classList.remove("theme-dark");
    doc.dispatch("mouseover", { target: plainBtn });
    expect(portal.classList.contains("theme-dark")).toBe(false);
    expect(portal.classList.contains("theme-light")).toBe(false);

    handle.cleanup();
  });

  it("replays lazy focusin, Escape (with zero duplicate Escape on document), and pointerover Foundry deactivation directly", () => {
    // 1. Lazy Escape on hovered inline tooltip must not emit a second Escape to external document listeners
    const docEsc = new FakeDocument();
    const { win: winEsc } = createFakeWindow();
    const inlineEl = docEsc.createElement("span");
    inlineEl.classList.add("pf1n-info-tooltip");
    inlineEl.hovered = true;
    docEsc.body.appendChild(inlineEl);

    const externalEscapeSpy = vi.fn();
    docEsc.addEventListener("keydown", (e) => {
      if (e.key === "Escape") externalEscapeSpy();
    });

    const disposeEsc = installLazyPortalTooltips({ doc: docEsc, win: winEsc });
    docEsc.dispatch("keydown", { target: docEsc.body, key: "Escape" });
    expect(inlineEl.dataset.tooltipDismissed).toBe("true");
    expect(externalEscapeSpy).toHaveBeenCalledTimes(1);
    disposeEsc();

    // 2. Lazy focusin boots portal and opens directly without duplicate focusin
    const docFocus = new FakeDocument();
    const { win: winFocus } = createFakeWindow();
    const focusBtn = docFocus.createElement("button");
    focusBtn.setAttribute("data-pf1n-tooltip", "Focus lazy tooltip");
    docFocus.body.appendChild(focusBtn);

    const externalFocusSpy = vi.fn();
    docFocus.addEventListener("focusin", externalFocusSpy);

    const disposeFocus = installLazyPortalTooltips({ doc: docFocus, win: winFocus });
    focusBtn.focus();
    docFocus.dispatch("focusin", { target: focusBtn });
    const portalFocus = docFocus.getElementById(DEFAULT_PORTAL_TOOLTIP_ID) as FakeElement | null;
    expect(portalFocus?.popoverOpen).toBe(true);
    expect(portalFocus?.querySelector(".pf1n-tooltip-desc")?.textContent).toBe("Focus lazy tooltip");
    expect(externalFocusSpy).toHaveBeenCalledTimes(1);
    disposeFocus();

    // 3. Lazy pointerover deactivates Foundry immediately on first hover without duplicate pointerover
    const docPtr = new FakeDocument();
    const { win: winPtr } = createFakeWindow();
    const scopedApp = docPtr.createElement("div");
    scopedApp.classList.add("pf1n-app");
    const scopedBtn = docPtr.createElement("button");
    scopedBtn.setAttribute("data-tooltip", "Scoped tooltip");
    scopedApp.appendChild(scopedBtn);
    docPtr.body.appendChild(scopedApp);

    const deactivateSpy = vi.fn();
    const externalPtrSpy = vi.fn();
    docPtr.addEventListener("pointerover", externalPtrSpy);

    const disposePtr = installLazyPortalTooltips({
      doc: docPtr,
      win: winPtr,
      includeAllDataTooltip: false,
      onFoundryTooltipDeactivate: deactivateSpy,
    });
    docPtr.dispatch("pointerover", { target: scopedBtn });
    expect(deactivateSpy).toHaveBeenCalledTimes(1);
    expect(externalPtrSpy).toHaveBeenCalledTimes(1);
    docPtr.dispatch("mouseover", { target: scopedBtn });
    expect((docPtr.getElementById(DEFAULT_PORTAL_TOOLTIP_ID) as FakeElement | null)?.popoverOpen).toBe(true);
    disposePtr();
  });

  it("handles detached triggers (rAF + MutationObserver), window resize, Escape-on-portal, aria-describedby handoff, malformed JSON maps, and duplicate init", () => {
    const doc = new FakeDocument();
    const { win, flushRaf, dispatchResize, observers } = createFakeWindow();

    // Malformed #pf1n-tooltip-map with non-string entry fields must never crash renderSafeTooltipDesc
    const mapScript = doc.createElement("script");
    mapScript.id = DEFAULT_TOOLTIP_MAP_ID;
    mapScript.textContent = JSON.stringify({
      malformed: { n: 42, d: { nested: true } },
      valid: { n: "Valid", d: "Safe text" },
    });
    doc.body.appendChild(mapScript);

    const btnA = doc.createElement("button");
    btnA.setAttribute("data-pf1n-tooltip", "Trigger A");
    const btnB = doc.createElement("button");
    btnB.setAttribute("data-pf1n-tooltip", "Trigger B");
    btnB.setAttribute("aria-describedby", "existing-hint");
    const badRefBtn = doc.createElement("button");
    badRefBtn.setAttribute("data-tt-ref", "malformed");
    doc.body.appendChild(btnA);
    doc.body.appendChild(btnB);
    doc.body.appendChild(badRefBtn);

    // Duplicate direct initPortalTooltips auto-disposes the prior runtime (1 listener per event)
    initPortalTooltips({ doc, win });
    const handle = initPortalTooltips({ doc, win });
    expect(doc.listenerCount("mouseover")).toBe(1);
    const portal = handle.portal as FakeElement;

    // Switching from A (no aria-describedby) to B (has aria-describedby) clears A's aria-describedby
    doc.dispatch("mouseover", { target: btnA });
    expect(btnA.getAttribute("aria-describedby")).toBe(DEFAULT_PORTAL_TOOLTIP_ID);
    doc.dispatch("mouseover", { target: btnB });
    expect(btnA.getAttribute("aria-describedby")).toBeNull();
    expect(btnB.getAttribute("aria-describedby")).toBe("existing-hint");

    // Window resize closes portal and disconnects MutationObserver
    const activeObs = observers[observers.length - 1]!;
    expect(activeObs.disconnected).toBe(false);
    dispatchResize();
    expect(portal.popoverOpen).toBe(false);
    expect(activeObs.disconnected).toBe(true);

    // Escape while pointer is on portal does NOT poison dismissed for the next clean hover on trigger
    doc.dispatch("mouseover", { target: btnA });
    expect(portal.popoverOpen).toBe(true);
    doc.dispatch("mouseout", { target: btnA, relatedTarget: portal });
    doc.dispatch("mouseover", { target: portal });
    doc.dispatch("keydown", { target: doc.body, key: "Escape" });
    expect(portal.popoverOpen).toBe(false);
    doc.dispatch("mouseover", { target: btnA });
    expect(portal.popoverOpen).toBe(true);

    // Detaching activeTrigger closes via MutationObserver
    btnA.isConnected = false;
    observers[observers.length - 1]!.trigger();
    expect(portal.popoverOpen).toBe(false);
    btnA.isConnected = true;

    // Detaching activeTrigger before rAF closes instead of repositioning at (0, 0)
    doc.dispatch("mouseover", { target: btnA });
    expect(portal.popoverOpen).toBe(true);
    btnA.isConnected = false;
    flushRaf();
    expect(portal.popoverOpen).toBe(false);
    btnA.isConnected = true;

    // Switching to an unresolved/malformed data-tt-ref closes prior tooltip cleanly without throwing
    doc.dispatch("mouseover", { target: btnA });
    expect(portal.popoverOpen).toBe(true);
    doc.dispatch("mouseover", { target: badRefBtn });
    expect(portal.popoverOpen).toBe(false);

    handle.cleanup();
  });

  it("tracks wrapped <label><input></label> controls for aria-describedby and Tab/Shift+Tab/Escape focus return while skipping tabindex=-1", () => {
    const doc = new FakeDocument();
    const { win } = createFakeWindow();

    const label = doc.createElement("label");
    label.setAttribute("data-tt-name", "Cover");
    label.setAttribute("data-tt-desc", '<a href="/rules/cover">Cover Rules</a>');
    const checkbox = doc.createElement("input");
    checkbox.setAttribute("type", "checkbox");
    label.appendChild(checkbox);

    const skippedBtn = doc.createElement("button");
    skippedBtn.setAttribute("tabindex", "-1");
    const nextFocusable = doc.createElement("button");
    doc.body.appendChild(label);
    doc.body.appendChild(skippedBtn);
    doc.body.appendChild(nextFocusable);

    const FakeParser: TooltipDomParserCtor = class {
      parseFromString(): { body: TooltipNodeLike } {
        const body = doc.createElement("body");
        const link = doc.createElement("a");
        link.setAttribute("href", "/rules/cover");
        link.appendChild(doc.createTextNode("Cover Rules"));
        body.appendChild(link);
        return { body };
      }
    };

    const handle = initPortalTooltips({ doc, win: { ...win, DOMParser: FakeParser } });
    const portal = handle.portal as FakeElement;

    checkbox.focus();
    doc.dispatch("focusin", { target: checkbox });
    expect(portal.popoverOpen).toBe(true);
    // aria-describedby attaches to the focused <input>, not the wrapping <label>
    expect(checkbox.getAttribute("aria-describedby")).toBe(DEFAULT_PORTAL_TOOLTIP_ID);
    expect(label.getAttribute("aria-describedby")).toBeNull();

    const link = portal.querySelector("a[href]") as FakeElement;
    // Tab enters tooltip link; Shift+Tab returns to <input>
    doc.dispatch("keydown", { target: checkbox, key: "Tab", shiftKey: false });
    expect(doc.activeElement).toBe(link);
    doc.dispatch("keydown", { target: link, key: "Tab", shiftKey: true });
    expect(doc.activeElement).toBe(checkbox);

    // Tab into link then Escape returns focus to <input>
    doc.dispatch("keydown", { target: checkbox, key: "Tab", shiftKey: false });
    expect(doc.activeElement).toBe(link);
    doc.dispatch("keydown", { target: link, key: "Escape" });
    expect(portal.popoverOpen).toBe(false);
    expect(doc.activeElement).toBe(checkbox);

    // Re-focus after focusout, Tab into link, then Tab past last link skips tabindex="-1" and focuses nextFocusable
    doc.dispatch("focusout", { target: checkbox, relatedTarget: nextFocusable });
    checkbox.focus();
    doc.dispatch("focusin", { target: checkbox });
    doc.dispatch("keydown", { target: checkbox, key: "Tab", shiftKey: false });
    const link2 = portal.querySelector("a[href]") as FakeElement;
    doc.dispatch("keydown", { target: link2, key: "Tab", shiftKey: false });
    expect(portal.popoverOpen).toBe(false);
    expect(doc.activeElement).toBe(nextFocusable);

    handle.cleanup();
  });
});

describe("Tier-1 Combat Tooltip Catalog & Sheet Wiring (Stances, Grips, Traits, Maneuvers)", () => {
  it("builds accurate RAW reminders for Spell Combat, BAB-scaled stances, and suppressed toggles", () => {
    const spellCombat = buildStanceTooltip({
      option: "self:mode:spell-combat",
      label: "Spell Combat",
      bab: 6,
      actionCost: "free",
    });
    expect(spellCombat.title).toBe("Spell Combat");
    expect(spellCombat.desc).toContain("-2");
    expect(spellCombat.desc).toContain("free hand");
    expect(spellCombat.meta).toContain("Full-round action");

    const paBab8 = buildStanceTooltip({
      option: "self:mode:power-attack",
      label: "Power Attack",
      bab: 8,
      actionCost: "free",
    });
    expect(paBab8.desc).toContain("-3 melee attack");
    expect(paBab8.desc).toContain("+6 damage");
    expect(paBab8.desc).toContain("+9 two-handed");

    const suppressedExpertise = buildStanceTooltip({
      option: "self:mode:combat-expertise",
      label: "Combat Expertise",
      bab: 4,
      actionCost: "free",
      suppressedBy: "self:mode:rage",
      suppressedByLabel: "Rage",
    });
    expect(suppressedExpertise.desc).toContain("Disabled while Rage is active.");
    expect(suppressedExpertise.desc).toContain("-2 melee attack for +2 dodge");

    // BAB 0 surfaces explicit "Requires BAB +1." prefix
    const paBab0 = buildStanceTooltip({
      option: "self:mode:power-attack",
      label: "Power Attack",
      bab: 0,
      actionCost: "free",
    });
    expect(paBab0.desc).toContain("Requires BAB +1.");

    // Dynamic scaled actionCost & kebab-case POOL_TAG_LABELS resource cost formatting
    const inspireMove = buildStanceTooltip({
      option: "self:mode:inspire-courage",
      label: "Inspire Courage",
      bab: 5,
      actionCost: "move",
      resourceTransaction: {
        poolTag: "bardic-performance",
        amount: 1,
        per: "round",
        debitOnActivate: 1,
        tickOnTurnStart: 1,
        refundOnCancel: 0,
        minimumRemaining: 1,
      },
    });
    expect(inspireMove.meta).toContain("Move action");
    expect(inspireMove.meta).toContain("CRB p. 37");
    expect(inspireMove.meta).toContain("Costs 1 Performance/round");
    expect(inspireMove.meta).not.toContain("round/round");
    expect(inspireMove.meta).not.toContain("bardic-performance");

    const arcanePoolTip = buildStanceTooltip({
      option: "self:mode:arcane-pool",
      label: "Arcane Pool",
      bab: 6,
      actionCost: "swift",
      resourceTransaction: {
        poolTag: "arcane-pool",
        amount: 1,
        per: "minute",
        debitOnActivate: 1,
        tickOnTurnStart: 0,
        refundOnCancel: 0,
        minimumRemaining: 1,
      },
    });
    expect(arcanePoolTip.meta).toContain("Costs 1 Arcane Pool point/min");

    // RAW accuracy checks for Sacred Weapon, Fleeting Spell, Kineticist Burn, Hamstring, Epic, Brilliant Energy
    const sacredWeapon = buildStanceTooltip({
      option: "self:mode:sacred-weapon",
      label: "Sacred Weapon",
      bab: 4,
      actionCost: "swift",
    });
    expect(sacredWeapon.desc).toContain("1 round/Warpriest level per day");
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS["ill:fleeting"]?.d).toContain("Halves duration");
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS["ill:fleeting"]?.d).not.toContain("-2");
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS["ill:fleeting"]?.s).toBe("UI p. 150");
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS["sub:kineticist-burn"]?.d).toContain("per character level");
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS["sub:kineticist-burn"]?.d).toContain("both hands free");
    expect(MANEUVER_TOOLTIP_DEFS.hamstring.d).toContain("entangled");
    expect(MANEUVER_TOOLTIP_DEFS.hamstring.s).toBe("EitR 2021 p. 34");
    expect(WEAPON_TRAIT_TOOLTIP_DEFS.epic?.d).toContain("numeric enhancement bonus");
    expect(WEAPON_TRAIT_TOOLTIP_DEFS["brilliant-energy"]?.s).toContain("CRB p. 469");
  });

  it("wires live stance/situational tooltips in buildCharacterScopedToggles and renders no raw title= attributes", () => {
    const pipeline = createActorPreparationPipeline();
    const items = [
      { id: "cls-magus", name: "Spell Combat", tag: "spell_combat", type: "feat", enabled: true },
      { id: "feat-pa", name: "Power Attack", tag: "feat:power_attack", type: "feat", enabled: true },
      { id: "cls-rage", name: "Rage", tag: "rage", type: "feat", enabled: true },
      { id: "feat-ce", name: "Combat Expertise", tag: "feat:combat_expertise", type: "feat", enabled: true },
    ];
    const prepared = pipeline.prepare({
      actorId: "magus-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
      classes: { magus: 8 },
      bab: 8,
      baseAbilities: { str: 16, dex: 14, con: 14, int: 16, wis: 10, cha: 10 },
      items,
    });

    const toggles = buildCharacterScopedToggles(prepared, items, "paizo_1pp", {
      activeToggles: { "self:mode:rage": true },
    });

    const spellCombat = toggles.find((t) => t.option === "self:mode:spell-combat");
    const powerAttack = toggles.find((t) => t.option === "self:mode:power-attack");
    const combatExpertise = toggles.find((t) => t.option === "self:mode:combat-expertise");
    const flanking = toggles.find((t) => t.option === "attack:flanking");

    expect(spellCombat?.tooltipTitle).toBe("Spell Combat");
    expect(spellCombat?.tooltipDesc).toContain("free hand");
    expect(powerAttack?.tooltipDesc).toContain("-3 melee attack");
    expect(combatExpertise?.suppressedBy).toBe("self:mode:rage");
    expect(combatExpertise?.tooltipDesc).toContain("Disabled while Rage is active.");
    expect(flanking?.tooltipDesc).toContain("opposite sides");

    const dockHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/actors/parts/roll-options-dock.hbs"),
      "utf8",
    );
    expect(dockHbs).toContain("data-pf1n-tooltip=");
    expect(dockHbs).toContain("data-pf1n-tooltip-title=");
    expect(dockHbs).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
  });

  it("registers Tier-1 static definitions and wires grip, trait, and maneuver data-tt-ref values in prepareStrikesContext", () => {
    registerTier1TooltipDefinitions();
    expect(Object.keys(TIER1_STATIC_TOOLTIP_DEFINITIONS).length).toBe(
      Object.keys(GRIP_TOOLTIP_DEFS).length
      + Object.keys(WEAPON_TRAIT_TOOLTIP_DEFS).length
      + Object.keys(MANEUVER_TOOLTIP_DEFS).length,
    );
    expect(getGripTooltipRef("2h")).toBe("grip:2h");
    expect(getTraitTooltipRef("coldIron")).toBe("trait:coldIron");
    expect(getTraitTooltipRef("brilliant-energy")).toBe("trait:brilliant-energy");
    expect(getManeuverTooltipRef("trip")).toBe("maneuver:trip");
    // Prototype-key rejection via Object.hasOwn
    expect(getTraitTooltipRef("toString")).toBeNull();
    expect(getTraitTooltipRef("constructor")).toBeNull();
    expect(getGripTooltipRef("toString" as never)).toBeNull();
    expect(getManeuverTooltipRef("constructor" as never)).toBeNull();

    const strikeInput = {
      actorState: {
        bab: 6,
        abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
        size: "med" as const,
        enabledManeuvers: ["trip" as const],
      },
      items: [
        {
          id: "w-longsword",
          name: "Cold Iron Longsword +1",
          type: "weapon",
          equipped: true,
          weaponSubtype: "1h",
          held: "1h",
          enh: 1,
          material: "coldIron",
          damageDice: "1d8",
          damageTypes: ["slashing"],
          critRange: 19,
          critMultiplier: 2,
          proficient: true,
        },
      ],
    };

    const initialCtx = prepareStrikesContext(strikeInput);
    const swordRow = initialCtx.strikes.find((s) => s.sourceItemId === "w-longsword");
    expect(swordRow).toBeDefined();

    const ctx = prepareStrikesContext({
      ...strikeInput,
      inspectedStrikeId: swordRow!.id,
    });

    const sword = ctx.strikes.find((s) => s.sourceItemId === "w-longsword");
    expect(sword).toBeDefined();
    expect(sword!.gripButtons.find((g) => g.value === "2h")?.tooltipRef).toBe("grip:2h");
    expect(sword!.inspect?.traits.some((t) => t.tooltipRef === "trait:coldIron")).toBe(true);
    expect(sword!.inspect?.traits.some((t) => t.tooltipRef === "trait:magic")).toBe(true);
    expect(ctx.maneuvers.find((m) => m.maneuverId === "trip")?.tooltipRef).toBe("maneuver:trip");

    // End-to-end check: hovering a grip button resolves from registered Tier-1 map
    const doc = new FakeDocument();
    const { win } = createFakeWindow();
    const grip2h = doc.createElement("button");
    grip2h.setAttribute("data-tt-ref", "grip:2h");
    doc.body.appendChild(grip2h);

    const handle = initPortalTooltips({ doc, win });
    const portal = handle.portal as FakeElement;
    doc.dispatch("mouseover", { target: grip2h });
    expect(portal.popoverOpen).toBe(true);
    expect(portal.querySelector(".pf1n-tooltip-title")?.textContent).toBe("Two-Handed Grip (2H)");
    expect(portal.querySelector(".pf1n-tooltip-desc")?.textContent).toContain("1.5× Strength");
    handle.cleanup();

    const strikesHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/actors/parts/strikes-next.hbs"),
      "utf8",
    );
    expect(strikesHbs).toContain('data-tt-ref="{{tooltipRef}}"');
    expect(strikesHbs).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
  });

  it("wires all Tier-2 template data-tt-ref keys with zero dangling references and live portal resolution", () => {
    registerDefaultTooltipDefinitions();

    const tier2Templates = [
      "public/templates/ux-next/hp-adjust-popover.hbs",
      "public/templates/ux-next/metamagic-drawer.hbs",
      "public/templates/ux-next/polymorph-manager.hbs",
      "public/templates/ux-next/disbelief-tracker.hbs",
      "public/templates/ux-next/subsystems-hub.hbs",
      "public/templates/ux-next/character-builder.hbs",
    ] as const;

    const foundRefs = new Set<string>();
    for (const rel of tier2Templates) {
      const hbs = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(hbs, `${rel} must not contain raw title=`).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
      const refs = [...hbs.matchAll(/\bdata-tt-ref="([^"]+)"/g)].map((m) => m[1]!);
      expect(refs.length, `${rel} should wire Tier-2 data-tt-ref attributes`).toBeGreaterThan(0);
      for (const ref of refs) {
        foundRefs.add(ref);
        expect(
          ALL_DEFAULT_TOOLTIP_DEFINITIONS[ref],
          `Missing definition for data-tt-ref="${ref}" in ${rel}`,
        ).toBeDefined();
      }
    }

    // Every Tier-2 definition is actively used by at least one template
    for (const key of Object.keys(TIER2_TOOLTIP_DEFS)) {
      expect(foundRefs.has(key), `Unused Tier-2 tooltip definition: ${key}`).toBe(true);
    }

    // End-to-end portal check on a Tier-2 (i) trigger
    const doc = new FakeDocument();
    const { win } = createFakeWindow();
    const burnBtn = doc.createElement("button");
    burnBtn.classList.add("pf1n-detail-tip");
    burnBtn.setAttribute("data-tt-ref", "sub:kineticist-burn");
    doc.body.appendChild(burnBtn);

    const handle = initPortalTooltips({ doc, win });
    const portal = handle.portal as FakeElement;
    doc.dispatch("mouseover", { target: burnBtn });
    expect(portal.popoverOpen).toBe(true);
    expect(portal.querySelector(".pf1n-tooltip-title")?.textContent).toBe(
      "Kineticist Burn & Gather Power",
    );
    expect(portal.querySelector(".pf1n-tooltip-desc")?.textContent).toContain("8 hours of rest");
    expect(portal.querySelector(".pf1n-tooltip-meta")?.textContent).toBe("OA p. 10");
    handle.cleanup();
  });
});

describe("Shared 36-Condition Registry, Tier-3 Catalog, Dynamic Stances & Template Wiring", () => {
  it("registers all 36 PF1e conditions under cond:<id>, resolves aliases, and rejects prototype keys", () => {
    registerDefaultTooltipDefinitions();
    expect(Object.keys(CONDITION_TOOLTIP_DEFS).length).toBe(36);
    expect(PF1_CONDITION_IDS.length).toBe(36);

    for (const id of PF1_CONDITION_IDS) {
      const ref = `cond:${id}`;
      const def = CONDITION_TOOLTIP_DEFS[ref];
      expect(def, `Missing CONDITION_TOOLTIP_DEFS[${ref}]`).toBeDefined();
      expect(def?.n?.length).toBeGreaterThan(0);
      expect(def?.d?.length).toBeGreaterThan(0);
      expect(def?.s).toMatch(/^CRB p\. \d+/);
      expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS[ref]).toEqual(def);
      expect(getConditionTooltipRef(id)).toBe(ref);
      expect(getConditionTooltipRef(id.toUpperCase())).toBe(ref);
      expect(getConditionTooltipRef(ref)).toBe(ref);
    }

    // Legacy Foundry/PF1e aliases
    expect(getConditionTooltipRef("blind")).toBe("cond:blinded");
    expect(getConditionTooltipRef("flatFooted")).toBe("cond:flat-footed");
    expect(getConditionTooltipRef("flat_footed")).toBe("cond:flat-footed");
    expect(getConditionTooltipRef("sleep")).toBe("cond:unconscious");
    expect(getConditionTooltipRef("deaf")).toBe("cond:deafened");

    // Prototype-key rejection via Object.hasOwn
    expect(getConditionTooltipRef("toString")).toBeNull();
    expect(getConditionTooltipRef("constructor")).toBeNull();
    expect(getConditionTooltipRef("__proto__")).toBeNull();
    expect(getConditionTooltipRef("unknown-condition")).toBeNull();

    // End-to-end portal check on a condition chip
    const doc = new FakeDocument();
    const { win } = createFakeWindow();
    const condChip = doc.createElement("span");
    condChip.setAttribute("tabindex", "0");
    condChip.setAttribute("data-tt-ref", "cond:shaken");
    doc.body.appendChild(condChip);

    const handle = initPortalTooltips({ doc, win });
    const portal = handle.portal as FakeElement;
    doc.dispatch("mouseover", { target: condChip });
    expect(portal.popoverOpen).toBe(true);
    expect(portal.querySelector(".pf1n-tooltip-title")?.textContent).toBe("Shaken");
    expect(portal.querySelector(".pf1n-tooltip-desc")?.textContent).toContain("-2");
    expect(portal.querySelector(".pf1n-tooltip-meta")?.textContent).toBe("CRB p. 568");
    handle.cleanup();
  });

  it("registers all Tier-3 static definitions and normalizes NPC defense and UMR lookups safely", () => {
    registerDefaultTooltipDefinitions();

    const expectedTier3Keys = [
      "insp:ogb",
      "insp:op-low",
      "insp:op-standard",
      "insp:op-high",
      "gm:spotlight-gini",
      "gm:pc-down",
      "gm:tpk-risk",
      "chat:through-space",
      "turn:stabilize",
      "turn:bleed",
      "turn:burning",
      "turn:fast-healing",
      "turn:regeneration",
      "turn:concentration",
      "npc:dr",
      "npc:er",
      "npc:sr",
      "npc:immune",
      "npc:weak",
      "npc:regen",
      "npc:fast-healing",
      "umr:grab",
      "umr:pounce",
      "umr:rake",
      "umr:trample",
      "umr:incorporeal",
      "umr:swarm",
      "umr:rend",
      "umr:constrict",
      "umr:swallow-whole",
      "umr:breath-weapon",
      "umr:ferocity",
      "umr:frightful-presence",
      "umr:poison",
      "umr:disease",
      "umr:energy-drain",
      "umr:gaze",
      "umr:web",
      "umr:see-in-darkness",
      "umr:blindsight",
      "umr:blindsense",
      "umr:tremorsense",
      "umr:scent",
      "umr:telepathy",
      "umr:change-shape",
      "umr:amorphous",
      "umr:flight",
    ] as const;

    expect(Object.keys(TIER3_TOOLTIP_DEFS).length).toBe(expectedTier3Keys.length);
    for (const key of expectedTier3Keys) {
      const def = TIER3_TOOLTIP_DEFS[key];
      expect(def, `Missing TIER3_TOOLTIP_DEFS[${key}]`).toBeDefined();
      expect(def?.n?.length).toBeGreaterThan(0);
      expect(def?.d?.length).toBeGreaterThan(0);
      expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS[key]).toEqual(def);
    }

    // NPC defense lookup normalization + prototype safety
    expect(getNpcDefenseTooltipRef("dr")).toBe("npc:dr");
    expect(getNpcDefenseTooltipRef("npc:sr")).toBe("npc:sr");
    expect(getNpcDefenseTooltipRef("Regeneration (5/fire)")).toBe("npc:regen");
    expect(getNpcDefenseTooltipRef("Fast Healing (10)")).toBe("npc:fast-healing");
    expect(getNpcDefenseTooltipRef("toString")).toBeNull();
    expect(getNpcDefenseTooltipRef("constructor")).toBeNull();

    // UMR lookup normalization (parenthetical & range stripping) + prototype safety
    expect(getUmrTooltipRef("Breath Weapon (30-ft. cone)")).toBe("umr:breath-weapon");
    expect(getUmrTooltipRef("Swallow Whole (2d6+4 bludgeoning, AC 15, 12 hp)")).toBe("umr:swallow-whole");
    expect(getUmrTooltipRef("Blindsight 60 ft.")).toBe("umr:blindsight");
    expect(getUmrTooltipRef("See in Darkness")).toBe("umr:see-in-darkness");
    expect(getUmrTooltipRef("umr:frightful-presence")).toBe("umr:frightful-presence");
    expect(getUmrTooltipRef("toString")).toBeNull();
    expect(getUmrTooltipRef("constructor")).toBeNull();
    expect(getUmrTooltipRef("Not A Monster Rule")).toBeNull();
  });

  it("computes class-level and variant-aware dynamic stance tooltips directly and through buildCharacterScopedToggles", () => {
    // Core vs. Unchained Rage across L1 / L11 / L20
    const coreRage1 = buildStanceTooltip({
      option: "self:mode:rage",
      label: "Rage",
      bab: 1,
      actionCost: "free",
      isUnchainedBarbarian: false,
      barbarianLevel: 1,
    });
    expect(coreRage1.desc).toContain("+4 morale Str and Con");
    expect(coreRage1.desc).toContain("+2 morale Will");
    expect(coreRage1.meta).toContain("CRB p. 32");

    const coreRage11 = buildStanceTooltip({
      option: "self:mode:rage",
      label: "Rage",
      bab: 11,
      actionCost: "free",
      isUnchainedBarbarian: false,
      barbarianLevel: 11,
    });
    expect(coreRage11.desc).toContain("+6 morale Str and Con");
    expect(coreRage11.desc).toContain("+3 morale Will");

    const coreRage20 = buildStanceTooltip({
      option: "self:mode:rage",
      label: "Rage",
      bab: 20,
      actionCost: "free",
      isUnchainedBarbarian: false,
      barbarianLevel: 20,
    });
    expect(coreRage20.desc).toContain("+8 morale Str and Con");
    expect(coreRage20.desc).toContain("+4 morale Will");

    const ucRage1 = buildStanceTooltip({
      option: "self:mode:rage",
      label: "Rage",
      bab: 1,
      actionCost: "free",
      isUnchainedBarbarian: true,
      barbarianLevel: 1,
    });
    expect(ucRage1.desc).toContain("+2 untyped melee");
    expect(ucRage1.desc).toContain("+2 temp HP");
    expect(ucRage1.meta).toContain("PU p. 10");

    const ucRage11 = buildStanceTooltip({
      option: "self:mode:rage",
      label: "Rage",
      bab: 11,
      actionCost: "free",
      isUnchainedBarbarian: true,
      barbarianLevel: 11,
    });
    expect(ucRage11.desc).toContain("+3 untyped melee");
    expect(ucRage11.desc).toContain("+33 temp HP");

    const ucRage20 = buildStanceTooltip({
      option: "self:mode:rage",
      label: "Rage",
      bab: 20,
      actionCost: "free",
      isUnchainedBarbarian: true,
      barbarianLevel: 20,
    });
    expect(ucRage20.desc).toContain("+4 untyped melee");
    expect(ucRage20.desc).toContain("+80 temp HP");

    // Brawler's vs. Chained Monk vs. Unchained Monk Flurry
    const brawlerFlurry = buildStanceTooltip({
      option: "self:mode:flurry-of-blows",
      label: "Brawler's Flurry",
      bab: 8,
      actionCost: "free",
      isBrawlerFlurry: true,
      brawlerLevel: 8,
    });
    expect(brawlerFlurry.desc).toContain("Brawler's Flurry (L8)");
    expect(brawlerFlurry.desc).toContain("2 extra attacks");
    expect(brawlerFlurry.desc).toContain("light armor");
    expect(brawlerFlurry.meta).toContain("ACG p. 24");

    const chainedMonkFlurry = buildStanceTooltip({
      option: "self:mode:flurry-of-blows",
      label: "Flurry of Blows",
      bab: 6,
      actionCost: "free",
      isUnchainedMonk: false,
      monkLevel: 8,
    });
    expect(chainedMonkFlurry.desc).toContain("Chained Monk Flurry (L8)");
    expect(chainedMonkFlurry.desc).toContain("BAB (+8)");
    expect(chainedMonkFlurry.meta).toContain("CRB p. 57");

    const unchainedMonkFlurry = buildStanceTooltip({
      option: "self:mode:flurry-of-blows",
      label: "Flurry of Blows",
      bab: 11,
      actionCost: "free",
      isUnchainedMonk: true,
      monkLevel: 11,
    });
    expect(unchainedMonkFlurry.desc).toContain("Unchained Monk Flurry (L11)");
    expect(unchainedMonkFlurry.desc).toContain("2 extra attacks at highest BAB with no attack penalty");
    expect(unchainedMonkFlurry.meta).toContain("PU p. 15");

    // Inspire Courage L11 (+3), Studied Target L10 (+3), Studied Combat L8 (+4)
    const ic11 = buildStanceTooltip({
      option: "self:mode:inspire-courage",
      label: "Inspire Courage",
      bab: 8,
      actionCost: "move",
      bardLevel: 11,
    });
    expect(ic11.desc).toContain("+3 competence");
    expect(ic11.desc).toContain("+3 morale");
    expect(ic11.desc).toContain("Bard L11");

    const st10 = buildStanceTooltip({
      option: "self:mode:studied-target",
      label: "Studied Target",
      bab: 10,
      actionCost: "swift",
      slayerLevel: 10,
    });
    expect(st10.desc).toContain("+3 untyped");
    expect(st10.desc).toContain("up to 3 targets");

    const sc8 = buildStanceTooltip({
      option: "self:mode:studied-combat",
      label: "Studied Combat",
      bab: 6,
      actionCost: "move",
      investigatorLevel: 8,
    });
    expect(sc8.desc).toContain("+4 insight");
    expect(sc8.desc).toContain("Investigator L8");

    // Quarry vs. Improved Quarry
    const quarry = buildStanceTooltip({
      option: "self:mode:quarry",
      label: "Quarry",
      bab: 11,
      actionCost: "standard",
      rangerLevel: 11,
    });
    expect(quarry.desc).toContain("+2 insight");
    expect(quarry.meta).toContain("Standard action");

    const impQuarry = buildStanceTooltip({
      option: "self:mode:quarry",
      label: "Quarry",
      bab: 19,
      actionCost: "standard",
      rangerLevel: 19,
    });
    expect(impQuarry.desc).toContain("Improved Quarry");
    expect(impQuarry.desc).toContain("+4 insight");
    expect(impQuarry.meta).toContain("Free action");

    // Unchained Rogue Debilitating Injury L10 (-6 / Double Debilitation)
    const debil10 = buildStanceTooltip({
      option: "self:mode:debilitating-injury",
      label: "Debilitating Injury",
      bab: 7,
      actionCost: "free",
      unchainedRogueLevel: 10,
    });
    expect(debil10.desc).toContain("Double Debilitation");
    expect(debil10.desc).toContain("Bewildered (-2 AC, -6 vs. you)");
    expect(debil10.desc).toContain("Disoriented (-2 atk, -6 vs. you)");

    // End-to-end wiring via buildCharacterScopedToggles
    const pipeline = createActorPreparationPipeline();
    const ucBarbItems = [{ id: "cls-rage", name: "Rage", tag: "rage", type: "feat", enabled: true }];
    const ucBarbPrepared = pipeline.prepare({
      actorId: "uc-barb-11",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
      classes: { unchained_barbarian: 11 },
      bab: 11,
      baseAbilities: { str: 18, dex: 14, con: 16, int: 10, wis: 12, cha: 8 },
      items: ucBarbItems,
    });
    const ucBarbToggles = buildCharacterScopedToggles(ucBarbPrepared, ucBarbItems, "paizo_1pp");
    expect(ucBarbToggles.find((t) => t.option === "self:mode:rage")?.tooltipDesc).toContain(
      "Unchained Greater Rage (L11): +3 untyped",
    );

    const multiItems = [
      { id: "cls-ic", name: "Inspire Courage", tag: "inspire_courage", type: "feat", enabled: true },
      { id: "cls-st", name: "Studied Target", tag: "studied_target", type: "feat", enabled: true },
      { id: "cls-sc", name: "Studied Combat", tag: "studied_combat", type: "feat", enabled: true },
      { id: "cls-q", name: "Improved Quarry", tag: "improved_quarry", type: "feat", enabled: true },
      { id: "cls-di", name: "Debilitating Injury", tag: "debilitating_injury", type: "feat", enabled: true },
      { id: "cls-fl", name: "Flurry of Blows", tag: "flurry_of_blows", type: "feat", enabled: true },
    ];
    const multiPrepared = pipeline.prepare({
      actorId: "multi-stance-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
      classes: {
        bard: 11,
        slayer: 10,
        investigator: 8,
        ranger: 19,
        unchained_rogue: 10,
        unchained_monk: 11,
      },
      bab: 15,
      baseAbilities: { str: 14, dex: 18, con: 14, int: 16, wis: 14, cha: 14 },
      items: multiItems,
    });
    const multiToggles = buildCharacterScopedToggles(multiPrepared, multiItems, "paizo_1pp");
    expect(multiToggles.find((t) => t.option === "self:mode:inspire-courage")?.tooltipDesc).toContain("+3 competence");
    expect(multiToggles.find((t) => t.option === "self:mode:studied-target")?.tooltipDesc).toContain("+3 untyped");
    expect(multiToggles.find((t) => t.option === "self:mode:studied-combat")?.tooltipDesc).toContain("+4 insight");
    expect(multiToggles.find((t) => t.option === "self:mode:quarry")?.tooltipDesc).toContain("Improved Quarry");
    expect(multiToggles.find((t) => t.option === "self:mode:debilitating-injury")?.tooltipDesc).toContain("-6 vs. you");
    expect(multiToggles.find((t) => t.option === "self:mode:flurry-of-blows")?.tooltipDesc).toContain(
      "Unchained Monk Flurry (L11)",
    );
  });

  it("wires zero dangling static data-tt-ref keys across all Tier-3/condition templates and wraps disabled buttons cleanly", () => {
    registerDefaultTooltipDefinitions();

    const newlyWiredTemplates = [
      "public/templates/ux-next/build-inspector.hbs",
      "public/templates/ux-next/parts/benchpressing-matrix.hbs",
      "public/templates/ux-next/party-monitor.hbs",
      "public/templates/chat/movement-aoo-card.hbs",
      "public/templates/ux-next/turn-start-strip.hbs",
      "public/templates/chat/attack-next-card.hbs",
      "public/templates/chat/spell-next-card.hbs",
      "public/templates/ux-next/character-sheet.hbs",
      "public/templates/actors/alt/parts/actor-buffs.hbs",
      "public/templates/actors/npc-compact-next.hbs",
    ] as const;

    const staticRefsFound = new Set<string>();
    for (const rel of newlyWiredTemplates) {
      const hbs = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(hbs, `${rel} must not contain raw title=`).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
      const rawRefs = [...hbs.matchAll(/\bdata-tt-ref="([^"]+)"/g)].map((m) => m[1]!);
      expect(rawRefs.length, `${rel} should wire data-tt-ref attributes`).toBeGreaterThan(0);

      for (const ref of rawRefs) {
        if (ref.includes("{{")) continue;
        staticRefsFound.add(ref);
        expect(
          ALL_DEFAULT_TOOLTIP_DEFINITIONS[ref],
          `Dangling static data-tt-ref="${ref}" in ${rel}`,
        ).toBeDefined();
      }
    }

    for (const requiredKey of [
      "bldr:defense-balance",
      "insp:ogb",
      "insp:op-low",
      "insp:op-standard",
      "insp:op-high",
      "gm:spotlight-gini",
      "gm:pc-down",
      "gm:tpk-risk",
      "chat:through-space",
      "turn:stabilize",
      "turn:bleed",
      "turn:burning",
      "turn:fast-healing",
      "turn:regeneration",
      "turn:concentration",
      "trait:clustered-shots",
      "ill:shadow-reality",
    ] as const) {
      expect(staticRefsFound.has(requiredKey), `Expected static ref ${requiredKey}`).toBe(true);
    }

    const wrappedDisabledTemplates = [
      "public/templates/ux-next/subsystems-hub.hbs",
      "public/templates/ux-next/polymorph-manager.hbs",
      "public/templates/actors/parts/strikes-next.hbs",
    ] as const;
    for (const rel of wrappedDisabledTemplates) {
      const hbs = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(hbs, `${rel} must not contain raw title=`).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
      expect(hbs, `${rel} should wrap disabled/read-only controls in .pf1n-tip-wrap`).toContain(
        'class="pf1n-tip-wrap"',
      );
    }
  });

  it("emits valid defensePillTooltips, UMR sense tooltips, and special ability tooltipRef values in prepareNpcCompactContext", () => {
    registerDefaultTooltipDefinitions();

    const ctx = prepareNpcCompactContext({
      actor: {
        id: "npc-dragon-test",
        name: "Adult Red Dragon",
        cr: 14,
        alignment: "CE",
        size: "huge",
        creatureType: "dragon",
        subtypes: ["fire"],
        hp: { current: 212, max: 212 },
        ac: { normal: 29, touch: 8, flatFooted: 29 },
        cmd: 41,
        saves: { fort: 16, ref: 10, will: 14 },
        senses: ["Blindsight 60 ft.", "Darkvision 120 ft.", "See in Darkness", "Scent"],
        dr: [{ value: 10, bypass: "magic" }],
        energyResistance: { acid: 10 },
        sr: 25,
        immunities: ["fire", "paralysis", "sleep"],
        vulnerabilities: ["cold"],
        defensiveAbilities: ["Regeneration 5 (cold)"],
        specialAbilities: [
          {
            id: "bw",
            name: "Breath Weapon (50-ft. cone)",
            category: "su",
            summary: "12d10 fire damage.",
            saveType: "ref",
            saveDc: 24,
            damageFormula: "12d10",
          },
          {
            id: "fp",
            name: "Frightful Presence (180 ft.)",
            category: "ex",
            summary: "Shaken or panicked on failed Will save.",
            saveType: "will",
            saveDc: 22,
          },
          {
            id: "custom-aura",
            name: "Smoke Vision",
            category: "ex",
            summary: "Sees clearly through smoke.",
          },
        ],
      },
    });

    expect(ctx.defensePillTooltips.length).toBe(ctx.defensePills.length);
    const nonNullDefenseRefs = ctx.defensePillTooltips.filter((ref): ref is string => ref !== null);
    expect(nonNullDefenseRefs).toEqual(
      expect.arrayContaining([
        "npc:dr",
        "npc:er",
        "npc:sr",
        "npc:immune",
        "npc:weak",
        "npc:regen",
      ]),
    );
    for (const ref of nonNullDefenseRefs) {
      expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS[ref], `Missing NPC defense tooltip ${ref}`).toBeDefined();
    }

    const fastHealingCtx = prepareNpcCompactContext({
      actor: {
        id: "npc-troll-fast-heal",
        name: "Fast-Healing Stalker",
        cr: 6,
        hp: { current: 68, max: 68 },
        defensiveAbilities: ["Fast Healing 5"],
      },
    });
    expect(fastHealingCtx.defensePillTooltips).toContain("npc:fast-healing");
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS["npc:fast-healing"]).toBeDefined();

    const senseRefs = ctx.senseItems
      .map((s) => s.tooltipRef)
      .filter((ref): ref is string => ref !== null);
    expect(senseRefs).toEqual(
      expect.arrayContaining(["umr:blindsight", "umr:see-in-darkness", "umr:scent"]),
    );
    for (const ref of senseRefs) {
      expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS[ref], `Missing NPC sense tooltip ${ref}`).toBeDefined();
    }

    const bw = ctx.specialAbilities.find((a) => a.id === "bw");
    const fp = ctx.specialAbilities.find((a) => a.id === "fp");
    const custom = ctx.specialAbilities.find((a) => a.id === "custom-aura");
    expect(bw?.tooltipRef).toBe("umr:breath-weapon");
    expect(fp?.tooltipRef).toBe("umr:frightful-presence");
    expect(custom?.tooltipRef).toBeNull();
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS[bw!.tooltipRef!]).toBeDefined();
    expect(ALL_DEFAULT_TOOLTIP_DEFINITIONS[fp!.tooltipRef!]).toBeDefined();
  });
});
