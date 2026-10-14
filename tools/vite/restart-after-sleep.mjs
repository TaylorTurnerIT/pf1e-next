import process from "node:process";
import { ViteLoggerPF } from "../vite-logger.mjs";

/**
 * Hibernation Watcher Plugin
 *
 * This is a lightweight `setInterval()`-based watchdog.
 *
 * For forcing Vite restart directly or indirectly when system returns from sleep state
 * since NodeJS file watchers are in broken state (that is, they emit no events) after hibernation on Windows at least.
 *
 * If interval took significantly longer than expected, assume system was sleeping.
 * Even if this is not from actual sleep, we can assume the system was significantly impaired that shutting down Vite is a good idea.
 *
 * @returns {import("vite").Plugin}
 */
export default function restartAfterSleep() {
  let lastCheck,
    timer,
    /** @type {ViteDevServer} */
    server,
    /** @type {ViteLoggerPF} */
    logger;

  const interval = 30_000, // 30 seconds
    threshold = interval * 2;

  function checkTime() {
    const now = Date.now();
    const delta = now - lastCheck;
    lastCheck = now;
    if (delta < threshold) return;

    clearInterval(timer);
    timer = undefined;

    const delay = Math.floor(delta - threshold) / 1_000;
    let delayLabel = `${delay.toFixed(0)} s`;
    if (delay / 3_600 > 0.5) delayLabel = `${(delay / 3_600).toFixed(1)} h`;
    else if (delay >= 300) delayLabel = `${(delay / 60).toFixed(1)} m`;

    logger.warn(`System hibernation detected based on ${delayLabel} delay in watchdog! Stopping Vite.`);

    // server.restart() doesn't actually restart the watchers which are in broken state
    /* eslint-disable unicorn/no-process-exit -- false positive */
    server.close().then(() => process.exit(1));
  }

  return {
    name: "restart-after-sleep",
    apply: "serve",

    configureServer(devServer) {
      server = devServer;
      lastCheck = Date.now();
      timer = setInterval(checkTime, interval);
    },

    configResolved(config) {
      logger = new ViteLoggerPF(config.logger);
    },

    // Do cleanup for vite restarting
    buildEnd() {
      clearInterval(timer);
      timer = undefined;
      server = undefined;
      logger = undefined;
    },
  };
}
