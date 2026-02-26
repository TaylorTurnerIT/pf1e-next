import { ViteLoggerPF } from "../vite-logger.mjs";
import process from "node:process";

/**
 * Plugin for restarting vite automatically after system returns from sleep state.
 *
 * This is a lightweight `setInterval()`-based watchdog.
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
    if (delta > threshold) {
      clearInterval(timer);
      timer = undefined;
      logger.info(`System hibernation detected! Stopping Vite.`);
      // server.restart() doesn't actually restart the watchers which are in broken state
      //setTimeout(() => server.restart(), 5_000);
      // eslint-disable-next-line unicorn/no-process-exit
      setTimeout(() => process.exit(0), 5_000);
    }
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
