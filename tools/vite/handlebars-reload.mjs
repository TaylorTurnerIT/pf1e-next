import path from "node:path/posix";
import fsp from "node:fs/promises";
import { normalizePath } from "vite";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { removePrefix } from "../foundry-config.mjs";

import { Watcher } from "../lib.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let logger;

/** @type {import ("vite").ViteDevServer | undefined} */
let server;
/** @type {Watcher} */
let watcher;

const ac = new AbortController();

let reloadTimer;
let queue = [];

function hotReload() {
  server?.ws.send({
    type: "custom",
    event: "hotHandle:update",
    data: { updates: [...queue] },
  });
  queue = [];
}

function startHandlebarsWatcher(config) {
  watcher = new Watcher("public", /\.hbs$/i, { signal: ac.signal });

  // Clean up base dir to determine file placement within Foundry
  const foundryBaseDir = normalizePath(config.base).replaceAll(/^\/+|\/+$/g, "");

  /**
   * Handle an individual file change, triggering a hot reload within Foundry
   *
   * @param {string} file - The file that changed
   * @returns {Promise<void>}
   */
  const fileHandler = async (file) => {
    if (!file.endsWith("hbs")) return;

    // Transform OS path into Foundry-suitable path
    const filepathUrl = file.replace(/public\//, "").replaceAll(/^\/+|\/+$/g, "");

    const foundryPath = `${removePrefix(foundryBaseDir)}/${filepathUrl}`;

    // Trigger hot reload within dev server/Foundry
    const content = await fsp.readFile(file, { encoding: "utf8" });
    logger.info(`Hot-reloading ${file} as ${foundryPath}`);

    // Also copy template to `dist` to persist the change
    const distributionFile = normalizePath(path.join(config.build.outDir, filepathUrl));

    for (let retry = 0; ; retry++) {
      try {
        await fsp.copyFile(file, distributionFile);
        break;
      } catch (error) {
        // File removed. Possibly branch swapping
        if (error.code === "ENOENT") {
          logger.warn(`File vanished: ${file}`);
          return;
        }
        // Problems doing file operations
        if (error.code !== "EBUSY" || retry >= 3) throw error;
        logger.info("Storage device busy, writing delayed...");
        await sleep(200);
      }
    }
    logger.info(`Copied ${file} to ${distributionFile}`);

    // Batch debounce hot reload
    clearTimeout(reloadTimer);
    queue.push({ file: foundryPath, content });
    reloadTimer = setTimeout(hotReload, 100);
  };

  watcher.on("change", fileHandler);
  watcher.watch();
}

/**
 * A plugin that watches the `publicDir` for changes to `.hbs` files, triggering a hot reload within Foundry
 *
 * @returns {import("vite").Plugin}
 */
export default function handlebarsReload() {
  return {
    name: "handlebars-hot-reload",
    apply: "serve",

    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    configResolved(config) {
      logger = new ViteLoggerPF(config.logger);

      startHandlebarsWatcher(config);
    },

    closeWatcher() {
      ac.abort();
      watcher = undefined;
      clearTimeout(reloadTimer);
      reloadTimer = undefined;
    },

    buildEnd() {
      clearTimeout(reloadTimer);
      reloadTimer = undefined;
      ac.abort();
      watcher = undefined;
      logger = undefined;
      server = undefined;
    },
  };
}
