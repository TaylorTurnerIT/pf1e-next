/**
 * Discard volatile fields in YAMLs.
 *
 * Notes:
 * - Does not handle errors caused by simultaneous git alterations (git lock blocking)
 */

import pc from "picocolors";
import { simpleGit } from "simple-git";
import fs from "node:fs/promises";
import * as yaml from "js-yaml";
import { Listr } from "listr2";

import * as utils from "./utils.mjs";

// Data paths to reset to previous value
const RESET_FIELDS = ["_stats.coreVersion", "_stats.createdTime"];

// Maximum number of files to reset at the same time
// May suffer from per OS or other limitations?
// 50 worked fine in testing resetting 10k files. But it probably didn't do anything past 20
const MAX_RESET = 50;

// How many parallel reads to have
// Benefits decrease with larger numbers. Most noticeable speed increase is at 2-4.
// Past 8 benefits diminish to nothing and slows down resets to no longer keep up with reads.
// This likely is dependant on hardware characteristics.
const CONCURRENCY = 8;

const pct = (n) => `${(Math.floor(n * 1_000) / 10).toFixed(1)}%`;
const pct2 = (n) => `${(Math.ceil(n * 1_000) / 10).toFixed(1)}%`;

const git = simpleGit();

const status = await git.status();
const staged = status.modified.filter((file) => file.endsWith(".yaml"));

/**
 * Overcomplicated queue
 *
 * Ensures blocking operations don't block each other.
 *
 * Originally intended to also separate the read step,
 * but since processing was instantaneous compared to reading (couldn't read ahead effectively),
 * part of the functionality in this is wasted.
 */
class Queue {
  /**
   * Cached entries ready to be retrieved.
   */
  #cache = [];
  /**
   * Pull requests waiting.
   */
  #pullQueue = [];
  /**
   * Push requests waiting.
   */
  #pushQueue = [];
  /**
   * Cache limit
   */
  #limit;

  /**
   * @param {number} limit - Cache limit
   */
  constructor(limit = 3) {
    this.#limit = limit;
  }

  get size() {
    return this.#cache.length;
  }

  /**
   * Add entry to queue. Blocks if queue is full.
   *
   * @param {object} data
   */
  async push(data) {
    if (this.#cache.length >= this.#limit) {
      const p = Promise.withResolvers();
      this.#pushQueue.push(p);
      await p.promise;
    }

    this.#cache.push(data);

    // Wake up a waiter
    this.#pullQueue.shift()?.();
  }

  /**
   * Get item from cache.
   *
   * @param {number} count - Number of items to get
   * @returns {object[]} - File
   */
  async pull(count = 1) {
    if (this.#cache.length === 0) {
      const { promise, resolve } = Promise.withResolvers();
      this.#pullQueue.push(resolve);
      await promise;
    }

    // Wake up a push
    this.#pushQueue.shift()?.resolve();

    return this.#cache.splice(0, count);
  }
}

/**
 * Read a file and reset some fields
 *
 * @param {string} path - File path
 * @returns {boolean} - True if the file was reset, false otherwise
 */
async function testFile(path) {
  // Read file
  const head = await git.show([`HEAD:${path}`]);
  const oldYaml = yaml.load(head);

  const hasData = RESET_FIELDS.some((f) => utils.hasProperty(oldYaml, f));
  if (!hasData) return false; // Can't reset if data doesn't exist

  const newYaml = yaml.load(await fs.readFile(path, "utf8"));

  let write = false;
  // Clear unwanted changes
  for (const field of RESET_FIELDS) {
    const old = utils.getProperty(oldYaml, field);
    const val = utils.getProperty(newYaml, field);
    if (old !== val) {
      utils.setProperty(newYaml, field, old);
      write = true;
    }
  }

  if (write) {
    resetTotal++;
    resetQueue.push([path, newYaml]);
    return true;
  }
  return false;
}

async function resetFiles(files) {
  const promises = [];

  for (const [filepath, json] of files) {
    const fileData = yaml.dump(json, { sortKeys: true });
    const p = fs.writeFile(filepath, fileData);
    promises.push(p);
  }

  return Promise.all(promises);
}

const resetQueue = new Queue(Infinity);

const total = staged.length;
let resetCount = 0,
  resetTotal = 0,
  processed = 0;

new Listr(
  [
    // Read & process files
    {
      task: async (context, task) => {
        const concurrent = new Map(); // Ugly but it works

        for (const path of staged) {
          const current = ++processed;
          // Wait for previous processing to finish
          if (concurrent.size >= CONCURRENCY) {
            await Promise.any(concurrent.values());
          }

          // BUG: due to parallel reading, this info can jitter
          task.title = `Checking file ${pc.magenta(current)} of ${pc.magenta(total)} ` + pc.dim(`(${pct(processed / total)})`) + `: ${pc.cyan(path)}`;
          const p = testFile(path);

          concurrent.set(path, p);
          p.then(() => concurrent.delete(path));
          p.catch((err) => {
            task.output = `❌ Error: ${err.message}`;
          });
        }

        // Ensure everything finishes
        await Promise.all(concurrent.values());
        resetQueue.push(undefined); // Signal end of data

        task.title = `Checked ${pc.magenta(processed)} file(s)`;
      },
    },
    // Reset files
    {
      task: async (context, task) => {
        task.title = "Resetting files...";
        while (true) {
          const paths = await resetQueue.pull(MAX_RESET);
          if (paths.length === 0) break; // Should not be possible

          const resets = paths.filter((p) => !!p);
          if (resets.length > 0) {
            await resetFiles(resets);
          }

          const pending = resetQueue.size; // Ignore pending resets
          resetCount += resets.length;
          const ignored = processed - resetCount - pending;
          task.title = `Reset ${pc.yellow(resetCount)} of ${pc.magenta(resetTotal)} ` + pc.dim(`(${pct2(resetCount / processed)})`) + `; Ignored ${pc.yellow(ignored)} ` + pc.dim(`(${pct(ignored / processed)})`);

          if (!paths.at(-1)) break; // So stupid
        }

        const ignored = processed - resetCount;
        task.title = `Reset ${pc.yellow(resetCount)} file(s) ` + pc.dim(`(${pct(resetCount / processed)})`) + `; Ignored ${pc.yellow(ignored)} ` + pc.dim(`(${pct(ignored / processed)})`);
      },
    },
  ],
  {
    concurrent: true,
    registerSignalListeners: true, // React to Ctrl-C
  },
).run();
