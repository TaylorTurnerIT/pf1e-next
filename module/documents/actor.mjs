import { RollPF } from "@dice/roll.mjs";
import { getChangeFlat, getHighestChanges } from "@root/utils/apply-changes.mjs";

/**
 * Actor Document
 *
 * Provides baseline support for system datamodels and module added subtypes.
 *
 * @template Model
 * @extends foundry.documents.Actor
 * @hideconstructor
 */

export class ActorPF extends foundry.documents.Actor {
  /**
   * Add default artwork.
   *
   * @see {@link pf1.config.defaultIcons.actors}
   *
   * @override
   * @hidden
   * @category Foundry API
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
   * Create a new Token document, not yet saved to the database, which represents the Actor, and apply actor size to it.
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} [data={}]            Additional data, such as x, y, rotation, etc. for the created token data
   * @param {object} [options={}]         The options passed to the TokenDocument constructor
   * @returns {Promise<TokenDocumentPF>}  The created TokenDocument instance
   */
  async getTokenDocument(data = {}, options = {}) {
    // Apply actor size
    const staticSize = this.prototypeToken.flags?.pf1?.staticSize ?? false;
    if (!staticSize) {
      const size = this.system.getTokenSize?.();
      if (size) {
        foundry.utils.mergeObject(data, {
          width: size.w,
          height: size.h,
          texture: {
            scaleX: size.scale * (this.prototypeToken.texture.scaleX || 1),
            scaleY: size.scale * (this.prototypeToken.texture.scaleY || 1),
          },
        });
      }
    }

    return super.getTokenDocument(data, options);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async modifyTokenAttribute(attribute, value, isDelta = false, isBar = true) {
    let doc = this; // eslint-disable-line unicorn/no-this-assignment
    const current = foundry.utils.getProperty(this.system, attribute),
      updates = {};

    const isResource = current instanceof pf1.components.Resource;
    if (isResource) doc = current.item;

    if (!doc) return;

    // Hit points
    if (attribute === "attributes.hp") {
      if (!isDelta) value = -(current.temp + current.value - value);
      let dt = value;
      if (current.temp > 0 && value < 0) {
        dt = Math.min(0, current.temp + value);
        updates["system.attributes.hp.temp"] = Math.max(0, current.temp + value);
      }
      updates["system.attributes.hp.value"] = Math.min(current.value + dt, current.max);
    }
    // Wounds & Vigor
    else if (attribute === "attributes.vigor") {
      if (!isDelta) value = -(current.temp + current.value - value);
      let dt = value;
      if (current.temp > 0 && value < 0) {
        dt = Math.min(0, current.temp + value);
        updates["system.attributes.vigor.temp"] = Math.max(0, current.temp + value);
      }
      updates["system.attributes.vigor.value"] = Math.min(current.value + dt, current.max);
    }
    // Relative
    else if (isDelta) {
      if (isResource) {
        updates["system.uses.value"] = Math.min(current.value + value, current.max);
      }
      else {
        if (isBar)
          updates[`system.${attribute}.value`] = Math.clamp(current.value + value, current.min || 0, current.max);
        else updates[`system.${attribute}`] = current + value;
      }
    }
    // Absolute
    else {
      if (isResource) {
        updates["system.uses.value"] = Math.clamp(value, 0, current.max);
      }
      else {
        if (isBar) updates[`system.${attribute}.value`] = Math.min(value, current.max);
        else updates[`system.${attribute}`] = value;
      }
    }

    const allowed = Hooks.call("modifyTokenAttribute", { attribute, value, isDelta, isBar }, updates);
    return allowed === false ? this : doc.update(updates);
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
   * @category Foundry API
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
    });
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} parent - Parent document
   * @param {"items" | "effects"} collection - Collection name
   * @param {pf1.documents.ItemPF[] | pf1.documents.ActiveEffectPF[]} documents - Created documents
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

    if (collection === "items") {
      this.system._onCreateDescendantItems?.(documents);
    }
  }

  /**
   * Handle condition track toggling post active effect creation if there's still some issues.
   *
   * @internal
   * @category Internal
   * @param {pf1.documents.ActiveEffectPF[]} documents - Updated active effect documents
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
   * @override
   * @hidden
   * @category Foundry API
   * @param {pf1.documents.ActorPF} parent - Parent document
   * @param {"items" | "effects"} collection - Collection name
   * @param {pf1.documents.ItemPF[] | pf1.documents.ActiveEffectPF[]} documents - Document array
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

    // Following process is done only on triggering user
    if (game.user.id !== userId) return;

    if (collection === "items") {
      this._cleanItemLinksTo(documents);

      // Delete child linked items
      const toRemove = new Set();

      // Remove linked children with item
      const _enumChildren = (item) => {
        toRemove.add(item.id);

        const links = item.getLinkedItemsSync("children");
        for (const link of links) {
          if (toRemove.has(link.id)) continue;
          const child = item.actor.items.get(link.id);
          if (child) _enumChildren(child);
        }
      };

      // Find children
      for (const item of documents) _enumChildren(item);
      // Remove already deleted items
      for (const id of ids) toRemove.delete(id);

      if (toRemove.size > 0) {
        this.deleteEmbeddedDocuments("Item", [...toRemove]);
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
   * @category Foundry API
   */
  prepareEmbeddedDocuments() {
    super.prepareEmbeddedDocuments();

    Object.defineProperty(this, "_embeddedPrepared", {
      value: true,
      writable: false,
    });

    // Prepare item weight data
    for (const item of this.items) {
      if (item.isPhysical) {
        item.system.getWeight();
      }
    }

    // Establish resource structure
    this.system._prepareResources?.();

    // Update data dependant on other items
    for (const item of this.items) {
      item._prepareDependentData();
    }

    // Reset roll data cache
    // Some changes act wonky without this
    // Example: `@skills.hea.rank >= 10 ? 6 : 3` doesn't work well without this
    this._rollData = null;

    this.system._preparePostEmbedded?.();

    this._prepareChangeFlags();

    // Prepare data for system data models to use
    this._prepareItemFlags();

    // Prepare changes
    this._prepareChanges();

    // Partial change application
    // Why does the simple set exist?
    pf1.utils.changes.applyChanges(this, { simple: true });

    this._prepareLinks();
  }

  /**
   * Prepare {@link changes} and {@link changeOverrides}
   *
   * @internal
   * @category Internal
   */
  _prepareChanges() {
    /** @type {pf1.models.components.Change[]} */
    const changes = [];

    // From Actor model
    this.system._prepareChanges(changes);

    // From embedded items
    for (const item of this.items) {
      if (item.isActive) {
        item.system._prepareChanges();
        if (item.changes.size) {
          changes.push(...item.changes);
        }
      }
    }

    // Add conditions
    for (const condId of this.statuses) {
      const condition = pf1.registry.conditions.get(condId);
      const mechanics = condition?.mechanics;
      if (!mechanics) continue;

      // Add changes
      for (const change of mechanics.changes) {
        changes.push(new pf1.models.components.MetaChange({ ...change, flavor: condition.name }));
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
      const flats = pf1.utils.changes.getChangeFlat(this, buffTarget);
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

      if (item.system.alignmentChange) {
        this.alignmentChanges.push({
          ...item.system.alignmentChange,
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
    const bFlags = this.itemFlags.boolean;
    const dFlags = this.itemFlags.dictionary;

    for (const item of this.items) {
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
   * Check if actor has item with specified boolean flag.
   *
   * @param {string} flagName - The name/key of the flag to search for.
   * @returns {boolean} Whether this actor has any owned item with the given flag.
   */
  hasItemBooleanFlag(flagName) {
    return this.itemFlags.boolean[flagName] != null;
  }

  /**
   * Retrieve source details regarding a change target.
   *
   * @example
   * ```js
   * actor.getSourceDetails("system.attributes.hp.max");
   * ```
   * @todo - Merge `sourceInfo` into the change system to reduce underlying system complexity
   *
   * @category Advanced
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
              const isEnh
                = (infoEntry.change?.type === "base" && ch.type === "enh")
                  || (infoEntry.change?.type === "enh" && ch.type === "base");
              const hasSameTarget = infoEntry.change?.target === ch.target;
              return hasSameParent && isEnh && hasSameTarget;
            });
            if (oldEntry) {
              doAdd = false;
              if (oldEntry.change?.type === "base") {
                // This Change enhances an existing base
                oldEntry.value += ch.value;
                return;
              }
              else {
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
                }
                else {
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
        let srcValue
          = src.value === undefined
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
          if (dexDenied && srcValue > 0 && src.type === "dodge" && src.change?.isAC) continue;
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
    for (const entries of Object.values(typeBonuses)) {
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
   * @experimental
   * @internal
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
          }),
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
              }),
            );
          }
        }
        else {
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
        /** @type {"eres" | "dr"} */
        const traitId = path.split(".").pop();
        /** @type {pf1.models.actor.abstract.BaseCharacterModel} */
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
            }),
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
            }),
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
            }),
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
              }),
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
        }),
      );
    }
  }

  /**
   * Cached override
   *
   * @override
   * @hidden
   * @category Foundry API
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
   * @type {foundry.documents.User | null}
   */
  get activeOwner() {
    const firstOwner
      = game.users
        .filter((u) => u.active && !u.isGM)
        .filter((u) => this.testUserPermission(u, "OWNER"))
        .sort((a, b) => pf1.utils.i18n.sortCollator(a.id, b.id))[0] ?? null;

    return firstOwner ?? game.users.activeGM;
  }

  /**
   * Get related combatants.
   *
   * @category Advanced
   * @param {pf1.documents.CombatPF} [combat=game.combat] Combat instance
   * @returns {pf1.documents.CombatantPF[]} Related combatants.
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
   * @param {"turnStart" | "turnEnd" | "combat" | "time"} [options.event] - Expiration event
   * @param {number} [options.initiative] - Initiative based expiration marker
   * @param {DocumentModificationContext} [context] Document update context
   * @throws {Error} - With insufficient permissions to control the actor.
   * @returns {void}
   */
  async expireActiveEffects(
    { combat, timeOffset = 0, worldTime = null, event = null, initiative = null } = {},
    context = {},
  ) {
    if (!this.isOwner) throw new Error("Must be owner");

    // Canonical world time.
    // Due to async code in numerous places and no awaiting of time updates, this can go out of sync of actual time.
    worldTime ??= game.time.worldTime;
    worldTime += timeOffset;

    // Effects that have timed out
    const expiredEffects = [];
    for (const ae of this.allApplicableEffects()) {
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
        }
        else {
          // Ignore
          // TODO: Make this handling smarter?
          // System has no established concept for what non-buff AEs with duration mean however.
        }
      }
      else {
        if (ae.getFlag("pf1", "autoDelete")) {
          deleteActiveEffects.push(ae.id);
        }
        else {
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
        context,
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
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {string} statusId - Status/condition ID
   * @param {object} [options] - Additional options
   * @param {boolean} [options.active] - Force active state
   * @param {boolean} [options.overlay=false] - Overlay effect
   * @param {boolean} [options.interaction=true] - Nonstandard. Is this triggered by user interaction?
   * @returns {Promise<pf1.documents.ActiveEffectPF | boolean | void>}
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
    const defs = this.system.getDefenses?.() ?? {};

    const ci = new Set(defs.ci);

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
      if (ci.has(key)) {
        for (const cond of conditions) ci.add(cond);
      }
    }

    return ci;
  }

  /**
   * Per-actor type initiative options
   *
   * @experimental
   * @abstract
   * @category Internal
   * @returns {object} - Options object
   */
  getInitiativeOptions() {
    return this.system.getInitiativeOptions?.() ?? {};
  }

  /**
   * Initialization before system or document prepareBaseData()
   *
   * @hidden
   * @internal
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
   * @category Foundry API
   */
  prepareData() {
    this._initData();

    super.prepareData();

    // Call finalize data here to make it happen reliably at the end
    this.system._finalizeData?.();

    // Final roll data invalidation
    this._rollData = null;
  }

  /**
   * Prepare actor data before items are prepared.
   *
   * @remarks - Called after system.prepareBaseData() by Foundry
   *
   * @override
   * @category Foundry API
   */
  prepareBaseData() {
    super.prepareBaseData();

    Object.defineProperties(this, {
      _rollData: {
        value: null,
        enumerable: false,
        writable: true,
        configurable: false,
      },
    });

    // Reset equipment info
    const equipment = Object.create(null);
    equipment.armor = Object.create(null);
    equipment.armor.type = pf1.config.armorTypes.none;
    equipment.armor.id = undefined;
    equipment.shield = Object.create(null);
    equipment.shield.type = pf1.config.shieldTypes.none;
    equipment.shield.id = undefined;

    Object.defineProperties(this, {
      // For preventing items accessing other embedded items too early
      _embeddedPrepared: {
        value: false,
        enumerable: false,
        writable: false,
        configurable: true,
      },
      equipment: {
        value: equipment,
        enumerable: false,
        writable: false,
        configurable: true,
      },
      classes: {
        value: Object.create(null),
        enumerable: false,
        writable: true,
        configurable: true,
      },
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
   * @category Foundry API
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    pf1.utils.changes.applyChanges(this);
    this._refreshDerivedData();

    if (Hooks.events.pf1PrepareDerivedActorData?.length) {
      Hooks.callAll("pf1PrepareDerivedActorData", this);
    }

    this._rollData = null; // Reset again
    this.system._preparePostChanges();

    this._finalizeProtectionsAndWeaknesses();
    this._finalizeItems();
  }

  /**
   * Finalize preparing protections and weaknesses.
   *
   * Called in {@link prepareDerivedData()}
   *
   * @todo Move to base character model
   *
   * @deprecated - Will be moved to actor model.
   * @abstract
   * @protected
   * @category Deprecated
   */
  _finalizeProtectionsAndWeaknesses() {
    const traits = this.system.traits;
    if (!traits) return;

    const traitsList = ["dr", "eres"];

    const validItems = this.items.filter((i) => i.isActive);

    const rollData = this.getRollData();
    for (const traitKey of traitsList) {
      /** @type {Array<ParsedResistanceEntry>} */
      const trait = traits[traitKey];
      if (!trait) continue;

      /** @type {Array<ParsedResistanceEntry>} */
      const entries = trait.map((e) => {
        if (!e.formula?.length) {
          e.amount = 0;
          return e;
        }

        const roll = RollPF.safeRollSync(
          e.formula,
          rollData,
          { formula: e.formula, actor: this, entry: e },
          { suppressError: !this.isOwner },
        );
        e.amount = roll.total;

        return e;
      });

      /**
       * Processes a resistance entry and updates the processed and raw arrays.
       *
       * @param {ParsedResistanceEntry} entry             - Resistance entry to process
       */
      const processEntry = (entry) => {
        const oldEntry = entries.find((e) => {
          if (e.types.size !== entry.types.size) return false;
          for (const v of e.types) {
            if (!entry.types.has(v)) return false;
          }
          return true;
        });

        if (oldEntry) {
          // Ignore new entry if weaker than old
          if (entry.amount <= oldEntry.amount) return;

          // Remove old otherwise
          entries.findSplice((v) => v === oldEntry);
        }

        entries.push(entry);
      };

      for (const item of validItems) {
        const itemTrait = item.system[traitKey];
        if (!itemTrait?.length) continue;

        for (const traitEntry of itemTrait) {
          processEntry({ ...traitEntry, item });
        }
      }

      this.system.traits[traitKey] = entries;
    }
  }

  /**
   * @internal
   * @category Internal
   */
  _prepareLinks() {
    for (const item of this.items) {
      const links = item.system.links;
      if (!links) continue;

      for (const [type, group] of Object.entries(links)) {
        for (const link of group) {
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
   * @category Foundry API
   * @returns {object}
   */
  getRollData(options = {}) {
    options.cache ??= true;
    options.refresh ??= false;

    const result = this.system.getRollData?.(options) ?? { ...this.system };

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

    // Add item dictionary/boolean flags
    result.dFlags = this.itemFlags.dictionary ?? {};
    result.bFlags = Object.fromEntries(
      Object.entries(this.itemFlags.boolean ?? {}).map(([key, { sources }]) => [key, sources.length > 0 ? 1 : 0]),
    );

    // Call hook
    if (Hooks.events.pf1GetRollData?.length > 0) Hooks.callAll("pf1GetRollData", this, result);

    if (options.cache) {
      this._rollData = new WeakRef(result);
    }

    return result;
  }

  /**
   * Movement details for current movement
   *
   * @abstract
   * @category Advanced
   * @param {MovementType} type
   * @returns {MovementInfo | void}
   */
  getMovement(type) {
    return this.system.getMovement?.(type);
  }

  /**
   * @deprecated - In favor for {@link items}. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @returns {pf1.documents.ItemPF[]} All items on this actor, including those in containers.
   */
  get allItems() {
    foundry.utils.logCompatibilityWarning(
      "Actor#allItems is deprecated in favor of Actor#items",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    return [...this.items];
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
   * @deprecated - In favor of `actor.system.getCR()`.
   * @internal
   * @category Deprecated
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
   * @param {pf1.documents.ItemPF} classes - Class items. Must be already sorted as needed.
   * @returns {Array<pf1.documents.ItemPF[]>} - Array of class groups in order of priority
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
   * @type {pf1.documents.ItemPF<pf1.models.item.RaceModel> | null}
   */
  get race() {
    return this.itemTypes.race[0] ?? null;
  }

  /**
   * All skill IDs relevant to this actor
   *
   * @todo Move most functionality to base character datamodel
   *
   * @category User
   * @type {Array<string>}
   */
  get allSkills() {
    const result = [];

    for (const [key, skillData] of Object.entries(this.system.skills)) {
      result.push(key);

      for (const subKey of Object.keys(skillData.subSkills ?? {})) {
        result.push(`${key}.${subKey}`);
      }
    }

    return result;
  }

  #VISION_SHEET;

  /**
   * The VisionSharingSheet instance for this actor
   *
   * @type {VisionSharingSheet}
   */
  get visionSharingSheet() {
    this.#VISION_SHEET ??= new pf1.applications.VisionSharingSheet({ document: this });
    return this.#VISION_SHEET;
  }

  /**
   * Spell Failure Percentage as number from 0 to 100.
   *
   * @todo Move to base character datamodel
   *
   * @deprecated - In favor of `actor.system.asf`
   * @category Deprecated
   * @type {number}
   */
  get spellFailure() {
    return this.system.asf.base;
  }

  /**
   * Show defenses in chat
   *
   * @category User
   * @param {object} [options={}] Additional options
   * @param {string | null} [options.rollMode=null]   The roll mode to use for the roll; defaults to the user's current preference when `null`.
   * @param {pf1.documents.TokenDocumentPF} [options.token] Relevant token if any.
   * @throws {Error}
   * @returns {Promise<pf1.documents.ChatMessagePF | void>} - Created message
   */
  async displayDefenseCard(options) {
    if (typeof this.system.displayDefenseCard !== "function") {
      throw new Error(`Actor type "${this.type}" does not implement defense cards.`);
    }

    return this.system.displayDefenseCard?.(options);
  }

  /**
   * Checks if there's any matching proficiency
   *
   * @param {pf1.document.item.ItemPF<pf1.models.item.EquipmentModel>} item - The item to check for.
   * @returns {boolean} Whether the actor is proficient with that item.
   */
  hasArmorProficiency(item) {
    return this.system.hasArmorProficiency?.(item) ?? true;
  }

  /**
   * Test if actor is proficient with specified weapon.
   *
   * @remarks
   * - Calls system.hasWeaponProficiency()
   *
   * @param {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} item - Item to test
   * @param {object} [options] - Additional options
   * @param {boolean} [options.override=true] - Allow item's proficiency override to influence the result.
   * @returns {boolean} - Proficiency state
   */
  hasWeaponProficiency(item, options) {
    return this.system.hasWeaponProficiency?.(item, options) ?? true;
  }

  /**
   * Return feat counts.
   *
   * @returns {FeatCounts} An object with a property `value` which refers to the current used feats, and `max` which refers to the maximum available feats.
   */
  getFeatCount() {
    const feats = this.itemTypes.feat.filter((o) => o.subType === "feat");

    const active = feats.filter((o) => o.isActive).length;
    const owned = feats.length;

    const result = {
      max: 0,
      active,
      owned,
      disabled: owned - active,
      levels: 0,
      mythic: 0,
      formula: 0,
      changes: 0,
      // Count totals
      get discrepancy() {
        return this.max - this.active;
      },
      get missing() {
        return Math.max(0, this.discrepancy);
      },
      get excess() {
        return Math.max(0, -this.discrepancy);
      },
    };

    const isMindless = this.system.abilities?.int?.value === null;

    // Ignore classes for feats with mindless
    // Mindless gets other bonuses to feats beyond these...
    // ... since they can be explicit "gains X feat", homebrew, or other impossible to account for.
    if (!isMindless) {
      // Add feat count by level
      result.levels = Math.ceil(this.system.attributes.hd.total / 2);
      result.max += result.levels;

      // Mythic feats
      // https://aonprd.com/Rules.aspx?Name=Mythic%20Heroes&Category=Mythic%20Rules
      // Gained at 1, 3, 5, etc.
      result.mythic = Math.ceil(this.system.details.mythicTier / 2);
      result.max += result.mythic;
    }

    // Bonus feat formula
    const bonusRoll = RollPF.safeRollSync(this.system.details?.bonusFeatFormula || "0", this.getRollData());
    result.formula = bonusRoll.total;
    result.max += result.formula;
    if (bonusRoll.err) {
      console.error(
        `An error occurred in the Bonus Feat Formula of actor "${this.name}" [${this.id}].`,
        {
          formula: this.system.details?.bonusFeatFormula,
          actor: this,
        },
        bonusRoll.err,
      );
    }

    // Bonuses from changes
    result.changes = getHighestChanges(
      this.changes.filter((c) => {
        if (c.target !== "bonusFeats") return false;
        return c.operator !== "set";
      }),
    ).reduce((cur, c) => cur + c.value, 0);
    result.max += result.changes;

    return result;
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
   * @category User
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
   * @category User
   * @param {string} conditionId - A direct condition key, as per {@link pf1.registry.conditions}, such as `shaken` or `dazed`.
   * @param {object | boolean} enabled - Whether to enable (true) the condition, or disable (false) it. Or object for merging into the active effect as part of enabling.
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
   * @category User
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
        }
        else {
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
        }
        else {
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
   * @deprecated In favor of `actor.statuses.has("conditionId")`. To be removed with PF1 v13.
   * @category Deprecated
   * @param {string} conditionId - A direct condition key, as per pf1.registry.conditions, such as `shaken` or `dazed`.
   * @returns {boolean} Condition state
   */
  hasCondition(conditionId) {
    foundry.utils.logCompatibilityWarning(
      "Actor#hasCondition() is deprecated in favor of actor.statuses.has(conditionId)",
      {
        since: "PF1 v11",
        until: "PF1 v13",
      },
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
   * @category User
   * @param {number} value - Value to adjust health by. Positive values deal damage, negative values heal.
   * @param {ApplyDamageOptions} [options] Additional options. This object will be transformed in-place as the damage application is processed.
   * @returns {Promise<pf1.documents.ActorPF | false>} - Updated actor or false.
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

    if (value === 0) {
      console.warn("Attempting to apply 0 damage.");
      return false;
    }

    if (!this.isOwner) {
      ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
      return false;
    }

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get("pf1", "healthConfig");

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
        }
        else {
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
   * @returns {Promise<pf1.documents.ActorPF[] | false>} - False if cancelled or array of updated actors.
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
        },
      );
      options.dialog ??= options.forceDialog;
    }

    let skipDialog;
    // Explicit dialog denial or request overrides shift and default skip handling
    if (typeof options.dialog === "boolean") skipDialog = options.dialog !== true;
    skipDialog ??= pf1.utils.internal.getSkipDialog("skipApplyDamageDialogs", options.event?.shiftKey);

    if (skipDialog) {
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

    // FIXME: This does not return updated documents
    const rv = await pf1.applications.ApplyDamage.wait(options);
    if (!rv) return false;
    return rv.updated;
  }

  /**
   * Adjust temporary hit points.
   *
   * @example
   * Gain 50 THP
   * ```js
   * actor.addTempHP(50);
   * ```
   * Lose 10 THP
   * ```js
   * actor.addTempHP(-10);
   * ```
   * Set THP to zero
   * ```js
   * actor.addTempHP(0, { set: true });
   * ```
   *
   * @category User
   * @param {number} value - Value to add to temp HP
   * @param {object} [options] - Additional options
   * @param {boolean} [options.set] - If true, the temporary hit points are set to the provide value instead of added to existing.
   * @returns {ReturnType<typeof this.update>} - Updated document or undefined if no update occurred
   */
  async addTempHP(value, { set = false } = {}) {
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get("pf1", "healthConfig");
    const hpActorConfig = healthConfig.getActorConfig(this);
    const vigor = hpActorConfig.rules.useWoundsAndVigor;

    const curTHP = (vigor ? this.system.attributes.vigor.temp : this.system.attributes.hp.temp) || 0;
    const newTHP = Math.max(0, set ? value : curTHP + value);

    return this.update({ system: { attributes: { [vigor ? "vigor" : "hp"]: { temp: newTHP } } } });
  }

  /**
   * Get item by its identifier tag.
   *
   * @category User
   * @param {string} tag - Desired tag.
   * @returns {pf1.documents.ItemPF | void} - Matching item or undefined if no item is found.
   */
  getItemByTag(tag) {
    return this.items.find((o) => o.system.tag === tag);
  }

  /**
   * Recharge all owned items.
   *
   * @see {@link pf1.documents.ItemPF.recharge}
   *
   * @example
   * Recharge items with default settings.
   * ```js
   * await actor.rechargeItems();
   * ```
   * Recharge items as if week had passed.
   * ```js
   * await actor.rechargeItems({ period: "week" });
   * ```
   *
   * @category User
   * @param {RechargeActorItemsOptions} [options] - Additional options
   * @returns {Promise<pf1.documents.ItemPF[] | object[]>} - Result of an update or the update data.
   */
  async rechargeItems({ commit = true, ...rechargeOptions } = {}) {
    const itemUpdates = [];

    // Update charged items
    // TODO: Await all item recharges in one go.
    for (const item of this.items) {
      const itemUpdate = await item.recharge({ ...rechargeOptions, commit: false });

      // Append update to queue
      if (itemUpdate?.system && !foundry.utils.isEmpty(itemUpdate.system)) {
        itemUpdate._id = item.id;
        itemUpdates.push(itemUpdate);
      }
    }

    if (commit) {
      if (itemUpdates.length) return this.updateEmbeddedDocuments("Item", itemUpdates);
    }
    else return itemUpdates;
    return [];
  }

  /**
   * Perform all changes related to an actor resting, including restoring HP, ability scores, item uses, etc.
   *
   * @see {@link hookEvents!pf1PreActorRest pf1PreActorRest hook}
   * @see {@link hookEvents!pf1ActorRest pf1ActorRest hook}
   *
   * @example
   * Rest with default settings
   * ```js
   * await actor.performRest();
   * ```
   *
   * @remarks
   * - Calls {@link system.onRestUpdate}, {@link resetSpellbookUsage} and {@link rechargeItems} to perform actual modifications functions.
   *
   * @hooks
   * - `pf1PreActorRest` - Called just before committing changes.
   * - `pf1ActorRest` - Called after the changes have been committed.
   *
   * @category User
   * @param {Partial<ActorRestOptions>} options - Options affecting an actor's resting
   * @returns {Promise<ActorRestData | void>} Updates applied to the actor, if resting was completed
   */
  async performRest(options = {}) {
    const { restoreHealth = true, longTermCare = false, restoreDailyUses = true, hours = 8, verbose = false } = options;
    // Ensure options exist
    options = { ...options, restoreHealth, longTermCare, restoreDailyUses, hours, verbose };

    const updateData = {};
    // Restore health and ability damage
    if (restoreHealth === true) {
      const healUpdate = this.system.onRestUpdate?.(options);
      if (healUpdate) {
        foundry.utils.mergeObject(updateData, healUpdate);
      }
    }

    let itemUpdates = [];
    // Restore daily uses of spells, feats, etc.
    if (restoreDailyUses === true) {
      const spellbookUpdates = await this.resetSpellbookUsage({ commit: false });
      if (spellbookUpdates) {
        foundry.utils.mergeObject(updateData, spellbookUpdates);
      }

      // Recharge all items (including spells for prepared spellbooks)
      itemUpdates = await this.rechargeItems({ commit: false, updateData, period: "day" });
    }

    options = { restoreHealth, restoreDailyUses, longTermCare, hours };
    const allowed = Hooks.call("pf1PreActorRest", this, options, updateData, itemUpdates);
    if (allowed === false) return;

    const context = { pf1: { action: "rest", restOptions: options } };

    if (itemUpdates.length) await this.updateEmbeddedDocuments("Item", itemUpdates, foundry.utils.deepClone(context));
    if (!foundry.utils.isEmpty(updateData.system)) await this.update(updateData, foundry.utils.deepClone(context));

    Hooks.callAll("pf1ActorRest", this, options, updateData, itemUpdates);

    if (verbose) {
      const message = restoreDailyUses ? "PF1.Rest.Message.FullRestore" : "PF1.Rest.Message.Basic";
      ui.notifications.info(message, { format: { name: this.token?.name ?? this.name, hours } });
    }

    return { options, updateData, itemUpdates };
  }

  /**
   * Get melee and reach maximum ranges.
   *
   * @todo Move to utility functions
   *
   * @deprecated - Should be moved elsewhere.
   * @category Deprecated
   * @param {ActorSize | number} size - Actor size as size key or number
   * @param {ActorStature} stature - Actor stature
   * @returns {{melee:number, reach:number}} - Ranges
   */
  static getReach(size = "med", stature = "tall") {
    let effectiveSize = typeof size === "number" ? size : pf1.utils.Size.getIndex(size);
    // Long creatures larger than medium count as one size smaller
    // https://www.aonprd.com/Rules.aspx?ID=179
    if (stature !== "tall" && effectiveSize > 4) effectiveSize -= 1;

    const reachStruct = (melee, reach) => ({ melee, reach });

    switch (effectiveSize) {
      case 0: // Fine
      case 1: // Diminutive
        return reachStruct(0, 0);
      case 2: // Tiny
        return reachStruct(0, 5);
      default:
      case 3: // Small
      case 4: // Medium
        return reachStruct(5, 10);
      case 5: // Large
        return reachStruct(10, 20);
      case 6: // Huge
        return reachStruct(15, 30);
      case 7: // Gargantuan
        return reachStruct(20, 40);
      case 8: // Colossal
        return reachStruct(30, 60);
    }
  }

  /**
   * Reduced Movement Speed
   *
   * @example
   * ```js
   * pf1.documents.ActorPF.getReducedMovementSpeed(30); // => 20
   * ```
   *
   * @todo Move to utility function
   *
   * @deprecated - Should be moved elsewhere.
   * @category Deprecated
   * @param {number} value - The non-reduced movement speed.
   * @returns {number} The reduced movement speed.
   */
  static getReducedMovementSpeed(value) {
    return value - Math.floor(value / 5 / 3) * 5;
  }

  /**
   * Quick Actions
   *
   * @protected
   * @returns {Array<QuickAction>} - Array of item defining objects
   */
  getQuickActions() {
    return this.items
      .filter((o) => o.isActive && o.system.showInQuickbar === true && o.system.showIdentified !== false)
      .sort((a, b) => a.sort - b.sort)
      .map((item) => {
        const qi = {
          item,
          name: item.name,
          id: item.id,
          type: item.type,
          img: item.img,
          get isSingleUse() {
            return item.isSingleUse;
          },
          get haveAnyCharges() {
            return this.item.isCharged && this.maxCharge > 0;
          },
          get maxCharge() {
            return item.maxCharges;
          },
          get charges() {
            return this.item.charges;
          },
        };

        // Fill in charge details
        qi.isCharged = qi.haveAnyCharges;
        if (qi.isCharged) {
          let chargeCost
            = item.defaultAction?.getChargeCostSync({ maximize: true })?.total ?? item.getDefaultChargeCost();
          // if (chargeCost == 0) qi.isCharged = false;

          qi.recharging = chargeCost < 0;
          chargeCost = Math.abs(chargeCost);

          qi.uses = qi.charges;
          qi.max = qi.maxCharge;

          if (!Number.isFinite(qi.max)) {
            delete qi.max; // Infinite
          }
          else if (chargeCost !== 0) {
            // Maximum charging
            if (qi.recharging) {
              qi.uses = Math.ceil((qi.max - qi.uses) / chargeCost);
              qi.max = Math.ceil(qi.max / chargeCost);
            }
            // Actual uses
            else {
              qi.uses = Math.floor(qi.uses / chargeCost);
              qi.max = Math.floor(qi.max / chargeCost);
            }
          }
        }
        else {
          const action = item.defaultAction;
          // Add fake charges for ammo using items
          if (action?.ammo.type) {
            const ammo = item.defaultAmmo;
            if (ammo) {
              qi.isCharged = true;
              // BUG: Does not account for attacks consuming more than 1 ammo
              qi.uses = ammo.system.quantity || 0;
            }
          }
        }

        return qi;
      });
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static migrateData(source, ...args) {
    pf1.migrations.actors._softMigrate(source);

    return super.migrateData(source, ...args);
  }

  /**
   * Returns this actor's labels for use with sheets.
   *
   * @protected
   * @returns {Record<string, string>} - Label object
   */
  getLabels() {
    const labels = this.system.getLabels?.() ?? {};

    labels.alignment = this.alignment.label;

    return labels;
  }

  /* ----- Weight & Capacity ----- */

  /**
   * Total Carried Weight
   *
   * @category Inventory Management
   * @returns {number} - lbs of all carried things, including currency
   */
  getCarriedWeight() {
    let weight = this.system.getCoinWeight?.() ?? 0;

    for (const item of this.items) {
      if (item.isPhysical !== true) continue;
      if (item.system.carried === false) continue;
      // The item's container handles weight for this
      // BUG?: Nesting containers may work weirdly here
      if (item.container?.system.constructor.metadata?.container === true) continue;

      weight += item.system.getWeight().total;
    }

    return weight;
  }

  /* ----- Currency ----- */

  /**
   * Get total currency in category.
   *
   * @todo - Move implementation details to data models
   *
   * @category Inventory Management
   * @param {"currency" | "altCurrency"} [category="currency"] - Currency category.
   * @param {object} [options] - Additional options
   * @param {boolean} [options.inLowestDenomination=true] - Return result in lowest denomination (default copper). If false, returns standard currency (default gold) instead.
   * @returns {number} - Total currency in category.
   */
  getCurrency(category = "currency", { inLowestDenomination = true } = {}) {
    if (!["currency", "altCurrency"].includes(category)) throw new Error(`Invalid currency category: ${category}`);

    const currencies = this.system[category];
    if (!currencies) {
      console.error(`Currency type "${category}" not found.`);
      return NaN;
    }

    const cc = pf1.config.currency;

    let total = 0;
    for (let [unit, value] of Object.entries(currencies)) {
      value = Math.max(0, value || 0);
      if (value === 0) continue;
      total += value * (cc.rate[unit] || 1);
    }

    return inLowestDenomination ? total : total / cc.standardRate;
  }

  /**
   * Total coinage in both weighted and weightless.
   *
   * @deprecated - In favor of `actor.system.getTotalCurrency()` Since PF1 vNEXT
   * @category Deprecated
   * @param {object} [options] - Additional options
   * @param {boolean} [options.inLowestDenomination=true] - Use copper for calculations, otherwise {@link pf1.config.currency.standard standard denomination} is used.
   * @returns {number} - The total amount of currency, in copper pieces.
   */
  getTotalCurrency(options) {
    return this.system.getTotalCurrency(options);
  }

  /**
   * Converts currencies of the given category to the given currency type
   *
   * @see {@link pf1.utils.currency.convert}
   *
   * @deprecated - With no replacement. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @param {"currency" | "altCurrency"} [category="currency"] - Currency category, altCurrency is for weightless
   * @param {CoinType} [type="pp"] - Target currency.
   * @returns {Promise<this>|undefined} Updated document or undefined if no update occurred.
   */
  convertCurrency(category = "currency", type = "pp") {
    foundry.utils.logCompatibilityWarning("ActorPF#convertCurrency() is deprecated without replacement.", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    if (!["currency", "altCurrency"].includes(category)) throw new Error(`Invalid currency category: ${category}`);

    const cp = this.getCurrency(category, { inLowestDenomination: true });
    if (!Number.isFinite(cp)) {
      console.error(`Invalid total currency "${cp}" in "${category}" category`);
      return;
    }

    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.update({ system: { [category]: currency } });
  }

  /* ----- Context Notes ----- */

  /**
   * An array of all context note data for this actor.
   *
   * @type {AllNotesEntry[]}
   */
  get allNotes() {
    return this.items
      .filter((item) => item.isActive && !foundry.utils.isEmpty(item.system.contextNotes))
      .map((item) => ({ notes: Object.values(item.system.contextNotes), item }));
  }

  /**
   * Get active conditions marked for context
   *
   * @internal
   * @param {string} context - Context ID
   * @returns {Array<pf1.registry.conditions.model>} - Array of conditions
   */
  _getContextConditions(context) {
    const conditions = [];
    for (const conditionId of this.statuses) {
      const condition = pf1.registry.conditions.get(conditionId);
      if (!condition) continue;
      if (condition.mechanics.contexts.has(context)) conditions.push(condition);
    }
    return conditions;
  }

  /**
   * Generates an array with all the active context-sensitive notes for the given context on this actor.
   *
   * @param {string} context - The context to draw from.
   * @param {boolean} [all=true] - Retrieve notes meant for all, such as notes targeting all skills.
   * @returns {Array<ItemContextNotes>} - Context notes
   */
  getContextNotes(context, all = true) {
    const formatTextNotes = (notes) => notes?.split(/[\n\r]+/) ?? [];

    const result = this.allNotes;

    const parts = context.split(".");
    const mainId = parts.shift();

    // Special contexts that retrieve additional targets.
    switch (mainId) {
      // skill.*
      case "skill": {
        const skillKey = parts.shift();
        const skill = this.getSkillInfo(skillKey);
        const ability = skill.ability;
        for (const noteSource of result) {
          noteSource.notes = noteSource.notes
            .filter((n) => [context, `${ability}Skills`].includes(n.target) || (all && n.target === "skills"))
            .map((n) => n.text);
        }

        return result;
      }
      // savingThrow.*
      case "savingThrow": {
        const saveKey = parts.shift();
        for (const noteSource of result) {
          noteSource.notes = noteSource.notes
            .filter((n) => [saveKey, "allSavingThrows"].includes(n.target))
            .map((n) => n.text);
        }

        if (this.system.attributes?.saveNotes) {
          result.push({ notes: [this.system.attributes.saveNotes], item: null });
        }

        return result;
      }
      // abilityChecks.*
      case "abilityChecks": {
        const ablKey = parts.shift();
        for (const noteSource of result) {
          noteSource.notes = noteSource.notes
            .filter((n) => [`${ablKey}Checks`, "allChecks"].includes(n.target))
            .map((n) => n.text);
        }

        return result;
      }
      case "spell": {
        const subId = parts.shift();
        switch (subId) {
          // spell.concentration.*
          case "concentration": {
            const bookId = parts.shift();
            const targets = ["concentration"];
            if (bookId) targets.push(`concentration.book.${bookId}`);

            for (const noteSource of result) {
              noteSource.notes = noteSource.notes.filter((n) => targets.includes(n.target)).map((n) => n.text);
            }

            /** @type {string} */
            const spellbookNotes = this.system.spells?.[bookId]?.concentrationNotes;
            if (spellbookNotes?.length) {
              result.push({ notes: formatTextNotes(spellbookNotes), item: null });
            }

            return result;
          }
          // spell.cl.*
          case "cl": {
            const targets = ["cl"];
            const bookId = parts.pop();
            if (bookId) targets.push(`cl.book.${bookId}`);

            for (const noteSource of result) {
              noteSource.notes = noteSource.notes.filter((n) => targets.includes(n.target)).map((n) => n.text);
            }

            /** @type {string} */
            const spellbookNotes = this.system.spells?.[bookId]?.clNotes;
            if (spellbookNotes?.length) {
              result.push({ notes: formatTextNotes(spellbookNotes), item: null });
            }

            return result;
          }
        }
      }
    }

    // Otherwise return notes if they directly match context
    for (const note of result) {
      note.notes = note.notes.filter((o) => o.target === context).map((o) => o.text);
    }

    return result.filter((n) => n.notes.length);
  }

  /**
   * Returns a list of already parsed context notes.
   *
   * @param {string} context - The context to draw notes from.
   * @param {object} [options] Additional options
   * @param {boolean} [options.roll=true] Whether to roll inline rolls or not.
   * @param {boolean} [options.all] - Option to pass to {@link getContextNotes}
   * @returns {Promise<Array<ParsedContextNoteEntry>>} The resulting notes, already parsed.
   */
  async getContextNotesParsed(context, { all, roll = true, rollData } = {}) {
    rollData ??= this.getRollData();

    const noteObjects = this.getContextNotes(context, all);
    await this.enrichContextNotes(noteObjects, rollData, { roll });

    const notes = [];

    for (const noteObj of noteObjects) {
      notes.push(...noteObj.enriched.map((text) => ({ text, source: noteObj.item?.name })));
    }

    return notes;
  }

  /**
   * Enrich context notes with item specific roll data.
   *
   * Adds `enriched` array to each note object.
   *
   * @param {ItemContextNotes} notes - Context notes
   * @param {object} [rollData] - Roll data instance
   * @param {object} [options] - Additional options
   * @param {boolean} [options.roll=true] - Handle rolls
   */
  async enrichContextNotes(notes, rollData, { roll = true } = {}) {
    rollData ??= this.getRollData();
    for (const noteObj of notes) {
      rollData.item = {};
      if (noteObj.item) rollData = noteObj.item.getRollData();

      const enriched = [];
      for (const note of noteObj.notes) {
        enriched.push(
          ...note
            .split(/[\n\r]+/)
            .map((subnote) =>
              CONFIG.ux.TextEditor.enrichHTML(subnote, { rollData, rolls: true, relativeTo: this, evaluate: !roll }),
            ),
        );
      }

      noteObj.enriched = await Promise.all(enriched);
    }
  }

  /* ----- Wound Thresholds ----- */

  /**
   * Returns effective Wound Threshold multiplier with rules and overrides applied.
   *
   * @todo Move to base character model
   *
   * @protected
   * @param {object} [options] - Additional options
   * @param {object} [options.healthConfig] - PC/NPC health config variant data
   * @returns {number} Multiplier
   */
  getWoundThresholdMultiplier({ healthConfig } = {}) {
    healthConfig ??= game.settings.get("pf1", "healthConfig").getActorConfig(this);

    return healthConfig.rules.useWoundThresholds;
  }

  /**
   * Returns Wound Threshold relevant data.
   *
   * @todo Move to base character model
   *
   * @protected
   * @param {object} [options] - Additional options
   * @param {object} [options.healthConfig] - PC/NPC health config variant data
   * @returns {{level:number,penalty:number,multiplier:number,valid:boolean}} - Wound threshold info
   */
  getWoundThresholdData({ healthConfig } = {}) {
    healthConfig ??= game.settings.get("pf1", "healthConfig").getActorConfig(this);

    /** @type {{level:number,mod:number}} */
    const wt = this.system.attributes?.woundThresholds ?? {};

    const woundMult = this.getWoundThresholdMultiplier({ healthConfig }),
      woundLevel = wt.level || 0,
      woundPenalty = woundLevel * woundMult + (wt.mod || 0);

    return {
      level: woundLevel,
      penalty: woundPenalty,
      multiplier: woundMult,
      valid: woundLevel > 0 && woundMult > 0,
    };
  }

  /**
   * Updates attributes.woundThresholds.level variable.
   *
   * @todo Move to base character model
   *
   * @protected
   */
  updateWoundThreshold() {
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get("pf1", "healthConfig");
    const hpActorConfig = hpConfig.getActorConfig(this);
    const usage = hpActorConfig.rules.useWoundThresholds;
    const vigor = hpActorConfig.rules.useWoundsAndVigor;

    /** @type {{mod:number,penalty:number}} */
    const wt = this.system.attributes.woundThresholds;

    // Null if WT is not in use, or it is combined with Wounds & Vigor
    if (!usage || vigor) {
      wt.level = 0;
      wt.penaltyBase = 0;
      wt.penalty = 0;
      wt.mod = 0;
      return;
    }
    /** @type {{value:number,temp:number,max:number}} */
    const hp = this.system.attributes.hp,
      curHP = hp.value,
      tempHP = hp.temp ?? 0,
      maxHP = hp.max;

    let level = usage > 0 ? Math.clamp(4 - Math.ceil(((curHP + tempHP) / maxHP) * 4), 0, 3) : 0;
    if (Number.isNaN(level)) level = 0; // Division by 0 due to max HP on new actors.

    const wtMult = this.getWoundThresholdMultiplier({ healthConfig: hpActorConfig });
    const wtMod = wt.mod ?? 0;

    wt.level = level;
    wt.penaltyBase = level * wtMult; // To aid relevant formulas
    wt.penalty = level * wtMult + wtMod;

    const penalty = wt.penalty;
    // TODO: Convert to changes
    if (penalty === 0) {
      this.changes.delete("woundThreshold");
    }
    else {
      const changeFlatKeys = pf1.config.woundThresholdChangeTargets;
      for (const fk of changeFlatKeys) {
        if (fk === "cl") continue; // HACK: Handle CL change in spellbook update
        const flats = getChangeFlat(this, fk, "untyped", -penalty);
        for (const k of flats) {
          if (!k) continue;
          const curValue = foundry.utils.getProperty(this, k) ?? 0;
          foundry.utils.setProperty(this, k, curValue - penalty);
        }
      }

      // Soft add change for attacks
      const ch = new pf1.models.components.MetaChange({
        _id: "woundThreshold",
        formula: `-${penalty}`,
        flavor: pf1.config.woundThresholdConditions[wt.level],
        target: "attack",
        type: "untyped",
        value: -penalty,
      });
      this.changes.set(ch.id, ch);
    }
  }

  /* ----- Roll Handling ----- */

  /**
   * Roll a Skill Check
   *
   * @example
   * ```js
   * await actor.rollSkill("per", { skipDialog: true, bonus: "1d6", dice: "2d20kh" });
   * ```
   *
   * @todo Move most functionality to datamodels
   *
   * @param {string} skillId - The skill id (e.g. "per", "prf.prf1", or "crf.alchemy")
   * @param {pf1.documents.ActorRollOptions} [options={}] - Options which configure how the skill check is rolled
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollSkill(skillId, options = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    const skillIdParts = skillId.split(".");
    const mainSkillId = skillIdParts[0],
      subSkillId = skillIdParts.length > 1 ? skillIdParts.at(-1) : null;
    // Reconstruct skill ID to ensure it is valid for everything else.
    skillId = subSkillId ? `${mainSkillId}.${subSkillId}` : mainSkillId;

    const skl = this.getSkillInfo(skillId);
    const haveParentSkill = !!subSkillId;

    // Add context notes
    const rollData = this.getRollData();
    const notes = await this.getContextNotesParsed(`skill.${skillId}`, { rollData });
    if (haveParentSkill)
      notes.push(...(await this.getContextNotesParsed(`skill.${mainSkillId}`, { rollData, all: false })));

    // Add untrained note
    if (skl.rt && !skl.rank) {
      notes.push({ text: game.i18n.localize("PF1.Untrained") });
    }

    // Add parts
    const parts = [];

    // Ability damage and penalty
    // HACK: They're not part of the change system properly and are already applied to the ability score,
    // which causes problems here, so we add them only as notes.
    const details = this.getSourceDetails(`system.abilities.${skl.ability}.mod`);
    for (const { value, name } of details) {
      // TODO: Ability modifier should be restored so these can be set to correctly modify the roll
      // parts.push(`${value}[${name}]`);
      notes.push({ text: `${value} ${name}` });
    }

    // Add Wound Thresholds info
    if (rollData.attributes.woundThresholds?.penalty > 0) {
      const label = pf1.config.woundThresholdConditions[rollData.attributes.woundThresholds.level];
      notes.push({ text: label });
      parts.push(`- @attributes.woundThresholds.penalty[${label}]`);
    }

    // Get relevant conditions if any
    const conds = this._getContextConditions(`skill.${skillId}`);
    for (const cond of conds) notes.push({ text: cond.name });

    /** @type {pf1.dice.D20RollChatOptions["properties"]} */
    const properties = [];
    properties.push({ id: "generic", value: notes });

    const token = options.token ?? this.token;

    // Add metadata about the skill
    const metadata = { rank: skl.rank ?? 0 };
    if (pf1.config.movementSkills.has(skillId)) {
      const speeds = this.system.attributes?.speed ?? {};
      metadata.speed = { base: speeds.land?.total ?? 0 };
      const movement = pf1.config.movementSkillMap[skillId];
      if (movement) metadata.speed[movement] = speeds[movement]?.total ?? 0;
    }

    const rollOptions = {
      ...options,
      parts,
      rollData,
      flavor: game.i18n.format("PF1.Check", { type: skl.fullName }),
      chatTemplateData: { properties },
      properties,
      compendium: { entry: pf1.config.skills[skillId]?.journal ?? skl.journal, type: "JournalEntry" },
      subject: { skill: skillId },
      actions: skl.actions,
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
      messageData: {
        system: {
          subject: { skill: skillId },
          config: metadata,
        },
      },
    };

    if (Hooks.call("pf1PreActorRollSkill", this, rollOptions, skillId) === false) return;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    // Gather Skill Actions Context notes
    // If the dialog is skipped our source of truth is the given options not the formData
    const actionId = rollOptions.skipDialog ? options.action : rollOptions.formData?.action;
    if (actionId) {
      const action = pf1.registry.actions.skill.get(`${skillId}.${actionId}`);
      if (action) {
        properties.push({
          id: "action",
          value: await this.getContextNotesParsed(`skillAction.${skillId}.${actionId}`, { rollData }),
        });
      }
    }

    // Gather changes
    const skillDataPathPart = subSkillId ? `${mainSkillId}.subSkills.${subSkillId}` : mainSkillId;

    const validChanges = this.changes.filter((c) => {
      const targets = c.getTargets(this);
      return (
        targets.includes(`system.skills.${skillDataPathPart}.mod`)
        // Gather Skill Actions Changes
        || targets.includes(`system.skills.${skillId}.actions.${actionId}`)
      );
    });
    const changes = getHighestChanges(validChanges);

    // Add changes
    for (const c of changes) {
      if (!c.value) continue;
      // Hide complex change formulas in parenthesis.
      const label = pf1.utils.formula.safeFlair(c.flavor);
      if (typeof c.value === "string" && RollPF.parse(c.value).length > 1) {
        parts.push(`(${c.value})[${label}]`);
      }
      else {
        parts.push(`${c.value}[${label}]`);
      }
    }

    rollOptions.parts = parts;

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) Hooks.callAll("pf1ActorRollSkill", this, result.message, skillId);

    return result;
  }

  /**
   * Roll basic BAB check
   *
   * @todo Move most functionality to datamodels
   *
   * @category User
   * @param {pf1.documents.ActorRollOptions} [options] - Additional options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollBAB(options = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    /*
    // FIXME: This leaks information to players they shouldn't know about NPCs
    const parts = [];

    // Add changes
    const changes = pf1.utils.changes
      .getHighestChanges(this.changes.filter((c) => c.target === "bab" && c.operator !== "set" && c.value));

    for (const c of changes) {
      parts.push(`${c.value}[${pf1.utils.formula.safeFlair(c.flavor)}]`);
    }
    */
    // HACK: To deal with above
    const parts = [`${this.system.attributes.bab.total}[${game.i18n.localize("PF1.BAB.Abbr")}]`];

    const token = options.token ?? this.token;
    const rollOptions = {
      ...options,
      parts,
      subject: { core: "bab" },
      flavor: game.i18n.format("PF1.Check", { type: game.i18n.localize("PF1.BAB.Abbr") }),
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
    };

    if (Hooks.call("pf1PreActorRollBab", this, rollOptions) === false) return;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) Hooks.callAll("pf1ActorRollBab", this, result.message);

    return result;
  }

  /**
   * Roll a generic attack
   *
   * @example
   * Basic ranged attack
   * ```js
   * await actor.rollAttack({ ranged: true });
   * ```
   * Basic melee maneuver
   * ```js
   * await actor.rollAttack({ maneuver: true });
   * ```
   *
   * @category User
   * @param {pf1.documents.ActorRollOptions} [options={}] - Roll options
   * @param {boolean | string} [options.maneuver=false] - Whether this is weapon or maneuver check.
   * @param {boolean} [options.ranged=false] - Melee or ranged.
   * @param {boolean} [options.ability] - Attack ability. If not defined, appropriate one is chosen based on the ranged option. Set to null to disable.
   * @returns {ReturnType<pf1.documents.ItemPF["use"]>} The chat message if one was created, or its data if not. `void` if the roll was cancelled.
   */
  async rollAttack({ maneuver = false, ranged = false, ability, ...options } = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    if (maneuver && this.system.config?.noManeuvers) throw new Error("Manuevers are disabled for this actor.");

    let actionType;
    if (maneuver) {
      actionType = ranged ? "rcman" : "mcman";
    }
    else {
      actionType = ranged ? "rwak" : "mwak";
    }

    const atkData = {
      name: ranged ? game.i18n.localize("PF1.Ranged") : game.i18n.localize("PF1.Melee"),
      actionType,
    };

    // Alter attack ability
    let atkAbl;
    if (maneuver) atkAbl = this.system.attributes?.cmbAbility;
    else atkAbl = this.system.attributes?.attack?.[`${ranged ? "ranged" : "melee"}Ability`];

    if (ability === null) atkAbl = null;
    else atkAbl = ability || atkAbl;

    atkData.ability ??= {};
    atkData.ability.attack = atkAbl;

    // Alter activation type
    atkData.activation ??= {};
    atkData.activation.type = "attack";
    atkData.activation.unchained ??= {};
    atkData.activation.unchained.type = "attack";

    // deepClone to avoid dataModel taking ownership of the data
    let actions;

    // Any maneuver
    if (maneuver === true) {
      const parsedCombatManeuvers = pf1.registry.actions.maneuver.map((combatManeuver) => {
        return new pf1.models.components.Action({
          ...foundry.utils.deepClone(atkData),
          name: combatManeuver.name,
          img: combatManeuver.img,
          activation: combatManeuver.activation,
          maneuverType: combatManeuver._id,
        });
      });
      const collator = pf1.utils.i18n.sortCollator;
      parsedCombatManeuvers.sort((a, b) => collator.compare(a.name, b.name));

      actions = [
        new pf1.models.components.Action({
          ...foundry.utils.deepClone(atkData),
          name: game.i18n.localize("PF1.Undefined"),
        }),
        ...parsedCombatManeuvers,
      ];
    }
    // Specific maneuver
    else if (pf1.registry.actions.maneuver.has(maneuver)) {
      const maneuverEntry = pf1.registry.actions.maneuver.get(maneuver);

      actions = [
        new pf1.models.components.Action({
          ...foundry.utils.deepClone(atkData),
          name: maneuverEntry.name,
          img: maneuverEntry.img,
          activation: maneuverEntry.activation,
          maneuverType: maneuver,
        }),
      ];
    }
    // Regular attack
    else {
      actions = [new pf1.models.components.Action(foundry.utils.deepClone(atkData))];
    }

    // Generate temporary item
    /** @type {pf1.documents.ItemPF<pf1.models.item.AttackModel>} */
    const atk = new Item.implementation(
      {
        type: "attack",
        name: maneuver ? game.i18n.localize("PF1.CMB.Abbr") : game.i18n.localize("TYPES.Item.weapon"),
        system: {
          actions: actions.map((a) => a.toObject()),
        },
      },
      { parent: this },
    );

    return atk.use(options);
  }

  /**
   * Roll a Caster Level check using a particular spellbook of this actor
   *
   * @example
   * Roll caster level check for primary spellbook.
   * ```js
   * await actor.rollCL("primary");
   * ```
   *
   * @todo Move most functionality to datamodels
   *
   * @category User
   * @param {string} bookId Spellbook identifier
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollCL(bookId, options = {}) {
    const spellbook = this.system.spells[bookId];
    const rollData = options.rollData ?? this.getRollData();
    rollData.cl = spellbook.cl.total;

    // Set up roll parts
    const parts = [];

    const sources = this.getSourceDetails(`system.spells.${bookId}.cl.total`);

    for (const src of sources) {
      const label = pf1.utils.formula.safeFlair(src.name);
      if (src.id === "woundThreshold") {
        // Adjust WT part to how much WT actually adjusted CL, to account for minimum CL
        const wt = spellbook.cl.woundPenalty || 0;
        if (wt) parts.push(`${wt}[${label}]`);
        continue;
      }
      parts.push(`${src.value}[${label}]`);
    }

    // Add contextual caster level string
    const notes = await this.getContextNotesParsed(`spell.cl.${bookId}`, { rollData });

    // Wound Threshold penalty
    const wT = this.getWoundThresholdData();
    if (wT.valid) notes.push({ text: pf1.config.woundThresholdConditions[wT.level] });

    const properties = [];
    if (notes.length) properties.push({ id: "generic", value: notes });

    const token = options.token ?? this.token;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      subject: { core: "cl", spellbook: bookId },
      flavor: game.i18n.localize("PF1.CasterLevel.Check"),
      chatTemplateData: { properties },
      properties,
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
    };

    if (Hooks.call("pf1PreActorRollCl", this, rollOptions, bookId) === false) return;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) Hooks.callAll("pf1ActorRollCl", this, result.message, bookId);

    return result;
  }

  /**
   * Roll a concentration check using a particular spellbook of this actor
   *
   * @todo
   * - Add support for concentration check type, e.g. defensive casting
   * - Move most functionality to data models
   *
   * @category User
   * @param {string} bookId Spellbook identifier
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollConcentration(bookId, options = {}) {
    const spellbook = this.system.spells[bookId];
    const rollData = options.rollData ?? this.getRollData();
    rollData.cl = spellbook.cl.total;
    rollData.mod = this.system.abilities[spellbook.ability]?.mod ?? 0;
    rollData.sl = options?.sl ?? options.item?.spellLevel;
    rollData.damage = options?.damage ?? 0;

    if (
      Hooks.call("actorRoll", "pf1PreActorRollConcentration", undefined, this, "concentration", bookId, options)
      === false
    )
      return;

    // Set up roll parts
    const parts = [];

    const describePart = (value, label) => parts.push(`${value}[${pf1.utils.formula.safeFlair(label)}]`);
    const srcDetails = (/** @type {SourceInfo[]} */ s) => {
      for (const d of s) describePart(d.value, d.name);
    };
    srcDetails(this.getSourceDetails(`system.spells.${bookId}.concentration.total`));

    // Add contextual concentration string
    const notes = await this.getContextNotesParsed(`spell.concentration.${bookId}`, { rollData });

    // Wound Threshold penalty
    const wT = this.getWoundThresholdData();
    if (wT.valid) notes.push({ text: game.i18n.localize(pf1.config.woundThresholdConditions[wT.level]) });
    // TODO: Make the penalty show separate of the CL.total.

    const properties = [];
    properties.push({ id: "generic", value: notes });

    const token = options.token ?? this.token;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      subject: { core: "concentration", spellbook: bookId },
      flavor: game.i18n.localize("PF1.Concentration.Check.Label"),
      chatTemplateData: { properties },
      properties,
      actions: pf1.registry.actions.concentration.contents,
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
    };

    if (Hooks.call("pf1PreActorRollConcentration", this, rollOptions, bookId) === false) return;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;

      if (formData.action) {
        // Action Changes
        srcDetails(this.getSourceDetails(`system.magic.concentration.${formData.action}`));

        // Action Context Notes
        properties.push({
          id: "action",
          value: await this.getContextNotesParsed(`concentration.action.${formData.action}`, {
            rollData,
          }),
        });
      }
    }

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) Hooks.callAll("pf1ActorRollConcentration", this, result.message, bookId);

    return result;
  }

  /**
   * Roll Initiative
   *
   * Roll initiative for one or multiple Combatants associated with this actor.
   *
   * If no combat exists, GM rolling initiative causes combat instance to be created.
   *
   * If viewing a full Actor document, all Tokens which map to that actor will be targeted for initiative rolls.
   * If viewing a synthetic Token actor, only that particular Token will be targeted for an initiative roll.
   *
   * @see {@link pf1.documents.CombatPF#rollInitiative}
   * @example
   * ```js
   * await actor.rollInitiative({ dice: "2d20kh", skipDialog: true });
   * ```
   *
   * @category User
   * @param {object} [options={}] Options which configure how initiative is rolled
   * @param {string | null} [options.dice=null] - Formula override for dice to roll
   * @param {string | null} [options.bonus=null] - Formula for bonus to initiative
   * @param {pf1.documents.CombatantPF} [options.combatant=null] - Roll initiative for specific combatant.
   * @param {boolean} [options.skipDialog] - Skip roll dialog
   * @param {string} [options.rollMode] - Roll mode override
   * @param {boolean} [options.updateCombat] - Update combat and/or combatant automatically. Setting this false disables also createCombatants.
   * @param {boolean} [options.createCombatants=true] - Create Combatant entries for tokens associated with this actor if none exist.
   * @param {boolean} [options.rerollInitiative=false] - Reroll initiative for existing Combatants
   * @param {TokenDocumentPF} [options.token=this.token] - For which token this initiative roll is for
   * @param {Event} [options.event] - Triggering event
   * @returns {Promise<InitiativeResult | null>} - Null if rolling was cancelled.
   */
  async rollInitiative(options = {}) {
    options.token ||= this.token;

    options.skipDialog ??= game.settings.get("pf1", "skipRollDialogs");
    if (options.event?.shiftKey) options.skipDialog = !options.skipDialog;

    options.tiebreaker ??= game.settings.get("pf1", "initiativeTiebreaker");

    const { token = null, rerollInitiative = false, updateCombat = true } = options;

    let { combatant, createCombatants = false } = options;
    if (updateCombat === false) {
      createCombatants = false;
    }

    // Obtain (or create) a combat encounter
    /** @type {pf1.documents.CombatPF} */
    let combat = combatant?.combat ?? game.combat;
    if (!combat) {
      if (game.user.isGM && updateCombat) {
        const cls = getDocumentClass("Combat");
        combat = await cls.create({ scene: canvas.scene?.id, active: true });
      }
      else {
        ui.notifications.warn("COMBAT.NoneActive", { localize: true });
        return null;
      }
    }

    // Fetch existing combatant
    if (!combatant) {
      const combatant_ = this.getCombatants(combat).find((c) => {
        if (token && c.token !== token) return false;
        return rerollInitiative || c.initiative === null;
      });
      combatant = combatant_;
    }

    // Create new combatants
    if (!combatant && createCombatants) {
      const scene = game.scenes.viewed;

      let tokens = [];
      if (token) tokens = [token];
      else if (scene) tokens = this.getDependentTokens({ scenes: [scene] });

      const toCreate = [];
      if (tokens.length) {
        for (const t of tokens) {
          if (t.inCombat) continue;
          toCreate.push({ actorId: this.id, sceneId: scene?.id, tokenId: t.id, hidden: t.hidden });
        }
      }
      // No tokens (on scene or explicitly defined)
      else {
        toCreate.push({ actorId: this.id, sceneId: scene?.id, hidden: false });
      }

      if (toCreate.length) {
        await combat.createEmbeddedDocuments("Combatant", toCreate);
      }
    }

    // No combatants. Possibly from reroll being disabled.
    if (!combatant) {
      ui.notifications.warn("PF1.Error.NoInitOnDuplicateCombatant", { localize: true });
      // TODO: Better erroring
      return { error: pf1.const.COMBAT_ERRORS.NO_COMBATANT };
    }

    const parts = [];

    const initOptions = this.getInitiativeOptions();
    if (initOptions.check === false) {
      options.dice = "10";
    }

    const rollData = this.getRollData();
    const properties = [];

    const notes = await this.getContextNotesParsed("init");
    if (notes.length > 0) {
      properties.push({ id: "generic", value: notes });
    }

    const rollOptions = {
      d20: options.dice,
      ...options,
      parts,
      rollData,
      subject: { core: "init" },
      flavor: game.i18n.localize("PF1.Initiative.Label"),
      chatTemplateData: { properties },
      properties,
      speaker: ChatMessage.implementation.getSpeaker({
        actor: this,
        token,
        alias: combatant?.name, // Combatant name can differ from token name, so alias is needed here
      }),
      messageData: {
        flags: {
          // Mimic core Foundry data
          core: { initiativeRoll: true },
        },
      },
    };

    if (Hooks.call("pf1PreActorRollInitiative", this, rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        noDC: true,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
        classes: ["roll-initiative"],
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    /*
    const template = "systems/pf1/templates/chat/roll-dialog.hbs";
    const dialogData = { d20, check, bonus, rollMode, rollModes: CONFIG.Dice.rollModes };

    // Show dialog
    // TODO: Use D20RollPF's prompt instead
    return foundry.applications.api.DialogV2.wait({
      window: {
        icon: "fa-solid fa-dice-d20",
        title:
          (name ? name + " – " : "") +
          game.i18n.format("PF1.Check", { type: game.i18n.localize("PF1.Initiative.Label") }),
      },
      position: { width: 420 },
      content: await foundry.applications.handlebars.renderTemplate(template, dialogData),
      buttons: [
        {
          action: "roll",
          default: true,
          icon: "fa-solid fa-dice-d20",
          label: game.i18n.localize("PF1.Roll.Label"),
          callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object,
        },
      ],
      close: () => null,
      classes: ["pf1", "roll-prompt", "roll-initiative"],
      subject: { core: "init" },
    });
    */

    const validChanges = this.changes.filter((c) => c.isActive && c.target === "init");
    const changes = getHighestChanges(validChanges);

    // Add changes
    for (const c of changes) {
      if (!c.value) continue;
      // Hide complex change formulas in parenthesis.
      const label = pf1.utils.formula.safeFlair(c.flavor);
      if (typeof c.value === "string" && RollPF.parse(c.value).length > 1) {
        parts.push(`(${c.value})[${label}]`);
      }
      else {
        parts.push(`${c.value}[${label}]`);
      }
    }

    if (options.tiebreaker) {
      // BUG: The tiebreaker is not reflective of additional modifiers. Not a true problem.
      parts.push(`(@attributes.init.total / 100)[${game.i18n.localize("PF1.Tiebreaker")}]`);
    }

    // TODO: Issue#4972 - d20roll return value
    const rollResult = await pf1.dice.d20Roll(rollOptions);
    if (!rollResult) return null; // Cancelled

    const { message, roll } = rollResult;

    const result = {
      combatant,
      token,
      message,
      roll,
    };

    Hooks.callAll("pf1.roll.initiative", this, result);

    if (updateCombat) {
      if (combatant.initiative !== null || rerollInitiative) {
        combatant.update({ initiative: roll.total });
      }
    }

    return result;
  }

  /**
   * Roll a specific saving throw
   *
   * @example
   * ```js
   * await actor.rollSavingThrow("ref", { skipDialog: true, dice: "2d20kh", bonus: "4" });
   * ```
   *
   * @deprecated - In favor of `actor.system.rollSave()`.
   * @category Deprecated
   * @param {SaveId} saveId Identifier for saving throw type.
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options.
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollSavingThrow(saveId, options = {}) {
    return this.system.rollSave(saveId, options);
  }

  /**
   * Roll an Ability Test
   * Prompt the user for input regarding Advantage/Disadvantage and any Situational Bonus
   *
   * @example
   * ```js
   * await actor.rollAbilityTest("str");
   * ```
   *
   * @category User
   * @param {AbilityId} abilityId - The ability ID (e.g. "str")
   * @param {pf1.documents.ActorRollOptions} [options={}] - Additional options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollAbilityTest(abilityId, options = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    // Add contextual notes
    const rollData = options.rollData || this.getRollData();
    const notes = await this.getContextNotesParsed(`abilityChecks.${abilityId}`, { rollData });

    const label = pf1.config.abilities[abilityId] ?? abilityId;

    const parts = [`@abilities.${abilityId}.mod[${label}]`];

    // HACK: They're not part of the change system properly and are already applied to the ability score,
    // which causes problems here, so we add them only as notes.
    const details = this.getSourceDetails(`system.abilities.${abilityId}.mod`);
    for (const { value, name } of details) {
      // TODO: Ability modifier should be restored so these can be set to correctly modify the roll
      // parts.push(`${value}[${name}]`);
      notes.push({ text: `${value} ${name}` });
    }

    // Add negative levels
    if (this.system.attributes.energyDrain) {
      const label = game.i18n.localize("PF1.NegativeLevels");
      parts.push(`-@attributes.energyDrain[${label}]`);
    }

    // Wound Threshold penalty
    if (rollData.attributes.woundThresholds.penalty > 0) {
      const label = pf1.config.woundThresholdConditions[rollData.attributes.woundThresholds.level];
      notes.push({ text: label });
      parts.push(`-@attributes.woundThresholds.penalty[${label}]`);
    }

    /** @type {pf1.dice.D20RollChatOptions["properties"]} */
    const properties = [];
    properties.push({ id: "generic", value: notes });

    const token = options.token ?? this.token;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      flavor: game.i18n.format("PF1.Check", { type: label }),
      subject: { ability: abilityId },
      chatTemplateData: { properties },
      properties,
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
      actions: Object.values(pf1.registry.actions.ability.getAbility(abilityId)),
      action: options.action,
    };

    if (Hooks.call("pf1PreActorRollAbility", this, rollOptions, abilityId) === false) return;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    // If the dialog is skipped our source of truth is the given options not the formData
    const actionId = rollOptions.skipDialog ? options.action : rollOptions.formData?.action;

    // Gather Skill Actions Context notes
    properties.push({
      id: "action",
      value: await this.getContextNotesParsed(`abilityAction.${abilityId}.${actionId}`, { rollData }),
    });

    // Gather changes
    const changes = getHighestChanges(
      this.changes.filter((c) => {
        const cf = c.getTargets(this);

        return (
          cf.includes(`system.abilities.${abilityId}.checkMod`)
          || cf.includes(`system.abilities.${abilityId}.${actionId}`)
        );
      }),
    );

    // Add changes
    for (const c of changes) {
      if (!c.value) continue;
      // Hide complex change formulas in parenthesis.
      const label = pf1.utils.formula.safeFlair(c.flavor);
      if (typeof c.value === "string" && RollPF.parse(c.value).length > 1) {
        parts.push(`(${c.value})[${label}]`);
      }
      else {
        parts.push(`${c.value}[${label}]`);
      }
    }

    rollOptions.parts = parts;

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) Hooks.callAll("pf1ActorRollAbility", this, result.message, abilityId);

    return result;
  }

  /* ----- INTERNAL ----- */

  /**
   * @internal
   * @category Internal
   * @returns {object}
   */
  _getEquipmentEffects() {
    // ACP to attack penalty from lacking proficiency. Stacks infinitely.
    let attackACPPenalty = 0;
    const attackACPPenaltySources = [];

    const acp = {
      armor: { value: 0, item: null, broken: false },
      shield: { value: 0, item: null, broken: false },
    };
    const broken = {
      armor: { value: 0, item: null },
      shield: { value: 0, item: null },
    };
    const maxDex = {
      armor: { value: Infinity, item: null },
      shield: { value: Infinity, item: null },
    };

    const equipment = this.itemTypes.equipment;
    for (const item of equipment) {
      if (!item.system.equipped) continue;

      let eqType = item.subType;
      // TODO: Query item datamodel instead of making assumptions about its data format
      const isShieldOrArmor = item.system.isArmor;
      // Cast anything else to armor
      if (!isShieldOrArmor) eqType = "armor";

      let itemACP = item.system.armor?.acp ?? 0;
      if (item.system.masterwork === true && isShieldOrArmor) itemACP = Math.max(0, itemACP - 1);

      itemACP = Math.max(0, itemACP + (this.system.attributes?.acp?.[`${eqType}Bonus`] ?? 0));

      const _acp = acp[eqType];
      if (itemACP > _acp.value) {
        _acp.value = itemACP;
        _acp.item = item;
        _acp.broken = item.system.isBroken ?? false;
      }

      try {
        if (!item.system.getProficiency(false)) {
          attackACPPenalty += itemACP;
          attackACPPenaltySources.push({ value: itemACP, item });
        }
      }
      catch {
        /* item does not support proficiency */
      }

      const mDex = item.system.armor.dex;
      if (Number.isFinite(mDex)) {
        const mod = this.system.attributes?.mDex?.[`${eqType}Bonus`] ?? 0;
        const itemMDex = mDex + mod;
        const _maxDex = maxDex[eqType];
        if (itemMDex < _maxDex.value) {
          _maxDex.value = itemMDex;
          _maxDex.item = item;
        }
      }
    }

    const brokenArmor = acp.armor.broken ? acp.armor.value : 0;
    const brokenShield = acp.shield.broken ? acp.shield.value : 0;

    // Return result
    const totalACP = acp.armor.value + acp.shield.value;
    const result = {
      acp: {
        total: totalACP,
        attack: {
          total: attackACPPenalty,
          sources: attackACPPenaltySources,
        },
        skill: totalACP + brokenArmor + brokenShield,
        ...acp,
      },
      maxDex: {
        ...maxDex,
        total: null,
      },
    };

    if (Number.isFinite(maxDex.armor.value) || Number.isFinite(maxDex.shield.value))
      result.maxDex.total = Math.min(maxDex.armor.value, maxDex.shield.value);

    return result;
  }

  /**
   * @internal
   * @category Internal
   * @param {pf1.documents.ItemPF[]} items - Item documents to clean links to.
   * @returns {Promise<Document[]>} - Updated documents
   */
  async _cleanItemLinksTo(items) {
    const updates = [];
    // Clean up references to this item
    for (const deleted of items) {
      const uuid = deleted.getRelativeUUID(this);
      for (const item of this.items) {
        const updateData = await item.removeItemLink(uuid, { commit: false });
        if (updateData) {
          updateData._id = item.id;
          updates.push(updateData);
        }
      }
    }

    if (updates.length) {
      return this.updateEmbeddedDocuments("Item", updates);
    }
  }

  /**
   * Synchronize actor and token vision
   *
   * @internal
   * @category Internal
   * @param {boolean} initializeVision - Initialize vision
   * @param {boolean} refreshLighting - Refresh lightning
   */
  _updateVision(initializeVision = false, refreshLighting = false) {
    if (!this.testUserPermission(game.user, "OBSERVER")) return;

    const visionUpdate = {
      refreshLighting: true,
      refreshVision: true,
    };

    const scene = game.scenes.viewed;
    if (!scene) return;

    /** @type {TokenDocumentPF[]} */
    let tokens = this.getDependentTokens({ scenes: [scene] }).filter((t) => t.sight.enabled);
    const needSelection = game.settings.get("pf1", "lowLightVisionMode");
    if (needSelection) tokens = tokens.filter((t) => t.object?.controlled ?? false);

    // Skip refresh if no tokens with vision present on scene
    if (tokens.length === 0) return;

    // Ensure vision immediately updates
    if (initializeVision) {
      for (const token of tokens) {
        token._syncSenses();

        // The following ensures darkvision and similar change takes effect immediately instead of after token update (e.g. move)
        token.object.initializeVisionSource();
      }
      visionUpdate.initializeVision = true;

      // Re-init light sources in case LLV was toggled
      pf1.canvas.lowLightVision.debouncedLightSourceReInit();
    }

    // Ensure LLV functions correctly
    if (refreshLighting) {
      visionUpdate.initializeLighting = true;
    }

    canvas.perception.update(visionUpdate);
  }

  /**
   * Resize token sizes based on actor size.
   *
   * Ignores tokens with static size set.
   *
   * @todo Add option to update token size on all scenes.
   *
   * @internal
   * @throws {Error} - On invalid parameters
   * @returns {Promise<pf1.documents.TokenDocumentPF[] | null>} - Updated token documents, or null if no update was performed.
   */
  async _updateTokenSize() {
    const scene = canvas.scene;
    if (!scene) return null;

    const size = this.system.getTokenSize?.();
    if (!size) return null;

    // Get relevant tokens
    const tokens = this.getDependentTokens({ scenes: [scene] }).filter((token) => !token.getFlag("pf1", "staticSize"));
    if (!tokens.length) return null;

    const { scaleX, scaleY } = this.prototypeToken?.texture ?? {};

    const updates = tokens.map((t) => ({
      _id: t.id,
      width: size.w,
      height: size.h,
      texture: {
        scaleX: size.scale * (scaleX || 1),
        scaleY: size.scale * (scaleY || 1),
      },
    }));

    return TokenDocument.implementation.updateDocuments(updates, { parent: scene });
  }

  /* ----- !!! DEPRECATIONS !!! ----- */

  /**
   * All items this actor is holding in containers.
   *
   * @deprecated - In favor of `items.filter(i => i.inContainer)`.
   * @internal
   * @category Deprecated
   * @type {pf1.documents.ItemPF<pf1.models.item.ContainerModel>[]}
   */
  get containerItems() {
    foundry.utils.logCompatibilityWarning(
      "Actor#containerItems is deprecated in favor of actor.items.filter(i => i.inContainer)",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    return this.items.filter((i) => i.inContainer);
  }

  /**
   * Helper function for actor energy resistance and damage reduction feedback.
   *
   * @deprecated - Use {@link pf1.utils.internal.parseResistances} instead. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @param {"dr" | "eres"} resistanceType Value to check resistances for.
   * @returns {Record<string,string>} Entry to label mapping of resistances or reductions.
   */
  parseResistances(resistanceType) {
    foundry.utils.logCompatibilityWarning(
      "ActorPF#parseResistances() is deprecated in favor of pf1.utils.internal.parseResistances()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    const res = this.system.traits?.[resistanceType];
    const parsed = pf1.utils.internal.parseResistances(res, resistanceType);

    const result = {};
    let counter = 0;
    for (const entry of parsed) {
      result[String(++counter)] = entry;
    }

    return result;
  }

  /**
   * Parse resistance entry
   *
   * Primarily called from {@link parseResistances}
   *
   * @deprecated - In favor of {@link pf1.utils.internal.parseResistances()}. Will be removed with PF1 vNEXT+1.
   * @internal
   * @category Deprecated
   * @param {object | string} entry
   * @param {"dr" | "er"} [resistanceType]
   * @returns {ParsedResistanceEntry}
   */
  _parseResistanceEntry(entry, resistanceType = "dr") {
    foundry.utils.logCompatibilityWarning(
      "ActorPF#_parseResistanceEntry() is deprecated in favor of pf1.utils.internal.parseResistances()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    const [result] = pf1.utils.internal.parseResistances([entry], resistanceType);
    return result;
  }

  /**
   * @deprecated - Use {@link pf1.models.actor.TrapModel#getPerceptionModifier()} instead. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.actor.TrapModel["getPerceptionModifier"]>}
   */
  getPerceptionModifier() {
    foundry.utils.logCompatibilityWarning(
      "ActorTrapPF#getPerceptionModifier() is deprecated in favor of TrapModel#getPerceptionModifier()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return this.system.getPerceptionModifier();
  }

  /**
   * @deprecated - Use {@link pf1.models.actor.TrapModel#rollPerception()} instead. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @param options
   * @returns {ReturnType<pf1.models.actor.TrapModel["rollPerception"]>}
   */
  async rollPerception(options = {}) {
    foundry.utils.logCompatibilityWarning(
      "ActorTrapPF#rollPerception() is deprecated in favor of TrapModel#rollPerception()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return this.system.rollPerception(options);
  }

  /**
   * @deprecated - Use {@link pf1.models.actor.HauntModel#auraStrength} instead. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.actor.HauntModel["auraStrength"]>}
   */
  get auraStrength() {
    foundry.utils.logCompatibilityWarning(
      "ActorHauntPF#auraStrength is deprecated in favor of HauntModel#auraStrength",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return this.system.auraStrength || 0;
  }

  /**
   * Amount of experience required to gain next level at specific character level.
   *
   * @example
   * ```js
   * getLevelExp(1); // -> 3000, the XP needed for level 2
   * ```
   *
   * @deprecated - Use `actor.system.getLevelExp()`  instead. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @param {number} level - Desired level to level-up.
   * @param {object} [options] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @throws {Error} - If invalid level is provided.
   * @returns {number} - The XP required for next level.
   */
  getLevelExp(level, options) {
    foundry.utils.logCompatibilityWarning(
      "ActorCharacterPF#getLevelExp() is deprecated in favor of actor.system.getLevelExp()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return this.system.getLevelExp(level, options);
  }

  /**
   * Calculate current carry capacity limits.
   *
   * @deprecated - Use `actor.system.getCarryCapacity()` instead.
   * @category Deprecated
   * @returns {{light:number,medium:number,heavy:number}} - Capacity info
   */
  getCarryCapacity() {
    return this.system.getCarryCapacity?.();
  }

  /**
   * Change target paths for spellbooks on the actor.
   *
   * @todo Move to base character model
   *
   * @deprecated - Should be moved to actor model.
   * @internal
   * @category Deprecated
   * @type {Array<string>}
   */
  get _spellbookTargets() {
    const spellTargets = [];
    // Add caster level and concentration to targets
    for (const bookId of Object.keys(this._source.system.spells ?? {})) {
      spellTargets.push(`cl.book.${bookId}`, `concentration.book.${bookId}`, `asf.${bookId}`);
    }
    return spellTargets;
  }

  /**
   * Return increased amount of spell slots by ability score modifier.
   *
   * @example
   * ```js
   * pf1.documents.ActorPF.getSpellSlotIncrease(2, 1); // => 1
   * pf1.documents.ActorPF.getSpellSlotIncrease(6, 1); // => 2
   * pf1.documents.ActorPF.getSpellSlotIncrease(6, 7); // => 0
   * ```
   *
   * @deprecated - Use {@link pf1.models.actor.components.SpellbookModel.getAbilitySlotMod()} instead. Will be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @param {number} mod - The associated ability modifier.
   * @param {number} level - Spell level.
   * @returns {number} Amount of spell levels to increase.
   */
  static getSpellSlotIncrease(mod, level) {
    foundry.utils.logCompatibilityWarning(
      "ActorPF.getSpellSlotIncrease() is deprecated in favor of pf1.models.actor.components.SpellbookModel.getAbilitySlotMod()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    return pf1.models.actor.components.SpellbookModel.getAbilitySlotMod(mod, level);
  }

  /* ----- MUST REFACTOR: This category must not survive to release  ----- */

  /**
   * Computes armor penalties for this actor.
   *
   * @todo Move to base character model
   *
   * @internal
   * @category REFACTOR ME
   * @returns {MobilityPenaltyResult} The resulting penalties from armor.
   */
  _applyArmorPenalties() {
    const result = this._getEquipmentEffects();

    this.system.attributes.acp.gear = result.acp.total;
    this.system.attributes.acp.attackPenalty = result.acp.attack.total;

    return result;
  }

  /**
   * Enable and configure a new spellbook.
   *
   * @example
   * Create spellbook for inquisitor
   * ```js
   * actor.createSpellbook({
   *   type: "spontaneous",
   *   progression: "med",
   *   ability: "wis",
   *   spells: "divine",
   *   class: "inquisitor",
   *   cantrips: true,
   *   domain: 0
   * });
   * ```
   *
   * @todo Move to base character model
   *
   * @deprecated - Will be moved to actor model.
   * @category Deprecated
   * @param {object} [casting] - Book casting configuration
   * @param {"prepared" | "spontaneous" | "hybrid"} [casting.type="prepared"] - Spellbook type
   * @param {"high" | "med" | "low"} [casting.progression="high"] - Casting progression type
   * @param {string} [casting.ability="int"] - Spellcasting ability score ID
   * @param {"arcane" | "divine" | "psychic" | "alchemy"} [casting.spells="arcane"] - Spell/spellcasting type
   * @param {string} [casting.class="_hd"] - Class tag
   * @param {boolean} [casting.cantrips=true] - Has cantrips?
   * @param {number} [casting.domain=1] - Domain/School slots
   * @param {number} [casting.offset] - Level offset
   * @param {object} [options] - Additional options
   * @param {boolean} [options.commit=true] - Commit modifications. If false, update data is returned instead of committing.
   * @returns {Promise<this>} - Promise to updated document
   */
  createSpellbook(casting = {}, { commit = true } = {}) {
    const books = this.system.spells ?? {};

    const oldBook = casting.class
      ? Object.entries(books).find(([_, book]) => !!book.class && book.class === casting.class)
      : null;

    let [bookId, book] = oldBook ?? [];

    if (book) {
      // Reuse old book
      return void ui.notifications.warn("PF1.Error.SpellbookExists", { format: { boook: bookId } });
    }

    // Clone to avoid mutation of source data
    casting = foundry.utils.deepClone(casting);

    // Add defaults when unconfigured
    // `class` causes problems if destructured, hence why it is here.
    casting.type ??= "prepared";
    casting.class ??= "_hd";
    casting.progression ??= "high";
    casting.spells ??= "arcane";
    casting.ability ??= "int";
    casting.cantrips ??= true;
    casting.domain ??= 1;
    casting.offset ??= 0;
    if (casting.offset !== 0) casting.offset = String(casting.offset);

    // Determine new book ID
    let newId = casting.class;
    if (newId === "_hd") newId = "sl"; // Transition _hd to sl

    let i = 2;
    while (newId in books) {
      // Invent new ID
      newId = `${casting.class}${i++}`;
    }
    bookId = newId;

    const updateData = {
      [`system.spells.==${bookId}`]: {
        kind: casting.spells,
        class: casting.class,
        mode: casting.type,
        casterType: casting.progression,
        ability: casting.ability,
        asf: casting.spells === "arcane",
        hasCantrips: casting.cantrips,
        domainSlotValue: casting.domain,
        "cl.formula": casting.offset ? String(casting.offset) : "",
      },
    };

    if (commit) return this.update(updateData);
    else return updateData;
  }

  /**
   * Retrieve information about a skill.
   *
   * @example
   * ```js
   * actor.getSkillInfo("per"); // Perception skill info
   * actor.getSkillInfo("crf.alchemy"); // Craft (Alchemy) subskill info
   * ```
   *
   * @todo Move most functionality to base character model
   *
   * @param {string} skillId - Skill ID
   * @param {object} [options] - Additional options
   * @param {{skills: Record<string, SkillData>}} [options.rollData] - Roll data instance to use.
   * @returns {SkillInfo | null} - Skill information or null if the skill was not found
   */
  getSkillInfo(skillId, { rollData } = {}) {
    const skillIdParts = skillId.split(".");
    // @deprecated Remove .subSkills middle part
    if (skillIdParts.length > 2) {
      const [removed] = skillIdParts.splice(1, 1);
      if (removed === "subSkills" && skillIdParts.length === 2) {
        foundry.utils.logCompatibilityWarning(
          `Skill ID "${skillId}" is deprecated in favor of "${skillIdParts.join(".")}"`,
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
      }
      else {
        throw new Error(`Invalid skill ID "${skillId}"`);
      }
    }

    const mainSkillId = skillIdParts.shift(),
      subSkillId = skillIdParts.pop(),
      isSubSkill = !!subSkillId;

    // Reconstruct skillId with new shorter version to ensure format
    skillId = [mainSkillId, subSkillId].filterJoin(".");

    rollData ??= this.getRollData();
    const parentSkill = isSubSkill ? this.getSkillInfo(mainSkillId, { rollData }) : null;

    /** @type {SkillInfo} */
    const skill = subSkillId
      ? parentSkill.subSkills?.[subSkillId]
      : foundry.utils.deepClone(rollData.skills[mainSkillId]);

    if (!skill) return null;

    const sklConfig = pf1.config.skills[mainSkillId];

    skill.journal ||= sklConfig?.journal;
    skill.name ||= sklConfig?.label || skillId;
    skill.id = skillId;

    if (isSubSkill) {
      skill.fullName = `${parentSkill.name} (${skill.name})`;
      skill.parentSkill = parentSkill;
    }
    else {
      skill.fullName = skill.name;
    }

    skill.actions = Object.values(pf1.registry.actions.skill.getSkill(skillId));

    return skill;
  }

  /**
   * Restore spellbook used slots and spellpoints.
   *
   * @deprecated - Will be moved to character model.
   * @category Deprecated
   * @param {object} [options] Additional options
   * @param {boolean} [options.commit=true] If false, return update data object instead of directly updating the actor.
   * @param {object} [options.rollData] Roll data
   * @returns {Promise<ReturnType<typeof this.update> | object | void>} Result of update or the update data.
   */
  async resetSpellbookUsage({ commit = true, rollData } = {}) {
    if (!this.system.spells) return;

    const updateData = {};

    rollData ??= this.getRollData();

    // Update spellbooks
    for (const [bookId, spellbook] of Object.entries(this.system.spells)) {
      // Restore spellbooks using spell points
      if (spellbook.spellPoints.useSystem) {
        // Try to roll restoreFormula, fall back to restoring max spell points
        let restorePoints = spellbook.spellPoints.max;
        if (spellbook.spellPoints.restoreFormula) {
          const restoreRoll = await RollPF.safeRoll(
            spellbook.spellPoints.restoreFormula,
            rollData,
            undefined,
            undefined,
            { allowInteractive: false },
          );
          if (restoreRoll.err) console.error(restoreRoll.err, spellbook.spellPoints.restoreFormula);
          else restorePoints = Math.min(spellbook.spellPoints.value + restoreRoll.total, spellbook.spellPoints.max);
        }
        updateData[`system.spells.${bookId}.spellPoints.value`] = restorePoints;
      }
      // Restore spell slots
      else {
        for (let level = 0; level < 10; level++) {
          let max = spellbook.levels[level]?.max ?? 0;
          if (!Number.isFinite(max)) max = null;
          updateData[`system.spells.${bookId}.levels.${level}.value`] = max;
        }
      }
    }

    if (commit) return this.update(updateData);
    return updateData;
  }

  /**
   * @todo Move most functionality to data models
   *
   * @deprecated - Will be moved to actor model.
   * @protected
   * @category Deprecated
   * @param {object} [options] Additional options
   * @param {boolean} [options.damageResistances=true] If false, damage resistances (DR, ER) are omitted.
   * @param {boolean} [options.damageVulnerabilities=true] If false, damage vulnerabilities are omitted.
   * @returns {Array<*>} - Header data
   */
  getDefenseHeaders({ damageResistances = true, damageVulnerabilities = true } = {}) {
    const system = this.system;
    const headers = [];

    const reSplit = pf1.const.re.traitSeparator;
    const misc = [];

    if (damageResistances) {
      // Damage reduction
      if (system.traits.dr.length) {
        headers.push({
          header: game.i18n.localize("PF1.DamRed"),
          value: system.traits.dr.split(reSplit).map((text) => ({ text })),
        });
      }
      // Energy resistance
      if (system.traits.eres.length) {
        headers.push({
          header: game.i18n.localize("PF1.EnRes"),
          value: system.traits.eres.split(reSplit).map((text) => ({ text })),
        });
      }
    }
    if (damageVulnerabilities) {
      // Damage vulnerabilities
      if (system.traits.dv.total.size) {
        const value = system.traits.dv.names.map((text) => ({ text }));
        headers.push({ header: game.i18n.localize("PF1.DamVuln"), value });
      }
    }
    // Condition resistance
    if (system.traits.cres?.length) {
      headers.push({
        header: game.i18n.localize("PF1.ConRes"),
        value: system.traits.cres.split(reSplit).map((text) => ({ text })),
        id: "conditions",
      });
    }
    // Immunities
    if (system.traits.di.total.size || system.traits.ci.total.size) {
      const value = [...system.traits.di.names, ...system.traits.ci.names].map((text) => ({ text }));
      headers.push({ header: game.i18n.localize("PF1.ImmunityPlural"), value, id: "immunities" });
    }
    // Spell Resistance
    if (system.attributes.sr.total > 0) {
      misc.push({ text: game.i18n.format("PF1.SpellResistance.Note", { value: system.attributes.sr.total }) });
    }

    if (misc.length > 0) {
      headers.push({ header: game.i18n.localize("PF1.Misc.Short"), value: misc, id: "misc" });
    }

    return headers;
  }
}
