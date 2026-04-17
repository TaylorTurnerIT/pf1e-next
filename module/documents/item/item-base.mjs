import { RollPF } from "@dice/roll.mjs";

/**
 * Item Document
 *
 * Provides baseline support for system datamodels and module added subtypes.
 *
 * @template Model
 * @extends foundry.documents.Item
 * @hideconstructor
 */
export class ItemBasePF extends foundry.documents.Item {
  /**
   * The item's subtype, or `null` if the item has no subtype
   *
   * @type {ItemSubtypes | null}
   */
  get subType() {
    return this.system.subType ?? null;
  }

  /**
   * Add default artwork.
   *
   * @see {@link pf1.config.defaultIcons.items}
   *
   * @hidden
   * @override
   * @param {object} [itemData] - Item data
   * @returns {{img:string}} - Default image
   */
  static getDefaultArtwork(itemData) {
    const result = super.getDefaultArtwork(itemData);
    const image = pf1.config.defaultIcons.items[itemData?.type];
    if (image) result.img = image;
    return result;
  }

  /**
   * Item create dialog.
   *
   * @category Foundry API
   * @override
   * @hidden
   * @param {object} data - Initial item data
   * @param {object} createOptions - Initial item data
   * @param {object} [context] - Additional options.
   * @param {Actor|null} [context.parent=null] - Parent parameter passed to Item.create() options
   * @param {string|null} [context.pack=null] - Pack ID parameter passed to Item.create() options
   * @param {Array<string>} [context.types] - Item types to limit creation choices to.
   * @param {object} [context.options] - Dialog context options.
   * @returns {Promise<Item|null>}
   *
   * Synchronized with Foundry VTT v13.347
   */
  static async createDialog(
    data = {},
    createOptions = {},
    { folders, types, template, context, ...dialogOptions } = {}
  ) {
    // We don't support template option, so anyone using it will return to Foundry default handling
    if (template) {
      return super.createDialog(data, createOptions, { folders, types, template, context, ...dialogOptions });
    }

    // Copy of Foundry's deprecation code
    const applicationOptions = {
      top: "position",
      left: "position",
      width: "position",
      height: "position",
      scale: "position",
      zIndex: "position",
      title: "window",
      id: "",
      classes: "",
      jQuery: "",
    };

    for (const [k, v] of Object.entries(createOptions)) {
      if (k in applicationOptions) {
        foundry.utils.logCompatibilityWarning(
          "The ClientDocument.createDialog signature has changed. " +
            "It now accepts database operation options in its second parameter, " +
            "and options for DialogV2.prompt in its third parameter.",
          { since: 13, until: 15, once: true }
        );
        const dialogOption = applicationOptions[k];
        if (dialogOption) foundry.utils.setProperty(dialogOptions, `${dialogOption}.${k}`, v);
        else dialogOptions[k] = v;
        delete createOptions[k];
      }
    }

    const options = {
      folders,
      types,
      context, // Not used yet
      creationData: data,
      createOptions,
    };

    return pf1.applications.item.CreateDialog.wait(options, dialogOptions);
  }

  /**
   * Override to provide naming by subType potential.
   *
   * @override
   * @hidden
   * @param {object} context - Context where the name would be used
   * @param {string} [context.type] - Type
   * @param {string} [context.subType] - Document subtype. Nonstandard option.
   * @param {Document|null} [context.parent] - Parent document
   * @param {string|null} [context.pack] - Pack this would be within
   * @returns {string}
   * Synced with Foundry v13.351
   */
  static defaultName({ type, subType, parent, pack } = {}) {
    const documentName = this.metadata.name;
    let collection;
    if (parent) collection = parent.getEmbeddedCollection(documentName);
    else if (pack) collection = game.packs.get(pack);
    else collection = game.collections.get(documentName);
    const takenNames = new Set();
    for (const document of collection) takenNames.add(document.name);
    let baseNameKey = this.metadata.label;
    if (type && this.hasTypeData) {
      let typeNameKey;
      // Let datamodel determine default name for itself
      const name = CONFIG.Item.dataModels[type]?.defaultName?.({ subType });
      if (name?.length && game.i18n.has(name)) typeNameKey = name;
      // Fall back to basic type names
      typeNameKey ||= CONFIG.Item.typeLabels?.[type];
      if (typeNameKey && game.i18n.has(typeNameKey)) baseNameKey = typeNameKey;
    }
    const baseName = game.i18n.localize(baseNameKey);
    let name = baseName;
    let index = 1;
    while (takenNames.has(name)) name = `${baseName} (${++index})`;
    return name;
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    const model = CONFIG.Item.dataModels[source.type];
    model?.migrateParentData?.(source);
    return super.migrateData(source);
  }

  /**
   * On-Create Operation
   *
   * Post-create processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @override
   * @hidden
   * @param {pf1.documents.item.ItemPF[]} documents - Documents
   * @param {*} operation  - Operations and context data
   * @param {User} user - Triggering user
   */
  static async _onCreateOperation(documents, operation, user) {
    await super._onCreateOperation(documents, operation, user);

    if (!user.isSelf) return;

    // Operation parent can be ActorDelta, so we try to get the synthetic actor if it exists.
    /** @type {Actor} */
    const actor = operation.parent?.syntheticActor ?? operation.parent;
    if (!(actor instanceof Actor)) return;

    // Create spellbook if the class has spellcasting defined
    const promises = [];

    for (const item of documents) {
      // Creation data
      const data = operation.data.find((i) => i._id === item.id);
      if (!data) continue; // Shouldn't happen

      // Class added
      switch (item.type) {
        case "class": {
          // Has casting
          if (item.system.casting?.type) {
            // Create spellbook entry
            const bookData = { ...item.system.casting, class: item.system.tag };
            const p = actor.createSpellbook(bookData);
            promises.push(p);
          }

          // Adjust associations if any exist
          const level = item.system.level ?? 0;
          if (level > 0) {
            const p = item.system._onLevelChange(0, level, { event: "create" });
            promises.push(p);
          }
          break;
        }
        case "buff":
          if (item.isActive) {
            const p = item.system._updateTrackingEffect(data);
            promises.push(p);
          }
          break;
        case "race":
          // Update owning actor speed to match racial speed.
          // TODO: Make this derived data on the actor instead, eliminating the update.
          if (item.system.speeds) {
            const speedUpdates = {};
            for (const key of pf1.const.movementKeys) {
              speedUpdates[key] = { base: item.system.speeds[key] ?? null };
            }
            if (speedUpdates.fly) {
              speedUpdates.fly.maneuverability = item.system.speeds.flyManeuverability || "average";
            }
            const p = actor.update({ "system.attributes.speed": speedUpdates });
            promises.push(p);
          }
          // Change actor size if the old size is same as old race size.
          if (operation._pf1SizeChanged) {
            const p = actor.update({ "system.traits.size": item.system.size });
            promises.push(p);
          }
          break;
        default: {
          if (!item.system.constructor.metadata?.supplementLevel) break;
          // We don't care about item without class associations
          if (!item.system.class) break;
          // We don't care about items without supplements with levels
          if (!item.system.links?.supplements?.some((s) => s.level)) break;
          /** @type {number} */
          const level = actor?.classes[item.system.class]?.unlevel ?? 0;

          if (level > 0) {
            const p = item.system._onLevelChange?.(0, level, { event: "create" });
            promises.push(p);
          }
          break;
        }
      }
    }

    // Supplements
    if (operation._pf1NoSupplements !== true) {
      const p = this._createSupplements(documents, actor);
      promises.push(p);
    }

    await Promise.all(promises);
  }

  /**
   * @override
   * @hidden
   */
  _onUpdate(changed, context, user) {
    super._onUpdate(changed, context, user);

    if (this.flags.pf1?.pendingMigration) {
      // TODO: Finalize soft migration
      console.log("PF1 | Pending migration for %s [%s]", this.name, this.uuid);
    }
  }

  /**
   * On-Update Operation
   *
   * Post-update processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @override
   * @hidden
   * @param {pf1.documents.item.ItemPF[]} documents - Documents
   * @param {*} operation  - Operations and context data
   * @param {User} user - Triggering user
   */
  static async _onUpdateOperation(documents, operation, user) {
    await super._onUpdateOperation(documents, operation, user);

    if (!user.isSelf) return;

    // Operation parent can be ActorDelta, so we try to get the synthetic actor if it exists.
    /** @type {pf1.documents.actor.ActorPF} */
    const actor = operation.parent?.syntheticActor ?? operation.parent;
    if (!(actor instanceof Actor)) return;

    const promises = [];

    for (const item of documents) {
      const changed = operation.updates.find((i) => i._id === item.id);
      if (!changed) continue; // Shouldn't happen

      switch (item.type) {
        case "class": {
          // Update class associations if level changed
          const oldLevel = operation.pf1?.item?.[item.id]?.oldLevel ?? 0;
          const newLevel = changed.system?.level ?? 0;
          if (newLevel !== oldLevel) {
            const p = item.system._onLevelChange(oldLevel, newLevel, { event: "update" });
            promises.push(p);

            // We also update all the supplements with levels associated to the class
            const supplements = actor.items.filter((actorItem) => {
              if (!actorItem.system.constructor.metadata?.supplementLevel) return false;
              // class is already handled
              if (actorItem.type === "class") return false;
              if (actorItem.system.class !== item.system.tag) return false;
              if (!actorItem.system.links?.supplements?.some((s) => s.level)) return false;
              return true;
            });

            for (const supplement of supplements) {
              const p = supplement.system._onLevelChange?.(oldLevel, newLevel, { event: "update" });
              promises.push(p);
            }
          }

          break;
        }
        case "buff": {
          const p = item.system._updateTrackingEffect(changed);
          promises.push(p);
          break;
        }
        case "race":
          // Change actor size if the old size is same as old race size.
          if (operation._pf1SizeChanged) {
            const p = actor.update({ "system.traits.size": item.system.size });
            promises.push(p);
          }
          break;
        default:
          // TODO (#2875): handle a way for supplements to be added or removed if
          // the parent link changes the level at which they are granted
          break;
      }
    }

    await Promise.all(promises);
  }

  /**
   * On-Delete Operation
   *
   * Post-delete processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @hidden
   * @override
   * @param {pf1.documents.item.ItemPF[]} documents - Documents
   * @param {*} operation  - Operations and context data
   * @param {User} user - Triggering user
   */
  static async _onDeleteOperation(documents, operation, user) {
    await super._onDeleteOperation(documents, operation, user);

    if (!user.isSelf) return;

    // Operation parent can be ActorDelta, so we try to get the synthetic actor if it exists.
    /** @type {Actor} */
    const actor = operation.parent?.syntheticActor ?? operation.parent;
    if (!(actor instanceof Actor)) return;

    const promises = [];

    for (const item of documents) {
      switch (item.type) {
        case "class": {
          // Adjust associations if any exist
          const prevLevel = item.system.level ?? 0;
          if (prevLevel > 0) {
            const p = item.system._onLevelChange(prevLevel, 0, { event: "delete" });
            promises.push(p);
          }

          // Remove spellbook associated with this class, if it has spellcasting defined
          const tag = item.system.tag;
          if (!tag || !item.system.casting?.type) continue;

          const books = actor.system.spells ?? {};
          const usedBook = Object.entries(books).find(([_, book]) => !!book.class && book.class === tag);
          const [bookId] = usedBook ?? [];
          if (!bookId) continue;

          const p = actor.update({ [`system.spells.-=${bookId}`]: null });
          promises.push(p);
          break;
        }
        case "race":
          if (actor.itemTypes.race.length === 0) {
            // Reset some race dependant details
            // TODO: Make this derived data
            const p = actor.update({
              "system.attributes.speed": {
                "land.base": 30,
                "fly.base": 0,
                "fly.maneuverability": "average",
                "swim.base": 0,
                "climb.base": 0,
                "burrow.base": 0,
              },
            });
            promises.push(p);
          }
          break;
        default: {
          if (!item.system.constructor.metadata?.supplementLevel) break;
          // We don't care about item without class associations
          if (!item.system.class) break;
          // We don't care about items without supplements with levels
          if (!item.system.links?.supplements?.some((s) => s.level)) break;
          /** @type {number} */
          const prevLevel = actor?.classes[item.system.class]?.unlevel ?? 0;

          if (prevLevel > 0) {
            const p = item.system._onLevelChange?.(prevLevel, 0, { event: "delete" });
            promises.push(p);
          }

          break;
        }
      }
    }

    await Promise.all(promises);
  }

  /**
   * Collect information on supplemental items and create them
   *
   * @internal
   * @param {Array<ItemPF>} items - Array of items to draw supplemental data from
   * @param {pf1.documents.actor.ActorPF} actor - Owner
   */
  static async _createSupplements(items, actor) {
    const allSupplements = new Collection();

    let t0 = performance.now();
    /**
     * @param {ItemPF} item - The item from where to collect supplements.
     * @param {string} [classLink] - Class to link the supplements to.
     * @param {number} [_depth=0] - Recursion depth.
     */
    const collect = async (item, classLink, _depth = 0) => {
      classLink ??= item.system.class;
      const classLinkLevel = actor.itemTypes.class.find((c) => c.system.tag === classLink)?.system.level;
      const supplements = item.system.links?.supplements ?? [];

      // Log slow fetches occasionally
      const t1 = performance.now();
      if (t1 - t0 >= 2_000) {
        console.debug("PF1 | Fetching", supplements.length, "supplements for", item.name);
        t0 = t1;
      }

      // Collect supplements
      const newItemData = [];
      for (const supplement of supplements) {
        const { uuid, level } = supplement;
        if (!uuid) continue; // Erroneous supplement data
        if (level) continue; // This should be handled with `_onLevelChange`
        const extraItem = await fromUuid(uuid);
        if (!extraItem) {
          // TODO: Display notification instead when this is from UI interaction.
          console.warn("PF1 | Supplement", uuid, "not found for", item.name, item);
          continue;
        }

        const itemData = game.items.fromCompendium(extraItem, { clearFolder: true });
        foundry.utils.setProperty(itemData, "flags.pf1.source", uuid);

        const old = allSupplements.get(uuid);
        if (old) old.count += 1;
        else {
          allSupplements.set(uuid, { parent: item, item: extraItem, data: itemData, count: 1, classLink, uuid });
          newItemData.push(itemData);
        }
      }

      if (newItemData.length === 0) return;

      // TODO: Make the limits here configurable?
      if (_depth > 3) {
        return void console.warn("Stopping collecting supplements deeper than 3 layers");
      }
      if (allSupplements.size > 100 && newItemData.length > 0) {
        return void console.warn(`Too many supplements (${allSupplements.size}), stopping collecting more`);
      }

      for (const newItem of newItemData) {
        // TODO: Somehow add child relation to the children
        await collect(newItem, classLink, _depth + 1);
      }
    };

    // Collect supplements for all items
    for (const item of items) {
      await collect(item);
    }

    // Do additional preparation on collected data
    const lastSortOrder = {};

    const createData = [];
    for (const supplement of allSupplements) {
      const { item, data: itemData, count } = supplement;

      // Adjust quantity of physical items if more than one was added of the same item
      if (item.isPhysical && itemData.system.quantity > 0) {
        itemData.system.quantity *= count;
      }
      // Inherit class link
      if (supplement.classLink && item.type === "feat" && item.system.subType === "classFeat") {
        itemData.system.class = supplement.classLink;
      }

      // Sort to end of the item list of their type
      const oldItemsOfSameType = actor.itemTypes[itemData.type] ?? [];
      lastSortOrder[itemData.type] ??= Math.max(0, ...oldItemsOfSameType.map((i) => i.sort || 0));
      itemData.sort = lastSortOrder[itemData.type];
      lastSortOrder[itemData.type] += CONST.SORT_INTEGER_DENSITY;

      // Create item
      createData.push(itemData);

      // Add non-physical items multiple times if so listed & requested
      // TODO: Somehow ensure this is intentional and not due to finding same item from multiple items
      if (!item.isPhysical && count > 1) {
        for (let i = 1; i < count; i++) {
          createData.push(itemData);
        }
      }
    }

    // Create supplements
    const newItems = await actor.createEmbeddedDocuments("Item", createData, {
      _pf1NoSupplements: true,
      render: false, // Following child link creation causes render again
    });

    // Add child links
    const updates = new Collection();
    const allItems = [...items, ...newItems];

    /** @type {Collection<Item>} */
    for (const item of newItems) {
      const source = pf1.utils.internal.uniformUuid(item.getFlag("pf1", "source"));
      const parent = allItems.find((i) =>
        i.system.links?.supplements?.some((si) => pf1.utils.internal.uniformUuid(si.uuid) === source)
      );
      if (!parent) {
        console.warn(item.name, "parent not found!", source, allItems);
        continue;
      }

      let update = updates.get(parent.id);
      if (!update) {
        update = { system: { links: { children: [] } } };
        update._id = parent.id;
        updates.set(parent.id, update);
      }
      update.system.links.children.push({ uuid: item.getRelativeUUID(actor) });
    }

    await actor.updateEmbeddedDocuments("Item", [...updates]);
  }

  /**
   * Item name
   *
   * @param {boolean} [asPlayer=false] - If true, return value players see.
   * @returns {string} - Item name
   */

  getName(asPlayer = false) {
    return this.system.getName?.(asPlayer) ?? this.name;
  }

  /**
   * Is the item is fully functional.
   *
   * This returns composite result of if the item is equipped, has quantity, is not disabled, is not out of charges, etc.
   * and is not representative if the item can be set active or not via {@link setActive}.
   *
   * @see {@link activeState}
   * @see {@link pf1.models.item.abstract.BaseItemModel.isActive}
   * @remarks
   * - This queries `this.system.isActive` for the actual state.
   * @type {boolean}
   */
  get isActive() {
    return this.system.isActive ?? true;
  }

  /**
   * If the item can be activated via {@link setActive}.
   *
   * {@link isActive} can return variable state independent of the toggle that {@link setActive} controls, this returns .
   *
   * @see {@link pf1.models.item.abstract.BaseItemModel.activeState}
   * @remarks
   * - This queries `this.system.activeState` for the actual state.
   *
   * @type {boolean}
   */
  get activeState() {
    return this.system.activeState ?? this.system.isActive;
  }

  /**
   * Set item's active state.
   *
   * @see {@link pf1.models.item.abstract.BaseItemModel.setActive()}
   * @param {boolean} active - Active state
   * @param {object} [context] - Optional update context
   * @returns {Promise<this>} - Update promise if item type supports the operation.
   * @throws {Error} - If item does not support the operation.
   */

  async setActive(active, context) {
    if (typeof this.system.setActive === "function") return this.system.setActive(active, context);

    throw new Error(`Item type "${this.type}" does not support setActive()`);
  }

  /* --- Data Preparation --- */

  /**
   * @override
   * @hidden
   */
  prepareData() {
    super.prepareData();

    // Prepare dependent data only if there's no actor or actor initialization has happened.
    // These are normally called by the actor data prep
    if (!this.actor || this.actor._embeddedPrepared !== false) {
      this._prepareDependentData();
      this._finalizeData();
    }
  }

  /**
   * @override
   * @hidden
   */
  prepareBaseData() {
    super.prepareBaseData();

    if (this.inContainer) this.system.adjustContained?.();
  }

  /**
   * Prepare data dependent on other items
   *
   * This should be run in Item.prepareDerivedData() if no actor is present,
   * or in actor's prepareDerivedData after document preparation is done.
   *
   * @internal
   * @param {boolean} final
   */
  _prepareDependentData() {
    this.system._prepareDependentData();

    // Update changes
    if ("changes" in this.system.schema.fields) {
      this.changes = this._refreshCollection(this.changes, this.system.changes, pf1.components.ItemChange);
    }

    if ("scriptCalls" in this.system.schema.fields) {
      this.scriptCalls = this._refreshCollection(
        this.scriptCalls,
        this.system.scriptCalls,
        pf1.components.ItemScriptCall
      );
    }

    // Update maximum uses
    this._updateMaxUses();

    // Prepare DR/ER entries
    this._updateProtectionsAndWeaknesses();
  }

  /**
   * Finalize data after actor and items are guaranteed to be ready.
   *
   * Other items may not have yet run _finalizeData() however.
   *
   * @protected
   */
  _finalizeData() {
    this.system._finalizeData?.();

    if ("actions" in this.system.schema.fields) {
      this.actions = this._refreshCollection(this.actions, this.system.actions, pf1.components.Action);
    }
    this.system._finalizeData();
  }

  /**
   * Refresh collection of stable references.
   * The collection itself is not guaranteed to be stable.
   *
   * @hidden
   * @internal
   * @template {foundry.abstract.DataModel} T
   * @param {Collection} prior - Old collection
   * @param {Record<any,object>} entries - Record of current entries
   * @param {new (...args:any[]) => T} cls - DataModel to initialize entries
   * @returns {Collection<T>} - Collection to replace the old
   */
  _refreshCollection(prior, entries, cls) {
    const collection = new Collection();

    for (const [id, entry] of Object.entries(entries)) {
      const old = prior.get(id);
      if (old) {
        old.replaceSource({ ...entry._source, _id: id });
        collection.set(id, old);
      } else {
        collection.set(id, new cls({ ...entry._source, _id: id }, { parent: this.system, strict: false }));
      }
    }

    for (const e of prior) {
      if (!collection.has(e.id)) {
        e._onDelete?.();
      }
    }

    return collection;
  }

  /**
   * Updates protections and weaknesses with processed formulas.
   *
   * Called in {@link _prepareDependentData()}
   *
   * @protected
   * @internal
   */
  _updateProtectionsAndWeaknesses() {
    const traits = this.system;

    const traitsList = ["dr", "eres"];

    for (const traitKey of traitsList) {
      if (!traits[traitKey]) continue;

      const rollData = this.getRollData();
      traits[traitKey] = traits[traitKey].map((/** @type {ParsedResistanceEntry} */ e) => {
        if (!e.formula?.length) {
          e.amount = 0;
          return e;
        }

        const roll = RollPF.safeRollSync(
          e.formula,
          rollData,
          { formula: e.formula, item: this, entry: e },
          { suppressError: !this.isOwner }
        );
        e.amount = roll.total;

        return e;
      });
    }
  }

  /**
   * @hidden
   * @override
   */
  getRollData(options) {
    const actor = this.actor;
    const result = { ...actor?.getRollData(options) };

    if (!actor) pf1.utils.rollData.addStatic(result);

    if (typeof this.system.getRollData === "function") {
      this.system.getRollData(result, options);
    }

    if (Hooks.events.pf1GetRollData?.length > 0) Hooks.callAll("pf1GetRollData", this, result);

    return result;
  }

  /**
   * Is this item usable at base level, disregarding per-action details.
   *
   * @type {boolean}
   */
  get canUse() {
    return this.system.canUse ?? this.system.isActive;
  }

  /**
   * @type {number}
   */
  get alignmentChangePriority() {
    return this.system.alignmentChangePriority ?? 1_000;
  }

  /**
   * @type {object|null}
   */
  get alignmentChange() {
    return this.system.alignmentChange
      ? Object.assign(pf1.utils.deepClone(this.system.alignmentChange), {
          priority: this.alignmentChangePriority || 0,
        })
      : null;
  }

  /**
   * Determines the starting data for an ActiveEffect based off this item.
   *
   * @param {object} options - Additional options
   * @param {object} options.rollData - Roll data
   * @returns {Promise<object>} - Active Effect creation data
   */
  async getEffectData(options = {}) {
    const result = {
      name: this.name,
      img: this.img,
      origin: this.getRelativeUUID(this.actor),
      duration: {
        startTime: game.time.worldTime,
      },
      disabled: !this.system.isActive,
    };

    await this.system._augmentEffectData?.(result, options);

    return result;
  }

  /**
   * Aura strength as number from 0 to 4.
   *
   * @see {@link pf1.config.auraStrengths}
   *
   * @type {number}
   */
  get auraStrength() {
    return this.system.auraStrength ?? 0;
  }

  /**
   * HACK: Exists only to handle containers.
   *
   * @hidden
   */
  get uuid() {
    if (this.parentItem) return this.parentItem.uuid + `.Item.${this.id}`;
    return super.uuid;
  }

  /**
   * Returns labels for this item
   *
   * @param {object} [options={}] - Additional options
   * @param {string} [options.actionId] - ID of one of this item's actions to get labels for; defaults to first action
   * @param {object} [options.rollData] - Roll data to use.
   * @param {boolean} [options.isolated] - Is this isolated use? If true, more data is included.
   * @returns {Record<string, string>} This item's labels
   */
  getLabels({ actionId, ...options } = {}) {
    const { rollData, isolated } = options;

    const action = actionId ? this.actions.get(actionId) : this.defaultAction;

    const labels = action?.getLabels(options) ?? {};

    labels.activation ||= pf1.config.abilityActivationTypes.passive; // Default passive if no action is present
    if (!action) labels.noAction = true;
    if (!action || action.activation.type === "passive") labels.isPassive = true;
    labels.hasEffect = Boolean(
      labels.range || labels.area || labels.target || labels.effect || labels.duration || labels.savingThrow
    );

    // Get labels from model
    this.system.getLabels?.(labels, { actionId, rollData, isolated });

    return labels;
  }

  /* ----- GENERICS ----- */

  /**
   * Base material
   *
   * @type {string | null}
   */
  get baseMaterial() {
    return this.system.baseMaterial || null;
  }

  /**
   * The item's actual material.
   *
   * @type {string | null}
   */
  get normalMaterial() {
    return this.system.normalMaterial || null;
  }

  /**
   * The item's material addons.
   *
   * @type {Set<string>}
   */
  get addonMaterial() {
    return this.system.addonMaterial ?? new Set();
  }

  /**
   * The item's alignment attributes, or `null` if the item has no alignment attributes
   *
   * @type {string|null}
   */
  get alignments() {
    return this.system.alignments ?? null;
  }

  /** @type {pf1.components.Action|undefined} */
  get defaultAction() {
    const actions = [...this.actions].sort((a, b) => a.sort - b.sort);
    return actions[0];
  }

  /**
   * Returns `true` if any of this item's actions have an attack, see {@link Action#hasAttack}.
   *
   * @type {boolean}
   */
  get hasAttack() {
    return this.actions?.some((o) => o.hasAttack) ?? false;
  }

  /**
   * Returns `true` if any of this item's actions have a damage roll, see {@link Action#hasDamage}.
   *
   * @type {boolean}
   */
  get hasDamage() {
    return this.actions?.some((o) => o.hasDamage) ?? false;
  }

  /** @type {boolean} */
  get hasAction() {
    return this.actions?.size > 0;
  }

  /** @type {boolean} */
  get isSingleUse() {
    return this.system.isSingleUse;
  }

  /** @type {boolean} */
  get isCharged() {
    return this.system.isCharged;
  }

  /**
   * Finite charges
   *
   * @type {boolean}
   */
  get hasFiniteCharges() {
    return this.system.hasFiniteCharges;
  }

  /**
   * Remaining charges
   *
   * @type {number}
   */
  get charges() {
    return this.system.charges;
  }

  /**
   * Consumes or adds charges by default.
   *
   * @type {boolean}
   */
  get autoDeductCharges() {
    return this.getDefaultChargeCost() !== 0;
  }

  /**
   * Get default charge cost for all actions.
   *
   * @deprecated
   * @param {object} [options] Additional options
   * @param {object} [options.rollData] Roll data instance
   * @returns {number} Number for default cost.
   */
  getDefaultChargeCost(options) {
    return this.system.getDefaultChargeCost?.(options) || 0;
  }

  /**
   * Default charge formula.
   *
   * @deprecated
   * @returns {string} Charge formula
   */
  getDefaultChargeFormula() {
    return this.system.getDefaultChargeFormula?.() || "0";
  }

  /**
   * Maximum possible charges this item can have.
   *
   * @deprecated
   * @remarks
   * - Can return zero. Usually signifying something has reduced the potential uses below usability.
   * - Can return infinity, signifying lack of limits.
   * @type {number}
   */
  get maxCharges() {
    return this.system.maxCharges;
  }
  /**
   * Recharges item's uses, if any.
   *
   * @deprecated
   * @param {object} options - Options
   * @param {"round"|"minute"|"hour"|"day"|"week"|"combat"|"any"} [options.period="day"] Recharge period. Use "any" to ignore item's configuration.
   * @param {boolean} [options.exact=false] - Use exact time period. Otherwise "week" for example will also recharge items with "day" period.
   * @param {number} [options.value] - Recharge to specific value, respecting maximum and minimum bounds.
   * @param {boolean} [options.maximize=false] - Recharge to full regardless of recharge formula.
   * @param {boolean} [options.commit=true] - Commit update directly. If false, returns the update data instead.
   * @param {object} [options.rollData] - Roll data instance to use for formulas.
   * @param {object} [options.context] - Update context
   * @returns {Promise<this|object|undefined>} - Promise for the update, update data object, or undefined (no update needed).
   */
  async recharge(options) {
    return this.system.recharge?.(options);
  }

  /**
   * @deprecated
   * @abstract
   * @param {boolean} [weapon=true] - Get proficiency as a weapon. Armor otherwise.
   * @returns {boolean} - Whether or not the owner of the item is proficient.
   * @throws {Error} - If item type does not support proficiency.
   * @since PF1 v10
   */
  getProficiency(weapon = true) {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#getProficiency() is deprecated in favor of ActionItemModel#getProficiency()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    if (typeof this.system.getProficiency === "function") {
      return this.system.getProficiency(weapon);
    } else {
      throw new TypeError(`Item type ${this.type} has no concept of proficiency`);
    }
  }

  /**
   * Is the owning actor proficiency at using this as weapon.
   *
   * @deprecated
   * @abstract
   * @type {boolean}
   * @since PF1 v10
   */
  get isProficient() {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#isProficient is deprecated in favor of ActionItemModel#isProficient",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.isProficient ?? true;
  }

  /**
   * An active effect associated with this item.
   *
   * @remarks
   * - Most item types don't have associated effect.
   *
   * @abstract
   * @type {ActiveEffect|null}
   */
  get effect() {
    return null;
  }

  /**
   * An array containing all action types from this item's actions.
   *
   * @see {@link config.itemActionTypes}
   * @type {string[]}
   */
  get actionTypes() {
    const actionTypes = this.actions?.map((action) => action.actionType).filter(Boolean) ?? [];
    return [...new Set(actionTypes)];
  }

  /**
   * Linked ammunition item if any.
   *
   * @type {Item|undefined}
   */
  get defaultAmmo() {
    return this.actor?.items.get(this.system.ammo?.default);
  }

  /* ----- FOUNDRY API EXTENSIONS ----- */

  /**
   * Configure item before data preparation.
   *
   * @override
   * @hidden
   * @param {object} options - Data model options
   */
  _configure(options = {}) {
    super._configure(options);

    /**
     * An object containing links to other items.
     *
     * @type {Record<string, ItemPF>}
     */
    this.links = Object.create(null);
    Object.defineProperty(this.links, "charges", {
      get: () => {
        const sourceId = this.system.uses?.source;
        if (!sourceId?.length) return null;
        if (!this.actor) return null;

        return this.actor.system.resources?.[sourceId]?.item;
      },
    });

    /** @type {Collection<pf1.components.Action>} */
    this.actions = new Collection();

    /** @type {Collection<pf1.components.ItemScriptCall>} */
    this.scriptCalls = new Collection();

    /** @type {Collection<pf1.components.ItemChange>} */
    this.changes = new Collection();
  }

  /**
   * @override
   * @hidden
   * @param {object} data - Update data
   * @param {object} context - Context
   * @returns {Promise<Item>} - Updated item
   */
  async update(data, context = {}) {
    // Avoid regular update flow for explicitly non-recursive update calls
    if (context.recursive === false) {
      if (this.inContainer) {
        this.rootItem.update(this._transformContainerUpdateData(data, { recursive: true }), context);
      } else {
        return super.update(data, context);
      }
    }

    data = foundry.utils.expandObject(data);

    const parentItem = this.parentItem;
    if (parentItem) {
      // Update parent item
      context.pf1 ??= {};
      context.pf1.containerItem = this.id;
      await parentItem.update(this._transformContainerUpdateData(data), context);
      return this;
    } else {
      return super.update(data, context);
    }
  }

  /**
   * Transform given data so it becomes valid update data within parent item.
   *
   * This can, for example, be used to generate batched update to the real item.
   *
   * @example
   * ```js
   * _transformContainerUpdateData({ name: "new name" })
   * // => { system: { items: { [itemID]: { name: "new name" } } } }
   * ```
   *
   * @internal
   * @param {object} data Update data
   * @param {object} [options] - Additional options
   * @param {boolean} [options.recursive=false] - Create data recursively, meant for the real item document.
   * @returns {object} - Transformed update data
   */
  _transformContainerUpdateData(data, { recursive = false } = {}) {
    const parentItem = this.parentItem;
    if (parentItem) {
      const baseUpdate = { system: { items: { [this.id]: data } } };
      if (recursive) return parentItem._transformContainerUpdateData(baseUpdate, { recursive });
      else return baseUpdate;
    }
    return data;
  }

  /**
   * For supporting actions and changes in fromUuid()
   *
   * @override
   * @hidden
   *
   * Synced with Foundry v12.331
   */
  getEmbeddedDocument(embeddedName, id, options) {
    switch (embeddedName) {
      case pf1.components.Action.metadata.name:
        return this.actions?.get(id);
      case pf1.components.ItemChange.metadata.name:
        return this.changes?.get(id);
      case pf1.components.ItemScriptCall.metadata.name:
        return this.scriptCalls?.get(id);
    }

    return super.getEmbeddedDocument(embeddedName, id, options);
  }

  /* ----- DEPRECATIONS ----- */

  /**
   * Determines the starting data for an ActiveEffect based off this item.
   *
   * @deprecated
   */

  async getRawEffectData(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#getRawEffectData() is deprecated in favor of ItemPF#getEffectData()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.getEffectData(options);
  }

  /**
   * Duration of the buff in seconds.
   *
   * @internal
   * @deprecated
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive=false] - Directly triggered from user interaction
   * @param {object} [options.rollData] - Roll data
   * @returns {Promise<number|null>} Duration in seconds or null if if it has no duration.
   */
  async getDuration(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemBuffPF#getDuration() is deprecated in favor of BuffModel#getDuration()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    return this.system.getDuration(options);
  }

  /**
   * Whether the item is tangible physical object in reality.
   *
   * @deprecated
   * @type {boolean}
   */
  static get isPhysical() {
    foundry.utils.logCompatibilityWarning("ItemPF.isPhysical is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.system.isPhysical;
  }

  /**
   * Whether or not this is a physical item.
   *
   * This queries `system.isPhysical` for actual truth.
   *
   * @returns {boolean}
   */
  get isPhysical() {
    return this.system.isPhysical ?? false;
  }

  /**
   * @deprecated
   * @type {boolean}
   */
  static get hasChanges() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasChanges is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.hasChanges;
  }

  /**
   * @deprecated
   * @type {boolean}
   */
  get hasChanges() {
    foundry.utils.logCompatibilityWarning("ItemPF#hasChanges is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.constructor.hasChanges;
  }

  /**
   * @deprecated
   */
  static get hasActions() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasActions is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.system.hasChanges;
  }

  /**
   * {@inheritDoc ItemPF.hasActions:getter}
   *
   * @deprecated
   */
  get hasActions() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasActions is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.constructor.hasActions;
  }

  /**
   * Should the item show unidentified data
   *
   * @deprecated Use {@link pf1.models.item.abstract.PhysicalItemModel.showIdentified} instead.
   * @type {boolean}
   */
  get showUnidentifiedData() {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#showUnidentifiedData is deprecated in favor of PhysicalItemModel#showIdentified",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.showIdentified !== true;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#slotCost} instead.
   * @type {number}
   */
  get slotCost() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#slotCost is deprecated in favor of SpellModel#slotCost", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.slotCost;
  }

  /**
   * Hit Dice
   *
   * @deprecated
   * @type {number}
   */
  get hitDice() {
    foundry.utils.logCompatibilityWarning("ItemClassPF#hitDice is deprecated in favor of ClassMode#hitDice", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.hitDice;
  }

  /**
   * Mythic Tier
   *
   * @deprecated
   * @type {number}
   */
  get mythicTier() {
    foundry.utils.logCompatibilityWarning("ItemClassPF#mythicTier is deprecated in favor of ClassMode#mythicTier", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.mythicTier;
  }

  /**
   * Does the equipment subtype use slots.
   *
   * @deprecated
   * @type {boolean}
   */
  get hasSlots() {
    foundry.utils.logCompatibilityWarning(
      "ItemEquipmentPF#hasSlots is deprecated in favor of EquipmentModel#hasSlots",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.hasSlots ?? false;
  }

  /**
   * Retrieve armor proficiency type required by this item.
   *
   * @deprecated
   * @remarks
   * - Null if no relevant proficiency found. Possibly an error.
   *
   * @type {keyof typeof pf1.config.armorProficiencies | null}
   * @throws {Error} - If used on item that is not an armor or a shield.
   * @since PF1 v10
   */
  get baseArmorProficiency() {
    foundry.utils.logCompatibilityWarning(
      "ItemEquipmentPF#baseArmorProficiency is deprecated in favor of EquipmentModel#baseArmorProficiency",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.baseArmorProficiency ?? true;
  }
}
