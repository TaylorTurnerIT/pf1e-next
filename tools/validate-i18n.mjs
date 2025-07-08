/**
 * Maintenance script for detecting unused and missing i18n keys.
 *
 * Requires Bun to execute.
 *
 * Can produce false positives unfortunately, such as with material keys which are built.
 */

const scanTargets = [
  ["**/*.hbs", "public/templates/"],
  ["**/*.mjs", "module/"],
  ["**/*.json", "public/tours/"],
  ["*.mjs", "./"],
];

import fs from "node:fs/promises";
import path from "node:path";

import { Glob } from "bun";

import { flattenObject } from "./utils.mjs";

const manifest = JSON.parse(await fs.readFile("public/system.json"));
const lang = JSON.parse(await fs.readFile("lang/en.json"));
const i18nKeys = new Set(Object.keys(flattenObject(lang)));

/**
 * Scan a folder for files matching a glob pattern.
 *
 * @param {string} pattern - Glob pattern to match files
 * @param {string} folder - Folder to scan
 * @yields {string} - File paths matching the pattern
 */
async function* scan(pattern, folder = ".") {
  const glob = new Glob(pattern);

  for await (const file of glob.scan(folder)) {
    yield file;
  }
}

/**
 * Determine presence of i18n keys in a file.
 *
 * @param {string} file - Path to a file to inspect
 * @returns {Set<string>|false} - Set of i18n keys found in the file or false if none found
 */
async function inspectFile(file) {
  const data = await fs.readFile(file, { encoding: "utf-8" });

  const entries = data.match(/(PF1\.[\w.-]+)/g);
  if (entries) return new Set(entries);
  return false;
}

const unused = new Set([...i18nKeys].filter((k) => k.startsWith("PF1."))); // Unused i18n key
for (const { label } of manifest.packs) unused.delete(label);
const missing = new Set(); // Missing i18n key

for (const [pattern, fpath] of scanTargets) {
  for await (const file of scan(pattern, fpath)) {
    const results = await inspectFile(path.join(fpath, file));
    if (!results) continue;

    for (const entry of results) {
      if (!i18nKeys.has(entry)) missing.add(entry);
      unused.delete(entry);
    }
  }
}

console.log("Missing:", missing);
console.log("Unused:", unused);
