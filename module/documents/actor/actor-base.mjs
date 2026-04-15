import { RollPF } from "@dice/roll.mjs";

/** @import { MovementType, Defenses, MovementInfo, SourceInfoGroup, ItemTypesMap } from "./actor-base"; */

/**
 * Actor Document
 *
 * Provides baseline support for system datamodels and module added subtypes.
 *
 * @hideconstructor
 * @extends foundry.documents.Actor
 */
export class ActorBasePF extends foundry.documents.Actor {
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
      _visionSharingSheet: {
        value: null,
        enumerable: false,
        writable: true,
      },
    });
  }

  /**
   * @hidden
   * @override
   * @category Foundry API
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
   * @category Internal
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
   * @category Foundry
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
   * @category Internal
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
   * @category Foundry
   */
  prepareEmbeddedDocuments() {
    super.prepareEmbeddedDocuments();

    Object.defineProperty(this, "_embeddedPrepared", {
      value: true,
      writable: false,
    });

    this._prepareChangeFlags();

    // Prepare data for system datamodels to use
    this._prepareItemFlags();

    // Prepare changes
    this._prepareChanges();

    // Partial change application
    // Why does the simple set exist?
    pf1.documents.actor.changes.applyChanges(this, { simple: true });

    this._prepareLinks();
  }

  /**
   * Prepare {@link changes} and {@link changeOverrides}
   *
   * @internal
   * @category Internal
   */
  _prepareChanges() {
    /** @type {ItemChange[]} */
    const changes = [];

    // From Actor model
    this.system._prepareChanges(changes);

    // From embedded items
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
    for (const [buffTarget, targetInfo] of Object.entries(validTargets)) {
      if (targetInfo.internal) continue;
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

  /**
   * @internal
   * @category Internal
   */
  _prepareChangeFlags() {
    // Parse change flags
    for (const i of this.items) {
      if (!i.isActive) continue;
      if (!i.system.changeFlags?.size) continue;

      for (const k of i.system.changeFlags) {
        this.changeFlags.add(k);
      }
    }

    this.system._prepareChangeFlags();
  }

  /**
   * Called just before the first change is applied, and after every change is applied.
   * Sets additional variables (such as spellbook range)
   *
   * @abstract
   * @internal
   * @category Internal
   */
  _refreshDerivedData() {
    this.system._refreshDerivedData?.();
  }

  /**
   * Retrieve valid skill change targets for this actor.
   *
   * @abstract
   * @category Internal
   * @returns {Array<string>} - Skill target array
   */
  get _skillTargets() {
    return this.system._skillTargets ?? [];
  }

  /**
   * Prepare boolean and dictionary flags.
   *
   * @protected
   * @category Internal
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
   * @category Advanced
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

    /** @type {Array<pf1.components.SourceInfo>} */
    const positive = [],
      /** @type {Array<pf1.components.SourceInfo>} */
      negative = [];

    const addSource = (ch) => {
      const targets = ch.getSourceInfoTargets(this);
      if (!targets.includes(path)) return false;

      const group = ch.value >= 0 ? positive : negative;

      // This Change's info entry data
      const newEntry = new pf1.components.SourceInfo(ch.value, ch);

      switch (ch.operator) {
        case "add":
          // Stacking entries
          if (pf1.config.stackingBonusTypes.has(ch.type)) {
            group.push(newEntry);
          }
          // Non-stacking entries
          else {
            // Assume this Change's info entry should be added
            let doAdd = true;

            // The value of the this Change's source info entry for this specific target
            let sumValue = ch.value;

            // Check if there already is an info entry with which this Change should be combined
            // This is the case for `enhancement` and `base` entries otherwise sharing parent and target
            const oldEntry = group.find((infoEntry) => {
              const hasSameParent = ch.parent && infoEntry.change?.document === ch.document;
              const isEnh =
                (infoEntry.change?.type === "base" && ch.type === "enh") ||
                (infoEntry.change?.type === "enh" && ch.type === "base");
              const hasSameTarget = infoEntry.change?.target === ch.target;
              return hasSameParent && isEnh && hasSameTarget;
            });
            if (oldEntry) {
              doAdd = false;
              if (oldEntry.change?.type === "base") {
                // This Change enhances an existing base
                oldEntry.value += ch.value;
                return;
              } else {
                // This Change replaces an existing `enhancement` entry with its own `base` entry, using the sum of both values
                sumValue += oldEntry.value;
                // Check whether the combined entry should exist, or if another entry is already better than it
                const hasHighestValue = !group.some((entry) => {
                  const isSameModifier = entry.modifier === newEntry.type;
                  const target = entry.change?.target;
                  const isSameTarget = target ? target === ch.target : true;
                  const hasHigherValue = entry.value > sumValue;
                  return isSameModifier && isSameTarget && hasHigherValue;
                });
                // If the merged entry is the best, replace the existing entry with it
                group.findSplice((entry) => entry === oldEntry, hasHighestValue ? newEntry.clone(sumValue) : undefined);
              }
            }

            // Determine whether there is an entry with a higher value; remove entries with lower values
            if (ch.type) {
              for (const oldEntry of group) {
                if (!oldEntry.change?.type) continue;
                const isSameType = oldEntry.change?.type === ch.type;
                if (!isSameType) continue;
                if (oldEntry.value < sumValue) {
                  group.findSplice((v) => v === oldEntry);
                } else {
                  doAdd = false;
                }
              }
            }

            if (doAdd) group.push(newEntry.clone());
          }
          break;
        case "set":
          positive.push(newEntry.clone());
          break;
      }
    };

    // TODO: Order changes
    for (const ch of this.changes) {
      addSource(ch);
    }

    // Add extra data
    const rollData = this.getRollData();

    for (const grp of [positive, negative]) {
      for (const src of grp) {
        let srcValue =
          src.value === undefined
            ? RollPF.safeRollSync(src.change?.formula || "0", rollData, [path, src, this], {
                suppressError: !this.isOwner,
              }).total
            : src.value;

        if (src.operator === "set") {
          let displayValue = srcValue;
          if (src.change?.isDistance) displayValue = pf1.utils.convertDistance(displayValue)[0];
          srcValue = game.i18n.format("PF1.SetTo", { value: displayValue });
        }

        if (src.operator === "add") {
          // Add sources only if they actually add something else than zero
          if (srcValue === 0 && src.ignoreNull !== true) continue;

          // Account for dex denied denying dodge bonuses
          if (dexDenied && srcValue > 0 && src.modifier === "dodge" && src.change?.isAC) continue;
        }

        // Join array values
        if (Array.isArray(srcValue)) {
          srcValue = pf1.utils.i18n.join(srcValue, "u");
        }

        src.value = srcValue;

        sources.push(src);
      }
    }

    this.system.getSourceDetails?.(path, sources);

    this._getItemSourceDetails(path, sources);

    // Handle stacking
    const stacking = pf1.config.stackingBonusTypes;
    const typeBonuses = Object.create(null);

    for (const src of sources) {
      const type = src.type || "untyped";
      if (stacking.has(type)) continue;
      typeBonuses[type] ??= [];
      typeBonuses[type].push(src);
    }

    // Sort and disable entries
    for (const [type, entries] of Object.entries(typeBonuses)) {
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
   * Get source details from items.
   *
   * @internal
   * @experimental
   * @category Internal
   * @param {string} path
   * @param {Array<SourceInfo>} sources
   */
  _getItemSourceDetails(path, sources) {
    const validItems = this.items.filter((i) => i.isactive);

    const addMaxDex = () => {
      // TODO: Move this to base character model
      if (!["character", "npc"].includes(this.type)) return;

      let encMaxDex = null;
      switch (this.system.attributes.encumbrance.level) {
        case pf1.config.encumbranceLevels.medium:
          encMaxDex = 3;
          break;
        case pf1.config.encumbranceLevels.heavy:
          encMaxDex = 1;
          break;
      }

      if (encMaxDex !== null) {
        const encLabel = game.i18n.localize("PF1.Encumbrance.Label");
        let maxDexLabel = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format(encMaxDex);
        maxDexLabel = `${game.i18n.localize("PF1.MaxDex.Short")} ${maxDexLabel}`;
        sources.push(
          new pf1.components.SourceInfo(maxDexLabel, null, {
            name: encLabel,
            negative: true,
            raw: encMaxDex,
            builtIn: true,
          })
        );
      }
    };

    const addACP = () => {
      // Add encumbrance source details
      let encACPPenalty = null;
      switch (this.system.attributes.encumbrance.level) {
        case pf1.config.encumbranceLevels.medium:
          encACPPenalty = 3;
          break;
        case pf1.config.encumbranceLevels.heavy:
          encACPPenalty = 6;
          break;
      }
      const encLabel = game.i18n.localize("PF1.Encumbrance.Label");
      if (encACPPenalty !== null) {
        sources.push(new pf1.components.SourceInfo(encACPPenalty, null, { name: encLabel, negative: true }));
      }
    };

    switch (path) {
      case "attributes.bab.total":
        for (const cls of this.itemTypes.class) {
          const bab = cls.system.babBase;
          if (bab > 0) {
            sources.push(new pf1.components.SourceInfo(pf1.utils.fractionalToString(bab), null, { name: cls.name }));
          }
        }
        break;
      case "system.attributes.ac.normal.total":
      case "system.attributes.ac.touch.total": {
        // Ability score
        // Notify about no Dex to AC
        const flagId = "loseDexToAC";
        if (this.changeFlags.has(flagId)) {
          for (const i of validItems) {
            if (!i.system.changeFlags.has(flagId)) continue;

            sources.push(
              new pf1.components.SourceInfo(game.i18n.localize("PF1.ChangeFlags.loseDexToAC"), null, {
                name: i.name,
                negative: true,
                itemId: i.id,
              })
            );
          }
        } else {
          // TODO: Shift this to change system
          const type = path.split(".").at(-2);
          const key = this.system.attributes.ac[type].ability;
          if (key) {
            const mod = this.system.attributes.ac[type].abilityMod;
            sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
          }
        }

        addMaxDex();
        break;
      }
      case "system.attributes.ac.flatFooted.total": {
        const key = this.system.attributes.ac.normal.ability;
        const mod = Math.min(0, this.system.attributes.ac.flatFooted.abilityMod);
        sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
        break;
      }
      case "system.attributes.cmd.total": {
        const key = this.system.attributes.cmd.dexAbility;
        if (key) {
          const mod = this.system.attributes.cmd.abilityMod;
          sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
        }
        break;
      }
      case "system.attributes.cmd.flatFootedTotal": {
        const key = this.system.attributes.cmd.dexAbility;
        const mod = Math.min(0, this.system.attributes.cmd.abilityMod);
        sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
        break;
      }
      case "system.traits.eres":
      case "system.traits.dr": {
        /** @type {"eres"|"dr"} */
        const traitId = path.split(".").pop();
        /** @type {pf1.models.actor.BaseCharacterModel} */
        const system = this.system;

        const entries = system.traits[traitId];

        const itemSources = {};
        for (const e of entries) {
          if (!e.item) continue;

          itemSources[e.item.id] ??= {
            name: e.item.name,
            itemId: e.item.id,
            values: [],
          };

          const value = pf1.utils.internal.parseAndFormatResistanceEntry(e, traitId);
          itemSources[e.item.id].values.push(value);
        }

        for (const src of Object.values(itemSources)) {
          sources.push(
            new pf1.components.SourceInfo(pf1.utils.i18n.join(src.values, "u"), null, {
              name: src.name,
              type: "untyped",
              itemId: src.itemId,
            })
          );
        }
        break;
      }
      case "system.attributes.acp.total":
        addACP();
        break;
      case "system.attributes.acp.skill":
        addACP();
        break;
      case "system.attributes.acp.armorBonus": {
        const result = this._getEquipmentEffects();
        const { item, value, broken } = result.acp.armor;

        if (value) {
          let label = item.name;
          if (broken) label += ` (${game.i18n.localize("PF1.Broken")})`;

          sources.push(
            new pf1.components.SourceInfo(value, null, {
              name: label,
              negative: true,
              itemId: item.id,
              builtIn: true,
            })
          );
        }
        break;
      }
      case "system.attributes.acp.shieldBonus": {
        const result = this._getEquipmentEffects();
        const { item, value, broken } = result.acp.shield;

        if (value) {
          let label = item.name;
          if (broken) label += ` (${game.i18n.localize("PF1.Broken")})`;

          sources.push(
            new pf1.components.SourceInfo(value, null, {
              name: label,
              negative: true,
              itemId: item.id,
              builtIn: true,
            })
          );
        }
        break;
      }
      case "system.attributes.maxDexBonus": {
        addMaxDex();

        const { armor, shield } = this._getEquipmentEffects().maxDex;
        for (const entry of [armor, shield]) {
          if (Number.isFinite(entry.value)) {
            let maxDexLabel = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format(entry.value);
            maxDexLabel = `${game.i18n.localize("PF1.MaxDex.Short")} ${maxDexLabel}`;
            sources.push(
              new pf1.components.SourceInfo(maxDexLabel, null, {
                raw: entry.value,
                name: entry.item.name,
                builtIn: true,
                itemId: entry.item.id,
              })
            );
          }
        }
        break;
      }
      case "system.attributes.speed.land":
      case "system.attributes.speed.climb":
      case "system.attributes.speed.swim":
      case "system.attributes.speed.burrow":
      case "system.attributes.speed.fly": {
        const { armor } = this.equipment;

        let cause;
        // Wearing heavy armor
        if (armor.type === pf1.config.armorTypes.heavy && !this.changeFlags.has("heavyArmorFullSpeed")) {
          cause = game.i18n.localize("PF1.Subtypes.Item.equipment.armor.Types.heavy");
        }
        // Wearing medium armor
        else if (armor.type === pf1.config.armorTypes.medium && !this.changeFlags.has("mediumArmorFullSpeed")) {
          cause = game.i18n.localize("PF1.Subtypes.Item.equipment.armor.Types.medium");
        }

        if (cause) {
          sources.push(new pf1.components.SourceInfo(cause, null));
        }
        break;
      }
      case "system.traits.di":
      case "system.traits.dv":
      case "system.traits.ci":
      case "system.traits.armorProf":
      case "system.traits.weaponProf":
      case "system.traits.languages":
      case "system.traits.creatureType":
      case "system.traits.creatureSubtypes": {
        const traitId = path.split(".").pop();
        this._getTraitItemSourceDetails(traitId, sources);
        break;
      }
    }
  }

  /**
   * Get item sources for a trait
   *
   * @internal
   * @protected
   * @category Internal
   * @param {string} traitKey
   * @param {Array<pf1.components.SourceInfo>} sources
   */
  _getTraitItemSourceDetails(traitKey, sources) {
    if (!pf1.const.traitKeys.has(traitKey)) {
      throw new Error(`Invalid trait key: ${traitKey}`);
    }

    const items = this.items.filter((i) => i.isActive);

    let labels;

    for (const item of items) {
      const trait = item.system[traitKey];
      if (!trait) continue;

      labels ??= trait.labels;

      const additions = new Set();
      for (const traitId of trait.standard) {
        // Add localized source info if item's info does not have this proficiency already
        // TODO: Somehow make this be done on source info consumer side
        labels ??= trait.labels; // Lazy label generation/fetching
        additions.add(labels[traitId] || traitId);

        // Add raw proficiency key
        trait.standard.add(traitId);
      }

      // Add readable custom profs to sources and overall collection
      for (const name of trait.custom) {
        additions.add(name);
        trait.custom.add(name);
      }

      // Skip what follows if nothing was added
      if (additions.size === 0) continue;

      sources.push(
        new pf1.components.SourceInfo(pf1.utils.i18n.join([...additions]), null, {
          item,
        })
      );
    }
  }

  /**
   * Cached override
   *
   * @internal
   * @hidden
   * @override
   * @category Foundry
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
   * Returns first active owner, favoring players and uses active GM as fallback.
   *
   * @category Advanced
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
   * @category Advanced
   * @param {Combat} [combat=game.combat] Combat instance
   * @returns {Combatant[]} Related combatants.
   */
  getCombatants(combat = game.combat) {
    return combat?.combatants.filter((c) => c.actor === this) ?? [];
  }

  /**
   * Whether current user can see through this actor.
   *
   * @category Advanced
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
   * @category Advanced
   * @param {object} [options] Additional options
   * @param {Combat} [options.combat] Combat to expire data in, if relevant
   * @param {number} [options.worldTime] - World time
   * @param {number} [options.timeOffset=0] Time offset from world time
   * @param {"turnStart"|"turnEnd"|"combat"|"time"} [options.event] - Expiration event
   * @param {number} [options.initiative] - Initiative based expiration marker
   * @param {DocumentModificationContext} [context] Document update context
   * @throws {Error} - With insufficient permissions to control the actor.
   * @returns {void}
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
    const expiredEffects = [];
    for (/** @type {pf1.documents.ActiveEffectPF} */ const ae of this.allApplicableEffects()) {
      if (ae.isExpired(event, { combat, initiative, worldTime })) expiredEffects.push(ae);
    }

    const disableActiveEffects = [],
      deleteActiveEffects = [],
      disableBuffs = [];

    // Determine
    for (const ae of expiredEffects) {
      let item = null;
      // Use AE parent when available
      if (ae.parent instanceof Item) item = ae.parent;
      // Otherwise support older origin cases
      else if (ae.origin) item = fromUuidSync(ae.origin, { relative: this });

      if (item) {
        if (item.type === "buff") {
          disableBuffs.push({ _id: item.id, "system.active": false });
        } else {
          // Ignore
          // TODO: Make this handling smarter?
          // System has no established concept for what non-buff AEs with duration mean however.
        }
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

    const promises = [];
    if (deleteActiveEffects.length) {
      const deleteAEContext = foundry.utils.mergeObject(
        { render: !disableBuffs.length && !disableActiveEffects.length },
        context
      );
      const p = this.deleteEmbeddedDocuments("ActiveEffect", deleteActiveEffects, deleteAEContext);
      promises.push(p);
    }

    if (disableActiveEffects.length) {
      const disableAEContext = foundry.utils.mergeObject({ render: !disableBuffs.length }, context);
      const p = this.updateEmbeddedDocuments("ActiveEffect", disableActiveEffects, disableAEContext);
      promises.push(p);
    }

    if (disableBuffs.length) {
      const p = this.updateEmbeddedDocuments("Item", disableBuffs, context);
      promises.push(p);
    }

    await Promise.all(promises);
  }

  /**
   * Override to support toggling buffs and operating the system's condition tracks
   *
   * Called by {@link pf1.canvas.TokenHUDPF TokenHUD}
   *
   * @todo Add separate listener for buffs
   * @category Foundry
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
   * @experimental
   * @category Advanced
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
   * @experimental
   * @category Internal
   * @returns {object | undefined} - Options object
   */
  getInitiativeOptions() {
    return this.system.getInitiativeOptions?.();
  }

  /**
   * Initialization before system or document prepareBaseData()
   *
   * @internal
   * @hidden
   * @category Internal
   */
  _initData() {
    // Reset previous information
    this.changes.clear();

    Object.defineProperties(this, {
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
   * - Only because system.prepareBaseData() runs before this.prepareBaseData()
   * @override
   * @hidden
   * @category Foundry
   */
  prepareData() {
    this._initData();

    super.prepareData();

    // Call finalize data here to make it happen reliably at the end
    this.system._finalizeData?.();
  }

  /**
   * Prepare actor data before items are prepared.
   *
   * @remarks - Called after system.prepareBaseData() by Foundry
   *
   * @override
   * @category Foundry
   */
  prepareBaseData() {
    super.prepareBaseData();

    // For preventing items accessing other embedded items too early
    Object.defineProperty(this, "_embeddedPrepared", {
      value: false,
      enumerable: false,
      writable: false,
      configurable: true,
    });

    if (Hooks.events.pf1PrepareBaseActorData?.length) {
      Hooks.callAll("pf1PrepareBaseActorData", this);
    }
  }

  /**
   * Augment the basic actor data with additional dynamic data.
   *
   * @override
   * @hidden
   * @category Foundry
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Update dependant data
    for (const item of this.items) {
      item._prepareDependentData();
    }

    pf1.documents.actor.changes.applyChanges(this);
    this._refreshDerivedData();

    if (Hooks.events.pf1PrepareDerivedActorData?.length) {
      Hooks.callAll("pf1PrepareDerivedActorData", this);
    }

    this.system._preparePostChanges();

    this._finalizeProtectionsAndWeaknesses();
    this._finalizeItems();
  }

  /**
   * @internal
   * @category Internal
   */
  _prepareLinks() {
    for (const item of this.items) {
      const links = item.system.links;
      if (!links) continue;

      for (const type of Object.keys(links)) {
        for (const link of links[type]) {
          // HACK: fromUuid[Sync]() causes recursive synth actor initialization at world launch, so we do this instead
          if (!link.uuid) {
            console.warn(`"${item.name}" on "${this.name}" has invalid link in "${type}"`, { link, item });
            continue;
          }

          // Ignore non-relative links
          if (!link.uuid.startsWith(".")) continue;

          const linkData = foundry.utils.parseUuid(link.uuid, { relative: this });
          const linkedItem = this.items.get(linkData?.id);
          if (!linkedItem) continue; // Ignore items not on current actor

          if (type === "children") linkedItem.links.parent = item;
        }
      }
    }
  }

  /**
   * @internal
   * @category Document
   */
  _finalizeItems() {
    for (const item of this.items) {
      item._finalizeData();
      this.system._onItemReady?.(item);
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry
   */
  getRollData(options) {
    const result = this.system.getRollData?.(options) ?? this.system;

    // @since PF1 v10
    result.alignment = this.alignment;

    // Add class info
    result.classes = foundry.utils.deepClone(this.classes);
    const negLevels = result.attributes?.energyDrain ?? 0;
    if (negLevels > 0) {
      for (const cls of Object.values(result.classes)) {
        if (cls.isMythic) continue;
        cls.level = Math.max(0, cls.unlevel - negLevels);
      }
    }

    // Add more info for formulas
    result.armor = { type: 0, total: 0, ac: 0, enh: 0, metal: false };
    result.shield = { type: 0, total: 0, ac: 0, enh: 0, metal: false };

    // Determine equipped armor type
    const eqData = this.equipment;
    if (eqData) {
      this._prepareArmorData(eqData.armor, result.armor);
      this._prepareArmorData(eqData.shield, result.shield);
    }

    // Add item dictionary/boolean flags
    result.dFlags = this.itemFlags.dictionary ?? {};
    result.bFlags = Object.fromEntries(
      Object.entries(this.itemFlags.boolean ?? {}).map(([key, { sources }]) => [key, sources.length > 0 ? 1 : 0])
    );

    // Call hook
    if (Hooks.events.pf1GetRollData?.length > 0) Hooks.callAll("pf1GetRollData", this, result);

    return result;
  }

  /**
   * Movement details for current movement
   *
   * @abstract
   * @category Advanced
   * @param {MovementType} type
   * @returns {MovementInfo|undefined}
   */
  getMovement(type) {
    return this.system.getMovement?.(type);
  }

  /**
   * @deprecated
   * @returns {ItemPF[]} All items on this actor, including those in containers.
   */
  get allItems() {
    return [...this.containerItems, ...this.items];
  }

  /**
   * All items this actor is holding in containers.
   *
   * @deprecated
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
   * @category User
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
   * @category User
   * @param {object} [options] - Additional options
   * @returns {number} - CR
   */
  getCR(options) {
    this.system.getCR?.(options) ?? NaN;
  }

  /**
   * Categorize classes
   *
   * @internal
   * @category Internal
   * @param {Item} classes - Class items. Must be already sorted as needed.
   * @returns {Array<Item[]>} - Array of class groups in order of priority
   */
  static _getCategorizedClasses(classes) {
    const pc = [],
      npc = [],
      racial = [];

    for (const cls of classes) {
      if (cls.subType === "racial") racial.push(cls);
      else if (cls.subType === "npc") npc.push(cls);
      else pc.push(cls);
    }

    return [racial, pc, npc];
  }

  /* ----- Utility ----- */

  /**
   * Actor's current race item.
   *
   * @category User
   * @type {pf1.documents.item.ItemRacePF|null}
   */
  get race() {
    return this.itemTypes.race[0] ?? null;
  }

  /**
   * Easy way to toggle a condition.
   *
   * @category User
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
   * @category User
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
   * @category User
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
   * @category User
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
   * Apply damage or healing to actor.
   *
   * Does not handle ER/DR or anything else special.
   *
   * @see {@link ActorPF.applyDamage} - For more general use.
   *
   * @category User
   * @example
   * Cause 10 damage
   * ```js
   * await actor.applyDamage(10);
   * ```
   * Heal 10 damage
   * ```js
   * await actor.applyDamage(-10);
   * ```
   * Apply 3 damage directly to Wounds instead of Vigor
   * ```js
   * await actor.applyDamage(3, { asWounds: true });
   * ```
   *
   * @hooks
   * - `pf1ApplyDamage`
   *
   * @param {number} value - Value to adjust health by. Positive values deal damage, negative values heal.
   * @param {ApplyDamageOptions} [options] Additional options. This object will be transformed in-place as the damage application is processed.
   * @returns {Promise<Actor|false>} - Updated actor or false.
   */
  async applyDamage(value = 0, options = {}) {
    options = { ...options, value };

    // Apply defaults
    options.asWounds ??= false;
    options.asNonlethal ??= false;
    options.dualHeal ??= game.settings.get("pf1", "dualHeal");
    options.reduction ??= 0;
    options.ratio ??= 1;

    // Call hook
    Hooks.callAll("pf1ApplyDamage", this, options);

    // Re-establish value in case the hooks modified it
    value = options.value;

    const { asWounds, asNonlethal, critMult, dualHeal, reduction, ratio } = options;
    const isHealing = value < 0;

    // Apply ratio and reduction
    value = Math.floor(value * ratio);
    if (value < 0) value += Math.min(-value, reduction);
    else value -= Math.min(value, reduction);
    value = Math.floor(value); // Round again just for sake of sanity

    console.debug("PF1 | Apply Damage |", value, "to", this.name, `[${this.uuid}]`);

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get("pf1", "healthConfig");

    if (value === 0) {
      console.warn("Attempting to apply 0 damage.");
      return false;
    }

    if (!this.isOwner) {
      ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
      return false;
    }

    const useWoundsAndVigor = healthConfig.getActorConfig(this).rules?.useWoundsAndVigor ?? false,
      hp = useWoundsAndVigor ? this.system.attributes.vigor : this.system.attributes.hp;
    // Cancel if no health data is found
    if (!hp) throw new Error("No health data found!");

    const tmp = hp.temp || 0;

    const updateData = {};

    // Wounds & Vigor
    if (useWoundsAndVigor) {
      const currentHealth = hp.value;
      let woundAdjust = 0;

      if (asWounds) {
        woundAdjust -= value;
        value = 0;
      }

      // Temp HP adjustment
      const dt = value > 0 ? Math.min(tmp, value) : 0;
      value -= dt;

      // Nonlethal damage
      if (asNonlethal && value > 0) {
        if (currentHealth > 0) {
          value = Math.min(currentHealth, value);
        } else {
          woundAdjust -= Math.max(critMult, 1);
          value = 0; // No other bleedover to wounds
        }
      }

      // Create update data
      if (dt !== 0) updateData["system.attributes.vigor.temp"] = tmp - dt;
      if (value !== 0) {
        let newHP = Math.min(currentHealth - value, hp.max);
        if (value > 0) {
          if (newHP < 0) {
            woundAdjust -= -newHP;
            if (critMult > 0) woundAdjust -= critMult;
            newHP = 0;
          }
        }

        if (newHP !== hp.value) updateData["system.attributes.vigor.value"] = newHP;
      }

      if (woundAdjust !== 0) {
        const wounds = this.system.attributes.wounds;
        updateData["system.attributes.wounds.value"] = Math.clamp(wounds.value + woundAdjust, 0, wounds.max);
      }
    }
    // Normal Hit Points
    else {
      // Nonlethal damage
      let nld = 0;
      if (asNonlethal) {
        if (value > 0) {
          nld = Math.min(hp.max - hp.nonlethal, value);
          value -= nld;
        }
        // Nonlethal healing
        else if (value < 0) {
          nld = value;
          value = 0;
        }
      }
      // Dual healing heals also nonlethal
      else if (isHealing && dualHeal) {
        nld = value;
      }

      // Temp HP adjustment
      const dt = isHealing ? 0 : Math.min(tmp, value);

      // Create update data
      if (nld !== 0) updateData["system.attributes.hp.nonlethal"] = Math.max(0, hp.nonlethal + nld);
      if (dt !== 0) updateData["system.attributes.hp.temp"] = tmp - dt;
      const newHp = Math.min(hp.value - (value - dt), hp.max);
      if (newHp !== hp.value) updateData["system.attributes.hp.value"] = newHp;
    }

    return this.update(updateData);
  }

  /**
   * Apply damage to the token or tokens which are currently controlled.
   *
   * If Shift is held, will prompt for adjustments based on damage reduction and energy resistances.
   *
   * @category User
   * @param {number} value - The amount of damage to deal. Negative values heal instead.
   * @param {TargetedApplyDamageOptions} [options] - Object containing default settings for overriding
   * @throws {Error} - If no valid targets are provided.
   * @returns {Promise<false|Actor[]>} - False if cancelled or array of updated actors.
   */
  static async applyDamage(value = 0, options = {}) {
    // Get targets if none are provided
    if (!options.targets?.length) options.targets = canvas.tokens.controlled;
    if (!options.targets?.length && game.user.character) options.targets = [game.user.character];

    // Make sure targets are all actors
    options.targets = options.targets.map((t) => t.actor || t).filter((t) => t instanceof Actor);

    console.debug("PF1 | Apply Damage |", value, "to", options.targets.length, "target(s)");

    if (options.targets.length === 0) {
      if (options.interactive) ui.notifications.warn("PF1.Warning.NoActorSelected", { localize: true, console: false });
      throw new Error("No valid targets");
    }

    if (value === 0 || !Number.isFinite(value)) {
      // TODO: Display notification if interactive
      console.warn("Attempting to apply 0 damage.");
      return false;
    }

    // HACK: Infer nonlethal
    if (options.instances?.length && options.asNonlethal === undefined) {
      options.asNonlethal = options.instances.every((t) => t.types.has("nonlethal"));
      if (options.asNonlethal) console.debug("PF1 | Damage inferred as nonlethal");
    }

    // Apply defaults
    options.asNonlethal ??= false;
    options.critMult ??= 0;
    options.asWounds ??= false;

    // @deprecated
    if (typeof options.forceDialog === "boolean") {
      foundry.utils.logCompatibilityWarning(
        "forceDialog option for ActorPF#applyDamage() is deprecated in favor of dialog option.",
        {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        }
      );
      options.dialog ??= options.forceDialog;
    }

    // TODO (#3392): this logic is repeated a lot and could be refactored
    // Use provided setting or fall back to default setting
    let showDialog = options.dialog ?? !game.settings.get("pf1", "skipApplyDamageDialogs");
    // Invert choice if shift is held
    // Calling code should not supply event option if this is not desirable.
    if (options.event?.shiftKey) showDialog = !showDialog;

    if (!showDialog) {
      const promises = options.targets.map((t) => {
        const tOptions = foundry.utils.deepClone(options);
        // Copy instances so modifying them doesn't alter instances on other targets
        tOptions.instances = tOptions.instances?.map((i) => new pf1.models.action.DamagePartModel(i.toObject()));
        return t.applyDamage(value, tOptions);
      });
      return Promise.all(promises);
    }

    // Open dialog
    options.value = value;

    // TODO: This does not return updated documents
    const rv = await pf1.applications.ApplyDamage.wait(options);
    if (!rv) return false;
    return rv.updated;
  }

  /**
   * Get item by its identifier tag.
   *
   * @category User
   * @param {string} tag - Desired tag.
   * @returns {Item|undefined} - Matching item or undefined if no item is found.
   */
  getItemByTag(tag) {
    return this.items.find((o) => o.system.tag === tag);
  }

  /* ----- !!! DEPRECATIONS !!! ----- */

  /**
   * @deprecated - Use TrapModel#getPerceptionModifier() instead.
   */
  getPerceptionModifier() {
    foundry.utils.logCompatibilityWarning(
      "ActorTrapPF#getPerceptionModifier() is deprecated in favor of TrapModel#getPerceptionModifier()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.getPerceptionModifier();
  }

  /**
   * @param options
   * @deprecated - Use TrapModel#rollPerception() instead.
   */
  async rollPerception(options = {}) {
    foundry.utils.logCompatibilityWarning(
      "ActorTrapPF#rollPerception() is deprecated in favor of TrapModel#rollPerception()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.rollPerception(options);
  }

  /**
   * @deprecated - Use HauntModel#auraStrength instead.
   */
  get auraStrength() {
    foundry.utils.logCompatibilityWarning(
      "ActorHauntPF#auraStrength is deprecated in favor of HauntModel#auraStrength",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.auraStrength || 0;
  }
}
