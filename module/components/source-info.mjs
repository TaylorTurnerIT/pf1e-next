/**
 * Source Info
 *
 * Temporary structure to help refactor the related handling.
 *
 * @see https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/issues/2784
 *
 * @internal
 * @hideconstructor
 */
export class SourceInfo {
  value;
  #name;
  #change;
  #type;
  #builtIn;
  #positive;
  #id;

  valueAsNumber;
  itemId;
  ignoreNull;
  enabled = true;

  /**
   *
   * @param {number} value
   * @param {pf1.components.ItemChange} change
   * @param {object} options
   */
  constructor(value, change, options) {
    this.#name = options?.name ?? change?.parent?.name;
    this.#change = change;
    this.#type = change?.type ?? options.type;
    this.#positive = options?.positive ?? (typeof value === "number" ? value >= 0 : true);
    this.#id = options?.id;

    this.itemId = options?.itemId;
    this.valueAsNumber = options?.raw;
    this.ignoreNull = options?.ignoreNull === true;

    this.#builtIn = change?.builtIn ?? options?.builtIn === true;

    Object.defineProperty(this, "value", { value });
  }

  get name() {
    return this.#name || this.#change?.name;
  }

  set name(v) {
    // Only done by sources that disable earlier source
    // TODO: Generate new source and disable the old instead
    this.#name = v;
  }

  get operator() {
    return this.#change?.operator || "add";
  }

  get type() {
    console.error("type?");
    // This shouldn't be needed by anything
    return this.#change?.parent?.type;
  }

  /**
   * Is this specific source untyped/built-in?
   *
   * @returns {boolean}
   */
  get builtIn() {
    return this.#builtIn;
  }

  /*
  get type() {
    return this.#type;
  }
  */

  get modifier() {
    return this.#type;
  }

  get target() {
    return this.#change?.target;
  }

  /**
   * @category Document
   * @param {any} [value] - Value override
   * @returns {SourceInfo} - Produced clone
   */
  clone(value) {
    return new this.constructor(value ?? this.value, this.#change, { name: this.#name });
  }

  get positive() {
    return this.#positive;
  }

  get negative() {
    return !this.#positive;
  }

  get id() {
    return this.#id;
  }
}
