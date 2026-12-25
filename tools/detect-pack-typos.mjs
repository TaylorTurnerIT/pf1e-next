/**
 * Requires `cspell-lib` to be installed to function.
 *
 * ```sh
 * npm install -D cspell-lib
 * ```
 */

import pc from "picocolors";
import fs from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";
import { getProperty } from "./utils.mjs";

let cspell;
try {
  cspell = await import("cspell-lib");
}
catch {
  console.error(
    `${pc.red("Missing optional dependency")} ${pc.cyan("cspell-lib")}. Install it with: ${pc.bold("npm install -D cspell-lib")}`,
  );
  // eslint-disable-next-line unicorn/no-process-exit
  process.exit(1);
}

const UNKNOWN_WORDS_FILE = "unknown-words.txt";

const FIELDS = new Set([
  "system.description.value",
  "system.description.unidentified",
  "system.description.instructions",
]);

const unknownWords = new Set();

const config = await cspell.loadConfig("./cspell.config.yaml");

async function checkText(text) {
  return cspell.spellCheckDocument({
    uri: "random.html",
    text,
    languageId: "html",
    locale: "en",
    config,
  }, {}, config);
}

function collectStrings(obj) {
  const results = [];

  for (const field of FIELDS) {
    const value = getProperty(obj, field);
    if (value) results.push({ key: field, text: value });
  }

  return results;
}

const files = await fs.promises.glob("packs/**/*.yaml");

let n = 0;
for await (const file of files) {
  n++;
  const content = fs.readFileSync(file, "utf8");
  const obj = yaml.load(content);

  const strings = collectStrings(obj);
  if (strings.length === 0) continue;

  for (const { key, text } of strings) {
    const result = await checkText(text);

    if (result.errors?.length) {
      console.error(result.errors);
      throw new Error("cspell failed");
    }
    if (result.issues.length === 0) continue;

    for (const issue of result.issues) {
      unknownWords.add(issue.text);
      console.log(`${pc.dim(path.basename(file))}: ${pc.red(issue.text)}`);
    }
  }
}

console.log("Checked", n, "files");

if (unknownWords.size) {
  fs.writeFileSync(`./${UNKNOWN_WORDS_FILE}`, [...unknownWords].join("\n") + "\n");
  console.log(`Wrote ${pc.cyan(UNKNOWN_WORDS_FILE)} with ${pc.yellow(unknownWords.size)} unknown word(s)`);
}
