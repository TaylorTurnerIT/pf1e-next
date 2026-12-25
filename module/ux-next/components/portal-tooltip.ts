/**
 * PF1e-Next Shared Top-Layer Portal Tooltip Runtime & Inline Dismissal Controller.
 *
 * Implements the two-mode tooltip system:
 * 1. Top-layer Popover API portal (`popover="manual"`, with `.is-visible` fallback)
 *    supporting `[data-pf1n-tooltip]`, `[data-tooltip-title]`, `[data-tt-ref]`,
 *    `[data-tt-name]`, and PF1e-Next scoped `[data-tooltip]` triggers.
 * 2. Unified WCAG 1.4.13 Escape / pointerdown dismissal FSM for CSS-only inline
 *    `.pf1n-info-tooltip` / `.info-tooltip` bubbles.
 *
 * Uses structural DOM interfaces (zero Foundry VTT globals, zero DOM-lib coupling)
 * so headless Vitest unit tests execute cleanly under `ES2024` Node targets while
 * browser/Foundry DOM nodes plug in directly.
 */

export const DEFAULT_PORTAL_TOOLTIP_ID = "pf1n-global-tooltip" as const;
export const LEGACY_PORTAL_TOOLTIP_ID = "global-tooltip" as const;
export const DEFAULT_TOOLTIP_MAP_ID = "pf1n-tooltip-map" as const;
export const LEGACY_TOOLTIP_MAP_ID = "tooltip-map" as const;
export const TOOLTIP_CLOSE_GRACE_MS = 100 as const;

export const PORTAL_EXPLICIT_TRIGGER_SELECTOR =
  "[data-pf1n-tooltip], [data-pf1n-tooltip-title], [data-tooltip-title], [data-tt-ref], [data-tt-name]" as const;
export const PORTAL_SCOPED_DATA_TOOLTIP_SELECTOR =
  ".pf1n-app [data-tooltip], .pf1-next-card [data-tooltip], .pf1-next-turn-strip [data-tooltip], .pf1-next-hud-strip [data-tooltip], .pf1n-tooltip-scope [data-tooltip]" as const;
export const PORTAL_ALL_TRIGGER_SELECTOR =
  `${PORTAL_EXPLICIT_TRIGGER_SELECTOR}, [data-tooltip]` as const;
export const INLINE_TOOLTIP_SELECTOR = ".pf1n-info-tooltip, .info-tooltip" as const;

const HTTP_SCHEME_RE = /^https?:\/\//i;
const HTML_TAG_RE = /<\/?[a-zA-Z][\w:-]*(?:[\s/>]|$)/;
const SKIP_SUBTREE_TAGS: ReadonlySet<string> = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "TEMPLATE",
  "SVG",
  "MATH",
  "NOSCRIPT",
  "TITLE",
  "HEAD",
]);
const TABBABLE_SELECTOR =
  'a[href]:not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

export interface TooltipRecord {
  readonly n?: string;
  readonly d?: string;
  readonly s?: string;
}

export type TooltipPlacement = "top" | "bottom";

export interface TooltipRectLike {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface TooltipPositionResult {
  readonly placement: TooltipPlacement;
  readonly left: number;
  readonly top: number;
  readonly arrowX: number;
}

export interface TooltipClassListLike {
  add(...tokens: string[]): void;
  remove(...tokens: string[]): void;
  contains(token: string): boolean;
}

export interface TooltipStyleLike {
  display: string;
  left: string;
  top: string;
  setProperty(name: string, value: string): void;
}

export interface TooltipNodeLike {
  readonly nodeType: number;
  readonly textContent: string | null;
  readonly childNodes?: Iterable<TooltipNodeLike> | ArrayLike<TooltipNodeLike>;
  readonly isConnected?: boolean;
  contains?(other: unknown): boolean;
  appendChild?(child: TooltipNodeLike): TooltipNodeLike;
}

export interface TooltipElementLike extends TooltipNodeLike {
  readonly tagName: string;
  id: string;
  textContent: string | null;
  readonly dataset: Record<string, string | undefined>;
  readonly style: TooltipStyleLike;
  readonly classList: TooltipClassListLike;
  readonly offsetWidth: number;
  readonly offsetHeight: number;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  matches(selector: string): boolean;
  closest(selector: string): TooltipElementLike | null;
  querySelector(selector: string): TooltipElementLike | null;
  querySelectorAll(selector: string): Iterable<TooltipElementLike> | ArrayLike<TooltipElementLike>;
  getBoundingClientRect(): TooltipRectLike;
  replaceChildren(...nodes: TooltipNodeLike[]): void;
  showPopover?(): void;
  hidePopover?(): void;
  focus?(): void;
  blur?(): void;
  dispatchEvent?(event: unknown): boolean;
}

export interface TooltipEventLike {
  readonly target: unknown;
  readonly relatedTarget?: unknown;
  readonly key?: string;
  readonly shiftKey?: boolean;
  preventDefault?(): void;
  stopPropagation?(): void;
}

export interface TooltipEventListenerOptionsLike {
  readonly capture?: boolean;
  readonly passive?: boolean;
  readonly signal?: AbortSignal;
}

export interface TooltipDocumentLike {
  readonly body: TooltipElementLike | null;
  readonly documentElement: TooltipElementLike | null;
  readonly activeElement: TooltipElementLike | null;
  getElementById(id: string): TooltipElementLike | null;
  createElement(tagName: string): TooltipElementLike;
  createTextNode(text: string): TooltipNodeLike;
  querySelector(selector: string): TooltipElementLike | null;
  querySelectorAll(selector: string): Iterable<TooltipElementLike> | ArrayLike<TooltipElementLike>;
  addEventListener(
    type: string,
    listener: (event: TooltipEventLike) => void,
    options?: TooltipEventListenerOptionsLike,
  ): void;
  dispatchEvent?(event: unknown): boolean;
}

export interface TooltipMutationObserverLike {
  observe(target: TooltipNodeLike, options: { childList?: boolean; subtree?: boolean }): void;
  disconnect(): void;
}

export interface TooltipMutationObserverCtor {
  new (callback: () => void): TooltipMutationObserverLike;
}

export interface TooltipWindowLike {
  readonly innerWidth: number;
  readonly innerHeight?: number;
  readonly HTMLElement?: { readonly prototype?: Record<string, unknown> };
  readonly DOMParser?: TooltipDomParserCtor;
  readonly MutationObserver?: TooltipMutationObserverCtor;
  readonly MouseEvent?: new (type: string, init?: { bubbles?: boolean }) => unknown;
  readonly FocusEvent?: new (type: string, init?: { bubbles?: boolean }) => unknown;
  readonly KeyboardEvent?: new (type: string, init?: { key?: string; bubbles?: boolean }) => unknown;
  readonly visualViewport?: {
    addEventListener?(
      type: string,
      listener: (event: TooltipEventLike) => void,
      options?: TooltipEventListenerOptionsLike,
    ): void;
  };
  requestAnimationFrame?(cb: () => void): number;
  cancelAnimationFrame?(id: number): void;
  setTimeout?(cb: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout?(id: ReturnType<typeof setTimeout>): void;
  addEventListener?(
    type: string,
    listener: (event: TooltipEventLike) => void,
    options?: TooltipEventListenerOptionsLike,
  ): void;
}

export interface TooltipDomParserCtor {
  new (): {
    parseFromString(str: string, type: string): { readonly body: TooltipNodeLike | null };
  };
}

export interface PortalTooltipOptions {
  readonly doc?: TooltipDocumentLike;
  readonly win?: TooltipWindowLike;
  readonly tooltipId?: string;
  readonly mapId?: string;
  readonly closeGraceMs?: number;
  /**
   * When true, `[data-tooltip]` matches anywhere in the document.
   * When false, `[data-tooltip]` is scoped to PF1e-Next surfaces so Foundry VTT's
   * native `TooltipManager` remains untouched for core/legacy controls.
   * Defaults to `true` outside Foundry and `false` when `game.tooltip` is present.
   */
  readonly includeAllDataTooltip?: boolean;
  readonly definitions?: Readonly<Record<string, TooltipRecord>>;
  readonly onFoundryTooltipDeactivate?: () => void;
  /**
   * Optional localizer for `[data-tooltip]` values (Foundry i18n keys such as
   * `PF1.Currency.Convert`). Defaults to `globalThis.game?.i18n.localize` when
   * `game.i18n.has(value)` is true.
   */
  readonly localize?: (text: string) => string;
}

export interface PortalTooltipHandle {
  readonly portal: TooltipElementLike | null;
  readonly cleanup: () => void;
  readonly close: () => void;
  readonly show: (trigger: TooltipElementLike) => void;
  readonly registerDefinitions: (defs: Readonly<Record<string, TooltipRecord>>) => void;
}

const NODE_TYPE_ELEMENT = 1;
const NODE_TYPE_TEXT = 3;

const globalTooltipDefinitions: Record<string, TooltipRecord> = Object.create(null);
const installedDocuments = new WeakSet<object>();
const activeRuntimes = new WeakMap<object, PortalTooltipHandle>();

function sanitizeTooltipRecord(raw: unknown): TooltipRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const n = typeof obj.n === "string" && obj.n.length > 0 ? obj.n : undefined;
  const d = typeof obj.d === "string" && obj.d.length > 0 ? obj.d : undefined;
  const s = typeof obj.s === "string" && obj.s.length > 0 ? obj.s : undefined;
  if (!n && !d) return null;
  return Object.freeze({
    ...(n ? { n } : {}),
    ...(d ? { d } : {}),
    ...(s ? { s } : {}),
  });
}

/**
 * Registers shared deduplicated tooltip definitions (`data-tt-ref` lookup table)
 * available to all portal tooltip instances without repeating strings in DOM markup.
 */
export function registerGlobalTooltipDefinitions(
  defs: Readonly<Record<string, TooltipRecord>>,
): void {
  for (const [key, value] of Object.entries(defs)) {
    if (!key) continue;
    const clean = sanitizeTooltipRecord(value);
    if (clean) globalTooltipDefinitions[key] = clean;
  }
}

/**
 * Clears the shared in-memory deduplicated tooltip registry (primarily for tests).
 */
export function clearGlobalTooltipDefinitions(): void {
  for (const key of Object.keys(globalTooltipDefinitions)) {
    delete globalTooltipDefinitions[key];
  }
}

function getDefaultDoc(): TooltipDocumentLike | null {
  const g = globalThis as { document?: TooltipDocumentLike };
  return g.document ?? null;
}

function getDefaultWin(): TooltipWindowLike {
  return globalThis as unknown as TooltipWindowLike;
}

function hasFoundryTooltipManager(): boolean {
  const g = globalThis as {
    game?: { tooltip?: { activate?: unknown; deactivate?: unknown } };
  };
  return typeof g.game?.tooltip?.activate === "function"
    || typeof g.game?.tooltip?.deactivate === "function";
}

function defaultDeactivateFoundryTooltip(): void {
  const g = globalThis as { game?: { tooltip?: { deactivate?: () => void } } };
  try {
    g.game?.tooltip?.deactivate?.();
  } catch {
    // Ignore host tooltip errors during teardown or headless mocks
  }
}

function defaultLocalize(text: string): string {
  const g = globalThis as {
    game?: { i18n?: { has?: (key: string) => boolean; localize?: (key: string) => string } };
  };
  const i18n = g.game?.i18n;
  if (!i18n || typeof i18n.localize !== "function") return text;
  try {
    if (typeof i18n.has === "function") {
      return i18n.has(text) ? i18n.localize(text) : text;
    }
    return i18n.localize(text);
  } catch {
    return text;
  }
}

function isElementLike(value: unknown): value is TooltipElementLike {
  return (
    typeof value === "object"
    && value !== null
    && (value as { nodeType?: unknown }).nodeType === NODE_TYPE_ELEMENT
    && typeof (value as { closest?: unknown }).closest === "function"
  );
}

function isNodeLike(value: unknown): value is TooltipNodeLike {
  return (
    typeof value === "object"
    && value !== null
    && typeof (value as { nodeType?: unknown }).nodeType === "number"
  );
}

function isNodeInside(container: TooltipNodeLike | null, node: unknown): boolean {
  if (!container || !isNodeLike(node)) return false;
  if (container === node) return true;
  return typeof container.contains === "function" ? container.contains(node) : false;
}

function isHovered(el: TooltipElementLike): boolean {
  try {
    return el.matches(":hover");
  } catch {
    return false;
  }
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates link URLs inside rich tooltip descriptions (`data-tt-name` / `data-tt-ref`).
 * Permits only safe relative paths (`/foo`, rejecting `//` and `/\`) or `http(s)://` URLs.
 */
export function classifySafeHref(rawHref: string): "external" | "relative" | null {
  const href = rawHref.trim();
  if (!href || hasControlChars(href)) return null;
  if (href.startsWith("/")) {
    return href.startsWith("//") || href.startsWith("/\\") ? null : "relative";
  }
  if (!HTTP_SCHEME_RE.test(href)) return null;
  try {
    const parsed = new URL(href);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? "external" : null;
  } catch {
    return null;
  }
}

function appendSafeNodes(
  source: TooltipNodeLike,
  target: TooltipElementLike,
  doc: TooltipDocumentLike,
  inAnchor = false,
): void {
  const children = source.childNodes ? Array.from(source.childNodes) : [];
  for (const node of children) {
    if (node.nodeType === NODE_TYPE_TEXT) {
      target.appendChild?.(doc.createTextNode(node.textContent ?? ""));
      continue;
    }
    if (node.nodeType !== NODE_TYPE_ELEMENT) continue;
    const el = node as TooltipElementLike;
    const tag = String(el.tagName ?? "").toUpperCase();
    if (SKIP_SUBTREE_TAGS.has(tag)) continue;

    if (tag === "A" && !inAnchor) {
      const rawHref = el.getAttribute?.("href") ?? "";
      const kind = classifySafeHref(rawHref);
      if (kind) {
        const anchor = doc.createElement("a");
        anchor.setAttribute("href", rawHref.trim());
        if (kind === "external") {
          anchor.setAttribute("target", "_blank");
          anchor.setAttribute("rel", "noopener noreferrer");
        }
        appendSafeNodes(el, anchor, doc, true);
        target.appendChild?.(anchor);
        continue;
      }
    }
    appendSafeNodes(el, target, doc, inAnchor);
  }
}

/**
 * Renders a tooltip description safely without `innerHTML`.
 * Strips scripts/styles/SVGs/iframes/noscript/title/head and preserves only
 * non-nested allowlisted `<a>` links when HTML tags are present.
 */
export function renderSafeTooltipDesc(
  descEl: TooltipElementLike,
  rawHtml: string,
  doc: TooltipDocumentLike,
  domParserCtor?: TooltipDomParserCtor,
): void {
  descEl.replaceChildren();
  if (typeof rawHtml !== "string" || !rawHtml) return;
  const Parser = domParserCtor ?? (globalThis as { DOMParser?: TooltipDomParserCtor }).DOMParser;
  if (!HTML_TAG_RE.test(rawHtml) || typeof Parser !== "function") {
    descEl.textContent = rawHtml;
    return;
  }
  const parsed = new Parser().parseFromString(rawHtml, "text/html");
  if (!parsed?.body) {
    descEl.textContent = rawHtml;
    return;
  }
  appendSafeNodes(parsed.body, descEl, doc, false);
}

/**
 * Pure geometry solver for portal tooltips:
 * - Auto-flips below the trigger when insufficient space exists above (`rect.top - gap - height < margin`).
 * - Clamps vertically inside `viewport.height` when bottom placement overflows.
 * - Clamps horizontally inside the viewport (`[margin, viewportWidth - margin - width]`).
 * - Tracks trigger horizontal center with `--tt-arrow-x`, inset `17px` inside the padding box
 *   so the 7px caret stays clear of 10px rounded corners.
 */
export function computeTooltipPosition(
  triggerRect: TooltipRectLike,
  tooltipSize: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height?: number },
  options: { readonly gap?: number; readonly margin?: number; readonly arrowInset?: number } = {},
): TooltipPositionResult {
  const gap = options.gap ?? 8;
  const margin = options.margin ?? 8;
  const arrowInset = options.arrowInset ?? 17;
  const width = Math.max(0, tooltipSize.width);
  const height = Math.max(0, tooltipSize.height);
  const cx = triggerRect.left + triggerRect.width / 2;

  const topAbove = triggerRect.top - gap - height;
  const topBelow = triggerRect.bottom + gap;
  const placeBottom = topAbove < margin;
  let top = placeBottom ? topBelow : topAbove;

  if (typeof viewport.height === "number" && Number.isFinite(viewport.height) && viewport.height > 0) {
    const maxTop = Math.max(margin, viewport.height - margin - height);
    if (placeBottom && top > maxTop) {
      top = maxTop;
    } else if (!placeBottom && top < margin) {
      top = margin;
    }
  }

  const maxLeft = Math.max(margin, viewport.width - margin - width);
  const left = Math.min(Math.max(margin, cx - width / 2), maxLeft);

  const innerWidth = Math.max(0, width - 2);
  const arrowMin = Math.min(arrowInset, innerWidth / 2);
  const arrowMax = Math.max(arrowMin, innerWidth - arrowInset);
  const arrowX = Math.min(Math.max(arrowMin, cx - left - 1), arrowMax);

  return Object.freeze({
    placement: placeBottom ? "bottom" : "top",
    left,
    top,
    arrowX,
  });
}

/**
 * Finds or creates the singleton top-layer portal element inside `document.body`.
 * Uses `popover="manual"` so hover, focus, and `Escape` dismissal stay deterministic
 * without closing unrelated popovers or dialogs.
 */
export function ensureTooltipPortal(
  doc: TooltipDocumentLike,
  tooltipId: string = DEFAULT_PORTAL_TOOLTIP_ID,
): TooltipElementLike | null {
  const existing =
    doc.getElementById(tooltipId)
    ?? (tooltipId === DEFAULT_PORTAL_TOOLTIP_ID ? doc.getElementById(LEGACY_PORTAL_TOOLTIP_ID) : null);
  if (existing) return existing;

  if (!doc.body) return null;

  const portal = doc.createElement("div");
  portal.id = tooltipId;
  portal.setAttribute("popover", "manual");
  portal.setAttribute("class", "pf1n-tooltip ui-tooltip");
  portal.setAttribute("role", "tooltip");
  portal.setAttribute("aria-hidden", "true");

  const titleEl = doc.createElement("span");
  titleEl.setAttribute("class", "pf1n-tooltip-title ui-tooltip-title");
  const descEl = doc.createElement("span");
  descEl.setAttribute("class", "pf1n-tooltip-desc ui-tooltip-desc");
  const metaEl = doc.createElement("span");
  metaEl.setAttribute("class", "pf1n-tooltip-meta ui-tooltip-meta");

  portal.appendChild?.(titleEl);
  portal.appendChild?.(descEl);
  portal.appendChild?.(metaEl);
  doc.body.appendChild?.(portal);
  return portal;
}

function parseTooltipMapJson(raw: string): Record<string, TooltipRecord> {
  const out: Record<string, TooltipRecord> = Object.create(null);
  if (!raw) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!key) continue;
      const clean = sanitizeTooltipRecord(value);
      if (clean) out[key] = clean;
    }
    return out;
  } catch {
    return out;
  }
}

function readPageTooltipMapRaw(doc: TooltipDocumentLike, mapId: string): string {
  const el =
    doc.getElementById(mapId)
    ?? (mapId === DEFAULT_TOOLTIP_MAP_ID ? doc.getElementById(LEGACY_TOOLTIP_MAP_ID) : null);
  return el?.textContent?.trim() ?? "";
}

function supportsPopoverApi(win: TooltipWindowLike, portal: TooltipElementLike): boolean {
  if (typeof portal.showPopover === "function") return true;
  const proto = win.HTMLElement?.prototype;
  return Boolean(proto && "showPopover" in proto);
}

function resolveTriggerSelector(includeAllDataTooltip: boolean): string {
  return includeAllDataTooltip
    ? PORTAL_ALL_TRIGGER_SELECTOR
    : `${PORTAL_EXPLICIT_TRIGGER_SELECTOR}, ${PORTAL_SCOPED_DATA_TOOLTIP_SELECTOR}`;
}

function isSupportedPortalTrigger(el: TooltipElementLike): boolean {
  const d = el.dataset;
  if (d.ttName || d.ttRef || d.pf1nTooltip || d.pf1nTooltipTitle || d.tooltipTitle) {
    return true;
  }
  // Ignore PF1 legacy extended rich tooltips and empty boolean `data-tooltip` flags
  if (d.tooltipExtended !== undefined) return false;
  return Boolean(d.tooltip && d.tooltip.trim().length > 0);
}

function syncPortalThemePolarity(
  portal: TooltipElementLike,
  trigger: TooltipElementLike,
  doc: TooltipDocumentLike,
): void {
  // Foundry v14 hardcodes `.theme-light` on `#chat .chat-log` even under `body.theme-dark`,
  // while PF1e-Next chat cards adopt dark theme polarity in dark mode.
  if (
    doc.body?.classList.contains("theme-dark")
    && trigger.closest("#chat .chat-log, .chat-message")
  ) {
    portal.classList.add("theme-dark");
    portal.classList.remove("theme-light");
    return;
  }

  const themedAncestor =
    trigger.closest(".theme-dark, .theme-light")
    ?? doc.body?.closest?.(".theme-dark, .theme-light")
    ?? doc.documentElement;
  if (themedAncestor?.classList.contains("theme-dark")) {
    portal.classList.add("theme-dark");
    portal.classList.remove("theme-light");
  } else if (themedAncestor?.classList.contains("theme-light")) {
    portal.classList.add("theme-light");
    portal.classList.remove("theme-dark");
  } else {
    portal.classList.remove("theme-dark", "theme-light");
  }
}

function findInlineTooltip(target: unknown): TooltipElementLike | null {
  return isElementLike(target) ? target.closest(INLINE_TOOLTIP_SELECTOR) : null;
}

function isTabbableCandidate(
  el: TooltipElementLike,
  tooltip: TooltipElementLike,
): boolean {
  if (isNodeInside(tooltip, el)) return false;
  if (el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  return true;
}

function getTooltipLinks(tooltip: TooltipElementLike): TooltipElementLike[] {
  return Array.from(tooltip.querySelectorAll("a[href]")).filter(
    (link) => link.isConnected !== false,
  );
}

function focusNextTabbableAfter(
  anchor: TooltipElementLike,
  tooltip: TooltipElementLike,
  doc: TooltipDocumentLike,
): void {
  const tabbables = Array.from(doc.querySelectorAll(TABBABLE_SELECTOR)).filter((el) =>
    isTabbableCandidate(el, tooltip),
  );
  const idx = tabbables.indexOf(anchor);
  const next = idx >= 0 ? tabbables[idx + 1] : undefined;
  if (next) {
    next.focus?.();
  } else {
    anchor.blur?.();
  }
}

function shouldCloseOnScroll(
  activeTrigger: TooltipElementLike,
  target: unknown,
  doc: TooltipDocumentLike,
  win: TooltipWindowLike,
): boolean {
  if (
    target === win
    || target === doc
    || target === doc.documentElement
    || target === doc.body
  ) {
    return true;
  }
  return isNodeLike(target) && isNodeInside(target, activeTrigger);
}

interface InternalPortalTooltipRuntime {
  readonly handle: PortalTooltipHandle;
  readonly onPointerOver: (event: TooltipEventLike) => void;
  readonly onMouseOver: (event: TooltipEventLike) => void;
  readonly onFocusIn: (event: TooltipEventLike) => void;
  readonly onKeyDown: (event: TooltipEventLike) => void;
}

function createNoopHandle(portal: TooltipElementLike | null = null): PortalTooltipHandle {
  return {
    portal,
    cleanup: () => {},
    close: () => {},
    show: () => {},
    registerDefinitions: () => {},
  };
}

function createPortalTooltipRuntime(
  options: PortalTooltipOptions = {},
): InternalPortalTooltipRuntime {
  const doc = options.doc ?? getDefaultDoc();
  const win = options.win ?? getDefaultWin();
  if (!doc) {
    const noop = () => {};
    return {
      handle: createNoopHandle(null),
      onPointerOver: noop,
      onMouseOver: noop,
      onFocusIn: noop,
      onKeyDown: noop,
    };
  }

  // Prevent duplicate listeners on the same document by disposing any prior runtime first.
  const existingRuntime = activeRuntimes.get(doc);
  if (existingRuntime) {
    existingRuntime.cleanup();
  }

  const tooltipId = options.tooltipId ?? DEFAULT_PORTAL_TOOLTIP_ID;
  const mapId = options.mapId ?? DEFAULT_TOOLTIP_MAP_ID;
  const closeGraceMs = options.closeGraceMs ?? TOOLTIP_CLOSE_GRACE_MS;
  const includeAllDataTooltip = options.includeAllDataTooltip ?? !hasFoundryTooltipManager();
  const triggerSelector = resolveTriggerSelector(includeAllDataTooltip);
  const deactivateFoundry = options.onFoundryTooltipDeactivate ?? defaultDeactivateFoundryTooltip;
  const localize = options.localize ?? defaultLocalize;

  const portal = ensureTooltipPortal(doc, tooltipId);
  if (!portal) {
    const noop = () => {};
    return {
      handle: createNoopHandle(null),
      onPointerOver: noop,
      onMouseOver: noop,
      onFocusIn: noop,
      onKeyDown: noop,
    };
  }

  const titleEl = portal.querySelector(".pf1n-tooltip-title, .ui-tooltip-title");
  const descEl = portal.querySelector(".pf1n-tooltip-desc, .ui-tooltip-desc");
  const metaEl = portal.querySelector(".pf1n-tooltip-meta, .ui-tooltip-meta");
  if (!titleEl || !descEl || !metaEl) {
    const noop = () => {};
    return {
      handle: createNoopHandle(portal),
      onPointerOver: noop,
      onMouseOver: noop,
      onFocusIn: noop,
      onKeyDown: noop,
    };
  }

  const hasPopover = supportsPopoverApi(win, portal);
  const controller = new AbortController();
  const { signal } = controller;

  const localDefinitions: Record<string, TooltipRecord> = Object.create(null);
  let lastMapRaw: string | null = null;

  const syncPageTooltipMap = (): void => {
    const raw = readPageTooltipMapRaw(doc, mapId);
    if (!raw || raw === lastMapRaw) return;
    lastMapRaw = raw;
    const domMap = parseTooltipMapJson(raw);
    for (const [k, v] of Object.entries(domMap)) {
      if (!(k in localDefinitions)) localDefinitions[k] = v;
    }
  };

  syncPageTooltipMap();
  if (options.definitions) {
    for (const [key, value] of Object.entries(options.definitions)) {
      if (!key) continue;
      const clean = sanitizeTooltipRecord(value);
      if (clean) localDefinitions[key] = clean;
    }
  }

  const scheduleTimeout = (cb: () => void, ms: number): ReturnType<typeof setTimeout> =>
    win.setTimeout ? win.setTimeout(cb, ms) : setTimeout(cb, ms);
  const cancelTimeout = (id: ReturnType<typeof setTimeout>): void => {
    if (win.clearTimeout) win.clearTimeout(id);
    else clearTimeout(id);
  };
  const scheduleFrame = (cb: () => void): number =>
    typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame(cb) : 0;
  const cancelFrame = (id: number): void => {
    if (id && typeof win.cancelAnimationFrame === "function") {
      win.cancelAnimationFrame(id);
    }
  };

  let activeTrigger: TooltipElementLike | null = null;
  let hoveredTrigger: TooltipElementLike | null = null;
  let focusedTrigger: TooltipElementLike | null = null;
  let focusedControl: TooltipElementLike | null = null;
  let tabReturnAnchor: TooltipElementLike | null = null;
  let describedTrigger: TooltipElementLike | null = null;
  let hoveredInline: TooltipElementLike | null = null;
  let isPointerOnTooltip = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let rafId = 0;
  let detachObserver: TooltipMutationObserverLike | null = null;
  const dismissed = new WeakSet<TooltipElementLike>();

  const cancelClose = (): void => {
    if (closeTimer !== null) {
      cancelTimeout(closeTimer);
      closeTimer = null;
    }
  };

  const stopDetachObserver = (): void => {
    if (!detachObserver) return;
    try {
      detachObserver.disconnect();
    } catch {
      // Ignore observer teardown errors
    }
    detachObserver = null;
  };

  const clearDescribedBy = (): void => {
    if (!describedTrigger) return;
    describedTrigger.removeAttribute("aria-describedby");
    describedTrigger = null;
  };

  const resolveFocusAnchor = (trigger: TooltipElementLike): TooltipElementLike => {
    if (
      focusedControl
      && focusedControl.isConnected !== false
      && isNodeInside(trigger, focusedControl)
    ) {
      return focusedControl;
    }
    if (
      doc.activeElement
      && doc.activeElement.isConnected !== false
      && isNodeInside(trigger, doc.activeElement)
    ) {
      return doc.activeElement;
    }
    if (trigger.matches(TABBABLE_SELECTOR)) return trigger;
    return trigger.querySelector(TABBABLE_SELECTOR) ?? trigger;
  };

  const lookupDefinition = (ref: string): TooltipRecord | undefined => {
    const direct = localDefinitions[ref] ?? globalTooltipDefinitions[ref];
    if (direct) return direct;
    // Re-read DOM map lazily only when `#pf1n-tooltip-map` text changed since last parse
    syncPageTooltipMap();
    return localDefinitions[ref] ?? globalTooltipDefinitions[ref];
  };

  const setSlotText = (el: TooltipElementLike, value: string | undefined): void => {
    el.textContent = value ?? "";
    el.style.display = value ? "" : "none";
  };

  const populate = (trigger: TooltipElementLike): boolean => {
    const d = trigger.dataset;

    if (d.ttName) {
      setSlotText(titleEl, d.ttName);
      renderSafeTooltipDesc(descEl, d.ttDesc ?? "", doc, win.DOMParser);
      descEl.style.display = d.ttDesc ? "" : "none";
      setSlotText(metaEl, d.ttSource);
      return true;
    }

    if (d.ttRef) {
      const entry = lookupDefinition(d.ttRef);
      if (!entry?.n && !entry?.d) return false;
      setSlotText(titleEl, entry.n);
      renderSafeTooltipDesc(descEl, entry.d ?? "", doc, win.DOMParser);
      descEl.style.display = entry.d ? "" : "none";
      setSlotText(metaEl, entry.s);
      return true;
    }

    const title = d.pf1nTooltipTitle ?? d.tooltipTitle;
    const desc = d.pf1nTooltip ?? (d.tooltip !== undefined ? localize(d.tooltip) : undefined);
    const meta = d.pf1nTooltipMeta ?? d.tooltipMeta;
    if (!title && !desc) return false;

    setSlotText(titleEl, title);
    setSlotText(descEl, desc);
    setSlotText(metaEl, meta);
    return true;
  };

  const positionAt = (trigger: TooltipElementLike): void => {
    const rect = trigger.getBoundingClientRect();
    const pos = computeTooltipPosition(
      rect,
      { width: portal.offsetWidth, height: portal.offsetHeight },
      { width: win.innerWidth || 1024, height: win.innerHeight },
    );
    portal.dataset.placement = pos.placement;
    portal.style.left = `${pos.left}px`;
    portal.style.top = `${pos.top}px`;
    portal.style.setProperty("--tt-arrow-x", `${pos.arrowX}px`);
  };

  const close = (): void => {
    cancelClose();
    cancelFrame(rafId);
    rafId = 0;
    stopDetachObserver();
    clearDescribedBy();
    tabReturnAnchor = null;
    if (hasPopover) {
      try {
        if (portal.matches(":popover-open")) portal.hidePopover?.();
      } catch {
        // Fallback cleanup below
      }
    }
    portal.classList.remove("is-visible");
    portal.setAttribute("aria-hidden", "true");
    activeTrigger = null;
  };

  const startDetachObserver = (): void => {
    stopDetachObserver();
    const ObserverCtor =
      win.MutationObserver
      ?? (globalThis as { MutationObserver?: TooltipMutationObserverCtor }).MutationObserver;
    const observeRoot = doc.body ?? doc.documentElement;
    if (typeof ObserverCtor !== "function" || !observeRoot) return;
    try {
      detachObserver = new ObserverCtor(() => {
        if (activeTrigger && activeTrigger.isConnected === false) {
          const dead = activeTrigger;
          if (hoveredTrigger === dead) hoveredTrigger = null;
          if (focusedTrigger === dead) {
            focusedTrigger = null;
            focusedControl = null;
          }
          isPointerOnTooltip = false;
          close();
        }
      });
      detachObserver.observe(observeRoot, { childList: true, subtree: true });
    } catch {
      detachObserver = null;
    }
  };

  const show = (trigger: TooltipElementLike): void => {
    if (trigger.isConnected === false) {
      if (activeTrigger) close();
      return;
    }
    if (!populate(trigger)) {
      if (activeTrigger) close();
      return;
    }
    cancelClose();
    deactivateFoundry();

    // Self-heal if host DOM teardown removed the singleton portal node
    if (portal.isConnected === false && doc.body) {
      doc.body.appendChild?.(portal);
    }

    const prevTrigger = activeTrigger;
    syncPortalThemePolarity(portal, trigger, doc);
    activeTrigger = trigger;

    clearDescribedBy();
    const describedTarget = resolveFocusAnchor(trigger);
    if (!describedTarget.getAttribute("aria-describedby")?.trim()) {
      describedTarget.setAttribute("aria-describedby", portal.id);
      describedTrigger = describedTarget;
    }

    if (hasPopover) {
      try {
        const alreadyOpen = portal.matches(":popover-open");
        if (!alreadyOpen) {
          portal.showPopover?.();
        } else if (prevTrigger !== trigger) {
          // Re-promote into top layer only when entering a different open <dialog>
          const nextDialog = trigger.closest("dialog[open]");
          if (nextDialog && nextDialog !== prevTrigger?.closest("dialog[open]")) {
            portal.hidePopover?.();
            portal.showPopover?.();
          }
        }
      } catch {
        portal.classList.add("is-visible");
      }
    } else {
      portal.classList.add("is-visible");
    }
    portal.setAttribute("aria-hidden", "false");

    positionAt(trigger);
    startDetachObserver();
    cancelFrame(rafId);
    // Second pass after layout settles (catches wrapped multi-line height changes)
    rafId = scheduleFrame(() => {
      rafId = 0;
      if (activeTrigger !== trigger) return;
      if (trigger.isConnected === false) {
        if (hoveredTrigger === trigger) hoveredTrigger = null;
        if (focusedTrigger === trigger) {
          focusedTrigger = null;
          focusedControl = null;
        }
        isPointerOnTooltip = false;
        close();
        return;
      }
      positionAt(trigger);
    });
  };

  const isEligible = (el: TooltipElementLike | null): el is TooltipElementLike =>
    Boolean(el && el.isConnected !== false && !dismissed.has(el));

  const sync = (): void => {
    const next =
      (isEligible(hoveredTrigger) && hoveredTrigger)
      || (isPointerOnTooltip && isEligible(activeTrigger) && activeTrigger)
      || (isNodeInside(portal, doc.activeElement) && isEligible(activeTrigger) && activeTrigger)
      || (isEligible(focusedTrigger) && focusedTrigger)
      || null;

    if (!next) {
      if (activeTrigger) close();
      return;
    }
    if (activeTrigger !== next) show(next);
    else cancelClose();
  };

  const scheduleClose = (): void => {
    cancelClose();
    closeTimer = scheduleTimeout(() => {
      closeTimer = null;
      sync();
    }, closeGraceMs);
  };

  const findTrigger = (target: unknown): TooltipElementLike | null => {
    if (!isElementLike(target)) return null;
    const match = target.closest(triggerSelector);
    if (!match || !isSupportedPortalTrigger(match)) return null;
    return match;
  };

  const handleTabKey = (event: TooltipEventLike): boolean => {
    if (event.key !== "Tab" || !activeTrigger) return false;
    const links = getTooltipLinks(portal);
    if (links.length === 0) return false;

    const firstLink = links[0]!;
    const lastLink = links[links.length - 1]!;

    if (!event.shiftKey && isNodeInside(activeTrigger, event.target)) {
      event.preventDefault?.();
      cancelClose();
      tabReturnAnchor = isElementLike(event.target)
        ? event.target
        : resolveFocusAnchor(activeTrigger);
      firstLink.focus?.();
      return true;
    }
    if (event.shiftKey && event.target === firstLink) {
      event.preventDefault?.();
      const returnAnchor =
        tabReturnAnchor && tabReturnAnchor.isConnected !== false && isNodeInside(activeTrigger, tabReturnAnchor)
          ? tabReturnAnchor
          : resolveFocusAnchor(activeTrigger);
      returnAnchor.focus?.();
      return true;
    }
    if (!event.shiftKey && event.target === lastLink) {
      event.preventDefault?.();
      const returnAnchor =
        tabReturnAnchor && tabReturnAnchor.isConnected !== false && isNodeInside(activeTrigger, tabReturnAnchor)
          ? tabReturnAnchor
          : resolveFocusAnchor(activeTrigger);
      close();
      focusNextTabbableAfter(returnAnchor, portal, doc);
      return true;
    }
    return false;
  };

  // Cancel Foundry's native TooltipManager timer on bubble phase after document.body
  const onPointerOver = (e: TooltipEventLike): void => {
    const inline = findInlineTooltip(e.target);
    if (inline) hoveredInline = inline;
    const trigger = findTrigger(e.target);
    if (trigger) {
      deactivateFoundry();
    }
  };

  const onMouseOver = (e: TooltipEventLike): void => {
    const inline = findInlineTooltip(e.target);
    if (inline) hoveredInline = inline;

    if (isNodeInside(portal, e.target)) {
      isPointerOnTooltip = true;
      cancelClose();
      return;
    }

    const trigger = findTrigger(e.target);
    isPointerOnTooltip = false;
    hoveredTrigger = trigger;
    if (trigger) {
      if (dismissed.has(trigger)) {
        sync();
      } else {
        cancelClose();
        if (trigger !== activeTrigger) show(trigger);
      }
    } else if (activeTrigger && activeTrigger !== focusedTrigger) {
      scheduleClose();
    }
  };

  const onFocusIn = (e: TooltipEventLike): void => {
    if (isNodeInside(portal, e.target)) {
      cancelClose();
      return;
    }
    const trigger = findTrigger(e.target);
    if (!trigger) return;
    focusedTrigger = trigger;
    focusedControl = isElementLike(e.target) ? e.target : trigger;
    if (dismissed.has(trigger)) {
      sync();
    } else {
      cancelClose();
      if (trigger !== activeTrigger) show(trigger);
    }
  };

  const onKeyDown = (e: TooltipEventLike): void => {
    if (handleTabKey(e)) return;
    if (e.key !== "Escape") return;

    // Dismiss active portal tooltip
    const focusedInTooltip = isNodeInside(portal, doc.activeElement);
    const returnTarget =
      focusedInTooltip && activeTrigger && activeTrigger.isConnected !== false
        ? (
            tabReturnAnchor && tabReturnAnchor.isConnected !== false && isNodeInside(activeTrigger, tabReturnAnchor)
              ? tabReturnAnchor
              : resolveFocusAnchor(activeTrigger)
          )
        : null;
    if (activeTrigger || hoveredTrigger || focusedTrigger) {
      if (hoveredTrigger) dismissed.add(hoveredTrigger);
      if (focusedTrigger) dismissed.add(focusedTrigger);
      if (
        activeTrigger
        && (
          activeTrigger === hoveredTrigger
          || activeTrigger === focusedTrigger
          || Boolean(returnTarget)
          || isHovered(activeTrigger)
          || isNodeInside(activeTrigger, doc.activeElement)
        )
      ) {
        dismissed.add(activeTrigger);
      }
      isPointerOnTooltip = false;
      close();
      returnTarget?.focus?.();
    }

    // Dismiss any active or hovered inline CSS tooltip
    const activeInline = findInlineTooltip(doc.activeElement);
    if (activeInline) activeInline.dataset.tooltipDismissed = "true";
    if (hoveredInline && hoveredInline.isConnected !== false) {
      hoveredInline.dataset.tooltipDismissed = "true";
    }
    try {
      for (const el of Array.from(doc.querySelectorAll(".pf1n-info-tooltip:hover, .info-tooltip:hover"))) {
        el.dataset.tooltipDismissed = "true";
      }
    } catch {
      // Ignore engines without :hover selector support in querySelectorAll
    }
  };

  doc.addEventListener("pointerover", onPointerOver, { passive: true, signal });

  doc.addEventListener(
    "pointerout",
    (e) => {
      const inline = findInlineTooltip(e.target);
      if (inline && !isNodeInside(inline, e.relatedTarget)) {
        if (hoveredInline === inline) hoveredInline = null;
        if (!isNodeInside(inline, doc.activeElement)) {
          delete inline.dataset.tooltipDismissed;
        }
      }
    },
    { passive: true, signal },
  );

  doc.addEventListener("mouseover", onMouseOver, { signal });

  doc.addEventListener(
    "mouseout",
    (e) => {
      const rel = e.relatedTarget;
      const inline = findInlineTooltip(e.target);
      if (inline && !isNodeInside(inline, rel)) {
        if (hoveredInline === inline) hoveredInline = null;
        if (!isNodeInside(inline, doc.activeElement)) {
          delete inline.dataset.tooltipDismissed;
        }
      }

      const leftTooltip = isNodeInside(portal, e.target) && !isNodeInside(portal, rel);
      if (leftTooltip) isPointerOnTooltip = false;

      const leftTrigger = findTrigger(e.target);
      if (leftTrigger && !isNodeInside(leftTrigger, rel)) {
        if (hoveredTrigger === leftTrigger) hoveredTrigger = null;
        if (focusedTrigger !== leftTrigger && !isNodeInside(leftTrigger, doc.activeElement)) {
          dismissed.delete(leftTrigger);
        }
        if (!isNodeInside(portal, rel) && !isNodeInside(hoveredTrigger, rel)) {
          scheduleClose();
        }
      } else if (leftTooltip && activeTrigger) {
        scheduleClose();
      }
    },
    { signal },
  );

  doc.addEventListener("focusin", onFocusIn, { signal });

  doc.addEventListener(
    "focusout",
    (e) => {
      const rel = e.relatedTarget;
      const inline = findInlineTooltip(e.target);
      if (inline && !isNodeInside(inline, rel)) {
        if (hoveredInline !== inline && !isHovered(inline)) {
          delete inline.dataset.tooltipDismissed;
        }
      }

      if (isNodeInside(portal, e.target)) {
        const staysInside = isNodeInside(portal, rel) || isNodeInside(activeTrigger, rel);
        if (!staysInside && !hoveredTrigger && !isPointerOnTooltip) {
          close();
        }
        return;
      }

      if (focusedTrigger && isNodeInside(focusedTrigger, e.target) && !isNodeInside(focusedTrigger, rel)) {
        const prev = focusedTrigger;
        focusedTrigger = null;
        focusedControl = null;
        if (hoveredTrigger !== prev && !isHovered(prev)) {
          dismissed.delete(prev);
        }
        if (!isNodeInside(portal, rel)) {
          sync();
        }
      }
    },
    { signal },
  );

  doc.addEventListener("keydown", onKeyDown, { signal });

  doc.addEventListener(
    "pointerdown",
    (e) => {
      if (activeTrigger && !isNodeInside(portal, e.target) && !isNodeInside(activeTrigger, e.target)) {
        isPointerOnTooltip = false;
        if (hoveredTrigger === activeTrigger) hoveredTrigger = null;
        if (focusedTrigger === activeTrigger) dismissed.add(activeTrigger);
        close();
      }

      if (hoveredInline && hoveredInline.isConnected !== false && !isNodeInside(hoveredInline, e.target)) {
        hoveredInline.dataset.tooltipDismissed = "true";
        hoveredInline = null;
      }
      const activeInline = findInlineTooltip(doc.activeElement);
      if (activeInline && !isNodeInside(activeInline, e.target)) {
        activeInline.dataset.tooltipDismissed = "true";
      }
    },
    { signal },
  );

  const onScroll = (e: TooltipEventLike): void => {
    if (!activeTrigger) return;
    if (shouldCloseOnScroll(activeTrigger, e.target, doc, win)) {
      close();
    }
  };
  doc.addEventListener("scroll", onScroll, { capture: true, passive: true, signal });
  win.addEventListener?.("scroll", onScroll, { passive: true, signal });

  const onResize = (): void => {
    if (activeTrigger) close();
  };
  win.addEventListener?.("resize", onResize, { passive: true, signal });
  win.visualViewport?.addEventListener?.("resize", onResize, { passive: true, signal });

  const handle: PortalTooltipHandle = {
    portal,
    close,
    show,
    registerDefinitions: (defs) => {
      for (const [key, value] of Object.entries(defs)) {
        if (!key) continue;
        const clean = sanitizeTooltipRecord(value);
        if (clean) localDefinitions[key] = clean;
      }
    },
    cleanup: () => {
      close();
      controller.abort();
      if (activeRuntimes.get(doc) === handle) {
        activeRuntimes.delete(doc);
      }
    },
  };

  activeRuntimes.set(doc, handle);
  return {
    handle,
    onPointerOver,
    onMouseOver,
    onFocusIn,
    onKeyDown,
  };
}

/**
 * Initializes the delegated top-layer portal tooltip runtime and unified inline
 * `.pf1n-info-tooltip` / `.info-tooltip` dismissal controller.
 */
export function initPortalTooltips(options: PortalTooltipOptions = {}): PortalTooltipHandle {
  return createPortalTooltipRuntime(options).handle;
}

/**
 * Lazy-boot stub: attaches lightweight listeners and defers portal DOM creation
 * and full runtime initialization until the first user pointerover, hover, focus,
 * or Escape on a tooltip trigger, then replays the triggering interaction directly
 * through the booted runtime without dispatching duplicate synthetic DOM events.
 */
export function installLazyPortalTooltips(options: PortalTooltipOptions = {}): () => void {
  const doc = options.doc ?? getDefaultDoc();
  if (!doc || installedDocuments.has(doc) || activeRuntimes.has(doc)) {
    return () => {};
  }
  installedDocuments.add(doc);

  const includeAllDataTooltip = options.includeAllDataTooltip ?? !hasFoundryTooltipManager();
  const stubSelector = `${resolveTriggerSelector(includeAllDataTooltip)}, ${INLINE_TOOLTIP_SELECTOR}`;
  const stubController = new AbortController();
  const { signal } = stubController;

  let runtime: InternalPortalTooltipRuntime | null = null;
  let booted = false;

  const findStubTrigger = (target: unknown): TooltipElementLike | null => {
    if (!isElementLike(target)) return null;
    const match = target.closest(stubSelector);
    if (!match) return null;
    if (match.matches(INLINE_TOOLTIP_SELECTOR)) return match;
    return isSupportedPortalTrigger(match) ? match : null;
  };

  const bootAndReplay = (
    kind: "pointerover" | "mouseover" | "focusin" | "escape",
    event: TooltipEventLike,
    trigger: TooltipElementLike,
  ): void => {
    if (booted) return;
    booted = true;
    stubController.abort();
    runtime = createPortalTooltipRuntime(options);

    if (trigger.isConnected === false) return;
    if (kind === "pointerover") {
      runtime.onPointerOver(event);
      return;
    }
    if (kind === "mouseover") {
      runtime.onMouseOver(event);
      return;
    }
    if (kind === "focusin") {
      runtime.onFocusIn(event);
      return;
    }
    runtime.onKeyDown(event);
  };

  doc.addEventListener(
    "pointerover",
    (e) => {
      const trigger = findStubTrigger(e.target);
      if (trigger) bootAndReplay("pointerover", e, trigger);
    },
    { passive: true, signal },
  );

  doc.addEventListener(
    "mouseover",
    (e) => {
      const trigger = findStubTrigger(e.target);
      if (trigger) bootAndReplay("mouseover", e, trigger);
    },
    { passive: true, signal },
  );

  doc.addEventListener(
    "focusin",
    (e) => {
      const trigger = findStubTrigger(e.target);
      if (trigger) bootAndReplay("focusin", e, trigger);
    },
    { signal },
  );

  doc.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape") return;
      const active = findStubTrigger(doc.activeElement);
      if (active) {
        bootAndReplay("escape", e, active);
        return;
      }
      try {
        const hovered = doc.querySelector(".pf1n-info-tooltip:hover, .info-tooltip:hover");
        if (hovered) bootAndReplay("escape", e, hovered);
      } catch {
        // Ignore engines without :hover selector support
      }
    },
    { signal },
  );

  return () => {
    stubController.abort();
    runtime?.handle.cleanup();
    runtime = null;
    installedDocuments.delete(doc);
  };
}
