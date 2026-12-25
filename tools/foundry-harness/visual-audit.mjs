/**
 * Tracked, CI-blocking live Foundry VTT v14 visual audit for PF1e-Next.
 *
 * Captures all 23 canonical UI scenes under real Foundry `core.uiConfig`
 * Light/Dark theming, runs a strict `TreeWalker(SHOW_TEXT)` + offscreen 1x1
 * `<canvas>` color-normalized WCAG AA audit, checks vertical/horizontal clip
 * bounds, pinned footer CTAs, table column alignment, `textShadow: none`,
 * opaque `.window-content` backdrops, dark-mode card/chat luminance, monogram
 * contrast, raw developer leaks, required selectors, runtime errors, and
 * perceptual PNG diffing via `png-diff.mjs`.
 */

import fs from "node:fs";
import path from "node:path";
import { FoundryHarness } from "./client.mjs";
import { diffPngFiles } from "./png-diff.mjs";

const DEFAULT_OUT_DIR = "/tmp/pf1e-next-visual-audit/pass3";
const DEFAULT_BASELINES_DIR = "/tmp/pf1e-next-visual-audit/baselines";
const DEFAULT_PORT = 30125;

/**
 * Parse CLI flags for the visual audit runner.
 *
 * @param {string[]} argv
 * @returns {{
 *   outDir: string,
 *   baselinesDir: string,
 *   diffDir: string,
 *   updateBaselines: boolean,
 *   threshold: number,
 *   maxDiffPct: number,
 *   port: number,
 *   minContrastMode: "aaa" | "aa",
 * }}
 */
function parseArgs(argv) {
  let outDir = DEFAULT_OUT_DIR;
  let baselinesDir = DEFAULT_BASELINES_DIR;
  let diffDir = "";
  let updateBaselines = false;
  let threshold = 0.1;
  let maxDiffPct = 0;
  let port = DEFAULT_PORT;
  let minContrastMode = "aaa";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out-dir" && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    }
    else if (arg === "--baselines-dir" && argv[i + 1]) {
      baselinesDir = path.resolve(argv[i + 1]);
      i += 1;
    }
    else if (arg === "--diff-dir" && argv[i + 1]) {
      diffDir = path.resolve(argv[i + 1]);
      i += 1;
    }
    else if (arg === "--update-baselines" || arg === "--intentional") {
      updateBaselines = true;
    }
    else if (arg === "--threshold" && argv[i + 1]) {
      threshold = Number(argv[i + 1]);
      i += 1;
    }
    else if (arg === "--max-diff-pct" && argv[i + 1]) {
      maxDiffPct = Number(argv[i + 1]);
      i += 1;
    }
    else if (arg === "--port" && argv[i + 1]) {
      port = Number(argv[i + 1]);
      i += 1;
    }
    else if (arg === "--min-contrast-mode" && argv[i + 1]) {
      minContrastMode = argv[i + 1] === "aa" ? "aa" : "aaa";
      i += 1;
    }
    else if (arg.startsWith("--min-contrast-mode=")) {
      minContrastMode = arg.slice("--min-contrast-mode=".length) === "aa" ? "aa" : "aaa";
    }
  }

  if (!diffDir) diffDir = path.join(outDir, "diffs");
  return { outDir, baselinesDir, diffDir, updateBaselines, threshold, maxDiffPct, port, minContrastMode };
}

/**
 * Read PNG dimensions and file byte length from a file on disk.
 *
 * @param {string} filePath
 * @returns {{ width: number, height: number, bytes: number }}
 */
function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50) {
    return { width: 0, height: 0, bytes: buf.length };
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bytes: buf.length,
  };
}

/**
 * Wait `count` animation frames inside the live Chromium page.
 *
 * @param {import("playwright-core").Page} page
 * @param {number} [count=3]
 */
async function waitFrames(page, count = 3) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          i += 1;
          if (i >= n) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

/**
 * Dismiss transient Foundry toast notifications and tour overlays before capture.
 *
 * @param {import("playwright-core").Page} page
 */
async function dismissNotificationsAndToasts(page) {
  await page.mouse.move(1, 1).catch(() => {});
  await page.evaluate(() => {
    try {
      globalThis.game?.tooltip?.deactivate?.();
    }
    catch {
      /* noop */
    }
    const notif = document.getElementById("notifications");
    if (notif) {
      for (const el of notif.querySelectorAll(".notification")) {
        el.remove();
      }
    }
    for (const el of document.querySelectorAll(".notification, .tour-overlay, .tour-tooltip")) {
      el.remove();
    }
    for (const tip of document.querySelectorAll("#tooltip, aside.tooltip")) {
      tip.classList.remove("active");
      tip.textContent = "";
    }
  });
}

/**
 * Flush `#chat .chat-log` / `game.messages` so stale whispers never bleed across scenes.
 *
 * @param {import("./client.mjs").FoundrySessionClient} gm
 */
async function flushChatLog(gm) {
  await gm.eval(async () => {
    const msgIds = game.messages.map((m) => m.id);
    if (msgIds.length > 0) {
      await ChatMessage.deleteDocuments(msgIds);
    }
    const log = document.querySelector("#chat .chat-log") ?? document.getElementById("chat-log");
    if (log) log.replaceChildren();
  });
  await new Promise((r) => setTimeout(r, 60));
}

/**
 * Toggle real Foundry v14 `core.uiConfig` Light/Dark colorScheme (no fake CSS class injection).
 *
 * @param {import("./client.mjs").FoundrySessionClient} gm
 * @param {"light" | "dark"} mode
 */
async function applyFoundryTheme(gm, mode) {
  const result = await gm.eval(async (targetMode) => {
    const current = game.settings.get("core", "uiConfig") ?? {};
    const prevScheme = typeof current.colorScheme === "object" && current.colorScheme ? current.colorScheme : {};
    const nextConfig = {
      ...current,
      colorScheme: {
        ...prevScheme,
        interface: targetMode,
        applications: targetMode,
      },
    };
    await game.settings.set("core", "uiConfig", nextConfig);
    // Allow Foundry v14 uiConfig onChange handlers and stylesheets to settle
    await new Promise((r) => setTimeout(r, 180));
    return {
      applied: targetMode,
      bodyTheme: document.body.classList.contains("theme-dark")
        ? "dark"
        : (document.body.classList.contains("theme-light") ? "light" : "unknown"),
      setting: game.settings.get("core", "uiConfig")?.colorScheme ?? null,
    };
  }, mode);
  await waitFrames(gm.page, 4);
  return result;
}

/**
 * Close all non-core Foundry application windows.
 *
 * @param {import("playwright-core").Page} page
 * @param {string[]} [keepIds=[]]
 */
async function closeAllWindowsExcept(page, keepIds = []) {
  await page.evaluate((keep) => {
    const keepSet = new Set(keep);
    const coreIds = new Set([
      "sidebar",
      "sidebar-content",
      "chat",
      "combat",
      "actors",
      "items",
      "scenes",
      "journal",
      "tables",
      "cards",
      "macros",
      "playlists",
      "compendium",
      "settings",
      "players",
      "hotbar",
      "navigation",
      "controls",
      "menu",
      "pause",
      "ui-left",
      "ui-middle",
      "ui-right",
      "fps",
      "camera-views",
    ]);
    if (globalThis.foundry?.applications?.instances) {
      for (const [id, app] of Array.from(foundry.applications.instances.entries())) {
        if (keepSet.has(id) || coreIds.has(id)) continue;
        const el = app?.element;
        if (!el) continue;
        if (!el.classList.contains("application") && !el.classList.contains("window-app")) continue;
        if (typeof app.close === "function") {
          try {
            void app.close({ animate: false });
          }
          catch {
            // ignore teardown races
          }
        }
      }
    }
    for (const [id, app] of Object.entries(globalThis.ui?.windows ?? {})) {
      if (keepSet.has(app?.element?.id || id)) continue;
      if (typeof app?.close === "function") {
        try {
          void app.close({ animate: false });
        }
        catch {
          // ignore teardown races
        }
      }
    }
  }, keepIds);
  await new Promise((r) => setTimeout(r, 120));
}

/**
 * Center and size a Foundry window inside the viewport without clipping.
 *
 * @param {import("playwright-core").Page} page
 * @param {string} selector
 * @param {object} [opts]
 */
async function centerAndFitWindow(page, selector, { maxW = 1360, maxH = 900, minW = null, forceW = null, forceH = null } = {}) {
  await page.evaluate(
    ({ selector, maxW, maxH, minW, forceW, forceH }) => {
      const el = document.querySelector(selector);
      if (!el) return;
      const app = el.id ? foundry?.applications?.instances?.get?.(el.id) : null;
      const vw = globalThis.innerWidth;
      const vh = globalThis.innerHeight;
      if (forceW || forceH) {
        const opts = {};
        if (forceW) opts.width = Math.min(forceW, maxW);
        if (forceH) opts.height = Math.min(forceH, maxH);
        if (app?.setPosition) {
          try {
            app.setPosition(opts);
          }
          catch {
            /* noop */
          }
        }
        if (forceW) el.style.width = `${Math.min(forceW, maxW)}px`;
        if (forceH) el.style.height = `${Math.min(forceH, maxH)}px`;
      }
      const rect = el.getBoundingClientRect();
      let w = rect.width;
      let h = rect.height;
      if (minW && w < minW) {
        w = Math.min(minW, maxW);
        if (app?.setPosition) {
          try {
            app.setPosition({ width: w });
          }
          catch {
            /* noop */
          }
        }
        el.style.width = `${w}px`;
      }
      if (w > maxW) {
        w = maxW;
        if (app?.setPosition) {
          try {
            app.setPosition({ width: w });
          }
          catch {
            /* noop */
          }
        }
        el.style.width = `${w}px`;
      }
      if (h > maxH) {
        h = maxH;
        if (app?.setPosition) {
          try {
            app.setPosition({ height: h });
          }
          catch {
            /* noop */
          }
        }
        el.style.height = `${h}px`;
      }
      const rect2 = el.getBoundingClientRect();
      const left = Math.max(16, Math.round((vw - rect2.width) / 2));
      const top = Math.max(16, Math.round((vh - rect2.height) / 2));
      if (app?.setPosition) {
        try {
          app.setPosition({ left, top });
        }
        catch {
          /* noop */
        }
      }
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.zIndex = "500";
    },
    { selector, maxW, maxH, minW, forceW, forceH },
  );
  await new Promise((r) => setTimeout(r, 150));
  await waitFrames(page, 3);
}

/**
 * Run the full live Review-9 DOM audit on a single scene surface:
 * - Real `TreeWalker(SHOW_TEXT)` + offscreen 1x1 `<canvas>` color normalization
 * - Font-aware WCAG AA (`>= 4.5:1` normal, `>= 3.0:1` large >= 24px or bold >= 18.66px)
 * - Input values AND `::placeholder` contrast
 * - Vertical & horizontal clipping by `overflow: hidden` / `overflow: clip` ancestors
 * - Pinned footer CTAs inside window visible bounds
 * - Table & `.pf1n-data-list-head` column alignment (`<= 2px`)
 * - Horizontal overflow (`scrollWidth <= clientWidth + 2`)
 * - `textShadow === "none"` on body/kv/label text
 * - `.window-content` effective background alpha `>= 0.96`
 * - Dark-mode card/chat surface relative luminance `< 0.20`
 * - Actor avatar / `.pf1n-media-frame` monogram contrast
 * - Zero raw developer leaks in rendered text
 * - Required selectors present and visible
 * - Zero broken images & zero dark-header light-box bleed
 *
 * @param {import("playwright-core").Page} page
 * @param {string} selector
 * @param {string} surfaceName
 * @param {object} [opts]
 * @param {"light" | "dark"} [opts.theme="light"]
 * @param {string[]} [opts.requiredSelectors=[]]
 * @param {boolean} [opts.checkWindowBackdrop=true]
 */
async function auditSurface(page, selector, surfaceName, {
  theme = "light",
  requiredSelectors = [],
  checkWindowBackdrop = true,
  checkNoVerticalScroll = false,
  minContrastMode = "aaa",
} = {}) {
  return page.evaluate(
    ({ selector, surfaceName, theme, requiredSelectors, checkWindowBackdrop, checkNoVerticalScroll, minContrastMode }) => {
      const root = document.querySelector(selector);
      if (!root) {
        return {
          surface: surfaceName,
          selector,
          theme,
          found: false,
          missingRequiredSelectors: [...requiredSelectors],
          horizontalOverflowTotal: 0,
          horizontalOverflow: [],
          verticalOverflowTotal: 0,
          verticalOverflow: [],
          clippedControlsTotal: 0,
          clippedControls: [],
          footerClipFailureTotal: 0,
          footerClipFailures: [],
          tableAlignFailureTotal: 0,
          tableAlignFailures: [],
          aaFailureCount: 0,
          aaFailures: [],
          textShadowFailureTotal: 0,
          textShadowFailures: [],
          backdropAlphaFailures: [],
          darkLuminanceFailureTotal: 0,
          darkLuminanceFailures: [],
          monogramContrastFailures: [],
          developerLeaks: [],
          headerBleedSamples: [],
          stretchedButtons: [],
          brokenImages: [],
          failed: true,
        };
      }

      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const colorCache = new Map();

      const normalizeColor = (raw) => {
        if (!raw || raw === "transparent" || raw === "none") return [0, 0, 0, 0];
        const key = String(raw).trim();
        if (colorCache.has(key)) return colorCache.get(key);
        if (key === "rgba(0, 0, 0, 0)") {
          const z = [0, 0, 0, 0];
          colorCache.set(key, z);
          return z;
        }
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "rgba(0, 0, 0, 0)";
        try {
          ctx.fillStyle = key;
        }
        catch {
          colorCache.set(key, null);
          return null;
        }
        ctx.fillRect(0, 0, 1, 1);
        const data = ctx.getImageData(0, 0, 1, 1).data;
        const rgba = [data[0], data[1], data[2], data[3] / 255];
        colorCache.set(key, rgba);
        return rgba;
      };

      const blendOver = (fg, bg) => {
        const a = fg[3];
        if (a >= 0.996) return [fg[0], fg[1], fg[2], 1];
        const outA = a + bg[3] * (1 - a);
        if (outA <= 0) return [0, 0, 0, 0];
        return [
          (fg[0] * a + bg[0] * bg[3] * (1 - a)) / outA,
          (fg[1] * a + bg[1] * bg[3] * (1 - a)) / outA,
          (fg[2] * a + bg[2] * bg[3] * (1 - a)) / outA,
          outA,
        ];
      };

      const srgbLum = (rgb) => {
        const chan = (v) => {
          const x = Math.max(0, Math.min(255, v)) / 255;
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
      };

      const contrastRatio = (c1, c2) => {
        const l1 = srgbLum(c1);
        const l2 = srgbLum(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };

      const fmtRgb = (c) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;

      const isDark = theme === "dark";

      const getEffectiveBg = (el) => {
        const layers = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const st = globalThis.getComputedStyle(cur);
          const rgba = normalizeColor(st.backgroundColor);
          if (rgba && rgba[3] > 0.004) {
            layers.push(rgba);
            if (rgba[3] >= 0.996) break;
          }
          cur = cur.parentElement;
        }
        let acc = isDark ? [24, 24, 30, 1] : [245, 245, 245, 1];
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          acc = blendOver(layers[i], acc);
        }
        return acc;
      };

      const getLocalEffectiveAlpha = (el, stopAt) => {
        const layers = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const st = globalThis.getComputedStyle(cur);
          const rgba = normalizeColor(st.backgroundColor);
          if (rgba && rgba[3] > 0.004) {
            layers.push(rgba);
          }
          if (cur === stopAt) break;
          cur = cur.parentElement;
        }
        let acc = [0, 0, 0, 0];
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          acc = blendOver(layers[i], acc);
        }
        return acc;
      };

      const describeEl = (el) => {
        if (!el || el.nodeType !== 1) return "<unknown>";
        const tag = el.tagName.toLowerCase();
        const id = el.id ? `#${el.id}` : "";
        const cls = typeof el.className === "string"
          ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 4).map((c) => `.${c}`).join("")
          : "";
        const action = el.dataset?.action ? `[data-action="${el.dataset.action}"]` : "";
        const tab = el.dataset?.tab ? `[data-tab="${el.dataset.tab}"]` : "";
        return `${tag}${id}${cls}${action}${tab}`;
      };

      const isVisibleEl = (el) => {
        if (!el || el.nodeType !== 1 || !el.getBoundingClientRect) return false;
        const closedDetails = el.closest("details:not([open])");
        if (closedDetails && el.tagName !== "SUMMARY" && !el.contains(closedDetails)) {
          if (el.closest("details:not([open]) > *:not(summary)")) return false;
        }
        const st = globalThis.getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) <= 0.01) return false;
        // Skip screen-reader-only visually clipped boxes
        if (st.clip === "rect(0px, 0px, 0px, 0px)" || st.clipPath === "inset(50%)") return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return false;
        // Verify no ancestor hides/collapses the element
        let p = el.parentElement;
        while (p && p !== document.body) {
          const pst = globalThis.getComputedStyle(p);
          if (pst.display === "none" || pst.visibility === "hidden" || Number(pst.opacity) <= 0.01) return false;
          p = p.parentElement;
        }
        return true;
      };

      const getAncestorOpacity = (el) => {
        let op = 1;
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const v = Number(globalThis.getComputedStyle(cur).opacity);
          if (Number.isFinite(v)) op *= v;
          cur = cur.parentElement;
        }
        return op;
      };

      const isLargeText = (st) => {
        const fsPx = Number.parseFloat(st.fontSize) || 14;
        const fwRaw = st.fontWeight;
        let fw = 400;
        if (fwRaw === "bold" || fwRaw === "bolder") fw = 700;
        else if (fwRaw !== "normal" && fwRaw !== "lighter") {
          const parsed = Number.parseInt(fwRaw, 10);
          if (Number.isFinite(parsed)) fw = parsed;
        }
        return fsPx >= 24 || (fw >= 700 && fsPx >= 18.66);
      };

      const rootRect = root.getBoundingClientRect();
      const winContent = root.querySelector(".window-content") || root;
      const wcRect = winContent.getBoundingClientRect();

      // 0. Required selectors check
      const missingRequiredSelectors = [];
      for (const reqSel of requiredSelectors) {
        const matches = Array.from(document.querySelectorAll(reqSel));
        if (!matches.some((el) => isVisibleEl(el))) {
          missingRequiredSelectors.push(reqSel);
        }
      }

      // 1. Real TreeWalker(SHOW_TEXT) + Input/::placeholder WCAG AA + Developer Leak Scan
      const aaFailures = [];
      const aaSeen = new Set();
      let aaFailureCount = 0;
      const developerLeaks = [];
      const leakSeen = new Set();

      const leakPatterns = [
        { name: "original_book_verified", re: /\boriginal_book_verified\b/gi },
        { name: "legacyBackup", re: /\blegacyBackup\b/g },
        { name: "CHARACTER FLAG", re: /\bCHARACTER FLAG\b/gi },
        { name: "Timeworn Battery", re: /\btimeworn\s+battery\b/gi },
        { name: "snake_case", re: /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g },
        { name: "foundry_doc_id", re: /(?<![A-Za-z0-9])(?=[A-Za-z0-9]*[0-9])(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{16}(?![A-Za-z0-9])/g },
      ];

      const recordLeaks = (text, el) => {
        for (const { name, re } of leakPatterns) {
          re.lastIndex = 0;
          for (const match of text.matchAll(re)) {
            const token = match[0];
            if (!token) continue;
            const sel = describeEl(el);
            const key = `${name}:${token}:${sel}`;
            if (leakSeen.has(key)) continue;
            leakSeen.add(key);
            developerLeaks.push({ kind: name, token, selector: sel, textSample: text.slice(0, 60) });
          }
        }
      };

      const normalContrastMin = minContrastMode === "aa" ? 4.5 : 7;
      const largeContrastMin = minContrastMode === "aa" ? 3 : 4.5;

      const checkContrast = (el, textSample, fgCss, kind) => {
        const st = globalThis.getComputedStyle(el);
        const fgRaw = normalizeColor(fgCss);
        if (!fgRaw) return;
        const bg = getEffectiveBg(el);
        const effectiveAlpha = fgRaw[3] * getAncestorOpacity(el);
        const fg = effectiveAlpha < 0.996 ? blendOver([fgRaw[0], fgRaw[1], fgRaw[2], effectiveAlpha], bg) : fgRaw;
        const ratio = Number(contrastRatio(fg, bg).toFixed(2));
        const large = isLargeText(st);
        const required = large ? largeContrastMin : normalContrastMin;
        if (ratio < required) {
          aaFailureCount += 1;
          const sel = describeEl(el);
          const key = `${kind}:${sel}:${fmtRgb(fg)}:${fmtRgb(bg)}:${required}`;
          if (!aaSeen.has(key)) {
            aaSeen.add(key);
            if (aaFailures.length < 60) {
              aaFailures.push({
                kind,
                selector: sel,
                text: textSample.slice(0, 40),
                fg: fmtRgb(fg),
                bg: fmtRgb(bg),
                fgCss,
                ratio,
                required,
                fontSize: st.fontSize,
                fontWeight: st.fontWeight,
                large,
              });
            }
          }
        }
      };

      const SKIP_TEXT_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION", "OPTGROUP"]);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const rawText = node.nodeValue || "";
        const text = rawText.trim().replaceAll(/\s+/g, " ");
        if (text.length > 0) {
          const parent = node.parentElement;
          if (parent && !SKIP_TEXT_TAGS.has(parent.tagName) && !parent.closest("svg") && isVisibleEl(parent)) {
            const range = document.createRange();
            range.selectNodeContents(node);
            const rect = range.getBoundingClientRect();
            if (rect.width > 0.5 && rect.height > 0.5) {
              const st = globalThis.getComputedStyle(parent);
              checkContrast(parent, text, st.color, "text");
              recordLeaks(text, parent);
            }
          }
        }
        node = walker.nextNode();
      }

      // Check form inputs, selects, textareas AND ::placeholder contrast
      const formEls = root.querySelectorAll(
        "input:not([type='hidden']):not([type='checkbox']):not([type='radio']), select, textarea",
      );
      for (const el of formEls) {
        if (!isVisibleEl(el)) continue;
        const st = globalThis.getComputedStyle(el);
        const val = el.tagName === "SELECT"
          ? (el.options?.[el.selectedIndex]?.text || "")
          : (el.value || "");
        if (val.trim()) {
          checkContrast(el, val.trim(), st.color, "input-value");
          recordLeaks(val.trim(), el);
        }
        const ph = el.getAttribute("placeholder") || "";
        if (ph.trim()) {
          const phSt = globalThis.getComputedStyle(el, "::placeholder");
          checkContrast(el, ph.trim(), phSt.color || st.color, "placeholder");
          recordLeaks(ph.trim(), el);
        }
      }

      // 2. Horizontal Overflow (`scrollWidth <= clientWidth + 2`)
      const horizontalOverflow = [];
      const overflowSeen = new Set();
      const containers = [
        root,
        ...root.querySelectorAll(
          ".window-header, .window-content, div, section, nav, header, footer, main, ul, ol, form, table, details, .tab.active",
        ),
      ];
      for (const el of containers) {
        if (!isVisibleEl(el)) continue;
        if (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT") continue;
        const diff = el.scrollWidth - el.clientWidth;
        if (diff > 2 && el.clientWidth > 0) {
          const sel = describeEl(el);
          const key = `${sel}:${el.scrollWidth}:${el.clientWidth}`;
          if (overflowSeen.has(key)) continue;
          overflowSeen.add(key);
          const st = globalThis.getComputedStyle(el);
          horizontalOverflow.push({
            selector: sel,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            overflowPx: diff,
            overflowX: st.overflowX,
            textSample: (el.textContent || "").trim().replaceAll(/\s+/g, " ").slice(0, 50),
          });
        }
      }

      // 2b. Zero-Scroll Modal Guard (`scrollHeight <= clientHeight + 2`)
      const verticalOverflow = [];
      if (checkNoVerticalScroll) {
        const vSeen = new Set();
        const vCandidates = [
          root,
          ...root.querySelectorAll(
            ".window-content, .pf1n-app-shell, .pf1n-app-body, .pf1-poly-catalog, .pf1-poly-preview, .pf1b-stage, .pf1b-panel, .pf1-subsystems-body, .pf1-next-drawer-body, .pf1-pm-body, .pf1-mw-body, .pf1-rh-body, .pf1-next-dt-body, .pf1alt-atk-body, div, section, main, aside, ul, ol",
          ),
        ];
        for (const el of vCandidates) {
          if (!isVisibleEl(el)) continue;
          if (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT") continue;
          const st = globalThis.getComputedStyle(el);
          const isExplicitScrollBox = st.overflowY === "auto" || st.overflowY === "scroll";
          const isKeyModalContainer = el === root
            || el.matches(".window-content, .pf1n-app-shell, .pf1n-app-body, .pf1-poly-catalog, .pf1-poly-preview, .pf1b-stage, .pf1-subsystems-body, .pf1-next-drawer-body, .pf1-pm-body, .pf1-mw-body, .pf1-rh-body, .pf1-next-dt-body, .pf1alt-atk-body");
          if (!isExplicitScrollBox && !isKeyModalContainer) continue;
          const diff = el.scrollHeight - el.clientHeight;
          if (diff > 2 && el.clientHeight > 0) {
            const sel = describeEl(el);
            const key = `${sel}:${el.scrollHeight}:${el.clientHeight}`;
            if (vSeen.has(key)) continue;
            vSeen.add(key);
            verticalOverflow.push({
              selector: sel,
              scrollHeight: el.scrollHeight,
              clientHeight: el.clientHeight,
              overflowPx: diff,
              overflowY: st.overflowY,
            });
          }
        }
      }

      // 3. Interactive Controls Clip Guard (Horizontal AND Vertical inside `overflow: hidden/clip` ancestors)
      const clippedControls = [];
      const controls = root.querySelectorAll("button, a, input:not([type='hidden']), select, textarea, [data-action]");
      for (const el of controls) {
        if (!isVisibleEl(el)) continue;
        const r = el.getBoundingClientRect();
        const inHeader = Boolean(el.closest(".window-header"));
        const boundRect = inHeader ? rootRect : wcRect;
        const reasons = [];

        if (r.right > boundRect.right + 2) {
          reasons.push(`boundRightClip(${Math.round(r.right)}>${Math.round(boundRect.right)})`);
        }
        if (r.left < boundRect.left - 2) {
          reasons.push(`boundLeftClip(${Math.round(r.left)}<${Math.round(boundRect.left)})`);
        }

        let p = el.parentElement;
        let seenScrollX = false;
        let seenScrollY = false;
        while (p && p !== document.body) {
          const pst = globalThis.getComputedStyle(p);
          const pr = p.getBoundingClientRect();
          const hideX = pst.overflowX === "hidden" || pst.overflowX === "clip";
          const hideY = pst.overflowY === "hidden" || pst.overflowY === "clip";
          const scrollX = pst.overflowX === "auto" || pst.overflowX === "scroll";
          const scrollY = pst.overflowY === "auto" || pst.overflowY === "scroll";
          if (!seenScrollX && hideX && p.clientWidth > 0) {
            if (r.right > pr.right + 2) {
              reasons.push(`overflowXRightClip(${describeEl(p)}: ${Math.round(r.right)}>${Math.round(pr.right)})`);
            }
            if (r.left < pr.left - 2) {
              reasons.push(`overflowXLeftClip(${describeEl(p)}: ${Math.round(r.left)}<${Math.round(pr.left)})`);
            }
          }
          if (!seenScrollY && hideY && p.clientHeight > 0) {
            if (r.bottom > pr.bottom + 2) {
              reasons.push(`overflowYBottomClip(${describeEl(p)}: ${Math.round(r.bottom)}>${Math.round(pr.bottom)})`);
            }
            if (r.top < pr.top - 2) {
              reasons.push(`overflowYTopClip(${describeEl(p)}: ${Math.round(r.top)}<${Math.round(pr.top)})`);
            }
          }
          if (scrollX) seenScrollX = true;
          if (scrollY) seenScrollY = true;
          if (p === root) break;
          p = p.parentElement;
        }

        if (reasons.length > 0) {
          clippedControls.push({
            selector: describeEl(el),
            label: (el.textContent || el.value || el.getAttribute("aria-label") || el.title || "").trim().replaceAll(/\s+/g, " ").slice(0, 40),
            reasons,
          });
        }
      }

      // 4. Pinned Footer CTA Visibility Guard (100% inside window bounding rect)
      const footerClipFailures = [];
      const ctaRe = /^(back|next|create character|cast now|rest|cancel|commit import)$/i;
      const footerSeen = new Set();
      for (const el of root.querySelectorAll("button")) {
        if (!isVisibleEl(el)) continue;
        const label = (el.textContent || "").trim().replaceAll(/\s+/g, " ");
        const isFooterBtn = Boolean(el.closest(".pf1n-app-footer, .form-footer, footer, .dialog-buttons"));
        if (!isFooterBtn && !ctaRe.test(label)) continue;
        const r = el.getBoundingClientRect();
        const reasons = [];
        if (r.left < rootRect.left - 2) reasons.push(`left(${Math.round(r.left)}<${Math.round(rootRect.left)})`);
        if (r.right > rootRect.right + 2) reasons.push(`right(${Math.round(r.right)}>${Math.round(rootRect.right)})`);
        if (r.top < rootRect.top - 2) reasons.push(`top(${Math.round(r.top)}<${Math.round(rootRect.top)})`);
        if (r.bottom > rootRect.bottom + 2) reasons.push(`bottom(${Math.round(r.bottom)}>${Math.round(rootRect.bottom)})`);
        if (reasons.length > 0) {
          const sel = describeEl(el);
          const key = `${sel}:${label}`;
          if (!footerSeen.has(key)) {
            footerSeen.add(key);
            footerClipFailures.push({ selector: sel, label, reasons });
          }
        }
      }

      // 5. Table & `.pf1n-data-list-head` Column Alignment (<= 2px)
      const tableAlignFailures = [];
      for (const table of root.querySelectorAll("table")) {
        if (!isVisibleEl(table)) continue;
        const theadRow = table.querySelector("thead tr:last-child");
        const tbodyRows = Array.from(table.querySelectorAll("tbody tr")).filter((tr) => isVisibleEl(tr));
        if (!theadRow || tbodyRows.length === 0) continue;
        const headers = Array.from(theadRow.children).filter((c) => isVisibleEl(c));
        const bodyRow = tbodyRows.find((tr) => tr.children.length === headers.length && !tr.querySelector("[colspan]"));
        if (!bodyRow || headers.length <= 1) continue;
        const cells = Array.from(bodyRow.children);
        for (let i = 0; i < headers.length; i += 1) {
          const hr = headers[i].getBoundingClientRect();
          const br = cells[i].getBoundingClientRect();
          const leftDelta = Math.abs(hr.left - br.left);
          const rightDelta = Math.abs(hr.right - br.right);
          if (leftDelta > 2 || rightDelta > 2) {
            tableAlignFailures.push({
              kind: "table",
              selector: describeEl(table),
              colIndex: i,
              header: (headers[i].textContent || "").trim().slice(0, 24),
              leftDelta: Number(leftDelta.toFixed(1)),
              rightDelta: Number(rightDelta.toFixed(1)),
            });
          }
        }
      }
      for (const head of root.querySelectorAll(".pf1n-data-list-head")) {
        if (!isVisibleEl(head)) continue;
        const container = head.parentElement;
        if (!container) continue;
        const headCols = Array.from(head.children).filter((c) => isVisibleEl(c));
        const bodyRow = Array.from(container.querySelectorAll(".pf1n-data-list-row")).find(
          (row) => isVisibleEl(row) && row.children.length === headCols.length,
        );
        if (!bodyRow || headCols.length <= 1) continue;
        const bodyCols = Array.from(bodyRow.children);
        for (let i = 0; i < headCols.length; i += 1) {
          const hr = headCols[i].getBoundingClientRect();
          const br = bodyCols[i].getBoundingClientRect();
          const leftDelta = Math.abs(hr.left - br.left);
          const rightDelta = Math.abs(hr.right - br.right);
          if (leftDelta > 2 || rightDelta > 2) {
            tableAlignFailures.push({
              kind: "data-list",
              selector: describeEl(head),
              colIndex: i,
              header: (headCols[i].textContent || "").trim().slice(0, 24),
              leftDelta: Number(leftDelta.toFixed(1)),
              rightDelta: Number(rightDelta.toFixed(1)),
            });
          }
        }
      }

      // 6. `textShadow === "none"` on body/kv/label text
      const textShadowFailures = [];
      const tsSeen = new Set();
      const tsTargets = root.querySelectorAll(
        "p, td, th, dd, dt, li, label, .pf1n-kv-label, .pf1n-kv-value, .pf1n-meta, .pf1n-muted, .form-group label, .pf1b-muted, .pf1-next-dt-meta, span",
      );
      for (const el of tsTargets) {
        if (!isVisibleEl(el)) continue;
        if (!(el.textContent || "").trim()) continue;
        const st = globalThis.getComputedStyle(el);
        if (st.textShadow && st.textShadow !== "none") {
          const sel = describeEl(el);
          const key = `${sel}:${st.textShadow}`;
          if (tsSeen.has(key)) continue;
          tsSeen.add(key);
          textShadowFailures.push({
            selector: sel,
            textShadow: st.textShadow,
            textSample: (el.textContent || "").trim().slice(0, 32),
          });
        }
      }

      // 7. `.window-content` effective background alpha >= 0.96
      const backdropAlphaFailures = [];
      if (checkWindowBackdrop) {
        const target = root.querySelector(".window-content") || root;
        const acc = getLocalEffectiveAlpha(target, root);
        if (acc[3] < 0.96) {
          backdropAlphaFailures.push({
            selector: describeEl(target),
            effectiveAlpha: Number(acc[3].toFixed(3)),
            bg: fmtRgb(acc),
          });
        }
      }

      // 8. Dark-mode card/chat surfaces must stay below 0.20 relative luminance
      const darkLuminanceFailures = [];
      const dlSeen = new Set();
      if (isDark) {
        const cardEls = root.querySelectorAll(
          ".chat-message, .pf1n-card, .pf1-next-card, .pf1n-panel, .pf1-subsystems-card, .pf1-subsystems-panel, [class*='card']:not(button):not(a):not(i):not(span)",
        );
        const candidates = root.matches(".chat-message, .pf1n-card, .pf1-next-card") ? [root, ...cardEls] : [...cardEls];
        for (const el of candidates) {
          if (!isVisibleEl(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 40 || r.height < 24) continue;
          const bg = getEffectiveBg(el);
          const lum = srgbLum(bg);
          if (lum >= 0.2) {
            const sel = describeEl(el);
            const key = `${sel}:${fmtRgb(bg)}`;
            if (dlSeen.has(key)) continue;
            dlSeen.add(key);
            darkLuminanceFailures.push({
              selector: sel,
              bg: fmtRgb(bg),
              luminance: Number(lum.toFixed(3)),
              textSample: (el.textContent || "").trim().replaceAll(/\s+/g, " ").slice(0, 40),
            });
          }
        }
      }

      // 9. Actor avatar / `.pf1n-media-frame` monogram contrast (0 white-on-white ghosts)
      const monogramContrastFailures = [];
      for (const frame of root.querySelectorAll(".pf1n-media-frame, [class*='monogram'], [class*='avatar']")) {
        if (!isVisibleEl(frame)) continue;
        // Skip frames covered by a loaded image
        const loadedImg = frame.querySelector("img");
        if (loadedImg && isVisibleEl(loadedImg) && loadedImg.complete && loadedImg.naturalWidth > 0) continue;
        const text = (frame.textContent || "").trim();
        if (!text) continue;
        const target = frame.querySelector("span, div") || frame;
        const st = globalThis.getComputedStyle(target);
        const fgRaw = normalizeColor(st.color);
        if (!fgRaw) continue;
        const bg = getEffectiveBg(target);
        const fg = fgRaw[3] < 0.996 ? blendOver(fgRaw, bg) : fgRaw;
        const ratio = Number(contrastRatio(fg, bg).toFixed(2));
        const required = isLargeText(st) ? largeContrastMin : normalContrastMin;
        if (ratio < required) {
          monogramContrastFailures.push({
            selector: describeEl(frame),
            text: text.slice(0, 12),
            fg: fmtRgb(fg),
            bg: fmtRgb(bg),
            ratio,
            required,
          });
        }
      }

      // 10. Dark header bleed check (light box inside dark .window-header)
      const headerBleedSamples = [];
      const winHeader = root.querySelector(".window-header");
      if (winHeader && isVisibleEl(winHeader)) {
        const winHeaderBg = getEffectiveBg(winHeader);
        const winHeaderLum = srgbLum(winHeaderBg);
        if (winHeaderLum < 0.15) {
          for (const el of winHeader.querySelectorAll("button, .header-control, a, input, span")) {
            if (!isVisibleEl(el)) continue;
            const st = globalThis.getComputedStyle(el);
            const elBgRaw = normalizeColor(st.backgroundColor);
            if (elBgRaw && elBgRaw[3] > 0.2) {
              const elBgLum = srgbLum(blendOver(elBgRaw, winHeaderBg));
              if (elBgLum > 0.45) {
                headerBleedSamples.push({
                  selector: describeEl(el),
                  label: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30),
                  elBg: fmtRgb(elBgRaw),
                  elBgLum: Number(elBgLum.toFixed(2)),
                });
              }
            }
          }
        }
      }

      // 11. Stretched buttons check
      const stretchedButtons = [];
      for (const el of root.querySelectorAll("button, a.button, [role='button']")) {
        if (!isVisibleEl(el)) continue;
        const r = el.getBoundingClientRect();
        const label = (el.textContent || el.getAttribute("aria-label") || "").trim().replaceAll(/\s+/g, " ");
        const inBar = Boolean(el.closest(".window-header, nav, .tabs, .sheet-tabs, .pf1-subsystems-tabs, .pf1b-tabs, [class*='chip'], [class*='pill'], [class*='toolbar'], [class*='controls'], [class*='actions'], [class*='bar']"));
        if ((r.width > 280 && label.length < 18) || (inBar && r.width > 220 && label.length < 18)) {
          stretchedButtons.push({
            selector: describeEl(el),
            label,
            width: Math.round(r.width),
            height: Math.round(r.height),
            inBar,
          });
        }
      }

      // 12. Broken Images
      const brokenImages = [];
      for (const img of root.querySelectorAll("img")) {
        if (!isVisibleEl(img)) continue;
        if (!img.complete || img.naturalWidth === 0) {
          brokenImages.push(img.getAttribute("src") || img.src || "<no-src>");
        }
      }

      const failed = (
        missingRequiredSelectors.length > 0
        || aaFailureCount > 0
        || horizontalOverflow.length > 0
        || verticalOverflow.length > 0
        || clippedControls.length > 0
        || footerClipFailures.length > 0
        || tableAlignFailures.length > 0
        || textShadowFailures.length > 0
        || backdropAlphaFailures.length > 0
        || darkLuminanceFailures.length > 0
        || monogramContrastFailures.length > 0
        || developerLeaks.length > 0
        || headerBleedSamples.length > 0
        || brokenImages.length > 0
      );

      return {
        surface: surfaceName,
        selector,
        theme,
        found: true,
        rect: {
          x: Math.round(rootRect.left),
          y: Math.round(rootRect.top),
          width: Math.round(rootRect.width),
          height: Math.round(rootRect.height),
        },
        missingRequiredSelectors,
        horizontalOverflowTotal: horizontalOverflow.length,
        horizontalOverflow: horizontalOverflow.slice(0, 25),
        verticalOverflowTotal: verticalOverflow.length,
        verticalOverflow: verticalOverflow.slice(0, 25),
        clippedControlsTotal: clippedControls.length,
        clippedControls: clippedControls.slice(0, 25),
        footerClipFailureTotal: footerClipFailures.length,
        footerClipFailures: footerClipFailures.slice(0, 20),
        tableAlignFailureTotal: tableAlignFailures.length,
        tableAlignFailures: tableAlignFailures.slice(0, 25),
        aaFailureCount,
        aaFailures,
        textShadowFailureTotal: textShadowFailures.length,
        textShadowFailures: textShadowFailures.slice(0, 25),
        backdropAlphaFailures,
        darkLuminanceFailureTotal: darkLuminanceFailures.length,
        darkLuminanceFailures: darkLuminanceFailures.slice(0, 25),
        monogramContrastFailures,
        developerLeaks: developerLeaks.slice(0, 30),
        headerBleedSamples,
        stretchedButtons: stretchedButtons.slice(0, 20),
        brokenImages,
        failed,
      };
    },
    { selector, surfaceName, theme, requiredSelectors, checkWindowBackdrop, checkNoVerticalScroll, minContrastMode },
  );
}

/**
 * Capture a clipped PNG screenshot of a target selector (or full viewport).
 *
 * @param {import("playwright-core").Page} page
 * @param {string} outDir
 * @param {string} selector
 * @param {string} filename
 * @param {object} [opts]
 */
async function captureWindowClip(page, outDir, selector, filename, { pad = 12, fullViewport = false } = {}) {
  await dismissNotificationsAndToasts(page);
  await waitFrames(page, 2);
  const outPath = path.join(outDir, filename);

  if (fullViewport) {
    await page.screenshot({ path: outPath });
    return { filename, outPath, ...readPngSize(outPath) };
  }

  const box = await page.evaluate(
    ({ selector, pad }) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const vw = globalThis.innerWidth;
      const vh = globalThis.innerHeight;
      const x = Math.max(0, Math.floor(r.left - pad));
      const y = Math.max(0, Math.floor(r.top - pad));
      const right = Math.min(vw, Math.ceil(r.right + pad));
      const bottom = Math.min(vh, Math.ceil(r.bottom + pad));
      return {
        x,
        y,
        width: Math.max(1, right - x),
        height: Math.max(1, bottom - y),
      };
    },
    { selector, pad },
  );

  if (!box) {
    await page.screenshot({ path: outPath });
    return { filename, outPath, missingSelector: selector, ...readPngSize(outPath) };
  }

  await page.screenshot({ path: outPath, clip: box });
  return { filename, outPath, clip: box, ...readPngSize(outPath) };
}

/**
 * Compare (or update) a captured screenshot against its baseline via `png-diff.mjs`.
 *
 * @param {string} filename
 * @param {string} actualPath
 * @param {ReturnType<typeof parseArgs>} opts
 */
function handleBaseline(filename, actualPath, opts) {
  const baselinePath = path.join(opts.baselinesDir, filename);
  if (opts.updateBaselines) {
    fs.mkdirSync(opts.baselinesDir, { recursive: true });
    fs.copyFileSync(actualPath, baselinePath);
    return {
      mode: "updated",
      baselinePath,
      passed: true,
      diffPixels: 0,
      diffPct: 0,
    };
  }

  if (!fs.existsSync(baselinePath)) {
    return {
      mode: "missing",
      baselinePath,
      passed: false,
      error: `Missing baseline image: ${baselinePath}`,
      diffPixels: null,
      diffPct: null,
    };
  }

  try {
    const diffOutputPath = path.join(opts.diffDir, filename);
    const res = diffPngFiles(baselinePath, actualPath, {
      threshold: opts.threshold,
      maxDiffPct: opts.maxDiffPct,
      includeAA: true,
      diffOutputPath,
    });
    return {
      mode: "compared",
      baselinePath,
      passed: res.passed,
      diffPixels: res.diffPixels,
      totalPixels: res.totalPixels,
      diffPct: res.diffPct,
      maxDiffPct: res.maxDiffPct,
      diffOutputPath: res.diffOutputPath,
    };
  }
  catch (err) {
    return {
      mode: "error",
      baselinePath,
      passed: false,
      error: err?.message || String(err),
      diffPixels: null,
      diffPct: null,
    };
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.outDir, { recursive: true });
  if (opts.updateBaselines) {
    fs.mkdirSync(opts.baselinesDir, { recursive: true });
  }

  const harness = new FoundryHarness({
    worldId: "pf1e-next-visual-audit",
    port: opts.port,
    rulesetVariant: "paizo_1pp",
    showNpcDcAndAc: "gm-only",
  });

  const report = {
    capturedAt: new Date().toISOString(),
    viewport: { width: 1440, height: 960 },
    outputDir: opts.outDir,
    baselinesDir: opts.baselinesDir,
    baselineMode: opts.updateBaselines ? "update" : "compare",
    minContrastMode: opts.minContrastMode,
    threshold: opts.threshold,
    maxDiffPct: opts.maxDiffPct,
    themeChanges: [],
    captures: [],
    audits: [],
    diffs: [],
    consoleErrors: [],
    pageErrors: [],
    summary: {
      scenesCaptured: 0,
      surfacesAudited: 0,
      surfacesFailed: 0,
      aaFailureCount: 0,
      horizontalOverflowTotal: 0,
      verticalOverflowTotal: 0,
      clippedControlsTotal: 0,
      footerClipFailureTotal: 0,
      tableAlignFailureTotal: 0,
      textShadowFailureTotal: 0,
      backdropAlphaFailureTotal: 0,
      darkLuminanceFailureTotal: 0,
      monogramContrastFailureTotal: 0,
      developerLeakTotal: 0,
      missingRequiredSelectorTotal: 0,
      headerBleedTotal: 0,
      brokenImageTotal: 0,
      diffFailureTotal: 0,
      runtimeErrorTotal: 0,
      passed: false,
    },
  };

  try {
    console.log(`Starting Foundry v14 visual audit on port ${opts.port} (mode=${report.baselineMode})`);
    await harness.start();
    const gm = await harness.joinAs("gm", { viewport: { width: 1440, height: 960 } });
    const page = gm.page;

    await gm.resetArena();
    await dismissNotificationsAndToasts(page);

    // Seed rich Level-7 Wizard 4 / Fighter 3 PC + Rich NPC + Ally PC + Tokens
    const setup = await gm.eval(async () => {
      const gridPx = canvas.scene.grid.size || 100;
      const playerUser = game.users.find((u) => !u.isGM) ?? null;
      const pcOwnership = playerUser
        ? { default: 0, [playerUser.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
        : { default: 0 };
      const classesPack = game.packs.get("pf1-next.classes");
      const classIdx = classesPack ? await classesPack.getIndex({ fields: ["name"] }) : [];
      const schemaVersion = pf1.const.MIGRATION_SCHEMA_VERSION;

      const cloneClass = async (name, level) => {
        const entry = classIdx.find((e) => e.name.toLowerCase() === name.toLowerCase());
        if (!entry) return null;
        const doc = (await classesPack.getDocument(entry._id)).toObject();
        delete doc._id;
        doc.system.level = level;
        return doc;
      };

      const wizDoc = await cloneClass("wizard", 5);
      const ftrDoc = await cloneClass("fighter", 3);
      const gobDoc = (await cloneClass("warrior", 3)) || (await cloneClass("fighter", 3));

      const pcItems = [
        ...(wizDoc ? [wizDoc] : []),
        ...(ftrDoc ? [ftrDoc] : []),
        {
          name: "Wizard",
          type: "spellcasting",
          system: {
            identifier: "primary",
            class: "wizard",
            kind: "arcane",
            type: "prepared",
            ability: "int",
            slots: { auto: true },
            levels: {
              0: { base: 4, value: 4 },
              1: { base: 4, value: 3 },
              2: { base: 3, value: 2 },
              3: { base: 2, value: 2 },
              5: { base: 2, value: 2 },
              6: { base: 1, value: 1 },
            },
          },
        },
        { name: "Empower Spell", type: "feat", system: { subType: "feat" } },
        { name: "Maximize Spell", type: "feat", system: { subType: "feat" } },
        { name: "Heighten Spell", type: "feat", system: { subType: "feat" } },
        { name: "Power Attack", type: "feat", system: { subType: "feat" } },
        { name: "Weapon Focus (Longsword)", type: "feat", system: { subType: "feat" } },
        { name: "Combat Casting", type: "feat", system: { subType: "feat" } },
        { name: "Iron Will", type: "feat", system: { subType: "feat" } },
        { name: "Magical Lineage (Fireball)", type: "feat", system: { subType: "trait" } },
        { name: "Reactionary", type: "feat", system: { subType: "trait" } },
        {
          name: "+1 Longsword",
          type: "weapon",
          img: "systems/pf1-next/icons/items/weapons/longsword.png",
          system: {
            equipped: true,
            proficient: true,
            weaponSubtype: "1h",
            held: "1h",
            enh: 1,
            actions: {
              actSw00000000001: {
                _id: "actSw00000000001",
                name: "Slash",
                actionType: "mwak",
                attackName: "+1 Longsword",
                damage: { parts: [{ formula: "1d8 + 4", types: ["slashing"] }] },
                ability: { attack: "str", damage: "str" },
              },
            },
          },
        },
        {
          name: "Composite Longbow (+2)",
          type: "weapon",
          img: "systems/pf1-next/icons/items/weapons/orc-hornbow.png",
          system: {
            equipped: true,
            proficient: true,
            weaponSubtype: "ranged",
            held: "2h",
            actions: {
              actBow0000000001: {
                _id: "actBow0000000001",
                name: "Shoot",
                actionType: "rwak",
                damage: { parts: [{ formula: "1d8 + 2", types: ["piercing"] }] },
                range: { value: "110", units: "ft" },
                ability: { attack: "dex", damage: "str" },
              },
            },
          },
        },
        {
          name: "Mithral Chain Shirt",
          type: "equipment",
          system: { subType: "armor", equipped: true, armor: { value: 4, dex: 6, acp: 0 }, enh: 1 },
        },
        {
          name: "Cloak of Resistance +1",
          type: "equipment",
          system: {
            subType: "wondrous",
            equipped: true,
            changes: [{ _id: "cr1", formula: "1", target: "allSavingThrows", type: "resist" }],
          },
        },
        {
          name: "Pearl of Power (3rd)",
          type: "equipment",
          system: { subType: "wondrous", equipped: true, uses: { per: "day", value: 1, maxFormula: "1" } },
        },
        {
          name: "Metamagic Rod, Quicken, Lesser",
          type: "equipment",
          system: { subType: "wondrous", equipped: true, uses: { per: "day", value: 3, maxFormula: "3" } },
        },
        { name: "Potion of Cure Moderate Wounds", type: "consumable", system: { subType: "potion", quantity: 3 } },
        { name: "Wand of Mage Armor", type: "consumable", system: { subType: "wand", quantity: 1, uses: { value: 38, maxFormula: "50" } } },
        { name: "Rope, Hemp (50 ft.)", type: "loot", system: { quantity: 1, weight: { value: 10 } } },
        {
          name: "Haste",
          type: "buff",
          system: {
            active: true,
            level: 5,
            duration: { value: "5", units: "round" },
            changes: [{ _id: "hs1", formula: "1", target: "ac", type: "dodge" }],
          },
        },
        {
          name: "Bless",
          type: "buff",
          system: {
            active: true,
            level: 3,
            duration: { value: "3", units: "minute" },
            changes: [{ _id: "bl1", formula: "1", target: "attack", type: "morale" }],
          },
        },
        {
          name: "Mage Armor",
          type: "buff",
          system: { active: false, level: 4, duration: { value: "4", units: "hour" } },
        },
        {
          name: "Detect Magic",
          type: "spell",
          system: { level: 0, school: "div", profile: "primary", atWill: true, preparation: { value: 1, max: 1 } },
        },
        {
          name: "Shield",
          type: "spell",
          system: { level: 1, school: "abj", profile: "primary", preparation: { value: 2, max: 2 } },
        },
        {
          name: "Magic Missile",
          type: "spell",
          system: {
            level: 1,
            school: "evo",
            profile: "primary",
            preparation: { value: 1, max: 2 },
            actions: {
              actMm00000000001: {
                _id: "actMm00000000001",
                name: "Cast",
                actionType: "spellsave",
                damage: { parts: [{ formula: "3d4 + 3", types: ["force"] }] },
              },
            },
          },
        },
        {
          name: "Mirror Image",
          type: "spell",
          system: { level: 2, school: "ill", profile: "primary", preparation: { value: 1, max: 2 } },
        },
        {
          name: "Fireball",
          type: "spell",
          system: {
            level: 3,
            school: "evo",
            profile: "primary",
            preparation: { value: 1, max: 2 },
            actions: {
              actFb00000000001: {
                _id: "actFb00000000001",
                name: "Cast",
                actionType: "spellsave",
                damage: { parts: [{ formula: "7d6", types: ["fire"] }] },
                save: { type: "ref", description: "Reflex half" },
              },
            },
          },
        },
      ];

      const pc = await Actor.create({
        name: "Valerius Voss",
        type: "character",
        ownership: pcOwnership,
        flags: { "pf1-next": { migration: schemaVersion } },
        system: {
          abilities: {
            str: { value: 16 },
            dex: { value: 14 },
            con: { value: 14 },
            int: { value: 18 },
            wis: { value: 12 },
            cha: { value: 10 },
          },
          traits: { size: "med", languages: ["common", "elven", "draconic"] },
          details: {
            alignment: "ng",
            deity: "Nethys",
            notes: { value: "Eldritch Knight candidate. Preparing for the Runeforge expedition." },
          },
          attributes: {
            hp: { value: 42, max: 56 },
            speed: { land: { base: 30 } },
          },
        },
        items: pcItems,
      });
      if (pf1.migrations?.actor?.migrate) {
        await pf1.migrations.actor.migrate(pc, { marker: true });
      }
      await pc.update({
        "system.attributes.hp.offset": -14,
        "system.attributes.hp.nonlethal": 4,
        "system.attributes.conditions.shaken": false,
      });

      const npc = await Actor.create({
        name: "Redcap Marauder",
        type: "npc",
        flags: { "pf1-next": { migration: schemaVersion } },
        system: {
          abilities: {
            str: { value: 18 },
            dex: { value: 16 },
            con: { value: 16 },
            int: { value: 10 },
            wis: { value: 12 },
            cha: { value: 14 },
          },
          traits: { size: "sm", dr: { custom: "10/cold iron" } },
          attributes: { hp: { value: 52, max: 68 } },
          details: { cr: { base: 6 }, type: { value: "fey" } },
        },
        items: [
          ...(gobDoc ? [gobDoc] : []),
          {
            name: "Medium Scythe",
            type: "weapon",
            system: {
              equipped: true,
              proficient: true,
              weaponSubtype: "2h",
              held: "2h",
              actions: {
                actSc00000000001: {
                  _id: "actSc00000000001",
                  name: "Reap",
                  actionType: "mwak",
                  damage: { parts: [{ formula: "2d4 + 8", types: ["slashing"] }] },
                },
              },
            },
          },
          { name: "Iron Boots", type: "equipment", system: { subType: "wondrous", equipped: true } },
          { name: "Power Attack", type: "feat", system: { subType: "feat" } },
        ],
      });
      if (pf1.migrations?.actor?.migrate) {
        await pf1.migrations.actor.migrate(npc, { marker: true });
      }

      const ally = await Actor.create({
        name: "Sera Dawnblade",
        type: "character",
        ownership: pcOwnership,
        flags: { "pf1-next": { migration: schemaVersion } },
        system: {
          abilities: {
            str: { value: 14 },
            dex: { value: 18 },
            con: { value: 14 },
            int: { value: 12 },
            wis: { value: 14 },
            cha: { value: 14 },
          },
          attributes: { hp: { value: 39, max: 52 } },
        },
        items: [
          ...(ftrDoc ? [foundry.utils.deepClone(ftrDoc)] : []),
          { name: "Rapier +1", type: "weapon", system: { equipped: true, proficient: true, enh: 1 } },
        ],
      });
      await ally.update({ "system.attributes.hp.offset": -13 });

      const createdTokens = await canvas.scene.createEmbeddedDocuments("Token", [
        {
          name: "Valerius Voss",
          actorId: pc.id,
          x: 4 * gridPx,
          y: 4 * gridPx,
          disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY,
          sight: { enabled: true, range: 60 },
        },
        {
          name: "Sera Dawnblade",
          actorId: ally.id,
          x: 3 * gridPx,
          y: 5 * gridPx,
          disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY,
          sight: { enabled: true, range: 60 },
        },
        {
          name: "Redcap Marauder",
          actorId: npc.id,
          x: 5 * gridPx,
          y: 4 * gridPx,
          disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE,
          displayName: CONST.TOKEN_DISPLAY_MODES.OWNER,
        },
      ]);
      const pcTok = createdTokens.find((t) => t.actorId === pc.id) ?? createdTokens[0];
      const allyTok = createdTokens.find((t) => t.actorId === ally.id) ?? createdTokens[1];
      const npcTok = createdTokens.find((t) => t.actorId === npc.id) ?? createdTokens[2];

      const rhUi = pf1.applications.resourceHistoryUI;
      if (rhUi?.isRegistered) {
        const hpNow = pc.system.attributes.hp.value;
        await rhUi.record(pc, {
          label: "Scythe Crit Damage",
          actorUuid: pc.uuid,
          changes: [{ category: "hp", key: "hp.value", before: hpNow + 14, after: hpNow }],
        });
        await rhUi.record(pc, {
          label: "Cast Fireball (3rd Slot)",
          actorUuid: pc.uuid,
          changes: [{ category: "spell-slot", key: "primary.3", before: 2, after: 1 }],
        });
        await rhUi.record(pc, {
          label: "Drink Healing Potion",
          actorUuid: pc.uuid,
          changes: [{ category: "consumable", key: "potion.cmw", before: 4, after: 3 }],
        });
      }

      const sword = pc.items.find((i) => i.type === "weapon" && i.name.includes("Longsword"));
      const fireball = pc.items.find((i) => i.name === "Fireball");

      return {
        pcId: pc.id,
        pcUuid: pc.uuid,
        allyId: ally.id,
        npcId: npc.id,
        npcUuid: npc.uuid,
        pcTokenId: pcTok.id,
        allyTokenId: allyTok.id,
        npcTokenId: npcTok.id,
        swordId: sword?.id ?? null,
        fireballId: fireball?.id ?? null,
        builderWinKey: String(pc.uuid ?? pc.id).replaceAll(/[^a-zA-Z0-9_-]/g, "_"),
      };
    });

    let activeTheme = null;
    const ensureTheme = async (mode) => {
      if (!(activeTheme !== mode)) {
        return;
      }

      const res = await applyFoundryTheme(gm, mode);
      report.themeChanges.push(res);
      activeTheme = mode;
    };

    const record = async (label, selector, filename, {
      theme = "light",
      requiredSelectors = [],
      checkWindowBackdrop = true,
      checkNoVerticalScroll = false,
      fullViewport = false,
      pad = 12,
    } = {}) => {
      const shot = await captureWindowClip(page, opts.outDir, selector, filename, { pad, fullViewport });
      const audit = await auditSurface(page, selector, label, {
        theme,
        requiredSelectors,
        checkWindowBackdrop,
        checkNoVerticalScroll,
        minContrastMode: opts.minContrastMode,
      });
      const diff = handleBaseline(filename, shot.outPath, opts);
      report.captures.push({ label, theme, ...shot });
      report.audits.push(audit);
      report.diffs.push({ filename, ...diff });

      const tag = audit.failed || !diff.passed ? "FAIL" : "PASS";
      console.log(
        `[${tag}] ${filename} (${shot.width}x${shot.height}, ${Math.round(shot.bytes / 1024)}KB, ${theme}) `
        + `aa=${audit.aaFailureCount} ov=${audit.horizontalOverflowTotal} vov=${audit.verticalOverflowTotal} clip=${audit.clippedControlsTotal} `
        + `foot=${audit.footerClipFailureTotal} tbl=${audit.tableAlignFailureTotal} ts=${audit.textShadowFailureTotal} `
        + `alphaFail=${audit.backdropAlphaFailures.length} darkLum=${audit.darkLuminanceFailureTotal} `
        + `mono=${audit.monogramContrastFailures.length} leak=${audit.developerLeaks.length} `
        + `missReq=${audit.missingRequiredSelectors.length} bleed=${audit.headerBleedSamples.length} `
        + `img=${audit.brokenImages.length} diff=${diff.mode}:${diff.diffPct ?? "n/a"}%`,
      );
    };

    const openPcSheet = async (tab = "summary", theme = "light") => {
      await ensureTheme(theme);
      const actualId = await gm.eval(
        async ({ pcId, tab }) => {
          const pc = game.actors.get(pcId);
          await pc.sheet.render({ force: true });
          await new Promise((r) => setTimeout(r, 150));
          const el = pc.sheet.element;
          const tabBtn = el?.querySelector(`[data-tab="${tab}"]`);
          if (tabBtn) tabBtn.click();
          await new Promise((r) => setTimeout(r, 120));
          return el?.id || "";
        },
        { pcId: setup.pcId, tab },
      );
      const sel = actualId ? `#${actualId}` : ".pf1alt.sheet.actor";
      await centerAndFitWindow(page, sel, { maxW: 1120, maxH: 880 });
      return sel;
    };

    // Scene 01: AltCharacterSheetPF Summary (Light)
    await flushChatLog(gm);
    let sel = await openPcSheet("summary", "light");
    await record("01-alt-sheet-summary-light", sel, "01-alt-sheet-summary-light.png", {
      theme: "light",
      requiredSelectors: [sel, `${sel} .window-content`],
    });

    // Scene 02: AltCharacterSheetPF Summary (Dark)
    await flushChatLog(gm);
    sel = await openPcSheet("summary", "dark");
    await record("02-alt-sheet-summary-dark", sel, "02-alt-sheet-summary-dark.png", {
      theme: "dark",
      requiredSelectors: [sel, `${sel} .window-content`],
    });

    // Scene 03: AltCharacterSheetPF Combat (Light)
    await flushChatLog(gm);
    sel = await openPcSheet("combat", "light");
    await record("03-alt-sheet-combat-light", sel, "03-alt-sheet-combat-light.png", {
      theme: "light",
      requiredSelectors: [sel, `${sel} .window-content`],
    });

    // Scene 04: AltCharacterSheetPF Spells (Dark) — Cast + Metamagic visible
    await flushChatLog(gm);
    sel = await openPcSheet("spells", "dark");
    await record("04-alt-sheet-spells-dark", sel, "04-alt-sheet-spells-dark.png", {
      theme: "dark",
      requiredSelectors: [
        sel,
        `${sel} [data-action="useItem"]`,
        `${sel} [data-action="openMetamagic"]`,
      ],
    });
    await closeAllWindowsExcept(page);

    // Scene 05: AltNPCSheetPF (Dark) with working Subsystems button
    await flushChatLog(gm);
    await ensureTheme("dark");
    const npcSel = await gm.eval(async ({ npcId }) => {
      const npc = game.actors.get(npcId);
      const AltNpc = pf1.applications.actor.AltNPCSheetPF;
      const sheet = AltNpc ? new AltNpc({ document: npc }) : npc.sheet;
      await sheet.render({ force: true });
      await new Promise((r) => setTimeout(r, 200));
      return sheet.element?.id ? `#${sheet.element.id}` : ".pf1alt.sheet.npc";
    }, setup);
    await centerAndFitWindow(page, npcSel, { maxW: 1020, maxH: 860 });
    await record("05-alt-npc-sheet-dark", npcSel, "05-alt-npc-sheet-dark.png", {
      theme: "dark",
      requiredSelectors: [npcSel, `${npcSel} [data-action="openSubsystemsHub"]`],
    });
    await closeAllWindowsExcept(page);

    // Scenes 06-08b: AltBuilderAppPF
    const builderSel = `#pf1alt-character-builder-${setup.builderWinKey}`;
    await flushChatLog(gm);
    await ensureTheme("light");
    await gm.eval(async ({ pcId }) => {
      const pc = game.actors.get(pcId);
      await pc.sheet.render({ force: true });
      await new Promise((r) => setTimeout(r, 120));
      pc.sheet.element?.querySelector('[data-action="openBuilder"]')?.click();
    }, setup);
    await page.waitForSelector(`${builderSel} .pf1-next-character-builder`, { timeout: 12000 });
    await new Promise((r) => setTimeout(r, 250));
    await gm.eval(async ({ pcId }) => {
      const pc = game.actors.get(pcId);
      if (pc?.sheet?.rendered) await pc.sheet.close({ animate: false });
    }, setup);

    // Scene 06: Builder Step 1 Core (Light) — zero vertical scroll
    await centerAndFitWindow(page, builderSel, { maxW: 1120, maxH: 880 });
    await record("06-builder-step1-light", builderSel, "06-builder-step1-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [builderSel, `${builderSel} .pf1-next-character-builder`],
    });

    // Scene 06b: Builder Step 1 Alternate Racial Traits sub-tab (Dark) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("dark");
    await page.click(`${builderSel} [data-action="setBuilderSubTab"][data-group="step1"][data-subtab="arts"]`);
    await new Promise((r) => setTimeout(r, 180));
    await centerAndFitWindow(page, builderSel, { maxW: 1120, maxH: 880 });
    await record("06b-builder-step1-arts-dark", builderSel, "06b-builder-step1-arts-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [builderSel, `${builderSel} [data-section="alternate-racial-traits"]`],
    });

    // Scene 07: Builder Step 2 Classes & Archetypes (Dark) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("dark");
    await page.click(`${builderSel} [data-action="setBuilderStep"][data-step="class-archetypes"]`);
    await page.waitForSelector(`${builderSel} [data-action="toggleFractionalBaseBonuses"]`, { timeout: 10000 });
    await page.click(`${builderSel} [data-action="toggleFractionalBaseBonuses"]`);
    await new Promise((r) => setTimeout(r, 200));
    // Add Eldritch Knight via Prestige sub-tab then return to Archetypes tab so Step 5 still shows Eldritch Knight chip & Step 2 shows Archetypes cleanly
    await page.click(`${builderSel} [data-action="setBuilderSubTab"][data-group="step2"][data-subtab="prestige"]`);
    await new Promise((r) => setTimeout(r, 180));
    await gm.eval(({ sel }) => {
      const buttons = Array.from(document.querySelectorAll(`${sel} [data-action="setPrestigeClassLevel"][data-delta="1"]`));
      const ek = buttons.find((b) => /eldritch|arcane|mystic/i.test(b.dataset.prestigeId || b.getAttribute("aria-label") || ""));
      if (ek) ek.click();
    }, { sel: builderSel });
    await new Promise((r) => setTimeout(r, 220));
    await page.click(`${builderSel} [data-action="setBuilderSubTab"][data-group="step2"][data-subtab="archetypes"]`);
    await new Promise((r) => setTimeout(r, 180));
    await centerAndFitWindow(page, builderSel, { maxW: 1120, maxH: 880 });
    await record("07-builder-step2-dark", builderSel, "07-builder-step2-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [builderSel, `${builderSel} [data-action="toggleFractionalBaseBonuses"]`],
    });

    // Scene 07b: Builder Step 3 All 35 Skills 3-Column Grid (Dark) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("dark");
    await page.click(`${builderSel} [data-action="setBuilderStep"][data-step="abilities-skills"]`);
    await new Promise((r) => setTimeout(r, 180));
    await page.click(`${builderSel} [data-action="setBuilderSubTab"][data-group="step3"][data-subtab="skills"]`);
    await new Promise((r) => setTimeout(r, 180));
    await centerAndFitWindow(page, builderSel, { maxW: 1120, maxH: 880 });
    await record("07b-builder-step3-skills-dark", builderSel, "07b-builder-step3-skills-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [builderSel, `${builderSel} [data-section="skills"]`],
    });

    // Scene 08a: Builder Step 4 Feats & Choices (Light) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("light");
    await page.click(`${builderSel} [data-action="setBuilderStep"][data-step="feats-choices"]`);
    await new Promise((r) => setTimeout(r, 250));
    await centerAndFitWindow(page, builderSel, { maxW: 1120, maxH: 880 });
    await record("08a-builder-step4-light", builderSel, "08a-builder-step4-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [builderSel],
    });

    // Scene 08b: Builder Step 5 Guardrails & Features (Dark) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("dark");
    await page.click(`${builderSel} [data-action="setBuilderStep"][data-step="spells-summary"]`);
    await page.waitForSelector(`${builderSel} [data-section="summary-option-chips"]`, { timeout: 10000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 220));
    await centerAndFitWindow(page, builderSel, { maxW: 1120, maxH: 880 });
    await record("08b-builder-step5-dark", builderSel, "08b-builder-step5-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [builderSel],
    });

    // Scene 08c: Builder Step 5 Spellbook sub-tab (Dark) — zero vertical scroll
    const spellTabBtn = await page.$(`${builderSel} [data-action="setBuilderSubTab"][data-group="step5"][data-subtab="spells"]`);
    if (spellTabBtn) {
      await spellTabBtn.click();
      await new Promise((r) => setTimeout(r, 200));
      await centerAndFitWindow(page, builderSel, { maxW: 1120, maxH: 880 });
      await record("08c-builder-step5-spells-dark", builderSel, "08c-builder-step5-spells-dark.png", {
        theme: "dark",
        checkNoVerticalScroll: true,
        requiredSelectors: [builderSel, `${builderSel} [data-section="spell-picker"]`],
      });
    }
    await closeAllWindowsExcept(page);

    // Scenes 09-12: AltSubsystemsHubAppPF (natural 960px width, zero vertical scroll)
    const hubSel = `#pf1-next-subsystems-hub-${setup.pcId}`;
    await flushChatLog(gm);
    await ensureTheme("light");
    await gm.eval(async ({ pcId }) => {
      const pc = game.actors.get(pcId);
      pf1.applications.subsystemsHubUI.open(pc);
    }, setup);
    await page.waitForSelector(`${hubSel} .pf1-subsystems-shell`, { timeout: 10000 });
    await page.click(`${hubSel} [data-action="toggleShowAllTabs"][data-show-all-tabs="true"]`);
    await page.waitForSelector(`${hubSel} [data-action="switchSubsystemTab"][data-tab="loot"]`, { timeout: 10000 });

    // Scene 09: Companions (Light)
    await page.click(`${hubSel} [data-action="switchSubsystemTab"][data-tab="companions"]`);
    await page.waitForSelector(`${hubSel} .pf1-subsystems-grid`, { timeout: 5000 });
    await centerAndFitWindow(page, hubSel, { maxW: 1040, maxH: 840 });
    await record("09-subsystems-companions-light", hubSel, "09-subsystems-companions-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [hubSel, `${hubSel} .pf1-subsystems-grid`],
    });

    // Scene 10: Occult (Dark)
    await flushChatLog(gm);
    await ensureTheme("dark");
    await page.click(`${hubSel} [data-action="switchSubsystemTab"][data-tab="occult"]`);
    await page.waitForSelector(`${hubSel} .pf1-subsystems-grid`, { timeout: 5000 });
    await centerAndFitWindow(page, hubSel, { maxW: 1040, maxH: 840 });
    await record("10-subsystems-occult-dark", hubSel, "10-subsystems-occult-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [hubSel, `${hubSel} .pf1-subsystems-grid`],
    });

    // Scene 11: Mythic & Tech (Light)
    await flushChatLog(gm);
    await ensureTheme("light");
    await page.click(`${hubSel} [data-action="switchSubsystemTab"][data-tab="mythic-tech"]`);
    await page.waitForSelector(`${hubSel} .pf1-subsystems-grid`, { timeout: 5000 });
    await centerAndFitWindow(page, hubSel, { maxW: 1040, maxH: 840 });
    await record("11-subsystems-mythic-tech-light", hubSel, "11-subsystems-mythic-tech-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [hubSel, `${hubSel} .pf1-subsystems-grid`],
    });

    // Scene 12: UE Loot (GM) with rolled result (Dark)
    await flushChatLog(gm);
    await ensureTheme("dark");
    await page.click(`${hubSel} [data-action="switchSubsystemTab"][data-tab="loot"]`);
    await page.waitForSelector(`${hubSel} .pf1-subsystems-loot-panel`, { timeout: 10000 });
    await new Promise((r) => setTimeout(r, 200));
    const lootBtn = await page.$(`${hubSel} [data-action="rollUeLootTable"]`);
    if (lootBtn) {
      await lootBtn.click();
      await new Promise((r) => setTimeout(r, 350));
    }
    await centerAndFitWindow(page, hubSel, { maxW: 1040, maxH: 860 });
    await record("12-subsystems-loot-gm-dark", hubSel, "12-subsystems-loot-gm-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [hubSel, `${hubSel} .pf1-subsystems-loot-panel`],
    });
    await closeAllWindowsExcept(page);
    await flushChatLog(gm);

    // Scene 13: Build Inspector Benchmarks (Dark) — zero vertical scroll
    await ensureTheme("dark");
    const inspSel = await gm.eval(async ({ pcId }) => {
      const pc = game.actors.get(pcId);
      if (!pc.sheet?.rendered) await pc.sheet.render({ force: true });
      await new Promise((r) => setTimeout(r, 100));
      const btn = pc.sheet.element?.querySelector('[data-action="openBuildInspector"], [data-action="openInspector"]');
      if (btn) {
        btn.click();
        await new Promise((r) => setTimeout(r, 250));
        await pc.sheet.close({ animate: false });
      }
      const win = document.querySelector('[id*="inspector"], .pf1alt-inspector-window');
      return win?.id ? `#${win.id}` : ".pf1alt-inspector-window";
    }, setup);
    await centerAndFitWindow(page, inspSel, { maxW: 960, maxH: 860 });
    await record("13-build-inspector-dark", inspSel, "13-build-inspector-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [inspSel],
    });

    // Scene 13b: Build Inspector Stacking & Errata tab (Dark) — zero vertical scroll
    await page.click(`${inspSel} [data-action="switchInspectorTab"][data-tab="stacking"]`);
    await new Promise((r) => setTimeout(r, 180));
    await centerAndFitWindow(page, inspSel, { maxW: 960, maxH: 860 });
    await record("13b-build-inspector-stacking-dark", inspSel, "13b-build-inspector-stacking-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [inspSel, `${inspSel} [data-section="stacking-audit"]`],
    });
    await closeAllWindowsExcept(page);

    // Scene 14: Resource History Drawer (Light) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("light");
    const rhSel = await gm.eval(async ({ pcId }) => {
      const pc = game.actors.get(pcId);
      const app = pf1.applications.resourceHistoryUI.open(pc);
      await new Promise((r) => setTimeout(r, 250));
      return app?.element?.id ? `#${app.element.id}` : ".pf1-next-resource-history";
    }, setup);
    await centerAndFitWindow(page, rhSel, { maxW: 820, maxH: 820 });
    await record("14-resource-history-light", rhSel, "14-resource-history-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [rhSel],
    });
    await closeAllWindowsExcept(page);

    // Scene 15: Polymorph & Wild Shape Manager (Dark) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("dark");
    const polySel = await gm.eval(async ({ pcId }) => {
      const pc = game.actors.get(pcId);
      const app = pf1.applications.polymorphUI.open(pc);
      await new Promise((r) => setTimeout(r, 250));
      if (app?.applySelectedForm) {
        await app.applySelectedForm("beast-shape-2-tiger").catch(() => {});
        await new Promise((r) => setTimeout(r, 250));
      }
      return `#pf1-next-polymorph-manager-${pcId}`;
    }, setup);
    await centerAndFitWindow(page, polySel, { maxW: 1040, maxH: 860 });
    await record("15-polymorph-manager-dark", polySel, "15-polymorph-manager-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [polySel],
    });

    // Scene 15b: AltCharacterSheetPF Summary (Dark) while polymorphed — audits Combined Full Natural Attack routine contrast & wrapping
    const polySheetSel = await openPcSheet("summary", "dark");
    await record("15b-alt-sheet-natural-routine-dark", polySheetSel, "15b-alt-sheet-natural-routine-dark.png", {
      theme: "dark",
      requiredSelectors: [
        polySheetSel,
        `${polySheetSel} .pf1-next-combined-routine-bar`,
        `${polySheetSel} .pf1-next-combined-routine-btn`,
        `${polySheetSel} .pf1-next-combined-routine-label`,
        `${polySheetSel} .pf1-next-combined-routine-preview`,
      ],
    });

    await gm.eval(async ({ pcId }) => {
      const app = foundry?.applications?.instances?.get?.(`pf1-next-polymorph-manager-${pcId}`);
      if (app?.revertCurrentForm) await app.revertCurrentForm().catch(() => {});
      pf1.applications.polymorphUI.close(game.actors.get(pcId));
    }, setup);
    await closeAllWindowsExcept(page);

    // Scene 16: Populated Party Monitor Dock (Dark) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("dark");
    const pmSel = "#pf1-next-party-monitor";
    await gm.eval(async () => {
      const app = pf1.applications.partyMonitorUI.open();
      await new Promise((r) => setTimeout(r, 250));
      if (app?.switchTab) await app.switchTab("party");
      await new Promise((r) => setTimeout(r, 200));
    });
    await centerAndFitWindow(page, pmSel, { maxW: 980, maxH: 860 });
    await record("16-party-monitor-dark", pmSel, "16-party-monitor-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [pmSel],
    });
    await closeAllWindowsExcept(page);

    // Scene 17: AltAttackDialogPF (Light) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("light");
    const atkSel = await gm.eval(async ({ pcId, swordId }) => {
      const pc = game.actors.get(pcId);
      const dlg = new pf1.applications.actor.AltAttackDialogPF({
        actor: pc,
        strikeId: swordId,
        mode: "full",
      });
      await dlg.render({ force: true });
      await new Promise((r) => setTimeout(r, 250));
      return dlg.element?.id ? `#${dlg.element.id}` : ".pf1alt-attack-dialog";
    }, setup);
    await centerAndFitWindow(page, atkSel, { maxW: 860, maxH: 840 });
    await record("17-attack-dialog-light", atkSel, "17-attack-dialog-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [atkSel],
    });
    await closeAllWindowsExcept(page);

    // Scene 18: Metamagic Spell Drawer (Dark) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("dark");
    const mmSel = await gm.eval(async ({ pcId, fireballId }) => {
      const pc = game.actors.get(pcId);
      const fb = pc.items.get(fireballId);
      const mm = new pf1.applications.actor.AltMetamagicAppPF(pc, fb);
      await mm.render({ force: true });
      await new Promise((r) => setTimeout(r, 200));
      const empBtn = mm.element?.querySelector('[data-action="toggleMetamagic"][data-metamagic="empower spell"], [data-action="toggleMetamagic"][data-metamagic="empower"]');
      if (empBtn) {
        empBtn.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      return mm.element?.id ? `#${mm.element.id}` : ".pf1alt-metamagic-window";
    }, setup);
    await centerAndFitWindow(page, mmSel, { maxW: 900, maxH: 840 });
    await record("18-metamagic-drawer-dark", mmSel, "18-metamagic-drawer-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [mmSel],
    });
    await closeAllWindowsExcept(page);

    // Scene 19: World Migration Workbench (Light) — zero vertical scroll
    await flushChatLog(gm);
    await ensureTheme("light");
    const mwSel = "#pf1-next-migration-workbench";
    await gm.eval(async () => {
      const app = pf1.applications.migrationWorkbenchUI.open();
      await new Promise((r) => setTimeout(r, 250));
      if (app?.loadExportObject) {
        await app.loadExportObject({
          _id: "legacy-actor-001",
          name: "Legacy Imported Wizard",
          type: "character",
          system: {
            abilities: { str: { value: 10 }, dex: { value: 14 }, con: { value: 12 }, int: { value: 18 }, wis: { value: 12 }, cha: { value: 10 } },
          },
          items: [
            {
              _id: "itmLegacy1",
              name: "Cloak of Resistance +2",
              type: "equipment",
              system: { equipped: true, changes: [{ _id: "c1", formula: "2", target: "allSavingThrows", type: "resist" }] },
            },
          ],
          flags: { pf1: { customNote: "migrated-audit-sample" } },
        }).catch(() => {});
        await new Promise((r) => setTimeout(r, 200));
      }
    });
    await centerAndFitWindow(page, mwSel, { maxW: 1040, maxH: 860 });
    await record("19-migration-workbench-light", mwSel, "19-migration-workbench-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [mwSel],
    });
    await closeAllWindowsExcept(page);

    // Scene 20: Live Combat Tracker + Turn-Start Strip + Real Attack/Damage Chat Card (Dark)
    await flushChatLog(gm);
    await ensureTheme("dark");
    await gm.eval(async ({ pcId, allyId, npcId, pcTokenId, allyTokenId, npcTokenId, swordId }) => {
      const pc = game.actors.get(pcId);
      // Seed bleed + active concentration so Turn-Start Strip is guaranteed rich & live
      await pc.setFlag("pf1-next", "bleedAmount", 2);
      await pc.setFlag("pf1-next", "concentration", { active: true, spellName: "Detect Magic", id: "detect-magic-conc" });
      await pc.update({ "system.attributes.conditions.bleed": true });

      const combat = await Combat.create({ scene: canvas.scene.id, active: true });
      const created = await combat.createEmbeddedDocuments("Combatant", [
        { tokenId: pcTokenId, actorId: pcId, initiative: 19 },
        { tokenId: npcTokenId, actorId: npcId, initiative: 14 },
        { tokenId: allyTokenId, actorId: allyId, initiative: 11 },
      ]);
      const pcCombatant = created.find((c) => c.actorId === pcId);
      await combat.startCombat();
      const pcTurnIdx = combat.turns.findIndex((t) => t.id === pcCombatant?.id);
      await combat.update({ round: 2, turn: Math.max(0, pcTurnIdx) });

      // Wait for live `.pf1-next-turn-strip`
      for (let i = 0; i < 20; i += 1) {
        if (document.querySelector(".pf1-next-turn-strip")) break;
        await new Promise((r) => setTimeout(r, 80));
      }

      // Target the Redcap Marauder and resolve a REAL PF1e-Next Attack/Damage chat card
      const npcTok = canvas.tokens.get(npcTokenId);
      if (npcTok && typeof npcTok.setTarget === "function") {
        npcTok.setTarget(true, { user: game.user, releaseOthers: true, groupSelection: false });
      }
      const atkDlg = new pf1.applications.actor.AltAttackDialogPF({
        actor: pc,
        strikeId: swordId,
        mode: "single",
      });
      await atkDlg.render({ force: true });
      await new Promise((r) => setTimeout(r, 180));
      const rollBtn = atkDlg.element?.querySelector('[data-action="confirmAttack"], [data-action="rollAttack"], .pf1alt-atk-confirm');
      if (rollBtn) {
        rollBtn.click();
        await new Promise((r) => setTimeout(r, 600));
      }
      if (atkDlg.rendered) await atkDlg.close({ animate: false });

      if (ui.combat) {
        try {
          ui.combat.renderPopout();
        }
        catch {
          /* noop */
        }
      }
      if (ui.sidebar) {
        try {
          if (typeof ui.sidebar.expand === "function") await ui.sidebar.expand();
          if (typeof ui.sidebar.changeTab === "function") ui.sidebar.changeTab("chat", "primary");
        }
        catch { /* noop */ }
      }
      const sbEl = document.getElementById("sidebar");
      if (sbEl) sbEl.classList.remove("collapsed");
      const sbToggle = document.querySelector("#sidebar-tabs [data-tab='chat']");
      if (sbToggle) sbToggle.click();
      await new Promise((r) => setTimeout(r, 400));

      const combatPop = document.querySelector("#combat-popout");
      if (combatPop) {
        combatPop.style.left = "720px";
        combatPop.style.top = "128px";
        combatPop.style.width = "340px";
        combatPop.style.zIndex = "450";
      }
    }, setup);
    await dismissNotificationsAndToasts(page);
    await waitFrames(page, 4);

    const shot20 = await captureWindowClip(page, opts.outDir, "#sidebar", "20-combat-hud-chat-dark.png", { fullViewport: true });
    const req20 = [
      ".pf1-next-turn-strip",
      "#combat-popout",
      "#combat-popout .pf1-next-tracker-pill",
      "#chat .chat-log .chat-message article.pf1-next-card",
    ];
    const audit20Sidebar = await auditSurface(page, "#sidebar", "20-combat-hud-chat-dark(sidebar-chat)", {
      theme: "dark",
      requiredSelectors: req20,
      checkWindowBackdrop: false,
      minContrastMode: opts.minContrastMode,
    });
    const audit20Combat = await auditSurface(page, "#combat-popout", "20-combat-hud-chat-dark(combat-popout)", {
      theme: "dark",
      requiredSelectors: ["#combat-popout .pf1-next-tracker-pill"],
      checkWindowBackdrop: true,
      minContrastMode: opts.minContrastMode,
    });
    const audit20Strip = await auditSurface(page, ".pf1-next-turn-strip", "20-combat-hud-chat-dark(turn-start-strip)", {
      theme: "dark",
      requiredSelectors: [".pf1-next-turn-strip"],
      checkWindowBackdrop: false,
      minContrastMode: opts.minContrastMode,
    });
    const diff20 = handleBaseline("20-combat-hud-chat-dark.png", shot20.outPath, opts);
    report.captures.push({ label: "20-combat-hud-chat-dark", theme: "dark", ...shot20 });
    report.audits.push(audit20Sidebar, audit20Combat, audit20Strip);
    report.diffs.push({ filename: "20-combat-hud-chat-dark.png", ...diff20 });
    const failed20 = audit20Sidebar.failed || audit20Combat.failed || audit20Strip.failed || !diff20.passed;
    console.log(
      `[${failed20 ? "FAIL" : "PASS"}] 20-combat-hud-chat-dark.png (${shot20.width}x${shot20.height}, ${Math.round(shot20.bytes / 1024)}KB, dark) `
      + `strip=${audit20Strip.found} chatAA=${audit20Sidebar.aaFailureCount} combatAA=${audit20Combat.aaFailureCount} `
      + `stripAA=${audit20Strip.aaFailureCount} darkLum=${audit20Sidebar.darkLuminanceFailureTotal} `
      + `missReq=${audit20Sidebar.missingRequiredSelectors.length} diff=${diff20.mode}:${diff20.diffPct ?? "n/a"}%`,
    );

    await closeAllWindowsExcept(page);

    // Scene 21: Illusion / Disbelief Tracker (Light)
    await flushChatLog(gm);
    await ensureTheme("light");
    const dtSel = await gm.eval(async ({ pcId, allyId, npcId }) => {
      const markerId = "fig-wall-01";
      const managerState = {
        round: 2,
        contingencies: {},
        markers: {
          [markerId]: {
            id: markerId,
            spellKey: "major_image",
            spellUuid: "Compendium.pf1-next.spells.Item.majorImage",
            spellName: "Major Image (Stone Wall)",
            spellLevel: 3,
            effectiveSlotLevel: 3,
            subschool: "figment",
            casterId: pcId,
            casterName: "Valerius Voss",
            casterUserId: game.user.id,
            casterLevel: 7,
            dc: 18,
            status: "active",
            mindBlankProtected: false,
            isFleeting: true,
            canSwiftDismiss: true,
            dismissActionCost: "swift",
            requiresConcentration: true,
            concentrationActive: true,
            actionCost: "standard",
            usesEffortlessTrickery: false,
            maintainedThisRound: true,
            roundsMaintained: 2,
            baseDurationRounds: null,
            effectiveDurationRounds: null,
            remainingDurationRounds: 3,
            awaitingTrigger: false,
            durationHalvedByFleeting: false,
            lingerRounds: 3,
            extendedIllusionsBonusRounds: 0,
            extendedIllusionsPermanentEligible: false,
            lingerRemainingRounds: 0,
            linkedEffectIds: [],
            shadowMagic: null,
            metamagicResolution: null,
            observers: {
              [npcId]: {
                observerId: npcId,
                name: "Redcap Marauder",
                ownerUserIds: [],
                willSaveBonus: 6,
                beliefState: "interacted",
                hasTrueSeeing: false,
                trueSeeingRangeFt: 120,
                distanceFt: 20,
                trueSeeingPierced: false,
                trueSeeingBlockedByMindBlank: false,
                disbeliefAttempted: true,
                informedByDisbeliever: false,
                lastWillRoll: { natural: 8, bonus: 6, total: 14, dc: 18, passed: false, autoResult: null },
                opacity: 1,
                realityMultiplier: 1,
                realityPercent: 100,
                shadowAnalytics: null,
              },
              [allyId]: {
                observerId: allyId,
                name: "Sera Dawnblade",
                ownerUserIds: [],
                willSaveBonus: 5,
                beliefState: "disbelieved",
                hasTrueSeeing: false,
                trueSeeingRangeFt: 120,
                distanceFt: 15,
                trueSeeingPierced: false,
                trueSeeingBlockedByMindBlank: false,
                disbeliefAttempted: true,
                informedByDisbeliever: true,
                lastWillRoll: { natural: 15, bonus: 5, total: 20, dc: 18, passed: true, autoResult: null },
                opacity: 0.3,
                realityMultiplier: 0,
                realityPercent: 0,
                shadowAnalytics: null,
              },
            },
            checkEnricherCommand: "@Check[type:will|dc:18]{Disbelieve Major Image}",
            originalBookVerified: false,
          },
        },
      };
      const dt = new pf1.applications.actor.AltDisbeliefTrackerAppPF(markerId, managerState, { isGm: true });
      await dt.render({ force: true });
      await new Promise((r) => setTimeout(r, 250));
      return dt.element?.id ? `#${dt.element.id}` : ".pf1alt-disbelief-window";
    }, setup);
    await centerAndFitWindow(page, dtSel, { maxW: 600, maxH: 820 });
    await record("21-disbelief-tracker-light", dtSel, "21-disbelief-tracker-light.png", {
      theme: "light",
      checkNoVerticalScroll: true,
      requiredSelectors: [dtSel],
    });
    await closeAllWindowsExcept(page);

    // Scene 22: Smart Rest Dialog (Dark)
    await flushChatLog(gm);
    await ensureTheme("dark");
    const restSel = await gm.eval(async ({ pcId }) => {
      const pc = game.actors.get(pcId);
      const restDlg = new pf1.applications.actor.ActorRestDialog({ document: pc });
      await restDlg.render({ force: true });
      await new Promise((r) => setTimeout(r, 250));
      return restDlg.element?.id ? `#${restDlg.element.id}` : ".actor-rest";
    }, setup);
    await centerAndFitWindow(page, restSel, { maxW: 720, maxH: 820 });
    await record("22-smart-rest-dialog-dark", restSel, "22-smart-rest-dialog-dark.png", {
      theme: "dark",
      checkNoVerticalScroll: true,
      requiredSelectors: [restSel],
    });
    await closeAllWindowsExcept(page);

    const errs = gm.getErrors();
    report.consoleErrors = errs.consoleErrors;
    report.pageErrors = errs.pageErrors;

    // Aggregate summary strictly — zero silent drops
    const s = report.summary;
    s.scenesCaptured = report.captures.length;
    s.surfacesAudited = report.audits.length;
    for (const a of report.audits) {
      if (a.failed) s.surfacesFailed += 1;
      s.aaFailureCount += a.aaFailureCount;
      s.horizontalOverflowTotal += a.horizontalOverflowTotal;
      s.verticalOverflowTotal += a.verticalOverflowTotal ?? 0;
      s.clippedControlsTotal += a.clippedControlsTotal;
      s.footerClipFailureTotal += a.footerClipFailureTotal;
      s.tableAlignFailureTotal += a.tableAlignFailureTotal;
      s.textShadowFailureTotal += a.textShadowFailureTotal;
      s.backdropAlphaFailureTotal += a.backdropAlphaFailures.length;
      s.darkLuminanceFailureTotal += a.darkLuminanceFailureTotal;
      s.monogramContrastFailureTotal += a.monogramContrastFailures.length;
      s.developerLeakTotal += a.developerLeaks.length;
      s.missingRequiredSelectorTotal += a.missingRequiredSelectors.length;
      s.headerBleedTotal += a.headerBleedSamples.length;
      s.brokenImageTotal += a.brokenImages.length;
    }
    s.diffFailureTotal = report.diffs.filter((d) => !d.passed).length;
    s.runtimeErrorTotal = report.consoleErrors.length + report.pageErrors.length;
    s.passed = (
      s.scenesCaptured >= 28
      && s.surfacesFailed === 0
      && s.aaFailureCount === 0
      && s.horizontalOverflowTotal === 0
      && s.verticalOverflowTotal === 0
      && s.clippedControlsTotal === 0
      && s.footerClipFailureTotal === 0
      && s.tableAlignFailureTotal === 0
      && s.textShadowFailureTotal === 0
      && s.backdropAlphaFailureTotal === 0
      && s.darkLuminanceFailureTotal === 0
      && s.monogramContrastFailureTotal === 0
      && s.developerLeakTotal === 0
      && s.missingRequiredSelectorTotal === 0
      && s.headerBleedTotal === 0
      && s.brokenImageTotal === 0
      && s.diffFailureTotal === 0
      && s.runtimeErrorTotal === 0
    );

    const reportPath = path.join(opts.outDir, "visual_audit_report.json");
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(`\nSaved visual audit report to ${reportPath}`);
    console.log("Summary:", JSON.stringify(s));

    if (!s.passed) {
      process.exitCode = 1;
    }
  }
  finally {
    await harness.close();
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exitCode = 1;
});
