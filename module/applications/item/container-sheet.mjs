import { ItemSheetPF } from "./item-sheet.mjs";
import { getSkipActionPrompt } from "@documents/settings.mjs";
import { CurrencyTransfer } from "../currency-transfer.mjs";

export class ItemSheetPF_Container extends ItemSheetPF {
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
   * Track item updates from the actor sheet.
   *
   * @type {object[]}
   */
  _itemUpdates = [];

  constructor(...args) {
    super(...args);

    /**
     * Override item sheet initial tab.
     * Assumes first tab definition is the main tab.
     */
    this.options.tabs[0].initial = "contents"; // Doesn't actually do anything
    this._tabs[0].active = "contents"; // Actual override
  }

  static get defaultOptions() {
    const defaultOptions = super.defaultOptions;
    return foundry.utils.mergeObject(defaultOptions, {
      width: 800,
      classes: ["pf1", "sheet", "item"],
      scrollY: [...defaultOptions.scrollY, ".inventory-body"],
      dragDrop: [
        { dragSelector: "li.item[data-item-id]", dropSelector: '.tab[data-tab="contents"]' },
        { dragSelector: ".tab.changes li.change" },
        { dragSelector: "label.denomination" },
      ],
    });
  }

  static ACTIONS = {
    __proto__: null, // Evict JS prototype inheritance

    // Sheet
    toggleItemSummary: this._onItemSummary,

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
  };

  /**
   * Return a dynamic reference to the HTML template path used to render this Item Sheet
   *
   * @returns {string}
   */
  get template() {
    return "systems/pf1/templates/items/container.hbs";
  }

  /* -------------------------------------------- */

  /** @override */
  async close(options) {
    this.#searchFilter?.unbind();
    this.#searchFilter = null;

    return super.close(options);
  }

  /**
   * Prepare item sheet data
   * Start with the base item data and extending with additional properties for rendering.
   */
  async getData() {
    const context = await super.getData();

    // Limit quantity input to 1
    const quantitySidebar = context.descriptionAttributes.find((sd) => sd.id === "data-quantity");
    quantitySidebar.constraints.max = 1;

    context.units = {
      weight:
        pf1.utils.getWeightSystem() === "metric" ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
    };

    // Add filters
    context.filter = this.#searchFilter?.query;

    // Show whether the item has currency
    context.hasCurrency = Object.values(this.item.system.currency).some((o) => o > 0);

    // Prepare inventory
    this._prepareContents(context);

    // Get contents weight
    const usystem = pf1.utils.getWeightSystem();
    context.weight = {
      contents: this.item.system.weight.converted.contents,
      units: usystem === "metric" ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
    };

    // Get contents value
    const coinage = pf1.utils.currency.merge(this.item.system.currency);

    const cpValue =
      this.item.getValue({ recursive: true, sellValue: 1, inLowestDenomination: true }) -
      this.item.getValue({ recursive: false, sellValue: 1, inLowestDenomination: true }) -
      coinage;
    const cpSellValue =
      this.item.getValue({ recursive: true, inLowestDenomination: true }) -
      this.item.getValue({ recursive: false, inLowestDenomination: true }) -
      coinage;

    context.totalValue = pf1.utils.currency.split(cpValue, { pad: true });
    context.sellValue = pf1.utils.currency.split(cpSellValue, { pad: true });
    context.currency = pf1.utils.currency.split(coinage, { pad: true });

    // Set value labels
    context.labels ??= {};
    context.labels.totalValue = game.i18n.format("PF1.SplitValue", context.totalValue);
    context.labels.sellValue = game.i18n.format("PF1.SplitValue", context.sellValue);
    context.labels.currency = game.i18n.format("PF1.SplitValue", context.currency);

    context.labels.itemValue = `PF1.Currency.Inline.${pf1.config.currency.standard}`;

    return context;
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
    result.showUnidentifiedData = item.showUnidentifiedData;

    result.hasUses = item.system.uses?.max > 0;

    result.quantity = itemData.quantity || 0;
    result.isStack = result.quantity > 1;
    result.destroyed = itemData.hp?.value <= 0;
    result.isEmpty = result.quantity <= 0;
    result.isBroken = item.isBroken;

    result.price = null;

    if (!result.isEmpty && result.isCharged) {
      if (result.charges <= 0) result.isEmpty = true;
    }

    if (result.isCharged) {
      result.maxCharges = item.maxCharges;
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
    context.items = this.item.items.map((item) => this._prepareItem(item));

    context.items.sort((a, b) => (a.sort || 0) - (b.sort || 0));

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

  async _renderInner(...args) {
    const html = await super._renderInner(...args);

    // Re-open item summaries
    for (const itemId of this._expandedItems) {
      // Only display summaries of items that are still present
      if (this.document.items.has(itemId)) {
        const elem = html.find(`.item-list>.item[data-item-id="${itemId}"]`)[0];
        if (elem) this._toggleItemSummary(elem, { animation: false });
      } else {
        // Delete itemIds belonging to items no longer found in the actor
        this._expandedItems.findSplice((o) => o === itemId);
      }
    }

    return html;
  }

  activateListeners(html) {
    super.activateListeners(html);

    // Search box
    if (!this.#searchFilter) {
      const searchInput = html[0].querySelector("input[type='search']");
      this.#searchFilter ??= new foundry.applications.ux.SearchFilter({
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
   * @this {ItemSheetPF_Container}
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
    const sort = oldItems.reduce((max, i) => Math.max(max, i.sort || 0), 0) + CONST.SORT_INTEGER_DENSITY;
    newItem.updateSource({ sort });

    return this.item.createContainerContent(newItem.toObject(), { renderSheet: true });
  }

  /**
   * Edit Item
   *
   * @private
   * @this {ItemSheetPF_Container}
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
   * Expand Item Summary
   *
   * @private
   * @this {ItemSheetPF_Container}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onItemSummary(event, target) {
    event.preventDefault();

    const li = target.closest(".item[data-item-id]");

    this._toggleItemSummary(li);
  }

  /**
   * Toggle Item Summary
   *
   * @internal
   * @param {HTMLElement} elem
   * @param {object} [options] - Additional options
   * @param {boolean} [options.animation=true]
   * @param {object} [options.rollData]
   */
  async _toggleItemSummary(elem, { animation = true, rollData } = {}) {
    // Check whether pseudo-item belongs to another collection
    const itemId = elem.dataset.itemId;
    /** @type {ItemPF} */
    const item = this.item.items.get(itemId);

    const listEl = elem.closest(".item-list[data-list]");
    const list = listEl?.dataset.list;
    const tab = listEl?.closest(".tab[data-tab]").dataset.tab;
    const expandedId = `${tab}.${list}.${itemId}`;

    rollData ??= item.defaultAction?.getRollData() ?? item.getRollData();

    const collapse = elem.classList.contains("expanded");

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

      div.classList.add("item-summary-container"); // Required for pf1.utils.dom.slideDown to behave nicely
      // Following is better behaviour but it causes the slide animation to fail.
      // TODO: Make the slide animation not be so picky
      //div = div.firstElementChild; // The template has only one root element
      div.style.display = "none";

      elem.append(div);

      pf1.utils.dom.slideDown(div, { animate: animation });

      this._expandedItems.add(expandedId);
    }
    elem.classList.toggle("expanded", !collapse);
  }

  /**
   * Delete Item
   *
   * @private
   * @this {ItemSheetPF_Container}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteItem(event, target) {
    event.preventDefault();

    if (target.disabled) return;

    const li = event.currentTarget.closest(".item");
    if (getSkipActionPrompt()) {
      this.item.deleteContainerContent(li.dataset.itemId);
    } else {
      target.disabled = true;

      const item = this.document.items.get(li.dataset.itemId);

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.format("PF1.DeleteItemTitle", { name: item.name }) },
        classes: ["pf1-v2", "delete-item"],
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
   * @this {ItemSheetPF_Container}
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
        type: "Currency",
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
      case "Currency": {
        return this._onDropCurrency(event, data);
      }
      case "pf1Change": {
        return this._onChangeDrop(event, data);
      }
    }
  }

  /**
   * @internal
   * @param {DragEvent} event
   * @param {object} data
   * @returns {void}
   */
  async _onDropCurrency(event, data) {
    const sourceActor = await fromUuid(data.actorUuid || "");

    return new CurrencyTransfer(
      { actor: sourceActor, container: data.containerId, alt: data.alt },
      {
        actor: this.actor,
        container: this.item.id,
        amount: Object.fromEntries([[data.currency, parseInt(data.amount)]]),
      }
    ).render(true);
  }

  /**
   * @internal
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
      });
      if (resultData) return this.item.createContainerContent(resultData);
      else return false;
    }

    // Create or transfer item
    if (droppedItem.isPhysical) {
      await this.item.createContainerContent(itemData);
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
   * @this {ItemSheetPF_Container}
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
   * @this {ItemSheetPF_Container}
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
   * @this {ItemSheetPF_Container}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onAdjustItemQuantity(event, target) {
    event.preventDefault();

    let add = parseInt(target.dataset.quantity) || 0;
    if (add == 0) throw new Error("Missing quantity for item quantity adjust!");

    if (event.shiftKey) add *= 5;
    if (event.ctrlKey) add *= 10;

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.item.items.get(itemId);
    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const curQuantity = item.system.quantity || 0;
    let newQuantity = Math.max(0, curQuantity + add);

    if (item.type === "container") newQuantity = Math.min(newQuantity, 1);
    if (curQuantity === newQuantity) return;

    return item.update({ "system.quantity": newQuantity });
  }

  /**
   * Use Item
   *
   * @private
   * @this {ItemSheetPF_Container}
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

  async _setItemUses(event) {
    event.preventDefault();
    const el = event.currentTarget;
    const itemId = el.closest(".item").dataset.itemId;
    const item = this.item.items.get(itemId);

    const value = Number(el.value);
    this.setItemUpdate(item._id, "system.uses.value", value);

    // Update on lose focus
    if (event.originalEvent instanceof MouseEvent) {
      el.addEventListener("pointerleave", () => this._updateItems(), { passive: true, once: true });
    } else this._updateItems();
  }

  async _updateItems() {
    const promises = [];

    const updates = this._itemUpdates;
    this._itemUpdates = [];

    for (const data of updates) {
      const item = this.item.items.get(data._id);
      if (!item) continue;

      delete data._id;
      if (item.testUserPermission(game.user, "OWNER")) promises.push(item.update(data));
    }

    return Promise.all(promises);
  }

  setItemUpdate(id, key, value) {
    let obj = this._itemUpdates.find((o) => o._id === id);
    if (!obj) {
      obj = { _id: id };
      this._itemUpdates.push(obj);
    }

    obj[key] = value;
  }

  /**
   * Convert Currency
   *
   * @internal
   * @this {ItemSheetPF_Container}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onConvertCurrency(event, target) {
    event.preventDefault();

    const currencyType = target.dataset.type;

    const result = await this.item.convertCurrency(currencyType, { interactive: true });
    if (!result) {
      ui.notifications.warn("PF1.Currency.Convert.NoChange", { localize: true });
    }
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
    if (siblings.length == 0) return;

    // Perform the sort
    const sortUpdates = SortingHelpers.performIntegerSort(source, { target, siblings });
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
   * @this {ItemSheetPF_Container}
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
