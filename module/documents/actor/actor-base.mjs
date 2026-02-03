import { RollPF } from "@dice/roll.mjs";
import { getSourceInfo } from "./utils/apply-changes.mjs";

/** @import { MovementType, Defenses, MovementInfo, SourceInfoGroup, ItemTypesMap } from "./actor-base"; */

/**
 * Base actor class with minimal functionality.
 *
 * Provides only caching of .itemTypes and nothing else.
 *
 * @hideconstructor
 */
export class ActorBasePF extends Actor {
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

  /**
   * @override
   * @hidden
   */
  _initialize(options) {
    Object.defineProperties(this, {
      // Reset roll data cache if it exists.
      _rollData: {
        value: null,
        enumerable: false,
        writable: true,
        configurable: false,
      },
      // For preventing items initializing certain data too early
      _initialized: {
        value: false,
        enumerable: false,
        writable: false,
        configurable: true,
      },
    });

    super._initialize(options);

    Object.defineProperty(this, "_initialized", {
      value: true,
      writable: false,
    });
  }

  /**
   * Configure actor before data preparation.
   *
   * @override
   * @hidden
   * @param {object} options - Document options
   */
  _configure(options = {}) {
    super._configure(options);

    Object.defineProperties(this, {
      // Changes
      changes: {
        value: new Collection(),
        writable: false,
        enumerable: false,
      },
      // Item Flags
      itemFlags: {
        value: { boolean: {}, dictionary: {} },
        writable: false,
        enumerable: false,
      },
      // Source Info
      sourceInfo: {
        value: Object.create(null),
        writable: false,
        enumerable: false,
        configurable: true, // Needed to reset
      },
      // Change Flags
      changeFlags: {
        value: new Set(),
        writable: false,
        enumerable: false,
        configurable: true, // Needed to reset
      },
      changeOverrides: {
        value: Object.create(null),
        writable: false,
        enumerable: false,
        configurable: true, // Needed to reset
      },
    });
  }

  /**
   * @hidden
   * @override
   * @param {Item|Actor} parent - Parent document
   * @param {"items"|"effects"} collection - Collection name
   * @param {Item[]|ActiveEffect[]} documents - Created documents
   * @param {object[]} result - Creation data for the documents
   * @param {object} context - Create context options
   * @param {string} userId - Triggering user's ID
   */
  _onCreateDescendantDocuments(parent, collection, documents, result, context, userId) {
    super._onCreateDescendantDocuments(...arguments);

    if (userId !== game.user.id) return;

    if (collection === "effects") {
      if (context.pf1?.updateConditionTracks !== false) {
        this._handleConditionTracks(documents, context);
      }
    }
  }

  /**
   * Handle condition track toggling post active effect creation if there's still some issues.
   *
   * @internal
   * @param {ActiveEffect[]} documents - Updated active effect documents
   * @returns {Promise<object>} - Result from {@link ActorPF.setConditions}
   */
  async _handleConditionTracks(documents) {
    // Record of previously update conditions that didn't get notified about
    const previousConditions = Object.create(null);

    const conditions = Object.create(null);
    const tracks = pf1.registry.conditions.trackedConditions();
    for (const ae of documents) {
      for (const statusId of ae.statuses ?? []) {
        // Skip non-conditions
        if (!pf1.registry.conditions.has(statusId)) continue;

        // Mark this condition for notification
        previousConditions[statusId] = true;

        // Process condition tracks
        for (const conditionGroup of tracks) {
          if (!conditionGroup.includes(statusId)) continue;
          // Disable other conditions in the track
          for (const disableConditionId of conditionGroup) {
            if (disableConditionId === statusId) continue;
            conditions[disableConditionId] = false;
          }
        }
      }
    }

    this._conditionToggleNotify(previousConditions);

    if (!foundry.utils.isEmpty(conditions)) {
      return this.setConditions(conditions);
    }
  }

  /**
   * @hidden
   * @override
   * @param {*} parent - Parent document
   * @param {"items"|"effects"} collection - Collection name
   * @param {Item|ActiveEffect[]} documents - Document array
   * @param {string[]} ids - Document ID array
   * @param {object} context - Delete context
   * @param {string} userId - User ID
   */
  _onDeleteDescendantDocuments(parent, collection, documents, ids, context, userId) {
    super._onDeleteDescendantDocuments(parent, collection, documents, ids, context, userId);

    if (collection === "effects") {
      const updatedConditions = Object.create(null);
      for (const ae of documents) {
        for (const statusId of ae.statuses ?? []) {
          // Toggle off only if it's valid ID and there isn't any other AEs that have same condition still
          if (pf1.registry.conditions.has(statusId) && !this.statuses.has(statusId)) {
            updatedConditions[statusId] = false;
          }
        }
      }

      if (context?.pf1?.updateConditionTracks !== false) {
        this._conditionToggleNotify(updatedConditions);
      }
    }
  }

  /**
   * @todo - The condition notification needs to be smarter.
   *
   * @internal
   * @param {Record<string,boolean>} conditions - Condition toggle state
   */
  _conditionToggleNotify(conditions = {}) {
    for (const [conditionId, state] of Object.entries(conditions)) {
      Hooks.callAll("pf1ToggleActorCondition", this, conditionId, state);
    }
  }

  /**
   * @override
   * @hidden
   */
  prepareEmbeddedDocuments() {
    super.prepareEmbeddedDocuments();

    Object.defineProperty(this, "_embeddedPrepared", {
      value: true,
      writable: false,
    });

    this._prepareChangeFlags();

    this._prepareDependentData();

    // Prepare data for system datamodels to use
    this._prepareItemFlags();

    // Prepare changes
    this._prepareChanges();

    // Partial change application
    // Why does the simple set exist?
    pf1.documents.actor.changes.applyChanges(this, { simple: true });
  }

  /**
   * Data preparation dependent on embedded documents
   * ... but before prepareDerivedData() runs for system or document and before changes are applied.
   *
   * @internal
   * @experimental
   */
  _prepareDependentData() {
    this.system.prepareDependentData?.();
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
      if (item.isActive && item.changes?.size) {
        changes.push(...item.changes);
      }
    }

    // Add conditions
    for (const condId of this.statuses) {
      const condition = pf1.registry.conditions.get(condId);
      const mechanics = condition?.mechanics;
      if (!mechanics) continue;

      // Add changes
      for (const change of mechanics.changes) {
        changes.push(new pf1.components.ItemChange({ ...change, flavor: condition.name }));
      }

      // Set flags
      for (const flag of mechanics.flags) {
        this.changeFlags.add(flag);
      }
    }

    this.system._prepareChanges?.(changes);

    // Call hook
    if (Hooks.events.pf1AddDefaultChanges?.length) {
      const tempChanges = [];
      Hooks.callAll("pf1AddDefaultChanges", this, tempChanges);
      changes.push(...tempChanges);
    }

    for (const change of changes) {
      this.changes.set(change.uniqueId, change);
    }

    // Initialize the change overrides structure
    const bonusTypes = Object.keys(pf1.config.bonusTypes);

    // Create override structure
    const createOverride = () => {
      const result = {
        add: Object.create(null),
        set: Object.create(null),
      };

      for (const k of bonusTypes) {
        result.add[k] = { value: null, sources: [] };
        result.set[k] = { value: null, sources: [] };
      }

      return result;
    };

    const allOverrides = Object.create(null);

    const validTargets = pf1.utils.internal.getBuffTargets("buffs", { actor: this });
    for (const buffTarget of Object.keys(validTargets)) {
      const flats = pf1.documents.actor.changes.getChangeFlat(this, buffTarget);
      for (const f of flats) {
        allOverrides[f] = createOverride();
      }
    }

    Object.defineProperty(this, "changeOverrides", {
      value: allOverrides,
      enumerable: false,
      writable: false,
      configurable: true,
    });

    this.alignmentChanges = [];
    this.alignment = pf1.utils.Alignment.parse(this.system.details.alignment);

    for (const item of this.items) {
      if (!item.isActive) continue;

      if (item.alignmentChange) {
        this.alignmentChanges.push({
          ...item.alignmentChange,
          item,
        });
      }
    }
    this.alignmentChanges.sort((a, b) => a.priority - b.priority);
    for (const alignmentChange of this.alignmentChanges) {
      this.alignment.change(alignmentChange);
    }
  }

  _prepareChangeFlags() {
    // Parse change flags
    for (const i of this.items) {
      if (!i.isActive || !i.system.changeFlags?.size) continue;

      for (const k of i.system.changeFlags) {
        this.changeFlags.add(k);

        if (k !== "loseDexToAC") continue;

        for (const k2 of ["normal", "touch"]) {
          getSourceInfo(this.sourceInfo, `system.attributes.ac.${k2}.total`).negative.push(
            new pf1.components.SourceInfo(game.i18n.localize("PF1.ChangeFlags.loseDexToAC"), null, {
              name: i.name,
              type: i.type,
              negative: true,
            })
          );
        }
        getSourceInfo(this.sourceInfo, "system.attributes.cmd.total").negative.push(
          new pf1.components.SourceInfo(game.i18n.localize("PF1.ChangeFlags.loseDexToAC"), null, {
            name: i.name,
            type: i.type,
            negative: true,
          })
        );
      }
    }

    this.system._prepareChangeFlags?.();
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

    const bFlags = this.itemFlags.boolean;
    const dFlags = this.itemFlags.dictionary;

    for (const item of items) {
      if (!item.system.flags) continue;

      const isActive = item.isActive;

      // Process boolean flags
      if (isActive) {
        const flags = item.system.flags?.boolean ?? [];
        for (const flag of flags) {
          if (!flag) continue;
          bFlags[flag] ??= { sources: [] };
          bFlags[flag].sources.push(item);
        }
      }

      // Process dictionary flags
      const tag = item.system.tag;
      if (!tag) continue;

      const dEntries = Object.entries(item.system.flags.dictionary || {});
      if (dEntries.length) {
        dFlags[tag] ||= Object.create(null);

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

    const dexDenied = this.changeFlags.has("loseDexToAC");

    // Add extra data
    const rollData = this.getRollData();
    const changeGrp = this.sourceInfo[path] ?? {};
    const sourceGroups = Object.values(changeGrp);

    const typeBonuses = Object.create(null);

    for (const grp of sourceGroups) {
      for (const src of grp) {
        let srcValue =
          src.value === undefined
            ? RollPF.safeRollSync(src.formula || "0", rollData, [path, src, this], {
                suppressError: !this.isOwner,
              }).total
            : src.value;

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
            name: label.replaceAll(/[[\]]/g, ""),
            value: srcValue,
            modifier: src.modifier || null,
            target: src.target,
            source: src,
            builtIn: src.builtIn,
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
      const targets = Object.create(null);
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
   * Cached override
   *
   * @override
   * @type {ItemTypesMap}
   */
  get itemTypes() {
    // Let Foundry generate or retrieve its own cache
    const typeMap = super.itemTypes;

    // Do not redefine functions if already there
    if ("getName" in typeMap.base) return typeMap;

    // Enrich the arrays with getName() and getId()
    for (const items of Object.values(typeMap)) {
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

    return typeMap;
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
   * @param {"turnStart"|"turnEnd"|"combat"|"time"} [options.event] - Expiration event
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
    const expiredEffects = this.allApplicableEffects().filter((/** @type {pf1.documents.ActiveEffectPF} */ ae) => {
      if (!ae.active) return false;
      if (ae.system.end === "combat" && event === "combat") return true;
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
    context.pf1 ??= Object.create(null);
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
   * @hidden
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
    const [, buffId] = statusId?.split("buff-") ?? [];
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
    if (condition) {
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
    const list = new Set(ci);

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

  /**
   * Initialization before system or document prepareBaseData()
   */
  initData() {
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
        value: new Set(),
        writable: false,
        enumerable: false,
        configurable: true,
      },
    });

    this.itemFlags.boolean = Object.create(null);
    this.itemFlags.dictionary = Object.create(null);
  }

  /**
   * @remarks
   * - Only because system.prepareBaseData() runs before this.prepareData()
   * @override
   */
  prepareData() {
    this.initData();

    return super.prepareData();
  }

  /**
   * Prepare actor data before items are prepared.
   *
   * @remarks - Called after system.prepareBaseData() by Foundry
   *
   * @override
   */
  prepareBaseData() {
    super.prepareBaseData();

    Object.defineProperties(this, {
      // For preventing items accessing other embedded items too early
      _embeddedPrepared: {
        value: false,
        enumerable: false,
        writable: false,
        configurable: true,
      },
    });

    if (Hooks.events.pf1PrepareBaseActorData?.length) {
      Hooks.callAll("pf1PrepareBaseActorData", this);
    }
  }

  /**
   * @internal
   */
  _finalizeItems() {
    for (const item of this.items) {
      item._prepareDependentData(true);
      this.updateItemResources(item, { warnOnDuplicate: false });
    }
  }

  /**
   * @override
   * @hidden
   */
  getRollData(options) {
    return this.system.getRollData?.(options) ?? this.system;
  }

  /**
   * Easy way to toggle a condition.
   *
   * @example
   * Toggle Dazzled
   * ```js
   * await actor.toggleCondition("dazzled");
   * ```
   * Toggle Blinded, set duration for 3 rounds if it's being enabled.
   * ```js
   * await actor.toggleCondition("blinded", { duration: { seconds: 18 } });
   * ```
   *
   * @param {boolean} conditionId - A direct condition key, as per {@link pf1.registry.conditions}, such as `shaken` or `dazed`.
   * @param {object} [aeData] - Extra data to add to the AE if it's being enabled
   * @param {object} [context] - Additional context options to pass to {@link setCondition()}
   * @returns {Promise<object>} Condition ID to boolean mapping of actual updates.
   */
  async toggleCondition(conditionId, aeData, context) {
    let active = !this.statuses.has(conditionId);
    if (active && aeData) active = aeData;
    return this.setCondition(conditionId, active, context);
  }

  /**
   * Easy way to set a condition.
   *
   * @example
   * Enable Dazzled
   * ```js
   * await actor.setCondition("dazzled", true);
   * ```
   * Enable Sleep for 10 rounds
   * ```js
   * await actor.setCondition("sleep", { duration: { seconds: 60 } });
   * ```
   *
   * @param {string} conditionId - A direct condition key, as per {@link pf1.registry.conditions}, such as `shaken` or `dazed`.
   * @param {object|boolean} enabled - Whether to enable (true) the condition, or disable (false) it. Or object for merging into the active effect as part of enabling.
   * @param {object} [context] Update context
   * @returns {Promise<object>} Condition ID to boolean mapping of actual updates.
   */
  async setCondition(conditionId, enabled, context) {
    if (typeof enabled !== "boolean" && foundry.utils.getType(enabled) !== "Object")
      throw new TypeError("Actor#setCondition() enabled state must be a boolean or plain object");
    return this.setConditions({ [conditionId]: enabled }, context);
  }

  /**
   * Set state of multiple conditions.
   * Also handles condition tracks to minimize number of updates.
   *
   * @example
   * Enable Blinded and Shaken conditions but disable Sleeping
   * ```js
   * await actor.setConditions({ blind: true, sleep: false, shaken:true });
   * ```
   * Enable Deafened with UI notification if immune
   * ```js
   * await actor.setConditions({ deaf: true }, { pf1: { interactive: true } });
   * ```
   * @remarks
   * - If the interactive flag is not set, UI noise is reduced to avoid out of context notifications.
   *
   * @param {object} conditions Condition ID to boolean (or update data) mapping of new condition states. See {@link setCondition()}
   * @param {object} [context] Update context
   * @returns {Record<string,boolean>} Condition ID to boolean mapping of actual updates.
   */
  async setConditions(conditions = {}, context = {}) {
    conditions = foundry.utils.deepClone(conditions);

    // Handle Condition tracks
    const tracks = pf1.registry.conditions.trackedConditions();
    for (const conditionGroup of tracks) {
      const newTrackState = conditionGroup.find((c) => conditions[c] === true);
      if (!newTrackState) continue;
      const disableTrackEntries = conditionGroup.filter((c) => c !== newTrackState);
      for (const key of disableTrackEntries) {
        conditions[key] = false;
      }
    }

    const isInteractive = context.pf1?.interactive === true;

    // Create update data
    const toDelete = [],
      toCreate = [];

    const immunities = this.getConditionImmunities();

    for (const [conditionId, value] of Object.entries(conditions)) {
      const condition = pf1.registry.conditions.get(conditionId);
      if (!condition) {
        console.error("Unrecognized condition:", conditionId);
        delete conditions[conditionId];
        continue;
      }

      if (value === true && immunities.has(conditionId)) {
        console.warn(`Actor "${this.name}" is immune to condition: ${condition.name}`);
        if (isInteractive) {
          ui.notifications.warn("PF1.Warning.ImmuneToCondition", {
            format: {
              name: this.name,
              condition: condition.name,
            },
            console: false,
          });
        }
        delete conditions[conditionId];
        continue;
      }

      // BUG: Only finds conditions directly on actor, not on items
      const oldAe = this.statuses.has(conditionId) ? this.effects.find((ae) => ae.statuses.has(conditionId)) : null;

      // Create
      if (value) {
        if (oldAe) {
          delete conditions[conditionId];
        } else {
          const aeData = {
            flags: {
              pf1: {
                autoDelete: true,
              },
            },
            statuses: [conditionId],
            name: condition.name,
            img: condition.texture,
          };

          if (condition.statuses?.size) {
            aeData.statuses.push(...condition.statuses);
          }

          // Special boolean for easy overlay
          if (value?.overlay) {
            delete value.overlay;
            foundry.utils.setProperty(aeData.flags, "core.overlay", true);
          }

          if (typeof value !== "boolean") {
            foundry.utils.mergeObject(aeData, value);
          }

          toCreate.push(aeData);
        }
      }
      // Delete
      else {
        if (oldAe) {
          toDelete.push(oldAe.id);
        } else {
          delete conditions[conditionId];
        }
      }
    }

    // Perform updates
    // Inform update handlers they don't need to do work
    context.pf1 ??= Object.create(null);
    context.pf1.updateConditionTracks = false;

    if (toDelete.length) {
      const deleteContext = foundry.utils.deepClone(context);
      // Prevent double render
      if (context.trender && toCreate.length) deleteContext.render = false;
      // Without await the deletions may not happen at all, presumably due to race condition, if AEs are also created.
      await this.deleteEmbeddedDocuments("ActiveEffect", toDelete, context);
    }
    if (toCreate.length) {
      const createContext = foundry.utils.deepClone(context);
      await this.createEmbeddedDocuments("ActiveEffect", toCreate, createContext);
    }

    this._conditionToggleNotify(conditions);

    return conditions;
  }

  /**
   * Easy way to determine whether this actor has a condition.
   *
   * @example
   * Test if user is grappled
   * ```js
   * actor.hasCondition("grappled");
   * ```
   *
   * @deprecated This is identical to `actor.statuses.has("conditionId")`
   * @param {string} conditionId - A direct condition key, as per pf1.registry.conditions, such as `shaken` or `dazed`.
   * @returns {boolean} Condition state
   */
  hasCondition(conditionId) {
    foundry.utils.logCompatibilityWarning(
      "Actor#hasCondition() is deprecated in favor of actor.statuses.has(conditionId)",
      {
        since: "PF1 v11",
        until: "PF1 v13",
      }
    );
    return this.statuses.has(conditionId);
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

  /**
   * Get Defenses
   *
   * Calls `this.system.getDefenses()`.
   *
   * @returns {Defenses | void} - Collected defense data
   */
  getDefenses() {
    return this.system.getDefenses?.();
  }

  /**
   * Get challenge rating.
   * Applies CR offset modifications from templates.
   *
   * @internal
   * @deprecated
   * @param {object} [options] - Additional options
   * @returns {number} - CR
   */
  getCR(options) {
    this.system.getCR?.(options);
  }
}
