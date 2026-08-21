/**
 * Build Help Browser Content
 */

import pc from "picocolors";
import fsp from "node:fs/promises";
import path from "node:path/posix";
import { normalizePath } from "vite";
import { ViteLoggerPF } from "./vite-logger.mjs";

import { readdir, makeRetryFsFn } from "./lib.mjs";

const IMAGE_FILES = [".jpg", ".webp"];
const BASE_PATH = "help/en/";
const OUT_PATH = "public/help.json";

const logger = new ViteLoggerPF(console);

const writeFile = makeRetryFsFn(fsp.writeFile);

async function buildHelp() {
  const t0 = performance.now();

  readdir(BASE_PATH, { recursive: true });
  const files = await readdir(BASE_PATH, { recursive: true });

  const helpFiles = files
    .filter((f) => f.endsWith(".md")) // Only MD
    .map((f) => normalizePath(path.join(BASE_PATH, f))); // Include base path

  const helpStrings = await Promise.all(
    helpFiles.map(async (helpFile) => {
      const text = await fsp.readFile(helpFile, "utf8");
      const helpPath = helpFile
        .replace(BASE_PATH, "") // Remove initial path
        .replace(".md", ""); // Omit extension

      return [helpPath, text];
    }),
  );

  const result = Object.fromEntries(helpStrings);

  await writeFile(OUT_PATH, JSON.stringify(result, undefined, 2));

  const t1 = performance.now();
  const t = Math.floor((t1 - t0) * 10) / 10;
  const fn = path.basename(OUT_PATH);
  logger.info(`Bundled ${pc.bold(fn)}` + pc.dim(` (in ${t} ms)`));
}

await buildHelp();
