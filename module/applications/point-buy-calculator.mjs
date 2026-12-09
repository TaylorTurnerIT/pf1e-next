const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An application offering the user an interface to use the point-buy rules
 * described in the Pathfinder CRB to determine their characters ability
 * scores.
 *
 * @hideconstructor
 */
export class PointBuyCalculator extends HandlebarsApplicationMixin(DocumentSheetV2) {
  static PRELOAD = false;

  /**
   * Minimum possible ability score value.
   *
   * @type {number}
   */
  min;
  /**
   * Maximum possible ability score value.
   *
   * @type {number}
   */
  max;
  /**
   * The actors current ability scores.
   *
   * @type {{key: string, name: string, value: number}[]}
   */
  abilities;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._onSave,
      submitOnChange: false,
      closeOnSubmit: true,
    },
    classes: ["pf1", "pointbuy-calculator", "standard-form"],
    window: {
      icon: "fa-solid fa-seedling",
      minimizable: false,
      resizable: false,
    },
    actions: {
      control: this._onAbilityControl,
    },
    position: {
      width: 320,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/point-buy-calculator.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  constructor(options) {
    super(options);

    this.abilities = Object.entries(pf1.config.abilities).map(([k, name]) => ({
      key: k,
      name,
      value: this.actor.system.abilities[k]?.value ?? 10,
    }));

    const ablValues = Object.keys(pf1.config.abilityCost).map(Number);
    this.min = Math.min(...ablValues);
    this.max = Math.max(...ablValues);
  }

  /**
   * @override
   * @hidden
   */
  _getHeaderControls() {
    return [];
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const usedPoints = this.spentPoints;

    const pointBuy = pf1.config.pointBuy;
    const limitsArr = Object.entries(pointBuy)
      .map(([key, ldata]) => ({ ...ldata, key }))
      .sort((a, b) => a.points - b.points);

    // Find most relevant category
    let closest = limitsArr[0].key;
    for (const l of limitsArr) {
      const prev = pointBuy[closest].points;
      if (prev < usedPoints) closest = l.key;
    }

    return {
      min: this.min,
      max: this.max,
      abilities: this.abilities,
      points: usedPoints,
      limits: limitsArr,
      closest,
      invalidPoints: pointBuy[closest].points !== usedPoints,
      buttons: [{ type: "submit", label: "PF1.Confirm", icon: "fa-regular fa-floppy-disk" }],
    };
  }

  /* -------------------------------------------- */

  /**
   * Alias the document property to actor
   *
   * @type {pf1.documents.ActorPF}
   */
  get actor() {
    return this.document;
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the point buy calculator window to include the actors name.
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${_loc("PF1.Application.PointBuy.Title")}: ${this.actor.name}`;
  }

  /* -------------------------------------------- */

  /**
   * Get the number of points spent on ability scores.
   *
   * @type {number}
   */
  get spentPoints() {
    let result = 0;

    for (const a of this.abilities) {
      result += pf1.config.abilityCost[a.value];
    }

    return result;
  }

  /* -------------------------------------------- */

  /**
   * Update ability score value display and remaining points on
   * subtract/add operations.
   *
   * @internal
   * @this {PointBuyCalculator}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onAbilityControl(event, target) {
    event.preventDefault();
    const ablKey = target.closest(".ability").dataset.ability;
    const abl = this.abilities.find((o) => o.key === ablKey);

    if (target.classList.contains("add")) {
      abl.value = Math.min(this.max, abl.value + 1);
    }
    else if (target.classList.contains("subtract")) {
      abl.value = Math.max(this.min, abl.value - 1);
    }
    this.render();
  }

  /* -------------------------------------------- */

  /**
   * Update the actors ability scores based on the current input values.
   *
   * @internal
   * @this {PointBuyCalculator}
   * @returns {Promise<void>}
   */
  static async _onSave() {
    const updateData = {};
    for (const a of this.abilities) {
      updateData[`system.abilities.${a.key}.value`] = a.value;
    }
    await this.actor.update(updateData);
  }
}
