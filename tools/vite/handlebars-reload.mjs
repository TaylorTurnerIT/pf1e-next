import path from "node:path/posix";
import fsp from "node:fs/promises";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { removePrefix } from "../foundry-config.mjs";

import { debounce, copyToDist } from "../lib.mjs";

let logger,
  /** @type {import ("vite").ViteDevServer | undefined} */
  server,
  publicDir,
  outDir,
  queue = new Map();

/**
 * Communicate to server the need to hot-reload file(s)
 */
function hotReload() {
  const updates = [...queue.entries()].map(([file, content]) => ({ file, content }));
  queue.clear();

  server?.ws.send({
    type: "custom",
    event: "hotHandle:update",
    data: { updates },
  });
}

const delayedReload = debounce(hotReload, 100);

/**
 * A plugin that watches the `publicDir` for changes to `.hbs` files, triggering a hot reload within Foundry
 *
 * @returns {import("vite").Plugin}
 */
export default function handlebarsReload() {
  return {
    name: "handlebars-hot-reload",
    apply: "serve",

    configResolved(config) {
      logger = new ViteLoggerPF(config.logger);
      publicDir = config.publicDir;
      outDir = config.build.outDir;
    },

    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    async handleHotUpdate(ctx) {
      if (!ctx.file.endsWith("hbs")) return;
      if (!ctx.file.startsWith(publicDir)) return;

      // Add to HBS hot reload queue
      const file = ctx.file.replace(publicDir, "").slice(1);
      const content = await fsp.readFile(ctx.file, { encoding: "utf8" });
      queue.set(file, content);

      logger.info(`Hot-reloading ${file}`);
      delayedReload();
      await copyToDist(ctx.file, file, { logger, outDir });
    },

    buildEnd() {
      logger = undefined;
      server = undefined;
    },
  };
}
