import { ItemPF } from "./item-pf.mjs";
import { RollPF } from "@dice/roll.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Spell item
 */
export class ItemSpellPF extends ItemPF {
  /**
   * @override
   * @inheritDoc
   */
  static system = Object.freeze({
    ...super.system,
    hasIdentifier: false,
    hasChanges: false,
  });

  /**
   * @internal
   * @override
   * @param {object} data Creation data
   * @param {object} options Context options
   * @param {User} user Triggering user
   */
  async _preCreate(data, options, user) {
    await super._preCreate(data, options, user);

    // Following is only if the item is added on actor
    if (!this.actor) return;

    this.constructor._adjustNewItem(this, data, false);
  }

  /** @inheritDoc */
  static _adjustNewItem(item, data, override = false) {
    if (!item.actor) return;

    // Assign level if undefined
    if (!Number.isFinite(data?.system?.level) || override) {
      const book = item.system.spellbook;
      const cls = item.actor.system.attributes?.spells?.spellbooks?.[book]?.class;
      const level = item.system.learnedAt?.class?.[cls];
      if (Number.isFinite(level)) {
        foundry.utils.setProperty(item._source, "system.level", Math.clamp(level, 0, 9));
      }
    }

    // Prepare if undefined
    if (!Number.isFinite(data?.system?.preparation?.value) || override) {
      // Only spontaneous casters auto-prepare new spells
      if (item.spellbook?.spellPreparationMode === "spontaneous") {
        foundry.utils.setProperty(item._source, "system.preparation.value", 1);
        foundry.utils.setProperty(item._source, "system.preparation.max", 1);
      }
    }

    // Swap non-psychic components for psychic ones
    if (this.spellbook?.psychic === true) {
      if (this.system.components?.verbal === true) {
        foundry.utils.setProperty(item._source, "components.verbal", false);
        foundry.utils.setProperty(item._source, "components.thought", true);
      }
      if (this.system.components?.somatic === true) {
        foundry.utils.setProperty(item._source, "components.somatic", false);
        foundry.utils.setProperty(item._source, "components.emotion", true);
      }
    }
  }

  /**
   * @internal
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    this._preparationPreUpdate(changed);
  }

  /**
   * Constrains and alters prepared slot updates to result in meaningful end results.
   *
   * @private
   * @param {object} changed Change data in pre-update
   */
  _preparationPreUpdate(changed) {
    const prep = changed.system.preparation;
    if (!prep) return;

    const current = this.system.preparation;
    const max = prep.max ?? current.max ?? 0;
    const left = prep.value ?? current.value ?? 0;

    // Constrain left and max to sane values
    if (left > max) {
      if (prep.max !== undefined) {
        prep.value = max;
      } else if (prep.value !== undefined) {
        prep.max = left;
      }
    }

    // TODO: Remove following once DataModel is implemented with relevant constraints
    if (prep.max < 0) prep.max = 0;
    if (prep.value < 0) prep.value = 0;
  }

  /** @inheritDoc */
  getLabels({ actionId, rollData, isolated } = {}) {
    const labels = super.getLabels({ actionId, rollData, isolated });
    const itemData = this.system;

    // Spell Level, School, and Components
    labels.level = pf1.config.spellLevels[itemData.level];
    labels.school = pf1.config.spellSchools[itemData.school];
    labels.components = this.getSpellComponents({ compact: true }).join(" ");

    return labels;
  }

  /** @inheritDoc */
  _addTypeRollData(result) {
    result.sl = this.spellLevel || 0;

    const spellbook = this.spellbook;
    if (spellbook) {
      const spellAbility = spellbook.ability;
      let ablMod = "";
      if (spellAbility !== "") ablMod = result.abilities?.[spellAbility]?.mod;
      result.ablMod = ablMod;

      result.cl = this.casterLevel || 0;

      // Add @class shortcut to @classes[classTag]
      if (spellbook.class === "_hd")
        result.class = { level: result.attributes.hd?.total ?? result.details?.level?.value ?? 0 };
      else result.class = result.classes?.[spellbook.class] ?? {};

      // Add @spellbook shortcut to @spells[bookId]
      result.spellbook = result.spells[this.system.spellbook];

      if (this.useSpellPoints()) {
        result.sp = result.spellbook.spellPoints;
      }
    } else {
      const [sl, cl] = this.constructor.getMinimumCasterLevelBySpellData(this);

      result.sl = sl;
      result.cl = cl;
      result.ablMod = Math.floor(sl / 2);
    }
  }

  /** @inheritDoc */
  getConditionalTargets(targets) {
    super.getConditionalTargets(targets);

    // Add Caster Level target
    targets.push({
      id: "cl",
      label: game.i18n.localize("PF1.CasterLevel"),
      simple: true,
      sort: (targets.find((e) => e.id === "dc").sort ?? 5_000) + 100, // Sort after DC
    });

    const charges = targets.find((t) => t.id === "charges");

    // Relabel for spellpoints
    if (this.useSpellPoints()) charges.label = game.i18n.localize("PF1.SpellPointsCost");
    else charges.disabled = true; // Non-spellpoint spells do not use charges
  }

  /** @inheritDoc */
  async getChatData(options) {
    const result = await super.getChatData(options);

    const commonProps = result.properties.find((i) => i.id === "common").value;

    if (this.system.sr) {
      commonProps.push({ text: game.i18n.localize("PF1.SpellResistance") });
    }

    // Add charges
    if (this.isCharged && !this.system.atWill) {
      if (this.useSpellPoints()) {
        commonProps.push({ text: `${game.i18n.localize("PF1.SpellPoints")}: ${this.charges}/${this.maxCharges}` });
      } else {
        commonProps.push({ text: `${game.i18n.localize("PF1.ChargePlural")}: ${this.charges}/${this.maxCharges}` });
      }
    }

    return result;
  }

  /**
   * Add charges to the spell or its relevant resource pool (spell points or spontaneous spells).
   *
   * @override
   * @param {number} value - Number of charges to add
   * @param {object} [data=null] - Additional data to pass to the update
   * @returns {Promise<this | void>} Updated document or undefined if no update is possible or required.
   */
  async addCharges(value, data = null) {
    if (!this.actor) return;
    if (this.system.atWill) return;

    const spellbook = this.spellbook;
    if (!spellbook) return;
    const isSpontaneous = spellbook.spontaneous,
      spellbookKey = this.system.spellbook || "primary",
      spellLevel = this.system.level;

    if (this.useSpellPoints()) {
      const curUses = this.getSpellUses();
      const updateData = {};
      updateData[`system.attributes.spells.spellbooks.${spellbookKey}.spellPoints.value`] = curUses + value;
      await this.actor.update(updateData);
      return this;
    } else {
      const newCharges = isSpontaneous
        ? Math.max(0, (spellbook.spells?.[`spell${spellLevel}`]?.value || 0) + value)
        : Math.max(0, (this.system.preparation?.value || 0) + value);

      if (isSpontaneous) {
        const key = `system.attributes.spells.spellbooks.${spellbookKey}.spells.spell${spellLevel}.value`;
        const actorUpdateData = {};
        actorUpdateData[key] = newCharges;
        await this.actor.update(actorUpdateData);
        return this;
      } else {
        const key = "system.preparation.value";
        if (data == null) {
          data = {};
          data[key] = newCharges;
          return this.update(data);
        } else {
          data[key] = newCharges;
        }
      }
    }
  }

  /** @inheritDoc */
  get isCharged() {
    if (this.system.atWill) return false;
    return true;
  }

  /** @inheritdoc */
  get hasFiniteCharges() {
    if (this.system.atWill) return false;
    return this.getDefaultChargeCost() > 0;
  }

  /** @inheritDoc */
  get charges() {
    return this.getSpellUses();
  }

  /** @inheritDoc */
  get maxCharges() {
    return this.getSpellUses(true);
  }

  /**
   * Get default charge cost for spell actions.
   *
   * @param {object} [options] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @returns {number} - Default cost.
   */
  getDefaultChargeCost({ rollData } = {}) {
    if (this.system.atWill) return 0;

    if (this.useSpellPoints()) {
      rollData ??= this.getRollData();
      const formula = this.getDefaultChargeFormula();
      return RollPF.safeRollSync(formula, rollData).total;
    } else {
      return super.getDefaultChargeCost({ rollData });
    }
  }

  /** @inheritDoc */
  getDefaultChargeFormula() {
    if (this.useSpellPoints()) {
      return this.system.spellPoints?.cost || game.settings.get("pf1", "spellPointCost") || "0";
    } else {
      return super.getDefaultChargeFormula();
    }
  }

  /**
   * @remarks
   * - Recharging individual spells for spell point, spontaneous, or hybrid spellbooks has no effect.
   * @override
   * @inheritDoc
   */
  // eslint-disable-next-line no-unused-vars
  async recharge({ value, period = "day", exact = false, maximize = true, commit = true, rollData, context } = {}) {
    const spellbook = this.spellbook,
      mode = spellbook?.spellPreparationMode || "prepared";

    // Can not recharge non-prepared spellbooks
    if (mode !== "prepared") return;

    // Spellpoints are not on spells
    if (spellbook?.spellPoints?.useSystem ?? false) return;

    if (period == "week") {
      // Spells do not recharge per week
      if (exact) return;
      // When not recharging with exact period, downgrade to "day" which is normal spell restoration period
      period = "day";
    }

    // Spells do not restore on non-day period
    if (!["day", "any"].includes(period)) return;

    const prep = this.system.preparation ?? {};

    // No specific value given
    maximize = !(Number.isFinite(value) && value >= 0);

    // Set value
    if (maximize) value = prep.max || 0;
    // Clamp charge value
    value = Math.clamp(value, 0, prep.max || 0);

    // Cancel pointless or bad update
    if (value === (prep.value || 0) || !Number.isFinite(value)) return;

    const updateData = { system: { preparation: { value } } };

    if (commit) return this.update(updateData, context);
    return updateData;
  }

  /**
   * Effective spell level
   *
   * @remarks
   * - Accounts for offset
   *
   * @type {number}
   */
  get spellLevel() {
    return this.system.level + (this.system.slOffset || 0);
  }

  /**
   * Effective caster level
   *
   * @remarks
   * - Accounts for offset
   * - Returns null if not linked to a valid spellbook.
   *
   * @type {number|null}
   */
  get casterLevel() {
    const spellbook = this.spellbook;
    if (!spellbook) return null;

    return spellbook.cl.total + (this.system.clOffset || 0);
  }

  /**
   * Linked spellbook
   *
   * @type {object|undefined}
   */
  get spellbook() {
    const bookId = this.system.spellbook;
    return this.actor?.system.attributes?.spells.spellbooks[bookId];
  }

  /**
   * Number of remaining uses, or max.
   *
   * @param {boolean} max - Return max uses.
   * @returns {number} - Uses
   */
  getSpellUses(max = false) {
    const itemData = this.system;
    if (itemData.atWill) return Number.POSITIVE_INFINITY;

    const spellbook = this.spellbook;

    const isSpontaneous = spellbook?.spontaneous ?? false,
      spellLevel = itemData.level;

    const maxPrepared = itemData.preparation?.max ?? 0,
      prepared = itemData.preparation?.value ?? 0;

    if (this.useSpellPoints()) {
      if (prepared > 0) {
        if (max) return Math.max(spellbook.spellPoints?.max ?? 0, prepared);
        return spellbook.spellPoints?.value ?? 0;
      }
    } else if (isSpontaneous) {
      if (prepared > 0) {
        if (max) return Math.max(spellbook.spells?.[`spell${spellLevel}`]?.max || 0, prepared);
        return spellbook.spells?.[`spell${spellLevel}`]?.value || 0;
      }
    } else {
      if (max) return maxPrepared;
      return prepared;
    }

    return 0;
  }

  /** @returns {boolean} - Whether the attached spellbok uses spell points */
  useSpellPoints() {
    return this.spellbook?.spellPoints?.useSystem ?? false;
  }

  /**
   * Spell components
   *
   * @example
   * Example with Discern Lies on Cleric
   * ```js
   * spell.getSpellComponents(); // => ["V", "S", "M/DF"]
   * ```
   * Same with compacted components
   * ```js
   * spell.getSpellComponents({compact:true}); // => ["V","S", "DF"]
   * ```
   *
   * @param {object} options - Additional options
   * @param {boolean} [options.compact] - Remove redundant components (e.g. M/DF becomes DF for divine caster)
   * @returns {string[]} - Component keys
   */
  getSpellComponents({ compact = false } = {}) {
    const reSplit = pf1.config.re.traitSeparator,
      srcComponents = this.system.components ?? {},
      srcMaterials = this.system.materials ?? {};

    const kind = this.spellbook?.kind,
      //isArcane = kind === "arcane",
      //isPsychic = kind === "psychic",
      //isAlchemical = kind === "alchemy",
      isDivine = kind === "divine";

    const components = [];
    const labels = pf1.config.spellComponents;

    if (srcComponents.verbal) components.push(labels.verbal);
    if (srcComponents.somatic) components.push(labels.somatic);
    if (srcComponents.thought) components.push(labels.thought);
    if (srcComponents.emotion) components.push(labels.emotion);

    // Reverse mapping of pf1.config.divineFocus for readability
    const dfVariants = { DF: 1, MDF: 2, FDF: 3 };

    let df = srcComponents.divineFocus;

    // Display focus and material only if they aren't overridden by DF variant
    if (isDivine && df === dfVariants.MDF && compact) {
      // Downgrade to DF since material is not used
      df = dfVariants.DF;
    } else if (srcComponents.material) {
      let material = labels.material;
      // Display indeterminate M/DF only if spellcasting kind is not known
      if ((!kind || !compact) && df === dfVariants.MDF) material = `${material}/${labels.divineFocus}`;
      if (srcMaterials.value && !compact) material = `${material} (${srcMaterials.value})`;
      if (material) components.push(material);
    }

    if (isDivine && df === dfVariants.FDF && compact) {
      // Downgrade to DF since focus is not used
      df = dfVariants.DF;
    } else if (srcComponents.focus) {
      let focus = labels.focus;
      // Display indeterminate F/DF only if spellcasting kind is not known
      if ((!kind || !compact) && df === dfVariants.FDF) focus = `${focus}/${labels.divineFocus}`;
      if (srcMaterials.focus && !compact) focus = `${focus} (${srcMaterials.focus})`;
      if (focus) components.push(focus);
    }

    if (df === dfVariants.DF) components.push(labels.divineFocus);
    if (labels.value) components.push(...srcComponents.value.split(reSplit));

    return components;
  }

  /**
   * @param {object} itemData - A spell item's data.
   * @returns {[number,number]} - A tuple containing the spell level and caster level in order.
   */
  static getMinimumCasterLevelBySpellData(itemData) {
    const learnedAt = [];

    for (const [classId, level] of Object.entries(itemData.system.learnedAt?.class ?? {})) {
      const classes = classId.split("/");
      for (const cls of classes) learnedAt.push([cls.trim(), Number(level)]);
    }

    const result = [9, 20];
    for (const [classId, level] of learnedAt) {
      result[0] = Math.min(result[0], level);

      const tc = pf1.config.classCasterType[classId] || "high";
      switch (tc) {
        case "high":
          result[1] = Math.min(result[1], 1 + Math.max(0, level - 1) * 2);
          break;
        case "med":
          result[1] = Math.min(result[1], 1 + Math.max(0, level - 1) * 3);
          break;
        case "low":
          result[1] = Math.min(result[1], 1 + Math.max(0, level) * 3);
          break;
        // No default
      }
    }

    return result;
  }

  /**
   * Used in consumable creation
   *
   * @internal
   * @param {string} string - String to convert
   * @param {object} rollData - Roll data instance
   * @returns {string} - Converted string
   */
  static _replaceConsumableConversionString(string, rollData) {
    return string
      .replaceAll("@sl", `${rollData.sl}[${game.i18n.localize("PF1.SpellLevel")}]`)
      .replaceAll("@cl", "@item.cl")
      .replaceAll("@ablMod", `${rollData.ablMod}[${game.i18n.localize("PF1.AbilityScore")}]`);
  }

  /**
   * Get the price of a consumable given the spell level and caster level.
   *
   * @param {object} origData - Spell item data.
   * @param {ConsumableTypes} type - Consumable type.
   * @returns {number | undefined}
   */
  static getConsumablePrice(origData, type) {
    const value = 0;
    const [minLevel, minCl] = this.getMinimumCasterLevelBySpellData(origData);
    const sl = origData.sl ?? minLevel ?? 1;
    const cl = origData.cl ?? minCl ?? 1;
    const materialPrice = origData.system.materials?.gpValue ?? 0;

    switch (type) {
      case "potion":
        return 50 * Math.clamp(sl, 0.5, 9) * Math.max(cl, 1) + materialPrice;
      case "scroll":
        return 25 * Math.clamp(sl, 0.5, 9) * Math.max(cl, 1) + materialPrice;
      case "wand":
        return 750 * Math.clamp(sl, 0.5, 9) * Math.max(cl, 1) + materialPrice * 50;
      case "spell":
        return Math.max(5, Math.pow(sl, 2) * 10);
      default:
        return;
    }
  }

  /**
   * Convert spell into a consumable item.
   *
   * @param {object} origData - Spell item data
   * @param {"wand"|"scroll"|"potion"} type - Consumable type
   * @param {object} [options] - Additional options
   * @param {string} [options.spellType="arcane"] - Spell type
   * @returns {Promise<object|null>} - Item data for appropriate consumable, or null if dialog option was used and it was cancelled.
   */
  static async toConsumable(origData, type, { spellType = "arcane" } = {}) {
    const isWand = type === "wand",
      isPotion = type === "potion",
      isScroll = type === "scroll";

    const [minLevel, minCl] = this.getMinimumCasterLevelBySpellData(origData);
    const level = origData.sl ?? minLevel ?? 1;
    const cl = origData.cl ?? minCl ?? 1;
    const materialPrice = origData.system.materials?.gpValue ?? 0;

    const itemData = {
      type: "consumable",
      name: origData.name,
      system: {
        subType: type,
        spellType: origData.spellType || spellType,
        description: {},
        identified: origData.identified ?? true,
        unidentified: {
          name: origData.unidentifiedName || game.i18n.localize(`PF1.CreateItem${type.capitalize()}`),
        },
        cl, // Caster level
        aura: { school: origData.system.school },
        uses: { per: "single" },
        price: 0,
        hardness: 0,
        hp: { value: 1, max: 1 },
        actions: origData.system.actions ?? [],
        sources: origData.system.sources ?? [],
      },
    };

    // Add basic item type source as source for the consumable
    const extraSources = {
      wand: { id: "PZO1110", pages: "496" },
      scroll: { id: "PZO1110", pages: "490-491" },
      potion: { id: "PZO1110", pages: "477-478" },
    };
    const xsrc = extraSources[type];
    if (xsrc) {
      const osrc = itemData.system.sources.find((s) => s.id == xsrc.id);
      if (osrc) {
        // Merge pages when same source already exists
        if (osrc.pages) osrc.pages += `, ${xsrc.pages}`;
        else osrc.pages = xsrc.pages;
      } else {
        itemData.system.sources.push(xsrc);
      }
    }

    // Initialize default action
    if (itemData.system.actions.length === 0) itemData.system.actions.push(defaultAction);
    const defaultAction = itemData.system.actions[0] ?? pf1.components.ItemAction.schema.getInitialValue();

    // Prepare new action copying over with old data if present

    // Override activation as required by consumables
    defaultAction.activation.type = "standard";
    defaultAction.activation.unchained.type = "action";
    defaultAction.activation.unchained.cost = 2;

    // Fill in pseudo roll data object
    const rollData = {
      item: origData.system,
      ablMod: Math.floor(level / 2), // Minimum usable ability modifier
      sl: level,
      cl,
    };

    if (isWand) {
      itemData.name = game.i18n.format("PF1.CreateItemWandOf", { name: origData.name });
      defaultAction.name = game.i18n.localize("PF1.Use");
      itemData.img = "systems/pf1/icons/items/inventory/wand-star.jpg";
      itemData.system.uses.pricePerUse =
        pf1.utils.limitPrecision((Math.max(0.5, level) * cl * 750) / 50, 2, "floor") + materialPrice;
      itemData.system.hardness = 5;
      itemData.system.hp.max = 5;
      itemData.system.hp.value = 5;
      // Set charges
      itemData.system.uses.maxFormula = "50";
      itemData.system.uses.value = 50;
      itemData.system.uses.max = 50;
      itemData.system.uses.per = "charges";
    } else if (isPotion) {
      itemData.name = game.i18n.format("PF1.CreateItemPotionOf", { name: origData.name });
      defaultAction.name = game.i18n.localize("PF1.Drink");
      itemData.img = "systems/pf1/icons/items/potions/minor-blue.jpg";
      itemData.system.price = Math.max(0.5, level) * cl * 50 + materialPrice;
      itemData.system.hardness = 1;
    } else if (isScroll) {
      itemData.name = game.i18n.format("PF1.CreateItemScrollOf", { name: origData.name });
      defaultAction.name = game.i18n.localize("PF1.Use");
      itemData.img = "systems/pf1/icons/items/inventory/scroll-magic.jpg";
      itemData.system.price = Math.max(0.5, level) * cl * 25 + materialPrice;
    }

    const convertNotes = (data, keys = []) => {
      if (!data) return;

      // Replace attack and effect formula data
      for (const arrKey of keys) {
        const arr = data[arrKey];
        if (!arr) continue;
        for (let idx = 0; idx < arr.length; idx++) {
          arr[idx] = this._replaceConsumableConversionString(arr[idx], rollData);
        }
      }
    };

    // Adjust all actions
    for (const action of itemData.system.actions) {
      // Convert ranges
      // Special handling for potions
      if (isPotion && defaultAction === action) {
        // BUG: This is wrong for oils
        action.range.units = "personal";
        delete action.range.value;
      }

      // Convert template
      if (action.measureTemplate?.type) {
        action.measureTemplate.size = this._replaceConsumableConversionString(action.measureTemplate.size, rollData);
      }

      // Convert extra attacks
      const exAtk = action.extraAttacks;
      if (exAtk) {
        if (exAtk.formula?.count?.length)
          exAtk.formula.count = this._replaceConsumableConversionString(exAtk.formula.count, rollData);
        if (exAtk.formula?.bonus?.length)
          exAtk.formula.bonus = this._replaceConsumableConversionString(exAtk.formula.bonus, rollData);

        for (const bAtk of exAtk.manual ?? []) {
          bAtk.formula = this._replaceConsumableConversionString(bAtk.formula, rollData);
        }
      }

      // Set damage formula
      for (const dmgPart of action.damage?.parts ?? []) {
        dmgPart.formula = this._replaceConsumableConversionString(dmgPart.formula, rollData);
      }

      // Set save
      if (action.save?.type) {
        const oldSaveDC = action.save.dc;
        action.save.dc = `10 + ${origData.sl}[${game.i18n.localize("PF1.SpellLevel")}] + ${Math.floor(
          origData.sl / 2
        )}[${game.i18n.localize("PF1.SpellcastingAbility")}]`;
        // Add DC offset
        if (oldSaveDC?.length) action.save.dc += ` + (${oldSaveDC})[${game.i18n.localize("PF1.DCOffset")}]`;
      }

      convertNotes(action.notes, ["effect", "footer"]);
    }

    convertNotes(itemData.system, ["attackNotes", "effectNotes"]);

    // Set description
    /** @type {ItemSpellPF} */
    const spell = new Item.implementation(origData);
    spell.reset();
    // TODO: Make range and duration appear as inline rolls that scale on item CL?
    const desc = await spell.getDescription({ charcard: false, header: true, body: true, rollData });
    itemData.system.description.value = this._replaceConsumableConversionString(desc, rollData);

    // Create and return synthetic item data
    return new ItemPF(foundry.utils.expandObject(itemData)).toObject();
  }

  /**
   * Open Consumable conversion dialog.
   *
   * Automatically calls {@link this.toConsumable} as appropriate.
   *
   * @param {object} itemData - Spell item data
   * @param {object} [options] - Additional options
   * @param {boolean} [options.allowSpell=true] - Allow spell creation
   * @param {string} [options.spellType="arcane"] - Spell type
   * @param {object} [options.actor=undefined] - The actor the consumable is being created on.
   * @returns {Promise<null|false|object>} - Returns null if cancelled, false if no conversion is to take place, or converted data.
   */
  static async toConsumablePrompt(itemData, { allowSpell = true, spellType = "arcane", actor } = {}) {
    const [sl, cl] = CONFIG.Item.documentClasses.spell.getMinimumCasterLevelBySpellData(itemData);

    const createConsumable = (event, button, type) => {
      const formData = foundry.utils.expandObject(new foundry.applications.ux.FormDataExtended(button.form).object);
      foundry.utils.mergeObject(itemData, formData);
      // NaN check here to allow SL 0
      if (Number.isNaN(itemData.sl)) itemData.sl = 1;

      return this.toConsumable(itemData, type, { spellType: formData.spellType });
    };

    const buttons = [
      {
        icon: "fa-solid fa-prescription-bottle",
        label: game.i18n.localize("PF1.CreateItemPotion"),
        action: "potion",
        default: true,
        callback: (event, button) => createConsumable(event, button, "potion"),
      },
      {
        icon: "fa-solid fa-scroll",
        label: game.i18n.localize("PF1.CreateItemScroll"),
        action: "scroll",
        callback: (event, button) => createConsumable(event, button, "scroll"),
      },
      {
        icon: "fa-solid fa-magic",
        label: game.i18n.localize("PF1.CreateItemWand"),
        action: "wand",
        callback: (event, button) => createConsumable(event, button, "wand"),
      },
    ];

    if (allowSpell) {
      buttons.push({
        icon: "fa-solid fa-hand-sparkles",
        label: game.i18n.localize("TYPES.Item.spell"),
        action: "spell",
        callback: () => false,
      });
    }

    const fields = foundry.data.fields;

    return foundry.applications.api.DialogV2.wait({
      window: { title: game.i18n.format("PF1.CreateItemForSpell", { name: itemData.name }) },
      position: {
        width: "auto",
        height: "auto",
      },
      classes: ["pf1-v2", "create-consumable"],
      content: await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/internal/create-consumable.hbs",
        {
          name: itemData.name,
          sl,
          cl,
          isGM: game.user.isGM,
          spellType,
          fields: {
            sl: new fields.NumberField({ min: 0, integer: true }),
            cl: new fields.NumberField({ min: 1, integer: true }),
            spellType: new fields.StringField({ choices: pf1.config.spellcasting.spells }),
            identified: new fields.BooleanField({ initial: actor?.type === "character" }),
            unidentifiedName: new fields.StringField(),
            materialPrice: new fields.NumberField({
              min: 0,
              initial: itemData.system.materials?.gpValue ?? 0,
            }),
            material: new fields.StringField({
              initial: itemData.system.materials?.value || game.i18n.localize("PF1.NonApplicable"),
            }),
          },
          // We assume every other check done at `ActorSheetPF._alterDropItemData` has passed
          isNPC: actor?.type === "npc",
        }
      ),
      itemData,
      buttons,
      close: () => null,
      render: (event, dialog) => {
        /** @type {HTMLFormElement | undefined} */
        const form = dialog.element.querySelector("form");
        const formFooter = form?.querySelector(".form-footer");
        /** @type {HTMLButtonElement[] | undefined} */
        const buttons = formFooter?.querySelectorAll(".form-footer button");
        /** @type {HTMLDivElement} */
        const costDiv = document.createElement("div");
        costDiv.classList.add("flexrow", "consumable-cost-container");
        formFooter?.prepend(costDiv);

        const updatePrices = () => {
          const inputSL = form?.querySelector("input[name=sl]")?.value ?? 1;
          const inputCL = form?.querySelector("input[name=cl]")?.value ?? 1;

          for (const button of buttons) {
            /** @type {HTMLHeadingElement} */
            let priceHeader = costDiv.querySelector(`h4.${button.dataset.action}`);
            if (!priceHeader) {
              priceHeader = document.createElement("h4");
              priceHeader.classList.add(button.dataset.action, "cost");
              priceHeader.dataset.tooltip = pf1.config.consumableFormulas[button.dataset.action];
              costDiv.append(priceHeader);
            }

            let priceDetail = priceHeader.querySelector(".price-detail");
            if (!priceDetail) {
              priceDetail = document.createElement("span");
              priceDetail.classList.add("price-detail", "value");
              priceHeader.append(priceDetail);
            }

            priceDetail.innerHTML = game.i18n.format("PF1.Currency.Inline.gp", {
              value: this.getConsumablePrice({ ...itemData, sl: inputSL, cl: inputCL }, button.dataset.action),
            });
          }
        };

        updatePrices();
        dialog.element.addEventListener("change", () => updatePrices());
      },
    });
  }

  /**
   * @remarks
   * Checks for at-will and preparation status.
   * @inheritDoc
   */
  get canUse() {
    if (this.system.atWill) return true;

    return (this.system.preparation?.value ?? 0) > 0;
  }

  /**
   * Determine if this spell is domain/school spell.
   *
   * @type {boolean}
   */
  get isDomain() {
    return this.system.domain === true;
  }

  /** @inheritDoc */
  async getDescription({
    chatcard = false,
    data = {},
    actionId,
    rollData,
    header = true,
    body = true,
    isolated = false,
  } = {}) {
    let bodyContent = "";
    if (body) {
      const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
      bodyContent = this.system.description.value || noDesc;
    }

    let headerContent = "";
    if (header) {
      headerContent = renderCachedTemplate("systems/pf1/templates/items/headers/spell-header.hbs", {
        ...data,
        ...(await this.getDescriptionData({ rollData, actionId, isolated })),
        chatcard: chatcard === true,
      });
    }

    let separator = "";
    if (header && body) {
      separator = `<h3 class="description-header">${game.i18n.localize("PF1.Description")}</h3>`;
      bodyContent = `<div class="description-body">${bodyContent}</div>`;
    }

    return headerContent + separator + bodyContent;
  }

  /** @inheritDoc */
  async getDescriptionData(options = {}) {
    const result = await super.getDescriptionData(options);

    const system = this.system;
    result.system = system;

    /** @type {ItemAction} */
    const action = this.actions.get(options.actionId) ?? this.defaultAction;

    options.rollData ||= result.rollData;

    const labels = this.getLabels(options);
    result.labels = labels;

    labels.school = pf1.config.spellSchools[system.school];
    labels.subschool = pf1.utils.i18n.join([...(system.subschool.names ?? [])]);
    labels.descriptors = pf1.utils.i18n.join([...(system.descriptors.names ?? [])], "conjunction", false);

    // Set information about when the spell is learned
    result.learnedAt = {};
    if (system.learnedAt) {
      const classNames = pf1.utils.packs.classIdMap;
      for (const category of ["class", "domain", "subDomain", "elementalSchool", "bloodline"]) {
        result.learnedAt[category] = pf1.utils.i18n.join(
          Object.entries(system.learnedAt[category]).map(
            ([classId, level]) => `${classNames[classId] || classId} ${level}`
          )
        );
      }
    }

    // Set components label
    labels.components = pf1.utils.i18n.join(this.getSpellComponents());

    // Set effect label
    const effect = action?.effect;
    if (effect) labels.effect = effect;

    // Set DC and SR
    if (action) {
      const savingThrowDescription = action.save?.description;
      labels.savingThrow = savingThrowDescription || game.i18n.localize("PF1.None");

      const sr = system.sr;
      labels.sr = (sr === true ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No")).toLocaleLowerCase();

      if (action.range?.units !== "personal") result.useDCandSR = true;
    }

    const harmless = action?.save?.harmless ?? false;
    if (harmless) labels.harmless = game.i18n.localize("PF1.Yes").toLowerCase();

    return result;
  }

  /**
   * Number of slots the spell takes to prepare.
   *
   * Quick access to .system.slotCost with additional considerations such as at-will toggle.
   *
   * Defaults to 1 if the data is not present, 0 if the spell is at-will.
   *
   * @type {number}
   */
  get slotCost() {
    if (this.system.atWill) return 0;
    return this.system.slotCost ?? 1;
  }

  /**
   * Concentration DC
   *
   * @param {string} type - Type of concentration check
   * @param {object} [options] - Additional options
   * @throws {Error} - If type is invalid
   * @returns {number} - DC
   */
  getConcentrationDC(type = "defensive", options = {}) {
    const level = this.system.level || 0;
    switch (type) {
      // Defensive Casting
      case "defensive":
        return 15 + level * 2;

      // Maintain spell on damage taken
      case "damage": {
        const damage = options.damage ?? 0;
        return 15 + level + damage;
      }
      // Default nonsense value
      default:
        throw new Error(`Unrecgnized concentration check type: "${type}"`);
    }
  }
}
