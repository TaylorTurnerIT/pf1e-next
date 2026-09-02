import fsp from "node:fs/promises";
import path from "node:path";
import pc from "picocolors";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { debounceAsync, makeRetryFsFn, serializeError } from "../lib.mjs";
import { bundleCSS } from "../build-css.mjs";

const FILE = "pf1.css";

const IN_FILE = `css/${FILE}`;
const PUBLIC_OUT = `public/${FILE}`;
const DIST_OUT = `dist/${FILE}`;

// Data needed to link the CSS
// const LINK_CSS = `\n/*# sourceMappingURL=${FILE}.map */`;

/** @type {ViteLoggerPF} */
let logger,
  /** @type {import ("vite").ViteDevServer | undefined} */
  server;

function hotReload(_code) {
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
  }
  catch (err) {
    logger?.error(err);
  }
}

let DEV_MODE = false;

/**
 * @param {boolean} [devMode=true] - Hot reload
 */
async function rebuildCSS(devMode = true) {
  if (!logger) return;

  const writeFile = makeRetryFsFn(fsp.writeFile, logger);

  try {
    const t0 = performance.now();

    const { css, map } = bundleCSS();

    // Write to dist and public
    await Promise.all([
      writeFile(DIST_OUT, css),
      writeFile(`${DIST_OUT}.map`, map),
      writeFile(PUBLIC_OUT, css),
      writeFile(`${PUBLIC_OUT}.map`, map),
    ]);

    const t1 = performance.now();

    if (devMode) hotReload(css);
    else {
      const fn = path.basename(DIST_OUT);
      const t = Math.floor((t1 - t0) * 10) / 10;
      logger.info(`Bundled ${pc.bold(fn)}` + pc.dim(` (${t} ms)`));
    }
  }
  catch (err) {
    logger.error(err);
    server?.ws.send({ type: "custom", event: "hotReload:error", data: { category: "css", error: serializeError(err) } });
  }
}

const delayedCSSRebuild = debounceAsync(rebuildCSS, 200);

/**
 * A plugin that watches the `publicDir` for changes to system.json and other static files.
 *
 * @returns {import("vite").Plugin}
 */
export default function buildCSSFiles() {
  let config;

  let isBuild = false;

  return {
    name: "pf1-build-css",

    configResolved(resolvedConfig) {
      logger = new ViteLoggerPF(resolvedConfig.logger);
      config = resolvedConfig;

      isBuild = resolvedConfig.command === "build";
    },

    configureServer(resolvedServer) {
      server = resolvedServer;

      DEV_MODE = true;
    },

    async buildStart(...args) {
      if (!isBuild) return;

      await rebuildCSS(false);
    },

    handleHotUpdate(ctx) {
      if (!ctx.file.endsWith(".css")) return;
      if (!ctx.file.includes("/css/")) return;
      if (ctx.file.startsWith(config.publicDir)) return;

      delayedCSSRebuild(true);
    },

    async closeBundle() {
      logger = undefined;
      server = undefined;
    },
  };
}
