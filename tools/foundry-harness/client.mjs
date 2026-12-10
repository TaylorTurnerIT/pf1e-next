/**
 * Direct Foundry VTT v14 Live Interaction Client for PF1e-Next.
 *
 * Launches an isolated headless Foundry VTT v14 server on a dedicated port + `--dataPath`,
 * drives real browser sessions (simultaneous GM + Player contexts) using `playwright-core`
 * pointed at the locally cached Chromium binary (`~/Library/Caches/ms-playwright/chromium-1255`),
 * captures all runtime errors/notifications, and provides direct `game`/`canvas`/`pf1`/`pf1eNext`
 * evaluation plus DOM/sheet/scene helpers.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import {
  cleanupHarnessShard,
  FOUNDRY_APP_DIR,
  HARNESS_GM_ID,
  HARNESS_PLAYER_ID,
  seedHarnessShard,
} from "./seed-world.mjs";

/**
 * Locate the cached Playwright Chromium binary on this machine (no network download).
 *
 * @returns {string}
 */
export function resolveChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const cacheDir = path.join(os.homedir(), "Library/Caches/ms-playwright");
  const preferred = [
    path.join(cacheDir, "chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    path.join(cacheDir, "chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell"),
  ];
  for (const bin of preferred) {
    if (fs.existsSync(bin)) return bin;
  }
  if (fs.existsSync(cacheDir)) {
    const entries = fs.readdirSync(cacheDir).sort((a, b) => b.localeCompare(a));
    for (const entry of entries) {
      if (entry.startsWith("chromium-")) {
        const candidate = path.join(cacheDir, entry, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
        if (fs.existsSync(candidate)) return candidate;
      }
      if (entry.startsWith("chromium_headless_shell-")) {
        const candidate = path.join(cacheDir, entry, "chrome-headless-shell-mac-arm64/chrome-headless-shell");
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  throw new Error(`No cached Chromium binary found under ${cacheDir}. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.`);
}

async function waitForFoundryReady(port, worldId, timeoutMs = 45000, serverExitRef = null) {
  const exitState = serverExitRef ?? { exited: false, output: "" };
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/api/status`;
  while (Date.now() < deadline) {
    if (exitState.exited) {
      throw new Error(`Foundry server exited before becoming ready:\n${exitState.output}`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) {
        const status = await res.json();
        if (status?.active === true && status?.world === worldId) {
          return status;
        }
      }
    }
    catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Foundry VTT on port ${port} (world=${worldId}).\n${serverExitRef.output}`);
}

export class FoundrySessionClient {
  /**
   * @param {{ role: "gm" | "player", userId: string, context: import("playwright-core").BrowserContext, page: import("playwright-core").Page, baseUrl: string }} opts
   */
  constructor({ role, userId, context, page, baseUrl }) {
    this.role = role;
    this.userId = userId;
    this.context = context;
    this.page = page;
    this.baseUrl = baseUrl;
    /** @type {Array<{ type: string, text: string }>} */
    this.consoleErrors = [];
    /** @type {Array<string>} */
    this.pageErrors = [];

    page.on("pageerror", (err) => {
      this.pageErrors.push(err?.stack || err?.message || String(err));
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        this.consoleErrors.push({ type: "error", text: msg.text() });
      }
    });
  }

  /**
   * Execute a function inside the live Foundry client page.
   *
   * @template T, A
   * @param {(arg: A) => T | Promise<T>} fn
   * @param {A} [arg]
   * @returns {Promise<T>}
   */
  async eval(fn, arg) {
    return this.page.evaluate(fn, arg);
  }

  /** Clear recorded console/page errors and in-page notification log. */
  async clearLogs() {
    this.consoleErrors.length = 0;
    this.pageErrors.length = 0;
    await this.page.evaluate(() => {
      globalThis.__pf1HarnessNotifications = [];
    });
  }

  /** Return all captured runtime errors (filtering benign missing-favicon noise). */
  getErrors() {
    const filteredConsole = this.consoleErrors.filter(
      (e) => !/favicon\.ico/i.test(e.text) && !/Failed to load resource: the server responded with a status of 404.*favicon/i.test(e.text),
    );
    return {
      pageErrors: [...this.pageErrors],
      consoleErrors: filteredConsole,
      total: this.pageErrors.length + filteredConsole.length,
    };
  }

  /** Return captured `ui.notifications` entries (`{ level, message }`). */
  async getNotifications() {
    return this.page.evaluate(() => [...(globalThis.__pf1HarnessNotifications ?? [])]);
  }

  /**
   * Reset active arena scene, delete combats, chat messages, and actors (GM only).
   */
  async resetArena() {
    return this.page.evaluate(async () => {
      const scene = game.scenes.active;
      if (scene) {
        const tokenIds = scene.tokens.map((t) => t.id);
        if (tokenIds.length > 0) await scene.deleteEmbeddedDocuments("Token", tokenIds);
        const wallIds = scene.walls.map((w) => w.id);
        if (wallIds.length > 0) await scene.deleteEmbeddedDocuments("Wall", wallIds);
      }
      const combatIds = game.combats.map((c) => c.id);
      if (combatIds.length > 0) await Combat.deleteDocuments(combatIds);
      const msgIds = game.messages.map((m) => m.id);
      if (msgIds.length > 0) await ChatMessage.deleteDocuments(msgIds);
      const actorIds = game.actors.map((a) => a.id);
      if (actorIds.length > 0) await Actor.deleteDocuments(actorIds);
      return true;
    });
  }

  /** Capture a PNG screenshot of the live Foundry viewport. */
  async screenshot(outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    await this.page.screenshot({ path: outPath });
    return outPath;
  }

  async close() {
    try {
      await this.context.close();
    }
    catch {
      // Ignore already-closed context
    }
  }
}

export class FoundryHarness {
  /**
   * @param {object} [options]
   * @param {string} [options.worldId="pf1e-next-harness-world"]
   * @param {number} [options.port=30100]
   * @param {string} [options.rulesetVariant="paizo_1pp"]
   * @param {string} [options.showNpcDcAndAc="gm-only"]
   * @param {boolean} [options.keepDataOnClose=false]
   */
  constructor({
    worldId = "pf1e-next-harness-world",
    port = 30100,
    rulesetVariant = "paizo_1pp",
    showNpcDcAndAc = "gm-only",
    keepDataOnClose = false,
  } = {}) {
    this.worldId = worldId;
    this.port = port;
    this.rulesetVariant = rulesetVariant;
    this.showNpcDcAndAc = showNpcDcAndAc;
    this.keepDataOnClose = keepDataOnClose;
    this.baseUrl = `http://127.0.0.1:${port}`;
    this.dataPath = null;
    this.serverProc = null;
    this.serverLogs = "";
    this.browser = null;
    /** @type {FoundrySessionClient[]} */
    this.sessions = [];
  }

  /** Seed isolated world, boot headless Foundry v14 server, and launch local Chromium. */
  async start() {
    const seeded = await seedHarnessShard({
      worldId: this.worldId,
      port: this.port,
      rulesetVariant: this.rulesetVariant,
      showNpcDcAndAc: this.showNpcDcAndAc,
    });
    this.dataPath = seeded.dataPath;

    const mainEntry = path.join(FOUNDRY_APP_DIR, "main.js");
    const serverExitRef = { exited: false, output: "" };
    const proc = spawn(
      process.execPath,
      [
        mainEntry,
        "--headless",
        `--port=${this.port}`,
        `--world=${this.worldId}`,
        `--dataPath=${this.dataPath}`,
        "--noupnp",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env },
      },
    );
    this.serverProc = proc;
    const appendLog = (chunk) => {
      const str = chunk.toString("utf8");
      this.serverLogs += str;
      if (this.serverLogs.length > 20_000) {
        this.serverLogs = this.serverLogs.slice(-20_000);
      }
      serverExitRef.output = this.serverLogs;
    };
    proc.stdout.on("data", appendLog);
    proc.stderr.on("data", appendLog);
    proc.on("exit", () => {
      serverExitRef.exited = true;
    });

    await waitForFoundryReady(this.port, this.worldId, 45_000, serverExitRef);

    const executablePath = resolveChromiumExecutable();
    this.browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--no-sandbox",
        "--disable-dev-shm-usage",
      ],
    });
    return this;
  }

  /**
   * Join the live Foundry world in an isolated BrowserContext as `"gm"` or `"player"`.
   *
   * @param {"gm" | "player"} [role="gm"]
   * @param {{ viewport?: { width: number, height: number }, timeoutMs?: number }} [options]
   * @returns {Promise<FoundrySessionClient>}
   */
  async joinAs(role = "gm", { viewport = { width: 1440, height: 960 }, timeoutMs = 60_000 } = {}) {
    if (!this.browser) throw new Error("Call harness.start() before joinAs().");
    const existingSessions = [...this.sessions];
    // Pause already-open PixiJS SwiftShader tickers briefly so a second headless client in the
    // same Chromium process does not starve on software WebGL initialization during /join -> /game.
    for (const prev of existingSessions) {
      await prev.page.evaluate(() => globalThis.canvas?.app?.ticker?.stop?.()).catch(() => {});
    }

    const userId = role === "player" ? HARNESS_PLAYER_ID : HARNESS_GM_ID;
    const context = await this.browser.newContext({ viewport });
    const page = await context.newPage();
    const session = new FoundrySessionClient({ role, userId, context, page, baseUrl: this.baseUrl });
    this.sessions.push(session);

    try {
      await page.goto(`${this.baseUrl}/join`, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      await page.waitForSelector('select[name="userId"], select[name="userid"]', { timeout: timeoutMs });
      const selectLoc = await page.$('select[name="userId"]') ? 'select[name="userId"]' : 'select[name="userid"]';
      await page.selectOption(selectLoc, userId);
      await Promise.all([
        page.waitForURL((url) => url.pathname.includes("/game"), { timeout: timeoutMs }),
        page.click('button[type="submit"][name="join"]'),
      ]);

      // Wait for full Foundry v14 + PF1e-Next readiness (game.ready + canvas.ready + pf1eNext)
      await page.waitForFunction(
        () => Boolean(
          globalThis.game?.ready === true
          && globalThis.pf1?.next
          && globalThis.pf1eNext
          && (!globalThis.canvas || globalThis.canvas.ready === true),
        ),
        undefined,
        { timeout: timeoutMs },
      );

      // Instrument ui.notifications cleanly so tests can assert exact user-facing toasts
      await page.evaluate(() => {
        globalThis.__pf1HarnessNotifications = [];
        const notif = globalThis.ui?.notifications;
        if (notif && !notif.__pf1HarnessWrapped) {
          for (const level of ["info", "warn", "error"]) {
            if (typeof notif[level] === "function") {
              const orig = notif[level].bind(notif);
              notif[level] = (msg, ...rest) => {
                globalThis.__pf1HarnessNotifications.push({ level, message: String(msg ?? "") });
                return orig(msg, ...rest);
              };
            }
          }
          notif.__pf1HarnessWrapped = true;
        }
        // Close any initial Foundry tour or welcome dialog if present
        for (const app of Object.values(globalThis.ui?.windows ?? {})) {
          if (typeof app?.close === "function") void app.close();
        }
      });

      return session;
    }
    finally {
      for (const prev of existingSessions) {
        await prev.page.evaluate(() => globalThis.canvas?.app?.ticker?.start?.()).catch(() => {});
      }
    }
  }

  /** Tear down all browser sessions, stop Foundry server, and delete ephemeral shard dataPath. */
  async close() {
    for (const s of this.sessions) {
      await s.close();
    }
    this.sessions.length = 0;

    if (this.browser) {
      try {
        await this.browser.close();
      }
      catch {
        // Ignore
      }
      this.browser = null;
    }

    if (this.serverProc && !this.serverProc.killed) {
      await new Promise((resolve) => {
        const proc = this.serverProc;
        const timer = setTimeout(() => {
          try {
            proc.kill("SIGKILL");
          }
          catch {
            // Ignore
          }
          resolve();
        }, 5000);
        proc.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          proc.kill("SIGTERM");
        }
        catch {
          clearTimeout(timer);
          resolve();
        }
      });
      this.serverProc = null;
    }

    if (!this.keepDataOnClose && this.dataPath) {
      cleanupHarnessShard(this.dataPath);
      this.dataPath = null;
    }
  }
}
