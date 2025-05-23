import { NoAutocomplete } from "./mixins/no-autocomplete.mjs";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Apply Damage Prompt
 *
 * Handles damage application UX when adjustment is desired.
 *
 * Calls {@link ActorPF#applyDamage} when finally committing changes.
 *
 * Called primarily from {@link ActorPF.applyDamage}
 */
export class ApplyDamage extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  /** @type {number} */
  value = 0;
  /** @type {number} */
  bonus;
  /** @type {string} */
  bonusType = "untyped";
  /** @type {boolean} */
  isHealing;
  /** @type {boolean} */
  asWounds;
  /** @type {number} */
  critMult;
  /** @type {boolean} */
  asNonlethal;
  /** @type {number} */
  reduction;
  /** @type {Collection<ApplyDamageTarget>} */
  targets;
  /** @type {Array<pf1.models.action.DamagePartModel>} */
  instances;

  /** @type {boolean} */
  isMagic = false;

  /** @type {Function} */
  resolve;

  constructor(options) {
    const isHealing = options.value < 0;
    if (isHealing) options.value = -options.value;

    const { resolve } = options;

    super(options);

    this.damageOptions = {
      asNonlethal: options.asNonlethal ?? false,
      asWounds: options.asWounds ?? false,
      critMult: options.critMult ?? 0,
      dualHeal: options.dualHeal ?? game.settings.get("pf1", "dualHeal"),
    };

    Object.defineProperties(this, {
      resolve: {
        value: resolve,
        writable: true,
        enumerable: false,
      },
      isHealing: {
        value: isHealing,
        writable: false,
      },
      asWounds: {
        value: options.asWounds ?? false,
      },
      asNonlethal: {
        value: options.asNonlethal ?? false,
      },
      critMult: {
        value: options.critMult || 0,
      },
      value: {
        value: options.value,
        writable: true,
      },
      reduction: {
        value: options.reduction,
        writable: true,
      },
      woundsAndVigor: {
        value: false,
        writable: true,
      },
    });

    this._evaluateAction();
    this._prepareInstances();
    this._prepareTargets();
  }

  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1-v2", "apply-damage", "standard-form"],
    window: {
      resizable: true,
      minimizable: false,
    },
    position: {
      width: 460,
      height: "auto",
    },
    actions: {
      apply: this._onApply,
    },
  };

  get title() {
    return this.isHealing ? game.i18n.localize("PF1.ApplyHealing") : game.i18n.localize("PF1.ApplyDamage");
  }

  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/apply-damage-dialog.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  _preparePartContext(partId, context, options) {
    switch (partId) {
      case "footer": {
        context.buttons = [
          {
            action: "apply",
            type: "submit",
            label: game.i18n.localize("PF1.Apply"),
            icon: "fa-solid fa-heart-pulse",
            default: true,
          },
        ];
        break;
      }
      case "form": {
        this._prepareFormContext(context);
        break;
      }
    }

    return context;
  }

  _prepareFormContext(context) {
    context.value = this.value;
    context.bonus = this.bonus;
    context.bonusType = this.bonusType;
    context.isHealing = this.isHealing;
    context.reduction = this.reduction;
    context.targets = this.targets;
    context.instances = this.instances;
    context.hasPhysical = this.hasPhysical;
    context.hasEnergy = this.hasEnergy;
    context.options = this.damageOptions;
    context.useWoundsAndVigor = this.woundsAndVigor;
    context.multiTarget = context.targets.size > 1;

    context.damageTypes = pf1.registry.damageTypes.getLabels();
    for (const [key, dt] of pf1.registry.damageTypes.entries()) {
      if (dt.isUtility) delete context.damageTypes[key];
    }
  }

  /**
   * @override
   * @param {object} options
   * @param {Event} event
   */
  _onChangeForm(options, event) {
    const formData = foundry.utils.expandObject(new FormDataExtended(this.element).object);

    const name = event.target.name;
    const parts = name.split(".");
    if (parts[0] === "targets") {
      const idx = parts[1];
      const data = formData.targets[idx];
      this._addTargetData(data.uuid, data);
    }

    switch (name) {
      case "value":
        this.value = formData.value;
        break;
      case "bonus":
        this.bonus = formData.bonus;
        break;
      case "bonusType":
        this.bonusType = formData.bonusType;
        break;
      case "reduction":
        this.reduction = formData.reduction;
        break;
    }

    for (const target of this.targets) this._refreshTarget(target.uuid);

    // Merge options
    foundry.utils.mergeObject(this.damageOptions, formData.options);

    // TODO: Somehow preserve any module added data

    // Re-render if no action was triggered
    if (!event.target.dataset?.action) this.render({ parts: ["form"] });
  }

  /** @override */
  _onClose() {
    super._onClose();

    this.resolve?.(null);
  }

  /**
   * Prepare damage/healing instances.
   *
   * Merge damage instances of same type.
   */
  _prepareInstances() {
    const instances = this.options.instances;

    for (let i = 1; i < instances.length; i++) {
      const cur = instances[i];
      if (cur.value == 0) continue;

      // Merge with previous if one exists
      for (let y = 0; y < i; y++) {
        const prev = instances[y];
        if (prev.value == 0) continue;
        if (cur.types.equals(prev.types)) {
          prev.value += cur.value;
          cur.value = 0;
          break;
        }
      }
    }

    Object.defineProperty(this, "instances", {
      value: instances.filter((i) => i.value != 0),
      writable: false,
      enumerable: false,
    });
  }

  _evaluateAction() {
    const action = this.options.action;
    if (!action) return;

    this.isMagic = action.enhancementBonus > 0;
  }

  _prepareTargets() {
    /** @type {Array<pf1.models.action.DamagePartModel>} */
    const instances = this.instances ?? [];
    for (const instance of instances) {
      instance.label = pf1.utils.i18n.join(instance.names, "u", true);
    }

    const unknownTypes =
      instances.length === 0 ||
      instances.some((i) => i.standard.some((t) => !["physical", "energy"].includes(t.category)));

    Object.defineProperties(this, {
      hasPhysical: {
        value: this.isHealing
          ? false
          : unknownTypes
            ? true
            : instances.some((i) => i.standard.some((t) => t.isPhysical)),
        enumerable: false,
        writable: false,
      },
      hasEnergy: {
        value: this.isHealing ? false : unknownTypes ? true : instances.some((i) => i.standard.some((t) => t.isEnergy)),
        enumerable: false,
        writable: false,
      },
    });

    Object.defineProperty(this, "targets", {
      value: new Collection(),
      writable: false,
      enumerable: false,
    });

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpconfig = game.settings.get("pf1", "healthConfig");

    for (const actor of this.options.targets) {
      const hasHardness = this.isHealing ? false : actor.system.traits?.hardness > 0;

      const target = {
        uuid: actor.uuid,
        actor,
        name: actor.token?.name || actor.name,
        value: this.value,
        isToken: !!actor.token,
        ratio: 1,
        dr: this.hasPhysical ? this.getResistances(actor, "dr") : [],
        get visibleDR() {
          return this.dr.some((r) => r.visible);
        },
        eres: this.hasEnergy ? this.getResistances(actor, "eres") : [],
        get visibleER() {
          return this.eres.some((r) => r.visible);
        },
        hardness: {
          enabled: hasHardness,
          available: hasHardness,
          value: this.isHealing ? 0 : (actor.system.traits?.hardness ?? 0),
        },
        reduction: {
          total: 0,
          manual: undefined, // Manually entered
        },
        di: this.isHealing ? [] : (actor.system.traits?.di?.names ?? []),
        dv: this.isHealing ? [] : (actor.system.traits?.dv?.names ?? []),
        selected: true,
      };

      target.haveDIV = target.di.length || target.dv.length;
      target.haveDER = target.dr.length || target.eres.length || target.hardness.value;

      this.targets.set(target.uuid, target);

      this._refreshTarget(target.uuid);

      const cfg = hpconfig.getActorConfig(actor);
      this.woundsAndVigor ||= cfg.rules.useWoundsAndVigor ?? false;
    }
  }

  /**
   *
   * @param {ActorPF} actor
   * @param {"dr"|"eres"} resistanceType
   * @returns {object[]} - Array of results from {@link ActorPF._parseResistance()}
   */
  getResistances(actor, resistanceType = "dr") {
    const res = actor.system.traits?.[resistanceType];
    if (!res) return;

    const resistances = [];

    if (res.custom) {
      for (const entry of res.custom.split(pf1.config.re.traitSeparator)) {
        const re = actor._parseResistanceEntry(entry, resistanceType);
        resistances.push(re);
      }
    }
    if (res.value?.length) {
      for (const entry of res.value) {
        const re = actor._parseResistanceEntry(entry, resistanceType);
        resistances.push(re);
      }
    }

    const damageTypes = new Set(this.instances.map((i) => [...i.types]).flat());
    if (this.isMagic) damageTypes.add("magic");

    // Add in data used by this dialog
    const enrichResistance = (res) => {
      res.value = res.amount;
      res.active = false; // Toggled
      res.types = [res.type0?.id, res.type1?.id].filter((t) => t);
      res.typeIds = new Set(res.types);
      res.visible = true; // Shown
      res.enabled = true; // Available for toggling
      res.hasGeneric = res.isDR && (res.typeIds.size === 0 || res.typeIds.has(""));

      // Set generic resistances to be active by default
      if (res.hasGeneric) {
        res.active = true;
      }
      // DR is exclusive
      else if (res.isDR) {
        // Operator: true -> OR; false -> AND
        if (res.operator) {
          // OR; if any of the resistance types are in the damage types, the resistance is overcome
          if (res.isDR) res.active = !res.typeIds.some((t) => damageTypes.has(t));
        } else {
          // AND; if all of the resistance types are in the damage types, the resistance is overcome
          res.active = !res.typeIds.every((t) => damageTypes.has(t));
        }
      }
      // ER is inclusive
      else if (res.isER) {
        res.active = res.typeIds.some((t) => damageTypes.has(t));
      }

      // TODO: Disable DR/ER that did not match
      // TODO: Materials
      //if (!res.active) res.disabled = true;
    };

    for (const res of resistances) enrichResistance(res);

    return resistances;
  }

  /**
   * Does the reduction match the damage?
   *
   * @param {object} instance - Damage instance
   * @param {object} reduction - Reduction info
   * @param {boolean} dr - Is this DR or ER?
   * @returns {boolean}
   */
  _isReducedBy(instance, reduction, dr) {
    let match = false;

    // Base type mismatch
    if ((dr && !instance.isPhysical) || (!dr && !instance.isEnergy)) return false;

    // Generic and custom reduction always applies
    if (reduction.hasGeneric || reduction.custom) return true;

    const types = new Set(instance.typeIds);
    if (dr && this.isMagic) types.add("magic");

    // Check actual types
    // OR @deprecated
    if (reduction.operator) {
      match = reduction.typeIds.some((t) => types.has(t));
    }
    // AND
    else {
      // AND; if all of the resistance types are in the damage types, the resistance is overcome
      match = reduction.typeIds.every((t) => types.has(t));
    }

    // DR if not matching reduces (declares penetration)
    // ER if matching reduces (declares negation)
    return dr ? !match : match;
  }

  /**
   * Apply damage reduction
   *
   * Alters `instance.total` and `reduction.available` as necessary.
   *
   * @param {object} instance - Damage instance
   * @param {object} reduction - Reduction
   * @param {boolean} dr - Is this DR or ER?
   * @returns {number} - How much did this reduce?
   */
  _applyReduction(instance, reduction, dr) {
    if (instance.total <= 0) return 0;
    if (reduction.available <= 0) return 0;

    // Cache original availability
    const available = reduction.available;

    // Reduce available reduction
    reduction.available -= instance.total;

    // If available reduction is not enough to consume all damage, overflow remains as actual damage
    let overflow = 0;
    if (reduction.available < 0) {
      overflow = Math.abs(reduction.available);
      reduction.available = 0; // Normalize to zero, meaningless detail as this makes no difference
    }
    // No else, initial zero is correct if the damage was wholly consumed by reduction

    instance.total = overflow;

    // Return actual reduction
    return available - reduction.available;
  }

  /**
   * Process reductions against available instances.
   *
   * @param {object[]} instances
   * @param {object[]} reductions
   * @param {boolean} dr - Are these DR or ER?
   * @returns {number} - Total reduction
   */
  _processReductions(instances, reductions, dr) {
    let total = 0;

    for (const r of reductions) {
      if (!r.active) continue;
      if (r.value <= 0) continue;
      r.available = r.value;

      for (const instance of instances) {
        if (instance.total <= 0) continue;

        if (!this._isReducedBy(instance, r, dr)) continue;

        total += this._applyReduction(instance, r, dr);

        // Stop loop early if reduction ran out of juice
        if (r.available <= 0) break;
      }
    }

    return total;
  }

  _addTargetData(targetId, data) {
    const target = this.targets.get(targetId);

    const { dr, eres, ratio, reduction, hardness } = data;

    foundry.utils.mergeObject(target, { ratio, reduction: { manual: reduction }, hardness: { enabled: hardness } });

    if (dr) {
      for (let i = 0; i < target.dr.length; i++) dr[i] ??= { active: false };
      Object.values(dr).forEach((rdata, idx) => foundry.utils.mergeObject(target.dr[idx], rdata));
    }

    if (eres) {
      for (let i = 0; i < target.eres.length; i++) eres[i] ??= { active: false };
      Object.values(eres).forEach((rdata, idx) => foundry.utils.mergeObject(target.eres[idx], rdata));
    }
  }

  /**
   * Update target data based on form data and recalculate values.
   *
   * @internal
   * @param {string} targetId
   */
  _refreshTarget(targetId) {
    const target = this.targets.get(targetId);

    // Update value
    // TODO: Account for this.value being altered (shunt to untyped bonus or reduction)
    target.value = Math.floor(this.value * (target.ratio ?? 0));
    target.instances = pf1.utils.deepClone(this.instances);

    // No instances? Push raw value as generic instance
    if (target.instances.length == 0) {
      target.instances.push({
        value: this.value || 0,
        types: ["untyped"],
      });
    }

    // Add bonus value
    target.instances.push({
      value: this.bonus || 0,
      types: [this.bonusType],
    });

    // Initialize instances to this actor
    for (const instance of target.instances) {
      instance.total = Math.floor(instance.value * (target.ratio ?? 0));
      instance.typeIds = new Set(instance.types ?? []);

      const types = instance.typeIds.map(
        (t) => pf1.registry.damageTypes.get(t) || { id: t, isPhysical: false, isEnergy: false }
      );

      instance.isPhysical = types.some((t) => t.isPhysical);
      instance.isEnergy = types.some((t) => t.isEnergy);
      instance.isMixed = instance.isPhysical && instance.isEnergy; // Both
      instance.isUntyped = !instance.isPhysical && !instance.isEnergy; // Neither
    }

    // Reduction choices
    target.reduction.total = 0;

    // Apply physical reduction
    const physicalReduction = this._processReductions(target.instances, target.dr, true);
    target.reduction.total += physicalReduction;

    // Apply energy reduction
    const energyReduction = this._processReductions(target.instances, target.eres, false);
    target.reduction.total += energyReduction;

    // Hardness
    const hardnessValue = target.hardness.enabled ? target.hardness.value || 0 : 0;
    if (hardnessValue) {
      const hardness = { available: hardnessValue, total: hardnessValue, reduced: 0 };
      for (const instance of target.instances) {
        if (instance.isUntyped) continue;
        const reduction = this._applyReduction(instance, hardness);
        hardness.reduced += reduction;
        if (hardness.available <= 0) break;
      }

      target.reduction.total += hardness.reduced;
    }

    // Per-target and general reduction
    const targetReduction = target.reduction.manual || 0;
    const generalReduction = this.reduction || 0;
    if (targetReduction || generalReduction) {
      const tr = { available: targetReduction, total: targetReduction, reduced: 0 };
      const gr = { available: generalReduction, total: generalReduction, reduced: 0 };

      for (const instance of target.instances) {
        if (instance.isUntyped) continue;
        tr.reduced += this._applyReduction(instance, tr);
        gr.reduced += this._applyReduction(instance, gr);
      }

      target.reduction.total += tr.reduced + gr.reduced;
    }

    // Calculate total remaining health adjust
    target.value = 0;
    for (const instance of target.instances) {
      target.value += instance.total;
    }

    target.total = target.value;
  }

  /**
   * Apply health change
   *
   * @param {Event} event
   * @param {HTMLElement} target
   * @this {ApplyDamage}
   */
  static async _onApply(event, target) {
    event.preventDefault();

    const resolve = this.resolve;
    this.resolve = null; // Prevent _onClose() calling resolve
    const config = {
      value: this.options.value,
      reduction: this.reduction || 0,
      isHealing: this.isHealing,
      asWounds: this.asWounds,
      asNonlethal: this.asNonlethal,
      instances: this.instances,
      targets: this.targets,
    };

    // This causes clicks to go through the dialog
    this.element.inert = true;

    // Applied value with general damage reduction accounted for
    let value = Math.max(0, this.value);
    if (this.isHealing) value = -value; // Flip healing

    const updated = [];
    try {
      const promises = [];

      for (const target of this.targets) {
        const applyDamageOpts = this._getTargetDamageOptions(target);
        const p = target.actor.applyDamage(value, applyDamageOpts);

        p.then((r) => (r ? updated.push(target.actor) : null));

        promises.push(p);
      }

      const targetCount = await Promise.all(promises).then((res) => res.filter((r) => !!r).length);

      value = Math.abs(value);
      if (this.isHealing)
        ui.notifications.info(game.i18n.format("PF1.Application.Damage.ApplyHeal", { targets: targetCount }));
      else ui.notifications.info(game.i18n.format("PF1.Application.Damage.ApplyDamage", { targets: targetCount }));
    } catch (err) {
      ui.notifications.error(err.message, { console: false });
      throw err;
    } finally {
      this.close();

      config.updated = updated;
      resolve(config);
    }
  }

  _getTargetDamageOptions(target) {
    const options = pf1.utils.deepClone({
      ...this.damageOptions, // Spread damage options in, allowing modules to extend the options and slip in extra data
      reduction: target.reduction.total || 0,
      ratio: target.ratio ?? 1,
      event: this.options.event,
      message: this.options.message,
      element: this.options.element,
      instances: this.instances,
    });

    return options;
  }

  /**
   *
   * @param {object} options - Options passed to apply damage
   * @param {object} [renderOptions] - Render options passed to the application.
   * @returns {Promise<null|object>} - Null if cancelled, object describing applied settings.
   */
  static async wait(options, renderOptions = {}) {
    return new Promise((resolve) => {
      options.resolve = resolve;
      const app = new this(options);
      app.render(true, renderOptions);
    });
  }
}
