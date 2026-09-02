import pc from "picocolors";
import fsp from "node:fs/promises";
import { ViteLoggerPF } from "../vite-logger.mjs";

import { debounce, copyFile } from "../lib.mjs";

/**
 * A plugin that watches the `publicDir` for changes to `.hbs` files, triggering a hot reload within Foundry
 *
 * @returns {import("vite").Plugin}
 */
export default function handlebarsReload() {
  let logger,
    /** @type {import ("vite").ViteDevServer | undefined} */
    server;

  const queue = new Map();

  /** @type {import ("vite").ResolvedConfig} */
  let config;

  /**
   * Communicate to server the need to hot-reload file(s)
   */
  function hotReload() {
    const updates = [...queue].map(([file, content]) => ({ file, content }));
    queue.clear();

    server?.ws.send({
      type: "custom",
      event: "hotHandle:update",
      data: { updates },
    });
  }

  const delayedReload = debounce(hotReload, 100);

  async function hotHandler(ctx) {
    if (!ctx.file.endsWith("hbs")) return;
    if (!ctx.file.startsWith(config.publicDir)) return;

    // Add to HBS hot reload queue
    const file = ctx.file.replace(config.publicDir, "").slice(1);
    const content = await fsp.readFile(ctx.file, { encoding: "utf8" });
    queue.set(file, content);

    const parts = file.split("/");
    const root = parts.shift();
    const filepath = parts.join("/");

    logger.info(`Hot-reloading HBS: ${pc.dim(root + "/")}${pc.bold(filepath)}`);
    delayedReload();
    await copyFile(ctx.file, file, { logger, outDir: config.build.outDir, verbosity: 0 });
  }

  return {
    name: "handlebars-hot-reload",
    apply: "serve",

    configResolved(resolvedConfig) {
      logger = new ViteLoggerPF(resolvedConfig.logger);
      config = resolvedConfig;
    },

    configureServer(resolvedServer) {
      server = resolvedServer;

      // Pass artificial event on file add (handleHotUpdate() is not triggered for them)
      server.watcher.on("add", (newPath) => {
        return hotHandler({ file: newPath });
      });
    },

    async handleHotUpdate(ctx) {
      return hotHandler(ctx);
    },

    buildEnd() {
      logger = undefined;
      server = undefined;
    },
  };
}
