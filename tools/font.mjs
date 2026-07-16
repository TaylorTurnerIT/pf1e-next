import pc from "picocolors";
import svgtofont from "svgtofont";
import fsp from "node:fs/promises";
import path from "node:path";
import { ViteLoggerPF } from "./vite-logger.mjs";
import { tmpdir } from "node:os";
import { normalizePath } from "vite";
import simpleGit from "simple-git"; // TODO: create actual table of fonts instead of relying on inclusion order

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
 * Assemble all SVG icons in a directory sorted by the date they were added to the repository.
 * This ensures that icons are always read in in the same order.
 *
 * @param {string} inDirectory - The directory to fetch the icons from
 * @param {string} outDirectory - The temporary directory we're assembling them from later
 */
async function assembleIcons(inDirectory, outDirectory) {
  const files = await fsp.readdir(inDirectory);

  const git = simpleGit();

  await Promise.allSettled(
    files.map(async (file) => {
      const fullPath = path.posix.join(inDirectory, file);
      const log = await git.log(["--follow", "--diff-filter=A", "--format=%at", "--", fullPath]);

      const created = log?.latest?.hash || Math.floor(Date.now() / 1_000);
      await fsp.cp(fullPath, path.posix.join(outDirectory, `${created}-${file}`));
    }),
  );
}

/**
 * Generate CSS content for the icon font.
 *
 * @param {SvgToFontOptions} options - Configuration options for font generation
 * @param {Awaited<ReturnType<svgtofont>>} infoData - The Unicode object mapping icon names to their Unicode values
 * @returns {string} - The CSS content as a string
 */
async function generateStylesheet(options, infoData) {
  const iconClasses = Object.entries(infoData)
    .map(([name, info]) => {
      // Trim Timestamp off name
      const nameparts = info.className.split("-");
      nameparts.splice(1, 1); // Remove arbitrary number
      name = nameparts.join("-");
      return `.${name}:before { content: "${info.encodedCode}"; }`;
    })
    .join("\n");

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

${iconClasses}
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
async function generateFont(options) {
  logger.info("Generating icon font...");

  const tempDirectory = normalizePath(path.join(tmpdir(), `pf-icons-${Date.now().toString()}`));
  options.src = path.posix.join(tempDirectory, "icons");
  options.dist = path.posix.join(tempDirectory, "fonts");

  // Copy temporary files to generate font from
  await assembleIcons(ICON_ASSETS, options.src);

  // Ensure output directory exist
  await fsp.mkdir(DEST_DIR, { recursive: true });

  // Generate font
  const fontInfo = await svgtofont(options);

  // Copy temporary files to dist
  const outFilePath = path.posix.join(DEST_DIR, FONT_FILE_NAME);
  await fsp.copyFile(path.posix.join(options.dist, `${options.fontName}.${FONT_FORMAT}`), outFilePath);

  // Generate CSS & remove temporary files
  await Promise.all([generateStylesheet(options, fontInfo), fsp.rm(tempDirectory, { recursive: true })]);
}

try {
  const t0 = performance.now();
  await generateFont(options);
  const t1 = performance.now();
  const t = Math.floor((t1 - t0) * 10) / 10;
  logger.info(`Generated ${pc.dim(FONT_DIR + "/")}${pc.bold(path.basename(FONT_FILE_NAME))}` + pc.dim(` (${t} ms)`));
}
catch (error) {
  logger.error("Font generation failed!");
  throw error;
}
