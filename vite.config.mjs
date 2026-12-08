import process from "node:process";

import { defineConfig } from "vite";
import { visualizer } from "rollup-plugin-visualizer";

import { resolveUrl, FOUNDRY_CONFIG } from "./tools/foundry-config.mjs";
import manifest from "./public/system.json" with { type: "json" };
import handlebarsReload from "./tools/vite/handlebars-reload.mjs";
import syncStaticFiles from "./tools/vite/sync-static-files.mjs";
import restartAfterSleep from "./tools/vite/restart-after-sleep.mjs";
import bundleCSS from "./tools/vite/bundle-css.mjs";
import langCopy from "./tools/vite/lang-copy.mjs";

const SYSTEM_ID = manifest.id;

// eslint-disable-next-line no-unused-vars
const config = defineConfig(({ command, mode }) => {
  const port = FOUNDRY_CONFIG.port;

  // Force mode for rollup to match
  process.env.NODE_ENV = mode;

  return {
    root: ".",
    base: resolveUrl(`systems/${SYSTEM_ID}/`),
    publicDir: "public",
    server: {
      port: 30_001,
      strictPort: true,
      open: FOUNDRY_CONFIG.openBrowser,
      proxy: {
        [`^(?!${resolveUrl(`systems/${SYSTEM_ID}`)})`]: `http://localhost:${port}/`,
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
        mangle: false,
        module: true,
        ecma: 2026, // eslint-disable-line unicorn/numeric-separators-style
        compress: {
          unsafe: true,
          evaluate: false, // build errors if enabled
        },
      },
      target: "es2026",
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: true,
      rolldownOptions: {
        external: /^(..\/..\/)?(fonts|ui|icons)\//, // No longer needed?
        output: {
          keepNames: true,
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
      bundleCSS(),
      langCopy(),
      syncStaticFiles(),
      handlebarsReload(),
      restartAfterSleep(),
    ],
  };
});

export default config;
