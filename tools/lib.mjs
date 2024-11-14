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

export function readJSONSync(path) {
  const data = fs.readFileSync(path, { encoding: "utf-8" });
  return JSON.parse(data);
}

export async function readJSON(path) {
  const data = await fsp.readFile(path, { encoding: "utf-8" });
  return JSON.parse(data);
}
