/**
 * Abstract actor sheet for all actor types.
 *
 * @hideconstructor
 */
export class ActorSheetPF extends foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.sheets.ActorSheet
) {
  #controller;

  /**
   * Track the set of item filters which are applied
   *
   * @internal
   * @type {Record<string, Record<string, Set<string>>>}
   */
  _filters = {
    sections: {},
  };

  /**
   * Search filters
   */
  #searchFilters = {};

  /**
   * Track item updates from the actor sheet.
   *
   * @internal
   * @type {object[]}
   */
  _itemUpdates = [];

  /**
   * Track hidden elements of the sheet.
   *
   * @internal
   * @type {Record<string, boolean>}
   */
  _hiddenElems = {};

  /**
   * IDs of expanded items.
   *
   * @internal
   * @private
   * @type {Set<string>}
   */
  _expandedItems = new Set();

  /**
   * @internal
   * @type {Record<string,string>}
   */
  _activeEdits = {};

  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["pf1", "actor"],
    window: {
      icon: "fa-solid fa-person",
      resizable: true,
    },
    position: {
      //
    },
    scrollY: [
      ".combat-attacks",
      ".item-groups-list",
      ".skills-list",
      ".traits",
      ".actor-notes",
      ".editor-content[data-edit='system.details.biography.value']",
    ],
    dragDrop: [
      { dragSelector: "li.skill[data-skill]" },
      { dragSelector: ".saving-throw[data-save]" },
      { dragSelector: ".attribute[data-attribute]" },
      { dragSelector: ".attribute.attack[data-attribute]" },
      { dragSelector: "li.generic-defenses[data-drag]" },
      { dragSelector: ".ability-scores .ability[data-ability]" },
      { dragSelector: ".spellcasting-concentration[data-drag]" },
      { dragSelector: ".spellcasting-cl" },
    ],
    form: {
      submitOnChange: true,
    },
    actions: {
      // Sheet
      toggleMode: this._onToggleMode,
      toggleFilter: this._onToggleFilter,
      toggleItemSummary: { handler: this._onItemSummary, buttons: [0, 2] },

      // Actor
      rollSave: this._onRollSavingThrow,
      rollInit: this._onRollInitiative,
      rollAbility: this._onRollAbilityTest,
      rollBAB: this._onRollBAB,
      useGenericAttack: this._onUseGenericAttack,

      selectAlignment: this._onSelectAlignment,

      defensesCard: this._onDefensesCard,

      // Classes
      levelUp: this._onLevelUp,

      // Items
      useItem: this._onUseItem,
      useQuickItem: { handler: this._onQuickUseItem, buttons: [0, 2] },
      editItem: this._onEditItem,
      editItemContext: { handler: this._onEditItem, buttons: [2] },
      createItem: this._onCreateItem,
      deleteItem: this._onDeleteItem,
      giveItem: this._onGiveItem,
      splitItem: this._onSplitItemStack,
      dupeItem: this._onDuplicateItem,

      adjustQuantity: this._onAdjustItemQuantity,

      equipItem: this._onEquipItem,
      carryItem: this._onCarryItem,

      displayItemCard: this._onItemCard,

      toggleIdentified: this._onToggleIdentified,

      // Currency
      convertCurrency: this._onConvertCurrency,

      // Skills
      rollSkill: this._onRollSkill,

      createSkill: this._onCreateSkill,
      createSubSkill: this._onCreateSubSkill,
      editSkill: this._onEditSkill,
      deleteSkill: this._onDeleteSkill,

      // Conditions
      toggleCondition: { handler: this._onToggleCondition, buttons: [0, 2] },
      editCondition: this._onEditCondition,

      // Magic
      rollCasterLevel: this._onRollCasterLevel,
      rollConcentration: this._onRollConcentration,
      togglePrepared: this._onTogglePrepared,
      spellConfig: this._onToggleSpellConfig,

      // Traits
      editSenses: this._onSensesSelector,
      editTraits: this._onTraitSelector,
      editResistances: this._onResistanceSelector,

      // Tools
      rest: this._onRest,
      pointBuy: this._onPointBuyCalculator,
      manageSpellbooks: this._onManageSpellbooks,
      journal: this._onOpenJournal,
      browse: this._onCompendiumBrowser,
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    return this.document.name;
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = `${this.constructor.name}-${options.document.uuid.replaceAll(".", "-")}`;

    return options;
  }

  static PARTS = {
    form: {
      root: true,
      template: null, // Defined in _configureRenderParts() instead
      scrollable: [
        // Classes
        ".tab.summary .classes-body .item-groups-list",
        // Traits
        ".tab.attributes .traits",
        // Combat
        ".tab.combat .attacks-body .item-groups-list",
        // Inventory
        ".tab.inventory .inventory-body .item-groups-list",
        // Features
        ".tab.features .feats-body .item-groups-list",
        // Skill lists
        ".tab.skillset .skills-list.adventure",
        ".tab.skillset .skills-list.background",
        // Spells
        // must be handled dynamically in _configureRenderParts()
        // Buffs
        ".tab.buffs .buffs-body .item-groups-list",
        // Biography
        ".tab.biography .editor-content",
        ".tab.biography prose-mirror",
        // Notes
        ".tab.notes .editor-content",
        ".tab.notes prose-mirror",
        // Settings
        ".tab.settings",
      ],
      templates: [
        "systems/pf1/templates/actors/parts/actor-summary.hbs",
        "systems/pf1/templates/actors/parts/actor-level.hbs",
        "systems/pf1/templates/actors/parts/actor-traits.hbs",
        "systems/pf1/templates/actors/parts/actor-inventory.hbs",
        "systems/pf1/templates/actors/parts/actor-currency.hbs",
        "systems/pf1/templates/actors/parts/actor-item-nav-filters.hbs",
        "systems/pf1/templates/actors/parts/actor-features.hbs",
        "systems/pf1/templates/actors/parts/actor-spellbook-tab.hbs",
        "systems/pf1/templates/actors/parts/actor-spellbook-issues.hbs",
        "systems/pf1/templates/actors/parts/actor-spellbook.hbs",
        "systems/pf1/templates/actors/parts/actor-skills-front.hbs",
        "systems/pf1/templates/actors/parts/actor-skills.hbs",
        "systems/pf1/templates/actors/parts/actor-combat.hbs",
        "systems/pf1/templates/actors/parts/actor-defenses_tables.hbs",
        "systems/pf1/templates/actors/parts/actor-buffs.hbs",
        "systems/pf1/templates/actors/parts/actor-attributes.hbs",
        "systems/pf1/templates/actors/parts/actor-settings.hbs",
        "systems/pf1/templates/actors/parts/actor-settings-ability-scores.hbs",
        "systems/pf1/templates/actors/parts/actor-item-summary.hbs",
        "systems/pf1/templates/internal/item-search.hbs",
        "systems/pf1/templates/internal/table_magic-items.hbs",
        "systems/pf1/templates/tooltips/source-breakdown-tooltip.hbs",
        "systems/pf1/templates/tooltips/item-weight-tooltip.hbs",
      ],
    },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    let config = super._getTabsConfig(group);

    // Prevent mutation of the static and infecting other sheets
    if (config === this.constructor.TABS[group]) {
      config = { ...config, tabs: [...config.tabs] };
    }

    if (group === "primary") {
      if (this.isPlay) {
        // Remove settings tab in play mode
        config.tabs.findSplice((t) => t.id === "settings");
      }
    }

    return config;
  }

  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    if (options.isFirstRender) {
      this.#EDIT = options.editMode === true;
      if (options.renderContext === "createActor") this.#EDIT = true;

      // Assume edit mode with no classes
      if (this.document.itemTypes.class.size === 0) this.#EDIT = true;
    }

    if (!this.isEditable) this.#EDIT = false;
  }

  /**
   * @override
   * @hidden
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    for (const bookId of Object.keys(this.actor.system._source.spells ?? {})) {
      parts.form.scrollable.push(`.tab.spellbook-group[data-tab="${bookId}"] .item-groups-list`);
    }

    return parts;
  }

  #INTERACT_COOLDOWN = 100; // ms
  #LAST_INTERACTION = -Infinity;
  /**
   * Test if interaction should be blocked to eliminate doubleclicks or similar.
   *
   * @internal
   * @param {PointerEvent} event
   * @returns {boolean} - True if should lock, false otherwise.
   */
  _interactionBlock(event) {
    if (event?.detail === 2) return true;
    const now = Date.now();
    if (this.#LAST_INTERACTION + this.#INTERACT_COOLDOWN > now) return true;
    this.#LAST_INTERACTION = now;
    return false;
  }

  /**
   * @override
   * @hidden
   */
  _tearDown(options) {
    super._tearDown(options);

    for (const sf of Object.values(this.#searchFilters)) sf.unbind();
    this.#searchFilters = {};

    this.#controller?.abort();
  }

  /**
   * @override
   * @hidden
   */
  async _syncPartState(partId, htmlElement, priorElement, state) {
    await super._syncPartState(partId, htmlElement, priorElement, state);

    const html = htmlElement;

    // Re-open item summaries
    for (const expandedId of this._expandedItems) {
      const [tab, listId, itemId] = expandedId.split(".");
      // Only display summaries of items that are still present
      let elem;
      if (this.actor.items.has(itemId)) {
        let parent = html.querySelector(`.tab[data-tab='${tab}']`);
        if (listId) parent = parent.querySelector(`.item-list[data-list='${listId}']`);
        elem = parent?.querySelector(`.item[data-item-id="${itemId}"]`);
      }

      if (elem) this._toggleItemSummary(null, elem, { animation: false });
      // Delete IDs belonging to items no longer found in the actor
      else this._expandedItems.delete(expandedId);
    }
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const isOwner = this.actor.isOwner;

    const isMetricDist = pf1.settings.distance.metric;

    const context = {
      ...(await super._prepareContext(options)),
      edit: this.isEdit,
      play: this.isPlay,
      actor: this.actor,
      system: this.actor.system,
      source: this.actor._source.system,
      schema: this.actor.system.schema,
      document: this.actor,
      effects: this.actor.effects,
      options: this.options,
      owner: isOwner,
      itemTypes: this.actor.itemTypes,
      limited: this.actor.limited,
      editable: this.isEditable,
      cssClass: isOwner ? "editable" : "locked",
      isCharacter: this.actor.type === "character",
      hasHD: true,
      config: pf1.config,
      isGM: game.user.isGM,
      sourceData: {},
      units: {
        weight: pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
        distance: {
          tactical: isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
          overland: isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi,
        },
      },
      unchainedActions: game.settings.get("pf1", "unchainedActionEconomy"),
      choices: {},
      settings: {
        metric: pf1.settings.distance.metric,
      },
      tabs: {},
      labels: this.actor.getLabels() ?? {},
    };

    for (const groupId of Object.keys(this.constructor.TABS)) {
      context.tabs[groupId] = this._prepareTabs(groupId);
    }

    for (const items of Object.values(context.itemTypes)) {
      items.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    }

    const rollData = this.actor.getRollData();
    context.rollData = rollData;

    // Currency
    context.currency = pf1.utils.currency.types();
    for (const [cid, cdata] of Object.entries(context.currency)) {
      cdata.value = this.actor.system.currency?.[cid];
      cdata.alt = this.actor.system.altCurrency?.[cid];
      context.hasCurrency ||= cdata.value > 0;
      context.hasAltCurrency ||= cdata.alt > 0;
    }

    // The Actor and its Items
    context.token = this.token;

    context.filters = this._filters;

    // Add inventory value
    {
      const cpValue = this.calculateTotalItemValue({ inLowestDenomination: true, recursive: true });
      const baseUnit = pf1.config.currency.base;
      context.labels.totalValue = game.i18n.format("PF1.TotalItemValue", {
        currencies: pf1.utils.currency.format({ [baseUnit]: cpValue }),
      });
    }

    // Prepare owned items
    this._prepareItems(context);

    // Fetch the game settings relevant to sheet rendering.
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get("pf1", "healthConfig");
    context.healthConfig = hpConfig.getActorConfig(this.actor);
    context.useWoundsAndVigor = context.healthConfig.rules.useWoundsAndVigor;

    // Determine hidden elements
    this._prepareHiddenElements();
    context.hiddenElems = this._hiddenElems;

    // Return data to the sheet
    return context;
  }

  /**
   * Prepare item data for display.
   *
   * @protected
   * @param {pf1.documents.item.ItemPF} item - Original document
   * @returns {object} - Data fed to the sheet
   */
  static _prepareItem(item) {
    const { name, _id, img, sort, type, subType } = item;

    /** @type {pf1.models.item.abstract.BaseItemModel} */
    const system = item.system;

    const defaultAction = item.defaultAction;
    const rollData = defaultAction?.getRollData() ?? item.getRollData?.() ?? {};

    const typeLabelId = `PF1.Subtypes.Item.${type}.${subType}.Single`;

    const result = {
      name,
      id: _id,
      img,
      type,
      subType,
      typeLabel: game.i18n.has(typeLabelId) ? game.i18n.localize(typeLabelId) : undefined,
      sort,
      document: item,
      defaultAction,
      system,
      isActive: system.isActive,
      disabled: undefined,

      isPhysical: item.isPhysical,
      isPhysicalLike: system.isQuasiPhysical ?? false,
      isSingleUse: system.isSingleUse,
      isCharged: system.isCharged,

      labels: item.getLabels?.({ actionId: defaultAction?.id, rollData }) ?? {},
      hasAction: !!defaultAction,
      showIdentified: system.showIdentified !== false,
      // Some non-physical items simulate broken state
      isBroken: system.isBroken ?? false,

      uses: {
        resource: false,
        value: null,
        max: null,
        unlimited: null,
        hasUses: false,
      },

      // Type specific data
      xpUnbound: undefined,

      // Physical only
      isStack: false,
      destroyed: false,
      isEmpty: false,
    };

    result.disabled = !result.isActive;

    if (result.isCharged) {
      result.uses.resource = !result.isSingleUse;
      result.uses.value = system.charges;
      result.uses.max = system.maxCharges;
      result.uses.unlimited = !Number.isFinite(result.uses.max);
    }

    if (defaultAction) {
      result.hasAttack = defaultAction.hasAttack;
      result.hasRange = defaultAction.hasRange;
      result.hasDamage = defaultAction.hasDamage;
      if (result.hasRange) {
        result.range = { ...defaultAction.range };
        result.range.min = defaultAction.getRange({ type: "min", rollData });
        result.range.max = defaultAction.getRange({ type: "max", rollData });
      }

      if (result.hasAttack) {
        const attacks = defaultAction.getAttacks({
          full: true,
          resolve: true,
          conditionals: true,
          bonuses: true,
          rollData,
        });
        const attackBonuses = attacks.map((atk) => atk.bonus);
        result.attackArray = attackBonuses;
        const highest = Math.max(...attackBonuses); // Highest bonus, with assumption the first might not be that.
        result.attackSummary = `${attackBonuses.length} (${highest < 0 ? highest : `+${highest}`}${
          attacks.length > 1 ? "/…" : ""
        })`;
      }

      result.ammo = {
        used: !!defaultAction.ammo?.type,
        left: null,
      };

      if (result.ammo.used && defaultAction.ammo?.cost > 0) {
        result.ammo.left = item.actor?.items.get(system.ammo?.default)?.system.quantity ?? 0;
      }
    }

    if (pf1.utils.dev.isPhysical(system)) {
      // Do not disable physical items by active state
      result.disabled = false;

      result.isStack = system.quantity > 1;
      result.destroyed = system.isDestroyed;
      result.isEmpty = system.quantity === 0;

      if (result.destroyed) result.disabled = true;
    }

    /*
    if (result.isActive && result.isCharged && !result.isSingleUse) {
      // TODO: Do charge test in action selection instead of here
      //const smallestUsage = Math.min(...item.actions.map((a) => a.getChargeCost()));
      //const itemCharges = result.uses?.value != null ? result.uses.value : 1;
      //if (itemCharges < smallestUsage) result.empty = true;
    }
    */

    // Do not count unequipped physical items as disabled
    if (result.isPhysical && item.system.activeState === false) {
      result.disabled = false;
    }

    if (item.type === "class") {
      result.xpUnbound = pf1.config.xpUnboundClasses.has(item.subType);
    }

    return result;
  }

  /**
   * Prepare item section
   *
   * @abstract
   * @param {object} section
   */
  _prepareSection(section) {}

  /**
   * @protected
   * @param {object} item - Item render data
   * @param {object} section - Item section
   * @param {ReturnType<typeof this._prepareContext>} context - Render context
   */
  _prepareItemForSection(item, section, context) {
    const template = `PF1.Currency.Inline.${this.itemValueDenomination}`;
    const { rate } = pf1.utils.currency.types()[this.itemValueDenomination];

    if (section.interface.value) {
      let stack = item.document.system.getValue({ single: false, recursive: true });
      // Convert to standard currency
      stack /= rate;
      // Apply precision constraints
      let precision = 2;
      if (stack >= 100) precision = 1;
      else if (stack >= 2_000) precision = 0;
      stack = pf1.utils.limitPrecision(stack, precision);

      const label = game.i18n.format(template, { value: pf1.utils.i18n.numberFormat(stack) });

      item.price = {
        label,
        value: item.document.system.getValue?.({ single: true, recursive: false }) ?? 0,
        stack,
      };
    }
  }

  /**
   * Which currency denomination to use for items
   *
   * @type {CoinType}
   */
  get itemValueDenomination() {
    return pf1.config.currency.standard;
  }

  /* -------------------------------------------- */

  /**
   * Determine if this actor is in character generation state.
   *
   * @private
   * @returns {boolean} True if character generation guides are desirable.
   */
  get inCharacterGeneration() {
    return (
      this.actor.system.attributes.hd.total <= 1 ||
      Object.values(this.actor.system.abilities).every((abl) => abl.value === 10)
    );
  }

  _prepareHiddenElements() {
    // Hide spellbook info
    const spellbooks = this.actor.system.spells ?? {};
    for (const k of Object.keys(spellbooks)) {
      const key = `spellbook-info_${k}`;
      if (this._hiddenElems[key] == null) this._hiddenElems[key] = true;
    }
  }

  _prepareSenseLabels() {
    const result = {};

    const senses = this.actor.system.traits.senses ?? {};

    for (const [key, value] of Object.entries(senses)) {
      switch (key) {
        case "ll":
          if (senses[key].enabled) {
            result[key] = {
              label: pf1.config.senses[key],
              cssId: key,
            };
          }
          break;

        case "si":
        case "sid":
          if (senses[key]) {
            result[key] = {
              label: pf1.config.senses[key],
              cssId: key,
            };
          }
          break;

        case "custom":
          if (value?.length > 0) {
            const values = value
              .split(pf1.const.re.traitSeparator)
              .map((c) => c.trim())
              .filter(Boolean);
            let idx = 0;
            for (const value of values) {
              result[`custom${idx++}`] = {
                label: value,
                cssId: pf1.utils.createTag(value, { allowUpperCase: true, camelCase: true }),
                custom: true,
                cssClass: "custom",
              };
            }
          }
          break;

        default:
          if (value.total > 0) {
            const [distance, units] = pf1.utils.convertDistance(value.total);
            const range = game.i18n.format("PF1.Range.Format", {
              distance,
              units: pf1.config.measureUnitsShort[units],
            });
            result[key] = {
              label: `${pf1.config.senses[key]} ${range}`, // TODO: i18n
              cssId: key,
            };
          }
          break;
      }
    }

    return result;
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers
  /* -------------------------------------------- */

  /**
   * Small delay to prevent click-through, such as from opening the sheet from a token with triple click (e.g. faulty mouse or user)
   */
  static INPUT_LOCKOUT = 150;

  /**
   * @override
   * @hidden
   * @param {ReturnType<typeof this._prepareContext>} context - Render context
   */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);

    const html = this.element.querySelector(".window-content");
    html.dataset.tooltipClass = "pf1";

    this.form.inert = true;
    setTimeout(() => {
      this.form.inert = false;
    }, this.constructor.INPUT_LOCKOUT);
  }

  /**
   * @override
   * @hidden
   * @param {ReturnType<typeof this._prepareContext>} context - Render context
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#resetPending();
    this.#refreshMode();

    this.#controller?.abort();
    this.#controller = new AbortController();

    const editable = this.isEditable;
    const system = this.actor.system;

    const html = this.element.querySelector(".window-content");

    // Generic listeners
    html.addEventListener("click", this.#onClick.bind(this), { signal: this.#controller.signal });
    html.addEventListener("change", this.#onChange.bind(this), { signal: this.#controller.signal });
    html.addEventListener("wheel", this.#onWheel.bind(this), { signal: this.#controller.signal, passive: true });

    html.addEventListener("pointerenter", this._onPointerEnter.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });
    html.addEventListener("pointerleave", this._onPointerLeave.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });

    // TODO: Make this trinary generic
    const qdrIn = html.querySelector(".tab.attributes .quadruped input");
    if (qdrIn) {
      const qdr = system.attributes?.quadruped ?? false;
      const rqdr = this.actor.race?.system.quadruped ?? false;
      if (qdr !== rqdr && !qdr) qdrIn.indeterminate = true;
    }

    // Activate Item Filters
    const filterLists = html.querySelectorAll(".filter-list");
    for (const el of filterLists) {
      this._initializeFilterItemList(el);
    }

    // Search boxes
    for (const searchInput of html.querySelectorAll("input[type='search']")) {
      const tab = searchInput.closest(".tab");
      const tabId = tab.dataset.tab;
      if (!this.#searchFilters[tabId]) {
        this.#searchFilters[tabId] = new foundry.applications.ux.SearchFilter({
          callback: this.#onSearchFilter.bind(this),
          contentSelector: ".item-groups-list",
          inputSelector: "input[type='search']",
        });
      }

      this.#searchFilters[tabId].bind(tab);
    }

    // Disable span inputs
    if (!editable) {
      for (const el of html.querySelectorAll("span.text-box")) {
        el.classList.add("readonly");
      }
    }
  }

  /**
   * Click handler
   *
   * @param {PointerEvent} event
   */
  #onClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) this._onClick(event, event.target);
  }

  /**
   * Non-action button clicks
   *
   * @hidden
   * @protected
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target - Click target
   * @returns {boolean} - True if the click was handled, false otherwise
   */
  _onClick(event, target) {
    switch (target.tagName) {
      // <input> handler
      case "INPUT":
        // Select the whole text on click
        if (target.classList.contains("select-on-click")) {
          target.select();
          return true;
        }
        break;
      // <span> handler
      case "SPAN":
        // Originally matched span.text-box.value, simplified here
        // TODO: Reduce the cases where these are recognized
        if ((target.dataset.for || target.hasAttribute("name")) && target.classList.contains("text-box")) {
          this._onSpanTextInput(event, target);
          return true;
        }
        break;
    }

    return false;
  }

  /**
   * Handle change events
   *
   * @param {Event} event
   */
  #onChange(event) {
    const target = event.target;

    if (!target.name) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      this._onChange(event, target);
    }
  }

  /** @override */
  _onChangeInput(event) {
    if (!event.target.name) return; // Prevent submission on nameless inputs
    super._onChangeInput(event);
  }

  /**
   * Nameless Change Event
   *
   * Handler for any change event that did not target an element with name.
   *
   * @abstract
   * @param {Event} event
   * @param {HTMLElement} target
   * @returns {boolean} - True if the change was handled, false otherwise.
   */
  async _onChange(event, target) {
    const updateTarget = target.dataset.for;
    if (!updateTarget) return;

    const [scope, id, subject] = updateTarget.split(".");

    if (scope === "item") {
      const item = this.actor.items.get(id);
      if (!item) throw new Error(`Could not find item ${id}`);

      switch (subject) {
        case "active":
          // console.debug(`PF1 | Updating item "${item.id}" active state from`, item.activeState, "to", target.checked);
          if (target.type === "checkbox") {
            target.disabled = true;
            try {
              await item.setActive(target.checked);
            } finally {
              // In case update failed, reset state
              target.disabled = false;
              target.checked = item.system.activeState;
            }
            return true;
          }
          return false;
      }
    }

    return false;
  }

  /** Pending events */
  #PENDING = {
    leave: {},
  };

  #resetPending() {
    this.#PENDING.leave = {};
  }

  /**
   * Wheel Handler
   *
   * @param {WheelEvent} event
   */
  #onWheel(event) {
    if (!event.ctrlKey) return; // Require control to be held

    const target = event.target;
    if (!target.classList.contains("wheel-adjust")) return;

    const { min, max } = target.dataset;
    const name = target.name || target.getAttribute("name");
    const wheelStep = target.dataset.wheelStep || target.step;
    if (!wheelStep || !name) return;

    const isInput = target instanceof HTMLInputElement;
    const value = isInput ? parseFloat(target.value) : parseFloat(target.textContent);
    if (Number.isNaN(value)) return;

    const increase = -Math.sign(event.deltaY);
    const amount = parseFloat(wheelStep) || 1;

    const minValue = min?.length ? parseInt(min) : -Infinity;
    const maxValue = max?.length ? parseInt(max) : Infinity;
    const newValue = Math.clamp(value + amount * increase, minValue, maxValue);

    if (isInput) {
      target.value = newValue;
    } else {
      target.textContent = `${newValue}`;
    }

    if (!this.#PENDING.leave[name]) {
      this.#PENDING.leave[name] = true;

      target.addEventListener("pointerleave", () => this._onFinishWheelUpdate(target), {
        passive: true,
        once: true,
        signal: this.#controller.signal,
      });
    }
  }

  /**
   * @hidden
   * @internal
   */
  static WHEEL_UPDATE_SCOPES = ["item"];

  /**
   * Finalize Wheel Update
   *
   * @protected
   * @param {HTMLElement} target
   * @returns {object | void} - object with wheel element info, undefined if this is not valid element
   */
  async _onFinishWheelUpdate(target) {
    const updateTarget = target.dataset.for;
    delete this.#PENDING.leave[updateTarget];

    const isInput = target instanceof HTMLInputElement;

    const strValue = isInput ? target.value : target.textContent;
    let value = parseFloat(strValue);
    if (Number.isNaN(value)) throw new Error("Wheel update resulted in invalid value!");

    // Direct update?
    if (target.name) {
      value = this._preCommitSpanTextValue(target.name, value, strValue, target);
      console.debug("PF1 | Updating", target.name, "to", value, `[${strValue}]`);
      return this.actor.update({ [target.name]: value });
    }

    // Indirect update
    const [scope, id, subject] = updateTarget.split(".");

    if (!this.constructor.WHEEL_UPDATE_SCOPES.includes(scope))
      throw new Error(`Unsupported wheel update scope: ${scope}`);

    if (scope === "item") {
      const item = this.actor.items.get(id);
      if (!item) throw new Error(`Item "${id}" not found!`);

      switch (subject) {
        case "uses":
          // console.debug(`PF1 | Updating item "${item.id}" uses from`, item.system.uses?.value || 0, "to", value);
          item.addCharges(value - item.charges);
          return;
        case "level":
          // console.debug(`PF1 | Updating item "${item.id}" level from`, item.system.level || 0, "to", value);
          item.update({ "system.level": value });
          return;
        case "casts":
          // console.debug(`PF1 | Updating item "${item.id}" casts from`, item.system.preparation?.value || 0, "to", value);
          item.update({ "system.preparation.value": value });
          return;
        case "prepared":
          // console.debug(`PF1 | Updating item "${item.id}" preparation from`, item.system.preparation?.max || 0, "to", value);
          item.update({ "system.preparation.max": value });
          return;
        default:
          throw new Error(`Unhandled! ${target.dataset.for}`);
      }
    }

    // Return info, in case this was unhandled, to inheritors
    return { scope, id, subject, value };
  }

  /**
   * Pointer Enter event handler delegate
   *
   * @hidden
   * @internal
   * @param {PointerEvent} event
   */
  _onPointerEnter(event) {
    const target = event.target;

    if (target.dataset.tooltipExtended) {
      this._onActivateExtendedTooltip(event, target);
    } else if (target.dataset.hover) {
      this._onActivateSimpleTooltip(event, target);
    }
  }

  /**
   * Pointer Leave event handler delegate
   *
   * @hidden
   * @internal
   * @param {PointerEvent} event
   */
  _onPointerLeave(event) {
    const target = event.target;

    if (target.dataset.tooltipExtended || target.dataset.hover) {
      game.tooltip.deactivate();
      return;
    }
  }

  /**
   * Dynamic Tooltips
   *
   * @experimental
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {boolean} - If tooltip was handled
   */
  _onActivateSimpleTooltip(event, target) {
    // Dynamic tooltips
    switch (target.dataset.hover) {
      case "weight":
        this._onWeightTooltip(event, target);
        return true;
    }

    return false;
  }

  /**
   * Weight Tooltips
   *
   * @todo Convert into extended tooltip?
   *
   * @experimental
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  async _onWeightTooltip(event, target) {
    const { itemId } = target.closest("[data-item-id]").dataset;
    /** @type {pf1.documents.item.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} */
    const item = this.actor.items.get(itemId);
    if (!item?.isPhysical) return;

    const system = item.system;

    const unit = pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs;

    const template = document.createElement("template");
    template.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1/templates/tooltips/item-weight-tooltip.hbs",
      {
        quantity: system.quantity,
        ...system.weight.converted,
        unit,
      }
    );

    game.tooltip.activate(target, {
      html: template.content,
      direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.LEFT,
      cssClass: "pf1",
    });
  }

  /**
   * Handle extended tooltip on hover activation.
   *
   * Async to reduce UX impact.
   *
   * @private
   * @param target
   * @param {Event} event
   */
  async _onActivateExtendedTooltip(event, target) {
    const id = target.dataset.tooltipExtended;
    if (!id) return;

    /** @type {SourceTooltipContext} */
    const context = { actor: this.actor, bonusTypes: pf1.config.bonusTypes, config: pf1.config };
    await this._getTooltipContext(id, context);

    context.sources = context.sources?.filter((list) => list.sources?.length > 0);
    // TODO: Filter out sources that give +0
    // TODO: Mark some sources to be kept despite +0

    // Ignore empty tooltips
    if (
      !(
        context.header ||
        context.hint ||
        context.paths?.length > 0 ||
        context.sources?.length > 0 ||
        context.details?.length > 0 ||
        context.notes?.length > 0
      )
    ) {
      return;
    }

    const template = document.createElement("template");
    template.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1/templates/tooltips/source-breakdown-tooltip.hbs",
      context
    );

    Hooks.callAll("renderPF1ExtendedTooltip", this, id, template);

    game.tooltip.activate(target, {
      html: template.content,
      cssClass: "pf1 source-breakdown",
      direction: target.dataset.tooltipDirection || undefined,
    });
  }

  /**
   * @protected
   * @param {string} fullId - Target ID
   * @param {SourceTooltipContext} context - Context object to store data into
   * @throws {Error} - If provided ID is invalid.
   */
  async _getTooltipContext(fullId, context) {
    /** @type {ActorPF} */
    const actor = this.actor,
      system = actor.system;

    // Lazy roll data
    const lazy = {
      get rollData() {
        this._cache ??= actor.getRollData();
        return this._cache;
      },
    };

    const getNotes = async (context, all = true) => {
      const notes = await actor.getContextNotesParsed(context, { all, rollData: lazy.rollData, roll: false });
      return notes.map((n) => n.text);
    };

    let header, subHeader, hint;
    /** @type {Array<SourceDetail>} */
    const details = [];
    /** @type {Array<SourcePath>} */
    const paths = [];
    /** @type {Array<SourceGroup>} */
    const sources = [];
    let notes;

    const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(fullId);
    const { id, detail } = re?.groups ?? {};

    switch (id) {
      case "asf":
        paths.push({ path: "@asf.base", value: lazy.rollData.asf.base, unit: "%" });
        sources.push({
          sources: actor.getSourceDetails("system.asf.base"),
          untyped: true,
        });
        break;
      case "alignment": {
        /** @type {Alignment} alignment */
        const alignment = lazy.rollData.alignment;
        paths.push(
          { path: "@alignment.alignment", value: alignment.alignment },
          { path: "@alignment.base", value: alignment.base },
          { path: "@alignment.good", value: alignment.good },
          { path: "@alignment.evil", value: alignment.evil },
          { path: "@alignment.lawful", value: alignment.lawful },
          { path: "@alignment.chaotic", value: alignment.chaotic },
          { path: "@alignment.neutral", value: alignment.neutral },
          { path: "@alignment.trueNeutral", value: alignment.trueNeutral }
        );

        sources.push({
          sources: actor.alignmentChanges.map((alignmentChange) => ({
            name: alignmentChange.item.name,
            value: pf1.utils.internal.formatAlignmentChange(alignmentChange),
          })),
          untyped: true,
        });
        break;
      }
      case "level": {
        const hd = lazy.rollData.attributes?.hd?.total ?? NaN;
        if (hd > 0) {
          paths.push({ path: "@attributes.hd.total", value: hd });
          const mythic = lazy.rollData.details?.mythicTier ?? NaN;
          if (mythic > 0) {
            paths.push({ path: "@details.mythicTier", value: mythic });
          }
        }
        const level = lazy.rollData.details?.level?.value ?? NaN;
        if (level) {
          paths.push({ path: "@details.level.value", value: lazy.rollData.details?.level?.value ?? NaN });
        }
        const cr = lazy.rollData.details?.cr?.total ?? NaN;
        if (cr > 0) paths.push({ path: "@details.cr.total", value: pf1.utils.CR.fromNumber(cr) });
        break;
      }
      case "hit-points": {
        const hp = system.attributes.hp;
        paths.push(
          { path: "@attributes.hp.value", value: hp.value },
          { path: "@attributes.hp.offset", value: hp.offset },
          { path: "@attributes.hp.max", value: hp.max },
          { path: "@attributes.hp.temp", value: hp.temp },
          { path: "@attributes.hp.nonlethal", value: hp.nonlethal }
        );
        if (hp.base > 0) {
          // npc lite sheet forced max
          paths.push({ path: "@attributes.hp.base", value: hp.base });
        }

        sources.push({ sources: actor.getSourceDetails("system.attributes.hp.max"), untyped: true });
        break;
      }
      case "vigor": {
        // Wounds & Vigor
        const vigor = system.attributes.vigor;
        paths.push(
          { path: "@attributes.vigor.value", value: vigor.value },
          { path: "@attributes.vigor.offset", value: vigor.offset },
          { path: "@attributes.vigor.temp", value: vigor.temp },
          { path: "@attributes.vigor.max", value: vigor.max }
        );
        if (vigor.base) {
          // npc lite sheet forced max
          paths.push({ path: "@attributes.vigor.base", value: vigor.base });
        }

        sources.push({
          sources: actor.getSourceDetails("system.attributes.vigor.max"),
          untyped: true,
        });
        break;
      }
      case "wounds": {
        // Wounds & Vigor
        const wounds = system.attributes.wounds;
        paths.push(
          { path: "@attributes.wounds.value", value: wounds.value },
          { path: "@attributes.wounds.offset", value: wounds.offset },
          { path: "@attributes.wounds.max", value: wounds.max },
          { path: "@attributes.wounds.threshold", value: wounds.threshold }
        );
        if (wounds.base) {
          // npc lite sheet forced max
          paths.push({ path: "@attributes.wounds.base", value: wounds.base });
        }

        sources.push({
          sources: actor.getSourceDetails("system.attributes.wounds.max"),
          untyped: true,
        });
        break;
      }
      case "speed": {
        const mode = detail;

        sources.push(
          { sources: actor.getSourceDetails(`system.attributes.speed.${mode}.base`) },
          { sources: actor.getSourceDetails(`system.attributes.speed.${mode}.total`) }
        );

        // Add base speed
        const speed = system.attributes.speed[mode];
        const [tD] = pf1.utils.convertDistance(speed.total || 0);
        const [tB] = pf1.utils.convertDistance(speed.base || 0);
        const [tR] = pf1.utils.convertDistance(speed.unhindered || 0);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push(
          { path: `@attributes.speed.${mode}.total`, value: tD, unit: tU },
          { path: `@attributes.speed.${mode}.base`, value: tB, unit: tU },
          { path: `@attributes.speed.${mode}.unhindered`, value: tR, unit: tU }
        );
        // Add overland speed
        const [oD] = pf1.utils.convertDistance(speed.overland);
        const oU = isMetricDist ? pf1.config.speedUnitsShort.kmh : pf1.config.speedUnitsShort.mph;
        paths.push({ path: `@attributes.speed.${mode}.overland`, value: oD, unit: oU });

        notes = [...(await getNotes(`${mode}Speed`)), ...(await getNotes("allSpeeds"))];
        break;
      }
      case "flyManeuverability":
        paths.push({
          path: "@attributes.speed.fly.maneuverability",
          value: system.attributes.speed.fly.maneuverability,
        });
        break;
      case "ac": {
        const ac = system.attributes.ac[detail];
        if (!ac) return;
        paths.push({ path: `@attributes.ac.${detail}.total`, value: ac.total });
        if (ac.value) {
          // lite sheet forced value
          paths.push({ path: `@attributes.ac.${detail}.value`, value: ac.value });
        }
        if (detail === "normal") {
          paths.push(
            { path: "@ac.normal.total", value: lazy.rollData.ac?.normal?.total },
            { path: "@ac.shield.total", value: lazy.rollData.ac?.shield?.total },
            { path: "@ac.natural.total", value: lazy.rollData.ac?.natural?.total }
          );
        }
        paths.push(
          { path: "@armor.type", value: lazy.rollData.armor?.type },
          { path: "@shield.type", value: lazy.rollData.shield?.type }
        );

        const common = [],
          armor = [],
          shield = [],
          natural = [];

        const allSources = actor
          .getSourceDetails(`system.attributes.ac.${detail}.total`)
          .sort((a, b) => a.disabled - b.disabled); // Move disabled to the end

        for (const src of allSources) {
          switch (src.target) {
            case "aac":
              armor.push(src);
              break;
            case "sac":
              shield.push(src);
              break;
            case "nac":
              natural.push(src);
              break;
            default:
              common.push(src);
          }
        }

        sources.push({
          sources: common,
        });

        if (armor.length > 0) {
          sources.push({
            label: game.i18n.localize("PF1.AC.Armor.Short"),
            sources: armor,
          });
        }
        if (shield.length > 0) {
          sources.push({
            label: game.i18n.localize("PF1.AC.Shield.Short"),
            sources: shield,
          });
        }
        if (natural.length > 0) {
          sources.push({
            label: game.i18n.localize("PF1.AC.Natural.Short"),
            sources: natural,
          });
        }

        notes = await getNotes("ac");
        break;
      }
      case "cmd":
        paths.push({
          path: `@attributes.cmd.${detail}`,
          value: system.attributes.cmd[detail],
        });

        sources.push({
          sources: actor.getSourceDetails(`system.attributes.cmd.${detail}`),
        });

        notes = await getNotes("cmd");
        break;
      case "save": {
        const save = system.attributes.savingThrows[detail];
        if (!save) return;
        paths.push({
          path: `@attributes.savingThrows.${detail}.total`,
          value: save.total,
        });
        if (save.base) {
          // npc lite sheet forced value
          paths.push({ path: `@attributes.savingThrows.${detail}.base`, value: save.base });
        }

        sources.push({
          sources: actor.getSourceDetails(`system.attributes.savingThrows.${detail}.total`),
        });

        notes = await getNotes(`savingThrow.${detail}`);
        break;
      }
      case "sr":
        paths.push({
          path: "@attributes.sr.total",
          value: system.attributes.sr.total,
        });

        sources.push({
          sources: actor.getSourceDetails("system.attributes.sr.total"),
          untyped: true,
        });

        notes = await getNotes("sr");
        break;
      case "bab": {
        const bab = system.attributes.bab;
        paths.push({
          path: "@attributes.bab.total",
          value: bab.total,
        });

        // lite sheet forced value
        if (bab.value) {
          paths.push({ path: "@attributes.bab.value", value: bab.value });
        }

        sources.push({
          sources: actor.getSourceDetails("system.attributes.bab.total"),
          untyped: true,
        });
        break;
      }
      case "cmb":
        paths.push({
          path: "@attributes.cmb.total",
          value: system.attributes.cmb.total,
          // omit: + @attributes.attack.shared
          // omit: + @attributes.attack.general
        });

        sources.push({
          sources: [
            {
              name: game.i18n.localize("PF1.Size"),
              value: Object.values(pf1.config.sizeSpecialMods)[system.traits.size.value],
              builtIn: true,
            },
          ],
        });

        if (system.attributes.cmbAbility) {
          sources.push({
            sources: [
              {
                name: pf1.config.abilities[system.attributes.cmbAbility],
                value: system.abilities?.[system.attributes.cmbAbility]?.mod,
                builtIn: true,
              },
            ],
          });
        }

        sources.push(
          { sources: actor.getSourceDetails("system.attributes.attack.general") },
          { sources: actor.getSourceDetails("system.attributes.cmb.bonus") },
          { sources: actor.getSourceDetails("system.attributes.attack.shared") }
        );

        notes = [...(await getNotes("attack")), ...(await getNotes("melee")), ...(await getNotes("cmb"))];
        break;
      case "init": {
        const init = system.attributes.init;
        paths.push({ path: "@attributes.init.total", value: init.total });
        if (init.value) {
          // npc lite sheet forced value
          paths.push({ path: "@attributes.init.value", value: init.value });
        }

        sources.push({
          sources: actor.getSourceDetails("system.attributes.init.total"),
        });

        notes = await getNotes("init");
        break;
      }
      case "abilityScore": {
        const abl = detail;
        const ability = system.abilities[detail] ?? {};

        const hasAbility = !actor.changeFlags.has(`noAblScore.${abl}`);

        paths.push(
          { path: `@abilities.${abl}.total`, value: ability.total, sign: false },
          { path: `@abilities.${abl}.value`, value: ability.value, sign: false },
          { path: `@abilities.${abl}.mod`, value: ability.mod, sign: true }
        );

        if (hasAbility) {
          paths.push(
            { path: `@abilities.${abl}.damage`, value: ability.damage, sign: false },
            { path: `@abilities.${abl}.drain`, value: ability.drain, sign: false },
            { path: `@abilities.${abl}.undrained`, value: ability.undrained, sign: false },
            { path: `@abilities.${abl}.penalty`, value: ability.penalty, sign: false },
            { path: `@abilities.${abl}.base`, value: ability.base, sign: false },
            { path: `@abilities.${abl}.baseMod`, value: ability.baseMod, sign: true },
            { path: `@abilities.${abl}.unmod`, value: ability.unmod, sign: true }
          );
        }

        if (hasAbility) {
          sources.push(
            { sources: actor.getSourceDetails(`system.abilities.${abl}.total`) },
            { sources: actor.getSourceDetails(`system.abilities.${abl}.penalty`) },
            {
              label: game.i18n.localize("PF1.ModifierOnly"),
              sources: actor.getSourceDetails(`system.abilities.${abl}.mod`),
            },
            {
              label: game.i18n.localize("PF1.CheckOnly"),
              sources: actor.getSourceDetails(`system.abilities.${abl}.checkMod`),
            }
          );
        }

        notes = await getNotes(`abilityChecks.${abl}`);
        break;
      }
      case "acp":
        paths.push(
          {
            path: "@attributes.acp.total",
            value: system.attributes.acp.total,
          },
          {
            path: "@attributes.acp.skill",
            value: system.attributes.acp.skill,
          },
          {
            path: "@attributes.acp.encumbrance",
            value: system.attributes.acp.encumbrance,
          },
          {
            path: "@attributes.acp.gear",
            value: system.attributes.acp.gear,
          }
        );

        sources.push(
          {
            sources: actor.getSourceDetails("system.attributes.acp.total"),
            untyped: true,
          },
          {
            label: game.i18n.localize("PF1.EquipSlots.armor"),
            sources: actor.getSourceDetails("system.attributes.acp.armorBonus"),
            untyped: true,
          },
          {
            label: game.i18n.localize("PF1.EquipSlots.shield"),
            sources: actor.getSourceDetails("system.attributes.acp.shieldBonus"),
            untyped: true,
          }
        );
        break;
      case "max-dex": {
        const mdex = system.attributes.maxDexBonus;
        paths.push({
          path: "@attributes.maxDexBonus",
          value: Number.isFinite(mdex) ? mdex : "null",
        });

        sources.push(
          {
            sources: actor.getSourceDetails("system.attributes.maxDexBonus"),
            untyped: true,
          },
          {
            label: game.i18n.localize("PF1.EquipSlots.armor"),
            sources: actor.getSourceDetails("system.attributes.mDex.armorBonus"),
            untyped: true,
          },
          {
            label: game.i18n.localize("PF1.EquipSlots.shield"),
            sources: actor.getSourceDetails("system.attributes.mDex.shieldBonus"),
            untyped: true,
          }
        );
        break;
      }
      case "implants": {
        const cybertech = this.actor.itemTypes.implant.filter((i) => i.subType === "cybertech" && i.system.implanted);
        paths.push(
          { path: "@abilities.int.total", value: lazy.rollData.abilities.int.total },
          { path: "@abilities.con.total", value: lazy.rollData.abilities.con.total }
        );
        sources.push({
          untyped: true,
          sources: cybertech.map((item) => ({
            name: item.name,
            value: item.system.implant,
          })),
        });
        break;
      }
      case "size":
        paths.push(
          { path: "@traits.size.base", value: system.traits.size.base },
          { path: "@size", value: lazy.rollData.size }
        );
        sources.push({
          sources: actor.getSourceDetails("system.traits.size.value"),
        });
        break;
      case "age-category":
        paths.push(
          { path: "@traits.ageCategory.base", value: system.traits.ageCategory.base },
          { path: "@ageCategory.value", value: lazy.rollData.ageCategory.value },
          { path: "@ageCategory.physical", value: lazy.rollData.ageCategory.physical },
          { path: "@ageCategory.mental", value: lazy.rollData.ageCategory.mental }
        );
        break;
      case "stature":
        paths.push({ path: "@traits.stature", value: lazy.rollData.traits.stature });
        break;
      case "reach":
        paths.push(
          { path: "@traits.reach.total.melee", value: lazy.rollData.traits.reach.total.melee },
          { path: "@traits.reach.total.reach", value: lazy.rollData.traits.reach.total.reach },
          { path: "@traits.reach.natural.melee", value: lazy.rollData.traits.reach.natural.melee },
          { path: "@traits.reach.natural.reach", value: lazy.rollData.traits.reach.natural.reach }
        );

        sources.push(
          {
            sources: [
              {
                value: lazy.rollData.traits.reach.base.melee,
                type: "base",
                label: game.i18n.localize("PF1.Changes.Target.Reach"),
              },
            ],
          },
          { sources: actor.getSourceDetails("system.traits.reach.total.melee") }
        );
        break;
      case "senses":
        for (const i of pf1.const.rangedSenses) {
          const isMetricDist = pf1.settings.distance.metric;
          paths.push({
            path: `@traits.senses.${i}.total`,
            value: pf1.utils.convertDistance(system.traits.senses[i]?.total || 0)[0],
            unit: isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
            signed: false,
          });
          sources.push({
            label: pf1.config.senses[i],
            sources: actor.getSourceDetails(`system.traits.senses.${i}.total`),
            left: true,
            untyped: true,
          });
        }
        break;
      case "aura":
        paths.push({ path: "@traits.aura.custom", empty: true });
        break;
      case "fastHeal":
        paths.push({ path: "@traits.fastHealing", empty: true });
        break;
      case "regen":
        paths.push({ path: "@traits.regen", empty: true });
        break;
      case "conditionResistance":
        paths.push({ path: "@traits.cres", empty: true });
        break;
      case "conditionImmunity":
        paths.push({ path: "@traits.ci.total", empty: true });
        sources.push({ sources: actor.getSourceDetails("system.traits.ci"), left: true, untyped: true });
        break;
      case "energyResistance":
        paths.push({ path: "@traits.eres.total", empty: true });
        sources.push({ sources: actor.getSourceDetails("system.traits.eres"), left: true, untyped: true });
        break;
      case "hardness":
        paths.push({ path: "@traits.hardness", empty: true });
        break;
      case "damageReduction":
        paths.push({ path: "@traits.dr.total", empty: true });
        sources.push({ sources: actor.getSourceDetails("system.traits.dr"), left: true, untyped: true });
        break;
      case "damageImmunity":
        paths.push({ path: "@traits.di.total", empty: true });
        sources.push({ sources: actor.getSourceDetails("system.traits.di"), left: true, untyped: true });
        break;
      case "damageVulnerability":
        paths.push({ path: "@traits.dv.total", empty: true });
        sources.push({ sources: actor.getSourceDetails("system.traits.dv"), left: true, untyped: true });
        break;
      case "proficiency":
        switch (detail) {
          case "language":
            paths.push({ path: "@traits.languages.total", empty: true });
            sources.push({ sources: actor.getSourceDetails("system.traits.languages"), left: true, untyped: true });
            break;
          case "weapon":
            paths.push({ path: "@traits.weaponProf.total", empty: true });
            sources.push({ sources: actor.getSourceDetails("system.traits.weaponProf"), left: true, untyped: true });
            break;
          case "armor":
            paths.push({ path: "@traits.armorProf.total", empty: true });
            sources.push({ sources: actor.getSourceDetails("system.traits.armorProf"), left: true, untyped: true });
            break;
        }
        break;
      case "quadruped": {
        paths.push({ path: "@attributes.quadruped", value: String(system.attributes.quadruped) });
        const race = this.actor.race;
        if (race) {
          sources.push({
            sources: [{ name: race.name, value: race.system.quadruped ?? false, isBoolean: true }],
            untyped: true,
          });
        }
        break;
      }
      case "negativeLevels":
        paths.push({ path: "@attributes.energyDrain", value: system.attributes.energyDrain, signed: false });
        break;
      case "item": {
        const [itemId, target] = detail.split(".");
        /** @type {pf1.documents.item.ItemPF<pf1.models.item.ClassModel | pf1.models.item.abstract.ActionItemModel>} */
        const item = this.actor.items.get(itemId);
        if (!item) return;

        const tag = item.system.tag;
        switch (target) {
          case "level":
            paths.push({
              path: `@classes.${tag}.level`,
              value: lazy.rollData.classes[tag].level,
            });
            if (item.subType === "mythic") {
              paths.push({
                path: `@classes.${tag}.mythicTier`,
                value: lazy.rollData.classes[tag].mythicTier,
              });
            } else {
              paths.push({
                path: `@classes.${tag}.unlevel`,
                value: lazy.rollData.classes[tag].unlevel,
              });
            }
            break;
          case "resources":
            if (!item.isCharged || item.isSingleUse) return;

            paths.push({ path: `@resources.${tag}.value`, value: item.system.uses?.value });
            if (item.system.uses?.max > 0) {
              paths.push({ path: `@resources.${tag}.max`, value: item.system.uses?.max });
            }
            break;
          case "attacks": {
            const action = item.defaultAction;
            if (!action?.hasAttack) return;

            const attacks =
              action
                ?.getAttacks({ full: true, resolve: true, conditionals: true, bonuses: true })
                ?.map((atk) => atk.bonus) ?? [];

            attacks.sort((a, b) => b - a);

            if (attacks.length === 0) return;

            const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" });
            header = attacks.map((n) => formatter.format(n)).join("/");

            sources.push({
              sources: item.attackSources,
            });
            break;
          }
          case "damage": {
            const action = item.defaultAction;
            if (!action?.hasDamage) return;

            const rollData = action.getRollData();

            // header = dmgformula; // No different than on sheet

            const dmgSources = [];

            subHeader = game.i18n.localize("PF1.Details");

            const damage = action.damage;
            for (const dmg of damage.parts ?? []) {
              dmgSources.push({
                name: dmg.formula,
                value: pf1.utils.formula.simplify(dmg.formula || "0", rollData, { strict: false }),
                type: pf1.utils.i18n.join(dmg.names),
                // unvalued: true,
              });
            }
            for (const dmg of damage.nonCritParts ?? []) {
              dmgSources.push({
                name: dmg.formula,
                value: pf1.utils.formula.simplify(dmg.formula || "0", rollData, { strict: false }),
                type: pf1.utils.i18n.join(dmg.names),
                // unvalued: true,
              });
            }

            const ablKey = action.ability?.damage;
            if (ablKey) {
              const isNatural = action.item.subType === "natural";
              const abl = rollData.abilities?.[ablKey];

              const ablMax = action.ability?.max ?? Infinity;
              const dmgAblBaseMod = Math.min(abl?.mod ?? 0, ablMax);
              let held = action.held || item?.system.held || "1h";
              if (held === "oh" && this.actor?.changeFlags.has("doubleSlice")) held = "1h";
              let ablDmgMult =
                action.ability.damageMult ?? (isNatural ? null : pf1.config.abilityDamageHeldMultipliers[held]) ?? 1;
              if (isNatural && !(action.naturalAttack?.primary ?? true)) {
                ablDmgMult = action.naturalAttack?.secondary?.damageMult ?? 0.5;
              }

              const dmgAblMod = dmgAblBaseMod >= 0 ? Math.floor(dmgAblBaseMod * ablDmgMult) : dmgAblBaseMod;

              dmgSources.push({
                name: pf1.config.abilities[ablKey],
                value: dmgAblMod,
                builtIn: true,
              });
            }

            sources.push(
              { sources: dmgSources },
              {
                sources: action.allDamageSources.map((s) => {
                  let type = pf1.config.bonusTypes[s.type] || s.type;

                  // Display damage type instead of modifier type for conditional modifiers
                  if (s.isConditional && s.damageTypes?.size) {
                    type = [...s.damageTypes].map((typeId) => pf1.registry.damageTypes.get(typeId)?.name || typeId);
                    type = pf1.utils.i18n.join(type);
                  }

                  return {
                    name: s.flavor,
                    ...s,
                    type,
                  };
                }),
              }
            );

            /*
            const hasOptionalConditionals = action?.conditionals.find((c) => !c.default);
            if (hasOptionalConditionals) {
              // <span class="span3">+ {{localize "PF1.Conditionals.many"}}</span>
            }
            */

            /*
            if (damage.critParts?.length) {
              // <span class="span3">+ {{localize "PF1.OnCritBonusFormula"}}</span>
            }
            */
            break;
          }
          case "range": {
            const action = item.defaultAction;
            if (!action?.hasRange) return;

            const maxIncr = action.range?.maxIncrements ?? 1;
            if (maxIncr <= 1) return;

            details.push({
              key: game.i18n.localize("PF1.Range.MaxIncrements"),
              value: action.range.maxIncrements,
              left: true,
            });

            const rollData = action.getRollData();
            const range = {
              ...action.range,
              min: action.getRange({ type: "min", rollData }),
              max: action.getRange({ type: "max", rollData }),
            };

            const u = pf1.utils.convertDistance(0, "ft")[1];
            const mu = pf1.utils.convertDistance(0, range.units)[1];

            details.push({
              key: game.i18n.localize("PF1.Range.Label"),
              value: `${range.min} ${u} – ${range.max} ${mu}`,
              left: true,
            });
            break;
          }
          default:
            throw new Error(`Invalid extended tooltip identifier "${fullId}"`);
        }
        break;
      }
      case "carryCapacity": {
        paths.push(
          { path: "@attributes.encumbrance.level", value: system.attributes.encumbrance.level },
          { path: "@details.carryCapacity.bonus.total", value: system.details.carryCapacity.bonus.total },
          {
            path: "@details.carryCapacity.multiplier.total",
            value: pf1.utils.limitPrecision(system.details.carryCapacity.multiplier.total, 2),
          }
        );

        const bonusMults = [];
        const size = this.actor.system.traits?.size?.base || "med";
        if (size) {
          const isQuadruped = this.actor.system.attributes?.quadruped || false;
          const mults = isQuadruped
            ? pf1.config.encumbranceMultipliers.quadruped
            : pf1.config.encumbranceMultipliers.normal;
          const smult = mults[size];
          bonusMults.push({
            name: game.i18n.localize("PF1.Size") + (isQuadruped ? ` (${game.i18n.localize("PF1.Quadruped")})` : ""),
            value: `×${smult}`,
            builtIn: true,
          });
        }

        sources.push(
          {
            label: game.i18n.localize("PF1.Carry.Strength"),
            sources: actor.getSourceDetails("system.details.carryCapacity.bonus.total"),
            builtIn: true,
          },
          {
            label: game.i18n.localize("PF1.Carry.Multiplier"),
            sources: [...actor.getSourceDetails("system.details.carryCapacity.multiplier.total"), ...bonusMults],
            decimals: 1,
            builtIn: true,
          }
        );
        break;
      }
      case "feats": {
        const feats = this.actor.getFeatCount();

        if (feats.levels > 0) {
          sources.push({
            sources: [{ name: game.i18n.localize("PF1.Sources.Levels"), value: feats.levels }],
            untyped: true,
          });
        }
        if (feats.mythic > 0) {
          sources.push({
            sources: [{ name: game.i18n.localize("PF1.Sources.Mythic"), value: feats.mythic }],
            untyped: true,
          });
        }

        // Generate fake sources
        const featSources = [];
        // TODO: Move this to the real source info generation
        const bonusFeatSources = this.actor.changes.filter((c) => c.target === "bonusFeats" && (c.parent || c.flavor));
        for (const c of bonusFeatSources) {
          featSources.push({
            name: c.parent?.name ?? c.flavor,
            value: c.value,
          });
        }

        if (feats.formula !== 0) {
          featSources.push({
            name: game.i18n.localize("PF1.BonusFeatFormula"),
            value: feats.formula,
          });
        }
        sources.push({ sources: featSources, untyped: true });
        break;
      }
      case "skills": {
        const useBGSkills = game.settings.get("pf1", "allowBackgroundSkills");
        const isMindless = system.abilities?.int?.value === null;

        const skillSources = [];
        const isBG = detail === "background";

        let bgAllowed = 0;

        const classes = this.actor.itemTypes.class.filter((cls) => cls.system.subType !== "mythic");
        for (const cls of classes) {
          // Favoured Class Bonus
          // Apply FCB regardless if mindless if user applied such
          if (pf1.config.favoredClassTypes.has(cls.subType)) {
            const fcSkills = cls.system.fc?.skill?.value || 0;
            if (fcSkills > 0 && !isBG) {
              skillSources.push({
                name: game.i18n.format("PF1.SourceInfo.Class.FCB", { class: cls.name }),
                value: fcSkills,
                builtIn: true,
              });
            }
          }

          // Mindless get nothing else
          if (isMindless) continue;

          const hd = cls.system.hitDice;
          if (hd === 0) continue;

          // Background skills
          if (useBGSkills && pf1.config.backgroundSkillClasses.has(cls.subType)) {
            const bgranks = hd * pf1.config.backgroundSkillsPerLevel;
            bgAllowed += bgranks;
            if (bgranks > 0 && isBG) {
              skillSources.push({
                name: game.i18n.format("PF1.SourceInfo.Class.Base", { class: cls.name }),
                value: bgranks,
                builtIn: true,
              });
            }
          }

          if (!isBG) {
            const perLevel = cls.system.skillsPerLevel || 0;
            skillSources.push({
              name: game.i18n.format("PF1.SourceInfo.Class.Base", { class: cls.name }),
              value: perLevel * hd,
              builtIn: true,
            });
          }
        }

        // Ability ability score
        if (!isBG && !isMindless) {
          const intMod = system.abilities?.int?.mod;
          if (intMod !== 0) {
            skillSources.push({
              name: game.i18n.localize("PF1.AbilityScores.int.Label"),
              value: intMod * system.attributes?.hd?.total,
            });
          }
        }

        // Count transfers for background skills
        if (useBGSkills) {
          let bgUsed = 0;

          // Count used skill ranks
          for (const skl of Object.values(lazy.rollData.skills)) {
            if (skl.subSkills) {
              for (const subSkl of Object.values(skl.subSkills)) {
                if (skl.background) {
                  bgUsed += subSkl.rank;
                }
              }
            } else if (skl.background) {
              bgUsed += skl.rank;
            }
          }

          // Adventure skills transferred to background skills
          const sentToBG = bgUsed - bgAllowed;
          if (sentToBG > 0) {
            skillSources.push({
              name: game.i18n.localize("PF1.Skill.Transferred"),
              value: isBG ? sentToBG : -sentToBG,
            });
          }
        }

        sources.push(
          {
            sources: actor.getSourceDetails("system.details.skills.bonus"),
            untyped: true,
          },
          {
            sources: skillSources,
            untyped: true,
          }
        );
        break;
      }
      case "skill": {
        const fullSkillId = detail,
          skillIdParts = fullSkillId.split("."),
          mainId = skillIdParts.shift(),
          subSkillId = skillIdParts.pop(),
          skill = this.actor.getSkillInfo(fullSkillId, { rollData: lazy.rollData });

        header = `<code>${skill.id}</code>`;

        const path = subSkillId ? `${mainId}.subSkills.${subSkillId}` : mainId;

        paths.push(
          { path: `@skills.${path}.mod`, value: skill.mod },
          { path: `@skills.${path}.rank`, value: skill.rank }
        );

        sources.push({ sources: actor.getSourceDetails(`system.skills.${path}.mod`) });

        notes = await getNotes(`skill.${fullSkillId}`);
        if (subSkillId) notes.push(...(await getNotes(`skill.${mainId}`, false)));
        break;
      }
      case "spellbook": {
        const [bookId, target, subTarget] = detail.split(".");
        /** @type {pf1.models.actor.components.SpellbookModel} */
        const spellbook = system.spells?.[bookId];
        switch (target) {
          case "class": {
            paths.push(
              { path: "@cl", value: spellbook.cl.total },
              { path: `@spells.${bookId}.cl.total`, value: spellbook.cl.total }
            );

            let cls;
            // TODO: get proper spellbook roll data
            if (spellbook.class === "_hd") cls = { level: lazy.rollData.attributes?.hd?.total };
            else cls = lazy.rollData.classes?.[spellbook.class];
            if (cls) paths.push({ path: "@class.level", value: cls.level });

            sources.push({
              sources: actor.getSourceDetails(`system.spells.${bookId}.cl.total`),
            });
            break;
          }
          case "ability": {
            const ablMod = lazy.rollData.abilities[spellbook.ability]?.mod;
            paths.push(
              {
                path: `@spells.${bookId}.abilityMod`,
                value: ablMod,
              },
              {
                path: "@ablMod",
                value: ablMod,
              }
            );
            break;
          }
          case "asf":
            paths.push(
              {
                path: "@asf.base",
                value: actor.spellFailure,
                unit: "%",
              },
              {
                path: `@spells.${bookId}.asf.total`,
                value: spellbook.asf.total,
                unit: "%",
              }
            );
            sources.push({
              sources: actor.getSourceDetails(`system.spells.${bookId}.asf.total`),
              untyped: true,
            });
            notes = await getNotes(`spell.asf.${bookId}`);
            break;
          case "level":
            paths.push({
              path: `@spells.${bookId}.cl.total`,
              value: spellbook.cl?.total,
            });
            sources.push({
              sources: actor.getSourceDetails(`system.spells.${bookId}.cl.total`),
              untyped: true,
            });

            notes = await getNotes(`spell.cl.${bookId}`);
            break;
          case "concentration":
            paths.push({
              path: `@spells.${bookId}.concentration.total`,
              value: spellbook.concentration?.total,
            });
            sources.push({
              sources: actor.getSourceDetails(`system.spells.${bookId}.concentration.total`),
              untyped: true,
            });
            notes = await getNotes(`spell.concentration.${bookId}`);
            break;
          case "range": {
            const unit = subTarget;
            paths.push({
              path: `@spells.${bookId}.range.${unit}`,
              value: spellbook.range?.[unit],
              unit: pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
            });
            break;
          }
          case "spellPoints":
            paths.push(
              { path: `@spells.${bookId}.spellPoints.value`, value: spellbook.spellPoints.value },
              { path: `@spells.${bookId}.spellPoints.max`, value: spellbook.spellPoints.max }
            );

            break;
          case "slots": {
            hint = game.i18n.localize("PF1.SpellsTotalEachDay");

            const levelData = spellbook.levels[subTarget];

            details.push(
              {
                key: game.i18n.localize("PF1.Normal"),
                value: levelData.slots.max,
              },
              {
                key: spellbook.isSchool ? game.i18n.localize("PF1.School") : game.i18n.localize("PF1.Domain"),
                value: levelData.domain.max,
              }
            );

            const slotSources = [
              {
                name: game.i18n.localize("PF1.Base"),
                value: spellbook.isSpontaneous ? levelData.casts.base : levelData.preparation.base,
              },
              {
                name: game.i18n.localize("PF1.AbilityScore.Bonus"),
                value: levelData.slots.ability,
              },
            ];

            if (levelData.offset) {
              slotSources.push({
                name: game.i18n.localize("PF1.CustomBonus"),
                value: levelData.offset,
              });
            }
            if (spellbook.castPerDayAllOffset) {
              slotSources.push({
                name: game.i18n.localize("PF1.Spellbook.Config.CustomAllLevels"),
                value: spellbook.castPerDayAllOffset,
              });
            }

            sources.push({
              untyped: true,
              sources: slotSources,
            });

            break;
          }
        }
        break;
      }
      case "spell": {
        const [itemId, target] = detail.split(".");
        const item = this.actor.items.get(itemId);
        switch (target) {
          case "material": {
            const materials = item.system.materials ?? {};
            if (materials.focus) {
              details.push({
                key: game.i18n.localize("PF1.SpellComponents.Type.focus.Label"),
                value: materials.focus,
              });
            }
            if (materials.value) {
              details.push({
                key: game.i18n.localize("PF1.SpellComponents.Type.material.Label"),
                value: materials.value,
              });
            }
            break;
          }
          case "school": {
            if (item.system.subschool) {
              details.push({
                key: game.i18n.localize("PF1.Subschool"),
                value: pf1.utils.i18n.join([...(item.system.subschool.names ?? [])]),
              });
            }

            if (item.system.descriptors?.total?.size) {
              details.push({
                key: game.i18n.localize("PF1.DescriptorPlural"),
                value: pf1.utils.i18n.join([...(item.system.descriptors.names ?? [])], "conjunction", false),
              });
            }

            const action = item.defaultAction;

            if (action?.hasDamage) {
              const types = action.damage?.parts?.flatMap((d) => d.names) ?? [];

              if (types.length > 0) {
                details.push({
                  key: game.i18n.localize("PF1.Damage.Label"),
                  value: pf1.utils.i18n.join(types),
                });
              }
            }
            break;
          }
        }
        break;
      }
      // Generics
      case "generic": {
        const [target, subTarget] = detail.split(".");
        switch (target) {
          case "attack": {
            paths.push(
              { path: "@attributes.attack.shared", value: system.attributes.attack.shared },
              { path: "@attributes.attack.general", value: system.attributes.attack.general },
              { path: `@attributes.attack.${subTarget}`, value: system.attributes.attack[subTarget] }
            );

            const abl = system.attributes.attack[`${subTarget}Ability`];

            sources.push(
              { sources: actor.getSourceDetails("system.attributes.attack.shared") },
              {
                sources: [
                  {
                    name: pf1.config.abilities[abl] || abl,
                    value: lazy.rollData.abilities?.[abl]?.mod ?? 0,
                    builtIn: true,
                  },
                ],
              },
              {
                sources: [
                  {
                    name: game.i18n.localize("PF1.Size"),
                    value: Object.values(pf1.config.sizeMods)[system.traits.size.value],
                    builtIn: true,
                  },
                ],
              },
              { sources: actor.getSourceDetails("system.attributes.attack.general") },
              { sources: actor.getSourceDetails(`system.attributes.attack.${subTarget}`) }
            );

            notes = [...(await getNotes("attack")), ...(await getNotes(subTarget))];

            break;
          }
        }
        break;
      }
      default:
        throw new Error(`Invalid extended tooltip identifier "${fullId}"`);
    }

    context.header = header;
    context.hint = hint;
    context.subHeader = subHeader;
    context.details = details;
    context.paths = paths;
    context.sources = sources;
    context.notes = notes ?? [];
  }

  /* -------------------------------------------- */

  /**
   * Handle <span> input
   *
   * @protected
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target
   * @returns {void}
   */
  _onSpanTextInput(event, target) {
    if (!this.isEditable) return false;

    const isNumber = target.dataset.dtype === "Number" || target.type === "number";
    const allowNull = target.classList.contains("allow-null");

    const name = target.getAttribute("name"); // span has no .name attribute even if name="" is used
    const isDirect = !!name;

    // Replace span element with an input (text) element
    const newEl = document.createElement("INPUT");
    newEl.type = "text";

    // Copy data props
    for (const [key, value] of Object.entries(target.dataset)) {
      newEl.dataset[key] = value;
    }

    if (target.classList.contains("wheel-adjust")) {
      newEl.classList.add("wheel-adjust");
    }

    if (isNumber) {
      newEl.size = 12; // HTML defaults to 20

      // Apply constraints
      const { min, max, step } = target.dataset;
      if (min?.length) newEl.min = min;
      if (max?.length) newEl.max = max;
      if (step?.length) newEl.step = step;
    }

    const noCap = target.classList.contains("no-value-cap");

    let prevValue = 0,
      maxValue;

    if (name) {
      let userValue;
      if (target.dataset.userValue?.length) userValue = parseFloat(target.dataset.userValue);

      newEl.name = name;
      prevValue = userValue ?? foundry.utils.getProperty(this.actor, name);
      if (!allowNull) prevValue ??= 0;

      if (name.endsWith(".value") && !noCap && isNumber) {
        const maxName = name.replace(/\.value$/, ".max");
        maxValue = foundry.utils.getProperty(this.actor, maxName);
      }
    } else {
      if (!target.classList.contains("placeholder")) {
        if (isDirect) prevValue = foundry.utils.getProperty(this.actor, name);
        if (isNumber) prevValue = parseFloat(target.textContent || "0");
        else prevValue = target.textContent || "";
      }
    }

    if (target.dataset.type === "distance") {
      // Edit in active system of units
      prevValue = pf1.utils.convertDistance(prevValue, "ft")[0];
    }

    let initial;
    // Set value of new input element
    if (allowNull && prevValue === null) {
      initial = "";
      newEl.value = "";
    } else {
      initial = `${prevValue || 0}`;
      newEl.value = initial;
    }

    // Toggle classes
    const forbiddenClasses = new Set(["placeholder", "direct", "allow-relative"]);
    for (const cls of target.classList) {
      if (!forbiddenClasses.has(cls)) newEl.classList.add(cls);
    }

    const allowRelative = target.classList.contains("allow-relative"),
      clearValue = isNumber ? parseFloat(target.dataset.clearValue || "0") : "";

    // Prefix relative negative value with equals to prevent automatic value drift,
    // ... and to allow relative input of same negative value
    if (isNumber) {
      const initialValue = parseFloat(initial);
      if (allowRelative && initialValue < 0) {
        newEl.value = `=${initial}`;
      }
    }

    // Replace span with input element
    target.replaceWith(newEl);

    let changed = false;

    function resetSpanInput() {
      // console.debug("PF1 | Cancelling <span> edit, resetting element.");
      newEl.replaceWith(target);

      // Cleanup
      newEl.removeEventListener("change", changeHandler);
      newEl.removeEventListener("focusout", focusOutHandler);
      newEl.remove();
    }

    const submitValue = (event) => {
      let newValue;
      if (newEl.value.length === 0) {
        if (allowNull) newValue = null;
        else if (isNumber) {
          newEl.value = "0";
          newValue = 0;
        }
      } else if (allowRelative) {
        newValue = pf1.utils.internal.adjustNumberByStringCommand(prevValue, newEl.value, maxValue, clearValue);
        newEl.value = newValue;
      } else {
        newValue = parseFloat(newEl.value || "0");
      }

      // Reset if nothing changed
      if (newEl.value === initial) {
        resetSpanInput();
      } else {
        newEl.disabled = true;
        try {
          this._onCommitSpanTextInput(event, newEl, newValue);
        } catch (err) {
          console.error("Error handling user input\n", err, "\n", target);
          resetSpanInput();
        }
      }
    };

    function changeHandler(event) {
      event.preventDefault();
      changed = true;
      submitValue(event);
    }

    function focusOutHandler(event) {
      if (changed) return;
      changed = true;
      submitValue(event);
    }

    newEl.addEventListener("change", changeHandler, { once: true, signal: this.#controller.signal });
    newEl.addEventListener("focusout", focusOutHandler, { passive: true, once: true, signal: this.#controller.signal });

    // Select text inside new element
    newEl.focus();
    newEl.select();
  }

  /**
   * Submit <span> input value
   *
   * @internal
   * @param {Event} event
   * @param {HTMLElement} target
   * @param {*} [newValue]
   * @throws {Error}
   * @returns {Promise<void>}
   */
  _onCommitSpanTextInput(event, target, newValue) {
    const isInput = target instanceof HTMLInputElement;

    let value,
      str = target.value;

    if (newValue === undefined) {
      if (isInput) value = target.value;
      else value = target.textContent;
      str = value;

      if (target.type === "number" || target.dataset.dtype === "Number") {
        value = parseFloat(value);
      }
    } else {
      value = newValue;
    }

    // Direct update
    if (target.name) {
      value = this._preCommitSpanTextValue(target.name, value, str, target);
      console.debug("PF1 | Updating", target.name, "to", value, `[${str}]`);
      return this.actor.update({ [target.name]: value });
    }

    // Indirect update
    const [scope, id, subject] = target.dataset.for.split(".");
    if (scope !== "item") throw new Error(`Unsupported update scope: ${scope}`);

    /** @type {pf1.documents.item.ItemPF} */
    const item = this.actor.items.get(id);

    // Shortcut for charges
    if (subject === "uses") {
      return item.addCharges(value - item.charges);
    }

    // Handle other indirections
    const paths = {
      level: "system.level",
      casts: "system.preparation.value",
      prepared: "system.preparation.max",
    };

    const name = paths[subject];
    if (!name) throw new Error(`Invalid indirect update subject: ${subject}`);

    // console.debug("PF1 | Indirect update to", item.name, "at", name, value);
    return item.update({ [name]: value });
  }

  /**
   * Alter span text value before committing.
   *
   * @protected
   * @param {string} name - Update path
   * @param {number} value - Numeric value
   * @param {string} str - Original string from input
   * @param {HTMLElement} el - Input element
   * @returns {*}
   */
  _preCommitSpanTextValue(name, value, str, el) {
    if (typeof value === "number") {
      if (el.step?.length) value = value.toNearest(parseFloat(el.step));
      if (el.min?.length) value = Math.max(value, parseFloat(el.min));
      if (el.max?.length) value = Math.min(value, parseFloat(el.max));

      if (el.dataset.type === "distance") {
        value = pf1.utils.getStandardDistance(value)[0];
      }
    }

    return value;
  }

  /**
   * @hidden
   * @internal
   * @param {DragEvent} event - Drag start event
   */
  _onDragSkillStart(event) {
    const elem = event.currentTarget;
    const skillElem = elem.closest(".skill");
    const mainSkill = skillElem.dataset.skill;
    const subSkill = skillElem.dataset.subSkill;

    const result = {
      type: "skill",
      uuid: this.actor.uuid,
      skill: subSkill ? `${mainSkill}.${subSkill}` : mainSkill,
    };

    event.dataTransfer.setData("text/plain", JSON.stringify(result));
  }

  /**
   * @hidden
   * @internal
   * @param {DragEvent} event - Drag start event
   * @param {"bab" | "cmb" | "defenses" | "concentration" | "cl" | "initiative" | "abilityScore" | "attack"} type
   * @param {string} [subType] - Type specific subtype
   * @param {object} [dataset] - Whole dataset
   */
  _onDragMiscStart(event, type, subType, dataset) {
    const result = {
      type,
      uuid: this.actor.uuid,
    };

    switch (type) {
      case "bab":
      case "cmb":
      case "initiative":
      case "defenses":
        // No special handling
        break;
      case "concentration":
      case "cl": {
        const elem = event.currentTarget.closest(".tab.spellbook-group");
        result.bookId = elem.dataset.tab;
        break;
      }
      case "abilityScore":
        result.ability = subType;
        break;
      case "attack":
        result.attack = dataset.type;
        result.range = dataset.range;
        break;
      default:
        throw new Error(`Unrecognized drag source: ${type}`);
    }

    event.dataTransfer.setData("text/plain", JSON.stringify(result));
  }

  /**
   * @hidden
   * @internal
   * @param {*} event
   * @param {*} type
   */
  _onDragSaveStart(event, type) {
    const result = {
      type: "save",
      save: type,
      uuid: this.actor.uuid,
    };

    event.dataTransfer.setData("text/plain", JSON.stringify(result));
  }

  /**
   * Initialize Item list filters by activating the set of filters which are currently applied
   *
   * @private
   * @param {HTMLElement} ul
   */
  _initializeFilterItemList(ul) {
    const filters = ul.querySelectorAll(".filter-rule");
    for (const li of filters) {
      this._filters.sections[li.dataset.category] ??= new Set();
      if (this._filters.sections[li.dataset.category].has(li.dataset.filter)) {
        li.classList.add("active");
      }
    }
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRest(event, target) {
    event.preventDefault();

    const skipDialog = event.shiftKey;
    if (skipDialog) {
      target.disabled = true;
      try {
        await this.actor.performRest({ verbose: true });
      } finally {
        target.disabled = false;
      }
    } else {
      let app = Object.values(this.actor.apps).find((app) => app instanceof pf1.applications.actor.ActorRestDialog);
      app ??= new pf1.applications.actor.ActorRestDialog({ document: this.actor });
      app.render({ force: true, focus: true });
    }
  }

  /* -------------------------------------------- */

  /**
   * Handle displaying an item card.
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onItemCard(event, target) {
    event.preventDefault();
    event.stopPropagation();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;

    const item = this.actor.items.get(itemId);

    return item.displayCard(undefined, { token: this.token });
  }

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onToggleSpellConfig(event, target) {
    event.preventDefault();

    if (this._interactionBlock(event)) return;

    /** @type {HTMLElement} */
    const configEl = target.closest(".tab").querySelector(`.${target.dataset.for}`);

    const toggleCss = "collapsed";

    if (configEl.classList.contains(toggleCss)) {
      this._hiddenElems[target.dataset.for] = false;

      await pf1.utils.dom.slideDown(configEl).finished;
      configEl.classList.remove(toggleCss);
    } else {
      this._hiddenElems[target.dataset.for] = true;

      await pf1.utils.dom.slideUp(configEl).finished;
      configEl.classList.add(toggleCss);
    }
  }

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onToggleCondition(event, target) {
    event.preventDefault();

    if (event.button === 2) return this.constructor._onEditCondition.call(this, event, target);

    const conditionId = target.dataset.conditionId;

    const immunities = this.actor.getConditionImmunities();

    if (immunities.has(conditionId) && !this.actor.statuses.has(conditionId)) {
      return void ui.notifications.warn(
        game.i18n.format("PF1.Warning.ImmuneToCondition", {
          name: this.actor.name,
          condition: pf1.registry.conditions.get(conditionId)?.name || conditionId,
        })
      );
    }

    return this.actor.toggleCondition(conditionId);
  }

  /**
   * Edit Condition
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onEditCondition(event, target) {
    event.preventDefault();

    const conditionId = target.dataset.conditionId;
    const condition = pf1.registry.conditions.get(conditionId);
    if (!condition) throw new Error(`Invalid condition ID: ${conditionId}`);

    const immunities = this.actor.getConditionImmunities();

    const hasCondition = this.actor.statuses.has(conditionId);

    if (immunities.has(conditionId)) {
      if (!hasCondition) {
        return void ui.notifications.warn("PF1.Warning.ImmuneToCondition", {
          format: {
            name: this.actor.name,
            condition: condition.name,
          },
        });
      }
    }

    let ae;

    if (hasCondition) {
      const relevantAEs = [];
      for (const ae of this.actor.allApplicableEffects()) {
        if (!ae.active) continue;
        if (ae.statuses.has(conditionId)) relevantAEs.push(ae);
      }

      // TODO: Add selector and remove this error message
      if (relevantAEs.length > 1) {
        return void ui.notifications.warn("PF1.Error.TooManyConditionSources", { localize: true });
      }

      ae = relevantAEs[0];
    }

    const { bottom, left } = target.getBoundingClientRect();

    const rounds = await pf1.utils.dialog.getNumber({
      title: condition.name + " – " + game.i18n.localize("PF1.Duration"),
      initial: Math.floor((ae?.duration?.seconds ?? 0) / CONFIG.time.roundTime),
      hint: game.i18n.localize("PF1.Time.Period.round.Label"),
      min: 0,
      step: 1,
      dialog: {
        window: {
          icon: "fa-solid fa-stopwatch",
        },
        position: {
          top: bottom + 20,
          left: left - 20,
        },
      },
    });

    if (!Number.isFinite(rounds)) return;

    const updateData = { "duration.seconds": rounds * CONFIG.time.roundTime };
    if (ae) ae.update(updateData);
    else this.actor.setCondition(conditionId, updateData);
  }

  /**
   * Handle opening a compendium browser
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event   The originating click event
   * @param {HTMLElement} target
   */
  static _onCompendiumBrowser(event, target) {
    event.preventDefault();

    const [cat0, cat1] = target.dataset.source?.split(".") ?? [];

    const cfg = pf1.config.sheetSections[cat0]?.[cat1]?.browse ?? {
      category: target.dataset.category || cat0,
      type: target.dataset.type,
    };

    const browser = pf1.applications.compendiums[cfg.category];
    if (!browser) throw new Error(`Could not find "${cfg.category}" browser`);

    const filters = {};

    // Basic filters
    for (const [key, value] of Object.entries(cfg)) {
      if (["level", "category"].includes(key)) continue;
      filters[key] = (Array.isArray(value) ? value : [value]).filter(Boolean);
      if (key === "classType" && this.actor.type === "npc") {
        filters[key] = [...filters[key], "npc", "racial"];
      }
    }

    // Inline filter customization
    const custom = target.dataset.filters;
    if (custom) {
      const parts = custom.split(";");
      for (const part of parts) {
        const [key, value] = part.split("=");
        filters[key] = value.split(",");
      }
    }

    // Special handling for level
    if (cfg.level && target.dataset.level) {
      filters.level = target.dataset.level;
      const bookId = target.closest("[data-group][data-tab]")?.dataset.tab;
      if (bookId) {
        const clsId = this.actor.system.spells?.[bookId]?.class;
        if (clsId && clsId !== "_hd") {
          filters.class = clsId;
        }
      }
    }

    browser._queueFilters(filters);
    browser.render({ focus: true, force: true });
  }

  /**
   * Handle opening a skill's compendium entry
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event   The originating click event
   * @param {HTMLElement} target
   */
  static async _onOpenJournal(event, target) {
    pf1.utils.openJournal(target.dataset.compendiumEntry);
  }

  /**
   * Roll Concentration
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollConcentration(event, target) {
    event.preventDefault();

    const bookId = target.closest("[data-tab]").dataset.tab;

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    this.actor.rollConcentration(bookId, { token: this.token, skipDialog });
  }

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollCasterLevel(event, target) {
    event.preventDefault();

    const bookId = target.closest("[data-tab]").dataset.tab;

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    this.actor.rollCL(bookId, { token: this.token, skipDialog });
  }

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onLevelUp(event, target) {
    event.preventDefault();

    if (this._interactionBlock()) return;

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;

    const item = this.actor.items.get(itemId);

    pf1.applications.LevelUpForm.increaseLevel(this.actor, item, { token: this.token });
  }

  /* -------------------------------------------- */

  /**
   * Toggle Item Summary on click
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event - The click event on the item
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onItemSummary(event, target) {
    event.preventDefault();

    // Right-click edits the item instead
    if (event.button === 2) {
      return this.constructor._onEditItem.call(this, event, target);
    }

    if (this._interactionBlock(event)) return;

    const li = target.closest(".item[data-item-id]");
    this._toggleItemSummary(event, li);
  }

  /**
   * Toggle inline display of an item's summary/description by expanding or hiding info div
   *
   * @protected
   * @param event
   * @param {HTMLElement} elem - The element to open. Likely will have the `item` class in CSS.
   * @param root0
   * @param root0.animation
   * @param root0.rollData
   * @param {boolean} [animation=true] - Whether to animate expansion and collapse or not.
   */
  async _toggleItemSummary(event, elem, { animation = true, rollData } = {}) {
    // Check whether pseudo-item belongs to another collection
    const itemId = elem.dataset.itemId;
    const item = this.actor.items.get(itemId);

    const listEl = elem.closest(".item-list[data-list]");
    const list = listEl?.dataset.list;
    const tabEl = listEl?.closest(".tab[data-tab]");
    const { tab, group } = tabEl.dataset;
    const expandedId = `${group}.${tab}.${list}.${itemId}`;

    rollData ??= item.defaultAction?.getRollData() ?? item.getRollData();

    const collapse = this._expandedItems.has(expandedId);
    elem.classList.toggle("expanded", !collapse);

    // Close summary
    if (collapse) {
      this._expandedItems.delete(expandedId);

      const summary = elem.querySelector(".item-summary");

      pf1.utils.dom.slideUp(summary, { remove: true, animate: animation });
    }
    // Open summary
    else {
      this._expandedItems.add(expandedId);

      const templateData = await item.system.getChatData?.({ chatcard: false, extended: true, rollData });

      // Clear empty prop lists
      templateData.properties = templateData.properties.filter((p) => p.value);

      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/actors/parts/actor-item-summary.hbs",
        templateData
      );

      const div = document.createElement("div");
      div.innerHTML = await CONFIG.ux.TextEditor.enrichHTML(content, {
        rollData,
        secrets: this.actor.isOwner,
        evaluate: false,
        relativeTo: this.actor,
      });

      const summary = div.firstElementChild;
      await pf1.utils.dom.slideDown(summary, { animate: animation, parent: elem }).finished;
    }
  }

  /* -------------------------------------------- */

  /**
   * Create primary skill
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onCreateSkill(event, target) {
    event.preventDefault();

    const isBackground = target.closest(".skills-list").dataset.background === "true";

    const skillData = {
      name: game.i18n.format("DOCUMENT.New", { type: game.i18n.localize("PF1.Skill.one") }),
      ability: "int",
      rank: 0,
      mod: 0,
      rt: false,
      cs: false,
      acp: false,
      background: isBackground,
      custom: true,
    };

    const baseName = skillData.name || "skill";
    const baseTag = pf1.utils.createTag(baseName, { allowUnderScore: false });
    let tag = baseTag;
    let count = 1;
    while (this.actor.system.skills[tag] != null) {
      count++;
      tag = baseTag + count.toString();
    }

    const updateData = {};
    updateData[`system.skills.${tag}`] = skillData;
    await this.actor.update(updateData);

    return this._editSkill(tag);
  }

  /**
   * Create sub-skill
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onCreateSubSkill(event, target) {
    event.preventDefault();

    const skillId = target.closest(".skill").dataset.skill;
    const mainSkillData = this.actor.system.skills[skillId];

    const skillData = {
      name: game.i18n.format("DOCUMENT.New", { type: game.i18n.localize("PF1.Skill.one") }),
      ability: mainSkillData.ability,
      rank: 0,
      rt: mainSkillData.rt,
      cs: mainSkillData.cs,
      acp: mainSkillData.acp,
    };

    // Get tag
    let count = 1;
    let tag = `${skillId}${count}`;
    while (mainSkillData.subSkills[tag] != null) {
      count++;
      tag = `${skillId}${count}`;
    }

    const updateData = {};
    updateData[`system.skills.${skillId}.subSkills.${tag}`] = skillData;
    await this.actor.update(updateData);

    return this._editSkill(skillId, tag);
  }

  /**
   * Opens a dialog to edit a skill.
   *
   * @param {string} skillId - The id of the skill in question.
   * @param {string} [subSkillId] - The id of the subskill, if appropriate.
   * @returns {Promise.<void>}
   */
  _editSkill(skillId, subSkillId) {
    return new Promise((resolve) => {
      const app = new pf1.applications.SkillEditor(this.actor, skillId, subSkillId);
      app.addCallback(resolve);
      app.render(true);
    });
  }

  /**
   * Edit Skill
   *
   * @private
   * @this {ActorSheetPF}
   * @param {Event} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static _onEditSkill(event, target) {
    event.preventDefault();

    const el = target.closest(".skill[data-skill]");

    const { skill: mainSkillId, subSkill: subSkillId } = el.dataset;

    return this._editSkill(mainSkillId, subSkillId);
  }

  /**
   * Delete Skill
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteSkill(event, target) {
    event.preventDefault();

    const el = target.closest(".skill[data-skill]");

    const { skill: mainSkillId, subSkill: subSkillId } = el.dataset;

    const skillId = subSkillId ? `${mainSkillId}.${subSkillId}` : mainSkillId;

    const info = this.actor.getSkillInfo(skillId);

    const deleteSkill = () => {
      const updateData = {};
      // Delete subskill
      if (subSkillId) updateData[`system.skills.${mainSkillId}.subSkills.-=${subSkillId}`] = null;
      // Delete main skill
      else updateData[`system.skills.-=${mainSkillId}`] = null;
      this.actor.update(updateData);
    };

    let confirm = true;

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    if (!effectiveSkipDialog) {
      confirm = await foundry.applications.api.DialogV2.confirm({
        window: {
          title: game.i18n.format("PF1.Delete.Skill.Title", { name: info.fullName }),
          icon: "fa-solid fa-trash",
        },
        content: `<p>${game.i18n.localize("PF1.Delete.Skill.Confirm")}</p>`,
        modal: true, // Prevent other interactions until this dialog is resolved,
      });
    }

    if (confirm) deleteSkill();
  }

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {Event} event
   * @param {HTMLElement} target
   */
  static async _onPointBuyCalculator(event, target) {
    event.preventDefault();

    let app = Object.values(this.actor.apps).find((app) => app instanceof pf1.applications.PointBuyCalculator);
    app ??= new pf1.applications.PointBuyCalculator({ document: this.actor });
    app.render({ force: true, focus: true });
  }

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {Event} event
   * @param {HTMLElement} target
   */
  static _onManageSpellbooks(event, target) {
    event.preventDefault();

    const app = new pf1.applications.SpellbookManager({ document: this.actor });
    app.render(true);
  }

  /**
   * Open Senses Selector
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSensesSelector(event, target) {
    event.preventDefault();

    let app = Object.values(this.actor.apps).find((app) => app instanceof pf1.applications.SensesSelector);
    app ??= new pf1.applications.SensesSelector({ document: this.actor });
    app.render({ force: true, focus: true });
  }

  /**
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSelectAlignment(event, target) {
    event.preventDefault();

    const id = `alignment-${this.actor.uuid.replace(".", "-")}`;

    const choices = Object.entries(pf1.config.alignmentsShort).map(([key, label]) => ({
      key,
      label,
      hint: pf1.config.alignments[key],
    }));

    const options = {
      id,
      target,
      columns: 3,
      title: game.i18n.localize("PF1.Alignment"),
      selected: this.actor.system.details?.alignment || "tn",
      choices,
    };

    const alignment = await pf1.applications.GridPicker.wait(options);
    if (!alignment) return;

    this.actor.update({ "system.details.alignment": alignment });
  }

  /**
   * Display Defenses
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onDefensesCard(event, target) {
    this.actor.system.displayDefenseCard({ token: this.token, event });
  }

  /**
   * Activate Item
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event - Click event
   * @param {HTMLElement} target - Clicked element
   */
  static _onUseItem(event, target) {
    event.preventDefault();

    if (this.isEdit) return;

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    /** @type {pf1.documents.item.ItemPF<pf1.models.item.abstract.ActionItemModel>} */
    const item = this.actor.items.get(itemId);

    item.use({ event, token: this.token });
  }

  /**
   * Activate Quick Use Item
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event - Click event
   * @param {HTMLElement} target - Clicked element
   * @returns {Promise<void>}
   */
  static _onQuickUseItem(event, target) {
    switch (event.button) {
      case 0:
        return this.constructor._onUseItem.call(this, event, target);
      case 2:
        return this.constructor._onEditItem.call(this, event, target);
    }
  }

  /**
   * Adjust Item Quantity
   *
   * @private
   * @this {ActorSheetPF}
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
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const curQuantity = item.system.quantity || 0;
    if (curQuantity <= 0 && add < 0) return;

    let newQuantity = Math.max(0, curQuantity + add);

    if (item.type === "container") newQuantity = Math.min(newQuantity, 1);
    if (curQuantity === newQuantity) return;

    item.update({ "system.quantity": newQuantity });
  }

  /**
   * Toggle Equipped
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @throws {Error}
   * @returns {Promise<void>}
   */
  static async _onEquipItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const isEquipped = item.system.equipped ?? false;
    if (!isEquipped && item.system.quantity <= 0) return void console.debug("PF1 | Can't equip zero quantity item.");

    return item.setActive(!isEquipped);
  }

  /**
   * Toggle Carried
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @throws {Error}
   * @returns {Promise<void>}
   */
  static async _onCarryItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const isCarried = item.system.carried;
    if (!isCarried && item.system.quantity <= 0) return void console.debug("PF1 | Can't carry zero quantity item.");

    return item.update({ "system.carried": !isCarried });
  }

  /**
   * Toggle Identified
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onToggleIdentified(event, target) {
    event.preventDefault();

    if (!game.user.isGM) {
      return void ui.notifications.error("PF1.Error.CantIdentify", { localize: true });
    }

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    item.update({ "system.identified": !item.system.identified });
  }

  /**
   * Toggle Prepared for Spell
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onTogglePrepared(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (item.type !== "spell") throw new Error(`Item "${itemId}" is not a spell!`);

    const updateData = { system: {} };

    const path = "preparation.value";
    const oldPrepared = foundry.utils.getProperty(item.system, path) ?? 0;
    const newPrepared = oldPrepared ? 0 : 1;
    foundry.utils.setProperty(updateData.system, path, newPrepared);
    updateData.system.preparation.max = newPrepared;

    item.update(updateData);
  }

  /**
   * Prepare duplicate item data
   *
   * @param {object} itemData
   * @param {object} options
   * @param {boolean} [options.rename]
   * @param {pf1.documents.item.ItemPF} [options.original]
   */
  _prepareDuplicateItem(itemData, { rename = true, original } = {}) {
    delete itemData._id;

    // Kill links to avoid duplicated relations and unexpected behaviour
    delete itemData.system.links?.children;
    delete itemData.system.links?.charges;

    // Attempt to prevent duplicate resource issues
    delete itemData.system.tag;

    itemData.sort = itemData.sort + 1_000;

    if (original) {
      itemData._stats ??= {};
      itemData._stats.duplicateSource ||= original.uuid;
    }

    if (rename) {
      // Build list of visible names in same general category.
      const subType = itemData.system?.subType;
      const relatedItems = this.actor.items.filter(
        (i) =>
          i.type === itemData.type &&
          (subType ? subType === i.system?.subType : true) &&
          (itemData.type === "spell" ? itemData.system.level === i.system.level : true)
      );

      const searchUnusedName = (name, existingNames) => {
        name = name.replace(/\s+\(\d+\)$/, "");
        let iter = 1;
        let newName;
        do {
          iter += 1;
          newName = `${name} (${iter})`;
        } while (existingNames.has(newName));
        return newName;
      };

      // Alter identified name
      const identNames = new Set(relatedItems.map((i) => i.name)); // Explicit real name
      itemData.name = searchUnusedName(itemData.name, identNames);

      // Alter unidentified name if it exists
      const unidentified = itemData.system.unidentified;
      const isPhysical = foundry.utils.isSubclass(
        CONFIG.Item.dataModels[itemData.type],
        pf1.models.item.abstract.PhysicalItemModel
      );
      if (unidentified?.name && isPhysical) {
        const unidentNames = new Set(relatedItems.map((i) => i.getName(true))); // Player visible names instead of unidentified names
        unidentified.name = searchUnusedName(unidentified.name, unidentNames);
      }
    }
  }

  /**
   * Duplicate Item
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDuplicateItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    const itemData = item.toObject();

    this._prepareDuplicateItem(itemData, { original: item });

    await Item.implementation.create(itemData, { parent: this.actor, renderSheet: true });
  }

  /**
   * Convert Currency
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onConvertCurrency(event, target) {
    event.preventDefault();

    const { type: currencyType, category } = target.dataset;

    this.constructor._convertCurrency.call(this, category, currencyType);
  }

  /**
   * Converts currencies of the given category to the given currency type
   *
   * @see {@link pf1.utils.currency.convert}
   *
   * @internal
   * @param {"currency" | "altCurrency"} [category="currency"] - Currency category, altCurrency is for weightless
   * @param {CoinType} [type="pp"] - Target currency.
   * @returns {Promise<this>|undefined} Updated document or undefined if no update occurred.
   */
  static _convertCurrency(category = "currency", type = "pp") {
    if (!(category in this.actor.system.schema.fields) || !["currency", "altCurrency"].includes(category)) {
      throw new Error(`Invalid currency category: ${category}`);
    }

    const cp = this.actor.getCurrency(category, { inLowestDenomination: true });
    if (!Number.isFinite(cp)) {
      console.error(`Invalid total currency "${cp}" in "${category}" category`);
      return;
    }

    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.actor.update({ system: { [category]: currency } });
  }

  /**
   * Create Item
   * Handle creating a new Owned Item for the actor using initial data defined in the HTML dataset
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @throws {Error}
   * @returns {Promise<void>}
   */
  static async _onCreateItem(event, target) {
    event.preventDefault();

    const [categoryId, sectionId] = target.dataset.create?.split(".") ?? [];
    const createData = foundry.utils.deepClone(pf1.config.sheetSections[categoryId]?.[sectionId]?.create);
    if (!createData) throw new Error(`No creation data found for "${categoryId}.${sectionId}"`);

    /** @type {ItemTypes} */
    const type = createData.type || target.dataset.type;
    const subType = createData.system?.subType;

    createData.name = Item.implementation.defaultName({ type, subType, parent: this.actor });
    const newItem = new Item.implementation(createData);

    // Add type specific data
    switch (type) {
      case "spell":
        newItem.updateSource({
          system: {
            level: parseInt(target.dataset.level),
            spellbook: target.dataset.book,
          },
        });
        break;
      case "feat":
        // Add class association to class features
        if (newItem.subType === "classFeat" && !newItem.system.class) {
          const classes = [...this.actor.itemTypes.class].sort((a, b) => (b.system.level || 0) - (a.system.level || 0));

          if (classes.length > 0) {
            newItem.updateSource({ system: { class: classes[0].system.tag } });
          }
        }
        break;
    }

    this._sortNewItem(newItem);

    // Get old items of same general category
    const oldItems = this.actor.itemTypes[type]
      .filter((oldItem) => pf1.utils.isItemSameSubGroup(newItem, oldItem))
      .sort((a, b) => b.sort - a.sort);

    if (oldItems.length) {
      // Ensure no duplicate names occur
      const baseName = newItem.name;
      let newName = baseName;
      let i = 2;
      const names = new Set(oldItems.map((i) => i.name));
      while (names.has(newName)) {
        newName = `${baseName} (${i++})`;
      }

      if (newName !== newItem.name) newItem.updateSource({ name: newName });
    }

    return Item.implementation.create(newItem.toObject(), { parent: this.actor, renderSheet: true });
  }

  /* -------------------------------------------- */

  /**
   * Edit Item
   * Handle editing an existing Owned Item for the Actor
   *
   * @private
   * @this {ActorSheetPF}
   * @param {Event} event - The originating click event
   * @param {HTMLElement} target - Clicked element
   */
  static _onEditItem(event, target) {
    event.preventDefault();

    if (this._interactionBlock(event)) return;

    const itemId = target.closest("[data-item-id]").dataset.itemId;

    const item = this.actor.items.get(itemId);

    item.sheet.render(true, { focus: true });
  }

  /**
   * Delete Item
   * Handle deleting an existing Owned Item for the Actor
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event   The originating click event
   * @param {HTMLElement} target
   * @returns {Promise<*>} - Promise for when the interaction completes
   */
  static async _onDeleteItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    target.disabled = true;
    try {
      const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
      if (effectiveSkipDialog) return item.delete();

      const entries = this._getItemRemovalConsequences(item);
      const templateData = {
        entries,
        header: game.i18n.localize("PF1.Delete.Item"),
        notice: game.i18n.localize("PF1.DeleteChildLinks"),
      };

      const msg = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/internal/consequence-list.hbs",
        templateData
      );

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: {
          title: game.i18n.format("PF1.Delete.Item.Title", { name: item.name }),
          icon: "fa-solid fa-trash",
        },
        classes: ["pf1", "delete-prompt", "delete-item"],
        content: msg,
        modal: true, // Require dialog to be resolved
      });

      if (confirm) item.delete();
    } finally {
      target.disabled = false;
    }
  }

  /**
   * Give Item
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onGiveItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;

    const item = this.actor.items.get(itemId);

    if (!(item.system.quantity > 0)) return;

    const targets = game.actors.filter(
      (a) => a !== this.actor && a.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED)
    );
    if (targets.length === 0) ui.notifications.warn("PF1.Error.NoGiftTargets", { localize: true });

    const recipient = await pf1.utils.dialog.getActor({
      window: {
        title: "PF1.GiveItem",
      },
      actors: targets,
    });

    if (!recipient) return; // No actor chosen

    if (recipient.isOwner) {
      const itemData = item.toObject();
      delete itemData.system?.links?.children;

      const updates = await pf1.utils.container.getImportData(item, recipient.items);
      const created = await Item.implementation.createDocuments(updates, {
        parent: recipient,
        keepId: true,
        pf1: { action: "importContainer", origin: item.uuid },
      });

      // Delete only if item was successfully created
      if (created?.length) await item.delete();
    } else {
      game.socket.emit("system.pf1", {
        eventType: "giveItem",
        target: recipient.uuid,
        uuid: item.uuid,
      });
      // Deleting will be performed on the gm side as well to prevent race conditions
    }
  }

  /**
   * Split Item Stack
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSplitItemStack(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const quantity = item.system.quantity || 0;
    if (quantity < 2) return;

    const options = {
      total: quantity,
      title: game.i18n.format("PF1.Dialog.SplitItem.Title", { name: item.name }),
    };

    // Position the dialog near click location
    const clickEl = target.getBoundingClientRect();
    const renderOpts = {
      position: {
        width: 320,
        left: clickEl.left - 350,
        top: clickEl.top - 80,
      },
    };

    const result = await pf1.applications.SplitStack.wait(options, renderOpts);
    if (!result) return;

    const [keep, split] = result;

    const itemData = item.toObject();
    itemData.system.quantity = split;
    itemData.sort = item.sort + 100;

    this._prepareDuplicateItem(itemData, { rename: false, original: item });

    await Item.implementation.createDocuments([itemData], { parent: this.actor });
    await item.update({ "system.quantity": keep });
  }

  /**
   * Roll Ability Check
   * Handle rolling an Ability check, either a test or a saving throw
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event   The originating click event
   * @param {HTMLElement} target
   */
  static _onRollAbilityTest(event, target) {
    event.preventDefault();

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    /** @type {AbilityId} */
    const ability = target.closest(".ability[data-ability]").dataset.ability;
    this.actor.rollAbilityTest(ability, { token: this.token, skipDialog });
  }

  /**
   * Roll basic BAB check
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollBAB(event, target) {
    event.preventDefault();

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    this.actor.rollBAB({ token: this.token, event, skipDialog });
  }

  /**
   * Roll generic attack
   *
   * @private
   * @this {ActorSheetPF}
   * @param target
   * @param {Event} event
   */
  static _onUseGenericAttack(event, target) {
    event.preventDefault();

    if (this.isEdit) return;

    const maneuver = target.dataset.type === "cmb";
    const ranged = target.dataset.range === "ranged";

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    this.actor.rollAttack({ maneuver, ranged, token: this.token, skipDialog });
  }

  /**
   * Roll initiative
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollInitiative(event, target) {
    event.preventDefault();

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    this.actor.rollInitiative({
      createCombatants: true,
      rerollInitiative: game.user.isGM,
      token: this.token,
      event,
      skipDialog,
    });
  }

  /**
   * Roll saving throw
   *
   * @private
   * @this {ActorSheetPF}
   * @param target
   * @param {PointerEvent} event
   */
  static _onRollSavingThrow(event, target) {
    event.preventDefault();

    /** @type {SaveId} */
    const saveId = target.dataset.save;

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    this.actor.rollSavingThrow(saveId, { token: this.token, skipDialog });
  }

  /* -------------------------------------------- */

  /**
   * Given an item, it returns a list of items that will be removed alongside.
   *
   * @protected
   * @param {pf1.documents.item.ItemPF} item - Item to remove from actor.
   * @returns {Array<{ name: string, uuid: string, type: string }>} List of items that will be also removed.
   */
  _getItemRemovalConsequences(item) {
    // Find linked items that would be deleted with this

    /** @type {Set<pf1.documents.item.ItemPF>} */
    const linked = new Set();
    /**
     * @param {pf1.documents.item.ItemPF} item
     */
    const findAllLinks = (item) => {
      linked.add(item);
      const links = item.getLinkedItemsSync("children");
      for (const i of links) {
        if (linked.has(i)) continue;
        findAllLinks(i);
      }
    };
    findAllLinks(item);
    // Find class associations
    const associations = item.getFlag("pf1", "links.classAssociations");
    if (associations) {
      for (const itemId of Object.keys(associations)) {
        const item = this.actor.items.get(itemId);
        if (item) linked.add(item);
      }
    }
    linked.delete(item); // Don't notify about self

    const entries = [...linked].map((i) => ({
      name: i.name,
      uuid: i.uuid,
      type: game.i18n.localize(CONFIG.Item.typeLabels[i.type]),
    }));

    return entries;
  }

  /**
   * Filters item by {@link pf1.config.sheetSections sheet section} config.
   *
   * @internal
   * @param {pf1.documents.item.ItemPF} item - Item to filter
   * @param {object} section - Section to filter by
   * @returns {boolean}
   */
  _applySectionFilter(item, section) {
    if (!section.filters) return false;
    return section.filters.some((filter) => {
      if (filter.type === item.type) {
        return filter.subTypes?.includes(item.subType) ?? true;
      }
      return false;
    });
  }

  /**
   * Organize and classify Owned Items
   *
   * @protected
   * @param {ReturnType<typeof this._prepareContext>} context - Render context
   */
  _prepareItems(context) {
    context.items = this.actor.items
      .filter((i) => i.inContainer !== true)
      .map((item) => this.constructor._prepareItem(item))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));

    context.itemCategories = [];
    this._prepareItemSections(context);

    // Apply section filters
    for (const cat of context.itemCategories) {
      const set = this._filters.sections[cat.key];
      if (!set) continue;

      for (const section of cat.sections) {
        if (!section) continue;

        this._filterSection(cat, section, set);
      }
    }

    // Assign and return
    context.quickActions = this.actor.getQuickActions();
  }

  /**
   * @protected
   * @param {ReturnType<typeof this._prepareContext>} context - Render context
   */
  _prepareItemSections(context) {
    /**
     * @param {SectionConfig} section
     * @returns {SectionConfig & {items:ItemPF[]}}
     */
    function cloneSection(section) {
      section = foundry.utils.deepClone(section);
      section.items = [];
      return section;
    }

    // Categorize items as inventory, spellbook, features, and classes
    const inventory = Object.values(pf1.config.sheetSections.inventory)
      .map(cloneSection)
      .sort((a, b) => a.sort - b.sort);

    for (const section of inventory) {
      this._prepareSection(section);
    }

    // Partition items by category
    /** @type {pf1.documents.item.ItemPF<pf1.models.item.abstract.PhysicalModel>[]} */
    const items = [],
      /** @type {pf1.documents.item.ItemPF} */
      other = [];

    for (const item of context.items) {
      if (item.type === "spell") continue;

      if (item.isPhysical) items.push(item);
      else other.push(item);
    }

    // Implant capacity
    const ct = game.settings.get("pf1", "cybertech");
    // All implanted cybertech applies, even disabled as long as they're implanted
    const cybertech = this.actor.itemTypes.implant.filter((i) => i.subType === "cybertech" && i.system.implanted);
    if (ct || cybertech.length > 0) {
      const load = cybertech.reduce((total, item) => total + (item.system.implant || 0), 0);
      const abilities = this.actor.system.abilities ?? {};
      context.implants = {
        load,
        max: Math.min(abilities.int?.total, abilities.con?.total),
      };
    }

    // Organize Inventory
    for (const item of items) {
      const section = inventory.find((section) => this._applySectionFilter(item, section));
      if (section) {
        this._prepareItemForSection(item, section, context);
        section.items.push(item);
      }
    }

    // Remove implant section if cybertech is disabled and no implants are present
    if (!ct && this.actor.itemTypes.implant.length === 0) {
      inventory.findSplice((cat) => cat.id === "implants");
    }

    // Organize Features
    const featureSections = Object.values(pf1.config.sheetSections.features)
      .map(cloneSection)
      .sort((a, b) => a.sort - b.sort);

    for (const i of other) {
      const { abilityType } = i.system;
      i.typelabel = pf1.config.abilityTypes[abilityType]?.short || pf1.config.abilityTypes.na.short;

      const section = featureSections.find((section) => this._applySectionFilter(i, section));
      if (section) section.items.push(i);
    }

    if (this.actor.itemTypes.feat.length > 0) {
      const section = featureSections.find((f) => f.path === "features.feat");
      section.issues = {
        found: context.featCount?.issues > 0,
        missing: context.featCount?.missing || 0,
        excess: context.featCount?.excess || 0,
        get discrepancy() {
          if (!pf1.config.featCount) return 0;
          return Math.abs(this.missing - this.excess);
        },
      };
    }

    // Buffs
    const buffSections = Object.values(pf1.config.sheetSections.buffs)
      .map(cloneSection)
      .sort((a, b) => a.sort - b.sort);

    for (const i of other) {
      const section = buffSections.find((section) => this._applySectionFilter(i, section));
      if (section) section.items.push(i);
    }

    // Attacks
    const attackSections = Object.values(pf1.config.sheetSections.combat)
      .map(cloneSection)
      .sort((a, b) => a.sort - b.sort);

    for (const i of other) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) section.items.push(i);
    }

    // Add secondary references to items in certain sections
    // Unlike others, these are in addition to the normal locations instead of exclusive
    // TODO: Refactor this to be controlled by the sections config
    const cWeapons = attackSections.find((c) => c.id === "weapon");
    if (cWeapons) cWeapons.items = items.filter((i) => i.type === "weapon" && i.document.system.showInCombat);
    const feats = other.filter((i) => i.type === "feat" && i.document.system.showInCombat);
    const cFeat = attackSections.find((c) => c.id === "feat");
    if (cFeat) cFeat.items = feats.filter((i) => i.subType === "feat");
    const cClassFeat = attackSections.find((c) => c.id === "classFeat");
    if (cClassFeat) cClassFeat.items = feats.filter((i) => i.subType === "classFeat");
    const cRaceFeat = attackSections.find((c) => c.id === "racial");
    if (cRaceFeat) cRaceFeat.items = feats.filter((i) => i.subType === "racial");
    const miscFeat = attackSections.find((c) => c.id === "miscFeat");
    if (miscFeat) miscFeat.items = feats.filter((i) => i.subType === "misc");
    const cEquipment = attackSections.find((c) => c.id === "equipment");
    if (cEquipment) cEquipment.items = items.filter((i) => i.type === "equipment" && i.document.system.showInCombat);
    const cConsumables = attackSections.find((c) => c.id === "consumable");
    if (cConsumables)
      cConsumables.items = items.filter((i) => i.type === "consumable" && i.document.system.showInCombat);

    // Classes
    /** @type {SectionConfig[]} */
    const classSections = Object.values(pf1.config.sheetSections.classes)
      .map(cloneSection)
      .sort((a, b) => a.sort - b.sort);

    for (const i of other) {
      const section = classSections.find((section) => this._applySectionFilter(i, section));
      if (section) section.items.push(i);
    }

    context.itemCategories.push(
      { key: "inventory", sections: inventory },
      { key: "features", sections: featureSections },
      { key: "buffs", sections: buffSections },
      { key: "attacks", sections: attackSections }
    );

    context.attacks = attackSections;
    context.inventory = inventory;
    context.features = featureSections;
    context.buffs = buffSections;
    context.classes = classSections;
  }

  /**
   * Filter inventory section
   *
   * Called in {@link _prepareItems()}
   *
   * @internal
   * @param {object} category - Category data
   * @param {SectionConfig} section - Section data
   * @param {Set<string>} filters - Active filters
   */
  _filterSection(category, section, filters) {
    // Get active filters that we care about here
    const activeFilters = new Set([
      "prepared",
      "empty",
      "verbal",
      "somatic",
      "material",
      "emotion",
      "thought",
    ]).intersection(filters);

    // Set active filter flags
    section.filters = {};
    for (const key of activeFilters) {
      section.filters[key] = true;
    }

    const inSectionFilters = filters.has(section.id);

    // Hide if filtered by other reasons than the ones handled here
    section._hidden = filters.size > activeFilters.size && !inSectionFilters;

    // Apply item-level filters
    const hasItemFilters = [...activeFilters].some((f) => f !== "empty");

    if (hasItemFilters) {
      const componentFilters = new Set(["verbal", "somatic", "material", "emotion", "thought"]).intersection(
        activeFilters
      );

      const items = [];

      itemLoop: for (const item of section.items) {
        if (item.type !== "spell") continue;

        if (section.filters.prepared && item.maxCharges <= 0) {
          continue;
        }

        for (const c of componentFilters) {
          if (item.system.components?.[c] === true) continue itemLoop;
        }

        items.push(item);
      }

      section.items = items;
    }

    // Hide empty section if requested, but only if the section is not being explicitly wanted displayed
    if (section.filters.empty && !inSectionFilters && section.items.length === 0) {
      section._hidden = true;
    }
  }

  /**
   * Roll Skill
   * Handle rolling a Skill check
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event - The originating click event
   * @param {HTMLElement} target - Target element
   */
  static _onRollSkill(event, target) {
    event.preventDefault();

    const skill = target.dataset.skill;
    const subSkill = target.dataset.subSkill;
    const skillId = subSkill ? `${skill}.${subSkill}` : skill;

    const skipDialog = pf1.utils.internal.getSkipDialog("skipRollDialogs", event.shiftKey);

    this.actor.rollSkill(skillId, { token: this.token, event, skipDialog });
  }

  /* -------------------------------------------- */

  /**
   * Handle toggling of filters to display a different set of owned items
   *
   * @private
   * @this {ActorSheetPF}
   * @param {Event} event - The click event which triggered the toggle
   * @param {HTMLElement} target - Clicked element
   */
  static _onToggleFilter(event, target) {
    event.preventDefault();

    const { category, filter } = target.dataset;

    this._filters.sections[category] ??= new Set();
    const set = this._filters.sections[category];

    const tabLikeFilters = game.settings.get("pf1", "invertSectionFilterShiftBehaviour")
      ? !event.shiftKey
      : event.shiftKey;

    if (tabLikeFilters) {
      // eslint-disable-next-line unicorn/no-useless-spread -- clone needed
      for (const f of [...set]) {
        if (f !== filter) {
          set.delete(f);
        }
      }
    }

    if (set.has(filter)) set.delete(filter);
    else set.add(filter);

    this.render();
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

      const item = this.actor.items.get(el.dataset.itemId);
      if (!item) continue;

      el.classList.toggle("hidden", !rgx.test(item.name));
    }
  }

  /* -------------------------------------------- */

  /**
   * Open Trait Selector
   * Handle spawning the TraitSelector application which allows a checkbox of multiple trait options
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event - The click event which originated the selection
   * @param {HTMLElement} target
   */
  static _onTraitSelector(event, target) {
    event.preventDefault();

    const collator = pf1.utils.i18n.sortCollator;
    const sortTuple = (arr) => arr.sort(([, a], [, b]) => collator.compare(a, b));

    let choices;
    if (target.dataset.options in pf1.registry) {
      let entries = pf1.registry[target.dataset.options];
      if (target.dataset.resist) entries = entries.filter((e) => e.resist);
      choices = entries.map((e) => [e.id, e.name]);
      sortTuple(choices);
      choices = Object.fromEntries(choices);
    } else {
      choices = pf1.config[target.dataset.options];
    }

    const path = target.dataset.for;

    const options = {
      name: path,
      title: game.i18n.localize(target.dataset.title),
      subject: target.dataset.options,
      hasCustom: target.dataset.hasCustom !== "false",
      choices,
    };

    let app = Object.values(this.actor.apps).find(
      (app) => app instanceof pf1.applications.TraitSelector && app.options.name === options.name
    );
    app ??= new pf1.applications.TraitSelector({ ...options, document: this.actor });
    app.render({ force: true, focus: true });
  }

  /**
   * Open Resistance Selector
   * Handle spawning the ActorResistanceSelector application which allows a number entry of multiple trait options
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event   The click event which originated the selection
   * @param {HTMLElement} target
   */
  static _onResistanceSelector(event, target) {
    event.preventDefault();

    const options = {
      name: target.dataset.for,
      title: game.i18n.localize(target.dataset.title),
      width: target.dataset.options === "dr" ? 575 : 450,
      isDR: target.dataset.options === "dr",
    };

    let app = Object.values(this.actor.apps).find(
      (app) => app instanceof pf1.applications.DamageResistanceSelector && app.options.name === options.name
    );
    app ??= new pf1.applications.DamageResistanceSelector({ document: this.actor, ...options });
    app.render({ force: true, focus: true });
  }

  /**
   * @override
   * @hidden
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    const data = CONFIG.ux.TextEditor.getDragEventData(event);

    switch (data.type) {
      case pf1.const.dragTypes.currency:
        return this._onDropCurrency(event, data);
      case "Item": {
        // Handle containers from elsewhere
        const item = await Item.implementation.fromDropData(data);
        // TODO: Support any item containing other items
        if (item.collection !== this.actor.items && item.type === "container") {
          return this._onContainerDrop(event, item);
        }
        break;
      }
    }

    return super._onDrop(event);
  }

  /**
   * Handle container drop
   *
   * @internal
   * @category Containers
   * @param {Event} event
   * @param {pf1.documents.item.ItemPF<pf1.models.item.ContainerModel>} item
   */
  async _onContainerDrop(event, item) {
    const updates = await pf1.utils.container.getImportData(item, this.actor.items);

    await this.actor.createEmbeddedDocuments("Item", updates, {
      keepId: true,
      pf1: { action: "importContainer", origin: item.uuid },
    });
  }

  /**
   * @hidden
   * @internal
   * @param {Event} event
   * @param {object} dropData
   * @returns {Promise<void>}
   */
  async _onDropCurrency(event, dropData) {
    const sourceActor = await fromUuid(dropData.actorUuid || "");

    const { currency, amount, containerId, alt } = dropData;

    return pf1.applications.CurrencyTransfer.wait(
      { actor: sourceActor, container: containerId, alt },
      { actor: this.actor, amount: Object.fromEntries([[currency, parseInt(amount)]]) }
    );
  }

  /**
   * @override
   * @hidden
   * @param {DragEvent} event
   * @param {pf1.documents.item.ItemPF} sourceItem
   */
  async _onDropItem(event, sourceItem) {
    if (!this.actor.isOwner) return void ui.notifications.warn("PF1.Error.NoActorPermission", { localize: true });

    const sameSource = this.actor.items === sourceItem.collection;

    // Handle drops within same collection
    if (sameSource) {
      // Remove from container
      if (sourceItem.container) {
        return pf1.utils.container.swap(sourceItem);
      }
      // Sort otherwise
      else {
        const result = this._onSortItem(event, sourceItem);
        return result?.length ? sourceItem : null;
      }
    }

    const itemData = game.items.fromCompendium(sourceItem, {
      clearFolder: true,
      clearSort: !sameSource,
    });

    // No matter where it is from, container must not persist
    delete itemData.flags?.pf1?.container;

    // Make item unidentified if ALT is held
    // Alt is used for this as it also hides tokens when placed on scene
    if (sourceItem.isPhysical && game.user.isGM && event.altKey) {
      if (itemData.system.identified !== false) {
        console.debug("PF1 | User Input: Alt | Force unidentifying added item:", itemData.name);
        itemData.system.identified = false;
      }
    }

    this._alterDropItemData(itemData, sourceItem);

    // Create new embedded item
    return this._onDropItemCreate(event, itemData, sourceItem);
  }

  /**
   * Replace Item Handling
   *
   * @param {EVent} event
   * @param {object} itemData
   * @param {pf1.documents.item.ItemPF} sourceItem
   * @returns {boolean} - True if this function handled the item, false otherwise.
   */
  async _replaceItem(event, itemData, sourceItem) {
    const existingItem = this._getExistingEquivalentItem(event, sourceItem);

    const isRace = sourceItem.type === "race";

    /** @type {"replace" | "cancel" | "copy" | null} */
    let dialogResult = existingItem ? "copy" : "replace";
    if (existingItem) {
      let content = `<p>${game.i18n.format("PF1.Dialog.ReplaceItem.Content", { name: existingItem.name })}</p>`;
      const buttons = [
        {
          action: "replace",
          default: false,
          icon: "fa-solid fa-arrows-rotate",
          label: "PF1.Replace",
        },
        {
          action: "copy",
          default: true,
          icon: "fa-solid fa-copy",
          label: "PF1.Copy",
        },
        {
          action: "cancel",
          default: false,
          icon: "fa-solid fa-xmark",
          label: "PF1.Cancel",
        },
      ];

      if (isRace) {
        const entries = this._getItemRemovalConsequences(existingItem);
        const templateData = {
          entries,
          header: game.i18n.format("PF1.Dialog.ReplaceItem.ContentWithNames", {
            old: existingItem.name,
            new: sourceItem.name,
          }),
          notice: game.i18n.localize("PF1.DeleteChildLinks"),
        };

        content = await foundry.applications.handlebars.renderTemplate(
          "systems/pf1/templates/internal/consequence-list.hbs",
          templateData
        );
        // Only display this button when the item is not a race
        buttons.findSplice((element) => element.action === "copy");
      }

      dialogResult = await foundry.applications.api.DialogV2.wait({
        window: {
          title: "PF1.Dialog.ReplaceItem.Title",
          icon: "fa-solid fa-arrows-rotate",
        },
        classes: ["pf1", "replace-prompt"],
        content,
        modal: true, // Prevent other interactions until this dialog is resolved,
        buttons,
      });
    }

    switch (dialogResult) {
      case "replace":
        if (existingItem && !isRace) {
          // On replacement we want to keep some data
          this._adjustReplacementItem(itemData, existingItem);
          await existingItem.update({ "==system": itemData.system });
          return true;
        }
        return false;
      case "copy":
        return false;
      case null:
      case "cancel":
      default:
        return true;
    }
  }

  /**
   * @param {Event} event
   * @param {pf1.documents.item.ItemPF} item
   * @returns
   */
  _getExistingEquivalentItem(event, item) {
    // Race needs special handling
    if (item.type === "race") return this.actor.race;

    /**
     * Existing items matching current item.
     *
     * @type {Array<pf1.documents.item.ItemPF>}
     */
    const priorItems =
      !item.isPhysical &&
      this.actor.itemTypes[item.type]?.filter((it) => {
        return (
          it.name === item.name &&
          it.subType === item.subType &&
          it._stats.compendiumSource === item._stats.compendiumSource
        );
      });

    /** @type {pf1.documents.item.ItemPF | pf1.documents.item.ItemPF<pf1.models.item.RaceModel> | null} */
    let existingItem;
    // Ignore existing items if there's more than 1 matching
    if (priorItems.length > 1) existingItem = null;
    // Otherwise limit to the found existing item
    else existingItem = priorItems[0];

    return existingItem;
  }

  /**
   * @internal
   * @param {object} data - Item data
   * @param {pf1.documents.item.ItemPF} source - Source item
   */
  _alterDropItemData(data, source) {
    // Identify source location
    const fromCompendium = !!source.pack;
    const fromActor = !!source.parent;
    const fromItemsDir = !fromCompendium && !fromActor && !!source.id;

    // Certain items for NPC should be unidentified by default
    if (
      game.user.isGM && // Only do this as GM
      !this.actor.hasPlayerOwner && // Only if the target sheet is not owned by player
      this.actor.type !== "character" && // It's an NPC actor
      source.isPhysical && // Physical item
      fromCompendium && // From compendium, dragging between actors should be ignored
      data.system.identified !== false && // Is not already unidentifed
      // We need to check if the item either have Caster Level beyond 0 or it's a drug or poison
      (source.system?.cl > 0 || ["drug", "poison"].includes(source.system.subType))
    ) {
      console.debug("PF1 | Force unidentifying magical/drug/poison item:", data.name);
      data.system.identified = false;
    }

    // Set spellbook to currently viewed one
    if (data.type === "spell") {
      data.system.spellbook = this.tabGroups.spellbooks;
    }

    // Apply actor size to physical items, assuming they're appropriately sized for them
    // But do so only when the drop originates from compendium or items directory
    if (source.isPhysical) {
      if (fromCompendium || fromItemsDir) {
        // We don't update item size to match actor size for vehicles
        if (this.actor.type !== "vehicle") {
          data.system.size = this.actor.system.traits?.size?.base || "med";
        }
      }
    }
  }

  /**
   * Sort item at the bottom of the list instead of seemingly random position
   *
   * @private
   * @param {pf1.documents.item.ItemPF} item - Temporary item to do sorting on.
   */
  _sortNewItem(item) {
    const type = item.type;

    const isClass = type === "class";

    // Get old items of same general category
    const oldItems = this.actor.itemTypes[type]
      .filter((oldItem) => (isClass ? true : pf1.utils.isItemSameSubGroup(item, oldItem)))
      .sort((a, b) => b.sort - a.sort);

    if (oldItems.length) {
      item.updateSource({ sort: (oldItems[0].sort || 0) + CONST.SORT_INTEGER_DENSITY });
    }
  }

  /**
   * Adjust item before addition, overriding data
   *
   * @internal
   * @param data
   * @param {pf1.documents.item.ItemPF} item - Temporary item document before creation
   */
  _adjustNewItem(item, data) {
    item.system.constructor._adjustNewItem?.(item, data, true);
  }

  /**
   * Given an object that will later update the item to create and a existent item
   * in the actor, this function will make sure some relevant properties are kept the same
   * by inheriting the current state from source item.
   *
   * @see {@link ActorSheetPF#_onDropItem}.
   * @protected
   *
   * @param {object} itemData - The data that will later update the item to create.
   * @param {pf1.documents.item.ItemPF} sourceItem - The existent item in the actor.
   * @returns {void}
   */
  _adjustReplacementItem(itemData, sourceItem) {
    // Class association
    itemData.system.class = sourceItem.system.class;

    // Current charges
    if (sourceItem.charges && Number.isFinite(sourceItem.charges)) {
      itemData.system.uses ??= {};
      itemData.system.uses.value = sourceItem.charges;
      itemData.system.uses.source = sourceItem.system.uses.source;
    }

    // Child links
    if (sourceItem.system.links?.children?.length) {
      itemData.system.links ??= {};
      itemData.system.links.children = sourceItem.system.links.children;
    }

    // Buff and spell levels
    if (Number.isNumeric(sourceItem.system.level)) {
      itemData.system.level = sourceItem.system.level;
    }

    // Linked spellbook
    if (sourceItem.system.spellbook) {
      itemData.system.spellBook = sourceItem.system.spellBook;
    }

    // Spell preparation
    if (sourceItem.system.preparation) {
      itemData.system.preparation ??= {};
      itemData.system.preparation.value = sourceItem.system.preparation.value;
      itemData.system.preparation.max = sourceItem.system.preparation.max;
    }
    itemData.system.atWill = sourceItem.system.atWill;
    itemData.system.domain = sourceItem.system.domain;
    itemData.system.clOffset = sourceItem.system.clOffset;
    itemData.system.slOffset = sourceItem.system.slOffset;
  }

  /**
   * @hidden
   * @internal
   * @param {DragEvent} event - Drop event
   * @param {object} itemData - Item data
   * @param {pf1.documents.item.ItemPF} [sourceItem] - Source item document
   * @returns {Promise<pf1.documents.item.ItemPF[] | void>} - Created items
   */
  async _onDropItemCreate(event, itemData, sourceItem) {
    const itemDatas = Array.isArray(itemData) ? itemData : [itemData];
    const sourceItems = Array.isArray(sourceItem) ? sourceItem : [sourceItem];

    const creationData = [];
    for (const [index, itemData] of itemDatas.entries()) {
      const source = sourceItems?.[index];
      delete itemData._id;

      // Assign associated class if actor has only one class
      if (itemData.type === "feat" && itemData.system?.subType === "classFeat") {
        // Available classes ordered by level

        const classes = [...this.actor.itemTypes.class].sort((a, b) => (b.system.level || 0) - (a.system.level || 0));
        if (classes.length === 0) {
          // Nothing to do
        }
        // Only one choice
        else if (classes.length === 1) {
          itemData.system.class = classes[0].system.tag;
        }
        // Query which class to associate with
        else {
          const options = {
            window: {
              title: `${game.i18n.format("PF1.SelectSpecific", {
                specifier: game.i18n.localize("TYPES.Item.class"),
              })} - ${itemData.name} - ${this.actor.name}`,
            },
            actor: this.actor,
            empty: true,
            items: classes,
            selected: classes[0]?.id, // Default to highest level class
          };

          // Test if there's more appropriate default class
          if (classes.length > 1) {
            const cls = classes.find((cls) => itemData.system?.associations?.classes?.includes(cls.name));
            if (cls) options.selected = cls.id;
          }

          const cls = await pf1.utils.dialog.getItem(options);
          if (cls) itemData.system.class = cls.system.tag;
          // TODO: Cancel if dialog was closed or no class was selected?
        }
      }

      // Import spell as consumable
      if (itemData.type === "spell" && this.tabGroups.primary !== "spellbook") {
        const spells = this.actor.system.spells ?? {};
        const spellType = spells[this.tabGroups.spellbooks]?.kind || "arcane";

        const resultData = await pf1.models.item.SpellModel.toConsumablePrompt(itemData, {
          spellType,
          actor: this.actor,
          allowSpell: !foundry.utils.isEmpty(spells),
          identified: this.actor.type !== "npc",
          item: source,
        });

        if (resultData) {
          creationData.push(resultData);
          continue;
        } else if (resultData === null) {
          console.debug("PF1 | User cancelled spell to consumable conversion for", sourceItem.name);
          continue;
        }
        // else continue with regular spell creation
      }

      // Replace item prompt
      const handled = await this._replaceItem(event, itemData, source);
      if (handled) continue;

      const newItem = new Item.implementation(itemData, { parent: this.actor });
      this._sortNewItem(newItem);
      this._adjustNewItem(newItem, itemData);

      // Choose how to import class
      if (itemData.type === "class") {
        if (!event?.shiftKey) {
          // Set new class to be always level 1
          newItem.updateSource({ system: { level: 1 } });

          const cls = await pf1.applications.LevelUpForm.addClass(this.actor, newItem.toObject(), {
            token: this.token,
          });
          if (cls && itemDatas.length === 1) this._focusTabByItem(cls);
          continue;
        }
      }

      creationData.push(newItem.toObject());
    }

    if (creationData.length === 1) this._focusTabByItem(creationData[0]);

    return this.actor.createEmbeddedDocuments("Item", creationData);
  }

  /**
   * Focuses certain tab based on provided item.
   *
   * @abstract
   * @protected
   * @param {pf1.documents.item.ItemPF | object} item - Item document or raw data for such
   */
  _focusTabByItem(item) {}

  /**
   * Allow drag start always.
   * Foundry blocks this if sheet is not editable, which blocks copying items.
   *
   * @override
   * @hidden
   * @param {string} selector Selector string
   */
  _canDragStart(selector) {
    // Conditionally block currency transfer
    if (selector.includes(".denomination")) return this.isEditable;
    return true;
  }

  /**
   * @override
   * @hidden
   */
  _onDragStart(event) {
    const elem = event.target;

    if (elem.classList.contains("denomination")) {
      const isAlt = elem.classList.contains("alt-currency");
      const denomination = elem.dataset.denomination;
      const currency = isAlt ? this.actor.system.altCurrency : this.actor.system.currency;
      const dragData = {
        actorUuid: this.actor.uuid,
        type: pf1.const.dragTypes.currency,
        alt: isAlt,
        currency: denomination,
        amount: currency[denomination],
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
    } else if (elem.dataset?.skill) {
      this._onDragSkillStart(event);
    } else if (elem.dataset?.attribute) {
      this._onDragMiscStart(event, elem.dataset.attribute, undefined, elem.dataset);
    } else if (elem.dataset?.drag) {
      this._onDragMiscStart(event, elem.dataset.drag);
    } else if (elem.dataset?.save) {
      this._onDragSaveStart(event, elem.dataset.save);
    } else if (elem.dataset?.ability) {
      this._onDragMiscStart(event, "abilityScore", elem.dataset.ability);
    } else {
      super._onDragStart(event);
    }
  }

  calculateTotalItemValue({ inLowestDenomination = false, recursive = false } = {}) {
    const items = this.actor.items.filter((item) => item.isPhysical && item.system.price != null);

    const total = items.reduce((cur, i) => {
      return cur + i.system.getValue({ recursive, inLowestDenomination: true });
    }, 0);

    return inLowestDenomination ? total : total / pf1.config.currency.standardRate;
  }

  calculateSellItemValue({ inLowestDenomination = false, recursive = false } = {}) {
    /** @type {pf1.documents.item.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} */
    const items = this.actor.items.filter((o) => o.isPhysical);

    const sellMultiplier = this.actor.getFlag("pf1", "sellMultiplier") ?? 1;

    const { saleRatios } = pf1.config;

    let total = 0;
    for (const item of items) {
      // Can't pass sale option to base value due to sheet having its own ratio
      const value = item.system.getValue?.({ recursive, inLowestDenomination: true }) ?? 0;

      // Get default ratio
      const typed = saleRatios[this.type];
      let ratio = typed?.[this.subType] ?? typed?.default ?? saleRatios.default ?? 1;

      // Use loot sheet multiplier for anything not using full rate
      if (ratio !== 1 && sellMultiplier !== 1) ratio = sellMultiplier;

      total += value * ratio;
    }

    return inLowestDenomination ? total : total / pf1.config.currency.standardRate;
  }

  /**
   * @param {ReturnType<typeof this._prepareContext>} context - Render context
   * @param valueAdjust
   */
  _addItemsValue(context, valueAdjust = 0) {
    // Get total value
    const cpValue = this.calculateTotalItemValue({ inLowestDenomination: true, recursive: true }) + valueAdjust;
    const cpSellValue = this.calculateSellItemValue({ inLowestDenomination: true, recursive: true }) + valueAdjust;

    context.totalValue = pf1.utils.currency.uniform(cpValue);
    context.sellValue = pf1.utils.currency.uniform(cpSellValue);

    const baseUnit = pf1.config.currency.base;

    // Set labels
    context.labels ??= {};
    context.labels.totalValue = game.i18n.format("PF1.Containers.TotalValue", {
      currencies: pf1.utils.currency.format({ [baseUnit]: cpValue }),
    });
    context.labels.sellValue = game.i18n.format("PF1.Containers.SellValue", {
      currencies: pf1.utils.currency.format({ [baseUnit]: cpSellValue }),
    });
  }

  #ELEMENTS = {
    edit: null,
  };

  #EDIT = false;

  get isEdit() {
    return this.#EDIT === true;
  }

  get isPlay() {
    return this.#EDIT === false;
  }

  get isLocked() {
    if (this.document.pack) {
      const pack = game.packs.get(this.document.pack);
      if (pack.locked) return true;
    }
    return false;
  }

  get isView() {
    return !this.document.testUserPermission(game.user, this.options.editPermission);
  }

  /**
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onToggleMode(event, target) {
    if (!this.isEditable) throw new Error("Can not toggle sheet mode when uneditable.");
    event.preventDefault();

    this.#EDIT = !this.#EDIT;

    this.#refreshMode();

    this.render({ mode: this.#EDIT ? "edit" : "play" });
  }

  /**
   * Update sheet mode button state
   */
  #refreshMode() {
    const mode = this.mode;
    this.#ELEMENTS.edit.classList.toggle("play", mode === "play");
    this.#ELEMENTS.edit.classList.toggle("edit", mode === "edit");
    this.#ELEMENTS.edit.classList.toggle("view", mode === "view");
    this.#ELEMENTS.edit.classList.toggle("locked", mode === "locked");
  }

  /**
   * Sheet Mode
   *
   * @returns {SheetMode}
   */
  get mode() {
    if (this.isLocked) {
      return "locked";
    } else if (this.isView) {
      return "view";
    } else {
      return this.isEdit ? "edit" : "play";
    }
  }

  /**
   * @override
   * @hidden
   */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);

    this.#addModeToggle();

    return frame;
  }

  /**
   * Add Edit/Play Mode Toggle
   */
  #addModeToggle() {
    // Add Mode Toggle
    const editToggle = document.createElement("button");

    editToggle.classList.add("pf1", "toggle-mode", this.mode, "header-control");
    editToggle.type = "button";
    editToggle.dataset.tooltipClass = "text-center";
    // HACK: Actions are in spans to prevent double click minimize from Foundry
    editToggle.innerHTML = `
      <span data-mode="play" data-action="toggleMode" class="sheet-mode play-mode" data-tooltip="PF1.SheetModes.PlayHint">
        <i class="fa-solid fa-dice-d20" inert></i>
        ${game.i18n.localize("PF1.SheetModes.Play")}
      </span>
      <span data-mode="edit" data-action="toggleMode" class="sheet-mode edit-mode" data-tooltip="PF1.SheetModes.EditHint">
        <i class="fa-solid fa-pen-to-square" inert></i>
        ${game.i18n.localize("PF1.SheetModes.Edit")}
      </span>
      <span data-mode="locked" class="sheet-mode locked-mode" data-tooltip="PF1.SheetModes.LockHint">
        <i class="fa-solid fa-lock" inert></i>
        ${game.i18n.localize("PF1.SheetModes.Lock")}
      </span>
      <span data-mode="view" class="sheet-mode view-mode" data-tooltip="PF1.SheetModes.ViewHint">
        <i class="fa-solid fa-eye" inert></i>
        ${game.i18n.localize("PF1.SheetModes.View")}
      </span>
    `;

    this.#ELEMENTS.edit = editToggle;

    this.window.controls.before(editToggle);
  }
}
