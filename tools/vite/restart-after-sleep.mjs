import { ViteLoggerPF } from "../vite-logger.mjs";

/**
 * Plugin for restarting vite automatically after system returns from sleep state.
 *
 * This is a lightweight `setInterval()`-based watchdog.
 *
 * @returns {import("vite").Plugin}
 */
export default function restartAfterSleep() {
  let lastCheck,
    timer = null,
    server = null,
    logger = null;
  const interval = 30_000, // 30 seconds
    threshold = interval * 2;

  function checkTime() {
    const now = Date.now();
    const delta = now - lastCheck;
    lastCheck = now;
    if (delta > threshold) {
      clearInterval(timer);
      timer = null;
      logger.info(`System hibernation end detected! Restarting vite in 10 seconds.`);
      setTimeout(() => server.restart(), 10_000);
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
      timer = null;
      server = null;
      logger = null;
    },
  };
}
