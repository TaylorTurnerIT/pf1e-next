// SPDX-FileCopyrightText: 2021 Johannes Loher
// SPDX-FileCopyrightText: 2022 Ethaks
//
// SPDX-License-Identifier: MIT

import path from "node:path";
import url from "node:url";

import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import fsp from "node:fs/promises";
import fs from "node:fs";

import { mkdir, readJSONSync } from "./lib.mjs";

import { FOUNDRY_CONFIG } from "./foundry-config.mjs";

const __filename = url.fileURLToPath(import.meta.url);

// Configuration

const JSCONFIG_TEMPLATE_PATH = "jsconfig.template.json";

/**
 * The directory that will be linked in Foundry's data directory.
 *
 * @type {string}
 */
const DIST_DIRECTORY = path.resolve("dist");
console.log("Build directory:", DIST_DIRECTORY);

/**
 * The type of Foundry package of this project
 *
 * @type {"module" | "system"}
 */
const PACKAGE_TYPE = "system";

/** The name of the JS config file */
const JS_CONFIG_FILE = "jsconfig.json";

// Command handling

if (process.argv[1] === __filename) {
  yargs(hideBin(process.argv))
    .demandCommand(1, 1)
    .command({
      command: "dist",
      describe: "Link dist directory to Foundry's Data",
      builder: (yargsBuilder) => {
        return yargsBuilder.option("clean", { describe: "Remove link to Foundry's Data" });
      },
      handler: async (argv) => {
        await linkPackage(argv.clean);
      },
    })
    .command({
      command: "jsconfig",
      describe: "Generate jsconfig.json file",
      builder: (yargsBuilder) => {
        return yargsBuilder.option("clean", { describe: "Remove jsconfig.json file" });
      },
      handler: async (argv) => {
        if (argv.clean) {
          await cleanJsConfig();
          return;
        }

        await generateJsConfig();
      },
    })
    .parse();
}

/**
 * Get the template for the `jsconfig.json` file from `jsconfig.template.json`.
 */
function getJsConfigTemplate() {
  if (!fs.existsSync(JSCONFIG_TEMPLATE_PATH)) {
    throw new Error(`Could not find jsconfig.json.template at ${JSCONFIG_TEMPLATE_PATH}`);
  } else {
    return readJSONSync(JSCONFIG_TEMPLATE_PATH);
  }
}

/**
 * Get the data path of Foundry VTT based on what is configured in {@link FOUNDRY_CONFIG}.
 */
function getDataPath() {
  if (FOUNDRY_CONFIG?.dataPath) {
    if (!fs.existsSync(FOUNDRY_CONFIG.dataPath)) {
      throw new Error("User data path invalid, no Data directory found");
    }
    return FOUNDRY_CONFIG.dataPath;
  } else {
    throw new Error(`No user data path defined in foundryconfig.json`);
  }
}

/**
 * Get the app path of Foundry VTT based on what is configured in {@link FOUNDRY_CONFIG}.
 */
function getAppPath() {
  if (FOUNDRY_CONFIG?.appPath) {
    if (!fs.existsSync(FOUNDRY_CONFIG.appPath)) {
      throw new Error("App path invalid, no app directory found");
    }
    return path.resolve(FOUNDRY_CONFIG.appPath);
  } else {
    throw new Error(`No app path defined in foundryconfig.json`);
  }
}

/**
 * Get the name/id of the package based on its manifest file.
 */
function getPackageName() {
  if (!fs.existsSync(path.join("public", `${PACKAGE_TYPE}.json`))) {
    throw new Error(`Could not find ${PACKAGE_TYPE}.json`);
  }
  const manifest = readJSONSync(path.join("public", `${PACKAGE_TYPE}.json`));
  const name = manifest.id || manifest.name;
  if (!name) {
    throw new Error(`Could not find name in ${PACKAGE_TYPE}.json`);
  }
  return name;
}

/**
 * Link the built package to the user data folder.
 *
 * @param {boolean} clean Whether to remove the link instead of creating it
 */
async function linkPackage(clean) {
  const linkDirectory = path.resolve(getDataPath(), "Data", `${PACKAGE_TYPE}s`, getPackageName());

  if (clean) {
    console.log(`Removing link to built package at ${linkDirectory}.`);
    await fsp.remove(linkDirectory);
  } else if (!fs.existsSync(linkDirectory)) {
    console.log(`Linking built package to ${linkDirectory}.`);
    await mkdir(path.resolve(linkDirectory, ".."));
    await fsp.symlink(DIST_DIRECTORY, linkDirectory);
  }
}

/**
 * Generates a `jsconfig.json` file in the project's root directory.
 */
async function generateJsConfig() {
  const content = getJsConfigTemplate();

  // Only add appPath if at least some value is set _and_ a path should be created
  // If one should be created, but no value is set, silently do nothing
  if (FOUNDRY_CONFIG.appPath) {
    const appPath = getAppPath();
    content.compilerOptions.paths["@foundry/*"] = [path.resolve(appPath, "resources", "app", "*")];
  }

  console.log(`Writing ${JS_CONFIG_FILE}`);
  await fsp.writeFile(JS_CONFIG_FILE, JSON.stringify(content, null, 2), () => {});
}

/** Remove the jsconfig.json file if it exists */
async function cleanJsConfig() {
  if (!fs.existsSync(JS_CONFIG_FILE)) {
    console.log(`${JS_CONFIG_FILE} does not exist, no need to clean.`);
    return;
  }

  console.log(`Removing ${JS_CONFIG_FILE}.`);
  await fsp.remove(JS_CONFIG_FILE);
}
