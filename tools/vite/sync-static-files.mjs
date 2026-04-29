/**
 * Copy static files to reduce need for full rebuild.
 */

import path from "node:path/posix";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { copyFile } from "../lib.mjs";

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

  return {
    name: "sync-static-files",
    apply: "serve",

    configResolved(resolvedConfig) {
      logger = new ViteLoggerPF(resolvedConfig.logger);
      config = resolvedConfig;
    },

    async handleHotUpdate(ctx) {
      // watcher = new Watcher("public", /(system|template)\.json$/i, { signal: ac.signal });
      if (!ctx.file.startsWith(config.publicDir)) return;
      if (!/(system|template)\.json$/i.test(ctx.file)) return;

      await copyFile(ctx.file, path.basename(ctx.file), { logger, outDir: config.build.outDir });
    },
  };
}
