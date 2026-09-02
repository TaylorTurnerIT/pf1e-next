import pc from "picocolors";
import svgtofont from "svgtofont";
import fsp from "node:fs/promises";
import path from "node:path";
import { ViteLoggerPF } from "./vite-logger.mjs";
import { tmpdir } from "node:os";
import { normalizePath } from "vite";

const CSS_FILE = "css/icon-font.css";
const FONT_DIR = "fonts";
const FONT_FORMAT = "woff2";
const FONT_FILE_NAME = `pf-icons.${FONT_FORMAT}`;
const ICON_ASSETS = "assets/icon-font";
const DEST_DIR = `public/${FONT_DIR}`;

const logger = new ViteLoggerPF(console);

/** @type {SvgToFontOptions} */
const options = {
  fontName: "pf",
  startUnicode: 0xea01,
  svgicons2svgfont: { fontHeight: 1_000, normalize: true },
  css: false,
  log: false,
  excludeFormat: ["eot", "woff", "symbol.svg"],
};

/**
 * Generate CSS content for the icon font.
 *
 * Similar to what svgtofont would generate but a bit more sane for our use.
 *
 * @param {SvgToFontOptions} options - Configuration options for font generation
 * @param {Awaited<ReturnType<svgtofont>>} infoData - The Unicode object mapping icon names to their Unicode values
 * @returns {string} - The CSS content as a string
 */
async function generateStylesheet(infoData) {
  const iconClasses = Object.values(infoData)
    .map((info) => `.${info.className}:before { content: "${info.encodedCode}"; }`);

  const fileContent = `@font-face {
  font-family: "Pathfinder 1e Icons";
  src: url('${FONT_DIR}/${FONT_FILE_NAME}') format('${FONT_FORMAT}');
  font-weight: normal;
  font-style: normal;
  font-display: block;
}

.${options.fontName}-icon {
  font-family: "Pathfinder 1e Icons" !important;
  font-size: inherit;
  font-style: normal;
  font-smooth: auto;
  font-synthesis: none;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

${iconClasses.join("\n")}
`;

  await fsp.writeFile(CSS_FILE, fileContent);
  const fn = path.basename(CSS_FILE);
  const dn = path.dirname(CSS_FILE);
  logger.info(`Generated ${pc.dim(dn + "/")}${pc.bold(fn)}`);
}

/**
 * Generate font files from SVG icons.
 *
 * @param {SvgToFontOptions} options - Configuration options for font generation
 */
async function generateFont() {
  logger.info("Generating icon font...");

  const tempDirectory = normalizePath(path.join(tmpdir(), `pf-icons-${Date.now().toString()}`));
  options.src = path.posix.join(tempDirectory, "icons");
  options.dist = path.posix.join(tempDirectory, "fonts");

  // Copy temporary files to generate font from
  // Order doesn't matter since we access them only via named CSS classes.
  // Causes jitter in the encoded glyphs compared to class names,
  // ... but unless someone mixes the CSS and woff2 of different releases, it has no impact.
  await fsp.cp(ICON_ASSETS, options.src, { recursive: true });

  // Ensure output directory exist
  await fsp.mkdir(DEST_DIR, { recursive: true });

  // Generate font
  const fontInfo = await svgtofont(options);

  const iconCount = Object.keys(fontInfo).length;
  logger.info(`Assembled ${pc.cyan(iconCount)} glyphs`);

  // Copy temporary files to dist
  const outFilePath = path.posix.join(DEST_DIR, FONT_FILE_NAME);
  await fsp.copyFile(path.posix.join(options.dist, `${options.fontName}.${FONT_FORMAT}`), outFilePath);

  // Generate CSS & remove temporary files
  await Promise.all([
    generateStylesheet(fontInfo),
    fsp.rm(tempDirectory, { recursive: true }),
  ]);
}

try {
  const t0 = performance.now();
  await generateFont();
  const t1 = performance.now();
  const t = Math.floor((t1 - t0) * 10) / 10;
  logger.info(`Generated ${pc.dim(FONT_DIR + "/")}${pc.bold(path.basename(FONT_FILE_NAME))}` + pc.dim(` (in ${t} ms)`));
}
catch (error) {
  logger.error("Font generation failed!");
  throw error;
}
