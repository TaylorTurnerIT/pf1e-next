/**
 * Refactor i18n
 *
 * Helps restructure all i18n files (lang/*.json) simultaneously.
 *
 * Usage Notes:
 * - ctrl-c to abort
 */

import pc from "picocolors";
import fs from "node:fs";
import path from "node:path/posix";
import process from "node:process";
import * as inquirer from "@inquirer/prompts";
import * as utils from "../utils.mjs";
import fuzzysort from "fuzzysort";

const SOURCE_LANG = "en";
const SOURCE_DIR = "lang";
const LOG_FILE = "i18n-refactor.log.csv";

const SOURCE_FILE = `${SOURCE_LANG}.json`;

const JS_PATTERN = "module/**/*.mjs";
const HBS_PATTERN = "public/templates/**/*.hbs";

const LANG_DATA = {};
const SEARCH_INDEX = new Map();
const collator = new Intl.Collator(SOURCE_LANG, { numeric: true, ignorePunctuation: false });

/**
 * Move history as [source,target] tuples.
 *
 * @type {Array<[string,string]>}
 */
const MOVES = [];

function regenSearchIndex() {
  const source = getSource();

  source.flat = utils.flattenObject(source.json);

  const paths = Object.keys(source.flat);

  SEARCH_INDEX.clear();

  for (const ipath of paths) {
    const parts = ipath.split(".");
    parts.pop();
    const parentPath = parts.join(".");
    const parentValue = utils.getProperty(source.json, parentPath);
    if (typeof parentValue === "object" && !SEARCH_INDEX.has(parentPath)) {
      SEARCH_INDEX.set(parentPath, { path: parentPath, _path: fuzzysort.prepare(parentPath.normalize("NFKD")) });
    }
    SEARCH_INDEX.set(ipath, { path: ipath, _path: fuzzysort.prepare(ipath.normalize("NFKD")) });
  }

  // Delete root entries since they are not allowed to be altered
  for (const key of SEARCH_INDEX.keys()) {
    if (!key.includes(".")) SEARCH_INDEX.delete(key);
  }
}

/**
 * Test if path exists in keys already.
 *
 * @param {string} path
 * @returns {boolean}
 */
function inKeys(path) {
  return path in LANG_DATA[SOURCE_LANG].flat;
}

function getSource() {
  return LANG_DATA[SOURCE_LANG];
}

function initData() {
  console.log("~ Reading lang/*.json...");
  const lang_files = fs
    .readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => f.name)
    .sort((a, b) => collator.compare(a, b));

  if (!lang_files.includes(SOURCE_FILE)) throw new Error(`${SOURCE_FILE} not found!`);

  for (const file of lang_files) {
    const langId = file.split(".", 1)[0];
    const filepath = path.posix.join(SOURCE_DIR, file);
    console.log(`~ Reading ${langId}`);

    const raw = fs.readFileSync(filepath, { encoding: "utf8" });
    const json = JSON.parse(raw);
    LANG_DATA[langId] = {
      file,
      path: filepath,
      json,
      flat: null,
    };
  }

  regenSearchIndex();
  console.log("");
}

/**
 * Read transformation log and apply it to current state.
 */
function readLog() {
  if (!fs.existsSync(LOG_FILE)) return;
  const old = fs.readFileSync(LOG_FILE, { encoding: "utf8" });
  if (!old) return;
  const lines = old.split("\n");
  lines.shift(); // Remove header
  if (!lines.length) return;

  const { json } = getSource();

  console.log("⛬  Reading & re-applying move log to current state...");
  for (let line of lines) {
    line = line.normalize().trim();
    if (!line) continue;

    let [source, target] = line.split(",");
    source = source.trim();
    target = target.trim();

    console.log(`- ${source} -> ${target}`);
    moveEntry(json, source, target, true);
  }
  regenSearchIndex();
  console.log("");
}

class Log {
  #stream;

  constructor() {
    const needHeader = !fs.existsSync(LOG_FILE);
    this.#stream = fs.createWriteStream(LOG_FILE, { flags: "a", flush: true });
    if (needHeader) this.#addHeader();
  }

  #addHeader() {
    this.#stream.write("source,target\n");
  }

  add(source, target) {
    this.#stream.write(`${source},${target}\n`);
  }

  flush() {
    fs.fsyncSync(this.#stream.fd);
  }

  dispose() {
    this[Symbol.dispose]();
  }

  [Symbol.dispose]() {
    this.#stream.end();
  }
}

/**
 * Get snippet of the string, in case it's very long.
 *
 * @param {string} value
 * @returns
 */
function getSnippet(value) {
  if (value.length > 30) return `${value.slice(0, 25).trim()}...`;
  return value;
}

function cleanKey(key) {
  return key
    .replaceAll(/[^a-z0-9.]+/gi, "")
    .trim()
    .replaceAll(/\s+|-{2,}/g, "");
}

/**
 * Query destination path
 *
 * @param source
 * @returns {any} - Listr Task
 */
async function queryTarget(source) {
  // Prefill with source but last part removed
  const prefill = source.split(".").slice(0, -1).join(".");

  return inquirer.input({
    message: "Destination:",
    default: `${prefill}.`,
    prefill: "editable",
    validate: (input) => {
      input = input.normalize("NFKD");
      if (!input.startsWith("PF1.")) return "Must have system prefix.";
      const clean = cleanKey(input);
      if (clean !== input) return `Input is not safe. Cleaning results in: "${clean}"`;
      if (input.endsWith(".")) return "Must not end in period!";
      if (input.includes("..")) return "Excess periods!";
      // Determine if this would cause JSON structure to break or values to be lost.
      const { json } = getSource();
      const parts = input.split(".");
      while (parts.length > 1) {
        parts.pop();
        const path = parts.join(".");
        const value = utils.getProperty(json, path);
        if (typeof value === "object") break; // Object is OK
        // String is not fine, except when nesting it deeper
        if (typeof value === "string" && path !== source) return `Conflict! ${path}: "${getSnippet(value)}"`;
      }
      return true;
    },
  });
}

/**
 * Get search entry for inquirer
 *
 * @param {object} entry
 * @param {object} json
 * @returns {object}
 */
function getSearchEntry(entry, json) {
  let value = utils.getProperty(json, entry.path);
  value = typeof value === "object" ? "{}" : getSnippet(value);
  return {
    value: entry.path,
    name: `${entry.path} : ${value}`,
  };
}

/**
 * Query source path
 *
 * @returns {any} - Listr Task
 */
async function querySource() {
  const { json } = getSource();
  return inquirer.search({
    message: "Source:",
    source: (input) => {
      if (!input) return [...SEARCH_INDEX.values()].map((e) => getSearchEntry(e, json));

      const results = fuzzysort
        .go(input.normalize("NFKD"), [...SEARCH_INDEX.values()], { key: "_path", threshold: 0.5 })
        .sort((a, b) => {
          // Sort by score first, then alphabetically by name
          if (a.score === b.score) return collator.compare(a.obj.path, b.obj.path);
          else return b.score - a.score;
        })
        .map((match) => getSearchEntry(match.obj, json));

      return results;
    },
  });
}

/**
 * Move entry in specified JSON
 *
 * @param {object} json – JSON
 * @param {string} source - Source path
 * @param {string} target - Target path
 * @param {boolean} record - Add to move history
 */
function moveEntry(json, source, target, record = false) {
  if (record) MOVES.push([source, target]);

  const value = utils.getProperty(json, source);
  if (value === undefined) return; // Nothing to move
  // Unset first to avoid unwanted recursive transformations
  utils.unsetProperty(json, source, true);
  utils.setProperty(json, target, value);
}

/**
 * Save move
 *
 * @param {string} source
 * @param {string} target
 */
function recordMove(source, target) {
  const { json } = getSource();

  moveEntry(json, source, target, true);

  log.add(source, target);
  regenSearchIndex();
}

function writeJSONs() {
  for (const [id, { json, file, path: filepath }] of Object.entries(LANG_DATA)) {
    console.log(`= Writing ${file}`);
    if (id !== SOURCE_LANG) {
      for (const [source, target] of MOVES) {
        try {
          moveEntry(json, source, target, false);
        }
        catch (err) {
          throw new Error(`Failed to move "${source}" to "${target}"`, { cause: err });
        }
      }
    }

    fs.writeFileSync(filepath, JSON.stringify(json, null, 2) + "\n");
  }
  console.log("");
}

/**
 * Remove keys from secondary language files
 */
function pruneJSONs() {
  const LANG_KEYS = new Set(Object.keys(LANG_DATA));
  LANG_KEYS.delete(SOURCE_LANG);

  const { json: source } = getSource();

  for (const key of LANG_KEYS) {
    const { json, file, path: filepath } = LANG_DATA[key];

    const flat = utils.flattenObject(json);
    console.log(`= Pruning ${file}`);
    for (const [path, value] of Object.entries(flat)) {
      const sourceValue = utils.getProperty(source, path);
      if (sourceValue === undefined || typeof sourceValue !== typeof value) {
        utils.unsetProperty(json, path);
      }
    }

    fs.writeFileSync(filepath, JSON.stringify(json, null, 2));
  }
}

/**
 * Refactor JS/HBS file
 *
 * Can not deal with partial matches.
 *
 * @param {string} file
 * @param moves
 * @returns {void}
 */
async function refactorFile(file, moves) {
  const text = await fs.promises.readFile(file, { encoding: "utf8" });
  if (!text.includes("PF1.")) return;

  const newText = text.replaceAll(/PF1\.[a-z0-9_.-]+/gi, (match) => moves.get(match) ?? match);

  if (newText !== text) {
    fs.writeFileSync(file, newText, { encoding: "utf8" });
  }
}

/**
 * Apply translation changes to JS/HBS files
 */
async function refactorCodebase() {
  const moves = new Map(MOVES);

  const jsFiles = fs.promises.glob(JS_PATTERN);
  for await (const file of jsFiles) {
    await refactorFile(file, moves);
  }

  const hbsFiles = fs.promises.glob(HBS_PATTERN);
  for await (const file of hbsFiles) {
    await refactorFile(file, moves);
  }
}

const actionChoices = {
  add: {
    name: "Add",
    description: "Add key move.",
  },
  undo: {
    name: "Undo",
    description: "Undo last move.",
  },
  flush: {
    name: "Flush",
    description: "Flush pending moves.",
  },
  end: {
    name: "End",
    description: "Exit tool.",
  },
  commit: {
    name: "Transform JSONs",
    description: "Commit all logged changes to JSONs.",
  },
  prune: {
    name: "Prune JSONs",
    description: "Remove unrecognized keys from secondary languages.",
  },
  refactor: {
    name: "Refactor JS/HBS",
    description: "Commit all logged changes to JS/HBS.",
  },
};

function getActions(omit = []) {
  omit = new Set(omit);
  const actions = { ...actionChoices };
  for (const key of omit) delete actions[key];
  const result = [];
  for (const [key, info] of Object.entries(actions)) {
    info.value = key;
    result.push(info);
  }
  return result;
}

async function addEntries() {
  let action = "add";
  while (true) {
    let source, target;
    try {
      if (action === "add") {
        source = await querySource();
        target = await queryTarget(source);
      }
    }
    catch (err) {
      if (err.name !== "ExitPromptError") throw err;
      action = "undo"; // Revert action to undo, for smooth behaviour
      console.log("Add cancelled.\n");
    }

    const omit = ["commit"];
    // Remove undo choice if last choice was undo
    if (action === "flush") omit.push("flush", "undo");
    if (action === "undo") omit.push("undo", "flush");
    if (action !== "add") omit.push("flush");

    const choices = getActions(omit);

    action = await inquirer.select({
      message: "Action:",
      default: true,
      choices,
    });

    if (action === "undo") console.log("- Removing: %s -> %s", source, target);
    else if (source && target) recordMove(source, target); // Late save, to avoid complex logic for removing the last line from the log
    if (action === "flush") log.flush();

    if (action === "end") return;
    if (action === "commit") return writeJSONs();
  }
}

/**
 * Initial prompt for quick access to writing JSONs
 *
 * @returns {string}
 */
async function startPrompt() {
  const choices = getActions(["undo", "flush"]);
  const action = await inquirer.select({
    message: "Action:",
    default: true,
    choices,
  });

  if (action === "commit") await writeJSONs();
  if (action === "prune") await pruneJSONs();
  if (action === "refactor") await refactorCodebase();

  return action;
}

// Main loop

initData();
readLog();

using log = new Log();

try {
  const action = await startPrompt();
  if (action === "add") await addEntries();

  console.log("Done!");
}
catch (err) {
  if (err.name !== "ExitPromptError") throw err;
  console.log("Aborted!");
}
