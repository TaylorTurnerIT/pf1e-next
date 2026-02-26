import path from "node:path/posix";
import fsp from "node:fs/promises";
import { normalizePath } from "vite";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { debounceAsync } from "../lib.mjs";
import { bundleAsync } from "lightningcss";

const IN_FILE = "css/pf1.css";
const DEV_OUT = "public/pf1.css";
const BUILD_OUT = "dist/pf1.css";

/** @type {ViteLoggerPF} */
let logger,
  /** @type {import ("vite").ViteDevServer | undefined} */
  server;

let publicDir;

function hotReload(code) {
  if (!server) return;

  try {
    logger?.info("Hot-reloading CSS");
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
  } catch (err) {
    logger?.error(err);
  }
}

let DEV_MODE = false;

async function rebuildCSS(devMode = true) {
  if (!logger) return;

  try {
    const { code, map } = await bundleAsync({
      filename: IN_FILE,
      minify: true,
      sourceMap: true,
      analyzeDependencies: false,
    });

    if (!logger) return;
    const OUT_FILE = DEV_MODE ? DEV_OUT : BUILD_OUT;
    logger.info(`Writing ${OUT_FILE}`);

    const p0 = fsp.writeFile(OUT_FILE, code);
    const p1 = fsp.writeFile(`${OUT_FILE}.map`, map);
    await Promise.all([p0, p1]);

    if (devMode) hotReload(code);
  } catch (err) {
    logger.error(err.message);
  }
}

const delayedCSSRebuild = debounceAsync(rebuildCSS, 200);

/**
 * A plugin that watches the `publicDir` for changes to system.json and other static files.
 *
 * @returns {import("vite").Plugin}
 */
export default function buildCSSFiles() {
  return {
    name: "pf1-build-css",

    configResolved(config) {
      logger ??= new ViteLoggerPF(config.logger);
      publicDir = config.publicDir;
    },

    configureServer(resolvedServer) {
      logger.info("configuring server");
      server = resolvedServer;

      DEV_MODE = true;
    },

    async buildStart() {
      await rebuildCSS(!DEV_MODE);
    },

    handleHotUpdate(ctx) {
      if (!ctx.file.endsWith(".css")) return;
      if (!ctx.file.includes("/css/")) return;
      if (ctx.file.startsWith(publicDir)) return;

      delayedCSSRebuild();
    },

    async generateBundle() {
      //await rebuildCSS();
    },

    async closeBundle() {
      logger = undefined;
      server = undefined;
    },
  };
}
