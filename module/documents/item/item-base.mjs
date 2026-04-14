/**
 * Base item
 *
 * From which all other item documents inherit from.
 *
 * @hideconstructor
 * @extends foundry.documents.Item
 */
export class ItemBasePF extends foundry.documents.Item {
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

    // Update maximum uses
    this._updateMaxUses();

    // Prepare DR/ER entries
    this._updateProtectionsAndWeaknesses();
  }

  _finalizeData() {
    this.system._finalizeData();
  }

  /**
   * @hidden
   * @override
   */
  getRollData(options) {
    return this.system.getRollData?.(options) ?? this.system;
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
}
