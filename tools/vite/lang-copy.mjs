/**
 * Placeholder until transition to Foundry's hot reload is done.
 */

import path from "node:path/posix";
import fsp from "node:fs/promises";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { removePrefix } from "../foundry-config.mjs";

import { readdir, debounce, copyFile } from "../lib.mjs";

let logger,
  /** @type {import ("vite").ViteDevServer | undefined} */
  server;

const PUBLIC_DIR = "public/lang",
  OUT_DIR = "dist/lang";

/**
 * Communicate to server the need to hot-reload file(s)
 *
 * @param language
 * @param {string} file
 * @param content
 */
function hotReload(language, file, content) {
  server?.ws.send({
    type: "custom",
    event: "hotReload:pf1:language",
    data: { language, file, content },
  });
}

/**
 * A plugin that watches the `publicDir` for changes to `.hbs` files, triggering a hot reload within Foundry
 *
 * @returns {import("vite").Plugin}
 */
export default function langCopy() {
  return {
    name: "language-copy",

    configResolved(config) {
      logger = new ViteLoggerPF(config.logger);
    },

    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    async handleHotUpdate(ctx) {
      if (!ctx.file.endsWith(".json")) return;
      if (!ctx.file.includes("/lang/")) return;

      // Add to HBS hot reload queue
      const file = ctx.file.split("/lang/").pop();
      const content = await fsp.readFile(ctx.file, { encoding: "utf8" });

      logger.info(`Hot-reloading ${file}`);
      hotReload(path.basename(file, ".json"), file, JSON.parse(content));
      await copyFile(ctx.file, file, { logger, outDir: OUT_DIR, cc: PUBLIC_DIR });
    },

    async buildStart() {
      const files = await readdir("lang/");
      for (const file of files) {
        // CC to public dir since Vite serves it from there
        await copyFile(path.join("lang", file), file, { logger, outDir: OUT_DIR, cc: PUBLIC_DIR });
      }
    },

    buildEnd() {
      logger = undefined;
      server = undefined;
    },
  };
}
