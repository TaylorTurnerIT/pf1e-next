import { ActionItemModel } from "./abstract/action-item-model.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Buff item data model
 *
 * More or less ephemeral effects, such as spell buffs.
 *
 * @hideconstructor
 */
export class BuffModel extends ActionItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "buff",
    label: "CONFIG.Item.typeLabels.buff",
    passive: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "temp" }),
      active: new fields.BooleanField({ ...optional }),
      level: new fields.NumberField({ integer: true, ...optional }),
      duration: new fields.SchemaField(
        {
          value: new pf1.models.fields.FormulaField(),
          units: new fields.StringField({ ...optional }),
          end: new fields.StringField({ blank: false, ...optional }),
          start: new fields.NumberField({ ...optional }),
        },
        { ...optional },
      ),
      conditions: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      hideFromToken: new fields.BooleanField({ ...optional }),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

    // Add activation time when not present
    if (changed.system?.active && changed.system?.duration?.start === undefined) {
      foundry.utils.setProperty(changed, "system.duration.start", game.time.worldTime);
    }

    if (this.isActive && changed.system?.active === false) {
      const effect = this.effect;
      context.pf1 ??= {};
      context.pf1.startTime = effect?.duration.startTime;
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Update data
   * @param {object} context - Update context options
   * @param {string} userId - User ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    if (changed.system === undefined) return; // No system data updates

    // Following requires actor
    const actor = this.parent.actor;
    if (!actor) return;

    const isMigration = context.pf1?.action === "migration";
    if (isMigration) return;

    // Toggle buff hook
    const isActive = changed.system?.active;
    if (isActive !== undefined) {
      if (game.user?.id === userId) {
        void this._clearFiniteDrPools(actor);
      }
      pf1.utils.internal.callOldHook("pf1ToggleActorBuff", "pf1.item.toggle", false, actor, this.parent, isActive);
      Hooks.callAll("pf1.item.toggle", this.parent, isActive);
    }

    if (game.user.id === userId) {
      const oldLevel = context.pf1?.item?.[this.parent.id]?.level;
      if (oldLevel !== undefined && oldLevel !== this.level) {
        const level = {
          previous: oldLevel,
          new: this.level,
        };

        this.parent._executeScriptCalls("changeLevel", { level });
      }
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} data - Creation data
   * @param {object} context - Creation context
   * @param {string} userId - User ID
   */
  _onCreate(data, context, userId) {
    super._onCreate(data, context, userId);

    const actor = this.parent.actor;
    const isActive = this.isActive;
    if (actor && isActive) {
      pf1.utils.internal.callOldHook("pf1ToggleActorBuff", "pf1.item.toggle", false, actor, this.parent, true);
      Hooks.callAll("pf1.item.toggle", this.parent, true);
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} context - Delete context options
   * @param {string} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    const actor = this.parent.actor;
    if (!actor) return;

    if (game.user?.id === userId) {
      void this._clearFiniteDrPools(actor);
    }

    // Run script call(s)
    if (this.isActive) {
      if (game.user.id === userId) {
        const startTime = context.pf1?.startTime;
        this.parent._executeScriptCalls("toggle", { state: false, startTime });
      }

      pf1.utils.internal.callOldHook("pf1ToggleActorBuff", "pf1.item.toggle", false, actor, this.parent, false);
      Hooks.callAll("pf1.item.toggle", this.parent, false);
    }
  }

  /**
   * Prune finite DR and Energy Resistance pool balances (e.g., Stoneskin, Protection from Energy)
   * associated with this buff from the owning actor so deactivating, deleting, or re-activating
   * the buff resets its pool cleanly.
   *
   * @internal
   * @param {pf1.documents.actor.ActorPF} actor - Owning actor
   */
  async _clearFiniteDrPools(actor) {
    if (!actor || actor.isOwner === false || typeof actor.update !== "function") return;
    const itemId = typeof this.parent?.id === "string" ? this.parent.id : "";
    const encodeKey = (raw) => String(raw).replaceAll("~", "~t").replaceAll(".", "~d");
    const ruleIds = new Set();
    const collectRules = (list) => {
      if (!Array.isArray(list)) return;
      for (const r of list) {
        if (r && r.key === "ResistanceDR" && typeof r.id === "string" && r.id.length > 0) {
          ruleIds.add(r.id);
          ruleIds.add(encodeKey(r.id));
        }
      }
    };
    collectRules(this.rules);
    collectRules(this.parent?.flags?.["pf1-next"]?.rules);

    const patch = {};
    let hasRemovals = false;
    const encodedItemId = itemId.length > 0 ? encodeKey(itemId) : "";
    const forcedReplacement = globalThis.foundry?.data?.operators?.ForcedReplacement;
    for (const flagKey of ["drPoolRemaining", "erPoolRemaining"]) {
      const pools = actor.flags?.["pf1-next"]?.[flagKey] ?? actor.getFlag?.("pf1-next", flagKey);
      if (!pools || typeof pools !== "object") continue;
      const nextMap = {};
      const removedKeys = [];
      for (const [key, val] of Object.entries(pools)) {
        const matchesItem = itemId.length > 0
          && (key === itemId || key.startsWith(`${itemId}:`) || key === encodedItemId || key.startsWith(`${encodedItemId}:`));
        const matchesRule = ruleIds.has(key) || Array.from(ruleIds).some((rid) => key.startsWith(`${rid}:`));
        if (matchesItem || matchesRule) {
          removedKeys.push(key);
        }
        else {
          nextMap[key] = val;
        }
      }
      if (removedKeys.length > 0) {
        hasRemovals = true;
        if (typeof forcedReplacement?.create === "function") {
          patch[`flags.pf1-next.${flagKey}`] = forcedReplacement.create(nextMap);
        }
        else {
          for (const rk of removedKeys) {
            const safeRk = rk.includes(".") ? encodeKey(rk) : rk;
            patch[`flags.pf1-next.${flagKey}.-=${safeRk}`] = null;
          }
        }
      }
    }
    if (!hasRemovals) return;
    try {
      await actor.update(patch);
    }
    catch {
      // Ignore concurrent cleanup failures on deleted actors
    }
  }

  /**
   * Toggle active effect icon as necessary.
   *
   * @param {object} changed Update data
   * @param {object} [context] Update operation context
   */
  async _updateTrackingEffect(changed, context = {}) {
    // Toggle icon if active state has changed
    const isActive = changed.system?.active ?? this.active;

    /** @type {pf1.documents.ItemPF<BuffModel>} */
    const parent = this.parent;

    const oldTracker = this.effect;

    // Add new AE or update old AE
    if (isActive) {
      const refreshDuration = context?.pf1NextRefreshDuration === true;
      const aeData = await parent.getEffectData({ update: !!oldTracker && !refreshDuration });
      aeData.disabled = false;

      // Create new or update existing tracker
      if (oldTracker) await oldTracker.update(aeData);
      else await ActiveEffect.implementation.create(aeData, { parent: this.parent });
    }
    // Remove old AE
    else {
      await oldTracker?.delete({ render: false });
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preDelete(context, user) {
    const effect = this.effect;
    if (effect) {
      context.pf1 ??= {};
      context.pf1.startTime = effect?.duration.startTime;
      // Delete associated effect
      // TODO: Remove this eventually, it is only needed by old items/actors
      if (effect?.parent !== this) {
        await effect.delete({ pf1: { delete: this.uuid } });
      }
    }

    await super._preDelete(context, user);
  }

  /** @inheritDoc */
  _activeStateChange(changed) {
    return changed.system?.active;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ??= "temp";
    this.active ??= false;
    this.level ??= 0;
    this.hideFromToken ??= false;
    this.conditions ??= new Set();

    this.duration ??= {};
    this.duration.end ??= "turnEnd";

    if (this.alignmentChange) {
      switch (this.subType) {
        case "perm":
          this.alignmentChange.priority = 2_100;
          break;
        default:
          this.alignmentChange.priority = 2_200;
          break;
        case "temporary":
          this.alignmentChange.priority = 2_300;
          break;
      }
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;

    if (source.active === false) delete source.active;
    if (source.level === 0) delete source.level;
    if (source.hideFromToken === false) delete source.hideFromToken;

    if (!source.conditions?.length) delete source.conditions;

    if (source.uses) {
      if (source.uses.per) {
        // Nothing
      }
      else if (source.uses.source) {
        // Nothing
      }
      else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);

    // Fake CL based on buff level
    result.cl = this.level;

    return result;
  }

  // ACTIVE STATE HANDLING

  /** @inheritDoc */
  get isActive() {
    return this.active;
  }

  /** @inheritDoc */
  async setActive(active, context) {
    return this.parent.update({ "system.active": active }, context);
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * Duration of the buff in seconds.
   *
   * @internal
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive=false] - Directly triggered from user interaction
   * @param {object} [options.rollData] - Roll data
   * @returns {Promise<number | null>} Duration in seconds or null if if it has no duration.
   */
  async getDuration({ rollData, interactive = false } = {}) {
    const { units, value: formula } = this.duration;
    if (!units) return null;

    rollData ??= this.parent.getRollData();

    // Add total duration in seconds
    let seconds = 0;
    if (units === "turn") {
      seconds = CONFIG.time.roundTime;
    }
    else {
      if (!formula) return null;
      // TODO: Make this roll somehow known
      const droll = await RollPF.safeRoll(formula, rollData, undefined, undefined, { allowInteractive: interactive });
      const duration = droll.total;
      switch (units) {
        case "hour":
          seconds = duration * 60 * 60;
          break;
        case "minute":
          seconds = duration * 60;
          break;
        case "round":
          seconds = duration * CONFIG.time.roundTime;
          break;
      }
    }
    return seconds;
  }

  // MODEL SPECIFIC GETTERS

  /**
   * Retrieve associated tracking Active Effect
   *
   * @type {pf1.documents.ActiveEffectPF | void}
   */
  get effect() {
    return this.parent.effects.find((ae) => ae.type === "buff" && ae.getFlag("pf1-next", "tracker") === true);
  }

  /** @inheritDoc */
  async _augmentEffectData(createData, { rollData, update = true, ...options } = {}) {
    await super._augmentEffectData(createData, { rollData, update, ...options });

    createData.type = "buff";

    if (this.conditions?.size) createData.statuses = [...this.conditions];

    foundry.utils.setProperty(createData, "flags.pf1-next.tracker", true);

    // Add buff durations
    const duration = this.duration;

    /** @type {pf1.models.ae.AEBaseModel["end"]} */
    let endTiming = this.duration.end || "turnStart";

    let seconds;
    if (duration.units === "turn") {
      endTiming = "turnEnd";
      seconds = 0;
    }
    else if (duration.units === "combat") {
      seconds = undefined;
      endTiming = "combat";
    }
    else if (duration.value) {
      seconds = await this.getDuration({ rollData });
    }

    if (Number.isFinite(seconds)) {
      createData.duration.seconds = seconds;
    }

    createData.showIcon = this.hideFromToken ? CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER : CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS;

    // Record timing
    createData.system ??= {};
    createData.system.end = endTiming;
    createData.system.initiative = game.combat?.initiative;

    // Add info for new effects
    if (update !== true) {
      createData.start.time = game.time.worldTime;
      const combat = this.actor?.getCombatants()[0]?.combat;
      if (combat) {
        createData.start.initiative = combat.initiative;
      }
    }
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    let rollData = options.rollData;

    labels.subType = pf1.config.buffTypes[this.subType];

    if (this.duration) {
      const { duration } = this;
      const unit = pf1.config.effectDurations[duration.units];
      if (duration.units === "turn") {
        labels.duration = _loc("PF1.Time.Format", { value: 1, unit });
      }
      else if (duration.units === "combat") {
        labels.duration = pf1.config.effectDurations.combat;
      }
      else if (unit && duration.value) {
        try {
          // TODO: Durations can be variable, variable durations need to be supported.
          rollData ??= this.parent.getRollData();
          const roll = RollPF.safeRollSync(
            duration.value,
            rollData,
            { formula: duration.value, item: this },
            {},
            { maximize: true },
          );
          let value;
          if (roll.isDeterministic) {
            value = roll.total ?? 0;
          }
          else {
            value = pf1.utils.formula.simplify(duration.value, rollData);
          }
          labels.duration = _loc("PF1.Time.Format", { value, unit });
        }
        catch (e) {
          console.warn(`Error with buff duration formula "${duration.value}"`, this, e);
        }
      }
    }
  }

  /** @inheritDoc */
  _updateIndirect(subject, value) {
    if (subject.length === 1 && subject[0] === "level") {
      return this.parent.update({ "system.level": value });
    }

    return super._updateIndirect(subject, value);
  }
}
