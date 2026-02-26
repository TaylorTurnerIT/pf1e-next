/**
 * Copy static files to reduce need for full rebuild.
 */

import path from "node:path/posix";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { copyToDist } from "../lib.mjs";

/** @type {ViteLoggerPF} */
let logger, publicDir, outDir;

/**
 * A plugin that watches the `publicDir` for changes to system.json and other static files.
 *
 * @returns {import("vite").Plugin}
 */
export default function syncStaticFiles() {
  return {
    name: "sync-static-files",
    apply: "serve",

    configResolved(config) {
      logger = new ViteLoggerPF(config.logger);
      publicDir = config.publicDir;
      outDir = config.build.outDir;
    },

    async handleHotUpdate(ctx) {
      //watcher = new Watcher("public", /(system|template)\.json$/i, { signal: ac.signal });
      if (!ctx.file.includes(publicDir)) return;
      if (!/(system|template)\.json$/i.test(ctx.file)) return;

      await copyToDist(ctx.file, path.basename(ctx.file), { logger, outDir });
    },
  };
}
