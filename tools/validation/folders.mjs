/**
 * Ensure folders used in compendiums exist and aren't empty.
 */

import fs from "node:fs";
import * as yaml from "js-yaml";
import { Listr, ListrErrorTypes } from "listr2";

const manifest = JSON.parse(fs.readFileSync("public/system.json", { encoding: "utf8" }));
const MANIFEST_PACK_NAMES = new Set((manifest.packs ?? []).map((p) => p.name));

function scan(folder, recursive) {
  return fs.readdirSync(folder, { withFileTypes: true, recursive });
}

function analyzePack(folders, entries) {
  const issues = [];

  const usedFolders = new Set();
  for (const entry of entries.values()) {
    if (!entry.folder) continue;

    usedFolders.add(entry.folder);

    if (!folders.has(entry.folder)) {
      issues.push(`Missing folder! ${entry.name} [${entry.path}]`);
    }
  }

  for (const folder of folders.values()) {
    if (!folder.folder) continue;
    usedFolders.add(folder.folder);
  }

  for (const folder of folders.values()) {
    if (!usedFolders.has(folder.id)) {
      issues.push(`Empty folder! ${folder.name} [${folder.path}]`);
    }
  }

  return issues;
}

async function scanPack(pack) {
  const folders = new Map();
  const entries = new Map();

  const packPath = `packs/${pack.name}`;

  /**
   * Analyze Pack Entry
   *
   * @param {fs.Dirent} dirent
   * @param parent
   */
  async function analyzeFile(dirent) {
    if (!dirent.isFile() || !dirent.name.endsWith(".yaml")) return;

    const entryPath = `${dirent.parentPath}/${dirent.name}`.replaceAll("\\", "/");

    const contents = await fs.promises.readFile(entryPath, { encoding: "utf8" });
    const yamlData = yaml.load(contents);
    if (!yamlData || typeof yamlData !== "object" || typeof yamlData._key !== "string") return;
    const { _id: id, name, folder, _key } = yamlData;

    const [_, collection] = _key.split("!");

    const entry = {
      id,
      name,
      path: entryPath,
      folder,
      collection,
    };

    switch (collection) {
      case "tables":
      case "macros":
      case "actors":
      case "items":
        if (folder) entries.set(id, entry);
        break;
      case "folders":
        folders.set(id, entry);
        break;
    }
  }

  await Promise.all(scan(packPath, true).map(analyzeFile));

  return analyzePack(folders, entries);
}

new Listr(
  scan("packs", false)
    .filter((pack) => pack.isDirectory() && MANIFEST_PACK_NAMES.has(pack.name))
    .map((pack) => {
      return {
        task: async (_context, task) => {
          task.title = pack.name;
          const issues = await scanPack(pack);

          if (issues.length) {
            // task.output = issues.join("\n");
            for (const issue of issues) {
              task.report(new Error(issue), ListrErrorTypes.HAS_FAILED);
            }
            // eslint-disable-next-line unicorn/error-message
            throw new Error(); // Fail task itself
          }
        },
      };
    }),
  {
    concurrent: false,
    registerSignalListeners: true, // React to Ctrl-C
    exitOnError: false,
    renderer: "simple",
  },
).run();
