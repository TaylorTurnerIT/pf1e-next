/**
 * Detect YAML alterations in staged files or last commit.
 *
 * Primary purpose of this script is to detect unwanted edits in large commits that alter thousands of files.
 */

import path from "node:path";
import * as pc from "picocolors";
import * as yaml from "js-yaml";
import { simpleGit } from "simple-git";
import { Listr } from "listr2";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";

import { flattenObject } from "./utils.mjs";

const CONCURRENCY = 8;

const git = simpleGit();

const dataModifications = new Set();

const argv = yargs(hideBin(process.argv))
  .strict()
  .version(false)
  .option("staged", {
    alias: "s",
    type: "boolean",
    default: true,
    desc: "Check staged files.",
  })
  .option("last-commit", {
    alias: "lc",
    type: "boolean",
    desc: "Check last commit.",
  })
  .conflicts("staged", "last-commit")
  .help()
  .parse();

const staged = argv.staged ? true : (argv["last-commit"] ? false : true);

await new Listr(
  [
    {
      task: async (context, task) => {
        task.title = "Locating altered YAML files...";

        if (staged) {
          const status = await git.status();
          context.changedFiles = status.modified.filter((file) => file.endsWith(".yaml"));
          task.title = `Found ${pc.green(context.changedFiles.length)} altered staged file(s)`;
        }
        else {
          const diff = await git.diff(["--name-only", "HEAD~1", "HEAD"]);
          context.changedFiles = diff.split("\n").filter((f) => f.match(/\.yaml$/));
          task.title = `Found ${pc.green(context.changedFiles.length)} altered committed file(s)`;
        }
      },
    },
    {
      skip: (context) => {
        if (context.changedFiles.length === 0) {
          return "No files to check.";
        }
      },
      task: async (context, task) => {
        const concurrent = new Map();

        let completed = 0;
        const total = context.changedFiles.length;

        async function handleFile(file) {
          const base = path.posix.basename(file);
          const fd = path.posix.dirname(file);

          const [oldYaml, newYaml] = await Promise.all([git.show([`HEAD~1:${file}`]), git.show([`HEAD:${file}`])]);

          const oldObj = yaml.load(oldYaml);
          const newObj = yaml.load(newYaml);

          const oldFlat = flattenObject(oldObj);
          const newFlat = flattenObject(newObj);

          // eslint-disable-next-line unicorn/prefer-object-iterable-methods
          for (const key of Object.keys(newFlat)) {
            if (!(key in oldFlat) || newFlat[key] !== oldFlat[key]) {
              if (Array.isArray(newFlat[key])) continue; // TODO: Handle arrays
              if (dataModifications.has(key)) continue;
              dataModifications.add(key);
              task.output = `Modified: ${pc.cyan(key)}`;
            }
          }

          completed += 1;
          task.title = `Checked (${pc.yellow(completed)}` + pc.dim(`; ${((completed / total) * 100).toFixed(1)}%`) + `): ${pc.dim(fd)}${pc.dim(path.posix.sep)}${pc.cyan(base)}`;
        }

        for (const file of context.changedFiles) {
          if (concurrent.size >= CONCURRENCY) {
            await Promise.any(concurrent.values());
          }

          const p = handleFile(file);

          concurrent.set(file, p);
          p.then(() => concurrent.delete(file));
        }

        await Promise.all(concurrent.values());

        task.title = "Done checking!";
      },
      rendererOptions: {
        bottomBar: Infinity,
        persistentOutput: true,
      },
    },
  ],
  {
    concurrent: false,
    registerSignalListeners: true, // React to Ctrl-C
  },
).run();
