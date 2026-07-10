import svgtofont from "svgtofont";
import { createSVG, createTTF, createWOFF2 } from "svgtofont/lib/utils";
import { writeFile, mkdir, cp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { ViteLoggerPF } from "./vite-logger.mjs";
import { tmpdir } from "node:os";
import simpleGit from "simple-git";

const logger = new ViteLoggerPF(console);

/** @type {SvgToFontOptions} */
const options = {
  src: "assets/icon-font",
  dist: "public/fonts",
  fontName: "pf",
  startUnicode: 0xea01,
  svgicons2svgfont: { fontHeight: 1_000, normalize: true },
  css: false,
  log: false,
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
 * @param {Awaited<ReturnType<createSVG>>} createSvgResult - The Unicode object mapping icon names to their Unicode values
 * @returns {string} - The CSS content as a string
 */
async function generateStylesheet(options, createSvgResult) {
  const iconClasses = Object.entries(createSvgResult.unicodeObject)
    .map(([name, content]) => {
      // Trim Timestamp off name
      name = name.replace(/^\d+-/, "");
      return `.${options.fontName}-${name}:before { content: "${content}"; }`;
    })
    .join("\n");

  const fileContent = `@font-face {
  font-family: "Pathfinder 1e Icons";
  src: url('fonts/pf-icons.woff2') format('woff2');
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

  const cssFile = "css/icon-font.css";
  await writeFile(cssFile, fileContent);
  logger.info(`Wrote CSS file: ${cssFile}`);
}

/**
 * Generate font files from SVG icons.
 *
 * @param {SvgToFontOptions} options - Configuration options for font generation
 */
async function generateFont(options) {
  const outputPath = options.dist;

  const tempDirectory = path.join(tmpdir(), `pf-icons-${Date.now().toString()}`);

  const iconPath = path.join(tempDirectory, "icons");
  await assembleIcons(options.src, iconPath);

  options.src = iconPath;
  const distPath = path.join(tempDirectory, "dist");
  options.dist = distPath;

  // Ensure output directory exist
  await mkdir(options.dist, { recursive: true });

  const createSvgResult = await createSVG(options);
  const ttf = await createTTF(options);
  await createWOFF2(options, ttf);

  await svgtofont(options);

  const outFilePath = path.posix.join(outputPath, "pf-icons.woff2");
  await cp(path.join(distPath, `${options.fontName}.woff2`), outFilePath);

  await Promise.allSettled([generateStylesheet(options, createSvgResult), rm(tempDirectory, { recursive: true })]);

  logger.info(`Wrote font file: ${outFilePath}`);
}

try {
  await generateFont(options);
}
catch (error) {
  logger.error("Font generation failed");
  throw error;
}
