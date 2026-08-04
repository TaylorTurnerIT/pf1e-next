import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path/posix";
import url from "node:url";
import yargs from "yargs";
import { Listr } from "listr2";
import pc from "picocolors";
import * as yaml from "js-yaml";
import * as fvtt from "@foundryvtt/foundryvtt-cli";
import { execFile } from "node:child_process";

import * as utils from "./utils.mjs";
import {
  getActionDefaultData,
  getChangeDefaultData,
  getTokenDefaultData,
  getCharacterDefaultData,
} from "./pack-default-data.mjs";
import { ViteLoggerPF } from "./vite-logger.mjs";

import { mkdir } from "./lib.mjs";

import "./shims.mjs";
import * as systemConfig from "../module/config.mjs";

const logger = new ViteLoggerPF(console);
const __filename = url.fileURLToPath(import.meta.url);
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
if (process.argv[1] === __filename) {
  yargs(process.argv.slice(2))
    .demandCommand(1, 1, "You must specify a valid command")
    .strict()
    .command({
      command: "extract [packs...]",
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
        });
      },
    })
    .command({
      command: "compile [packs...]",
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
        await compilePacks(argv.packs, { live: argv.live });
      },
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
          task.title = `Extracting ${pc.cyan(packDir.name)} ` + pc.dim("(Initializing...)");

          const processFile = (fn, _isFile) => {
            entries += 1;
            task.title = `Extracting ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries): ${pc.cyan(fn)}`);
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
          const notifications = [];

          const { addedFiles, removedFiles, conflicts } = packResult;

          if (addedFiles.length > 0) {
            notifications.push(`${pc.green("\u{26a0}")} Added ${pc.bold(addedFiles.length)} files:`);
            const addedFilesMsg = addedFiles.map((f) => path.basename(f)).join(", ");
            notifications.push(pc.dim(addedFilesMsg));
          }

          if (removedFiles.size > 0 && !options.filters?.length && !options.required?.length) {
            if (options.reset) {
              notifications.push(`${yellowSign} Removed ${pc.bold(removedFiles.size)} files without DB entry:`);
            }
            else {
              notifications.push(`${yellowSign} Found ${pc.bold(removedFiles.size)} files without DB entry:`);
            }
            /** @type {string} */
            const removeFilesMsg = removedFiles.map((f) => path.basename(f)).join(", ");
            notifications.push(pc.dim(removeFilesMsg));
          }

          const conflictCount = Object.keys(conflicts).length;
          if (conflictCount) {
            notifications.push(`${redSign} Found ${pc.bold(conflictCount)} ID conflicts:`);
            for (const [id, { files }] of Object.entries(conflicts)) {
              notifications.push(pc.dim(`${id} in ${pc.dim([...files].map((f) => f).join(", "))}`));
            }
          }

          if (options.format) {
            task.title = `Formatting ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries)`);
            await formatPack(packDir.name);
          }

          if (notifications.length > 0) {
            task.title = `Extracted ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries)`) + ` with notifications:\n${notifications.join("\n")}`;
          }
          else {
            task.title = `Extracted ${pc.cyan(packDir.name)} ` + pc.dim(`(${pc.greenBright(entries)} entries)`);
          }
        },
      };
    }),
    // Collect errors is set to false to save resources on things that aren't handled
    { concurrent: true, exitOnError: true, collectErrors: false },
  );
  return tasks.run();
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
  const folderIds = new Map();

  // Find associated manifest pack data
  const packData = manifest.packs.find((p) => {
    if (p.path) return path.basename(p.path) === packName;
    else return p.name === packName;
  });
  if (!packData) logger.warn(`No data found for package ${pc.bold(packName)} within the system manifest.`);

  const entries = 0;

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
      return sanitizePackEntry(entry, packData?.type);
    },
    transformName: (entry, { folder }) => {
      const filename = `${utils.sluggify(entry.name)}.${entry._id}.yaml`;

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
 * Clean up Foundry's _stats entry to contain only the bare minimum.
 *
 * @param {object} entry - Document object
 * @param {Array<string>} keep - Extra keys to keep
 */
function sanitizeStats(entry, keep = []) {
  if (!entry?._stats) return;

  keep.push("coreVersion"); // Ensure Foundry migration plays nice

  for (const key of Object.keys(entry._stats)) {
    if (keep.includes(key) && entry._stats[key]) continue;
    delete entry._stats[key];
  }

  if (utils.isEmpty(entry._stats)) delete entry._stats;
}

function sanitizeActiveEffects(effects) {
  for (const ae of effects) {
    sanitizeActiveEffect(ae);

    utils.cullEmpty(ae);
  }
}

function sanitizeFolder(folder) {
  if (!folder.description) delete folder.description;
  if (!folder.color) delete folder.color;
  if (!folder.folder) delete folder.folder;
  if (utils.isEmpty(folder.flags)) delete folder.flags;
}

// Remove Actor/Item top-level keys not part of Foundry's core data model
// For usual documents, this is enforced by Foundry. For inventory items, it is not.
const allowedCoreFields = new Set([
  "name",
  "type",
  "img",
  "flags",
  "items",
  "effects",
  "system",
  "prototypeToken",
  "_id",
  "_key",
  "_stats",
  "folder",
]);

function sanitizeItem(entry) {
  for (const key of Object.keys(entry)) {
    if (!allowedCoreFields.has(key)) delete entry[key];
  }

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

  // Delete non-set weapon properties
  if (["weapon", "attack"].includes(entry.type) && entry.system.properties) {
    for (const [key, have] of Object.entries(entry.system.properties)) {
      if (!have) delete entry.system.properties[key];
    }
  }

  utils.cullEmpty(entry);
}

function sanitizeActor(entry) {
  for (const key of Object.keys(entry)) {
    if (!allowedCoreFields.has(key)) delete entry[key];
  }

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

  if (entry.system.spells) {
    for (const book of Object.values(entry.system.spells)) {
      // TODO: Remove spellbooks with no spells?

      // Remove empty spell levels data
      const levels = Object.values(book.levels ?? {});
      if (levels.every((lvl) => utils.isEmpty(lvl))) {
        delete book.levels;
      }
    }
  }

  if (entry.system.attributes) {
    const saves = entry.system.attributes.savingThrows;
    if (saves) {
      if (saves.fort?.ability === "con") delete saves.fort;
      if (saves.ref?.ability === "dex") delete saves.ref;
      if (saves.will?.ability === "wis") delete saves.will;
      if (utils.isEmpty(saves)) delete entry.system.attributes?.savingThrows;
    }

    // Clear fully default HP info
    for (const id of ["hp", "vigor", "wounds"]) {
      const hp = entry.system.attributes[id];
      if (hp === undefined) continue;
      if (Object.values(hp).every((v) => v === 0)) {
        delete entry.system.attributes[id];
      }
    }
  }

  // Remove default values
  const defaults = utils.flattenObject(getCharacterDefaultData());
  for (const [path, defaultValue] of Object.entries(defaults)) {
    const value = utils.getProperty(entry.system, path);
    if (value === defaultValue) utils.unsetProperty(entry.system, path);
  }

  // TODO: Delete spellbooks with no spells?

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

function sanitizeActiveEffect(ae) {
  sanitizeStats(ae);

  delete ae.changes;
  delete ae.origin;
  delete ae.disabled;

  delete ae.duration?.combat;
  delete ae.duration?.startTime;

  delete ae.description;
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
  // Delete unwanted fields
  delete entry.ownership;

  sanitizeStats(entry, childDocument ? ["compendiumSource"] : undefined);

  if ("effects" in entry) {
    if (entry.effects.length === 0) delete entry.effects;
    else sanitizeActiveEffects(entry.effects);
  }

  // Special handling for folders
  if (entry._key?.startsWith("!folders")) {
    sanitizeFolder(entry);
    return entry;
  }

  // Always delete system migration marker
  delete entry.flags?.pf1?.migration;

  // Delete lingering abundant flag
  delete entry.flags?.pf1?.abundant;

  // Remove non-system/non-core flags
  if (entry.flags) {
    for (const key of Object.keys(entry.flags)) {
      if (!["pf1", "core"].includes(key)) delete entry.flags[key];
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
  }

  // Remove folders anyway if null or document is in actor
  if (entry.folder === null || childDocument) delete entry.folder;

  switch (documentType) {
    case "Actor":
      if (entry.items?.length > 0) {
        // Treat embedded items like normal items for sanitization
        entry.items = entry.items.map((i) => sanitizePackEntry(i, "Item", { childDocument: true, parent: entry }));
      }
      if (entry.prototypeToken) {
        entry.prototypeToken = sanitizePackEntry(entry.prototypeToken, "Token", {
          childDocument: true,
          parent: entry,
        });
      }
      break;
    case "Item":
      if (entry.system.items && Object.keys(entry.system.items).length > 0) {
        // Treat embedded items like normal items for sanitization
        for (const [itemId, itemData] of Object.entries(entry.system.items)) {
          entry.system.items[itemId] = sanitizePackEntry(itemData, "Item", { childDocument: true, parent: entry });
        }
      }
      break;
  }

  if (["Actor", "Item"].includes(documentType) && entry.effects?.length > 0) {
    for (const effect of entry.effects) {
      sanitizePackEntry(effect, "ActiveEffect", { childDocument: true, parent: entry });
    }
  }

  if (documentType === "Token") {
    const defaultData = getTokenDefaultData();
    return enforceTemplate(entry, defaultData, { documentName: "Token", childDocument: true, parent: entry });
  }

  return entry;
}

/**
 * Enforce a template on an object.
 *
 * @param {object} object - The data object to be trimmed
 * @param {object} template - The template to enforce
 * @param {object} [options={}] - Additional options to augment the behavior.
 * @param {"Actor" | "Item" | "Component"} [options.documentName] - The document(-like) name to which this template belongs.
 * @param {"Action" | "Change"} [options.componentName] - The component name to which this template belongs.
 * @param {boolean} [options.childDocument] - Is this child document of an actor?
 * @param {string} [options.type] - The document type of the object, if it is not already present.
 * @returns {object} A data object which has been trimmed to match the template
 */
function enforceTemplate(object, template, options = {}) {
  // Do not enforce templates on documents which do not have them
  if (!object || !template || !["Actor", "Item", "Token", "Component"].includes(options.documentName)) return object;

  // Create a diff of the object and template to remove all default values
  const diff = utils.diffObject(template, object);
  const flattened = utils.flattenObject(diff);

  for (const path of Object.keys(flattened)) {
    // Delete additional properties unless in template or in the exception list
    // ... but remove exceptions anyway if they're null or empty string.
    const inTemplate = utils.hasProperty(template, path);

    const isExempt = false;

    const value = flattened[path];
    if (!inTemplate && (!isExempt || (isExempt && (value === "" || value === null)))) {
      delete flattened[path];
      continue;
    }

    // Delete null values if template has empty string
    const currentValue = utils.getProperty(object, path);
    const templateValue = utils.getProperty(template, path);
    if (templateValue === "" && currentValue === null) delete flattened[path];
    // Delete empty strings in general if they don't default to something more specific
    if (currentValue === "" && !(templateValue?.length > 0)) delete flattened[path];

    const templateHasArray = Array.isArray(templateValue);
    if (templateHasArray) {
      const isEmptyArray = Array.isArray(flattened[path]) && flattened[path].length === 0;
      if (isEmptyArray) delete flattened[path];
    }
  }

  /* -------------------------------------------- */
  /*  Handling components                         */
  /* -------------------------------------------- */
  if ("actions" in flattened && Array.isArray(flattened.actions)) {
    const defaultData = getActionDefaultData();
    flattened.actions = flattened.actions.map((action) => {
      action = enforceTemplate(action, defaultData, { documentName: "Component", componentName: "Action" });

      sanitizeAction(action);

      return action;
    });
  }
  if ("changes" in flattened && Array.isArray(flattened.changes)) {
    const defaultData = getChangeDefaultData();
    flattened.changes = flattened.changes.map((change) =>
      enforceTemplate(change, defaultData, { documentName: "Component", componentName: "Change" }),
    );
    // Delete special cases
    for (const ch of flattened.changes) {
      if (ch.priority === null) delete ch.priority;
    }
  }

  return utils.expandObject(flattened);
}

/**
 * Compiles all directories in {@link PACK_SRC} into dbs in {@link PACK_PUBLIC}
 *
 * @param {string[]} packs
 * @param {object} [options]
 * @param {boolean} [options.live]
 * @returns {Promise<void>}
 */
async function compilePacks(packs = null, { live = false } = {}) {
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

  await Promise.all(packs.map((d) => compilePack(d, { live })));
  const t1 = performance.now();
  const t = Math.floor((t1 - t0) * 10) / 10;
  logger.info("Pack compilation complete" + pc.dim(` (${t} ms)`));
}

/**
 * Compiles a directory containing yaml files into a leveldb
 * with the directory's name in {@link PACK_DEST}
 *
 * @param {string} name - Name of the db
 * @param {object} [options]
 * @param {boolean} [options.live]
 * @returns {Promise<void>}
 */
async function compilePack(name, { live = false } = {}) {
  const dn = PACK_DEST.replace("dist/", "");
  logger.info(`Compiling ${pc.dim(dn + "/")}${pc.bold(name)}`);

  const target = resolvePublic(name);
  if (fs.existsSync(target)) await fsp.rm(target, { recursive: true });
  await fvtt.compilePack(resolveSource(name), target, { recursive: true, yaml: true });

  if (live) {
    logger.info(pc.dim(`CC to ${PACK_LIVE}`));
    fsp.cp(target, resolveDist(name), { recursive: true });
  }
}
