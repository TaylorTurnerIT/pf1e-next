import { ActionItemSheetPF } from "./action-item-sheet.mjs";

/**
 * Abstract physical item sheet
 *
 * @hideconstructor
 */
export class PhysicalItemSheetPF extends ActionItemSheetPF {
  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    actions: {
      editCreation: this._onEditCreation,
    },
  };

  static PARTS = {
    ...super.PARTS,
    sidebar: {
      templates: [
        ...super.PARTS.sidebar.templates,
        "systems/pf1-next/templates/items/parts/item-sidebar-creatureTypes.hbs",
        "systems/pf1-next/templates/items/parts/item-sidebar-aura.hbs",
        "systems/pf1-next/templates/items/parts/item-sidebar-enhancement.hbs",
        "systems/pf1-next/templates/tooltips/item-weight-tooltip.hbs",
        "systems/pf1-next/templates/tooltips/item-price-tooltip.hbs",
        "systems/pf1-next/templates/tooltips/item-hardness-tooltip.hbs",
      ],
    },
    description: {
      ...super.PARTS.description,
      template: "systems/pf1-next/templates/items/tabs/physical-description.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-creation.hbs",
        "systems/pf1-next/templates/items/parts/item-instructions.hbs",
      ],
    },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);

    switch (group) {
      case "primary":
        // Hide tabs requiring identified state
        if (this.showIdentified === false) {
          config.tabs = config.tabs.filter((t) => t.identified !== true);
          if (!config.tabs.some((t) => t.id === config.initial)) {
            config.initial = config.tabs[0]?.id ?? "description";
          }
        }
        break;
    }

    return config;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    // Hide some tabs if not allowed to show identified data
    if (this.showIdentified === false) {
      delete parts.advanced;
      delete parts.changes;
      delete parts.effects;
      delete parts.forge;
    }

    return parts;
  }

  /**
   * @override
   * @hidden
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    const item = this.item;
    const system = item.system;

    context.isPhysical = true;
    context.canMasterwork = true;

    const material = pf1.registry.materials.get(system.normalMaterial);
    if (material?.masterwork) context.canMasterwork = false;
    context.disabled.masterwork = context.canMasterwork === false || context.isEnhanced;

    context.isIdentified = item.system.identified !== false;
    if (context.showIdentified) context.showBothDescriptions = true;

    return context;
  }

  /** @inheritDoc */
  async _prepareDescription(context, options) {
    await super._prepareDescription(context, options);

    const { system } = this.item;

    // Item creation
    context.creation = { empty: true };
    if (system.creation?.description) {
      const enrichOptions = {
        relativeTo: this.actor,
        evaluate: false,
      };
      context.descriptionHTML.creation = await CONFIG.ux.TextEditor.enrichHTML(
        system.creation.description,
        enrichOptions,
      );
      context.creation.empty = false;
    }
    if (system.creation.dc || system.creation.cost?.value) {
      const { value, unit } = system.creation?.cost ?? {};
      context.creation.dc = system.creation.dc ?? NaN;

      context.creation.cost = pf1.utils.currency.format({ [unit]: value });
      context.creation.empty = false;
    }
  }

  get showIdentified() {
    return game.user.isGM || this.item.system.showIdentified !== false;
  }

  _addSidebarFields(context) {
    super._addSidebarFields(context);

    const item = this.item,
      system = item.system;

    this.item.system.getWeight(); // Refresh weight, just in case
    const wtc = system.weight.converted;

    // Add quantity
    context.sidebarFields.push(
      {
        sort: 1_000,
        isNumber: true,
        isRelative: true,
        name: "system.quantity",
        label: _loc("PF1.Quantity"),
        value: system.quantity || 0,
        decimals: 0,
        id: "data-quantity",
        constraints: {
          min: 0,
          step: 1,
        },
        unit: "#",
      },
      // Add weight
      {
        sort: 2_000,
        isNumber: true,
        isRelative: true,
        name: "system.weight.value",
        label: _loc("PF1.Weight.Label"),
        value: wtc.total,
        fakeValue: true,
        inputValue: wtc.value,
        decimals: 2,
        tooltip: "weight",
        id: "data-weight-value",
        constraints: {
          min: 0,
          step: 0.01,
        },
        unit: pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
      },
    );

    // Add price
    const priceDecimals = pf1.utils.internal.decimalPlaces(pf1.config.currency.standardRate);

    const priceUnits = pf1.utils.currency.types();
    // Avoid trashing custom units if module introducing them is temporarily removed
    if (!(system.price.unit in priceUnits)) priceUnits[system.price.unit] = system.price.unit;
    if (!(system.unidentified.price.unit in priceUnits)) priceUnits[system.unidentified.price.unit] = system.unidentified.price.unit;

    if (context.isGM) {
      context.sidebarFields.push(
        {
          sort: 5_000,
          isNumber: true,
          isRelative: true,
          name: "system.price.base",
          label: _loc("PF1.Price.Label"),
          value: pf1.utils.currency.merge({ [pf1.config.currency.base]: system.getValue({ inLowestDenomination: true }) }, system.price.unit),
          decimals: priceDecimals,
          tooltip: "price",
          id: "data-price",
          constraints: {
            min: 0,
            step: 0.01,
          },
          unit: {
            choices: priceUnits,
            value: system.price.unit,
            name: "system.price.unit",
            css: "price-unit",
          },
        },
        {
          sort: 6_000,
          isNumber: true,
          isRelative: true,
          name: "system.unidentified.price.base",
          label: _loc("PF1.Unidentified.Price"),
          value: pf1.utils.currency.merge({ [pf1.config.currency.base]: system.getValue({ forceUnidentified: true, inLowestDenomination: true }) }, system.unidentified.price.unit),
          decimals: priceDecimals,
          tooltip: "unidprice",
          id: "data-unidentifiedPrice",
          constraints: {
            min: 0,
            step: 0.01,
          },
          unit: {
            choices: priceUnits,
            value: system.unidentified.price.unit,
            name: "system.unidentified.price.unit",
            css: "price-unit",
          },
        },
      );
    }
    else if (context.showIdentified) {
      context.sidebarFields.push({
        sort: 5_000,
        isNumber: true,
        isRelative: true,
        name: "system.price.base",
        label: _loc("PF1.Price.Label"),
        value: pf1.utils.currency.merge({ [pf1.config.currency.base]: system.getValue({ inLowestDenomination: true }) }, system.price.unit),
        decimals: priceDecimals,
        tooltip: "price",
        id: "data-price",
        constraints: {
          min: 0,
          step: 0.01,
        },
        unit: {
          choices: priceUnits,
          value: system.price.unit,
          name: "system.price.unit",
          css: "price-unit",
        },
      });
    }
    else {
      context.sidebarFields.push({
        sort: 5_000,
        isNumber: true,
        isRelative: true,
        name: "system.unidentified.price",
        fakeName: true,
        label: _loc("PF1.Price.Label"),
        value: pf1.utils.currency.merge({ [pf1.config.currency.base]: system.getValue({ inLowestDenomination: true }) }, system.unidentified.price.unit),
        decimals: priceDecimals,
        tooltip: "unidprice",
        id: "data-price",
        constraints: {
          min: 0,
          step: 0.01,
        },
        unit: {
          choices: priceUnits,
          value: system.unidentified.price.unit,
          name: "system.unidentified.price.unit",
          css: "price-unit",
        },
      });
    }

    // Add hit points
    if ("hp" in system.schema.fields) {
      context.sidebarFields.push(
        {
          sort: 8_000,
          isRange: true,
          label: _loc("PF1.Health.HitPoints.Abbr"),
          current: {
            isNumber: true,
            isRelative: true,
            name: "system.hp.value",
            value: system.hp?.value || 0,
            derived: true,
            constraints: {
              step: 1,
              max: system.hp?.max || 0,
            },
          },
          max: {
            isNumber: true,
            isRelative: true,
            name: "system.hp.base",
            fakeValue: true,
            inputValue: system.hp.base,
            value: system.hp?.max || 0,
            constraints: {
              min: 0,
              step: 1,
            },
          },
          icon: "fa-regular fa-heart",
          tooltip: "health",
        },
        // Add hardness
        {
          sort: 8_500,
          isNumber: true,
          isRelative: true,
          label: _loc("PF1.Hardness"),
          name: "system.hardness",
          decimals: 0,
          value: system.hardness.total || 0,
          fakeValue: true,
          inputValue: this.item._source.system.hardness || 0,
          constraints: {
            min: 0,
            step: 1,
          },
          icon: "fa-solid fa-shield-halved",
          tooltip: "hardness",
        },
      );
    }

    let disableEquipping = false;
    if (system.canEquip === false) disableEquipping = true;
    else if (item.inContainer) {
      if (context.isImplant) disableEquipping = true;
    }

    // Add equipped/implanted flag
    if (context.isImplant) {
      // Certain loot types don't have equipped
      if (item.type === "loot" && pf1.config.unequippableLoot.has(this.item.subType)) disableEquipping = true;
    }

    context.sidebarFields.push(
      {
        sort: 9_000,
        isBoolean: true,
        name: "system.equipped",
        label: _loc("PF1.Equipped"),
        value: system.equipped,
        disabled: disableEquipping,
      },
      {
        sort: 9_200,
        isBoolean: true,
        name: "system.carried",
        label: _loc("PF1.Carried"),
        value: system.carried || system.implanted || false,
        disabled: item.inContainer || system.implanted || false,
      },
    );

    // Add identified flag for GM
    if (game.user.isGM) {
      context.sidebarFields.push({
        sort: 16_000,
        isBoolean: true,
        name: "system.identified",
        label: _loc("PF1.Identified.Label"),
        value: system.identified ?? true,
        disabled: !game.user.isGM,
      });
    }
  }

  /** @inheritDoc */
  async _getSidebarTooltipContent(event, target) {
    const content = await super._getSidebarTooltipContent(event, target);

    const type = event.target.dataset.tooltipType;
    switch (type) {
      case "weight":
        await this._onHoverWeightTooltip(event, content);
        break;
      case "price":
        await this._onHoverPriceTooltip(event, content);
        break;
      case "unidprice":
        await this._onHoverPriceTooltip(event, content, false);
        break;
      case "health":
        await this._onHoverHealthTooltip(event, content);
        break;
      case "hardness":
        await this._onHoverHardnessTooltip(event, content);
        break;
    }

    return content;
  }

  async _onHoverWeightTooltip(event, content) {
    /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} */
    const item = this.item;
    const system = item.system;

    const unit = pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs;

    // TODO: better i18n support

    // Base weight
    const mult = this.item.getWeightMultiplier();

    const parts = this.item.system.getWeightComponents().map((p) => {
      switch (p.type) {
        case "mult":
          p.formatted = p.value;
          p.css = "multiplier";
          break;
        case "flat":
          p.formatted = pf1.utils.convertWeight(p.value);
          p.unit = unit;
          p.css = "flat-weight";
          break;
      }

      return p;
    });

    const html = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/tooltips/item-weight-tooltip.hbs",
      {
        quantity: system.quantity,
        multiplier: mult,
        parts,
        haveMultiplier: mult !== 1,
        unit,
        ...system.weight.converted,
      },
    );

    content.push(html);
  }

  async _onHoverPriceTooltip(event, content, identified = true) {
    /** @type {pf1.models.item.abstract.PhysicalItemModel} */
    const system = this.item.system;

    const baseUnit = pf1.config.currency.base;

    const one = system.getValue({ single: true, forceUnidentified: !identified });
    const base = system.getValue({ base: true, forceUnidentified: !identified });

    const parts = system.getPriceComponents({ base, identified }).map((part) => {
      switch (part.type) {
        case "flat":
          part.formatted = pf1.utils.currency.format({ [baseUnit]: part.value }, { html: true });
          part.css = "flat-cost";
          break;
        case "mult":
          part.formatted = `×${part.value}`;
          part.css = "multiplier";
          break;
        default:
          part.formatted = "–";
          part.css = "built-in";
          break;
      }

      return part;
    });

    parts.shift(); // Remove base

    const html = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/tooltips/item-price-tooltip.hbs",
      {
        quantity: system.quantity,
        one,
        base,
        parts,
        labels: {
          base: pf1.utils.currency.format({ [baseUnit]: base }, { html: true }),
          one: pf1.utils.currency.format({ [baseUnit]: one }, { html: true }),
        },
      },
    );

    content.push(html);
  }

  /**
   * @param {PointerEvent} event
   * @param content
   */
  async _onHoverHealthTooltip(event, content) {
    const system = this.item.system;
    const base = system.hp.base;
    const enh = system.enh ?? system.armor?.enh ?? 0;

    const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format;

    // Copy of _sizeAdjustedHealth() code
    const index = pf1.utils.Size.getIndex(system.size || "med") ?? 4;
    const delta = index - 4;
    const adjusted = base * 2 ** delta;
    const sizeBase = Math.max(1, Math.floor(adjusted));

    const parts = [];
    if (enh) {
      parts.push({
        label: "PF1.Enhancement.Label",
        detail: formatter(enh),
        value: formatter(enh * pf1.config.itemEnhancementMods.hp),
      });
    }

    const html = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/tooltips/item-health-tooltip.hbs",
      {
        base,
        adjustedBase: sizeBase,
        modifiedBase: base !== sizeBase,
        enh,
        parts,
      },
    );

    content.push(html);
  }

  /**
   * @param {PointerEvent} event
   * @param {string[]} content
   */
  async _onHoverHardnessTooltip(event, content) {
    const system = this.item.system;
    const hardness = system.hardness.base;
    const enh = system.enh ?? system.armor?.enh ?? 0;

    const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format;

    const parts = [];
    if (enh) {
      parts.push({
        label: "PF1.Enhancement.Label",
        detail: formatter(enh),
        value: formatter(enh * pf1.config.itemEnhancementMods.hardness),
      });
    }

    const html = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/tooltips/item-hardness-tooltip.hbs",
      {
        base: hardness,
        enh,
        parts,
      },
    );

    content.push(html);
  }

  /**
   * @override
   * @hidden
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    const name = event?.target?.name;

    const oldData = this.item._source;

    /**
     * System data in form data
     *
     * @type {pf1.models.item.abstract.PhysicalItemModel}
     */
    const system = formData.system;

    // Ensure values are stored as lbs
    if (system.weight) {
      if (system.weight?.value !== undefined) {
        const current = pf1.utils.convertWeight(this.item.system._source.weight?.value ?? 0);
        const value = this._relativeInput(name, "weight.value", system, { current, decimals: 2, quantity: true });
        if (value === null) {
          system.weight.value = undefined;
        }
        else {
          system.weight.value = pf1.utils.convertWeightBack(system.weight.value);
        }
      }

      if (system.weight?.reduction?.value !== undefined) {
        const current = pf1.utils.convertWeight(oldData.system.weight?.reduction?.value ?? 0);
        const value = this._relativeInput(name, "weight.reduction.value", system, { min: 0, decimals: 2, current });
        if (value === null) {
          system.weight.reduction.value = undefined;
        }
        else {
          system.weight.reduction.value = pf1.utils.convertWeightBack(system.weight.reduction.value);
        }
      }
    }

    // Relative input handling, which also cancels updates if no relative input happened.
    // Avoids value drift caused by displayed value not agreeing with base value

    // Change currencies with relative values
    if (typeof system.currency === "object") {
      for (const currencyId of Object.keys(formData.system.currency)) {
        this._relativeInput(name, `currency.${currencyId}`, system, { min: 0 });
      }
    }
    this._relativeInput(name, "quantity", system, { min: 0 });

    const priceDecimals = pf1.utils.internal.decimalPlaces(pf1.config.currency.standardRate);

    // Adjust with quantity
    this._relativeInput(name, "price.base", system, { min: 0, quantity: true, decimals: priceDecimals });
    this._relativeInput(name, "unidentified.price.base", system, { min: 0, quantity: true, decimals: priceDecimals });

    // Adjust current and max HP relatively
    this._relativeInput(name, "hp.value", system, { min: 0, current: this.item.system.hp?.value });
    this._relativeInput(name, "hp.base", system, { min: 1 });
    this._relativeInput(name, "hardness", system, { min: 0 });

    this._relativeInput(name, "weight.reduction.percent", system, { min: 0, max: 100, decimals: 0 });

    // Adjust current or max HP if adjusting the other would break logical constraints
    const nHpVal = system.hp?.value;
    const hpVal = nHpVal ?? oldData.system.hp?.value ?? 0;
    const nHpBase = system.hp?.base;
    const hpBase = Math.max(1, nHpBase ?? oldData.system.hp?.base ?? 1);

    // Adjust only if the relevant field was edited
    if (event.target?.name === "system.hp.value") {
      const realMax = this.item.system.hp?.max || 0;
      if (Number.isFinite(nHpVal) && hpVal > realMax) {
        foundry.utils.setProperty(system, "hp.base", hpBase + (hpVal - realMax));
      }
    }

    return formData;
  }

  /**
   * @private
   * @this {PhysicalItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditCreation(event, target) {
    pf1.applications.ItemCreationEditor.open(this.item);
  }

  /**
   * Override to support items in containers.
   *
   * @override
   * @hidden
   */
  async _processSubmitData(event, form, submitData, options = {}) {
    if (this.item.inContainer) {
      return this.document.update(submitData, options);
    }
    return super._processSubmitData(event, form, submitData, options);
  }
}
