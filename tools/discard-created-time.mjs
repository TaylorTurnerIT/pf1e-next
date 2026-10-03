/**
 * Discard createdTime changes in staged compendium files
 */

import pc from "picocolors";
import { simpleGit } from "simple-git";
import fs from "node:fs/promises";
import * as yaml from "js-yaml";
import { Listr } from "listr2";

const git = simpleGit();

const status = await git.status();
const staged = status.modified.filter((file) => file.endsWith(".yaml"));

/**
 * Read a file and reset createdTime in it if it was changed
 *
 * @param {string} path - File path
 * @returns {boolean} - True if the file is to be discarded, false otherwise
 */
async function resetFile(path) {
  // Read file
  const head = await git.show([`HEAD:${path}`]);
  const oldYaml = yaml.load(head);
  const newYaml = yaml.load(await fs.readFile(path, "utf8"));

  if (!oldYaml._stats?.createdTime) return false;
  if (newYaml._stats.createdTime === oldYaml._stats.createdTime) return false;

  newYaml._stats.createdTime = oldYaml._stats.createdTime;

  const data = yaml.dump(newYaml, { sortKeys: true });
  await fs.writeFile(path, data);

  return true;
}

const total = staged.length;

new Listr(
  [
    // Read & process files
    {
      task: async (context, task) => {
        task.title = `Resetting ${pc.magenta(total)} file(s)...`;

        let reset = 0;
        for (const path of staged) {
          if (await resetFile(path)) {
            reset += 1;
            task.output`Reset: ${path}`;
          }
        }

        task.title = `Reset ${pc.magenta(reset)} out of ${pc.magenta(total)} file(s)`;
      },
    },
  ],
  {
    registerSignalListeners: true, // React to Ctrl-C
  },
).run();
