import fsp from "node:fs/promises";
import fs from "node:fs";
import url from "node:url";
import path from "node:path/posix";
import yargs from "yargs";
import { normalizePath } from "vite";

import { mkdir, readdir, readJSON } from "./lib.mjs";

const __filename = url.fileURLToPath(import.meta.url);
const langDist = "public/lang";
const langSource = "lang";

// Only handle commands if this script was executed directly
if (process.argv[1] === __filename) {
  yargs(process.argv.slice(2))
    .demandCommand(1, 1)
    .command({
      command: "build [languages...]",
      describe: "Build language files",
      handler: async (argv) => {
        if (argv.languages?.length) {
          await Promise.allSettled(argv.languages.map((language) => buildLanguageFile(language)));
        } else {
          await buildLanguageFiles();
        }
      },
    })
    .parse();
}
/**
 * @typedef {Record<string, string | Translation>} Translation
 */

/**
 * Merges additional files (e.g. help browser files) into language .json files
 *
 * @param {Record<"info" | "warn" | "error", (any) => void>} [logger=console] - A logger to use, defaults to `console`
 * @returns {Promise<{values: {language: string, content: Translation}[], errors: LanguageFileError[]}>} - An array of objects containing their language and their file's content
 */
export async function buildLanguageFiles({ logger = console } = {}) {
  const baseFileNames = await readdir(langSource);
  const languageFiles = baseFileNames.filter((fileName) => fileName.endsWith(".json"));
  const baseImageFiles = await getImageData();
  const languagePromises = languageFiles.map((fileName) =>
    buildLanguageFile(path.basename(fileName, ".json"), { logger, baseImageFiles })
  );
  const languageResults = await Promise.all(languagePromises);
  return {
    values: languageResults.filter((result) => "content" in result),
    errors: languageResults.filter((result) => "error" in result),
  };
}

async function getImageData() {
  // Treat English image files as canonical source, map wiki path to localisation path
  const enHelpImageDirectory = await readdir("help/en/img");
  const imageFileExtensions = [".jpg", ".webp"];
  return enHelpImageDirectory
    .filter((file) => imageFileExtensions.some((extension) => file.endsWith(extension)))
    .map((imageFile) => ({
      jsonPath: `PF1.Help/img/${imageFile}`,
      jsonValue: `help/en/img/${imageFile}`,
      fileName: imageFile,
    }));
}

/**
 * @typedef {object} BaseImageFile
 * @property {string} jsonPath - Language file i18n key path
 * @property {string} jsonValue - Actual file path.
 * @property {string} fileName - Image base file name
 */

/**
 * Merges additional files (e.g. help browser files) into language .json files
 *
 * @param {string} language - The language whose file is to be built
 * @param {object} [options]
 * @param {Record<"info" | "warn" | "error", (any) => void>} [options.logger=console] - A logger to use, defaults to `console`
 * @param {Array<BaseImageFile>} [options.baseImageFiles] - A list of image files from the English documentation
 * @returns {Promise<{language: string, content: Translation} | LanguageFileError>} - An array of objects containing their language and their file's content
 */
export async function buildLanguageFile(language, { logger = console, baseImageFiles } = {}) {
  await mkdir(langDist);

  baseImageFiles ??= await getImageData();

  const fileName = `${language}.json`;

  try {
    /** @type {object} */
    const rawJson = await readJSON(normalizePath(path.join(langSource, fileName)));

    let helpFiles;
    try {
      const basePath = `help/${language}/`;
      let files = await readdir(basePath, { recursive: true });
      files ??= [];
      helpFiles = files
        .filter((f) => f.endsWith(".md")) // Only MD
        .map((f) => normalizePath(path.join(basePath, f))); // Include base path
    } catch {
      helpFiles = [];
      //logger.info(`No help files for language "${language}"`);
    }

    const helpStrings = await Promise.all(
      helpFiles.map(async (helpFile) => {
        const text = await fsp.readFile(helpFile, "utf8");
        helpFile = helpFile
          .replace(`help/${language}/`, "Help/") // Replace initial path
          .replace(".md", ""); // Omit extension

        const jsonPath = `PF1.${helpFile}`;
        return [jsonPath, text];
      })
    );

    for (const [jsonPath, jsonValue] of helpStrings) {
      rawJson[jsonPath] = jsonValue;
    }

    if (language === "en") {
      // English image files require no further changes
      for (const { jsonPath, jsonValue } of baseImageFiles) {
        rawJson[jsonPath] = jsonValue;
      }
    } else if (fs.existsSync(`help/${language}/img`)) {
      // Insert localised images by their wiki format path
      let files = await readdir(`help/${language}/img`);
      files = files.filter((file) => baseImageFiles.some(({ fileName }) => file === fileName));

      for (const imageFile of files) {
        rawJson[`PF1.Help/img/${imageFile}`] = `help/${language}/img/${imageFile}`;
      }
    }

    const filePath = normalizePath(path.join(langDist, fileName));
    logger.info(`Writing ${filePath}`);
    await fsp.writeFile(filePath, JSON.stringify(rawJson, undefined, 2));
    return { language, content: rawJson };
  } catch (e) {
    const error = new LanguageFileError(`Error writing ${fileName}: ${e.message}`, {
      language,
      stack: e.stack,
    });
    logger.error(error);
    return error;
  }
}

class LanguageFileError extends Error {
  constructor(message, { language, stack }) {
    super(message);
    this.name = "LanguageFileError";
    this.language = language;
    this.stack = stack;
  }
}
