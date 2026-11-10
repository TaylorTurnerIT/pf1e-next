/**
 * Source Info
 *
 * Temporary structure to help refactor the related handling.
 *
 * @see https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/issues/2784
 *
 * @internal
 */
export class SourceInfo {
  value;
  #name;
  #change;
  get change() {
    return this.#change?.deref();
  }

  #item;
  /** @type {pf1.documents.ItemPF | void} */
  get item() {
    return this.#item?.deref();
  }

  #type;
  #builtIn;
  #positive;
  #id;

  valueAsNumber;
  itemId;
  /**
   * If true, null values are treated as valid source detail.
   */
  ignoreNull;
  enabled = true;

  /**
   *
   * @param {number} value
   * @param {pf1.models.components.Change} [change]
   * @param {SourceInfoOptions} [options]
   */
  constructor(value, change = null, options = {}) {
    this.#name = options.name ?? change?.parent?.name;

    this.#change = change ? new WeakRef(change) : null;
    this.#type = change?.type || options.type || "untyped";
    this.#positive = options.positive ?? (typeof value === "number" ? value >= 0 : true);
    this.#id = options.id;

    if (options.item) {
      this.#item = options.item ? new WeakRef(options.item) : null;
    }
    else if (change?.document instanceof Item) {
      this.#item = change.document ? new WeakRef(change.document) : null;
    }
    this.itemId = options.itemId ?? options.item?.id;
    this.valueAsNumber = options.raw;
    this.ignoreNull = options.ignoreNull === true;

    this.#builtIn = change?.builtIn ?? options.builtIn === true;

    Object.defineProperty(this, "value", { value });
  }

  /**
   * @category Document
   * @param {any} [value] - Value override
   * @returns {SourceInfo} - Produced clone
   */
  clone(value) {
    return new this.constructor(value ?? this.value, this.change, {
      name: this.#name,
      raw: this.valueAsNumber,
      type: this.#type,
      builtIn: this.#builtIn,
      itemId: this.itemId,
      item: this.item,
      positive: value === undefined ? this.#positive : undefined,
    });
  }

  get name() {
    if (this.#name) return this.#name;
    const change = this.change;
    if (change) return change.name || change.parent?.name;
    if (this.item) return this.item.name;
  }

  set name(v) {
    // Only done by sources that disable earlier source
    // TODO: Generate new source and disable the old instead
    this.#name = v;
  }

  /**
   * Get source formula part.
   *
   * @type {string}
   */
  get formulaPart() {
    const formula = this.value ?? this.change?.formula ?? 0;
    return pf1.utils.formula.combineFlavor(formula, this.name);
  }

  get operator() {
    return this.change?.operator || "add";
  }

  /**
   * Is this specific source untyped/built-in?
   *
   * @returns {boolean}
   */
  get builtIn() {
    return this.#builtIn;
  }

  get type() {
    return this.#type || "untyped";
  }

  get typeLabel() {
    return pf1.config.bonusTypes[this.type] || this.type;
  }

  get target() {
    return this.change?.target;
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

  /**
   * Item type label
   *
   * @type {string | null}
   */
  get itemType() {
    const item = this.item;
    if (!item) return null;

    const subtype = item.subType;
    let typeLabel;

    if (subtype && ((item.system.identified ?? true) || game.user.isGM) && !["weapon"].includes(item.type))
      typeLabel = `PF1.Subtypes.Item.${item.type}.${subtype}.one`;
    if (!game.i18n.has(typeLabel)) typeLabel = CONFIG.Item.typeLabels[item.type];

    return _loc(typeLabel);
  }
}
