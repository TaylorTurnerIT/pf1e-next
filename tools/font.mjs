import pc from "picocolors";
import svgtofont from "svgtofont";
import { createSVG, createTTF, createWOFF2 } from "svgtofont/lib/utils";
import { writeFile, mkdir, cp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { ViteLoggerPF } from "./vite-logger.mjs";
import { tmpdir } from "node:os";
import simpleGit from "simple-git"; // TODO: create actual table of fonts instead of relying on inclusion order

const CSS_FILE = "css/icon-font.css";
const FONT_DIR = "fonts";
const FONT_FORMAT = "woff2";
const FONT_FILE_NAME = `pf-icons.${FONT_FORMAT}`;
const ICON_ASSETS = "assets/icon-font";

const logger = new ViteLoggerPF(console);

/** @type {SvgToFontOptions} */
const options = {
  dist: `public/${FONT_DIR}`,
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
  const files = await readdir(inDirectory);

  const git = simpleGit();

  await Promise.allSettled(
    files.map(async (file) => {
      const fullPath = path.posix.join(inDirectory, file);
      const log = await git.log(["--follow", "--diff-filter=A", "--format=%at", "--", fullPath]);

      const created = log?.latest?.hash || Math.floor(Date.now() / 1_000);
      await cp(fullPath, path.posix.join(outDirectory, `${created}-${file}`));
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

  await writeFile(CSS_FILE, fileContent);
  logger.info(`Generated ${pc.bold(CSS_FILE)}`);
}

/**
 * Generate font files from SVG icons.
 *
 * @param {SvgToFontOptions} options - Configuration options for font generation
 */
async function generateFont(options) {
  logger.info("Generating icon font...");

  const tempDirectory = path.join(tmpdir(), `pf-icons-${Date.now().toString()}`);
  options.src = path.join(tempDirectory, "icons");
  options.dist = path.join(tempDirectory, "dist");

  // Copy temporary files to generate font from
  await assembleIcons(ICON_ASSETS, options.src);

  // Ensure output directory exist
  await mkdir(options.dist, { recursive: true });

  // Generate font
  const fontInfo = await svgtofont(options);

  // Copy temporary files to dist
  const outFilePath = path.posix.join(options.dist, FONT_FILE_NAME);
  await cp(path.join(options.dist, `${options.fontName}.${FONT_FORMAT}`), outFilePath);

  // Generate CSS & remove temporary files
  await Promise.all([generateStylesheet(options, fontInfo), rm(tempDirectory, { recursive: true })]);

  logger.info(`Generated ${pc.bold(path.basename(outFilePath))}`);
}

try {
  await generateFont(options);
}
catch (error) {
  logger.error("Font generation failed!");
  throw error;
}
