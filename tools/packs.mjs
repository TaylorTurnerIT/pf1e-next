import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path/posix";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { Listr } from "listr2";
import pc from "picocolors";
import * as yaml from "js-yaml";
import * as fvtt from "@foundryvtt/foundryvtt-cli";
import { execFile } from "node:child_process";

import * as utils from "./utils.mjs";
import { getDefaultData, KEEP, DELETE } from "./pack-default-data.mjs";
import { ViteLoggerPF } from "./vite-logger.mjs";

import { mkdir } from "./lib.mjs";

import "./shims.mjs";
import * as systemConfig from "../module/config.mjs";

const logger = new ViteLoggerPF(console);
const PACK_SRC = "packs";
const PACK_DEST = "packs";
const PACK_LIVE = `dist/${PACK_DEST}`;
const PACK_PUBLIC = `public/${PACK_DEST}`;

import manifest from "../public/system.json" with { type: "json" };

/**
 * Normalize path to use posix slashes.
 *
 * path.normalize() gives platform specific slashes which can become inconsistent with other posix paths.
 *
 * @param {string} fpath - Path
 * @returns {string}
 */
const normalizePath = (fpath) => fpath.replaceAll("\\", "/");

/**
 * Helper function that resolves a path from the pack source directory
 *
 * Where git backed YAML files are stored.
 *
 * @param {...string} file - String path segments
 * @returns {string} The resolved path
 */
const resolveSource = (...file) => path.join(PACK_SRC, ...file);
/**
 * Helper function that resolves a path from the pack vite public directory
 *
 * Cached version of the packs exist here so they can be copied over on vite build without rebuilding the packs themselves.
 *
 * @param {...string} file - String path segments
 * @returns {string} The resolved path
 */
const resolvePublic = (...file) => path.join(PACK_PUBLIC, ...file);
/**
 * Helper function that resolves a path from the live pack dist directory.
 *
 * This is where modifications happen.
 *
 * @param {...string} file - String path segments
 * @returns {string} The resolved path
 */
const resolveDist = (...file) => path.join(PACK_LIVE, ...file);

const createFilter = (f) => {
  if (f.startsWith("/")) {
    const end = f.lastIndexOf("/");
    const opts = f.slice(end + 1);
    return new RegExp(f.slice(1, end), opts || undefined);
  }
  else {
    return f;
  }
};

const testFilter = (f, value) => {
  if (f instanceof RegExp) return f.test(value);
  else return value.includes(f);
};

// Only handle commands if this script was executed directly
if (import.meta.main) {
  yargs(hideBin(process.argv))
    .version(false)
    .demandCommand(1, 1, "You must specify a valid command")
    .strict()
    .command({
      command: "extract [packs..]",
      describe: "Extract Foundry database contents into source yaml files.",
      builder: (yargs) =>
        yargs
          // Limit extraction to certain packs
          .positional("packs", { describe: "Limit extraction to the defined packs", type: "string" })
          // Option to overwrite the default `reset` option
          .option("keepDeleted", {
            alias: "k",
            type: "boolean",
            description: "Keep entries on disk that were deleted from the database.",
          })
          // Require certain change to be present for extraction
          .option("require", { alias: "r", description: "Require certain change to be present.", array: true })
          // Filter extracted entries
          .option("filter", { alias: "f", description: "Glob filter", array: true })
          .option("format", { description: "Automatically format extracted content.", type: "boolean", default: true }),
      handler: async (argv) => {
        if (argv.filter || argv.require) argv.keepDeleted = true;
        // Init filters
        argv.filter = argv.filter?.map((arg) => createFilter(arg));
        if (argv.filter?.length) logger.info("Content filters: " + argv.filter.join(", "));
        argv.require = argv.require?.map((arg) => createFilter(arg));
        if (argv.require?.length) logger.info("Required content: " + argv.require.join(", "));

        await extractPacks(argv.packs, {
          reset: !argv.keepDeleted,
          filters: argv.filter,
          required: argv.require,
          format: argv.format,
          verbose: argv.verbose,
        });
      },
    })
    .command({
      command: "compile [packs..]",
      describe: "Compile yaml files from source into Foundry database.",
      builder: (yargs) =>
        yargs
          // Limit compiling to certain packs
          .positional("packs", { describe: "Limit compilation to the defined packs", type: "string" })
          // Option to overwrite the default `reset` option
          .option("live", {
            alias: "l",
            type: "boolean",
            description: "Copy to dist (live packs) also.",
          }),
      handler: async (argv) => {
        await compilePacks(argv.packs, { live: argv.live, verbose: argv.verbose });
      },
    })
    .option("verbose", {
      alias: "v",
      type: "boolean",
      default: false,
      desc: "Verbose output, extremely slow.",
    })
    .help()
    .parse();
}

function isWriteLocked(packpath) {
  try {
    const fd = fs.openSync(path.join(packpath, "LOCK"), "r+");
    fs.closeSync(fd);
    return false;
  }
  catch (err) {
    if (err.code === "ENOENT") return false;
    else if (["EBUSY", "EPERM", "EACCES"].includes(err.code)) {
      logger.error("Database locked by another process (e.g. Foundry)");
    }
    else {
      logger.error("Database is not accessible; cause unknown: %s\n%s", pc.bold(err.code), err.message);
    }
    return true;
  }
}

/**
 * Format extracted packs
 *
 * @param {string} [pack]
 * @returns {Promise<void>}
 */
async function formatPack(pack) {
  return execFile("dprint", ["fmt", `packs/${pack}/**/*.yaml`]);
}

/**
 * Extracts dbs from {@link PACK_DEST} into {@link PACK_SRC}
 * If no packs are specified, all packs are extracted.
 *
 * @param {string[]} packNames - The names of the packs to extract
 * @param {object} [options={}] - Additional options to augment the behavior.
 * @param {boolean} [options.reset] - Whether to remove files not present in the db
 * @param {string[]} [options.filters] - Filters for what files to extract
 * @returns {Promise<PackResult[]>} An array of pack results
 */
async function extractPacks(packNames = [], options = {}) {
  logger.info("Extracting packs...");
  const t0 = performance.now();

  const issues = {};

  const entries = await fsp.readdir(resolveDist(), { withFileTypes: true });
  // Only include directories
  const packDirs = entries.filter((packDir) => packDir.isDirectory());

  // Test if packs exists and can be accessed
  if (packDirs.length === 0) return void logger.error("Nothing to extract; have you run build yet?");
  const testPath = path.join("dist", "packs", packDirs[0]?.name);
  if (isWriteLocked(testPath)) return;

  // Filter packs if told to do so
  const packs = [];
  if (packNames.length > 0) {
    for (const name of packNames) {
      const p = packDirs.find((p) => p.name === name);
      if (p) packs.push(p);
      else logger.error(`"${pc.bold(name)}" does not exist in packs.`);
    }
  }
  else {
    packs.push(...packDirs);
  }

  const tasks = new Listr(
    packs.map((packDir) => {
      return {
        task: async (_, task) => {
          let entries = 0;
          if (options.verbose)
            task.title = `Extracting ${pc.cyan(packDir.name)} ` + pc.dim("– Initializing...");
          else
            task.title = `Extracting ${pc.cyan(packDir.name)}...`;

          const processFile = (fn, _isFile) => {
            entries += 1;
            if (options.verbose) {
              task.title = `Extracting ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries): ${pc.cyan(fn)}`);
            }
          };

          let packResult;
          try {
            packResult = await extractPack(packDir.name, options, processFile);
          }
          catch (err) {
            // Pack is already opened by another process (e.g. Foundry)
            if (err.code === "LEVEL_ITERATOR_NOT_OPEN") {
              throw new Error(`Access denied to ${packDir.name}`, { cause: err });
            }
            throw err;
          }

          const yellowSign = pc.yellow("\u{26a0}");
          const redSign = pc.red("\u{26a0}");
          const packIssues = [];

          const { addedFiles, removedFiles, conflicts } = packResult;

          if (addedFiles.length > 0) {
            packIssues.push(`${pc.green("\u{26a0}")} Added ${pc.bold(addedFiles.length)} files:`);
            const addedFilesMsg = addedFiles.map((f) => path.basename(f)).join(", ");
            packIssues.push(pc.dim(addedFilesMsg));
          }

          if (removedFiles.size > 0 && !options.filters?.length && !options.required?.length) {
            if (options.reset) {
              packIssues.push(`${yellowSign} Removed ${pc.bold(removedFiles.size)} files without DB entry:`);
            }
            else {
              packIssues.push(`${yellowSign} Found ${pc.bold(removedFiles.size)} files without DB entry:`);
            }
            /** @type {string} */
            const removeFilesMsg = removedFiles.map((f) => path.basename(f)).join(", ");
            packIssues.push(pc.dim(removeFilesMsg));
          }

          const conflictCount = Object.keys(conflicts).length;
          if (conflictCount) {
            packIssues.push(`${redSign} Found ${pc.bold(conflictCount)} ID conflicts:`);
            for (const [id, { files }] of Object.entries(conflicts)) {
              packIssues.push(`${pc.yellow(id)} found in...\n${[...files].map((f) => pc.dim(`- ${f}`)).join("\n")}`);
            }
          }

          if (options.format) {
            task.title = `Formatting ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries)`);
            await formatPack(packDir.name);
          }

          issues[packDir.name] = packIssues;

          if (packIssues.length)
            task.title = `Extracted ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries) with ${pc.yellow(packIssues.length)} issue(s)`);
          else
            task.title = `Extracted ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries)`);
        },
      };
    }),
    // Collect errors is set to false to save resources on things that aren't handled
    { concurrent: true, exitOnError: true, collectErrors: false },
  );

  await tasks.run();

  const t1 = performance.now();
  const s = Math.floor((t1 - t0) / 10) / 100;
  logger.info("Pack extraction complete" + pc.dim(` (in ${s} s)`));

  _printIssues(issues);
}

function _printIssues(issues) {
  const totalIssues = Object.values(issues).reduce((total, cur) => total + cur.length, 0);
  if (totalIssues === 0) return;

  console.log("[ISSUES]");

  let displayedIssues = 0;
  for (const [packId, packIssues] of Object.entries(issues)) {
    const subset = packIssues.slice(0, 20);
    displayedIssues += subset.length;
    console.log(`Pack: ${pc.yellow(packId)}\n` + subset.join("\n"));
    if (displayedIssues >= 20) break;
  }

  if (displayedIssues > 20 && displayedIssues !== totalIssues) {
    const fileName = "pack-extract.log";
    console.log(`Too many issues to show in console, dumping into ${pc.yellow(fileName)}`);

    const issueDump = [`Pack extraction issues ${new Date().toLocaleString()}`, ""];
    for (const [packId, packIssues] of Object.entries(issues)) {
      if (packIssues.length === 0) continue;
      issueDump.push(
        `## Pack: ${packId}`,
        ...packIssues,
        "",
      );
    }

    fs.writeFileSync(fileName, issueDump.join("\n"), { flag: "w" });
  }
}

/**
 * @typedef {object} PackResult
 * @property {string} packName - The name of the db
 * @property {Array<string>} addedFiles - The files written during the extraction
 * @property {Set<string>} removedFiles - The files removed during the extraction
 * @property {Record<string, Set<string>>} conflicts - Conflicts
 */

/**
 * Extracts a single LevelDB, creating a directory with the db's name in {@link PACK_SRC},
 * and storing each entry in its own file.
 *
 * @param {string} packName - The directory name from {@link PACK_DEST}
 * @param {object} [options={}] - Additional options to augment the behavior.
 * @param {boolean} [options.reset] - Whether to remove files not present in the db
 * @param {function} processFile
 * @returns {Promise<PackResult>} The result of the extraction
 */
async function extractPack(packName, options = {}, processFile) {
  // This db directory in PACK_SRC
  const baseName = packName;
  const sourcePath = resolveSource(baseName);
  const distPath = resolveDist(baseName);
  if (!fs.existsSync(distPath)) throw new Error(`${packName} does not exist`);

  // Index of already existing files, to be checked for files not touched with this extraction
  /** @type {Set<string>} */
  const filesBefore = new Set(fs.globSync(path.join(sourcePath, "**/*.yaml")).map((f) => normalizePath(f)));
  /** @type {Set<string>} */
  const touchedFiles = new Set();
  /** @type {Map<string, Set<string>>} */
  const docIds = new Map();
  /** @type {Map<string, Set<string>>} */

  // Find associated manifest pack data
  const packData = manifest.packs.find((p) => {
    if (p.path) return path.basename(p.path) === packName;
    else return p.name === packName;
  });
  if (!packData) logger.warn(`No data found for package ${pc.bold(packName)} within the system manifest.`);

  // Init filters
  await fvtt.extractPack(distPath, sourcePath, {
    transformEntry: (entry) => {
      if (options.filters?.length) {
        const isMatch = options.filters.some((f) => testFilter(f, entry.name));
        if (!isMatch) return false;
      }
      if (options.required?.length) {
        const paths = Object.keys(utils.flattenObject(entry));
        const isMatch = paths.some((path) => options.required.some((f) => testFilter(f, path)));
        if (!isMatch) return false;
      }

      let type = packData?.type;
      if (entry._key.startsWith("!folder")) type = "Folder";

      return sanitizePackEntry(entry, type);
    },
    transformName: (entry, { folder }) => {
      let filename = `${utils.sluggify(entry.name)}.${entry._id}.yaml`;

      // Prefix folders with underscore
      if (entry._key.startsWith("!folder"))
        filename = `_${filename}`;

      // Abuse the callback to avoid having to read and parse the file later
      let file;
      if (folder) file = normalizePath(path.join(sourcePath, folder, filename));
      else file = path.join(sourcePath, filename);

      touchedFiles.add(file);
      if (docIds.has(entry._id)) docIds.get(entry._id).originals.add(file);
      else docIds.set(entry._id, { originals: new Set([file]), files: new Set([file]) });

      const pathname = folder ? normalizePath(path.join(folder, filename)) : filename;
      processFile(pathname, true);
      return pathname;
    },
    transformFolderName: (entry) => {
      return utils.sluggify(entry.name);
    },
    folders: true,
    yaml: true,
    yamlOptions: {
      sortKeys: true, // Prevent random key drift
    },
  });

  const filesAfter = fs.globSync(path.join(sourcePath, "**/*.yaml")).map((f) => normalizePath(f));

  // Find all untouched files whose IDs could not be retrieved while extracting
  // Redundant?
  await Promise.all(
    filesAfter
      .filter((f) => !touchedFiles.has(f))
      .map(async (file) => {
        const content = await fsp.readFile(file);
        const parsed = yaml.load(content);
        const { _key, _id } = parsed;
        const idFromKey = _key?.split("!").at(-1);
        if (idFromKey !== _id) throw new Error(`ID mismatch in ${file}: ${idFromKey} !== ${_id}`);
        if (docIds.has(_id)) docIds.get(_id).files.add(file);
        else docIds.set(_id, { files: new Set([file]) });
      }),
  );

  // Array of Sets containing conflicting files
  // const conflicts = [...ids.values()].filter((f) => f.size > 1);
  const conflicts = Object.fromEntries([...docIds].filter(([, { files }]) => files.size > 1));
  const conflictingFileNames = new Set(Object.values(conflicts).flatMap(({ files }) => [...files].map((f) => f)));

  // Find all files that were added by this run
  const addedFiles = filesAfter.filter((f) => !filesBefore.has(f));

  // Find all files that were not touched by this run (and thus are candidates for deletion);
  // exclude conflicting files, as they have to be checked manually
  const removedFiles = [];
  for (const f of filesBefore) {
    if (!touchedFiles.has(f)) removedFiles.push(f);
  }

  if (options.reset) {
    await Promise.all(
      [...removedFiles].map((f) => {
        if (f.endsWith(".yaml")) return fsp.unlink(f);
      }),
    );
    // TODO: Remove directories if empty?
  }

  return { packName, addedFiles, removedFiles, conflicts };
}

/**
 * Clean up Foundry's `_stats` entry to contain only the bare minimum.
 *
 * @param {object} entry - Document object
 * @param {Array<string>} keep - Extra keys to keep
 */
function sanitizeStats(entry, keep = []) {
  if (!entry._stats) return;

  keep.push("coreVersion", "createdTime"); // Ensure Foundry migration plays nice
  if (entry.flags?.pf1?.container) keep.push("compendiumSource");

  for (const [key, value] of Object.entries(entry._stats)) {
    if (keep.includes(key) && value !== null) continue;
    delete entry._stats[key];
  }

  if (utils.isEmpty(entry._stats)) delete entry._stats;
}

function sanitizeFolder(folder) {
  if (!folder.description) delete folder.description;
  if (!folder.color) delete folder.color;
  if (!folder.folder) delete folder.folder;
  if (utils.isEmpty(folder.flags)) delete folder.flags;
}

/**
 * Allowed core fields, the rest are stripped
 */
const ALLOWED_CORE_FIELDS = {
  common: new Set(/** @type {const} */ ([
    "name",
    "type",
    "img",
    "flags",
    "system",
    "_id",
    "_key",
    "_stats",
    "folder",
  ])),
  Actor: new Set(/** @type {const} */ ([
    "items",
    "prototypeToken",
    "effects",
  ])),
  Item: new Set(/** @type {const} */ ([
    "effects",
  ])),
  Token: new Set(/** @type {const} */ ([
    "light",
    "sight",
    "texture",
    "height",
    "width",
  ])),
  ActiveEffect: new Set(/** @type {const} */ ([
    "showIcon",
    "duration",
    "transfer",
    "tint",
    "statuses",
  ])),
  JournalEntry: new Set(/** @type {const} */ ([
    "pages",
    "sort",
    "categories",
  ])),
  JournalEntryPage: new Set(/** @type {const} */ ([
    "sort",
    "text",
    "title",
    "category",
  ])),
  JournalEntryCategory: new Set(/** @type {const} */ ([
    "sort",
  ])),
  RollTable: new Set(/** @type {const} */ ([
    "description",
    "replacement",
    "results",
    "displayRoll",
    "formula",
  ])),
  Macro: new Set(/** @type {const} */ ([
    "command",
  ])),
};

function getAllowedCoreFields(entry, documentName) {
  const allowed = ALLOWED_CORE_FIELDS[documentName];
  if (allowed) return ALLOWED_CORE_FIELDS.common.union(allowed);

  // Non-matching types should not cull anything
  return null;
}

function sanitizeItem(entry) {
  // Compact DR/ER
  if (entry.system.dr) {
    for (const e of entry.system.dr) {
      if (!e.types?.length) delete e.types;
    }
  }
  if (entry.system.eres) {
    for (const e of entry.system.eres) {
      if (!e.types?.length) delete e.types;
    }
  }

  // Delete ammo type when empty
  if (!entry.system.ammo?.type) {
    delete entry.system.ammo?.type;
  }

  if ("actions" in entry.system) {
    for (const action of Object.values(entry.system.actions)) {
      enforceTemplate(action, { documentName: "pf1Action" });
      sanitizeAction(action);
    }
  }

  if ("changes" in entry.system) {
    for (const ch of Object.values(entry.system.changes)) {
      enforceTemplate(ch, { documentName: "pf1Change" });
    }
  }

  switch (entry.type) {
    case "skill":
      _sanitizeItemSkill(entry);
      break;
  }

  utils.cullEmpty(entry);
}

function _sanitizeItemSkill(entry) {
  for (const [key, value] of Object.entries(entry.system)) {
    if (!value) delete entry.system[key];
  }
}

function sanitizeActor(entry) {
  enforceTemplate(entry, { documentName: "Actor" });

  switch (entry.type) {
    case "character":
    case "npc":
      _sanitizeCharacter(entry);
      break;
  }
}

/**
 * Sanitize `character` or `npc` actor
 *
 * @param {object} entry
 */
function _sanitizeCharacter(entry) {
  // Reduce excess skill info
  if (entry.system.skills) {
    if (Object.values(entry.system.skills ?? {}).some((sk) => sk.rank)) {
      // Prune individual skill data
      for (const [key, skl] of Object.entries(entry.system.skills)) {
        const cfg = systemConfig.skills[key];
        if (cfg?.ability === skl.ability) {
          delete skl.ability;
        }
        if (cfg?.rt === skl.rt) delete skl.rt;

        if (skl.rank === 0) delete skl.rank;

        for (const subSkl of Object.values(skl.subSkills ?? {})) {
          if (cfg?.rt === subSkl.rt) delete subSkl.rt;
          if (subSkl.rank === 0) delete subSkl.rank;
        }

        utils.cullEmpty(skl);
      }
    }
    else {
      // Remove skills structure if it has nothing with ranks
      delete entry.system.skills;
    }
  }

  utils.cullEmpty(entry, [["system", "skills"]]);
}

function sanitizeAction(action) {
  // Special cleanup
  if (!action.ability?.damage) delete action.ability?.damageMult;
  if (utils.isEmpty(action.ability)) delete action.ability;

  if (action.activation?.cost === null) {
    delete action.activation.cost;
  }
  if (action.activation?.unchained?.cost === null) {
    delete action.activation.unchained.cost;
  }
}

/**
 * Clean Macro document entry
 *
 * @param {object} macro - Macro data
 */
function sanitizeMacro(macro) {
  delete macro.author; // Meaningless for end users
  delete macro.scope; // No purpose
  delete macro.sort; // Content is not manually sorted
}

function sanitizeActiveEffect(entry) {
  if (!entry.statuses?.length) delete entry.statuses;
  if (entry.duration?.value === null) delete entry.duration;

  if (entry.system.changes) {
    for (const ch of entry.system.changes) {
      if (ch.priority === null) delete ch.priority;
      if (ch.phase === "initial") delete ch.phase;
    }
  }

  if (entry.transfer === false) delete entry.transfer;

  if (entry.tint === "#ffffff") delete entry.tint;
}

/**
 * Sanitize HTML
 *
 * Replace unicode non-breaking spaces that are poorly supported by yaml.
 *
 * @param {string} text
 * @param {boolean} html
 * @returns {string}
 */
function sanitizeHTML(text, html = true) {
  return text.replaceAll(" ", html ? "&nbsp;" : " ");
}

/**
 * Santize pack entry.
 *
 * This resets an entry's permissions to default and removes all non-pf1 flags.
 *
 * @param {object} entry Loaded compendium content.
 * @param {string} [documentType] The document type of the entry, determining which data is scrubbed.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.childDocument] - Is this document within another?
 * @param {object} [options.parent] - Parent entry for child documents
 * @returns {object} The sanitized content.
 */
function sanitizePackEntry(entry, documentType = "", { childDocument = false, parent } = {}) {
  // Special handling for folders
  if (entry._key?.startsWith("!folders")) {
    sanitizeFolder(entry);
    return entry;
  }

  const allowedCoreFields = getAllowedCoreFields(entry, documentType);
  if (allowedCoreFields) {
    for (const key of Object.keys(entry)) {
      if (!allowedCoreFields.has(key)) delete entry[key];
    }
  }

  sanitizeStats(entry, childDocument ? ["compendiumSource"] : undefined);

  // Always delete system migration marker
  delete entry.flags?.pf1?.migration;

  // Delete lingering abundant flag
  delete entry.flags?.pf1?.abundant;

  // Remove non-system/non-core flags
  if (entry.flags) {
    for (const key of Object.keys(entry.flags)) {
      if (!["pf1", "pf1-next", "core"].includes(key)) delete entry.flags[key];
    }
    if (utils.isEmpty(entry.flags)) delete entry.flags;
  }

  const htmlFieldsByType = {
    Actor: ["system.details.biography.value", "system.details.notes.value"],
    Item: ["system.description.value", "system.description.unidentified"],
    JournalEntryPage: ["text.content"],
  };

  const htmlFields = htmlFieldsByType[documentType] ?? [];
  for (const field of htmlFields) {
    const text = utils.getProperty(entry, field);
    if (typeof text === "string") {
      utils.setProperty(entry, field, sanitizeHTML(text));
    }
  }

  switch (documentType) {
    case "Actor":
      sanitizeActor(entry);
      break;
    case "Item":
      sanitizeItem(entry);
      break;
    case "JournalEntry":
      if (entry.pages?.length > 0) {
        for (const page of entry.pages) {
          sanitizePackEntry(page, "JournalEntryPage", { childDocument: true, parent: entry });
        }
      }
      if (entry.categories?.length > 0) {
        for (const category of entry.categories) {
          sanitizePackEntry(category, "JournalEntryCategory", { childDocument: true, parent: entry });
        }
      }
      if (!entry.categories?.length) delete entry.categories;
      utils.cullEmpty(entry);
      break;
    case "JournalEntryPage":
      if (utils.isEmpty(entry.image)) delete entry.image;
      if (utils.isEmpty(entry.system)) delete entry.system;
      if (entry.src === null) delete entry.src;
      if (!entry.text?.markdown) delete entry.text?.markdown;
      if (!entry.text?.content) delete entry.text?.content;
      if (!entry.category) delete entry.category;

      delete entry.video; // System doesn't include video
      utils.cullEmpty(entry);
      break;
    case "JournalEntryCategory":
      utils.cullEmpty(entry);
      break;
    case "RollTable":
      for (const result of entry.results) {
        sanitizePackEntry(result, "TableResult", { childDocument: true, parent: entry });
      }
      if (!entry.description) delete entry.description;
      utils.cullEmpty(entry);
      break;
    case "TableResult":
      delete entry.drawn; // Drawn state should never be saved
      if (!entry.documentCollection) delete entry.documentCollection;
      if (!entry.img) delete entry.img;
      if (!entry.documentId) delete entry.documentId;
      if (!entry.documentUuid) delete entry.documentUuid;
      if (!entry.description) delete entry.description;
      utils.cullEmpty(entry);
      break;
    case "Macro":
      sanitizeMacro(entry);
      break;
    case "ActiveEffect":
      sanitizeActiveEffect(entry);
      break;
  }

  // Remove folders anyway if null or document is in actor
  if (entry.folder === null || childDocument) delete entry.folder;

  if (["Actor", "Item"].includes(documentType) && entry.effects?.length > 0) {
    for (const effect of entry.effects) {
      sanitizePackEntry(effect, "ActiveEffect", { childDocument: true, parent: entry });
    }

    utils.cullEmpty(entry.effects);
  }

  switch (documentType) {
    case "Actor":
      if (entry.items?.length > 0) {
        // Treat embedded items like normal items for sanitization
        for (const item of entry.items) {
          sanitizePackEntry(item, "Item", { childDocument: true, parent: entry });
        }
      }
      if (entry.prototypeToken) {
        sanitizePackEntry(entry.prototypeToken, "Token", {
          childDocument: true,
          parent: entry,
        });
      }
      break;
    case "Token":
      enforceTemplate(entry, { documentName: "Token", childDocument: true, parent: entry });
      break;
  }

  return entry;
}

/**
 * Enforce a template on an object.
 *
 * @param {object} entry - The data object to be trimmed
 * @param {object} [options={}] - Additional options to augment the behavior.
 * @param {"Actor" | "Item" | "pf1Action" | "pf1Change"} [options.documentName] - The document(-like) name to which this template belongs.
 * @param {boolean} [options.childDocument] - Is this child document of an actor?
 * @param {string} [options.type] - The document type of the object, if it is not already present.
 * @returns {object} A data object which has been trimmed to match the template
 */
function enforceTemplate(entry, options = {}) {
  const template = getDefaultData(entry, options.documentName);

  // Do not enforce templates on documents which do not have them
  if (!entry || !template || !["Actor", "Item", "Token", "pf1Action", "pf1Change"].includes(options.documentName)) return entry;

  // Apply template cleanup
  const flatTemplate = utils.flattenObject(template);
  for (const [path, value] of Object.entries(flatTemplate)) {
    if (value === DELETE) {
      utils.unsetProperty(entry, path);
    }
    else if (value === utils.getProperty(entry, path)) {
      utils.unsetProperty(entry, path);
    }
  }

  // Delete some basic empty values
  const flattened = utils.flattenObject(entry);
  for (const [path, value] of Object.entries(flattened)) {
    const templateValue = utils.getProperty(template, path);

    if (templateValue === KEEP) continue; // Keep value even if it would be deleted by following

    if (value === null || value === "") {
      utils.unsetProperty(entry, path);
    }
    else if (Array.isArray(value) && value.length === 0) {
      utils.unsetProperty(entry, path);
    }
  }

  // Remove empty objects and arrays
  utils.cullEmpty(entry);
}

/**
 * Compiles all directories in {@link PACK_SRC} into dbs in {@link PACK_PUBLIC}
 *
 * @param {string[]} packs
 * @param {object} [options]
 * @param {boolean} [options.live]
 * @param {boolean} [options.verbose]
 * @returns {Promise<void>}
 */
async function compilePacks(packs = null, { live = false, verbose = false } = {}) {
  logger.info("Compiling packs...");
  const t0 = performance.now();
  const DEST = resolvePublic();
  await mkdir(DEST);

  const dirEntries = await fsp.readdir(DEST);

  // Test for running foundry if already built before
  if (dirEntries.length) {
    const testPath = path.join("dist", "packs", dirEntries[0]);
    if (isWriteLocked(testPath)) return;
  }

  await Promise.all(dirEntries.map(async (f) => fsp.rm(resolvePublic(f), { recursive: true })));

  const sourceDirEntries = await fsp.readdir(resolveSource(), { withFileTypes: true });
  const dirs = sourceDirEntries.filter((f) => f.isDirectory());
  const knownPacks = dirs.map((d) => d.name);

  if (packs?.length) {
    packs = packs.filter((p) => knownPacks.includes(p));
  }
  else {
    packs = knownPacks;
  }

  const tasks = new Listr(
    packs.map((pack) => {
      return {
        task: async (_, task) => {
          let entries = 0;

          const dn = PACK_DEST.replace("dist/", "");
          if (verbose)
            task.title = `Compiling ${pc.dim(dn + "/")}${pc.cyan(pack)} ` + pc.dim("– Initializing...");
          else
            task.title = `Compiling ${pc.dim(dn + "/")}${pc.cyan(pack)}...`;

          const rewriteSystemIds = (value) => {
            if (typeof value === "string") {
              if (!value.includes("pf1")) return value;
              return value
                .replaceAll("systems/pf1/", `systems/${manifest.id}/`)
                .replaceAll("Compendium.pf1.", `Compendium.${manifest.id}.`);
            }
            if (Array.isArray(value)) {
              for (let i = 0; i < value.length; i++) value[i] = rewriteSystemIds(value[i]);
              return value;
            }
            if (value && typeof value === "object") {
              for (const key of Object.keys(value)) value[key] = rewriteSystemIds(value[key]);
            }
            return value;
          };

          const processFile = (entry, context) => {
            entries += 1;
            rewriteSystemIds(entry);
            if (verbose) {
              task.title = `Compiling ${pc.dim(dn + "/")}${pc.cyan(pack)} ` + pc.dim(`(${pc.greenBright(entries)} entries): ${pc.cyan(entry.name)}`);
            }
          };

          let packResult;
          try {
            packResult = await compilePack(pack, { processFile });

            if (live) {
              task.output = pc.dim(`CC ${pack} to ${packResult.target}`);
              await fsp.cp(packResult.target, packResult.dist, { recursive: true });
            }
          }
          catch (err) {
            // Pack is already opened by another process (e.g. Foundry)
            if (err.code === "LEVEL_ITERATOR_NOT_OPEN") {
              throw new Error(`Access denied to ${pack}`, { cause: err });
            }
            throw err;
          }

          task.title = `Compiled ${pc.dim(dn + "/")}${pc.cyan(pack)} ` + pc.dim(`(${pc.greenBright(entries)} entries)`);
        },
      };
    }),
    {
      concurrent: true,
      exitOnError: true,
      collectErrors: false,
    },
  );

  await tasks.run();

  const t1 = performance.now();
  const s = Math.floor((t1 - t0) / 10) / 100;
  logger.info("Pack compilation complete" + pc.dim(` (in ${s} s)`));
}

/**
 * Compiles a directory containing yaml files into a leveldb
 * with the directory's name in {@link PACK_DEST}
 *
 * @param {string} name - Name of the db
 * @param {object} [options]
 * @param {Function} [options.processFile]
 * @returns {Promise<void>}
 */
async function compilePack(name, { processFile } = {}) {
  const target = resolvePublic(name);
  if (fs.existsSync(target)) await fsp.rm(target, { recursive: true });
  await fvtt.compilePack(resolveSource(name), target, { recursive: true, yaml: true, transformEntry: processFile });

  return { target, dist: resolveDist(name) };
}
