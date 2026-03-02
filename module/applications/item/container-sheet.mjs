import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `container` type items.
 *
 * @hideconstructor
 */
export class ContainerSheetPF extends PhysicalItemSheetPF {
  static PRELOAD_TEMPLATES = [
    ...super.PRELOAD_TEMPLATES,
    "systems/pf1/templates/items/container.hbs",
    "systems/pf1/templates/actors/parts/actor-item-summary.hbs",
  ];

  static SHEET_CONFIG = {
    types: ["container"],
    makeDefault: true,
  };

  #searchFilter;

  /**
   * IDs of expanded items.
   *
   * @internal
   * @private
   * @type {Set<string>}
   */
  _expandedItems = new Set();

  /**
   * @override
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    classes: ["pf1-v2"],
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

  /**
   * @override
   * @hidden
   * @param {object} options
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    parts.form.scrollable ??= [];
    parts.form.scrollable.push(".tab.contents .item-groups-list");
    parts.form.templates.push("systems/pf1/templates/actors/parts/actor-item-summary.hbs");
    return parts;
  }

  /**
   * @hidden
   * @override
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
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isContainer = true;

    /** @type {pf1.models.item.ContainerModel} */
    const system = this.item.system;

    context.units = {
      weight: pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
    };

    // Add filters
    context.filter = this.#searchFilter?.query;

    // Show whether the item has currency
    context.hasCurrency = Object.values(system.currency).some((o) => o > 0);

    // Prepare inventory
    this._prepareContents(context);

    // Get contents weight
    context.weight = {
      contents: system.weight.converted.contents,
      units: pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
    };

    // Get contents value
    const coinage = pf1.utils.currency.merge(system.currency);

    const cpValue =
      system.getValue({ recursive: true, sellValue: 1, inLowestDenomination: true }) -
      system.getValue({ recursive: false, sellValue: 1, inLowestDenomination: true }) -
      coinage;
    const cpSellValue =
      system.getValue({ recursive: true, inLowestDenomination: true }) -
      system.getValue({ recursive: false, inLowestDenomination: true }) -
      coinage;

    context.totalValue = pf1.utils.currency.uniform(cpValue);
    const inlineTotalValue = Object.entries(context.totalValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    context.sellValue = pf1.utils.currency.uniform(cpSellValue);
    const inlineSellValue = Object.entries(context.sellValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    context.currency = pf1.utils.currency.uniform(coinage);
    const inlineCurrency = Object.entries(context.currency).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );

    // Set value labels
    context.labels ??= {};
    context.labels.totalValue = pf1.utils.i18n.join(inlineTotalValue);
    context.labels.sellValue = pf1.utils.i18n.join(inlineSellValue);
    context.labels.currency = pf1.utils.i18n.join(inlineCurrency);

    context.labels.itemValue = `PF1.Currency.Inline.${pf1.config.currency.standard}`;

    // Currency
    context.currency = pf1.utils.currency.types();
    for (const [cid, cdata] of Object.entries(context.currency)) {
      cdata.value = system.currency[cid];
      context.hasCurrency ||= cdata.value > 0;
    }

    return context;
  }

  /** @inheritDoc */
  _addSidebarFields(context) {
    super._addSidebarFields(context);

    // Limit quantity input to 1
    const quantitySidebar = context.sidebarFields.find((sd) => sd.id === "data-quantity");
    quantitySidebar.constraints.max = 1;
  }

  /**
   * Filters item by {@link pf1.config.sheetSections sheet section} config.
   *
   * @internal
   * @param {Item} item - Item to filter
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
        value: item.document.getValue({ single: true, recursive: false, sellValue: 1 }),
        stack: item.document.getValue({ single: false, recursive: true, sellValue: 1 }),
      };
    }
  }

  /**
   * @protected
   * @param {pf1.documents.item.ItemPhysicalPF} item - Item document
   * @param {object} context - Render context
   * @returns {object} - Item render data
   */
  _prepareItem(item, context) {
    const itemData = item.system;
    const result = { ...item };
    result.id = item.id; // Alias
    result.name = item.name;
    result.img ||= item.getDefaultArtwork();
    result.subType = item.subType;
    result.document = item;
    result.labels = item.getLabels();
    result.isCharged = !item.isSingleUse && item.isCharged;
    result.charges = result.isCharged ? item.charges : Infinity;
    result.hasAttack = item.hasAttack;
    result.hasDamage = item.hasDamage;
    result.hasAction = item.hasAction || item.isCharged;
    result.showIdentified = item.system.showIdentified !== false;

    result.hasUses = item.system.uses?.max > 0;

    result.quantity = itemData.quantity || 0;
    result.isStack = result.quantity > 1;
    result.destroyed = itemData.hp?.value <= 0;
    result.isEmpty = result.quantity <= 0;
    result.isBroken = item.system.isBroken;

    result.price = null;

    if (!result.isEmpty && result.isCharged) {
      if (result.charges <= 0) result.isEmpty = true;
    }

    if (result.isCharged) {
      result.maxCharges = item.system.maxCharges;
      result.noMaxCharges = !Number.isFinite(result.maxCharges);
    }

    result.disabled = result.isEmpty || result.destroyed || false;

    return result;
  }

  /**
   * @protected
   * @param {object} context - Render context
   */
  _prepareContents(context) {
    // Categorize items as inventory, spellbook, features, and classes
    const inventory = Object.values(pf1.config.sheetSections.inventory)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    // The item's items
    context.items = this.item.items
      .map((item) => this._prepareItem(item))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));

    // Organize Inventory
    for (const itemData of context.items) {
      const section = inventory.find((section) => this._applySectionFilter(itemData, section));
      if (section) {
        this._prepareItemForSection(itemData, section);
        section.items ??= [];
        section.items.push(itemData);
      } else {
        console.warn(`Could not find section for item "${itemData.name}"`, itemData);
      }
    }

    context.inventory = inventory;
  }

  /**
   * @hidden
   * @override
   */
  _syncPartState(partId, html, priorElement, state) {
    super._syncPartState(partId, html, priorElement, state);

    if (partId !== "contents") return;

    // Re-open item summaries
    for (const itemId of this._expandedItems) {
      // Only display summaries of items that are still present
      if (this.document.items.has(itemId)) {
        const elem = html.querySelector(`.item-list > .item[data-item-id="${itemId}"]`);
        if (elem) this._toggleItemSummary(null, elem, { animation: false });
      } else {
        // Delete itemIds belonging to items no longer found in the actor
        this._expandedItems.findSplice((o) => o === itemId);
      }
    }
  }

  /**
   * @hidden
   * @override
   */
  _onRender(context, options) {
    super._onRender(context, options);

    const html = this.element.querySelector(".window-content");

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

  static WHEEL_UPDATE_SCOPES = ["item"];

  /** @inheritDoc */
  _onFinishWheelUpdate(target) {
    const unhandled = super._onFinishWheelUpdate(target);
    if (!unhandled) return;

    const { scope, id, subject, value } = unhandled;

    if (scope === "item") {
      const item = this.item.items.get(id);
      if (!item) throw new Error(`Item "${id}" not found!`);

      switch (subject) {
        case "uses":
          //console.debug(`PF1 | Updating item "${item.id}" uses from`, item.system?.uses?.value || 0, "to", value);
          item.update({ "system.uses.value": value });
          return;
      }
    }

    return unhandled;
  }

  /** @inheritDoc */
  _onChange(event, target) {
    const updateTarget = target.dataset.for;
    const [scope, id, subject] = updateTarget.split(".");

    if (scope === "item") {
      const item = this.item.items.get(id);

      switch (subject) {
        case "uses": {
          const value = parseInt(target.value);
          console.debug(`PF1 | Updating item "${item.id}" uses from`, item.system.uses?.value || 0, "to", value);
          //item.update({ "system.uses.value": value });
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
   * @returns {void}
   */
  static _onCreateItem(event, target) {
    event.preventDefault();

    const [categoryId, sectionId] = target.dataset.create?.split(".") ?? [];
    const createData = foundry.utils.deepClone(pf1.config.sheetSections[categoryId]?.[sectionId]?.create);
    if (!createData) throw new Error(`No creation data found for "${categoryId}.${sectionId}"`);

    const type = createData.type || target.dataset.type;
    const subType = createData.system?.subType;

    createData.name = Item.implementation.defaultName({ type, subType });
    const newItem = new Item.implementation(createData);

    // Get old items of same general category
    const oldItems = this.item.items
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
    newItem.updateSource({ sort });

    return this.item.createContainerContent(newItem.toObject(), { renderSheet: true });
  }

  /**
   * Edit Item
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    /** @type {ItemPF} */
    const item = this.item.items.get(itemId);

    item.sheet.render(true, { focus: true, editable: this.isEditable });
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
   * @param event
   * @param {HTMLElement} elem
   * @param {object} [options] - Additional options
   * @param {boolean} [options.animation=true]
   * @param root0
   * @param root0.animation
   * @param root0.rollData
   * @param {object} [options.rollData]
   */
  async _toggleItemSummary(event, elem, { animation = true, rollData } = {}) {
    // Check whether pseudo-item belongs to another collection
    const itemId = elem.dataset.itemId;
    /** @type {ItemPF} */
    const item = this.item.items.get(itemId);

    const listEl = elem.closest(".item-list[data-list]");
    const list = listEl?.dataset.list;
    const tab = listEl?.closest(".tab[data-tab]").dataset.tab;
    const expandedId = `${tab}.${list}.${itemId}`;

    rollData ??= item.defaultAction?.getRollData() ?? item.getRollData();

    const collapse = this._expandedItems.has(expandedId);
    elem.classList.toggle("expanded", !collapse);

    // Close summary
    if (collapse) {
      this._expandedItems.delete(expandedId);

      const summary = elem.querySelector(".item-summary");
      summary.inert = true;

      pf1.utils.dom.slideUp(summary, { remove: true, animate: animation });
    }
    // Open summary
    else {
      const templateData = await item.getChatData({ chatcard: false, extended: true, rollData });

      // Clear empty prop lists
      templateData.properties = templateData.properties.filter((p) => p.value);

      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/actors/parts/actor-item-summary.hbs",
        templateData
      );
      const div = document.createElement("div");
      div.innerHTML = await CONFIG.ux.TextEditor.enrichHTML(content, {
        rollData,
        secrets: this.item.isOwner,
        evaluate: false,
      });

      const summary = div.firstElementChild;
      pf1.utils.dom.slideDown(summary, { animate: animation, parent: elem });

      this._expandedItems.add(expandedId);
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipApplyDamageDialogs");
    const effectiveSkipDialog = event.shiftKey ? !skipDialogSetting : skipDialogSetting;
    if (effectiveSkipDialog) {
      this.item.deleteContainerContent(li.dataset.itemId);
    } else {
      target.disabled = true;

      const item = this.document.items.get(li.dataset.itemId);

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: {
          title: game.i18n.format("PF1.DeleteItemTitle", { name: item.name }),
          icon: "fa-solid fa-trash",
        },
        classes: ["pf1-v2", "delete-prompt", "delete-item"],
        content: `<p>${game.i18n.localize("PF1.DeleteItemConfirmation")}</p>`,
        modal: true, // Require dialog to be resolved
      });

      if (confirm) this.item.deleteContainerContent(li.dataset.itemId);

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
   * @param {HTMLElementEventMap} target
   */
  static async _onTakeItem(event, target) {
    event.preventDefault();

    if (!this.actor) throw new Error("Can not take items from containers that are not owned by an actor.");

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.item.items.get(itemId);

    const newItem = await Item.implementation.create(item.toObject(), { parent: this.actor });

    if (newItem) {
      await this.item.deleteContainerContent(item._id, { pf1: { moved: newItem.uuid } });
    }
  }

  /**
   * @override
   * @param {DragEvent} event
   */
  _onDragStart(event) {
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
        amount: parseInt(elem.nextElementSibling.textContent || elem.nextElementSibling.value),
      };
    } else if (elem.dataset.itemId) {
      const item = this.item.items.get(elem.dataset.itemId);
      dragData = {
        type: "Item",
        data: item.toObject(),
        containerId: this.item.id,
      };
      dragData.itemId = item.id;
    } else {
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
    const allowed = Hooks.call("pf1DropContainerSheetData", item, this, data);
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
   * @internal
   * @hidden
   * @param {DragEvent} event
   * @param {object} data
   * @returns {void}
   */
  async _onDropCurrency(event, data) {
    const sourceActor = await fromUuid(data.actorUuid || "");

    return pf1.applications.CurrencyTransfer.wait(
      { actor: sourceActor, container: data.containerId, alt: data.alt },
      {
        actor: this.actor,
        container: this.item,
        amount: Object.fromEntries([[data.currency, parseInt(data.amount)]]),
      }
    );
  }

  /**
   * @internal
   * @hidden
   * @param {DragEvent} event
   * @param {object} data
   */
  async _onDropItem(event, data) {
    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });

    const { actorUuid, containerId } = data;
    const droppedItem = await Item.implementation.fromDropData(data);
    let sourceActor = actorUuid ? await fromUuid(actorUuid) : null;
    sourceActor ??= droppedItem.actor;

    if (droppedItem === this.item || droppedItem === this.item.rootItem)
      throw new Error("Can not place item into itself");

    const sameActor = sourceActor && sourceActor === this.actor;

    const itemData = game.items.fromCompendium(droppedItem, {
      clearFolder: true,
      keepId: sameActor,
      clearSort: !sameActor,
    });

    // Sort item
    if (sameActor && containerId === this.item.id) {
      return this._onSortItem(event, itemData);
    }

    // Create consumable from spell
    if (itemData.type === "spell") {
      const resultData = await pf1.documents.item.ItemSpellPF.toConsumablePrompt(itemData, {
        allowSpell: false,
        actor: this.actor,
        item: droppedItem,
      });
      if (resultData) return this.item.createContainerContent(resultData);
      else return false;
    }

    // Create or transfer item
    if (droppedItem.isPhysical) {
      await this.item.createContainerContent(itemData, { renderSheet: !sameActor });
      // TODO: Verify item was created so we don't delete source item without reason

      if (sameActor) {
        if (containerId) {
          sourceActor.containerItems
            .find((i) => i.id === data.itemId && i.parentItem?.id === containerId)
            ?.parentItem.deleteContainerContent(data.itemId);
        } else {
          sourceActor.items.get(droppedItem.id)?.delete();
        }
      }
    }
  }

  /**
   * Toggle Identified for contained item
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onToggleIdentified(event, target) {
    event.preventDefault();

    if (!game.user.isGM) {
      return void ui.notifications.error(game.i18n.localize("PF1.Error.CantIdentify"));
    }

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.item.items.get(itemId);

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
   */
  static async _onDuplicateItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    /** @type {ItemPF} */
    const item = this.item.items.get(itemId);

    const itemData = item.toObject();

    delete itemData.system?.links?.children;
    delete itemData.system?.links?.charges;

    itemData._stats ??= {};
    itemData._stats.duplicateSource ||= item.uuid;

    delete itemData._id;
    itemData.name = `${itemData.name} (${game.i18n.localize("PF1.Copy")})`;
    if (item.isPhysical && !item.system.identified) {
      itemData.system.unidentified.name = `${item.system.unidentified.name} (${game.i18n.localize("PF1.Copy")})`;
    }
    if (itemData.system.links?.children) delete itemData.system.links.children;

    return this.item.createContainerContent(itemData);
  }

  /**
   * Adjust Item Quantity
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onAdjustItemQuantity(event, target) {
    event.preventDefault();

    let add = parseInt(target.dataset.quantity) || 0;
    if (add === 0) throw new Error("Missing quantity for item quantity adjust!");

    if (event.shiftKey) add *= 5;
    if (event.ctrlKey) add *= 10;

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.item.items.get(itemId);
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
  static _onUseItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").attr("data-item-id");
    /** @type {ItemPF} */
    const item = this.item.items.get(itemId);

    item.use({ ev: event });
  }

  /**
   * Convert Currency
   *
   * @internal
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onConvertCurrency(event, target) {
    event.preventDefault();

    const currencyType = target.dataset.type;

    const result = await this._convertCurrency(currencyType, { interactive: true });
    if (!result) {
      ui.notifications.warn("PF1.Currency.Convert.NoChange", { localize: true });
    }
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
    const cp = this.item.getTotalCurrency({ inLowestDenomination: true });

    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.item.update({ system: { currency } });
  }

  /** @override */
  _onSortItem(event, itemData) {
    const items = this.document.items;

    // Get the drag source and its siblings
    const source = items.get(itemData._id);

    // Get the drop target
    const dropTarget = event.target.closest(".item");
    const targetId = dropTarget ? dropTarget.dataset.itemId : null;
    const target = items.get(targetId);

    // Don't sort on yourself
    if (targetId === source.id) return;

    // Identify sibling items based on adjacent HTML elements
    const siblings = [];
    for (const el of dropTarget.parentElement.children) {
      const siblingId = el.dataset.itemId;
      if (siblingId && siblingId !== source.id) {
        const item = items.get(el.dataset.itemId);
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
    return this.item.updateContainerContents(updateData);
  }

  /**
   * Handle displaying an item card.
   *
   * @private
   * @this {ContainerSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onItemCard(event, target) {
    event.preventDefault();
    event.stopPropagation();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.item.items.get(itemId);

    return item.displayCard(undefined, { token: this.actor?.token });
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
    for (const el of content.querySelectorAll(".item-list .item")) {
      if (query.length === 0) {
        el.classList.remove("hidden");
      }

      const item = this.item.items.get(el.dataset.itemId);
      if (!item) continue;

      el.classList.toggle("hidden", !rgx.test(item.name));
    }
  }
}
