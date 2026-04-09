import path from "node:path/posix";
import process from "node:process";
import { normalizePath } from "vite";

import { defineConfig } from "vite";
import { visualizer } from "rollup-plugin-visualizer";
import { copy } from "@guanghechen/rollup-plugin-copy";
import tsconfigPaths from "vite-tsconfig-paths"; // Resolves path aliases

import { resolveUrl, FOUNDRY_CONFIG } from "./tools/foundry-config.mjs";
import handlebarsReload from "./tools/vite/handlebars-reload.mjs";
import forceMinifyEsm from "./tools/vite/minify.mjs";
import syncStaticFiles from "./tools/vite/sync-static-files.mjs";
import restartAfterSleep from "./tools/vite/restart-after-sleep.mjs";
import bundleCSS from "./tools/vite/bundle-css.mjs";
import langCopy from "./tools/vite/lang-copy.mjs";

const COPY_FILES = ["CREDITS.md", "LICENSE.txt", "CHANGELOG.md", "OGL.txt", "lang"];

const config = defineConfig(({ command, mode }) => {
  const port = FOUNDRY_CONFIG.port;

  // Force mode for rollup to match
  process.env.NODE_ENV = mode;

  return {
    root: ".",
    base: resolveUrl("systems/pf1/"),
    publicDir: "public",
    server: {
      port: 30_001,
      open: FOUNDRY_CONFIG.openBrowser,
      proxy: {
        [`^(?!${resolveUrl("systems/pf1")})`]: `http://localhost:${port}/`,
        [resolveUrl("socket.io/")]: {
          target: `ws://localhost:${port}`,
          ws: true,
        },
      },
      watch: {
        ignored: ["**/docs/api/**/*"],
      },
    },
    build: {
      minify: false,
      target: "es2022",
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: true,
      rollupOptions: {
        external: /^(..\/..\/)?(fonts|ui|icons)\//,
        output: {
          sourcemapPathTransform: (relative) => {
            // Relative paths start with a `../`, which moves the path out of the `systems/pf1` directory.
            if (relative.startsWith("../")) relative = relative.replace("../", "");
            return relative;
          },
          assetFileNames: "[name]-[hash][extname]", // Force dev-mode files to have more arbitrary names
        },
      },
      cssCodeSplit: true, // Ensures dev-mode CSS doesn't look something meant for release
      reportCompressedSize: true,
      lib: {
        name: "pf1",
        entry: "pf1.mjs",
        formats: ["es"],
        fileName: () => "pf1.js",
      },
    },
    plugins: [
      tsconfigPaths({
        root: normalizePath(path.resolve(".")),
        projects: ["tsconfig.json"],
        loose: true, // Allows tsconfig path aliases to work without allowJS:true
      }),
      forceMinifyEsm(),
      visualizer({
        sourcemap: true,
        template: "treemap",
      }),
      copy({ targets: [{ src: COPY_FILES, dest: normalizePath(path.resolve("dist")) }], hook: "writeBundle" }),
      langCopy(),
      bundleCSS(),
      handlebarsReload(),
      syncStaticFiles(),
      restartAfterSleep(),
    ],
  };
});

export default config;
