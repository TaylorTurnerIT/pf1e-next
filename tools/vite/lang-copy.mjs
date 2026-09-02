/**
 * Placeholder until transition to Foundry's hot reload is done.
 */

import pc from "picocolors";
import path from "node:path/posix";
import fsp from "node:fs/promises";
import { ViteLoggerPF } from "../vite-logger.mjs";

import { readdir, copyFile, serializeError } from "../lib.mjs";

/**
 * A plugin that watches the `/lang` folder for changes in `.json` files, triggering a hot reload within Foundry.
 *
 * @returns {import("vite").Plugin}
 */
export default function langCopy() {
  let logger,
    /** @type {import ("vite").ViteDevServer | undefined} */
    server;

  const PUBLIC_DIR = "public/lang",
    OUT_DIR = "dist/lang";

  /** @type {import ("vite").ResolvedConfig} */
  let config;

  let isBuild = false;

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

  return {
    name: "language-copy",

    configResolved(resolvedConfig) {
      logger = new ViteLoggerPF(resolvedConfig.logger);
      config = resolvedConfig;

      isBuild = resolvedConfig.command === "build";
    },

    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    async handleHotUpdate(ctx) {
      if (!ctx.file.endsWith(".json")) return;
      if (!ctx.file.includes("/lang/")) return;
      if (ctx.file.includes(config.publicDir)) return;

      // Add to HBS hot reload queue
      const file = ctx.file.split("/lang/").pop();
      const content = await fsp.readFile(ctx.file, { encoding: "utf8" });

      logger.info(`Hot-reloading i18n: ${pc.dim("lang/")}${pc.bold(file)}`);
      try {
        hotReload(path.basename(file, ".json"), file, JSON.parse(content));
        await copyFile(ctx.file, file, { logger, outDir: OUT_DIR, cc: PUBLIC_DIR, verbosity: 0 });
      }
      catch (err) {
        server.ws.send({ type: "custom", event: "hotReload:error", data: { category: "i18n", error: serializeError(err), file } });
      }
    },

    async buildStart() {
      if (!isBuild) return;

      const t0 = performance.now();
      const files = await readdir("lang/");

      // CC to public dir since Vite serves it from there
      await Promise.all(
        files.map((file) =>
          copyFile(path.join("lang", file), file, { logger, outDir: PUBLIC_DIR, verbosity: 0 }),
        ),
      );

      const t1 = performance.now();
      const t = Math.floor((t1 - t0) * 10) / 10;
      logger.info(`Synced ${pc.bold("lang")}${pc.dim("/**")}` + pc.dim(` (in ${t} ms)`));
    },

    buildEnd() {
      logger = undefined;
      server = undefined;
    },
  };
}
