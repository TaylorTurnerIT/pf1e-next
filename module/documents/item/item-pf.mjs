import { RollPF } from "@dice/roll.mjs";
import { ActionUse } from "@components/action-use.mjs";

/**
 * Item document extension
 *
 * Provides baseline support for system data models and module added subtypes.
 *
 * @template Model
 * @extends Item<Model>
 * @hideconstructor
 */
export class ItemPF extends foundry.documents.Item {
  static get system() {
    throw new Error("ItemPF.system is no longer supported!");
  }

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

  /* ----- CRUD ----- */

  /**
   * @override
   * @hidden
   * @category CRUD
   */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);

    this.container?._refresh?.();

    // Handle size change affecting actor
    // TODO: Move this to actor so it's done only once
    if (this.actor && this.adjustsSize) {
      this.actor._updateTokenSize();
    }
  }

  /**
   * On-Create Operation
   *
   * Post-create processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @override
   * @hidden
   * @category CRUD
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
   * @category CRUD
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    // Reset container
    // HACK: only for owner, allow going slightly out of sync for others?
    if (this.isOwner) {
      this.container?._refresh?.();

      if (context.pf1?.action === "takeItem") {
        fromUuid(context.pf1.container).then((container) => container?._refresh());
      }
    }

    if (userId !== game.user.id) return;

    if (changed.folder && this.type === "container") {
      pf1.applications.utils.syncContainerFolder(this);
    }

    if (this.flags.pf1?.pendingMigration) {
      // TODO: Finalize soft migration
      console.log("PF1 | Pending migration for %s [%s]", this.name, this.uuid);
    }

    // Call 'toggle' script calls
    let state = null;
    if (this.type === "buff") state = changed.system?.active;
    else if (this.type === "feat" && changed.system?.disabled !== undefined)
      state = changed.system.disabled === true ? false : true;
    if (state != null) {
      const startTime = this.effect?.duration.startTime ?? game.time.worldTime;
      this._executeScriptCalls("toggle", { state, startTime });
    }

    if (this.actor) {
      // Handle Size Change
      // TODO: Move this to actor to handle it only once
      const activeChanged = this.system._activeStateChange?.(changed);
      const adjustsSize = this.adjustsSize;
      if (
        // Item contains a size change and active state was toggled
        (activeChanged !== undefined && adjustsSize) ||
        // Item contains a new or updated size change
        this.constructor._hasSizeUpdate(changed) ||
        // Item contained a size change that was removed
        (context.adjustedSize && !adjustsSize)
      ) {
        this.actor._updateTokenSize();
      }

      // Vision updates
      if (
        // Item contains a vision change and active state was toggled
        (changed?.system?.active !== undefined && this.adjustsVision) ||
        // Item contains a new or updated vision change
        this.constructor._hasVisionUpdate(changed) ||
        // Item contained a vision change that was removed
        (context.adjustedVision && !this.adjustsVision)
      ) {
        const initializeVision = true;
        const refreshLighting = this.system.changeFlags.has("lowLightVision");
        this.actor.updateVision(initializeVision, refreshLighting);
      }
    }
  }

  /**
   * @hidden
   * @internal
   */
  _refresh = foundry.utils.debounce(this.#refreshContainer, 50);

  /**
   * Refresh Container
   *
   * Ensures container displays correct contents.
   */
  #refreshContainer() {
    this.reset();
    this.render();
  }

  /**
   * On-Update Operation
   *
   * Post-update processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @override
   * @hidden
   * @category CRUD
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
   * @override
   * @hidden
   * @category CRUD
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    this.container?._refresh?.();

    for (const act of this.actions) {
      act._onDelete();
    }

    const actor = this.actor;
    if (!actor) return;

    // Remove special charge sharing links that don't clear on their own
    const links = this.getLinkedItemsSync("charges");
    if (links.length > 0) {
      for (const link of links) {
        if (link.links.charges) {
          delete link.links.charges;
          link.reset();
        }
      }
    }

    // Handle Size Change no longer affecting actor
    // TODO: Move this to actor so it's done only once
    if (this.adjustsSize) {
      this.actor?._updateTokenSize();
    }
  }

  /**
   * On-Delete Operation
   *
   * Post-delete processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @hidden
   * @override
   * @category CRUD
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
   * @param {Array<pf1.documents.item.ItemPF>} items - Array of items to draw supplemental data from
   * @param {pf1.documents.actor.ActorPF} actor - Owner
   */
  static async _createSupplements(items, actor) {
    const allSupplements = new Collection();

    let t0 = performance.now();
    /**
     * @param {pf1.documents.item.ItemPF} item - The item from where to collect supplements.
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

  /* ----- General Functionality ----- */

  /**
   * Item name
   *
   * @category Advanced
   * @param {boolean} [asPlayer=false] - If true, return value players see.
   * @returns {string} - Item name
   */
  getName(asPlayer = false) {
    return this.system.getName?.(asPlayer) ?? this.name;
  }

  /**
   * Use
   *
   * Triggers action use workflow.
   *
   * @category User
   * @see {@link SharedActionData}
   * @param {object} options - Options
   * @param {string} [options.actionId=""] - The ID of the action to use, defaults to the first action
   * @param {number} [options.cost=null] - Cost override. Replaces charge cost or slot cost as appropriate.
   * @param {PointerEvent | null} [options.ev=null] - The event that triggered the use, if any
   * @param {boolean} [options.skipDialog=game.settings.get("pf1", "skipActionDialogs")] - Whether to skip the dialog for this action
   * @param {boolean} [options.chatMessage=true] - Whether to send a chat message for this action
   * @param {string} [options.dice=pf1.dice.D20RollPF.standardRoll] - The base dice to roll for this action
   * @param {string} [options.rollMode] - The roll mode to use for the chat message
   * @param {TokenDocument} [options.token] Token this action is for, if any.
   * @param {UseOptions} [options.options={}] Additional use options.
   * @throws {Error} - On some invalid inputs.
   * @returns {Promise<ActionUse | SharedActionData | void>} - Action use, shared data, or nothing.
   */
  async use({
    actionId = "",
    cost = null,
    ev = null,
    skipDialog = game.settings.get("pf1", "skipActionDialogs"),
    chatMessage = true,
    dice = pf1.dice.D20RollPF.standardRoll,
    rollMode,
    token,
    options = {},
  } = {}) {
    if (ev?.shiftKey) skipDialog = !skipDialog;

    rollMode ||= game.settings.get("core", "rollMode");

    const scene = game.scenes.viewed;
    if (scene) {
      token ||= this.actor?.getDependentTokens({ scenes: [scene] })[0];
    }

    if (ev?.originalEvent) ev = ev.originalEvent;

    if (cost !== null && !Number.isSafeInteger(cost)) throw new Error(`Invalid value for cost override: ${cost}`);

    if (options.held) {
      // Convert human friendly options to internal types
      if (options.held === "twohanded") options.held = "2h";
      else if (options.held === "offhand") options.held = "oh";
    }

    // Prepare variables
    /** @type {SharedActionData} */
    const shared = {
      event: ev,
      action: null,
      item: null,
      token: null,
      rollData: {},
      formData: {},
      skipDialog,
      chatMessage,
      dice,
      cost,
      fullAttack: true,
      useOptions: options,
      attackBonus: [],
      damageBonus: [],
      attacks: [],
      chatAttacks: [],
      rollMode,
      useMeasureTemplate: false,
      useTargets: false,
      conditionals: null,
      conditionalPartsCommon: {},
      casterLevelCheck: false, // TODO: Move to use-options
      concentrationCheck: false, // TODO: Move to use-options
      scriptData: {},
    };

    // Prevent reassigning the ActionUse's item and token
    Object.defineProperties(shared, {
      item: { value: this, writable: false, enumerable: true },
      token: { value: token, writable: false, enumerable: true },
    });

    // Old use method
    if (!this.hasAction) {
      await this._executeScriptCalls("use", {}, shared);
      rollMode = shared.rollMode || rollMode;
      if (shared.reject) return shared;

      // Deduct charges
      if (this.isCharged) {
        const chargeCost = cost ?? this.getDefaultChargeCost();
        if (this.charges < chargeCost) {
          if (this.isSingleUse) {
            return void ui.notifications.warn(game.i18n.localize("PF1.Error.NoQuantity"));
          }
          return void ui.notifications.warn("PF1.Error.InsufficientCharges", { format: { name: this.name } });
        }

        await this.addCharges(-chargeCost);
      }

      if (shared.hideChat !== true && chatMessage) {
        shared.descriptionOnly = true;
        shared.message = await this.displayCard({ rollMode });
      }

      await this._executeScriptCalls("postUse", {}, shared);

      return shared;
    }

    /** @type {Action | undefined} */
    let action;
    if (actionId) {
      action = this.actions.get(actionId);
      if (!action) throw new Error(`Could not find action by ID "${actionId}"`);
    } else if (this.actions.size > 1 && skipDialog !== true) {
      const actionId = await pf1.applications.ActionSelector.open({ document: this });
      action = this.actions.get(actionId);
    } else {
      action = this.defaultAction;
    }

    if (!action) {
      console.debug(`PF1 | Cancelled use of "${this.name}"`);
      return null; // No action chosen
    }

    // Prevent reassigning the ActionUse's action
    Object.defineProperties(shared, {
      action: { value: action, writable: false, enumerable: true },
    });

    if (shared.useOptions.ammo) {
      if (action.usesAmmo) {
        await this.update({ "system.ammo.default": shared.useOptions.ammo });
      } else {
        console.error("Attempted to set ammo for action that does not use ammo");
      }
    }

    // TODO: Remove this variable usage
    shared.useMeasureTemplate = action.hasTemplate && game.settings.get("pf1", "placeMeasureTemplateOnQuickRolls");
    shared.useTargets = action.hasTargets;

    return new pf1.models.components.ActionUse(shared).process({ skipDialog });
  }

  /**
   * Generic charge addition (or subtraction) function that either adds charges
   * or quantity, based on item data.
   *
   * @category User
   * @param {number} value - The amount of charges to add.
   * @returns {Promise<this | void>} - Updated document or undefined if no update is possible.
   */
  async addCharges(value = 0) {
    if (value === 0) return;

    // Add link charges
    const link = this.links.charges;
    if (link) return link.addCharges(value);

    // Add own charges
    if (this.isSingleUse && this.isPhysical) {
      return this.update({ "system.quantity": (this.system.quantity || 0) + value });
    } else {
      return this.update({ "system.uses.value": (this.system.uses?.value || 0) + value });
    }
  }

  /**
   * Is the item is fully functional.
   *
   * This returns composite result of if the item is equipped, has quantity, is not disabled, is not out of charges, etc.
   * and is not representative if the item can be set active or not via {@link setActive}.
   *
   * @category User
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
   * @category User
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
   * @category User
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

  /* ----- Container Helpers ----- */

  /**
   * Is this item inside a container?
   *
   * @remarks
   * - Does not distinguish from the container existing or not, only that the item claims to be so.
   * @category Containers
   * @type {boolean}
   */
  get inContainer() {
    return this.constructor.hasContainer(this);
  }

  /**
   * Container
   *
   * Parent item this is stored inside of.
   *
   * Returns index entry for items in compendiums if the actual item is not cached.
   *
   * @category Containers
   * @returns {pf1.documents.item.ItemPF<pf1.models.item.ContainerModel> | object | void}
   */
  get container() {
    const containerId = this.flags?.pf1?.container;
    let container = this.collection.get(containerId);
    // HACK: Get index entry instead if in compendium
    if (this.collection instanceof foundry.documents.collections.CompendiumCollection) {
      container ??= this.collection.index.get(containerId);
    }
    return container;
  }

  /**
   * Container
   *
   * Unlike {@link container} this ensures the returned value is a document or nothing.
   *
   * @category Containers
   * @returns {Promise<pf1.documents.item.ItemPF<pf1.models.item.ContainerModel> | void>}
   */
  async getContainer() {
    const container = this.container;
    if (!container) return;
    if (container instanceof Item) return container;
    return foundry.utils.fromUuid(container.uuid);
  }

  /**
   * Get Container for given Entry
   *
   * @experimental
   * @category Containers
   * @example Item directory
   * ```js
   * const container = ItemPF.getContainer(itemlike, game.items);
   * ```
   * @example Actor items
   * ```js
   * const container = ItemPF.getContainer(itemlike, actor.items);
   * ```
   * @example Pack entry
   * ```js
   * const pack = game.packs.get("pf1.items");
   * const soap = pack.index.getName("Soap");
   * const container = ItemPF.getContainer(soap, pack);
   * ```
   * @param {pf1.documents.item.ItemPF | object} entry
   * @param {foundry.utils.Collection<string, pf1.documents.item.ItemPF>} collection
   * @returns {pf1.documents.item.ItemPF<pf1.models.item.abstract.PhysicalItemModel> | object | void}
   */
  static getContainer(entry, collection) {
    const containerId = entry.flags?.pf1?.container;
    if (!containerId) return;

    let container = collection.get(containerId);
    if (collection instanceof foundry.documents.collections.CompendiumCollection) {
      /** @type {object} */
      container ??= collection.index.get(containerId);
    }

    return container;
  }

  /**
   * Is this item inside a container?
   *
   * @remarks
   * - Does not distinguish from the container existing or not, only that the item claims to be so.
   *
   * @example
   * ```js
   * const inContainer = ItemPF.hasContainer(itemlike);
   * ```
   * @category Containers
   * @param {ItemPF | object} - Item document or item data object
   * @type {boolean}
   */
  static hasContainer(entry) {
    return entry.flags?.pf1?.container?.length > 0;
  }

  /**
   * Get Container Tree
   *
   * @experimental
   * @param {pf1.documents.item.ItemPF | object} item - Root item
   * @param {pf1.documents.item.ItemPF[] | object[]} items - Items to limit searching nested items from
   * @param {foundry.documents.abstract.DocumentCollection} collection - Collection the root item is in
   * @param {Set<string>} [_ids] - Internal use
   * @param {number} [_depth] - Internal use
   * @returns {object}
   */
  static getContainerTree(item, items, collection, _ids = new Set(), _depth = 0) {
    const tree = {
      id: item.id,
      name: item.name,
      entry: item,
      children: [],
    };

    _ids.add(tree.id);

    for (const item of items) {
      if (_ids.has(item._id)) continue;

      if (item.flags?.pf1?.container === tree.id) {
        tree.children.push(this.getContainerTree(item, items, collection, _ids, _depth + 1));
      }
    }

    return tree;
  }

  /**
   * Root item.
   *
   * Specifically the item at bottom of the container tree.
   *
   * @internal
   * @deprecated - May no longer be needed.
   * @category Deprecated
   * @type {pf1.documents.item.ItemPF}
   */
  get rootItem() {
    const container = this.container;
    return container?.container ?? container ?? this;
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
    this.system._prepareDependentData?.();

    // Update changes
    if ("changes" in this.system.schema.fields) {
      this.changes = this._refreshCollection(this.changes, this.system.changes, pf1.models.components.Change);
    }

    if ("scriptCalls" in this.system.schema.fields) {
      this.scriptCalls = this._refreshCollection(
        this.scriptCalls,
        this.system.scriptCalls,
        pf1.models.components.ScriptCall
      );
    }

    // Update maximum uses
    this._updateMaxUses();

    // Prepare DR/ER entries
    this._updateProtectionsAndWeaknesses();
  }

  /**
   * Update max uses
   *
   * @internal
   */
  _updateMaxUses() {
    const uses = this.system.uses;
    if (!uses) return;

    const { per } = uses;

    // No charges? No charges!
    if (!per) return;

    // Do not evaluate inherited charges
    if (uses.source) return;

    const maxFormula = uses.maxFormula;
    if (per === "single") {
      uses.max = 1;
    } else if (maxFormula) {
      try {
        const isDeterministic = Roll.parse(maxFormula).every((t) => t.isDeterministic);
        if (isDeterministic) {
          const rollData = this.getRollData();
          const roll = RollPF.safeRollSync(
            maxFormula,
            rollData,
            { formula: maxFormula, item: this },
            { suppressError: !this.isOwner }
          );
          uses.max = roll.total;

          // Update any items inheriting our charges
          const linked = this.getLinkedItemsSync("charges");
          for (const item of linked) {
            item.system._updateInheritedCharges?.(this);
          }
        } else {
          const msg = game.i18n.format("PF1.Warning.NoDiceAllowedInFormula", {
            formula: maxFormula,
            context: game.i18n.localize("PF1.Charge.many"),
          });
          ui.notifications.warn(msg, { console: false });
          console.warn(msg, this);
        }
      } catch (err) {
        console.error("Invalid max uses formula:", { formula: maxFormula, item: this }, err);
      }
    } else {
      uses.max = null;
    }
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
      /** @type {foundry.utils.Collection<string, pf1.models.components.Action>} */
      this.actions = this._refreshCollection(this.actions, this.system.actions, pf1.models.components.Action);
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

  /**
   * Get full description.
   *
   * @abstract
   * @category Advanced
   * @param {object} options - Item type dependant options for rendering the description.
   * @param {boolean} [options.chatcard=false] - Instruct template to render chat card in mind.
   * @param {object} [options.data={}] - Template data for rendering
   * @param {object} [options.rollData] - Roll data for transforming description
   * @param {boolean} [options.header] - Include header if such exists.
   * @param {boolean} [options.body] - Include main description body if such exists.
   * @param {boolean} [options.identified] - Enforce identified description retrieval
   * @param {string} [options.actionId] - Action ID
   * @param {boolean} [options.isolated] - Passed to {@link getDescriptionData}
   * @returns {Promise<string>} - Full description.
   */
  async getDescription(options = {}) {
    return this.system.getDescription?.(options) ?? "";
  }

  /**
   * Display the chat card for an Item as a message in chat
   *
   * @todo Move functionality to datamodels
   * @category User
   * @param {object} [messageData={}] - Optional data that will be merged into the message data.
   * @param {object} [options=[]] Additional options.
   * @param {TokenDocument} [options.token] Relevant token if any.
   * @returns {Promise<ChatMessage | void>} Chat message instance if one was created.
   */
  async displayCard(messageData = {}, { token } = {}) {
    const actor = this.actor;
    if (actor && !actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    // Basic template rendering data
    token ??= actor?.token;

    const action = this.defaultAction;
    const rollData = action?.getRollData() ?? this.getRollData();

    // HBS context for content
    const templateData = await this.getChatData({
      chatcard: true,
      rollData,
      extended: true,
      interactive: true,
      footer: false,
      header: false,
      body: false,
    });

    templateData.item = this;
    templateData.actor = this.actor;

    const enrichOptions = {
      rollData,
      secrets: this.isOwner,
      relativeTo: this.actor,
      embeds: false,
    };

    const identified = this.isIdentified;

    // If the item was unidentified, store data for GM info box containing identified info
    const system = {
      item: {
        identified,
        id: this.id,
      },
    };

    if (identified === false) {
      const name = this._source.name;
      templateData.name = name;
      system.item.name = name;
      // TODO: Remove storage of description? Use @Embed instead
      // It should not be relevant after the item is deleted and the description can be fetched from the item.
      system.item.description = await CONFIG.ux.TextEditor.enrichHTML(
        templateData.identifiedDescription,
        enrichOptions
      );
    } else {
      templateData.name = this.name;
    }

    // Add combat info
    if (game.combat) {
      system.combat = game.combat.id;

      const combatProps = [];
      // Add round info
      combatProps.push({ text: game.i18n.format("PF1.Card.Combat.Round", { round: game.combat.round }) });

      templateData.properties.push({
        header: game.i18n.localize("PF1.Card.Combat.Header"),
        value: combatProps,
        css: "combat-properties",
      });
    }

    // Basic chat message data
    const msgData = foundry.utils.mergeObject(
      {
        type: "item",
        system,
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
        speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
        flags: {
          core: {
            canPopout: true,
          },
        },
      },
      messageData
    );

    const hookData = {
      template: `systems/pf1/templates/chat/items/item-card.hbs`,
      templateData,
      msgData,
      get chatData() {
        foundry.utils.logCompatibilityWarning("chatData is deprecated in pf1DisplayCard hook in favor of msgData", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        return this.msgData;
      },
      set chatData(v) {
        foundry.utils.logCompatibilityWarning("chatData is deprecated in pf1DisplayCard hook in favor of msgData", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        this.msgData = v;
      },
    };

    const resume = Hooks.call("pf1DisplayCard", this, hookData);
    const template = hookData.template;
    if (resume === false) return;

    // Create the chat message
    const content = await foundry.applications.handlebars.renderTemplate(template, templateData);
    msgData.content = await CONFIG.ux.TextEditor.enrichHTML(content, enrichOptions);

    // Apply roll mode
    msgData.rollMode ??= game.settings.get("core", "rollMode");
    ChatMessage.implementation.applyRollMode(msgData, msgData.rollMode);

    return ChatMessage.implementation.create(msgData);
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

  /** @type {pf1.models.components.Action|undefined} */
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
   * @category Deprecated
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
   * @category Deprecated
   * @returns {string} Charge formula
   */
  getDefaultChargeFormula() {
    return this.system.getDefaultChargeFormula?.() || "0";
  }

  /**
   * Maximum possible charges this item can have.
   *
   * @deprecated
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @see {@link pf1.config.itemActionTypes}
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
     * @type {Record<string, pf1.documents.item.ItemPF>}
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

    /** @type {foundry.utils.Collection<string, pf1.models.components.Action>} */
    this.actions = new Collection();

    /** @type {foundry.utils.Collection<pf1.models.components.ScriptCall>} */
    this.scriptCalls = new Collection();

    /** @type {foundry.utils.Collection<pf1.models.components.Change>} */
    this.changes = new Collection();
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
      case pf1.models.components.Action.metadata.name:
        return this.actions?.get(id);
      case pf1.models.components.Change.metadata.name:
        return this.changes?.get(id);
      case pf1.models.components.ScriptCall.metadata.name:
        return this.scriptCalls?.get(id);
    }

    return super.getEmbeddedDocument(embeddedName, id, options);
  }

  /**
   * @hidden
   * @override
   * @category Embeds
   */
  async _buildEmbedHTML(config, options = {}) {
    const embed = await super._buildEmbedHTML(config, options);
    if (!embed) {
      return this._embedDescription(config, options);
    }
    return embed;
  }

  /**
   * @category Embeds
   * @override
   * @hidden
   */
  async _createInlineEmbed(content, config, options) {
    const { cite, caption, inline, label } = config ?? {};

    // Turn into book-like reference representation
    // If caption is not disabled or this is not explicitly inline (figure embed uses inline embed internally)
    if (caption === false || inline !== true) {
      return super._createInlineEmbed(content, config, options);
    }

    // Use explicit label or item name with ability type if it has one
    const displayName =
      label ??
      (this.system.abilityType
        ? `${this.getName()} (${pf1.config.abilityTypes[this.system.abilityType]?.short})`
        : this.getName());

    // Include content link to match `@Embed` behavior
    /**
     * @type {HTMLLinkElement}
     */
    const enrichedHeader = cite === false ? displayName : this.toAnchor({ name: displayName });

    /** @type {HTMLElement | undefined} */
    const firstElement = content.firstElementChild;

    if (firstElement instanceof HTMLParagraphElement) {
      // If the first child is a paragraph, we need to insert the header at start of it (so we don't break it)
      firstElement.prepend(enrichedHeader, ": ");
    } else if (firstElement) {
      // For any other HTML tag case we just create a paragraph and insert the header
      const paragraph = document.createElement("p");
      paragraph.append(enrichedHeader, ": ");
      content.prepend(paragraph);
    } else {
      // Abnormal content likely due to manual update, validity not important
      if (content.textContent) {
        content.prepend(enrichedHeader, ": ");
      } else {
        content.append(enrichedHeader);
      }
    }

    // See Document#_createInlineEmbed
    const embed = new foundry.applications.elements.HTMLDocumentEmbedElement();
    if (content instanceof HTMLCollection) embed.append(...content);
    else embed.append(content);
    return embed;
  }

  /**
   * Copy from {@link foundry.documents.JournalEntryPage#_embedTextPage}
   *
   * @override
   * @hidden
   * @category Embeds
   * @param config
   * @param options
   * @see {@link foundry.documents.JournalEntryPage#_embedTextPage}
   */
  async _embedDescription(config, options = {}) {
    options = { ...options, relativeTo: this };

    const {
      secrets = options.secrets ?? this.isOwner,
      documents = options.documents,
      links = options.links,
      rolls = options.rolls,
      embeds = options.embeds,
      header = config.header ?? false,
    } = config;

    foundry.utils.mergeObject(options, { secrets, documents, links, rolls, embeds });

    const template = document.createElement("template");
    const content = await this.getDescription({ header, identified: false });
    template.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(content, options);

    // Append identified description if it can be shown
    if (this.system.isPhysical && this.system.showIdentified) {
      const blockQuote = document.createElement("blockquote");
      blockQuote.className = "identified-properties";
      const identifiedDescription = await this.getDescription({ header: false, identified: true });

      // Do not append blockquote if there's nothing to show
      if (identifiedDescription.length) {
        blockQuote.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(
          identifiedDescription,
          options
        );
        template.content.append(blockQuote);
      }
    }

    return template.content;
  }

  /* ----- Changes ----- */

  /**
   * Finds, filters and alters changes relevant to a context, and returns the result (as an array)
   *
   * @remarks - Always returns empty array if no actor is present.
   * @param {"mattack"|"rattack"|"nattack"|"tattack"|"wdamage"|"sdamage"|"rwdamage"|"twdamage"|"mwdamage"|"ndamage"|"rdamage"|"tdamage"|"mdamage"} context - The given context.
   * @returns {pf1.models.components.Change[]} - The matching changes.
   */
  getContextChanges(context = ["attack"]) {
    if (!this.actor) return [];
    const targets = this.getContextStack(context);
    return this.actor.changes.filter((c) => targets.has(c.target));
  }

  /**
   * Retrieve stack of contexts related to the one given.
   *
   * @private
   * @param {Array<string>} contexts Context subtarget ID array.
   * @returns {Set<string>} - Modified context array.
   */
  getContextStack(contexts) {
    const result = new Set(contexts);
    for (const context of contexts) {
      switch (context) {
        case "sattack":
        case "wattack":
        case "mattack":
        case "rattack":
        case "nattack":
        case "tattack":
          result.add("attack");
          break;
        case "wdamage":
        case "sdamage":
          result.add("damage");
          break;
        case "mwdamage":
        case "rwdamage":
        case "twdamage":
          result.add("damage");
          result.add("wdamage");
          break;
      }
    }

    // Add generic ranged damage for ranged weapon damage and thrown weapon damage
    if (result.has("rwdamage") || result.has("twdamage")) {
      result.add("rdamage");
    }

    return result;
  }

  /**
   * Generates lists of change targets this item can have.
   *
   * @param {string} target - The target key, as defined in PF1.buffTargets.
   * @returns {Record<string, string>} A list of changes
   */
  getChangeTargets(target) {
    const result = {};
    // Add specific skills
    if (target === "skill") {
      if (this.actor) {
        const skills = this.actor.allSkills;
        for (const skillId of skills) {
          const skl = this.actor.getSkillInfo(skillId);
          if (skl.subSkills) {
            for (const [subSklId, subSkl] of Object.entries(skl.subSkills)) {
              result[`skill.${skillId}.${subSklId}`] = `${skl.name} (${subSkl.name})`;
            }
          } else {
            result[`skill.${skillId}`] = skl.name || pf1.config.skills[skillId]?.label || skillId;
          }
        }
      } else {
        for (const [sklId, skl] of Object.entries(pf1.config.skills)) {
          result[`skill.${sklId}`] = skl.label;
        }
      }
    }
    // Add static subtargets
    else if (foundry.utils.hasProperty(pf1.config.buffTargets, target)) {
      for (const [k, v] of Object.entries(pf1.config.buffTargets[target])) {
        if (!k.startsWith("_") && !k.startsWith("~")) result[k] = v;
      }
    }

    return result;
  }

  /* ----- CRUD Side Effects  ----- */

  /**
   * @override
   * @hidden
   */
  render(force, context) {
    super.render(force, context);

    // Render actions, but only if system data was changed
    if (context?.renderContext === "updateItem" && "system" in context.renderData) {
      for (const action of this.actions) {
        action.render(force, foundry.utils.deepClone(context));
      }
    }
  }

  /**
   * Determine whether this item adjusts actor size
   *
   * @type {boolean}
   * @readonly
   * @private
   */
  get adjustsSize() {
    return this.changes.some((change) => change.target === "size") ?? false;
  }

  /**
   * Determine whether a given change set affects size
   *
   * @internal
   * @param {object} data - Item data
   * @returns {boolean} - Contains size targeting change
   */
  static _hasSizeUpdate(data) {
    const changes = data.system?.changes;
    if (!changes) return false;
    return Object.values(changes).some((change) => change?.target === "size");
  }

  /**
   * Determine whether a given change set affect senses
   *
   * @internal
   * @param {object} updateData - An object containing changeFlags and changes to be inspected.
   * @returns {boolean} - Vision alteration detected
   */
  static _hasVisionUpdate(updateData) {
    if (
      updateData.system?.changeFlags?.includes("lowLightVision") ||
      updateData.system?.changeFlags?.includes("seeInvisibility") ||
      updateData.system?.changeFlags?.includes("seeInDarkness") ||
      updateData.system?.creatureSubtypes !== undefined // Possible "Aquatic" subtype tremorsense update
    ) {
      return true;
    }

    const changes = updateData.system?.changes;
    if (!changes) return false;

    return Object.values(changes).some(
      (change) => change && pf1.config.buffTargets[change.target]?.category === "senses"
    );
  }

  /**
   * Determine whether this item adjusts senses
   *
   * @type {boolean}
   * @readonly
   * @private
   */
  get adjustsVision() {
    const flags = this.system.changeFlags;
    if (flags?.size && (flags.has("lowLightVision") || flags.has("seeInvisibility") || flags.has("seeInDarkness"))) {
      return true;
    }

    // Aquatic subtype grants tremorsense against swimming targets
    if (this.system.creatureSubtypes?.standard?.has("aquatic")) return true;

    return this.changes.some((change) => pf1.config.buffTargets[change.target]?.category === "senses") ?? false;
  }

  /* ----- Dictionary & Boolean Flags ----- */

  /**
   * Sets a boolean flag on this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to set.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async addItemBooleanFlag(flagName, context = {}) {
    flagName = String(flagName)
      .replaceAll(/[^\w_-]/g, "-")
      .replace(/^-+/, "_");

    const flagData = this.system.toObject().flags?.boolean ?? [];
    const flags = new Set(flagData);

    if (!flags.has(flagName)) {
      flags.add(flagName);
      await this.update({ "system.flags.boolean": [...flags] }, context);
      return true;
    }

    return false;
  }

  /**
   * Removes a boolean flag from this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to remove.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async removeItemBooleanFlag(flagName, context = {}) {
    const flagData = this.system.toOBject().flags?.boolean ?? [];
    const flags = new Set(flagData);

    if (flags.has(flagName)) {
      flags.delete(flagName);
      await this.update({ "system.flags.boolean": [...flags] }, context);
      return true;
    }

    return false;
  }

  /**
   * @category Flags
   * @param {string} flagName - The name/key of the flag on this item.
   * @returns {boolean} Whether the flag was found on this item.
   */
  hasItemBooleanFlag(flagName) {
    const flags = this.system.flags?.boolean ?? new Set();
    return flags.has(flagName);
  }

  /**
   * Get all item boolean flags as array.
   *
   * @category Flags
   * @returns {string[]} - Flag keys
   */
  getItemBooleanFlags() {
    const flags = new Set(this.system.toObject().flags?.boolean ?? []);

    return [...flags];
  }

  /**
   * Sets a dictionary flag value on this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to set.
   * @param {number|string} value - The flag's new value.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async setItemDictionaryFlag(flagName, value, context = {}) {
    flagName = String(flagName)
      .replaceAll(/[^\w_-]/g, "-")
      .replace(/^-+/, "_");
    const flags = this.system.flags?.dictionary ?? {};

    if (flags[flagName] !== value) {
      await this.update({ [`system.flags.dictionary.${flagName}`]: value }, context);
      return true;
    }

    return false;
  }

  /**
   * Removes a dictionary flag from this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to remove.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async removeItemDictionaryFlag(flagName, context = {}) {
    const flags = this.system.flags?.dictionary ?? {};

    if (flags[flagName] !== undefined) {
      await this.update({ [`system.flags.dictionary.-=${flagName}`]: null }, context);
      return true;
    }

    return false;
  }

  /**
   * @category Flags
   * @param {string} flagName - The name/key of the flag to get.
   * @returns {string|number|undefined} The value stored in the flag.
   */
  getItemDictionaryFlag(flagName) {
    const flags = this.system.flags?.dictionary || {};
    return flags[flagName];
  }

  /**
   * Get all item dictionary flags as array of objects.
   *
   * @category Flags
   * @returns {Record<string, *>} - All dictionary flags
   */
  getItemDictionaryFlags() {
    const flags = this.system.flags?.dictionary || {};
    return flags;
  }

  /* ----- Script Calls ----- */

  /**
   * Executes all script calls on this item of a specified category.
   *
   * @internal
   * @category Internal
   * @param {string} category - The category of script calls to call.
   * @param {Record<string, *>} [extraParams={}] - A dictionary of extra parameters to pass as variables for use in the script.
   * @param {object} [shared={}] - Shared data object
   * @returns {Promise<object>} The shared object between calls which may have been given data.
   */
  async _executeScriptCalls(category, extraParams = {}, shared = {}) {
    const categoryInfo = pf1.registry.scriptCalls.get(category);
    if (!categoryInfo) throw new Error(`Invalid script call category attempted execution: "${category}"`);

    /** @type {pf1.models.components.ScriptCall[]} */
    const scripts = (this.scriptCalls?.filter((o) => o.category === category) ?? []).sort(
      (a, b) => b.priority - a.priority
    );

    shared.category = category;

    try {
      for (const s of scripts) {
        await s.execute(shared, extraParams);
        if (categoryInfo.cancelable && shared.reject) {
          console.debug(
            `PF1 | Script call "${category}" execution for "${this.name} (${shared.action?.name})" canceled by script: "${s.name}"`
          );
          break;
        }
      }
    } catch (error) {
      console.error(`Script call execution failed\n`, error, this);
      // Rethrow to ensure everything cancels
      throw new Error("Error occurred while executing a script call", { cause: error });
    }

    return shared;
  }

  /* ----- Link Data ----- */

  /**
   * Test if specified link can be created.
   *
   * @internal
   * @category Links
   * @param {string} type - The type of link.
   * @param {Item} item - The target item to link to.
   * @param {object} [options] - Additional options
   * @returns {Promise<boolean>} Whether a link to the item is possible here.
   */
  async _canCreateItemLink(type, item, options = {}) {
    if (!(item instanceof Item)) throw new Error("Item must be instance of Item document");

    if (!["children", "supplements", "classAssociations"].includes(type))
      throw new Error(`Invalid link type: "${type}"`);

    // Don't create link to self
    if (item === this) return false;

    const sameActor = this.actor && item.actor === this.actor;

    // Link happens between items on same actor?
    const linkOnActor = type === "children";
    if (linkOnActor && !sameActor) {
      ui.notifications.warn("PF1.Warning.LinkOwnerMismatch", { localize: true });
      return false;
    }

    // Don't re-create existing links
    const links = this.system.links?.[type] || [];
    for (const link of links) {
      // Use slow matching method to ensure old style links aren't ignored
      const ti = await fromUuid(link.uuid, { relative: this.actor });

      // Duplicate
      if (ti === item) {
        if (type === "supplements" && options.interactive) {
          const templateData = {
            entries: [
              {
                name: ti.name,
                uuid: ti.uuid,
                type: game.i18n.localize(CONFIG.Item.typeLabels[ti.type]),
              },
            ],
            header: game.i18n.localize("PF1.Dialog.DuplicateLink.Confirm"),
          };

          const msg = await foundry.applications.handlebars.renderTemplate(
            "systems/pf1/templates/internal/consequence-list.hbs",
            templateData
          );

          const keep = await foundry.applications.api.DialogV2.confirm({
            window: { title: "PF1.Dialog.DuplicateLink.Title", icon: "fa-solid fa-clone" },
            classes: ["pf1", "duplicate-link"],
            content: msg,
            modal: true,
          });

          if (!keep) return false;
          break;
        } else {
          ui.notifications.warn("PF1.Warning.NoMultiLink", { localize: true });
          return false;
        }
      }
    }

    switch (type) {
      case "supplements":
        // Must NOT be on actor
        if (item.actor) {
          ui.notifications.error("PF1.Warning.LinkOnlyUnowned", { localize: true });
          return false;
        }
        return true;
      case "children":
        return true;
    }

    return false;
  }

  /**
   * @internal
   * @category Links
   * @param {string} type - The type of link.
   * @param {object} item - The target item to link to.
   * @param {string} uuid - The link identifier for the item.
   * @returns {Array} An array to insert into this item's link data.
   */
  _generateLinkData(type, item, uuid) {
    const result = {
      name: item.name,
      uuid,
    };

    // Remove name for various links
    switch (type) {
      case "supplements":
        // System packs are assumed static
        if (game.packs.get(item.pack)?.metadata.packageType === "system") {
          delete result.name;
        }
        break;
      case "children":
        // Actor local links
        delete result.name;
        break;
    }

    return result;
  }

  /**
   * Creates a link to another item.
   *
   * @category Links
   * @param {"children"|"charges"|"supplement"|"classAssociations"} type - The type of link.
   * @param {Item} item - The target item to link into this.
   * @param {object} [extraData] - Additional data to store int he link
   * @param {object} [options] - Additional options
   * @returns {Promise<boolean>} - Whether a link was created.
   */
  async createItemLink(type, item, extraData, options = {}) {
    if (!(await this._canCreateItemLink(type, item, options))) {
      console.warn(`Can not create "${type}" link for ${item.name} [${item.uuid}] in ${this.name}`);
      return false;
    }

    const links = this.toObject().system.links?.[type] ?? [];

    const uuid = this.actor ? item.getRelativeUUID(this.actor) : item.uuid;

    const linkData = this._generateLinkData(type, item, uuid);
    if (extraData) foundry.utils.mergeObject(linkData, extraData);
    links.push(linkData);

    const itemUpdate = { _id: this.id, [`system.links.${type}`]: links };

    if (this.actor) {
      await this.actor.updateEmbeddedDocuments("Item", [itemUpdate]);
    } else {
      await this.update(itemUpdate);
    }

    // Call link creation hook
    Hooks.callAll("pf1CreateItemLink", this, linkData, type);

    return true;
  }

  /**
   * Get item links of type
   *
   * @category Links
   * @param {string} type - Link type
   * @param {boolean} includeLinkData - Include link data, return value changes from item array to object array
   * @param {object} [options={}] - Additional options
   * @param {Set} [options._results] - Internal use only.
   * @param {boolean} [options.recursive=false] - Retrieved linked items recursively.
   * @returns {Promise<Item[]|object[]>} - Linked items, or objects with linked items and additional data
   */
  async getLinkedItems(type, includeLinkData = false, { recursive = false, _results } = {}) {
    const items = this.system.links?.[type];
    if (!items) return [];

    const results = _results ?? new Set();
    for (const l of items) {
      if (!l.uuid) continue;
      const item = await fromUuid(l.uuid, { relative: this.actor });
      if (item) {
        if (includeLinkData) {
          if (results.some((i) => i.item === item)) continue;
        } else if (results.has(item)) continue;

        if (includeLinkData) results.add({ item, linkData: l });
        else results.add(item);

        // Recursive
        if (type !== "charges" && recursive) {
          await item.getLinkedItems(type, { recursive, includeLinkData, _results: results });
        }
      }
    }

    return [...results];
  }

  /**
   * Retrieve list of linked items for a type, synchronously.
   * Intended mainly for fetching child or charge links quickly.
   *
   * @example
   * ```js
   * const childItems = item.getLinkedItemsSync("children");
   * ```
   *
   * @category Links
   * @param {string} type Link type, e.g. "children", "charges", or "classAssociations"
   * @param {object} [options={}] - Additional options
   * @param {boolean} [options.recursive=false] - Retrieve links recursively.
   * @param {Set<string>} [options._results] - Internal use only
   * @returns {Item[]|object[]} Linked items or their compendium index data
   */
  getLinkedItemsSync(type, { recursive = false, _results } = {}) {
    const links = this.system.links?.[type];
    if (!links) return [];

    const results = _results ?? new Set();
    for (const linkData of links) {
      if (!linkData.uuid) continue;

      const parsed = foundry.utils.parseUuid(linkData.uuid, { relative: this.actor });
      const item = this.actor?.items.get(parsed?.id);
      if (!item || results.has(item)) continue;
      results.add(item);

      // Recursive
      if (type !== "charges" && recursive) {
        item.getLinkedItemsSync(type, { recursive, _results: results });
      }
    }

    return [...results];
  }

  /**
   * Get all items linked by any means.
   *
   * @category Links
   * @returns {Promise<Item[]>} - Linked items
   */
  async getAllLinkedItems() {
    const result = [];

    for (const items of Object.values(this.system.links ?? {})) {
      for (const l of items) {
        if (!l.uuid) continue;
        const item = await fromUuid(l.uuid, { relative: this.actor });
        if (item) result.push(item);
      }
    }

    return result;
  }

  /**
   * Removes all link references to an item.
   *
   * @category Links
   * @param {string} uuid - The UUID of the item to remove links to.
   * @param {object} [options={}] - Additional options
   * @param {boolean} [options.commit=true] - Commit changes to database. If false, resulting update data is returned instead.
   * @returns {Promise<Item|object|undefined>} - Updated document, update data, or undefined
   */
  async removeItemLink(uuid, { commit = true } = {}) {
    const updateData = {};
    for (const [type, linkItems] of Object.entries(this.system.links ?? {})) {
      const items = foundry.utils.deepClone(linkItems);
      const idx = items.findIndex((item) => item.uuid === uuid);
      if (idx !== -1) {
        items.splice(idx, 1);
        updateData[`system.links.${type}`] = items;
      }
    }

    if (!foundry.utils.isEmpty(updateData)) {
      if (commit) return this.update(updateData);
      return updateData;
    }
  }

  /* ----- DEPRECATIONS ----- */

  /**
   * Determines the starting data for an ActiveEffect based off this item.
   *
   * @param options
   * @deprecated
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
    return this.system.isPhysical === true;
  }

  /* ----- DEPRECATED ----- */

  /**
   * @deprecated
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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
   * @category Deprecated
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

  /**
   * Creates attack from provided item.
   *
   * @deprecated
   * @category Deprecated
   * @remarks - Only supports weapon item type.
   * @param {Item} item - Source item
   * @throws {Error} - On unsupported type
   * @returns {AttackData} - Attack item data
   */
  static fromItem(item) {
    foundry.utils.logCompatibilityWarning("ItemAttackPF.fromItem() is deprecated in favor of AttackModel#fromItem()", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    // also pf1.models.item.AttackModel.fromItem(item)
    return CONFIG.Item.dataModels.attack.fromItem(item);
  }

  /**
   * @deprecated
   * @category Deprecated
   */
  get fullDescription() {
    foundry.utils.logCompatibilityWarning("ItemPF#fullDescription is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.system.description.value;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#effectiveLevel} instead.
   * @category Deprecated
   */
  get spellLevel() {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#spellLevel is deprecated in favor of SpellModel#effectiveLevel",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.effectiveLevel;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#casterLevel} instead.
   * @category Deprecated
   */
  get casterLevel() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#casterLevel is deprecated in favor of SpellModel#casterLevel", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.casterLevel;
  }

  /**
   * Linked spellbook
   *
   * @deprecated Use {@link pf1.models.item.SpellModel#spellbook} instead.
   * @category Deprecated
   * @type {object|undefined}
   */
  get spellbook() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#spellbook is deprecated in favor of SpellModel#spellbook()", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    const book = this.system.spellbook;
    if (typeof book !== "string") return book;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#getUses} instead.
   * @category Deprecated
   * @param {...any} args
   */
  getSpellUses(...args) {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#getSpellUses() is deprecated in favor of SpellModel#getUses()", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.getUses(...args);
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#usesSpellPoints} instead.
   * @category Deprecated
   */
  usesSpellPoints() {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#usesSpellPoints is deprecated in favor of SpellModel#usesSpellPoints",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.usesSpellPoints;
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
   * @deprecated
   * @category Deprecated
   * @param {object} options - Additional options
   * @param {boolean} [options.compact] - Remove redundant components (e.g. M/DF becomes DF for divine caster)
   * @returns {string[]} - Component keys
   */
  getSpellComponents(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#getSpellComponents() is deprecated in favor of SpellModel#getSpellComponents()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.getSpellComponents(options);
  }

  /**
   * @deprecated
   * @category Deprecated
   * @param {object} itemData - A spell item's data.
   * @returns {[number,number]} - A tuple containing the spell level and caster level in order.
   */
  static getMinimumCasterLevelBySpellData(itemData) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.getMinimumCasterLevelBySpellData() is deprecated in favor of SpellModel.getMinCLFromData()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.getMinCLFromData(itemData);
  }

  /**
   * Get the price of a consumable given the spell level and caster level.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel.getConsumablePrice} instead.
   * @category Deprecated
   * @param {...any} args
   */
  static getConsumablePrice(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.getConsumablePrice() is deprecated in favor of SpellModel.getConsumablePrice()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.getConsumablePrice(...args);
  }

  /**
   * Convert spell into a consumable item.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel.toConsumable} instead.
   * @category Deprecated
   * @param {...any} args
   */
  static async toConsumable(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.toConsumable() is deprecated in favor of SpellModel.toConsumable()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.toConsumable(...args);
  }

  /**
   * Open Consumable conversion dialog.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel.toConsumablePrompt} instead.
   * @category Deprecated
   * @param {...any} args
   */
  static async toConsumablePrompt(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.toConsumablePrompt() is deprecated in favor of SpellModel.toConsumablePrompt()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.toConsumablePrompt(...args);
  }

  /**
   * Determine if this spell is domain/school spell.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel#domain} instead.
   * @category Deprecated
   * @type {boolean}
   */
  get isDomain() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#isDomain is deprecated in favor of SpellModel#domain", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.domain === true;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#getConcentrationDC} instead.
   * @category Deprecated
   * @param {...any} args
   */
  getConcentrationDC(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#getConcentrationDC() is deprecated in favor of SpellModel#getConcentrationDC()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    this.system.getConcentrationDC(...args);
  }

  /**
   * Returns the displayed value of an item according to multiple options
   *
   * @deprecated Use {@link pf1.models.item.abstract.PhysicalItemModel.getValue} instead.
   * @category Deprecated
   * @param {object} [options] - Various optional parameters affecting value calculations
   * @param {boolean} [options.recursive=true] - Whether the value of contained items should be included
   * @param {number} [options.sellValue=0.5] - The sell value multiplier
   * @param {boolean} [options.inLowestDenomination=false] - Whether the value should be returned in the lowest denomination
   * @param {boolean} [options.forceUnidentified=false] - Override whether the value should use the unidentified price
   * @param {boolean} [options.single=false] - Return value of singular item instead of the actual stack. Disables recursive option.
   * @param {boolean} [options.identical=false] - Treat all items in stack as identical (same number of charges).
   * @param {boolean} [options.maximized=false] - Pretend as if the items were fresh  (full charges)
   * @returns {number} The item's value
   */
  getValue(options = {}) {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#getValue() is deprecated in favor of PhysicalItemModel#getValue()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    if (options.sellValue !== 1) {
      options.type = "resale"; // Assume default resale handling
      foundry.utils.logCompatibilityWarning("PhysicalItemModel#getValue() does not use sellValue option", {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      });
    }
    return this.system.getValue(options);
  }

  /**
   * Can equip currently?
   *
   * @deprecated
   * @category Deprecated
   * @type {boolean}
   */
  get canEquip() {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#canEquip is deprecated in favor of PhysicalItemModel#canEquip",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.canEquip;
  }

  /**
   * @deprecated
   * @category Deprecated
   * @type {boolean}
   */
  get isBroken() {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#isBroken is deprecated in favor of PhysicalItemModel#isBroken",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.isBroken;
  }

  /**
   * @deprecated
   * @category Deprecated
   */
  getWeightMultiplier() {
    return this.system.getWeightMultiplier();
  }

  /**
   * @deprecated
   * @category Deprecated
   */
  getCostMultiplier() {
    return this.system.getCostMultiplier();
  }

  /**
   * @deprecated Use {@link pf1.models.item.ContainerModel.getTotalCurrency} instead.
   * @category Deprecated
   * @param {object} [options] - Additional options affecting how the value is returned
   * @param {boolean} [options.inLowestDenomination=false] - Whether to return the value in copper, or in gold (default)
   * @returns {number} The total amount of currency this item contains, in gold pieces
   */
  getTotalCurrency({ inLowestDenomination = false } = {}) {
    foundry.utils.logCompatibilityWarning(
      "ItemContainerPF#getTotalCurrency() is deprecated in favor of ContainerModel#getTotalCurrency()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.getTotalCurrency({ inLowestDenomination });
  }

  /**
   * Converts currencies to the given currency type
   *
   * @deprecated
   * @category Deprecated
   * @param {CoinType} type - Converts as much currency as possible to this type.
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive] - Was this from user interaction?
   * @returns {Promise<this>} The updated item
   */
  convertCurrency(type = "pp", options = {}) {
    foundry.utils.logCompatibilityWarning("ItemContainerPF#convertCurrency() is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    const cp = this.getTotalCurrency({ inLowestDenomination: true });

    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.update({ system: { currency } });
  }

  /**
   * @deprecated Use {@link pf1.models.item.ContainerModel.getCoinWeight()} instead.
   * @category Deprecated
   */
  _calculateCoinWeight() {
    foundry.utils.logCompatibilityWarning(
      "ItemContainerPF#_calculateCoinWeight() is deprecated in favor of ContainerModel#getCoinWeight()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    return this.system.getCoinWeight();
  }

  /**
   * Attack sources for a specific action.
   *
   * @deprecated
   * @category Deprecated
   * @param {string} actionId Action ID
   * @param {object} [options={}] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @returns {object[]|undefined} Array of value and label pairs for attack bonus sources on the main attack, or undefined if the action is missing.
   */
  getAttackSources(actionId, { rollData } = {}) {
    actionId ??= this.defaultAction?.id;

    /** @type {pf1.models.components.Action} */
    const action = this.actions.get(actionId);
    if (!action) return;

    const sources = [];

    const actorData = this.actor?.system,
      itemData = this.system;

    if (!actorData) return sources;
    rollData ??= action.getRollData();

    const describePart = (value, name, modifier, sort = 0, id, builtIn = false) => {
      // biome-ignore lint/suspicious/noDoubleEquals: MAY be catching strings also?
      if (value == 0) return;
      sources.push({ value, name, modifier, sort, id, builtIn });
    };

    const isManeuver = action.isCombatManeuver;

    // Unreliable melee/ranged identification
    const sizeBonus = Object.values(isManeuver ? pf1.config.sizeSpecialMods : pf1.config.sizeMods)[rollData.size] || 0;

    // Add size bonus
    if (sizeBonus !== 0) describePart(sizeBonus, game.i18n.localize("PF1.Size"), "size", -20);

    const changeSources = action.attackSources;

    const effectiveChanges = pf1.documents.actor.changes.getHighestChanges(changeSources);
    for (const ic of effectiveChanges) {
      let value = ic.value;
      // BAB override
      if (action.bab && ic._id === "_bab") {
        value = RollPF.safeRollSync(ic.formula, rollData).total || 0;
      }
      describePart(value, ic.flavor, ic.type, -800);
    }

    if (action.ability.attack) {
      const ablMod = actorData.abilities?.[action.ability.attack]?.mod ?? 0;
      describePart(ablMod, pf1.config.abilities[action.ability.attack], "untyped", -50);
    }

    // Attack bonus formula
    // TODO: Don't pre-eval
    const bonusRoll = RollPF.safeRollSync(action.attackBonus || "0", rollData, undefined, undefined, {
      minimize: true,
    });
    if (bonusRoll.total !== 0)
      describePart(bonusRoll.total, bonusRoll.flavor ?? game.i18n.localize("PF1.AttackRollBonus"), "untyped", -100);

    // Masterwork or enhancement bonus
    // Only add them if there's no larger enhancement bonus from some other source
    const virtualEnh = action.enhancementBonus ?? (itemData.masterwork ? 1 : 0);
    if (!effectiveChanges.some((i) => i.type === "enh" && i.value > virtualEnh)) {
      if (Number.isFinite(action.enhancementBonus) && action.enhancementBonus !== 0) {
        describePart(action.enhancementBonus, game.i18n.localize("PF1.Enhancement.Bonus"), "enh", -300, "enhancement");
      } else if (itemData.masterwork) {
        describePart(1, game.i18n.localize("PF1.Masterwork"), "enh", -300, "masterwork");
      }
    }

    // Add proficiency penalty
    try {
      if (!this.system.getProficiency(true)) {
        describePart(-4, game.i18n.localize("PF1.Proficiency.Penalty"), "untyped", -500, undefined, true);
      }
    } catch {
      // Ignore proficiency incompatibility.
    }

    // Broken condition
    if (this.system.isBroken) {
      describePart(-2, game.i18n.localize("PF1.Broken"), "untyped", -500, undefined, true);
    }

    // Add secondary natural attack penalty
    if (action.naturalAttack.primary !== true && itemData.subType === "natural") {
      const attackBonus = action.naturalAttack?.secondary?.attackBonus || pf1.config.naturalAttacks.secondary.penalty;
      const secondaryModifier = RollPF.safeRollSync(`${attackBonus}`, rollData).total ?? 0;
      describePart(
        secondaryModifier,
        game.i18n.localize("PF1.NaturalAttack.Secondary"),
        "untyped",
        -400,
        this.unsetFlag,
        true
      );
    }

    // Conditional modifiers
    const conditionals = action.conditionals.filter(
      (c) => c.default && c.modifiers.find((sc) => sc.target === "attack")
    );
    for (const c of conditionals) {
      for (const cc of c.modifiers) {
        if (cc.subTarget === "allAttack") {
          const bonusRoll = RollPF.safeRollSync(cc.formula, rollData, undefined, undefined, { minimize: true });
          if (bonusRoll.err) {
            console.error("PF1 | Bad Conditional Formula:", cc.formula, "\n", cc, "\n", bonusRoll.err);
          }
          const isRng = !bonusRoll.isDeterministic;
          if (bonusRoll.total === 0 && !isRng) continue;
          const value = isRng ? bonusRoll.formula : bonusRoll.total;
          describePart(value, c.name, cc.type, -5_000, undefined, cc.builtIn);
        }
      }
    }

    return sources.sort((a, b) => b.sort - a.sort);
  }

  /**
   * Return attack sources for default action.
   *
   * @deprecated
   * @category Deprecated
   * @returns {object[]|undefined} Array of value and label pairs for attack bonus sources on the main attack.
   */
  get attackSources() {
    return this.getAttackSources(this.defaultAction.id);
  }

  /**
   * @param actionId
   * @deprecated
   * @category Deprecated
   */
  getAllDamageSources(actionId) {
    return this.actions.get(actionId)?.allDamageSources;
  }

  /**
   * Generic damage source retrieval for default action, includes default conditionals and other item specific modifiers.
   *
   * @deprecated
   * @category Deprecated
   * @returns {pf1.models.components.Change[] | undefined} All relevant changes, or undefined if action was not found.
   */
  get allDamageSources() {
    return this.getAllDamageSources(this.defaultAction.id);
  }
}
