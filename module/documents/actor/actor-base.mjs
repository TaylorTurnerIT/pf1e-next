import { RollPF } from "@dice/roll.mjs";

/**
 * Base actor class with minimal functionality.
 *
 * Provides only caching of .itemTypes and nothing else.
 */
export class ActorBasePF extends Actor {
  /**
   * Change flags
   *
   * @type {Record<string,boolean>}
   */
  changeFlags;

  /**
   * Overrides applied by {@link pf1.components.ItemChange changes}
   *
   * @type {Record<keyof typeof pf1.config.buffTargets,Record<"add"|"set",number>>}
   */
  changeOverrides;

  /** @type {Record<string, {negative:SourceInfo[], positive:SourceInfo[]}>} */
  sourceInfo;

  /**
   * Add default artwork.
   *
   * @see {@link pf1.config.defaultIcons.actors}
   *
   * @internal
   * @override
   * @param {object} [actorData] - Actor data to guide creation if any
   * @returns {object} - Resulting data alterations
   */
  static getDefaultArtwork(actorData) {
    const result = super.getDefaultArtwork(actorData);
    const image = pf1.config.defaultIcons.actors[actorData?.type];
    if (image) {
      result.img = image;
      result.texture.src = image;
    }
    return result;
  }

  /** @override */
  _initialize(options) {
    // Reset item types cache
    this._itemTypes = null;

    // Reset roll data cache if it exists.
    this._rollData = null;

    this._initialized = false; // For preventing items initializing certain data too early

    super._initialize(options);

    this._initialized = true;
  }

  /**
   * Configure actor before data preparation.
   *
   * @override
   * @param {object} options - Document options
   */
  _configure(options = {}) {
    super._configure(options);

    Object.defineProperties(this, {
      changes: {
        value: new Collection(),
        writable: false,
        enumerable: false,
      },
      itemFlags: {
        value: { boolean: {}, dictionary: {} },
        writable: false,
        enumerable: false,
      },
    });
  }

  /**
   * @internal
   * @override
   */
  applyActiveEffects() {
    // Apply active effects. Required for status effects in v11 and onward, such as blind and invisible.
    super.applyActiveEffects();

    this.prepareConditions();

    this._prepareItemFlags();
    this._prepareChanges();

    pf1.documents.actor.changes.applyChanges(this, { simple: true });
  }

  /**
   * Prepare {@link changes} and {@link changeOverrides}
   *
   * @internal
   */
  _prepareChanges() {
    /** @type {ItemChange[]} */
    const changes = [];
    for (const item of this.items) {
      if (item.isActive && item.hasChanges && item.changes.size) {
        changes.push(...item.changes);
      }
    }

    this._prepareTypeChanges(changes);

    for (const change of changes) {
      // Avoid ID conflicts
      const parentId = change.parent?.id ?? "Actor";
      const uniqueId = `${parentId}-${change._id}`;
      this.changes.set(uniqueId, change);
    }

    // Initialize the change overrides structure
    const bonusTypes = Object.keys(pf1.config.bonusTypes);

    // Create override structure
    const createOverride = () => {
      const result = {
        add: {},
        set: {},
      };

      for (const k of bonusTypes) {
        result.add[k] = null;
        result.set[k] = null;
      }

      return result;
    };

    const allOverrides = {};
    const validTargets = pf1.utils.internal.getBuffTargets("buffs", { actor: this });
    for (const buffTarget of Object.keys(validTargets)) {
      const flats = pf1.documents.actor.changes.getChangeFlat(this, buffTarget);
      for (const f of flats) {
        allOverrides[f] = createOverride();
      }
    }

    this.changeOverrides = allOverrides;
  }

  /**
   * Called just before the first change is applied, and after every change is applied.
   * Sets additional variables (such as spellbook range)
   *
   * @internal
   * @abstract
   */
  refreshDerivedData() {
    this.system.refreshDerivedData?.();
  }

  /**
   * Add actor type specific changes.
   *
   * @internal
   * @abstract
   * @protected
   * @param {ItemChange[]} changes - Array of changes
   */
  // eslint-disable-next-line no-unused-vars
  _prepareTypeChanges(changes) {}

  /**
   * Retrieve valid skill change targets for this actor.
   *
   * @abstract
   * @returns {Array<string>} - Skill target array
   */
  get _skillTargets() {
    return this.system._skillTargets ?? [];
  }

  /**
   * Prepare boolean and dictionary flags.
   *
   * @protected
   */
  _prepareItemFlags() {
    const items = this.allItems;
    const bFlags = {};
    const dFlags = {};

    for (const item of items) {
      if (!item.system.flags) continue;

      const isActive = item.isActive;

      // Process boolean flags
      if (isActive) {
        const flags = item.system.flags.boolean || {};
        for (const flag of Object.keys(flags)) {
          bFlags[flag] ??= { sources: [] };
          bFlags[flag].sources.push(item);
        }
      }

      // Process dictionary flags
      const tag = item.system.tag;
      if (!tag) continue;

      const dEntries = Object.entries(item.system.flags.dictionary || {});
      if (dEntries.length) {
        dFlags[tag] ||= {};

        for (const [key, value] of dEntries) {
          if (dFlags[tag][key] !== undefined && this.isOwner) {
            const msg = game.i18n.format("PF1.Warning.DuplicateDFlag", {
              actor: this.uuid,
              item: item.name,
              key,
              tag,
            });
            console.warn(msg, item);
            ui.notifications?.warn(msg, { console: false });
          }

          dFlags[tag][key] = isActive ? value : 0;
        }
      }
    }

    this.itemFlags.boolean = bFlags;
    this.itemFlags.dictionary = dFlags;
  }

  /**
   * Retrieve source details regarding a change target.
   *
   * @example
   * ```js
   * actor.getSourceDetails("system.attributes.hp.max");
   * ```
   * @todo - Merge `sourceInfo` into the change system to reduce underlying system complexity
   * @param {string} path - Change target path
   * @returns {SourceInfo[]}
   */
  getSourceDetails(path) {
    const sources = [];

    const dexDenied = this.changeFlags.loseDexToAC === true;

    // Add extra data
    const rollData = this.getRollData();
    const changeGrp = this.sourceInfo[path] ?? {};
    const sourceGroups = Object.values(changeGrp);

    const typeBonuses = {};

    for (const grp of sourceGroups) {
      for (const src of grp) {
        let srcValue =
          src.value != null
            ? src.value
            : RollPF.safeRollSync(src.formula || "0", rollData, [path, src, this], {
                suppressError: !this.isOwner,
              }).total;

        if (src.operator === "set") {
          let displayValue = srcValue;
          if (src.change?.isDistance) displayValue = pf1.utils.convertDistance(displayValue)[0];
          srcValue = game.i18n.format("PF1.SetTo", { value: displayValue });
        }

        // Add sources only if they actually add something else than zero
        if (!(src.operator === "add" && srcValue === 0) || src.ignoreNull === false) {
          // Account for dex denied denying dodge bonuses
          if (dexDenied && srcValue > 0 && src.modifier === "dodge" && src.operator === "add" && src.change?.isAC)
            continue;

          // Join array values
          if (Array.isArray(srcValue)) {
            srcValue = pf1.utils.i18n.join(srcValue, "u");
          }

          // TODO: Separate source name from item type label
          const label = this.constructor._getSourceLabel(src);
          const info = {
            name: label.replace(/[[\]]/g, ""),
            value: srcValue,
            modifier: src.modifier || null,
            target: src.target,
            source: src,
          };
          if (src.id) info.id = src.id;
          typeBonuses[src.modifier || "untyped"] ??= [];
          typeBonuses[src.modifier || "untyped"].push(info);
          sources.push(info);
        }
      }
    }

    // Sort and disable entries
    const stacking = pf1.config.stackingBonusTypes;
    for (const [type, entries] of Object.entries(typeBonuses)) {
      if (stacking.has(type)) continue;

      entries.sort((a, b) => b.value - a.value);

      // Build separate lists per target
      // Solves issue of armor disabling shield entries
      const targets = {};
      for (const entry of entries) {
        const t = entry.target || "_untargeted";
        targets[t] ??= [];
        targets[t].push(entry);
      }

      for (const targetedEntries of Object.values(targets)) {
        for (const entry of targetedEntries) {
          entry.disabled = entry.value >= 0 || typeof entry.value !== "number";
        }
        targetedEntries[0].disabled = false;
      }
    }

    return sources;
  }

  /**
   * Get item by its identifier tag.
   *
   * @param {string} tag - Desired tag.
   * @returns {Item|undefined} - Matching item or undefined if no item is found.
   */
  getItemByTag(tag) {
    return this.items.find((o) => o.system.tag === tag);
  }

  /**
   * Cached result of .itemTypes
   *
   * @internal
   * @type {ItemTypesMap}
   */
  _itemTypes;

  /**
   * Cached override
   *
   * @override
   * @type {ItemTypesMap}
   */
  get itemTypes() {
    // Return cache
    if (this._itemTypes) return this._itemTypes;

    // Generate new copy (or fetch Foundry cached copy in v13+)
    this._itemTypes = super.itemTypes;

    // HACK: Avoids errors in v13 due to Foundry having its own cache
    if (this._itemTypes.base.getName) return this._itemTypes;

    // Enrich the arrays with getName() and getId()
    for (const items of Object.values(this._itemTypes)) {
      Object.defineProperties(items, {
        getName: {
          value: function (name) {
            return this.find((i) => i.name === name);
          },
        },
        getId: {
          value: function (identifier) {
            return this.find((i) => i.system.tag === identifier);
          },
        },
      });
    }

    return this._itemTypes;
  }

  /**
   * Returns first active owner, favoring players and GM as fallback.
   *
   * @type {User|null}
   */
  get activeOwner() {
    const firstOwner =
      game.users
        .filter((u) => u.active && !u.isGM)
        .filter((u) => this.testUserPermission(u, "OWNER"))
        .sort((a, b) => (a.id > b.id ? 1 : -1))[0] ?? null;

    return firstOwner ?? game.users.activeGM;
  }

  /**
   * Get related combatants.
   *
   * @param {Combat} [combat=game.combat] Combat instance
   * @returns {Combatant[]} Related combatants.
   */
  getCombatants(combat = game.combat) {
    return combat?.combatants.filter((c) => c.actor === this) ?? [];
  }

  /**
   * Whether current user can see through this actor.
   *
   * @type {boolean}
   */
  get sharesVision() {
    /** @type {{default: boolean, users: Record<string,boolean>}} */
    const visionFlag = this.getFlag("pf1", "visionSharing");
    if (!visionFlag) return false;

    return visionFlag.users?.[game.user.id] ?? visionFlag.default ?? false;
  }

  /**
   * Deletes expired temporary active effects and disables linked expired buffs.
   *
   * @param {object} [options] Additional options
   * @param {Combat} [options.combat] Combat to expire data in, if relevant
   * @param {number} [options.worldTime] - World time
   * @param {number} [options.timeOffset=0] Time offset from world time
   * @param {string} [options.event] - Expiration event
   * @param {number} [options.initiative] - Initiative based expiration marker
   * @param {DocumentModificationContext} [context] Document update context
   * @throws {Error} - With insufficient permissions to control the actor.
   */
  async expireActiveEffects(
    { combat, timeOffset = 0, worldTime = null, event = null, initiative = null } = {},
    context = {}
  ) {
    if (!this.isOwner) throw new Error("Must be owner");

    // Canonical world time.
    // Due to async code in numerous places and no awaiting of time updates, this can go out of sync of actual time.
    worldTime ??= game.time.worldTime;
    worldTime += timeOffset;

    // Effects that have timed out
    const expiredEffects = this.allApplicableEffects().filter((ae) => {
      if (!ae.active) return false;
      if (!ae._hasDuration) return false;

      const { seconds, startTime, rounds, startRound } = ae.duration;

      // Calculate remaining duration.
      let remaining = Infinity;
      // Convert rounds to seconds
      if (Number.isFinite(seconds) && seconds >= 0) {
        const elapsed = worldTime - (startTime ?? 0);
        remaining = seconds - elapsed;
      } else if (rounds > 0 && combat) {
        // BUG: This will ignore which combat the round tracking started for
        const elapsed = combat.round - (startRound ?? 0);
        remaining = (rounds - elapsed) * CONFIG.time.roundTime;
      }

      // Time still remaining
      if (remaining > 0) return false;

      const aeInit = ae.system?.initiative;
      const endTiming = ae.system?.end || "turnStart";

      switch (endTiming) {
        // Initiative based ending
        case "initiative":
          if (initiative !== null) {
            return initiative <= aeInit;
          }
          // Anything not on initiative expires if they have negative time remaining
          return remaining < 0;
        // End on turn start, but we're not there yet
        default:
        case "turnStart":
          if (remaining === 0 && !["turnStart", "turnEnd", "time"].includes(event)) return false;
          break;
        // End on turn end, but we're not quite there yet
        case "turnEnd":
          if (remaining === 0 && event !== "turnEnd") return false;
          break;
      }

      // Otherwise end when time is out
      return remaining <= 0;
    });

    const disableActiveEffects = [],
      deleteActiveEffects = [],
      disableBuffs = [];

    for (const ae of expiredEffects) {
      let item;
      // Use AE parent when available
      if (ae.parent instanceof Item) item = ae.parent;
      // Otherwise support older origin cases
      else item = ae.origin ? await fromUuid(ae.origin, { relative: this }) : null;

      if (item?.type === "buff") {
        disableBuffs.push({ _id: item.id, "system.active": false });
      } else {
        if (ae.getFlag("pf1", "autoDelete")) {
          deleteActiveEffects.push(ae.id);
        } else {
          disableActiveEffects.push({ _id: ae.id, disabled: true });
        }
      }
    }

    // Add context info for why this update happens to allow modules to understand the cause.
    context.pf1 ??= {};
    context.pf1.reason = "duration";

    if (deleteActiveEffects.length) {
      const deleteAEContext = foundry.utils.mergeObject(
        { render: !disableBuffs.length && !disableActiveEffects.length },
        context
      );
      await this.deleteEmbeddedDocuments("ActiveEffect", deleteActiveEffects, deleteAEContext);
    }

    if (disableActiveEffects.length) {
      const disableAEContext = foundry.utils.mergeObject({ render: !disableBuffs.length }, context);
      await this.updateEmbeddedDocuments("ActiveEffect", disableActiveEffects, disableAEContext);
    }

    if (disableBuffs.length) {
      await this.updateEmbeddedDocuments("Item", disableBuffs, context);
    }
  }

  /**
   * Override to support toggling buffs and operating the system's condition tracks
   *
   * Called by {@link pf1.canvas.TokenHUDPF TokenHUD}
   *
   * @todo Add separate listener for buffs
   * @override
   * @param {string} statusId - Status/condition ID
   * @param {object} [options] - Additional options
   * @param {boolean} [options.active] - Force active state
   * @param {boolean} [options.overlay=false] - Overlay effect
   * @param {boolean} [options.interaction=true] - Nonstandard. Is this triggered by user interaction?
   * @returns {Promise<ActiveEffect|boolean|undefined>}
   *
   * Synced with Foundry v13.342
   */
  async toggleStatusEffect(statusId, { active, overlay = false, interaction } = {}) {
    // Copy of Foundry identification of static ID
    const status = CONFIG.statusEffects.find((e) => e.id === statusId);
    if (status?._id) return super.toggleStatusEffect(statusId, { active, overlay });

    // Support toggling buffs via token HUD
    const [_, buffId] = statusId?.split("buff-") ?? [];
    if (buffId) {
      const buff = this.items.get(buffId);
      if (!buff) throw new Error(`Buff not found to toggle: ${buffId}`);
      const isActive = buff.activeState;
      const state = active ?? !isActive;
      if (state === isActive) return;

      await buff.setActive(state);
      // Slight deviation from API, we do not return created AE here (we don't know if one was created or re-used).
      return state;
    }

    // TODO: Check if this is primary condition, deny modification if not

    // TODO: When disabling, consider if the condition is granted by something else and thus don't touch it here?
    const condition = pf1.registry.conditions.get(statusId);
    // TODO: Move condition handling API from ActorPF to ActorBasePF
    if (condition && this.setCondition) {
      let aeData = active;
      const isActive = this.statuses.has(statusId); // Get current state
      if (overlay && !isActive) aeData = { flags: { core: { overlay: true } } };
      if (aeData !== undefined) return this.setCondition(statusId, aeData);
      return this.toggleCondition(statusId);
    }

    return super.toggleStatusEffect(statusId, { active, overlay });
  }

  /**
   * Condition immunities
   *
   * @internal
   * @returns {Set<string>} - Set of immunity IDs.
   */
  getConditionImmunities() {
    /** @type {string[]} */
    const ci = this.system.traits?.ci?.total ?? [];
    const list = new Set([...ci]);

    // Map immunities to actual conditions
    // TODO: Unify the IDs where possible
    const condToImmMap = {
      confuse: ["confused"],
      daze: ["dazed"],
      dazzle: ["dazzled"],
      fatigue: ["fatigued"],
      fear: pf1.registry.conditions.conditionsInTrack("fear"),
      sicken: ["sickened"],
      paralyze: ["paralyzed"],
      petrify: ["petrified"],
      stun: ["stunned"],
    };
    for (const [key, conditions] of Object.entries(condToImmMap)) {
      if (list.has(key)) {
        for (const cond of conditions) list.add(cond);
      }
    }

    return list;
  }

  /**
   * Per-actor type initiative options
   *
   * @abstract
   * @returns {object} - Options object
   */
  getInitiativeOptions() {
    // TODO: Pull these from system model if possible
    return {};
  }

  prepareBaseData() {
    super.prepareBaseData();

    // Reset previous information
    this.changes.clear();

    Object.defineProperties(this, {
      sourceInfo: {
        value: Object.create(null),
        writable: false,
        enumerable: false,
        configurable: true,
      },
      changeFlags: {
        value: Object.create(null),
        writable: false,
        enumerable: false,
        configurable: true,
      },
    });
  }

  /** @override */
  getRollData(options) {
    return this.system.getRollData?.(options) ?? this.system;
  }

  /**
   * Movement details for current movement
   *
   * @abstract
   * @param {MovementType} type
   * @returns {MovementInfo|undefined}
   */

  getMovement(type) {
    return this.system.getMovement?.(type);
  }

  /**
   * Prepare combat maneuvers derived data.
   *
   * @abstract
   * @returns {void}
   */
  _prepareCombatManeuvers() {}

  /**
   * @returns {ItemPF[]} All items on this actor, including those in containers.
   */
  get allItems() {
    return [...this.containerItems, ...this.items];
  }

  /**
   * All items this actor is holding in containers.
   *
   * @internal
   * @type {ItemPF[]}
   */
  get containerItems() {
    /** @type {Array<ItemPF>} */
    const items = [];

    /**
     * @param {pf1.documents.item.ItemContainerPF} container - Item doc
     */
    function getContainerContents(container) {
      if (container.type !== "container") return;

      for (const item of container.items) {
        items.push(item);
        getContainerContents(item);
      }
    }

    for (const container of this.itemTypes.container) {
      getContainerContents(container);
    }

    return items;
  }
}

/**
 * All items sorted by type.
 *
 * Also includes any module introduced types.
 *
 * @typedef ItemTypesMap
 * @property {ItemAttackPF[]} attack - Attacks
 * @property {ItemBuffPF[]} buff - Buffs
 * @property {ItemClassPF[]} class - Classes
 * @property {ItemConsumablePF[]} consumable - Consumables
 * @property {ItemContainerPF[]} container - Containers
 * @property {ItemEquipmentPF[]} equipment - Equipment
 * @property {ItemImplantPF[]} implant - Implants
 * @property {ItemFeatPF[]} feat - Features
 * @property {ItemLootPF[]} loot - Loot
 * @property {ItemRacePF[]} race - Race
 * @property {ItemSpellPF[]} spell - Spells
 * @property {ItemWeaponPF[]} weapon - Weapons
 */
