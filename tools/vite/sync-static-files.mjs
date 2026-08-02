/**
 * Copy static files to reduce need for full rebuild.
 */

import fs from "node:fs";
import path from "node:path/posix";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { copyFile, serializeError } from "../lib.mjs";

/**
 * A plugin that watches the `publicDir` for changes to system.json and other static files.
 *
 * @returns {import("vite").Plugin}
 */
export default function syncStaticFiles() {
  /** @type {ViteLoggerPF} */
  let logger;

  /** @type {import ("vite").ResolvedConfig} */
  let config;

  /** @type {import ("vite").ViteDevServer} */
  let server;

  return {
    name: "sync-static-files",
    apply: "serve",

    configResolved(resolvedConfig) {
      logger = new ViteLoggerPF(resolvedConfig.logger);
      config = resolvedConfig;
    },

    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    async handleHotUpdate(ctx) {
      // watcher = new Watcher("public", /(system|template)\.json$/i, { signal: ac.signal });
      if (!ctx.file.startsWith(config.publicDir)) return;
      if (!/(system|template)\.json$/i.test(ctx.file)) return;

      try {
        JSON.parse(await fs.promises.readFile(ctx.file)); // Attempt to read and parse to detect errors
        await copyFile(ctx.file, path.basename(ctx.file), { logger, outDir: config.build.outDir });
      }
      catch (err) {
        logger.error(err);
        server.ws.send({ type: "custom", event: "hotReload:error", data: { category: "static", error: serializeError(err), file: ctx.file } });
      }
    },

    buildEnd() {
      logger = undefined;
      server = undefined;
    },
  };
}
