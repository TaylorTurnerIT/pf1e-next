import fsp from "node:fs/promises";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { debounceAsync, makeRetryFsFn } from "../lib.mjs";
import { bundle } from "lightningcss";

const FILE = "pf1.css";

const IN_FILE = `css/${FILE}`;
const DEV_OUT = `public/${FILE}`;
const BUILD_OUT = `dist/${FILE}`;

// Data needed to link the CSS
const LINK_CSS = `\n/*# sourceMappingURL=${FILE}.map */`;

const writeFile = makeRetryFsFn(fsp.writeFile);

/** @type {ViteLoggerPF} */
let logger,
  /** @type {import ("vite").ViteDevServer | undefined} */
  server;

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

  const writeFile = makeRetryFsFn(fsp.writeFile, logger);

  try {
    // FIXME: bundleAsync() randomly crashes
    const { code, map } = bundle({
      filename: IN_FILE,
      minify: true,
      sourceMap: true,
      analyzeDependencies: false,
      // Without targets LCSS produces outdated CSS
      targets: {
        chrome: 132, // Equivalent of Electron (v34.4) for v13.351
      },
    });

    const codeCopy = Buffer.from(code);
    const mapCopy = Buffer.from(map);

    const css = new TextDecoder().decode(codeCopy);
    //css += LINK_CSS; // BUG: https://github.com/parcel-bundler/lightningcss/issues/1167

    const OUT_FILE = DEV_MODE ? DEV_OUT : BUILD_OUT;
    logger.info(`Writing ${OUT_FILE}`);

    await Promise.all([writeFile(OUT_FILE, css), writeFile(`${OUT_FILE}.map`, mapCopy)]);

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
  let config;

  return {
    name: "pf1-build-css",

    configResolved(resolvedConfig) {
      logger = new ViteLoggerPF(resolvedConfig.logger);
      config = resolvedConfig;
    },

    configureServer(resolvedServer) {
      server = resolvedServer;

      DEV_MODE = true;
    },

    async buildStart() {
      await rebuildCSS(!DEV_MODE);
    },

    handleHotUpdate(ctx) {
      if (!ctx.file.endsWith(".css")) return;
      if (!ctx.file.includes("/css/")) return;
      if (ctx.file.startsWith(config.publicDir)) return;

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
