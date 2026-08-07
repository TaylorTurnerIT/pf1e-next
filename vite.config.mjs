import path from "node:path/posix";
import process from "node:process";
import { normalizePath } from "vite";

import { defineConfig } from "vite";
import { visualizer } from "rollup-plugin-visualizer";
import { copy } from "@guanghechen/rollup-plugin-copy";

import { resolveUrl, FOUNDRY_CONFIG } from "./tools/foundry-config.mjs";
import handlebarsReload from "./tools/vite/handlebars-reload.mjs";
import syncStaticFiles from "./tools/vite/sync-static-files.mjs";
import restartAfterSleep from "./tools/vite/restart-after-sleep.mjs";
import bundleCSS from "./tools/vite/bundle-css.mjs";
import langCopy from "./tools/vite/lang-copy.mjs";

const COPY_FILES = ["CREDITS.md", "LICENSE.txt", "CHANGELOG.md", "OGL.txt", "lang"];

// eslint-disable-next-line no-unused-vars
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
      strictPort: true,
      open: FOUNDRY_CONFIG.openBrowser,
      proxy: {
        [`^(?!${resolveUrl("systems/pf1")})`]: `http://localhost:${port}/`,
        [resolveUrl("socket.io/")]: {
          target: `ws://localhost:${port}`,
          ws: true,
        },
      },
      watch: {
        ignored: ["**/docs/api/**", "**/public/packs/**"],
      },
    },
    optimizeDeps: {
      // Only fuzzysort is bundled
      noDiscovery: true,
      include: ["fuzzysort"],
    },
    build: {
      minify: mode === "production" ? "terser" : false,
      terserOptions: {
        keep_classnames: true,
        keep_fnames: true,
        module: true,
        ecma: 2026, // eslint-disable-line unicorn/numeric-separators-style
        compress: {
          unsafe: true,
          evaluate: false, // build errors if enabled
        },
      },
      target: "es2024",
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: true,
      rolldownOptions: {
        external: /^(..\/..\/)?(fonts|ui|icons)\//, // No longer needed?
        output: {
          entryFileNames: "[name].mjs",
          chunkFileNames: "[name].mjs",
          assetFileNames: "[name].[ext]",
        },
      },
      cssCodeSplit: true, // Ensures dev-mode CSS doesn't look something meant for release
      reportCompressedSize: true,
      lib: {
        name: "pf1",
        entry: "module/pf1.mjs",
        formats: ["es"],
      },
    },
    resolve: {
      tsconfigPaths: true,
    },
    plugins: [
      {
        ...visualizer({
          sourcemap: true,
          template: "treemap",
        }),
        // Run only in production builds
        apply: (config, { command, mode }) => command === "build" && mode === "production",
      },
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
