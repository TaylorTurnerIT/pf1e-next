/**
 * Ensure folders used in compendiums exist and aren't empty.
 */

import fs from "node:fs";
import YAML from "js-yaml";
import { Listr, ListrErrorTypes } from "listr2";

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

/**
 * @param {fs.Dirent} folder
 * @param folders
 * @param entries
 */
async function scanFolder(folder, folders, entries) {}

async function scanPack(pack) {
  const folders = new Map();
  const entries = new Map();

  const packPath = `packs/${pack.name}`;

  /**
   * @param {fs.Dirent} dirent
   * @param parent
   */
  async function analyzeFile(dirent) {
    if (!dirent.isFile()) return;

    const entryPath = `${dirent.parentPath}/${dirent.name}`.replaceAll("\\", "/");

    const data = await fs.promises.readFile(entryPath, { encoding: "utf8" });
    const yaml = YAML.load(data);
    const { _id: id, name, folder, _key } = yaml;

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
    .filter((pack) => pack.isDirectory())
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
  }
).run();
