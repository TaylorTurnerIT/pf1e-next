/**
 * Copy static files to reduce need for full rebuild.
 *
 * Hot reload system.json
 *
 * Copy other files only on build
 */

import pc from "picocolors";
import fs from "node:fs";
import path from "node:path/posix";
import { ViteLoggerPF } from "../vite-logger.mjs";
import { copyFile, serializeError } from "../lib.mjs";

const COPY_FILES = /** @type {const} */ (["CREDITS.md", "LICENSE.txt", "CHANGELOG.md", "OGL.txt"]);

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

  let isBuild = false;

  return {
    name: "sync-static-files",

    configResolved(resolvedConfig) {
      logger = new ViteLoggerPF(resolvedConfig.logger);
      config = resolvedConfig;
      isBuild = resolvedConfig.command === "build";
    },

    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    /**
     * Hot reload `system.json`
     *
     * @param ctx
     */
    async handleHotUpdate(ctx) {
      if (!ctx.file.endsWith("system.json")) return;
      if (!ctx.file.startsWith(config.publicDir)) return;

      try {
        JSON.parse(await fs.promises.readFile(ctx.file)); // Attempt to read and parse to detect errors
        await copyFile(ctx.file, path.basename(ctx.file), { logger, outDir: config.build.outDir, verbosity: 1 });
      }
      catch (err) {
        logger.error(err);
        server.ws.send({ type: "custom", event: "hotReload:error", data: { category: "static", error: serializeError(err), file: ctx.file } });
      }
    },

    /**
     * Copy other {@link COPY_FILES} on build.
     */
    async writeBundle() {
      if (!isBuild) return;
      const t0 = performance.now();

      for (const f of COPY_FILES) {
        await copyFile(f, f, { logger, outDir: config.build.outDir, verbosity: 1 });
      }

      const overridesDir = "packs/next-overrides";
      const manifestPath = path.join(overridesDir, "manifest.json");
      if (fs.existsSync(manifestPath)) {
        const manifestData = JSON.parse(await fs.promises.readFile(manifestPath, "utf8"));
        const runtimeFiles = new Set(["manifest.json", ...Object.keys(manifestData.files ?? {})]);
        for (const entry of runtimeFiles) {
          const srcPath = path.join(overridesDir, entry);
          if (!fs.existsSync(srcPath)) continue;
          await copyFile(
            srcPath,
            path.join("next-overrides", entry),
            { logger, outDir: config.build.outDir, verbosity: 0 },
          );
        }
      }

      const t1 = performance.now();
      const t = Math.floor((t1 - t0) * 10) / 10;
      logger.info("Synced static files", pc.dim(`(in ${t} ms)`));
    },

    closeBundle() {
      logger = undefined;
      server = undefined;
    },
  };
}
