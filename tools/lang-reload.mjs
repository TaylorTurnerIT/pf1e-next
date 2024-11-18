import path from "node:path";
import { buildLanguageFiles, buildLanguageFile } from "./help-lang.mjs";
import { ViteLoggerPF } from "./vite-logger.mjs";

import { Watcher } from "./lib.mjs";

/** @type {import ("vite").ViteDevServer} */
let server;
/** @type {Watcher} */
let watcherJson;
/** @type {Watcher} */
let watcherMD;
/** @type {ViteLoggerPF} */
let logger;

const ac = new AbortController();

const resolve = (root) => (target) => path.resolve(root, target);

/**
 * A plugin that watches the `lang` and `help` directories for changes, triggering a hot reload within Foundry
 *
 * @returns {import("vite").Plugin}
 */
export default function langReload() {
  return {
    name: "lang-hot-reload",
    configureServer(resolvedServer) {
      server = resolvedServer;
    },

    async configResolved(config) {
      logger = new ViteLoggerPF(config.logger);
      // Set up watcher
      const resolveRoot = resolve(config.root);

      watcherJson = new Watcher(resolveRoot("lang"), /\.json$/i, { signal: ac.signal });
      watcherMD = new Watcher(resolveRoot("help"), /\.md$/i, { signal: ac.signal });

      const fileHandler = async (file) => {
        /** @type {string} */
        let language;
        if (file.endsWith(".md")) {
          language = path.relative(config.root, file).split(path.sep)[1];
        } else if (file.endsWith(".json")) {
          language = path.basename(file, ".json");
        }

        const reloadedLanguage = await buildLanguageFile(language, { logger });

        if ("content" in reloadedLanguage) {
          // Trigger hot reload within dev server/Foundry
          server.ws.send({
            type: "custom",
            event: "hotLangs:update",
            data: reloadedLanguage,
          });
          logger.info(`Hot Reloading ${language}.json`);
        }
      };

      watcherJson.on("change", fileHandler);
      watcherMD.on("change", fileHandler);

      watcherJson.watch();
      watcherMD.watch();
    },

    async buildStart() {
      // Trigger a build of language files when building the system
      await buildLanguageFiles({ logger });
    },

    async buildEnd() {
      await ac.abort();
    },
  };
}
