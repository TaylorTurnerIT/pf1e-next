import * as PF1CONST from "../const.mjs";
import { NoAutocomplete } from "./mixins/no-autocomplete.mjs";
import { extractActorDefenses, unwrapTraitList } from "@root/combat-next/target-defense-adapter.ts";
import { normalizeDamageTrait } from "@root/engine/resistance-dr.ts";
import { resolveIncomingDamage } from "@root/rules/elements/resistance-dr.ts";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** @import { ApplyDamageTarget, DamageInstance, DamageTypeChoice } from "./apply-damage"; */

/**
 * Apply Damage Prompt
 *
 * Handles damage application UX when adjustment is desired.
 *
 * Calls {@link pf1.documents.ActorPF#applyDamage} when finally committing changes.
 *
 * Called primarily from {@link pf1.documents.ActorPF.applyDamage}
 *
 * @example
 * ```
 * await pf1.applications.ApplyDamage.wait({ value: 20, targets: canvas.tokens.controlled });
 * ```
 */
export class ApplyDamage extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Base damage/healing value
   *
   * @type {number}
   */
  value = 0;

  /**
   * Arbitrary manual bonus
   *
   * @type {number}
   */
  bonus;

  /**
   * Type of the custom bonus.
   *
   * @type {string}
   */
  bonusType = "untyped";
  /**
   * Is this healing instead of damage?
   *
   * @type {boolean}
   */
  isHealing;

  /**
   * Is this to be applied directly to wounds with Wounds & Vigor optional rule?
   *
   * @type {boolean}
   */
  asWounds;

  /**
   * Critical multiplier.
   *
   * @type {number}
   */
  critMult;

  /**
   * Nonlethal
   *
   * @type {boolean}
   */
  asNonlethal;

  /**
   * General reduction applied to all
   *
   * @type {number}
   */
  reduction;

  /**
   * Targets
   *
   *  @type {foundry.utils.Collection<string,ApplyDamageTarget>}
   */
  targets;

  /**
   * Damage instances
   *
   * @type {Array<pf1.models.action.DamagePartModel>}
   */
  instances = [];

  /**
   * Does the damage have enhancement bonus or otherwise count as magic?
   *
   * @type {boolean}
   */
  isMagic = false;

  /**
   * Damage materials
   *
   * @type {Set<string>}
   */
  materials = new Set();

  /**
   * All resistances that exist.
   *
   * @type {Set<string>}
   */
  resistanceIds = new Set();

  /**
   * All damage types that exist
   *
   * @type {Set<string>}
   */
  damageIds = new Set();

  /**
   * Does this count as real adamantine?
   *
   * @type {boolean}
   */
  adamantine = false;

  /**
   * Allow bonus value
   *
   * @experimental
   */
  static ALLOW_BONUS = true;

  /**
   * Adamantine penetration of hardness
   *
   * It however only ignores hardness up to 20, but if it's higher, hardness applies in full.
   *
   * @todo
   * - Move this datapoint elsewhere
   *
   * @experimental
   */
  static ADAMANTINE_THRESHOLD = /** @type {const} */ (20);
  static ADAMANTINE_ID = /** @type {const} */ ("adamantine");

  /**
   * @hidden
   * @param {object} options
   */
  constructor(options) {
    super(options);

    this._initialize();
  }

  /** @hidden */
  _initialize() {
    const options = this.options;

    this.extraOptions = {
      action: options.action,
      attackIndex: options.attackIndex,
      reference: options.reference,
      event: options.event,
      message: options.message,
      element: options.element,
      interactive: true,
      dialog: true,
    };

    this.damageOptions = {
      asNonlethal: options.asNonlethal ?? false,
      asWounds: options.asWounds ?? false,
      critMult: options.critMult ?? 0,
      dualHeal: options.dualHeal ?? game.settings.get(PF1CONST.SYSTEM_ID, "dualHeal"),
      ...(options.save ? { save: options.save } : {}),
      ...(typeof options.isWeaponAttack === "boolean" ? { isWeaponAttack: options.isWeaponAttack } : {}),
      ...(typeof options.isAreaEffect === "boolean" ? { isAreaEffect: options.isAreaEffect } : {}),
      ...(typeof options.isSpellOrSupernatural === "boolean" ? { isSpellOrSupernatural: options.isSpellOrSupernatural } : {}),
      ...(typeof options.isChannelEnergy === "boolean" ? { isChannelEnergy: options.isChannelEnergy } : {}),
    };

    // TODO: Preserve arbitrary options

    Object.defineProperties(this, {
      isHealing: {
        value: options.isHealing,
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
      conditionalImmunities: {
        value: new Set(pf1.registry.damageTypes.filter((i) => !i.isModifier).map((i) => i.id)),
        writable: false,
      },
      fullImmunities: {
        value: new Set(pf1.registry.damageTypes.filter((i) => i.isModifier).map((i) => i.id)),
        writable: false,
      },
    });

    this._prepareInstances();
    this._evaluateAttack();
    this._prepareTargets();
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.isHealing = options.value < 0;
    if (options.isHealing) options.value = -options.value;

    return options;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "apply-damage", "standard-form"],
    window: {
      icon: "fa-solid fa-heart-pulse",
      resizable: true,
      minimizable: false,
    },
    position: {
      width: 460,
      height: "auto",
    },
    form: {
      handler: this._onSubmit,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    actions: {
      apply: this._onApply,
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    return this.isHealing ? _loc("PF1.ApplyHealth.Heal") : _loc("PF1.ApplyHealth.Damage");
  }

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/apply-damage-dialog.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} _options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, _options) {
    switch (partId) {
      case "footer":
        context.buttons = [
          {
            action: "apply",
            type: "submit",
            label: _loc("PF1.ApplyHealth.Label"),
            icon: "fa-solid fa-heart-pulse",
            default: true,
          },
        ];
        break;
      case "form":
        this._prepareFormContext(context);
        break;
    }

    return context;
  }

  /**
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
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

    context.damageTypes = pf1.registry.damageTypes.getLabels({ sort: false });
    for (const [key, dt] of pf1.registry.damageTypes.entries()) {
      if (dt.isUtility) delete context.damageTypes[key];
    }

    context.tags = [];

    this._addContextTags(context.tags);
  }

  /**
   * @experimental
   * @param {Array<object>} flags
   */
  _addContextTags(flags) {
    if (this.isHealing) return;

    const ids = new Set();

    // Add magic
    if (this.isMagic && this.resistanceIds.has("magic")) {
      const magic = pf1.registry.materials.get("magic");
      if (magic) flags.push({ id: "magic", label: magic.shortName || magic.name, data: magic });
      ids.add("magic");
    }

    // Add materials
    for (const materialId of this.materials) {
      if (this.resistanceIds.has(materialId) && !ids.has(materialId)) {
        ids.add(materialId);
        const material = pf1.registry.materials.get(materialId);

        if (material) flags.push({ id: materialId, label: material.shortName || material.name, data: material });
        else {
          const align = pf1.config.damageResistances[materialId];
          if (align) flags.push({ id: materialId, label: align });
        }
      }
    }

    // Special case for adamantine
    // Display if attack has adamantine and any of the targets have hardness
    const ae = this.constructor.ADAMANTINE_THRESHOLD || 0;
    const adamantineId = this.constructor.ADAMANTINE_ID;
    if (ae > 0 && this.adamantine && !ids.has(adamantineId)) {
      if (this.targets.some((t) => t.hardness.available)) {
        ids.add(adamantineId);
        const material = pf1.registry.materials.get(adamantineId);
        if (material) flags.push({ id: adamantineId, label: material.shortName || material.name, data: material });
      }
    }
  }

  /**
   * Form change handler
   *
   * @this {ApplyDamage}
   * @param {Event} event - Triggering event
   * @param {HTMLFormElement} form - Form
   * @param {foundry.applications.ux.FormDataExtended} formData - Form data
   */
  static _onSubmit(event, form, formData) {
    const target = event.target;

    formData = foundry.utils.expandObject(formData.object);

    const name = target.name;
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
        this.bonusType = formData.bonusType || "untyped";
        break;
      case "reduction":
        this.reduction = formData.reduction;
        break;
    }

    this._refreshTargets();

    // Merge options
    foundry.utils.mergeObject(this.damageOptions, formData.options);

    // TODO: Somehow preserve any module added data

    // Re-render if no action was triggered
    if (!event.target.dataset?.action) this.render({ parts: ["form"] });
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(null);
  }

  /**
   * Prepare damage/healing instances.
   *
   * Merge damage instances of same type.
   */
  _prepareInstances() {
    const instances = this.options.instances ?? [];

    // Add a fake damage instance if no instances are present.
    // Mostly to make it clear the damage is being treated as untyped.
    if (instances.length === 0 && this.options.value > 0) {
      const part = new pf1.models.action.DamagePartModel({ types: ["untyped"] });
      part.value = this.options.value || 0;
      instances.push(part);
    }

    for (let i = 1; i < instances.length; i++) {
      const cur = instances[i];
      if (cur.value === 0) continue;

      // Merge with previous if one exists
      for (let y = 0; y < i; y++) {
        const prev = instances[y];
        if (prev.value === 0) continue;
        if (cur.types.equals(prev.types)) {
          prev.value += cur.value;
          cur.value = 0;
          break;
        }
      }
    }

    Object.defineProperty(this, "instances", {
      value: instances.filter((i) => i.value !== 0),
      writable: false,
      enumerable: false,
    });

    // Record all known damage type IDs
    for (const instance of this.instances) {
      instance.typeIds = new Set(instance.types);
      for (const type of instance.typeIds) this.damageIds.add(type);
    }
  }

  /**
   * Evaluate attack and attacker info
   *
   * Determines attack materials, enhancement bonus, natural attack DR/magic penetration, etc.
   *
   * @todo
   * - Some of this data should be cached in the chat messages and not rely on the action's current state
   */
  _evaluateAttack() {
    /** @type {pf1.models.components.Action} */
    const action = this.options.action;
    if (!action) return;

    const actor = action.actor; // Attacker
    const item = action.item;

    const enhancement = action.enhancementBonus || 0;
    const hasEnhancement = enhancement > 0;
    const isNatural = action.item?.subType === "natural";
    const itemType = String(item?.type ?? "").toLowerCase();
    const isSpellAction = itemType === "spell" || action.actionType === "save";
    const isWeaponAction = itemType === "weapon" || itemType === "attack" || isNatural;
    if (this.damageOptions.isWeaponAttack === undefined && isWeaponAction) {
      this.damageOptions.isWeaponAttack = true;
    }
    if (this.damageOptions.isSpellOrSupernatural === undefined && isSpellAction) {
      this.damageOptions.isSpellOrSupernatural = true;
    }
    if (this.damageOptions.isAreaEffect === undefined && Boolean(action.measureTemplate?.type || action.area)) {
      this.damageOptions.isAreaEffect = true;
    }

    // Handle materials
    const materials = this.materials;

    // Bestiary p. 299: Attacker with DR/magic or DR/epic grants magic/epic bypass to natural attacks ONLY.
    let hasDRMagic = false;
    if (actor && isNatural) {
      const defs = typeof actor.getDefenses === "function" ? actor.getDefenses() : null;
      const resistances = defs?.dr ?? [];
      for (const r of resistances) {
        const typeEntries = Array.isArray(r?.types) ? r.types : [...(r?.types ?? [])];
        for (const t of typeEntries) {
          const id = normalizeDamageTrait(typeof t === "string" ? t : String(t?.id ?? ""));
          if (id === "magic") hasDRMagic = true;
          else if (id === "epic") materials.add("epic");
        }
      }
    }

    // Bestiary pp. 307-309: Alignment subtypes apply to BOTH natural attacks AND wielded weapons.
    if (actor && (isNatural || isWeaponAction)) {
      const subtypeList = unwrapTraitList(actor.system?.traits?.creatureSubtypes);
      for (const sub of subtypeList) {
        const norm = normalizeDamageTrait(sub);
        if (norm === "good" || norm === "evil" || norm === "lawful" || norm === "chaotic") {
          materials.add(norm);
        }
      }
    }

    // Explicit materials given
    if (this.options.material) {
      for (const matId of this.options.material) materials.add(matId);
    }
    // Dig up materials from linked action
    else {
      const material = pf1.registry.materials.get(action?.normalMaterial);
      if (material) materials.add(material.id);

      for (const addonId of action.addonMaterial ?? []) {
        const am = pf1.registry.materials.get(addonId);
        if (am) materials.add(am.id ?? addonId);
      }
    }

    // Fill in treated-as materials
    for (const matId of materials) {
      const material = pf1.registry.materials.get(matId);
      if (material?.treatedAs) materials.add(material.treatedAs);
    }

    // Add special marker for adamantine
    // Enhancement bonus granted adamantine penetration does not give full effects
    if (materials.has(this.constructor.ADAMANTINE_ID)) this.adamantine = true;

    // Material penetrations granted by enhancement bonus
    if (enhancement > 0) {
      for (let i = 0; i <= enhancement; i++) {
        const em = pf1.config.enhancementMaterialPenetration[i] ?? [];
        for (const materialId of em) materials.add(materialId);
      }
    }

    // Alignments
    if (item) {
      for (const alignmentId of Object.keys(pf1.config.damageResistances)) {
        const enabled = action.alignments?.[alignmentId] ?? item.alignments?.[alignmentId] ?? false;
        if (enabled) materials.add(alignmentId);
      }
    }

    // Record it all
    this.isMagic = hasEnhancement || (isNatural && hasDRMagic);
  }

  _prepareTargets() {
    /** @type {Array<pf1.models.action.DamagePartModel>} */
    const instances = this.instances ?? [];
    for (const instance of instances) {
      instance.label = pf1.utils.i18n.join(instance.names, "u", true);
    }

    const unknownTypes
      = instances.length === 0
        || instances.some((i) => i.standard.some((t) => !["physical", "energy"].includes(t.category)));

    Object.defineProperties(this, {
      hasPhysical: {
        value: this.isHealing
          ? false
          : (unknownTypes
              ? true
              : instances.some((i) => i.standard.some((t) => t.isPhysical))),
        enumerable: false,
        writable: false,
      },
      hasEnergy: {
        value: this.isHealing ? false : (unknownTypes ? true : instances.some((i) => i.standard.some((t) => t.isEnergy))),
        enumerable: false,
        writable: false,
      },
    });

    Object.defineProperty(this, "targets", {
      value: new foundry.utils.Collection(),
      writable: false,
      enumerable: false,
    });

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpconfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");

    for (const actor of this.options.targets) {
      const defs = actor.getDefenses();

      const hardness = defs?.h || 0;
      const hasHardness = this.isHealing ? false : hardness > 0;

      const target = {
        uuid: actor.uuid,
        actor,
        name: actor.token?.name || actor.name,
        value: this.value,
        isToken: !!actor.token,
        ratio: 1,
        defenses: defs,
        dr: this.hasPhysical ? this.getResistances(actor, "dr", defs) : [],
        get visibleDR() {
          return this.dr.some((r) => r.visible);
        },
        er: this.hasEnergy ? this.getResistances(actor, "er", defs) : [],
        get visibleER() {
          return this.er.some((r) => r.visible);
        },
        hardness: {
          active: false,
          available: hasHardness,
          value: hardness,
          disabled: true,
        },
        reduction: {
          total: 0,
          manual: undefined, // Manually entered
        },
        amplification: {
          total: 0,
        },
        di: this.isHealing ? [] : this._getRelevantDamageTypes(defs?.di, true),
        dv: this.isHealing ? [] : this._getRelevantDamageTypes(defs?.dv, true),
        selected: true,
      };

      if (hasHardness) {
        // Adamantine effect is applied here to see if it's even relevant
        let effectiveHardness = hardness;
        if (this._needsHardnessAdjust(target, hardness)) {
          effectiveHardness = this._applyHardnessAdjust(target, hardness);
        }
        target.hardness.active = effectiveHardness > 0;
        target.hardness.disabled = effectiveHardness <= 0;
        target.hardness.effective = effectiveHardness;
      }

      target.haveDIV = target.di.length || target.dv.length;
      target.haveDER = target.dr.length || target.er.length || target.hardness.effective;

      this.targets.set(target.uuid, target);

      this._refreshTarget(target.uuid);

      const cfg = hpconfig.getActorConfig(actor);
      this.woundsAndVigor ||= cfg.rules.useWoundsAndVigor ?? false;
    }
  }

  /**
   * Get relevant damage type information.
   *
   * @param {"dv" | "di"} trait
   * @param {boolean} enable
   * @returns {Array<DamageTypeChoice>}
   */
  _getRelevantDamageTypes(trait, enable = false) {
    const rv = [];
    if (!trait) return rv;

    const isVuln = trait === "dv";

    for (const typeId of trait.standard) {
      if (!this.damageIds.has(typeId)) continue; // Skip instances that don't occur

      const type = pf1.registry.damageTypes.get(typeId);

      // Vulnerabilities only work on energy damage for this dialog
      if (isVuln && !type.isEnergy) continue;

      rv.push({ label: type?.name || typeId, id: typeId, active: enable, disabled: !enable });
    }

    for (const custom of trait.custom) rv.push({ label: custom });

    return rv;
  }

  #ALL_DAMAGE_TYPES;
  #COMMON_TYPES;

  /**
   *
   * @param {pf1.documents.ActorPF} actor               - The actor to retrieve resistances for
   * @param {"dr" | "er"} resistanceType  - The type of resistance to retrieve
   * @param {ReturnType<pf1.documents.ActorPF["getDefenses"]>} defs
   * @returns {EnrichedResistanceEntry[]} - Array of processed resistance entries with extra info
   */
  getResistances(actor, resistanceType = "dr", defs) {
    defs ??= actor.getDefenses();

    const res = defs?.[resistanceType];
    if (!res) return [];

    /** @type {pf1.documents.ParsedResistanceEntry[]} */
    const resistances = pf1.utils.deepClone(defs[resistanceType] ?? []);

    this.#ALL_DAMAGE_TYPES = new Set(this.instances.flatMap((i) => [...i.types]));

    // Types common to all instances
    const commonTypes = new Set();
    // Is magical attack?
    if (this.isMagic) commonTypes.add("magic");
    // Has relevant material?
    for (const material of this.materials) commonTypes.add(material);

    for (const type of commonTypes) this.#ALL_DAMAGE_TYPES.add(type);
    this.#COMMON_TYPES = commonTypes;

    for (const res of resistances) {
      this.#enrichResistance(res, resistanceType);
    }

    return resistances;
  }

  /**
   * Get Type information
   *
   * @param {string} typeId
   * @returns {object}
   */
  #getType(typeId) {
    return (
      pf1.registry.damageTypes.get(typeId)
      ?? pf1.registry.materials.get(typeId) ?? { name: pf1.config.damageResistances[typeId] ?? typeId }
    );
  }

  /**
   * Enrich Resistance entry with more information
   *
   * @param {object} res
   * @param {"dr" | "eres"} resistanceType
   */
  #enrichResistance(res, resistanceType) {
    // Add in data used by this dialog
    res.types ??= [];
    res.types
      = [...res.types]
        .map((typeId) => {
          const type = this.#getType(typeId);
          return {
            id: typeId,
            name: type.shortName || type.name,
            data: type,
          };
        })
        .filter((t) => t?.id) ?? [];

    res.value = res.amount;
    res.active = false; // Toggled
    res.typeIds = new Set(res.types.map((t) => t.id));
    res.visible = true; // Shown
    res.isDR = resistanceType === "dr";
    res.isER = !res.isDR;
    res.custom = !res.types?.some((t) => t.id);
    // res.enabled = true; // UNUSED; Available for toggling
    res.hasGeneric = res.isDR && (res.typeIds.size === 0 || res.typeIds.has(""));
    res.label = pf1.utils.internal.formatResistanceEntry(
      res.amount,
      res.types.map((t) => t.name),
      resistanceType,
    );

    for (const type of res.typeIds) this.resistanceIds.add(type);

    // Set generic resistances to be active by default
    if (res.hasGeneric) {
      res.active = true;
    }
    // Make custom resistance always available but not enabled by default
    else if (res.custom) {
      // NOP, don't disable but don't activate either
    }
    // DR is exclusive (honors PF1e AND conjunction vs OR disjunction — fixes RE-008)
    else if (res.isDR) {
      const isAnd = res.operator === false || res.operator === "and";
      const isBypassedBySet = (traitSet) => {
        const ids = [...res.typeIds];
        if (ids.length === 0) return false;
        return isAnd ? ids.every((t) => traitSet.has(t)) : ids.some((t) => traitSet.has(t));
      };
      // Active if at least one instance fails to bypass this DR
      res.active = this.instances.length === 0
        ? !isBypassedBySet(this.#COMMON_TYPES)
        : this.instances.some((i) => !isBypassedBySet(i.typeIds.union(this.#COMMON_TYPES)));

      // Consider resistances that weren't activated for disabling entirely
      if (!res.active) {
        res.disabled = isBypassedBySet(this.#COMMON_TYPES)
          || this.instances.every((i) => isBypassedBySet(i.typeIds));
      }
    }
    // ER is inclusive
    else if (res.isER) {
      res.active = res.typeIds.some((t) => this.#ALL_DAMAGE_TYPES.has(t));

      // ER not activated by default is not relevant to display
      if (!res.active) res.disabled = true;
    }
  }

  /**
   * Does the reduction match the damage?
   *
   * @param {ApplyDamageTarget} target - Target
   * @param {object} instance - Damage instance
   * @param {object} reduction - Reduction info
   * @param {Array}  reduction.typeIds - Types of the reduction
   * @param {boolean} reduction.hasGeneric - Is this a generic reduction?
   * @param {boolean} reduction.custom - Is this a custom reduction?
   * @param {boolean} dr - Is this DR or ER?
   * @returns {boolean} - Does the reduction apply to this instance?
   */
  _isReducedBy(target, instance, reduction, dr) {
    // Base type mismatch
    if ((dr && !instance.isPhysical) || (!dr && !instance.isEnergy)) return false;

    // Generic and custom reduction always applies
    if (reduction.hasGeneric || reduction.custom) return true;

    const types = new Set(instance.typeIds); // Copy
    if (dr) {
      if (this.isMagic) types.add("magic");
      for (const materialId of this.materials) types.add(materialId);
    }

    // Check actual types (RE-008: honor DR AND conjunction vs OR disjunction)
    if (dr) {
      const isAnd = reduction.operator === false || reduction.operator === "and";
      const ids = [...reduction.typeIds];
      const bypassed = ids.length > 0 && (isAnd ? ids.every((t) => types.has(t)) : ids.some((t) => types.has(t)));
      return !bypassed;
    }

    // ER if matching reduces (declares negation)
    return [...reduction.typeIds].some((t) => types.has(t));
  }

  /**
   * Apply damage reduction
   *
   * Alters `instance.total` and `reduction.available` as necessary.
   *
   * @param {ApplyDamageTarget} target - Target
   * @param {object} instance - Damage instance
   * @param {object} reduction - Reduction
   * @param {boolean} dr - Is this DR or ER?
   * @returns {number} - How much did this reduce?
   */
  _applyReduction(target, instance, reduction, dr = false) {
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
    // Nothing else, initial zero is correct if the damage was wholly consumed by reduction

    instance.total = overflow;

    // Return actual reduction
    return available - reduction.available;
  }

  /**
   * Apply Vulnerabilities
   *
   * @param {ApplyDamageTarget} target
   * @returns {number}
   */
  _processVulnerabilities(target) {
    const targetVulns = new Set(target.dv.filter((i) => i.active).map((i) => i.id));
    if (targetVulns.size === 0) return 0;

    let amplified = 0;
    for (const instance of target.instances) {
      if (![...instance.typeIds].some((t) => targetVulns.has(t))) continue;

      const amp = Math.floor(instance.total * 0.5); // +50%
      instance.total += amp;
      amplified += amp;
    }

    return amplified;
  }

  /**
   * Apply Immunities
   *
   * @param {ApplyDamageTarget} target
   * @returns {number}
   */
  _processImmunities(target) {
    const targetImmunities = target.di.filter((i) => i.active).map((i) => i.id);
    const fullTargetImmunities = new Set(targetImmunities.filter((i) => this.fullImmunities.has(i)));
    const conditionalTargetImmunities = new Set(targetImmunities.filter((i) => this.conditionalImmunities.has(i)));

    let immunized = 0;

    for (const instance of target.instances) {
      const typeList = [...instance.typeIds];
      instance.immune
        = typeList.some((t) => fullTargetImmunities.has(t))
          || (typeList.length > 0 && typeList.every((t) => conditionalTargetImmunities.has(t)));

      if (instance.immune) {
        immunized += instance.total;
        instance.total = 0;
      }
    }

    return immunized;
  }

  /**
   * Is hardness needing to be modified by any reason?
   *
   * @param {ApplyDamageTarget} target - Target
   * @param {number} hardness - Hardness value
   * @returns {boolean}
   */
  _needsHardnessAdjust(target, hardness) {
    if (hardness <= 0) return false;
    if (!this.adamantine) return false;

    // PF1e RAW (CRB p. 154, CegarHardening.lean:464): Adamantine bypasses hardness strictly less than 20
    return hardness < (this.constructor.ADAMANTINE_THRESHOLD || 0);
  }

  /**
   * Apply hardness modification
   *
   * @param {ApplyDamageTarget} target - Target
   * @param {number} hardness - Hardness
   * @returns {number} - New hardness
   */
  _applyHardnessAdjust(target, hardness) {
    // PF1e RAW (CRB p. 154, CegarHardening.lean:464): Adamantine ignores hardness strictly less than 20
    if (hardness < (this.constructor.ADAMANTINE_THRESHOLD || 0)) return 0;

    return hardness;
  }

  /**
   * Process reductions against available instances.
   *
   * @param {ApplyDamageTarget} target
   * @param {object[]} instances - Damage instances
   * @param {object[]} reductions
   * @param {boolean} [dr] - Are these DR or ER?
   * @returns {number} - Total reduction
   */
  _processReductions(target, instances, reductions, dr = false) {
    let total = 0;

    let reductionLimit = 0;
    if (dr) {
      for (const r of reductions) {
        if (r.value > reductionLimit) reductionLimit = r.value;
      }
    }
    else {
      reductionLimit = Infinity;
    }

    for (const reduction of reductions) {
      if (!reduction.active) continue;
      if (reduction.value <= 0) continue;
      reduction.available = Math.min(reduction.value, reductionLimit);

      for (const instance of instances) {
        if (instance.total <= 0) continue;

        if (!this._isReducedBy(target, instance, reduction, dr)) continue;

        // Already reduced more than this DR does
        if (dr && reductionLimit <= 0) continue;

        const reduced = this._applyReduction(target, instance, reduction, dr);
        if (dr) reductionLimit -= reduced;

        total += reduced;

        // Stop loop early if reduction ran out of juice
        if (reduction.available <= 0) break;
      }
    }

    return total;
  }

  /**
   * Add Data to Target
   *
   * Used by {@link _onSubmit}
   *
   * @private
   * @param {string} targetId
   * @param {object} data
   */
  _addTargetData(targetId, data) {
    const target = this.targets.get(targetId);

    const { dr, er, ratio, di, dv, reduction, hardness } = data;

    foundry.utils.mergeObject(target, { ratio, reduction: { manual: reduction }, hardness: { active: hardness } });

    if (dr || er || di || dv || hardness !== undefined) {
      target._hasManualDefenseOverrides = true;
    }

    if (dr) this._mergeTargetData(target.dr, dr);
    if (er) this._mergeTargetData(target.er, er);
    if (di) this._mergeTargetData(target.di, di);
    if (dv) this._mergeTargetData(target.dv, dv);
  }

  /**
   * Used by {@link addTargetData}
   *
   * @hidden
   * @internal
   * @param {*} dest
   * @param {*} source
   */
  _mergeTargetData(dest, source) {
    for (let i = 0; i < dest.length; i++) source[i] ??= { active: false };
    for (const [idx, rdata] of Object.values(source).entries()) {
      foundry.utils.mergeObject(dest[idx], rdata);
    }
  }

  /**
   * Refresh All Targets
   *
   * @hidden
   * @internal
   */
  _refreshTargets() {
    for (const target of this.targets) {
      this._refreshTarget(target.uuid);
    }
  }

  /**
   * Update target data based on form data and recalculate values.
   *
   * @hidden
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
    if (target.instances.length === 0) {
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

    // Master Spec v2.5 L2.3: snapshot un-mutated pre-defense instances (including non-zero manual bonus
    // and dialog bypass traits) for single canonical defense resolution at preview and commit.
    const dialogTraits = new Set();
    if (this.isMagic) dialogTraits.add("magic");
    if (this.adamantine) dialogTraits.add("adamantine");
    if (this.materials) {
      for (const mat of this.materials) {
        if (mat) dialogTraits.add(mat);
      }
    }
    target._rawPreDefenseInstances = target.instances
      .filter((inst) => Number(inst?.amount ?? inst?.value ?? 0) !== 0 || target.instances.length === 1)
      .map((inst) => {
        const cloned = pf1.utils.deepClone(inst);
        const existingTraits = Array.isArray(cloned.traits) ? cloned.traits : [];
        if (dialogTraits.size > 0) {
          cloned.traits = [...new Set([...existingTraits, ...dialogTraits])];
        }
        if (this.adamantine) cloned.isActualAdamantine = true;
        if (this.isMagic) cloned.isMagical = true;
        return cloned;
      });

    // Initialize instances to this actor
    for (const instance of target.instances) {
      instance.total = Math.floor(instance.value * (target.ratio ?? 0));

      instance.typeIds = new Set(instance.types);

      instance.reduced = 0;

      const types = [...instance.typeIds].map(
        (t) => pf1.registry.damageTypes.get(t) || { id: t, isPhysical: false, isEnergy: false },
      );

      instance.isPhysical = types.some((t) => t.isPhysical);
      instance.isEnergy = types.some((t) => t.isEnergy);
      instance.isMixed = instance.isPhysical && instance.isEnergy; // Both
      instance.isUntyped = !instance.isPhysical && !instance.isEnergy; // Neither
    }

    // Canonical single-pass preview when actor provides PF1e-Next `resolveDamageDefenses` (honors AND DR & finite pools)
    if (!this.isHealing && typeof target.actor?.resolveDamageDefenses === "function") {
      const previewRatio = target.ratio ?? 1;
      const scaledPreview = target._rawPreDefenseInstances.map((inst) => ({
        ...inst,
        amount: Math.floor(Number(inst.amount ?? inst.value ?? 0) * previewRatio),
      }));
      const scaledInputTotal = scaledPreview.reduce((acc, inst) => acc + Math.max(0, inst.amount), 0);
      const resolveOpts = {
        ...(this.damageOptions?.save ? { save: this.damageOptions.save } : {}),
        ...(this.damageOptions?.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
        ...(typeof this.damageOptions?.isWeaponAttack === "boolean" ? { isWeaponAttack: this.damageOptions.isWeaponAttack } : {}),
        ...(typeof this.damageOptions?.isAreaEffect === "boolean" ? { isAreaEffect: this.damageOptions.isAreaEffect } : {}),
        ...(typeof this.damageOptions?.isChannelEnergy === "boolean" ? { isChannelEnergy: this.damageOptions.isChannelEnergy } : {}),
      };
      let canonicalPreview;
      if (target._hasManualDefenseOverrides) {
        const extracted = extractActorDefenses(target.actor);
        const dr = Array.isArray(target.dr)
          ? target.dr
              .filter((r) => r.active && Number(r.value ?? r.amount ?? 0) > 0)
              .map((r, idx) => {
                const bypassTraits = [...(r.typeIds ?? [])].map(normalizeDamageTrait).filter(Boolean);
                const isAnd = r.operator === false || r.operator === "and";
                return {
                  id: `dialog-dr-${idx}`,
                  value: Number(r.value ?? r.amount ?? 0),
                  bypassLogic: bypassTraits.length === 0 ? "none" : (isAnd ? "and" : "or"),
                  bypassTraits,
                  poolMax: null,
                  sourceLabel: r.label ?? "DR",
                };
              })
          : extracted.dr.map((entry) => ({
              ...(entry.id ? { id: entry.id } : {}),
              value: entry.value,
              bypassLogic: entry.bypassLogic,
              bypassTraits: [...entry.bypassTraits],
              poolMax: entry.poolMax ?? null,
              ...(entry.poolRemaining === undefined ? {} : { poolRemaining: entry.poolRemaining }),
              ...(entry.stackExplicit ? { stackExplicit: true } : {}),
              sourceLabel: entry.sourceLabel ?? "Actor DR",
            }));
        const energyResistance = new Map();
        if (Array.isArray(target.er)) {
          for (const r of target.er) {
            if (!r.active) continue;
            const val = Number(r.value ?? r.amount ?? 0);
            if (!(val > 0)) continue;
            for (const t of r.typeIds ?? []) {
              const norm = normalizeDamageTrait(String(t));
              if (norm) energyResistance.set(norm, Math.max(energyResistance.get(norm) ?? 0, val));
            }
          }
        }
        else {
          for (const er of extracted.energyResistance) {
            energyResistance.set(er.energyType, Math.max(energyResistance.get(er.energyType) ?? 0, er.value));
          }
        }
        const damageImmunities = Array.isArray(target.di)
          ? new Set(target.di.filter((i) => i.active && i.id).map((i) => normalizeDamageTrait(String(i.id))))
          : new Set(extracted.energyImmunity);
        const vulnerabilities = Array.isArray(target.dv)
          ? new Set(target.dv.filter((i) => i.active && i.id).map((i) => normalizeDamageTrait(String(i.id))))
          : new Set(extracted.energyVulnerability);
        const hardness = target.hardness?.available
          ? (target.hardness.active ? Number(target.hardness.value ?? extracted.hardness ?? 0) : 0)
          : extracted.hardness;
        const normalizedPreview = scaledPreview.map((inst) => {
          const allTypes = inst?.types ? [...inst.types] : [];
          return {
            amount: Number(inst?.amount ?? inst?.value ?? 0),
            damageType: String(inst?.damageType ?? allTypes[0] ?? "untyped"),
            ...(allTypes.length > 1 ? { secondaryDamageTypes: allTypes.slice(1).map(String) } : {}),
            ...(Array.isArray(inst?.traits) ? { traits: inst.traits } : {}),
            ...(typeof inst?.enhancementBonus === "number" ? { enhancementBonus: inst.enhancementBonus } : {}),
            ...(typeof inst?.isActualAdamantine === "boolean" ? { isActualAdamantine: inst.isActualAdamantine } : {}),
            ...(typeof inst?.isMagical === "boolean" ? { isMagical: inst.isMagical } : {}),
          };
        });
        canonicalPreview = resolveIncomingDamage(
          {
            dr,
            energyResistance,
            hardness,
            damageImmunities,
            conditionImmunities: new Set(extracted.conditionImmunity),
            vulnerabilities,
            ...(extracted.immunePrecision ? { immunePrecision: true } : {}),
            ...(extracted.immuneCritical ? { immuneCritical: true } : {}),
            ...(extracted.incorporeal ? { incorporeal: true } : {}),
            ...(extracted.isObject ? { isObject: true } : {}),
            ...(extracted.creatureTypes?.includes("undead") ? { isUndead: true } : {}),
            ...(extracted.negativeEnergyAffinity ? { negativeEnergyAffinity: true } : {}),
            ...(extracted.creatureTypes?.includes("construct") ? { isConstruct: true } : {}),
            ...(extracted.creatureTypes?.length > 0 ? { creatureTypes: extracted.creatureTypes } : {}),
            ...(extracted.swarmSize ? { swarmSize: extracted.swarmSize } : {}),
            ...(extracted.regeneration ? { regeneration: extracted.regeneration } : {}),
            ...(extracted.saveFeatures ? { saveFeatures: extracted.saveFeatures } : {}),
          },
          normalizedPreview,
          resolveOpts,
        );
      }
      else {
        canonicalPreview = target.actor.resolveDamageDefenses(scaledPreview, resolveOpts);
      }
      const targetReduction = target.reduction.manual || 0;
      const generalReduction = this.reduction || 0;
      const manualDelta = targetReduction + generalReduction;
      target.reduction.general = generalReduction;
      target.reduction.individual = targetReduction;
      target.reduction.manualDelta = manualDelta;
      target.reduction.canonicalPreview = canonicalPreview;
      target.amplification.total = Math.max(0, canonicalPreview.totalDamage - scaledInputTotal);
      target.value = Math.max(0, canonicalPreview.totalDamage - manualDelta);
      target.total = target.value;
      target.reduction.total = Math.max(0, scaledInputTotal - target.value);
      return;
    }

    // Legacy fallback when actor has no PF1e-Next `resolveDamageDefenses`
    // Vulnerabilities
    const amplified = this._processVulnerabilities(target);
    target.amplification.total += amplified;

    // Reduction choices
    target.reduction.total = 0;

    // Process immunities
    const immunized = this._processImmunities(target);
    target.reduction.immunized = immunized;
    target.reduction.total += immunized;

    // Apply physical reduction
    const physicalReduction = this._processReductions(target, target.instances, target.dr, true);
    target.reduction.physical = physicalReduction;
    target.reduction.total += physicalReduction;

    // Apply energy reduction
    const energyReduction = this._processReductions(target, target.instances, target.er, false);
    target.reduction.energy = energyReduction;
    target.reduction.total += energyReduction;

    // Hardness (CRB p. 173 / RE-019: applies to ALL damage types including untyped!)
    if (target.hardness.active) {
      const hardness = target.hardness;
      hardness.available = hardness.total = hardness.effective || 0;
      hardness.reduced = 0;

      for (const instance of target.instances) {
        const reduction = this._applyReduction(target, instance, hardness);
        hardness.reduced += reduction;
        if (hardness.available <= 0) break;
      }

      target.reduction.hardness = hardness.reduced;
      target.reduction.total += hardness.reduced;
    }

    // Per-target and general reduction
    const targetReduction = target.reduction.manual || 0;
    const generalReduction = this.reduction || 0;
    if (targetReduction || generalReduction) {
      const tr = { available: targetReduction, total: targetReduction, reduced: 0 };
      const gr = { available: generalReduction, total: generalReduction, reduced: 0 };

      for (const instance of target.instances) {
        tr.reduced += this._applyReduction(target, instance, tr);
        gr.reduced += this._applyReduction(target, instance, gr);
      }

      target.reduction.general = gr.reduced;
      target.reduction.individual = tr.reduced;
      target.reduction.total += tr.reduced + gr.reduced;
    }
    else {
      target.reduction.general = 0;
      target.reduction.individual = 0;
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
   * @this {ApplyDamage}
   * @param {Event} event
   * @param {HTMLElement} _target
   */
  static async _onApply(event, _target) {
    event.preventDefault();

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

    // Applied value with manual bonus preserved cleanly for both damage and healing (Master Spec v2.5 L2.3)
    const rawTotal = Math.max(0, (Math.max(0, this.value) + (this.bonus || 0)));
    const value = this.isHealing ? -rawTotal : rawTotal;

    const updated = [];
    try {
      const promises = [];

      for (const target of this.targets) {
        const applyDamageOpts = this._getTargetDamageOptions(target);
        console.debug(
          "PF1 | Applying",
          value,
          "damage with",
          applyDamageOpts.reduction,
          "reduction to",
          target.actor.name,
          `[${target.actor.uuid}]`,
        );
        const p = target.actor.applyDamage(value, applyDamageOpts);

        p.then((r) => (r ? updated.push(target.actor) : null));

        promises.push(p);
      }

      const targetCount = await Promise.all(promises).then((res) => res.filter((r) => !!r).length);

      if (this.isHealing)
        ui.notifications.info("PF1.Application.Damage.ApplyHeal", { format: { targets: targetCount } });
      else ui.notifications.info("PF1.Application.Damage.ApplyDamage", { format: { targets: targetCount } });
    }
    catch (err) {
      ui.notifications.error(err.message, { console: false });
      throw err;
    }
    finally {
      this.close();

      config.updated = updated;

      this.#resolvers.resolve(config);
    }
  }

  /**
   * Get per-target options to pass to {@link pf1.documents.ActorPF.prototype.applyDamage ActorPF#applyDamage()}
   *
   * @param {ApplyDamageTarget} target - Target
   * @returns {object} - Options
   */
  _getTargetDamageOptions(target) {
    const useCanonicalSinglePass = typeof target.actor?.resolveDamageDefenses === "function";
    const manualReductionDelta = (target.reduction.manual || 0) + (this.reduction || 0);
    const hasManualOverrides = Boolean(useCanonicalSinglePass && !this.isHealing && target._hasManualDefenseOverrides);
    const rawTotal = Math.max(0, Math.max(0, this.value) + (this.bonus || 0));
    const sourceInstances = (useCanonicalSinglePass && Array.isArray(target._rawPreDefenseInstances))
      ? target._rawPreDefenseInstances
      : target.instances;

    const options = {
      ...this.damageOptions, // Spread damage options in, allowing modules to extend the options and slip in extra data
      ...this.extraOptions, // Additional options that might otherwise be lost
      reduction: hasManualOverrides
        ? Math.max(0, rawTotal - (target.value ?? 0))
        : (useCanonicalSinglePass ? manualReductionDelta : (target.reduction.total || 0)),
      manualReductionDelta,
      ratio: hasManualOverrides ? 1 : (target.ratio ?? 1),
      ...(hasManualOverrides && (target.value ?? 0) > rawTotal ? { amplification: (target.value ?? 0) - rawTotal } : {}),
      ...(hasManualOverrides
        ? { resolveDefenses: false, _defensesResolved: true, defenseBreakdown: target.reduction.canonicalPreview }
        : (this.isHealing ? { resolveDefenses: false } : {})),
      instances: sourceInstances.map((i) => {
        const cloned = pf1.utils.deepClone(i);
        const DamagePartModel = pf1?.models?.action?.DamagePartModel;
        if (typeof DamagePartModel === "function") {
          const ins = new DamagePartModel(cloned);
          for (const [k, val] of Object.entries(cloned)) {
            ins[k] = val;
          }
          return ins;
        }
        return cloned;
      }),
    };

    pf1.utils.internal.callOldHook("pf1ApplyDamageTargetOptions", "pf1.damage.target.configure", false, this, target, options);
    Hooks.callAll("pf1.damage.target.configure", this, target, options);

    return options;
  }

  /**
   * @param {object} options - Options passed to apply damage
   * @param {object} [renderOptions] - Render options passed to the application.
   * @returns {Promise<null | object>} - Null if cancelled, object describing applied settings.
   */
  static async wait(options, renderOptions = {}) {
    const app = new this(options);
    app.render(true, renderOptions);
    return app.promise;
  }

  /**
   * @override
   * @hidden
   */
  _onPosition(position) {
    super._onPosition(position);

    // For automatic height always
    this.element.style.height = "auto";
  }
}
