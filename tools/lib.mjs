import fsp from "node:fs/promises";
import fs from "node:fs";

/**
 * Create folder. Ignore errors from it already existing.
 *
 * @param {string} path - Path to create
 * @returns {Promise<undefined>}
 * @throws
 */
export async function mkdir(path) {
  return fsp.mkdir(path).catch((err) => {
    if (err.code !== "EEXIST") throw err;
  });
}

/**
 * @param {string} path
 * @returns {object|undefined} - JSON object or undefined on read error.
 */
export function readJSONSync(path) {
  let data;
  try {
    data = fs.readFileSync(path, { encoding: "utf-8" });
  } catch {
    return;
  }
  return JSON.parse(data);
}

/**
 * @param {string} path
 * @returns {object|undefined} - JSON object or undefined on read error.
 */
export async function readJSON(path) {
  let data;
  try {
    data = await fsp.readFile(path, { encoding: "utf-8" });
  } catch {
    return;
  }
  return JSON.parse(data);
}
