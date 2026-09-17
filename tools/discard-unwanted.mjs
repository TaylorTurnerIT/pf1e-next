/**
 * Discard YAML files with only core version changes.
 *
 * Notes:
 * - Does not handle errors caused by simultaneous git alterations (git lock blocking)
 *
 * Transparency: This was written with AI help, to understand listr & simple-git APIs.
 */

import pc from "picocolors";
import { simpleGit } from "simple-git";
import fs from "node:fs/promises";
import * as yaml from "js-yaml";
import { Listr } from "listr2";

import * as utils from "./utils.mjs";

// Data paths to delete from diff to determine if anything changed
const UNWANTED_CHANGES = ["_stats.coreVersion", "_stats.createdTime"];

// Maximum number of files to discard at the same time
// May suffer from per OS or other limitations?
// 50 worked fine in testing discarding 10k files. But it probably didn't do anything past 20
const MAX_DISCARD = 50;

// How many parallel reads to have
// Benefits decrease with larger numbers. Most noticeable speed increase is at 2-4.
// Past 8 benefits diminish to nothing and slows down discards to no longer keep up with reads.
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
 * Read a file and cache it
 *
 * @param {string} path - File path
 * @returns {boolean} - True if the file is to be discarded, false otherwise
 */
async function readFile(path) {
  // Read file
  const head = await git.show([`HEAD:${path}`]);
  const oldYaml = yaml.load(head);
  const newYaml = yaml.load(await fs.readFile(path, "utf8"));

  // Actual processing
  if (newYaml._stats?.coreVersion === undefined) return false;

  // Clear unwanted changes
  for (const unwanted of UNWANTED_CHANGES) {
    if (utils.hasProperty(newYaml, unwanted)) {
      utils.unsetProperty(newYaml, unwanted, true);
    }
    if (utils.hasProperty(oldYaml, unwanted)) {
      utils.unsetProperty(oldYaml, unwanted, true);
    }
  }

  // Detect key order changes not caught by diffing
  const oldFlat = Object.keys(utils.flattenObject(oldYaml));
  const newFlat = Object.keys(utils.flattenObject(newYaml));
  for (const [index, path] of newFlat.entries()) {
    const op = oldFlat[index];
    if (op !== path) return false;
  }

  const diffAdditions = utils.diffObject(oldYaml, newYaml);
  const diffDeletions = utils.diffObject(newYaml, oldYaml);
  if (utils.isEmpty(diffAdditions) && utils.isEmpty(diffDeletions)) {
    // No changes, discard
    discardTotal++;
    discardQueue.push(path);
    return true;
  }
  return false;
}

const discardQueue = new Queue(Infinity);

const total = staged.length;
let discarded = 0,
  discardTotal = 0,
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
          const p = readFile(path);

          concurrent.set(path, p);
          p.then(() => concurrent.delete(path));
          p.catch((err) => {
            task.output = `❌ Error: ${err.message}`;
          });
        }

        // Ensure everything finishes
        await Promise.all(concurrent.values());
        discardQueue.push(undefined); // Signal end of data

        task.title = `Checked ${pc.magenta(processed)} file(s)`;
      },
    },
    // Discard files
    {
      task: async (context, task) => {
        task.title = "Discarding files...";
        while (true) {
          const paths = await discardQueue.pull(MAX_DISCARD);
          if (paths.length === 0) break; // Should not be possible

          const discards = paths.filter((p) => !!p);
          if (discards.length > 0) {
            await git.raw(["restore", ...discards]);
          }

          const pending = discardQueue.size; // Ignore pending discards for kept
          discarded += discards.length;
          const kept = processed - discarded - pending;
          task.title = `Discarded ${pc.yellow(discarded)} of ${pc.magenta(discardTotal)} ` + pc.dim(`(${pct2(discarded / processed)})`) + `; Kept ${pc.bold(pc.green(kept))} ` + pc.dim(`(${pct(kept / processed)})`);

          if (!paths.at(-1)) break; // So stupid
        }

        const kept = processed - discarded;
        task.title = `Discarded ${pc.yellow(discarded)} file(s) ` + pc.dim(`(${pct(discarded / processed)})`) + `; Kept ${pc.bold(pc.green(kept))} ` + pc.dim(`(${pct(kept / processed)})`);
      },
    },
  ],
  {
    concurrent: true,
    registerSignalListeners: true, // React to Ctrl-C
  },
).run();
