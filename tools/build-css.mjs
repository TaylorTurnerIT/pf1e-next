import fsp from "node:fs/promises";
import pc from "picocolors";
import { bundle } from "lightningcss";
import { makeRetryFsFn } from "./lib.mjs";
import { ViteLoggerPF } from "./vite-logger.mjs";

const FILE = "pf1.css";

const INPUT = `css/${FILE}`;
const OUTPUT = `dist/${FILE}`;
const OUTPUT_DEV = `public/${FILE}`;

// Data needed to link the CSS
const LINK_CSS = `\n/*# sourceMappingURL=${FILE}.map */`;

export function bundleCSS() {
  // FIXME: bundleAsync() randomly crashes
  const { code, map } = bundle({
    filename: INPUT,
    minify: true,
    sourceMap: true,
    analyzeDependencies: false,
    // Without targets LCSS produces outdated CSS
    targets: {
      // Equivalent of Electron (v41.3) for v14.364
      chrome: 146,
      firefox: 150,
    },
  });

  // const css = new TextDecoder().decode(code);
  // css += LINK_CSS; // BUG: https://github.com/parcel-bundler/lightningcss/issues/1167

  return { css: code, map };
}

if (import.meta.main) {
  const t0 = performance.now();
  const log = new ViteLoggerPF(console);

  const { css, map } = bundleCSS();

  const writeFile = makeRetryFsFn(fsp.writeFile);

  await Promise.all([
    writeFile(OUTPUT, css),
    writeFile(`${OUTPUT}.map`, map),
    writeFile(OUTPUT_DEV, css),
    writeFile(`${OUTPUT_DEV}.map`, map),
  ]);

  const t1 = performance.now();
  const t = Math.floor((t1 - t0) * 10) / 10;
  log.info(`Bundled ${pc.bold(FILE)}` + pc.dim(` (in ${t} ms)`));
}
