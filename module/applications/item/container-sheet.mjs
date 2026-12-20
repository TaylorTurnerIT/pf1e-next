import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `container` type items.
 *
 * @hideconstructor
 */
export class ContainerSheetPF extends PhysicalItemSheetPF {
  #searchFilter;

  /**
   * IDs of expanded items.
   *
   * @internal
   * @private
   * @type {Set<string>}
   */
  _expandedItems = new Set();

  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["container"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    classes: ["pf1"],
    window: {
      icon: "fa-solid fa-box",
    },
    position: {
      width: 800,
    },
    dragDrop: [{ dragSelector: "label.denomination" }],
    actions: {
      // Sheet
      toggleItemSummary: this._onItemSummary,

      itemClick: { handler: this._onItemClick, buttons: [0, 2] },

      // Item
      useItem: this._onUseItem,
      createItem: this._onCreateItem,
      editItem: this._onEditItem,
      dupeItem: this._onDuplicateItem,
      deleteItem: this._onDeleteItem,
      takeItem: this._onTakeItem,

      adjustQuantity: this._onAdjustItemQuantity,

      displayItemCard: this._onItemCard,

      toggleIdentified: this._onToggleIdentified,

      // Currency
      convertCurrency: this._onConvertCurrency,
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/container-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/container-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/container-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-aura.hbs",
        "systems/pf1-next/templates/items/parts/item-tags.hbs",
        "systems/pf1-next/templates/items/parts/item-tag.hbs",
      ],
      scrollable: [""],
    },
    contents: {
      template: "systems/pf1-next/templates/items/tabs/container-contents.hbs",
      templates: [
        "systems/pf1-next/templates/internal/item-search.hbs",
        "systems/pf1-next/templates/items/parts/item-contents.hbs",
        "systems/pf1-next/templates/items/parts/item-summary.hbs",
        "systems/pf1-next/templates/actors/parts/actor-item-summary.hbs",
      ],
      scrollable: [".item-groups-list"],
    },
  };

  /**
   * @override
   * @hidden
   * @param {object} options
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    parts.main.scrollable ??= [];
    parts.main.scrollable.push(".tab.contents .item-groups-list");
    parts.main.templates.push("systems/pf1-next/templates/actors/parts/actor-item-summary.hbs");
    return parts;
  }

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);

    if (group === "primary") {
      // Add contents tab
      config.tabs.splice(1, 0, { id: "contents", label: "PF1.Containers.Contents.Label" });

      // Container has no links tab
      config.tabs.findSplice((t) => t.id === "links");

      // Make initial tab contents instead of description
      config.initial = "contents";
    }

    return config;
  }

  /**
   * @override
   * @hidden
   */
  _tearDown(options) {
    super._tearDown(options);

    this.#searchFilter?.unbind();
    this.#searchFilter = null;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isContainer = true;

    context.units = {
      weight: pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
    };

    // Add filters
    context.filter = this.#searchFilter?.query;

    // Get contents weight
    context.weight = {
      unit: pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
    };

    // In compendium where content has not been fully fetched
    context.hasPartialContentData = this.item.system.items.some((i) => !(i instanceof Item));
    if (context.hasPartialContentData) {
      context.notifications.push({
        text: _loc("PF1.Warning.PartialContainedItemData"),
        css: "warning",
      });
    }

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "contents":
        this._prepareContents(context, options);
        break;
    }

    return context;
  }

  /** @inheritDoc */
  _prepareSidebarContext(context, options) {
    super._prepareSidebarContext(context, options);

    const item = this.item,
      system = item.system;

    // Get contents value
    const coinage = pf1.utils.currency.merge(system.currency);

    const cpValue = system.getValue({ recursive: true }) - system.getValue({ recursive: false }) - coinage;
    const cpSellValue
      = system.getValue({ recursive: true, type: "resale" })
        - system.getValue({ recursive: false, type: "resale" })
        - coinage;

    context.totalValue = pf1.utils.currency.uniform(cpValue);
    context.sellValue = pf1.utils.currency.uniform(cpSellValue);

    const baseUnit = pf1.config.currency.base;

    // Set value labels
    context.labels ??= {};
    context.labels.totalValue = pf1.utils.currency.format({ [baseUnit]: cpValue }, { html: true });
    context.labels.sellValue = pf1.utils.currency.format({ [baseUnit]: cpSellValue }, { html: true });
    context.labels.currency = pf1.utils.currency.format({ [baseUnit]: coinage }, { html: true });

    context.labels.itemValue = `PF1.Currency.Inline.${pf1.config.currency.standard}`;

    context.weight.contents = system.weight.converted.contents;
  }

  /** @inheritDoc */
  _addSidebarFields(context) {
    super._addSidebarFields(context);

    // Limit quantity input to 1
    const quantitySidebar = context.sidebarFields.find((sd) => sd.id === "data-quantity");
    quantitySidebar.constraints.max = 1;
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareContents(context, options) {
    const system = this.item.system;

    const inventory = Object.values(pf1.config.sheetSections.inventory)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    // Use functionality from base actor sheet
    const actorSheet = pf1.applications.actor.abstract.ActorSheetPF;

    // The item's items
    context.items = this.item.system.items
      .map((item) => actorSheet._prepareItem(item))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));

    // Organize Inventory
    for (const itemData of context.items) {
      if (!(itemData.document instanceof Item)) {
        itemData.subType = itemData.document.system?.subType;
      }

      const section = inventory.find((section) => this._applySectionFilter(itemData, section));
      if (section) {
        this._prepareItemForSection(itemData, section);
        section.items ??= [];
        section.items.push(itemData);
      }
      else {
        console.warn(`Could not find section for item "${itemData.name}"`, itemData);
      }
    }

    context.inventory = inventory;

    // Currency
    context.currency = pf1.utils.currency.types();
    for (const [cid, cdata] of Object.entries(context.currency)) {
      cdata.value = system.currency[cid];
      context.hasCurrency ||= cdata.value > 0;
    }
  }

  /**
   * Filters item by {@link pf1.config.sheetSections sheet section} config.
   *
   * @internal
   * @param {pf1.documents.ItemPF} item - Item to filter
   * @param {object} section - Section to filter by
   * @returns {boolean}
   */
  _applySectionFilter(item, section) {
    if (!section.filters) throw new Error(`Section "${section.path}" lacks filters`);
    return section.filters.some((filter) => {
      if (filter.type === item.type) {
        return filter.subTypes?.includes(item.subType) ?? true;
      }
      return false;
    });
  }

  /**
   * @internal
   * @param {object} item - Item render data
   * @param {object} section - Section configuration
   * @param {object} context - Render context
   */
  _prepareItemForSection(item, section, context) {
    if (section.interface.value) {
      item.price = {
        value: item.document.system.getValue?.({
          single: true,
          recursive: false,
          inLowestDenomination: false,
        }),
        stack: item.document.system.getValue?.({
          single: false,
          recursive: true,
          inLowestDenomination: false,
        }),
      };
    }
  }

  /**
   * @override
   * @hidden
   */
  async _syncPartState(partId, newElement, priorElement, state) {
    if (partId === "contents") {
      // Re-open item summaries
      for (const itemId of this._expandedItems) {
        // Only display summaries of items that are still present
        if (this.item.system.items.has(itemId)) {
          const elem = newElement.querySelector(`.item-list > .item[data-item-id="${itemId}"]`);
          if (elem) await this._toggleItemSummary(null, elem, { animation: false, collapse: false });
        }
        else {
          this._expandedItems.delete(itemId);
        }
      }
    }

    super._syncPartState(partId, newElement, priorElement, state);
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    // HACK: Re-render if this was done with partial data
    if (context.hasPartialContentData) {
      this.#refreshPartialData();
    }

    const html = this.window.content;

    // Search box
    if (!this.#searchFilter) {
      const searchInput = html.querySelector("input[type='search']");
      this.#searchFilter = new foundry.applications.ux.SearchFilter({
        callback: this.#onSearchFilter.bind(this),
        contentSelector: ".item-groups-list",
        inputSelector: "input[type='search']",
      });

      this.#searchFilter.bind(searchInput.closest(".tab"));
    }
  }

  async #refreshPartialData() {
    if ([...this.item.system.items.values()].every((i) => i instanceof Item)) return;

    // TODO: Add notification in case this takes a while
    await this.item.system.getItems();
    this.item.reset();
    this.item.render();
  }

  static WHEEL_UPDATE_SCOPES = ["item"];

  /** @inheritDoc */
  async _onFinishWheelUpdate(target) {
    const unhandled = super._onFinishWheelUpdate(target);
    if (!unhandled) return;

    const { scope, id, subject, value } = unhandled;

    if (scope === "item") {
      const item = await this.item.system.getItem(id);
      if (!item) throw new Error(`Item "${id}" not found!`);

      switch (subject) {
        case "uses":
          // console.debug(`PF1 | Updating item "${item.id}" uses from`, item.system?.uses?.value || 0, "to", value);
          item.update({ "system.uses.value": value });
          return;
      }
    }

    return unhandled;
  }

  /** @inheritDoc */
  async _onChange(event, target) {
    if (target.type === "search") return;

    const [scope, id, subject] = target.dataset.for?.split(".") ?? [];

    if (scope === "item") {
      const item = await this.item.system.getItem(id);

      switch (subject) {
        case "uses": {
          const value = parseInt(target.value);
          console.debug(`PF1 | Updating item "${item.id}" uses from`, item.system.uses?.value || 0, "to", value);
          // item.update({ "system.uses.value": value });
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Create Item
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<pf1.documents.ItemPF>}
   */
  static async _onCreateItem(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable) return;

    const [categoryId, sectionId] = target.dataset.create?.split(".") ?? [];
    const createData = foundry.utils.deepClone(pf1.config.sheetSections[categoryId]?.[sectionId]?.create ?? {});
    if (!createData) throw new Error(`No creation data found for "${categoryId}.${sectionId}"`);

    const type = createData.type || target.dataset.type;
    const subType = createData.system?.subType;

    createData.name = Item.implementation.defaultName({ type, subType });

    return this._onCreateContainedItem(createData);
  }

  /**
   * General Item Creation
   *
   * @param {object} itemData
   * @param {object} [context]
   * @returns {Promise<pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>>}
   */
  async _onCreateContainedItem(itemData, context = {}) {
    const container = this.item;

    const newItem = new Item.implementation(itemData);

    // Get old items of same general category
    /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>[]} */
    let oldItems = await container.system.getItems();
    oldItems = oldItems
      .filter((oldItem) => pf1.utils.isItemSameSubGroup(newItem, oldItem))
      .sort((a, b) => (b.sort || 0) - (a.sort || 0));

    if (oldItems.length) {
      // Ensure no duplicate names occur
      const baseName = newItem.name;
      let newName = baseName;
      let i = 2;
      const names = new Set(oldItems.map((i) => i.name));
      while (names.has(newName)) newName = `${baseName} (${i++})`;

      if (newName !== newItem.name) newItem.updateSource({ name: newName });
    }

    // Add to the end of the list of old items
    const sort = oldItems.length ? Math.max(...oldItems.map((i) => i.sort || 0)) + CONST.SORT_INTEGER_DENSITY : 0;

    newItem.updateSource({
      sort,
      folder: container.folder?.id,
      flags: {
        "pf1-next": {
          container: container.id,
        },
      },
    });

    if (container.actor) context.parent = container.actor;
    else if (container.pack) context.pack = container.pack;

    return Item.create(newItem.toObject(), context);
  }

  /**
   * Edit Item
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} */
    const item = await this.item.system.getItem(itemId);

    item.sheet.render(true, { focus: true });
  }

  /**
   * Ambiguous item click
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onItemClick(event, target) {
    if (this._interactionBlock(event)) return;

    // Right-click, edit
    if (event.button === 2) {
      this.constructor._onEditItem.call(this, event, target);
    }
    // Left-click, expand
    else {
      this.constructor._onItemSummary.call(this, event, target);
    }
  }

  /**
   * Expand Item Summary
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onItemSummary(event, target) {
    event.preventDefault();

    const li = target.closest(".item[data-item-id]");

    this._toggleItemSummary(event, li);
  }

  /**
   * Toggle Item Summary
   *
   * @internal
   * @param {PointerEvent} event
   * @param {HTMLElement} elem
   * @param {object} [options] - Additional options
   * @param {boolean} [options.animation=true]
   * @param {object} [options.rollData]
   * @param {boolean} [options.collapse]
   * @param options.id
   */
  async _toggleItemSummary(event, elem, { animation = true, rollData, collapse } = {}) {
    // Check whether pseudo-item belongs to another collection
    const itemId = elem.dataset.itemId;

    collapse ??= this._expandedItems.has(itemId);
    elem.classList.toggle("expanded", !collapse);

    // Close summary
    if (collapse) {
      this._expandedItems.delete(itemId);

      const summary = elem.querySelector(".item-summary");
      summary.inert = true;

      pf1.utils.dom.slideUp(summary, { remove: true, animate: animation });
    }
    // Open summary
    else {
      this._expandedItems.add(itemId);

      const item = await this.item.system.getItem(itemId);
      rollData ??= item.defaultAction?.getRollData() ?? item.getRollData();

      const templateData = await item.system.getChatData?.({ chatcard: false, extended: true, rollData });

      // Clear empty prop lists
      templateData.properties = templateData.properties.filter((p) => p.value);

      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1-next/templates/actors/parts/actor-item-summary.hbs",
        templateData,
      );
      const div = document.createElement("div");
      div.innerHTML = await CONFIG.ux.TextEditor.enrichHTML(content, {
        rollData,
        secrets: this.item.isOwner,
        evaluate: false,
        relativeTo: this.actor,
      });

      const summary = div.firstElementChild;
      elem.append(summary);
      await pf1.utils.dom.slideDown(summary, { animate: animation }).finished;
    }
  }

  /**
   * Delete Item
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteItem(event, target) {
    event.preventDefault();

    if (target.disabled) return;

    const li = event.target.closest(".item");
    /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} */
    const item = await fromUuid(this.item.system.items.get(li.dataset.itemId).uuid);

    const skipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    if (skipDialog) {
      item.delete();
    }
    else {
      target.disabled = true;

      const confirm = await foundry.applications.api.DialogV2.confirm({
        id: "delete-item-{id}",
        classes: ["pf1", "delete-prompt", "delete-item"],
        window: {
          title: _loc("PF1.Delete.Item.Title", { name: item.name }),
          icon: "fa-solid fa-trash",
        },
        content: `<p>${_loc("PF1.Delete.Item.Confirm")}</p>`,
        modal: true, // Require dialog to be resolved
      });

      if (confirm) item.delete();

      target.disabled = false;
    }
  }

  /**
   * Take Item
   *
   * Moves item from container to actor inventory.
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onTakeItem(event, target) {
    event.preventDefault();

    if (!this.actor) throw new Error("Can not take items from containers that are not owned by an actor.");

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = await this.item.system.getItem(itemId);

    return item.update(
      {
        "flags.pf1-next.container": _del,
        ...(item.flags?.pf1?.container === undefined ? {} : { "flags.pf1.container": _del }),
      },
      {
        pf1: {
          action: "takeItem",
          container: this.item.uuid,
        },
      },
    );
  }

  /**
   * @override
   * @param {DragEvent} event
   */
  async _onDragStart(event) {
    // Create drag data for an owned item
    const elem = event.currentTarget;
    let dragData;
    if (elem.classList.contains("denomination")) {
      if (!this.item.testUserPermission(game.user, 3)) return;
      dragData = {
        type: pf1.const.dragTypes.currency,
        alt: elem.classList.contains("alt-currency"),
        currency: [...elem.classList].find((o) => /[pgsc]p/.test(o)),
        containerId: this.item.id,
        uuid: this.item.uuid,
        amount: parseInt(elem.nextElementSibling.textContent || elem.nextElementSibling.value),
      };
    }
    else if (elem.dataset.itemId) {
      const item = await this.item.system.getItem(elem.dataset.itemId);
      dragData = {
        type: "Item",
        uuid: item.uuid,
        containerId: this.item.id,
      };
    }
    else {
      return super._onDragStart(event);
    }

    // Add actor to drag data
    dragData.actorUuid = this.actor?.uuid;

    // Set data transfer
    event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
  }

  /**
   * @override
   * @hidden
   * @param {DragEvent} event
   */
  _onDrop(event) {
    event.preventDefault();
    event.stopPropagation();

    // Try to extract the data
    const data = CONFIG.ux.TextEditor.getDragEventData(event);

    const item = this.item;

    // Handle the drop with a Hooked function
    if (pf1.utils.internal.callOldHook("pf1DropContainerSheetData", "dropItemSheetData", true, item, this, data) === false) return;
    // Clone of Foundry hook
    const allowed = Hooks.call("dropItemSheetData", this.document, this, data);
    if (allowed === false) return;

    // Handle different data types
    switch (data.type) {
      case "Item":
        return this._onDropItem(event, data);
      case pf1.const.dragTypes.currency:
        return this._onDropCurrency(event, data);
      case pf1.const.dragTypes.change:
        return this._onDropChange(event, data);
    }
  }

  /**
   * @hidden
   * @internal
   * @param {DragEvent} event
   * @param {object} data
   * @returns {void}
   */
  async _onDropCurrency(event, data) {
    const sourceActor = await fromUuid(data.actorUuid || "");

    return pf1.applications.CurrencyTransfer.wait(
      { actor: sourceActor, container: data.container, alt: data.alt },
      {
        actor: this.actor,
        container: this.item,
        amount: Object.fromEntries([[data.currency, parseInt(data.amount)]]),
      },
    );
  }

  /**
   * @hidden
   * @internal
   * @param {DragEvent} event
   * @param {object} data
   * @returns {Promise<void>}
   */
  async _onDropItem(event, data) {
    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });

    /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel | pf1.models.item.SpellModel>} */
    const droppedItem = await Item.implementation.fromDropData(data);

    // Same source, works for actors, packs, and items directory
    const sameSource = droppedItem.collection === this.item.collection;

    const itemData = droppedItem.inCompendium
      ? game.items.fromCompendium(droppedItem, {
          clearFolder: true,
          clearSort: !sameSource,
        })
      : droppedItem.clone({}, { addSource: true }).toObject();

    // Create consumable from spell
    if (itemData.type === "spell") {
      const resultData = await pf1.models.item.SpellModel.toConsumablePrompt(itemData, {
        allowSpell: false,
        actor: this.actor,
        item: droppedItem,
      });
      if (resultData) return this._onCreateContainedItem(resultData);
      else return false;
    }

    if (!droppedItem.isPhysical) return false;

    // Sort item when dropped into the same container
    if (sameSource) {
      const container = await droppedItem.getContainer();
      if (container === this.item) {
        return this._onSortItem(event, droppedItem);
      }
    }

    // Handle container drops
    if (droppedItem.type === "container") {
      // Prevent circular containment
      // TODO: This should be prevented elsewhere, too.
      if (sameSource) {
        const isParent = await pf1.utils.container.inContainer(droppedItem, this.item);
        if (isParent) {
          ui.notifications.error(_loc("PF1.Error.NoSelfContainment"), { console: false });
          throw new Error("Can not place item inside itself");
        }

        return pf1.utils.container.swap(droppedItem, this.item);
      }

      return this._onContainerDrop(event, droppedItem);
    }

    // Transfer item when moved in same collection
    // But only if it's in an actor or in a container already
    // Otherwise duplicate
    const inActor = !!this.item.actor;
    const alreadyContained = !!droppedItem.container;

    if (sameSource && (inActor || alreadyContained)) {
      return pf1.utils.container.swap(droppedItem, this.item);
    }
    // Create new item otherwise
    else {
      return this._onCreateContainedItem(itemData, { renderSheet: !sameSource });
    }
  }

  /**
   *
   * @param {Event} event
   * @param {pf1.documents.ItemPF<pf1.models.item.ContainerModel>} item
   * @returns {Promise<void>}
   */
  async _onContainerDrop(event, item) {
    const updates = await pf1.utils.container.getImportData(item, this.item.collection);

    // Sync folder
    const folder = this.item.folder?.id;
    for (const itemData of updates) {
      itemData.folder = folder;
    }

    foundry.utils.setProperty(updates[0], "flags.pf1-next.container", this.item.id);
    foundry.utils.deleteProperty(updates[0], "flags.pf1.container");

    // Create documents
    const context = { keepId: true, pf1: { action: "importContainer", origin: item.uuid } };
    if (this.item.actor) context.parent = this.item.actor;
    if (this.item.pack) context.pack = this.item.pack;

    return Item.createDocuments(updates, context);
  }

  /**
   * Toggle Identified for contained item
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onToggleIdentified(event, target) {
    event.preventDefault();

    if (!game.user.isGM) {
      return void ui.notifications.error(_loc("PF1.Error.CantIdentify"));
    }

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = await this.item.system.getItem(itemId);

    if (!item.isPhysical) throw new Error("Non-physical items can not be identified.");

    const isIdentified = item.system.identified ?? false;

    return item.update({ "system.identified": !isIdentified });
  }

  /**
   * Duplicate Item
   *
   * @todo Achieve parity with actor sheet
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDuplicateItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} */
    const item = await this.item.system.getItem(itemId);

    if (item.type === "container") {
      const docs = await pf1.utils.container.duplicate(item);
      docs[0].sheet.render(true);
    }
    else {
      const itemData = item.clone({}, { addSource: true }).toObject();

      delete itemData.system?.links?.children;
      delete itemData.system?.links?.charges;
      delete itemData._id;

      itemData.name = _loc("DOCUMENT.CopyOf", { name: itemData.name });
      const unIdName = foundry.utils.getProperty(itemData, "system.unidentified.name");
      if (!item.system.identified && unIdName) {
        itemData.system.unidentified.name = _loc("DOCUMENT.CopyOf", { name: unIdName });
      }

      return this._onCreateContainedItem(itemData);
    }
  }

  /**
   * Adjust Item Quantity
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onAdjustItemQuantity(event, target) {
    event.preventDefault();

    let add = parseInt(target.dataset.quantity) || 0;
    if (add === 0) throw new Error("Missing quantity for item quantity adjust!");

    if (event.shiftKey) add *= 5;
    if (event.ctrlKey) add *= 10;

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = await this.item.system.getItem(itemId);
    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const curQuantity = item.system.quantity || 0;
    if (curQuantity <= 0 && add < 0) return;

    let newQuantity = Math.max(0, curQuantity + add);

    if (item.type === "container") newQuantity = Math.min(newQuantity, 1);
    if (curQuantity === newQuantity) return;

    return item.update({ "system.quantity": newQuantity });
  }

  /**
   * Use Item
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event - The originating click event
   * @param {HTMLElement} target
   */
  static async _onUseItem(event, target) {
    event.preventDefault();

    const { itemId } = target.closest(".item[data-item-id]").dataset;
    const item = await this.item.system.getItem(itemId);
    item.use({ event });
  }

  /**
   * Convert Currency
   *
   * @internal
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onConvertCurrency(event, target) {
    event.preventDefault();

    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });

    const currencyType = target.dataset.type;

    return this._convertCurrency(currencyType, { interactive: true });
  }

  /**
   * Converts currencies to the given currency type
   *
   * @internal
   * @param {CoinType} type - Converts as much currency as possible to this type.
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive] - Was this from user interaction?
   * @returns {Promise<this>} The updated item
   */
  _convertCurrency(type = "pp", options = {}) {
    const cp = this.item.system.getCurrency({ inLowestDenomination: true });

    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.item.update({ system: { currency } });
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {Event} event
   * @param {pf1.documents.ItemPF} droppedItem
   */
  async _onSortItem(event, droppedItem) {
    // Get the drop target
    const dropTarget = event.target.closest(".item");
    const targetId = dropTarget ? dropTarget.dataset.itemId : null;
    // Don't sort on yourself
    if (droppedItem.id === targetId) return;

    const items = await this.item.system.getItems();
    const source = items.find((i) => i.id === droppedItem._id);
    const target = items.find((i) => i.id === targetId);

    // Identify sibling items based on adjacent HTML elements
    const siblings = [];
    for (const el of dropTarget.parentElement.children) {
      const siblingId = el.dataset.itemId;
      if (siblingId && siblingId !== source.id) {
        const item = items.find((i) => i.id === el.dataset.itemId);
        // Only take same typed siblings
        if (item.type !== source.type) continue;
        siblings.push(item);
      }
    }

    // Don't sort if target has no siblings
    if (siblings.length === 0) return;

    // Perform the sort
    const sortUpdates = foundry.utils.SortingHelpers.performIntegerSort(source, { target, siblings });
    const updateData = sortUpdates.map((u) => {
      const update = u.update;
      update._id = u.target._id;
      return update;
    });

    // Perform the update
    const context = {};
    if (this.item.actor) context.parent = this.item.actor;
    else if (this.item.pack) context.pack = this.item.pack;

    return Item.updateDocuments(updateData, context);
  }

  /**
   * Handle displaying an item card.
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onItemCard(event, target) {
    event.preventDefault();
    event.stopPropagation();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = await this.item.system.getItem(itemId);

    return item.system.displayCard(undefined, { token: this.actor?.token });
  }

  /**
   * Search filter handler
   *
   * @param {KeyboardEvent} event
   * @param {string} query
   * @param {RegExp} rgx
   * @param {HTMLElement} content
   */
  #onSearchFilter(event, query, rgx, content) {
    const clear = query.length === 0;

    for (const list of content.querySelectorAll(".item-list")) {
      const els = list.querySelectorAll(".item[data-item-id]");

      let visible = els.length;

      for (const el of els) {
        if (clear) {
          el.classList.remove("hidden");
          continue;
        }

        // BUG: Does not support unidentified items in compendiums
        const item = this.item.system.items.get(el.dataset.itemId);
        if (!item) continue;

        const match = rgx.test(item.name);
        if (!match) visible -= 1;

        el.classList.toggle("hidden", !match);
      }

      // Hide entire category if there's no matches
      list.classList.toggle("hidden", visible === 0 && !clear);
    }
  }
}
