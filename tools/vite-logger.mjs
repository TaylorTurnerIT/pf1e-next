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
    return `${pc.dim(new Date().toLocaleTimeString())}`;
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
  info(message) {
    this.logger.info(`${this.constructor.prefix()} ${message}`);
  }

  /**
   * Logs a warning message to a {@link Logger}
   *
   * @param {string} message - message to be logged
   * @returns {void}
   */
  warn(message) {
    this.logger.warn(`${this.constructor.prefix(pc.yellow)} ${message}`);
  }

  /**
   * Logs an error message to a {@link Logger}
   *
   * @param {string} message - message to be logged
   * @returns {void}
   */
  error(message) {
    this.logger.error(`${this.constructor.prefix(pc.red)} ${message}`);
  }
}
