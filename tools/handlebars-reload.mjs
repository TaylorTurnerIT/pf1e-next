import path from "node:path";
import fsp from "node:fs/promises";
import { ViteLoggerPF } from "./vite-logger.mjs";
import { removePrefix } from "./foundry-config.mjs";

import { Watcher } from "./lib.mjs";

/** @type {import ("vite").ViteDevServer | undefined} */
let server;
/** @type {Watcher} */
let watcher;

const ac = new AbortController();

/**
 * A plugin that watches the `publicDir` for changes to `.hbs` files, triggering a hot reload within Foundry
 *
 * @returns {import("vite").Plugin}
 */
export default function handlebarsReload() {
  return {
    name: "handlebars-hot-reload",
    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    configResolved(config) {
      // Don't do anything for full builds
      if (config.command !== "serve") return;

      const logger = new ViteLoggerPF(config.logger);

      watcher = new Watcher(config.publicDir, /\.hbs$/i, { signal: ac.signal });

      // Clean up base dir to determine file placement within Foundry
      const foundryBaseDir = config.base
        .split(path.sep)
        .join(path.posix.sep)
        .replace(/^\/+|\/+$/g, "");

      /**
       * Handle an individual file change, triggering a hot reload within Foundry
       *
       * @param {string} file - The file that changed
       * @returns {Promise<void>}
       */
      const fileHandler = async (file) => {
        if (!file.endsWith("hbs")) return;

        // Transform OS path into Foundry-suitable path
        const filepathUrl = path
          .relative(config.publicDir, file)
          .split(path.sep)
          .join(path.posix.sep)
          .replace(/^\/+|\/+$/g, "");
        const foundryPath = `${removePrefix(foundryBaseDir)}/${filepathUrl}`;

        // Shortened relative path for display purposes
        const fileFromRoot = path.relative(config.root, file);

        // Trigger hot reload within dev server/Foundry
        const content = await fsp.readFile(file, { encoding: "utf8" });
        logger.info(`Hot-reloading ${fileFromRoot} as ${foundryPath}`);
        server?.ws.send({
          type: "custom",
          event: "hotHandle:update",
          data: { file: foundryPath, content },
        });

        // Also copy template to `dist` to persist the change
        const distFile = path.resolve(config.build.outDir, path.relative(config.publicDir, file));
        await fsp.copyFile(file, distFile);
        logger.info(`Copied ${fileFromRoot} to ${path.relative(config.root, distFile)}`);
      };

      // Handle newly created files not already copied over
      const fileAddHandler = async (file) => {
        // Only handle .hbs files
        if (!file.endsWith(".hbs")) return;

        const fileFromPublic = path.relative(config.publicDir, file);
        try {
          return fileHandler(fileFromPublic);
        } catch {
          /* ignore */
        }
      };

      // On Windows at least, file addition triggers "rename" event, there's no "add" event
      //watcher.on("rename", fileAddHandler); // On Windows at least rename is always followed by change on same file
      watcher.on("change", fileHandler);
      watcher.watch();
    },

    async buildEnd() {
      ac.abort();
    },
  };
}
