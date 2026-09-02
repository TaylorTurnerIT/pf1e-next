import pc from "picocolors";
import fsp from "node:fs/promises";
import path from "node:path"; // Can't use posix paths since watcher doesn't heed that
import { normalizePath } from "vite";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Debounce Function
 *
 * @param {Function} fn
 * @param {number} delay
 * @returns {Function<>}
 */
export const debounce = (fn, delay) => {
  let timeout;
  let resolvers = null;

  return (...args) => {
    clearTimeout(timeout);
    resolvers ??= Promise.withResolvers();
    timeout = setTimeout(() => {
      // Ensure new promise is given to anything called between here and callback finishing
      const { resolve, reject } = resolvers;
      resolvers = null;

      // Finish callback
      try {
        const result = fn(...args);
        resolve(result);
      }
      catch (err) {
        reject(err);
      }
      finally {
        resolvers = null;
      }
    }, delay);
    return resolvers.promise;
  };
};

/**
 * Async Debounce Function
 *
 * @param {Function} fn
 * @param {number} delay
 * @returns {Function}
 */
export const debounceAsync = (fn, delay = 0) => {
  let timeout;
  let resolvers = null;

  return async (...args) => {
    clearTimeout(timeout);
    resolvers ??= Promise.withResolvers();
    timeout = setTimeout(() => {
      // Ensure new promise is given to anything called between here and callback finishing
      const { resolve, reject } = resolvers;
      resolvers = null;

      // Finish callback
      (async () => {
        try {
          const result = await fn(...args);
          resolve(result);
        }
        catch (err) {
          reject(err);
        }
      })();
    }, delay);
    return resolvers.promise;
  };
};

/**
 * Create folder. Ignore errors from it already existing.
 *
 * @param {string} path - Path to create
 * @throws
 * @returns {Promise<undefined>}
 */
export async function mkdir(path) {
  return fsp.mkdir(path).catch((err) => {
    if (err.code !== "EEXIST") throw err;
  });
}

/**
 * readdir() but always returns posix paths
 *
 * @param {string} path
 * @param {object} [options]
 * @param {boolean} [options.recursive]
 * @returns {string[]}
 */
export async function readdir(path, { recursive = false } = {}) {
  try {
    const results = await fsp.readdir(path, { recursive });
    if (process.platform === "win32") {
      return results.map((p) => p.replaceAll("\\", "/"));
    }
    return results;
  }
  catch {
    // console.error(err); // Happens when the folder doesn't exist, we don't care
    return [];
  }
}

/**
 * Copies file to dist
 *
 * Makes changes persists past F5 since Foundry servers templates via Socket.IO that Vite doesn't see in its live serving.
 *
 * @param {string} origin - Full origin file path
 * @param {string} target - Target path relative to destination root
 * @param {object} options - Options
 * @param {string} options.outDir - Target directory to copy to
 * @param {ViteLoggerPF} options.logger
 * @param {string} [options.cc] - Secondary target path to copy to
 * @param {number} [options.verbosity] - 0 to 3
 */
export async function copyFile(origin, target, { logger, outDir, cc, verbosity = 1 } = {}) {
  const distributionFile = normalizePath(path.join(outDir, target));
  if (verbosity === 2) logger.info(`Syncing ${pc.bold(target)} to /${outDir}`);

  const copy = makeRetryFsFn(fsp.copyFile, logger);
  const mkdir = makeRetryFsFn(fsp.mkdir, logger);

  try {
    await mkdir(path.dirname(distributionFile), { recursive: true });
    await copy(origin, distributionFile);
    if (verbosity === 1) logger.info(`Synced ${pc.bold(target)}`);
  }
  catch (err) {
    logger.error(`Failed to sync ${pc.bold(target)} to /${outDir}`);
    console.error(err);
  }

  if (cc) {
    const ccFile = normalizePath(path.join(cc, target));
    try {
      await mkdir(path.dirname(ccFile), { recursive: true });
      // logger.info(`CC ${basePath} to /${cc}`);
      await copy(origin, ccFile);
      if (verbosity === 3) logger.info(`-> CC ${pc.bold(target)} to /${cc}`);
    }
    catch (err) {
      logger.error(`Failed to CC ${pc.bold(target)} to /${cc}`);
      console.error(err);
    }
  }
}

export function makeRetryFsFn(fn, logger = console) {
  return async (...args) => {
    let problemStart = null;

    for (let retry = 0; ; retry++) {
      try {
        await fn(...args);
        break;
      }
      catch (error) {
        // File removed. Possibly branch swapping
        if (error.code === "ENOENT") throw error;
        // Problems doing file operations
        if (!["EBUSY", "EPERM"].includes(error.code) || retry >= 3) throw error;
        if (problemStart === null) {
          logger.warn("Storage device busy, writing delayed...");
          problemStart = performance.now();
        }
        await sleep(200);
      }
    }

    if (Number.isFinite(problemStart)) {
      const t0 = performance.now();
      const t = Math.floor((t0 - problemStart) * 10) / 10;
      logger.info("Write delay resolved", pc.dim(`(in ${t} ms)`));
    }
  };
}

/**
 * Filesystem Watcher
 *
 * @example
 * ```js
 * const ac = new AbortController();
 * const watcher = new Watcher("help", /\.md$/i, { signal: ac.signal });
 * watcher.on("change", function someFileHandler(filename) { ... });
 * watcher.watch();
 * ```
 */
export class Watcher {
  static DEBOUNCE = 100;

  /** @type {string} */
  #path;
  /** @type {RegExp} */
  #match;
  /** @type {AsyncIterator} */
  #watcher;

  /** @type {number | undefined} */
  #delay;

  constructor(basePath, match, { signal, delay } = {}) {
    this.#match = match;
    this.#path = basePath;

    this.#delay = delay;

    this.#watcher = fsp.watch(basePath, { recursive: true, signal });
  }

  /**
   * Event handlers
   *
   * @type {Record<string, Array<Function>>}
   */
  #events = {};

  /**
   * Debounce timers
   *
   * @type {Record<string, Map<string, number>>}
   */
  #timers = {};

  /**
   * Register event handler
   *
   * @param {string} event
   * @param {Function} fn
   */
  on(event, fn) {
    this.#timers[event] ??= new Map();

    this.#events[event] ??= [];
    this.#events[event].push(fn);
  }

  /**
   * Event initial handler and debouncer
   *
   * Without the debouncing, some events happen 2-4 times (on Windows)
   *
   * @param {string} event - Filesystem event
   * @param {string} filename - Filename
   */
  onEvent(event, filename) {
    if (!filename) return;

    // Shunt rename events to change.
    // There's no special information on the original name, so nothing different can be done.
    // Rename can trigger twice, once for original file and again for the new name,
    // but either of these events might not be in our tracked location.
    if (event === "rename") event = "change";

    const timers = this.#timers[event];
    if (!timers) return;

    const fns = this.#events[event] ?? [];
    if (fns.length === 0) return;

    const fullpath = path.join(this.#path, filename).split(path.sep).join(path.posix.sep);
    if (!this.#match.test(fullpath)) return;

    let timer = timers.get(fullpath);
    if (timer !== undefined) clearTimeout(timer);

    timer = setTimeout(() => this.doCallbacks(event, fullpath), this.#delay ?? Watcher.DEBOUNCE);
    timers.set(fullpath, timer);
  }

  /**
   * Event callback handler.
   *
   * @param event
   * @param filename
   * @param isRename
   */
  async doCallbacks(event, filename) {
    this.#timers[event].delete(filename);

    // Test if the file exists, rename events could cause old name to be reported
    try {
      await fsp.access(filename);
    }
    catch {
      return; // File doesn't exist
      // TODO: Delete the now non-existing file in dist or wherever?
    }

    const fns = this.#events[event] ?? [];
    if (fns.length === 0) return;

    for (const fn of fns) {
      fn(filename);
    }
  }

  /**
   * Enter watch loop
   */
  async watch() {
    try {
      for await (const event of this.#watcher) {
        const { eventType, filename } = event;
        this.onEvent(eventType, filename);
      }
    }
    catch (err) {
      if (err.name === "AbortError") {
        this.close();
        return;
      }
      throw err;
    }
  }

  close() {
    for (const n of Object.values(this.#timers)) clearTimeout(n);
  }
}

/**
 * Attempt to serialize an error
 *
 * @param {Error} err
 */
export function serializeError(err) {
  return {
    name: err.name,
    message: err.message,
    stack: err.stack,
    code: err.code ?? null,
    details: err.details ?? null,
  };
}
