import path from "node:path/posix";
import fsp from "node:fs/promises";
import { normalizePath } from "vite";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { Watcher } from "../lib.mjs";
import { bundleAsync } from "lightningcss";

const IN_FILE = "css/pf1.css";
const DEV_OUT = "public/pf1.css";
const BUILD_OUT = "dist/pf1.css";

/** @type {Watcher} */
let watcher, logger;
/** @type {import ("vite").ViteDevServer | undefined} */
let server;

const ac = new AbortController();

function hotReload(code) {
  if (!server) return;

  // Custom HMR handling
  server.ws.send({ type: "custom", event: "hotReload:pf1:css" });

  // Leverage Foundry's hot reloading (mimic Socket.IO format)
  /*
  const data = {
    packageType: "system",
    packageId: "pf1",
    content: new TextDecoder().decode(code),
    path: "pf1.css",
    extension: "css",
  };

  // Doesn't actually work
  server.ws.send(`42["hotReload", ${JSON.stringify(data)}]`);
  */
}

async function rebuildCSS(build) {
  if (!logger) return;

  const { code, map } = await bundleAsync({
    filename: IN_FILE,
    minify: true,
    sourceMap: true,
    analyzeDependencies: false,
  });

  if (!logger) return;
  const OUT_FILE = build ? BUILD_OUT : DEV_OUT;
  logger.info(`Writing ${OUT_FILE}`);

  const p0 = fsp.writeFile(OUT_FILE, code);
  const p1 = fsp.writeFile(`${OUT_FILE}.map`, map);
  await Promise.all([p0, p1]);

  hotReload(code);
}

function startCSSWatcher() {
  watcher?.close();
  watcher = new Watcher("css", /\.css$/i, { signal: ac.signal });

  /**
   * Handle an individual file changes and copy them if changed
   *
   * @param {string} file - The file that changed
   * @returns {Promise<void>}
   */
  const fileHandler = async (file) => {
    if (!file.endsWith(".css")) return;

    // TODO: Debounce
    rebuildCSS();
  };

  watcher.on("change", fileHandler);
  watcher.watch();
}

/**
 * A plugin that watches the `publicDir` for changes to system.json and other static files.
 *
 * @returns {import("vite").Plugin}
 */
export default function buildCSSFiles() {
  return {
    name: "pf1-build-css",

    configResolved(config) {
      logger = new ViteLoggerPF(config.logger);
    },

    configureServer(resolvedServer) {
      server = resolvedServer;
      // Serve
      rebuildCSS(false);
      startCSSWatcher();
    },

    generateBundle() {
      // Build
      rebuildCSS(false);
    },

    closeBundle() {
      rebuildCSS(true);

      ac.abort();
      logger = undefined;
      watcher = undefined;
    },
  };
}
