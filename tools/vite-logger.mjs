import pc from "picocolors";

/**
 * @import { Logger } from "vite"
 */

/**
 * A utility class wrapping a {@link Logger} instance to provide uniform log formatting
 */
export class ViteLoggerPF {
  /**
   * The logger used by this instance to log messages
   *
   * @type {Logger}
   */
  logger;

  /** Common prefix for all log messages */
  static prefixBase = pc.bold("[PF1]");

  /**
   * @param {Logger} [logger] - The logger to be used
   */
  constructor(logger) {
    this.logger = logger;
  }

  /**
   * Returns the current time in the localised format
   *
   * @type {string}
   */
  static getTime() {
    return pc.dim(new Date().toLocaleTimeString());
  }

  /**
   * Returns the common prefix for all log messages, optionally colored to signal the severity
   *
   * @param {import("picocolors/types").Formatter} [color=pc.blue] - The color to use for the prefix
   * @returns {string} The full, formatted prefix
   */
  static prefix(color = pc.blue) {
    return `${pc.dim(this.getTime())} ${color(this.prefixBase)}`;
  }

  /**
   * Logs an info message to a {@link Logger}
   *
   * @param {string} message - message to be logged
   * @returns {void}
   */
  info(...message) {
    message.unshift(this.constructor.prefix());
    this.logger.info(message.join(" "));
  }

  /**
   * Logs a warning message to a {@link Logger}
   *
   * @param {string} message - message to be logged
   * @returns {void}
   */
  warn(...message) {
    message.unshift(this.constructor.prefix(pc.yellow));
    this.logger.warn(message.join(" "));
  }

  /**
   * Logs an error message to a {@link Logger}
   *
   * @param {string} message - message to be logged
   * @returns {void}
   */
  error(...message) {
    message.unshift(this.constructor.prefix(pc.red));
    this.logger.error(message.join(" "));
  }
}
