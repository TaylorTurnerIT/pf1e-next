// Calculate decimal places for correct treatment of custom currencies
const decimalPlaces = (n) => {
  let d = 0;
  // biome-ignore lint/suspicious/noAssignInExpressions: much more complex without
  while ((n /= 10) >= 1) d++;
  return d;
};

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

/**
 * Override and extend the core ItemSheet implementation to handle game system specific item types
 *
 * @hideconstructor
 */
export class ItemSheetPF extends HandlebarsApplicationMixin(ItemSheetV2) {
  #controller;
  get abortSignal() {
    return this.#controller.signal;
  }

  /**
   * @hidden
   * @override
   */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "item-sheet-pf1-{id}",
    classes: ["pf1-v2", "sheet", "item", "standard-form"],
    position: {
      width: 800,
      height: 640,
    },
    window: {
      icon: "fa-solid fa-cube",
      resizable: true,
      controls: [
        {
          icon: "fa-solid fa-dice-d20",
          label: "PF1.Use",
          action: "use",
          visible: function () {
            return this.item.system.actions?.length > 0;
          },
          ownership: "OWNER",
        },
        {
          icon: "fa-regular fa-newspaper",
          label: "PF1.DisplayInChat",
          action: "card",
          ownership: "OBSERVER",
        },
      ],
    },
    scrollY: [".tab", ".buff-flags", ".editor-content"],
    form: {
      submitOnChange: true,
    },
    actions: {
      // Sheet
      protectedInput: this._onProtectedInputText,
      selectItem: this._onItemSelector,

      // Item
      use: this._onUse,
      card: this._onCard,
      editSources: this._onEditSources,
      editInstructions: this._onOpenTextEditor,

      // Actions
      createAction: this._onCreateAction,
      editAction: this._onEditAction,
      dupeAction: this._onDuplicateAction,
      deleteAction: this._onDeleteAction,

      actionClick: { handler: this._onActionClick, buttons: [0, 2] },

      // Changes
      createChange: this._onCreateChange,
      editChange: this._onEditChange,
      editChangeRC: { handler: this._onEditChange, buttons: [2] }, // right-click
      dupeChange: this._onDuplicateChange,
      deleteChange: this._onDeleteChange,

      // Script Calls
      createScriptCall: this._onCreateScriptCall,
      editScriptCall: this._onEditScriptCall,
      editScriptCallRC: { handler: this._onEditScriptCall, buttons: [2] }, // right-click
      deleteScriptCall: this._onDeleteScriptCall,
      hideScriptCall: this._onHideScriptCall,

      // Context Notes
      createContextNote: this._onCreateContextNote,
      deleteContextNote: this._onDeleteContextNote,
      selectContextNoteTarget: this._onSelectContextNoteTarget,

      // Effect & Footnotes
      addCardNote: this._onCreateCardNote,
      deleteCardNote: this._onDeleteCardNote,

      // Links
      deleteLink: this._onDeleteLink,
      deleteResource: this._onDeleteResource,

      // Traits
      editTraits: this._onTraitSelector,
      editEntries: this._onEntrySelector,
      editSet: this._onEditSet,
      editMap: this._onEditMap,
      editResistances: this._onResistanceSelector,
      editSpeeds: this._onEditSpeeds,
      editMaterial: this._onMaterialSelector,
      editAlignmentChange: this._onEditAlignmentChange,

      // Utility & Tools
      browse: this._onCompendiumBrowser,
      help: this._onHelpBrowser,
      openDocument: this._onOpenDocument,
      openDocumentRC: { handler: this._onOpenDocument, buttons: [2] }, // right-click

      // Buttons
      createLinkedAttack: this._onCreateLinkedAttack,
      createSpellbook: this._onCreateSpellbook,
    },
  };

  /**
   * @hidden
   * @override
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.document.uuid.replaceAll(".", "-");

    // Add item type to selectors
    options.classes.push(`type-${options.document.type}`);

    return options;
  }

  /**
   * @hidden
   * @override
   */
  static PARTS = {
    form: {
      root: true,
      scrollable: [".tab.description", ".tab.details", ".tab.changes", ".tab.advanced", ".tab.links"],
    },
  };

  /**
   * @hidden
   * @override
   */
  static TABS = {
    primary: {
      tabs: [
        { id: "description", label: "PF1.Description" },
        { id: "details", label: "PF1.Details" },
        { id: "changes", label: "PF1.Changes.Plural", identified: true },
        { id: "links", label: "PF1.Links.Label" },
        { id: "advanced", label: "PF1.Advanced", identified: true },
      ],
    },
    links: {
      tabs: [
        { id: "children", label: "PF1.Links.children.Label" },
        { id: "charges", label: "PF1.Links.charges.Label" },
        { id: "supplements", label: "PF1.Links.supplements.Label" },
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

    // Activate more reasonable default links sub-tab per item type.
    switch (group) {
      case "links":
        config.initial = "children";
        if (this.item.type === "class") {
          config.initial = "supplements";
        } else if (pf1.const.chargeSharingItems.has(this.item.type)) {
          if (!this.item.links.charges) {
            config.initial = "charges";
          }
        }
        // Remove charges for items without them or not allowed to share them
        if (
          !pf1.const.chargeSharingItems.has(this.item.type) ||
          !this.item.system.schema.fields.uses ||
          this.item.links.charges
        ) {
          config.tabs.findSplice((t) => t.id === "charges");
        }
        break;
      case "primary": {
        config.initial = "description";

        // Hide tabs requiring identified state
        if (!game.user.isGM && this.item.system.showIdentified !== false) {
          config.tabs = config.tabs.filter((t) => t.identified !== true);
        }
        // Drop changes if item doesn't support them
        const hasChanges = "changes" in this.item.system.schema.fields;
        if (!hasChanges) {
          config.tabs.findSplice((t) => t.id === "changes");
        }
        break;
      }
    }

    return config;
  }

  /**
   * @hidden
   * @override
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    // Use item type specific sheet
    parts.form.template = `systems/pf1/templates/items/${this.item.type}.hbs`;

    return parts;
  }

  /**
   * @hidden
   * @override
   */
  get title() {
    const actor = this.actor;
    if (actor) return `${this.item.name} – ${actor.name}`;
    return this.item.name;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _render(force, options) {
    pf1.applications.utils.saveEditState(this, options);

    return super._render(force, options);
  }

  /**
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const collator = pf1.utils.i18n.sortCollator;

    /** @type {ItemPF} */
    const item = this.item,
      system = item.system;

    /** @type {ActorPF} */
    const actor = item.actor,
      actorData = actor?.system;

    const isolated = !actor;

    const defaultAction = item.defaultAction;

    const rollData = defaultAction?.getRollData() ?? item.getRollData();

    const context = {
      ...(await super._prepareContext(options)),
      actor,
      item,
      document: item, // Reference used by unknown data
      data: item.toObject().system, // Raw saved system data
      name: item.name,
      system,
      itemType: game.i18n.localize(CONFIG.Item.typeLabels[item.type]),
      rollData,
      config: pf1.config,
      owned: !!actor,
      embedded: !!actor, // On actor
      owner: item.isOwner,
      editable: this.isEditable,
      disabled: false,
      isGM: game.user.isGM,
      labels: item.getLabels({ rollData, isolated }),
      canClassLink: item.system.constructor.metadata?.classAssociation && !!rollData.classes,
      inContainer: item.inContainer ?? false,
      // Include raw tag data (from source to not get autofilled tag)
      tag: this.item._source.system.tag,
      choices: {},
      schema: this.document.system.schema,
      tabs: {
        primary: this._prepareTabs("primary"),
        links: this._prepareTabs("links"),
      },
      has: {
        summary: ["spell", "feat", "class"].includes(item.type),
      },
    };

    context.disabled = !context.editable;

    // Currency
    context.labels.standardCurrency = game.i18n.localize(`PF1.Currency.Abbr.${pf1.config.currency.standard}`);
    if (this.item.type === "container") {
      context.currency = pf1.utils.currency.types();
      for (const [cid, cdata] of Object.entries(context.currency)) {
        cdata.value = this.item.system.currency[cid];
        context.hasCurrency ||= cdata.value > 0;
      }
    }

    context.source = context.data; // TODO: Refactor all .data to .source

    // Item type identifiers
    const isPhysical = item.isPhysical;
    const isWeapon = item.type === "weapon";
    const isAttack = item.type === "attack";
    const isWeaponLike = isAttack && item.subType === "weapon";
    const isNaturalAttack = isAttack && system.subType === "natural";
    const isClass = item.type === "class";
    const isSpell = item.type === "spell";
    const isImplant = item.type === "implant";
    const isEquipment = item.type === "equipment";
    const isAmmo = item.type === "ammo";
    const isBuff = item.type === "buff";

    context.isPhysical = isPhysical;
    context.isWeapon = isWeapon;
    context.isAttack = isAttack;
    context.isWeaponLike = isWeaponLike;
    context.isNaturalAttack = isNaturalAttack;
    context.isClass = isClass;
    context.isSpell = isSpell;
    context.isImplant = isImplant;
    context.isEquipment = isEquipment;

    if (context.canClassLink) {
      context.hasClassLink = !!item.system.class;
      context.classes = {};
      for (const [classTag, classData] of Object.entries(rollData.classes)) {
        context.classes[classTag] = classData.name;
      }
    }

    // Include sub-items
    context.items = item.items?.map((i) => i.toObject()) ?? [];

    // Add hit die size options for classes
    if (isClass) {
      context.hitDieSizes = {};
      for (const size of context.config.hitDieSizes) {
        context.hitDieSizes[size] = game.i18n.format("PF1.DieSize", { size });
      }

      context.choices.hdProgressionTypes = {
        ...Object.fromEntries(Object.entries(pf1.config.hitDieProgression).map(([key, { label }]) => [key, label])),
        custom: game.i18n.localize("PF1.HDProgression.Types.custom"),
      };

      context.isMythic = this.item.subType === "mythic";

      if (item.system.wealth) {
        const context = { formula: item.system.wealth, item: this.item };
        const max = Roll.defaultImplementation.safeRollSync(item.system.wealth, undefined, context, undefined, {
          maximize: true,
        })?.total;
        const min = Roll.defaultImplementation.safeRollSync(item.system.wealth, undefined, context, undefined, {
          minimize: true,
        })?.total;
        if (max > 0) {
          context.wealth ??= {};
          context.wealth.average = (max + min) / 2;
        }
      }
    }

    context.canShareResource = pf1.const.chargeSharingItems.has(item.type);
    context.chargeSource = item.links.charges;
    context.isChargeLinked = item.system.uses?.source?.length;
    context.isCharged = item.system.isCharged;
    if (context.isCharged) {
      context.defaultChargeFormula = item.system.getDefaultChargeFormula();
    }

    context.limitedUsePeriods = { ...pf1.config.limitedUsePeriods };
    if (!item.isPhysical) delete context.limitedUsePeriods.single;
    context.isRechargeable = pf1.config.limitedUsePeriodOrder.includes(system.uses?.per);

    context.isActivatable = !["race", "class", "container", "loot"].includes(item.type);
    context.hasAction = item.hasAction;
    context.hasAttack = item.hasAttack;
    context.hasDamage = item.hasDamage;
    context.showBothDescriptions = context.isGM && context.isPhysical;
    context.isIdentified = item.system.identified !== false;
    context.showIdentified = item.system.showIdentified !== false;
    if (context.showIdentified && context.isPhysical) context.showBothDescriptions = true;
    context.unchainedActionEconomy = game.settings.get("pf1", "unchainedActionEconomy");

    context.showInCombat = ["weapon", "spell", "equipment", "consumable"].includes(item.type);
    if (item.type === "feat" && ["feat", "classFeat", "racial", "misc"].includes(item.subType))
      context.showInCombat = true;

    // Identification information
    context.identify ??= {};
    context.identify.dc = 0;

    // Aura
    const auraStrength = item.auraStrength;
    if (auraStrength) {
      const defaultSchool = item.system.defaultSchool;
      const school = system.aura.school || defaultSchool;

      context.aura = {
        cl: item.system.effectiveCL,
        strength: auraStrength,
        strengthLabel: pf1.config.auraStrengths[auraStrength],
        school,
        schoolLabel: pf1.config.spellSchools[school] || school || game.i18n.localize("PF1.Unknown"),
        default: defaultSchool
          ? game.i18n.format("PF1.DefaultRef", { value: pf1.config.spellSchools[defaultSchool] })
          : game.i18n.localize("PF1.None"),
      };

      context.identify.dc = 15 + context.aura.cl;
      context.identify.curse = context.identify.dc + 10;
    } else {
      context.aura = {
        cl: 0,
        default: game.i18n.localize("PF1.None"), // BUG: Might be not none with CL increased, but none is correct until then
      };
    }

    // Add spellcasting configuration
    if (isClass) {
      context.casting = {
        types: pf1.config.spellcasting.type,
        spells: pf1.config.spellcasting.spells,
        progression: {
          high: "PF1.High",
          med: "PF1.Medium",
          low: "PF1.Low",
        },
      };

      if (actor) {
        context.missingSpellbook = !Object.values(actor.system.spells ?? {}).some(
          (book) => book.class?.length && book.class === system.tag
        );
      }
    }

    /** @type {DescriptionAttribute[]} */
    context.descriptionAttributes = [];

    // Override description attributes
    if (context.isPhysical) {
      // Add quantity
      context.descriptionAttributes.push(
        {
          isNumber: true,
          isRelative: true,
          name: "system.quantity",
          label: game.i18n.localize("PF1.Quantity"),
          value: system.quantity || 0,
          decimals: 0,
          id: "data-quantity",
          constraints: {
            min: 0,
            step: 1,
          },
        },
        // Add weight
        {
          isNumber: true,
          isRelative: true,
          name: "system.weight.value",
          label: game.i18n.localize("PF1.Weight"),
          value: system.weight.converted.total,
          fakeValue: true,
          inputValue: system.weight.converted.value,
          decimals: 2,
          tooltip: "weight",
          id: "data-weight-value",
          constraints: {
            min: 0,
            step: 0.01,
          },
        }
      );

      const priceDecimals = decimalPlaces(pf1.config.currency.standardRate);

      // Add price
      if (context.isGM) {
        context.descriptionAttributes.push(
          {
            isNumber: true,
            isRelative: true,
            name: "system.price",
            label: game.i18n.localize("PF1.Price"),
            value: item.system.getValue({ sellValue: 1, inLowestDenomination: false }),
            decimals: priceDecimals,
            tooltip: "price",
            id: "data-price",
            constraints: {
              min: 0,
              step: 0.01,
            },
          },
          {
            isNumber: true,
            isRelative: true,
            name: "system.unidentified.price",
            label: game.i18n.localize("PF1.UnidentifiedPriceShort"),
            value: item.system.getValue({ sellValue: 1, forceUnidentified: true, inLowestDenomination: false }),
            decimals: priceDecimals,
            tooltip: "unidprice",
            id: "data-unidentifiedPrice",
            constraints: {
              min: 0,
              step: 0.01,
            },
          }
        );
      } else if (context.showIdentified) {
        context.descriptionAttributes.push({
          isNumber: true,
          isRelative: true,
          name: "system.price",
          label: game.i18n.localize("PF1.Price"),
          value: item.getValue({ sellValue: 1 }),
          decimals: priceDecimals,
          tooltip: "price",
          id: "data-price",
          constraints: {
            min: 0,
            step: 0.01,
          },
        });
      } else {
        context.descriptionAttributes.push({
          isNumber: true,
          isRelative: true,
          name: "system.unidentified.price",
          fakeName: true,
          label: game.i18n.localize("PF1.Price"),
          value: item.system.getValue({ sellValue: 1, inLowestDenomination: false }),
          decimals: priceDecimals,
          tooltip: "price",
          id: "data-price",
          constraints: {
            min: 0,
            step: 0.01,
          },
        });
      }

      // Add hit points
      if (!context.isImplant) {
        context.descriptionAttributes.push(
          {
            isRange: true,
            label: game.i18n.localize("PF1.HPShort"),
            current: {
              isNumber: true,
              isRelative: true,
              name: "system.hp.value",
              value: system.hp?.value || 0,
              constraints: {
                step: 1,
                max: system.hp?.max || 0,
              },
            },
            max: {
              isNumber: true,
              isRelative: true,
              name: "system.hp.base",
              fakeValue: true,
              inputValue: system.hp.base,
              value: system.hp?.max || 0,
              constraints: {
                min: 0,
                step: 1,
              },
            },
          },
          // Add hardness
          {
            isNumber: true,
            isRelative: true,
            label: game.i18n.localize("PF1.Hardness"),
            name: "system.hardness",
            decimals: 0,
            value: system.hardness.total || 0,
            fakeValue: true,
            inputValue: this.item._source.system.hardness || 0,
            constraints: {
              min: 0,
              step: 1,
            },
          }
        );
      }

      let disableEquipping = false;
      if (item.inContainer) {
        if (item.canEquip === false) disableEquipping = true;
        else if (context.isImplant) disableEquipping = true;
      }

      // Add equipped/implanted flag
      if (context.isImplant) {
        context.descriptionAttributes.push({
          isBoolean: true,
          name: "system.implanted",
          label: game.i18n.localize("PF1.Implanted"),
          value: system.implanted,
          disabled: disableEquipping,
        });
      } else {
        // Certain loot types don't have equipped
        if (item.type === "loot" && pf1.config.unequippableLoot.has(this.item.subType)) disableEquipping = true;

        context.descriptionAttributes.push({
          isBoolean: true,
          name: "system.equipped",
          label: game.i18n.localize("PF1.Equipped"),
          value: system.equipped,
          disabled: disableEquipping,
        });
      }

      // Add carried flag
      context.descriptionAttributes.push({
        isBoolean: true,
        name: "system.carried",
        label: game.i18n.localize("PF1.Carried"),
        value: system.carried || item.system.implanted || false,
        disabled: item.inContainer || item.system.implanted || false,
      });
    }

    if (context.isPhysical || item.isQuasiPhysical) {
      // Add broken flag
      if (!context.isImplant) {
        context.descriptionAttributes.push({
          isBoolean: true,
          name: "system.broken",
          label: game.i18n.localize("PF1.Broken"),
          value: system.broken,
          disabled: context.isNaturalAttack,
        });
      }

      // Add masterwork flag
      if (!context.isImplant) {
        context.descriptionAttributes.push({
          isBoolean: true,
          name: "system.masterwork",
          label: game.i18n.localize("PF1.Masterwork"),
          value: system.masterwork,
          disabled: context.isNaturalAttack,
        });
      }
    }

    if (context.isPhysical) {
      // Add identified flag for GM
      if (game.user.isGM) {
        context.descriptionAttributes.push({
          isBoolean: true,
          name: "system.identified",
          label: game.i18n.localize("PF1.Identified"),
          value: system.identified ?? true,
          disabled: !game.user.isGM,
        });
      }
    }

    // Prepare feat specific stuff
    if (item.type === "feat") {
      context.isClassFeature = system.subType === "classFeat";
      context.isTemplate = system.subType === "template";

      context.abilityTypes = Object.fromEntries(
        Object.entries(pf1.config.abilityTypes).map(([key, { short, long }]) => [key, `${long} (${short})`])
      );
    }

    // Add skill list to items that support them
    if (system.classSkills) {
      context.classSkills = [...system.classSkills]
        .map((s) => this.actor?.getSkillInfo(s)?.name || pf1.config.skills[s]?.label || s)
        .sort((a, b) => collator.compare(a, b));
    }

    // Prepare attack-specific stuff
    if (isAttack) {
      context.alignments = this._prepareAlignments();
    }

    const material = isEquipment ? this.item.system.armor?.material : this.item.system.material;
    if (material?.addon?.length) {
      context.materialAddons = {};
      for (const key of material.addon) {
        context.materialAddons[key] = true;
      }
    }

    // Prepare categories for weapons
    if (isWeaponLike) {
      system.weapon ??= {};
      system.weapon.category ||= "simple";
      system.weapon.type ||= "1h";
    }

    // Prepare weapon specific stuff
    if (isWeapon || isWeaponLike) {
      const category = isWeapon ? system.subType : system.weapon.category;
      const wsubtype = isWeapon ? system.weaponSubtype : system.weapon.type;

      switch (category) {
        case "siege":
          context.isRanged = ["direct", "indirect"].includes(wsubtype);
          break;
        case "heavy":
        case "firearm":
          context.isRanged = true;
          break;
        default:
          context.isRanged = wsubtype === "ranged" || system.properties?.thr === true;
          break;
      }
    }

    if (isWeapon || isWeaponLike) {
      context.weaponCategories = { types: {}, subTypes: {} };
      for (const [k, v] of Object.entries(pf1.config.weaponTypes)) {
        context.weaponCategories.types[k] = v._label;
      }
      let type;
      if (isWeapon) type = system.subType;
      else if (isWeaponLike) type = system.weapon?.category;

      if (type in pf1.config.weaponTypes) {
        for (const [k, v] of Object.entries(pf1.config.weaponTypes[type])) {
          // Add static targets
          if (!k.startsWith("_")) context.weaponCategories.subTypes[k] = v;
        }
      }
    }

    if (isWeapon) {
      context.alignments = this._prepareAlignments();
    }

    // Prepare equipment specific stuff
    if (isEquipment) {
      // Prepare categories for equipment
      context.equipmentCategories = { types: {}, subTypes: {} };
      for (const [k, v] of Object.entries(pf1.config.equipmentTypes)) {
        context.equipmentCategories.types[k] = v._label;
      }
      const subType = system.subType;
      if (subType in pf1.config.equipmentTypes) {
        for (const [k, v] of Object.entries(pf1.config.equipmentTypes[subType])) {
          // Add static targets
          if (!k.startsWith("_")) context.equipmentCategories.subTypes[k] = v;
        }
      }

      // Prepare slots for equipment
      context.equipmentSlots = pf1.config.equipmentSlots.wondrous;

      // Whether the current equipment type has multiple slots
      context.hasMultipleSlots = item.system.hasSlots;

      context.hasSubCategory = item.system.isArmor;
      context.isArmorOrShield = item.system.isArmor;

      // Can be held in different ways
      context.variableHands = ["wondrous", "other"].includes(item.subType);
    }

    if (isImplant) {
      context.subTypes = pf1.config.implantTypes;

      context.isCybertech = item.subType === "cybertech";
      if (context.isCybertech) context.slots = pf1.config.implantSlots.cybertech;
    }

    // Prepare spell specific stuff
    if (context.isSpell) {
      /** @type {pf1.models.actor.components.SpellbookModel|null} */
      let spellbook = null;
      if (actor) spellbook = system.spellbook;

      context.isSpontaneousLike = spellbook?.spontaneous || spellbook?.spellPoints?.useSystem || false;
      context.isPreparedSpell = !context.isSpontaneousLike;
      context.usesSpellpoints = spellbook?.spellPoints?.useSystem ?? false;
      context.standardSlots = !context.usesSpellpoints;
      if (!this.item.actor) {
        // Pretend this uses everything when not on an actor
        context.usesSpellpoints = true;
        context.standardSlots = true;
      }
      context.unlimitedCantrips = spellbook?.unlimitedCantrips === true && system.level === 0;
      context.isAtWill = system.atWill;
      context.spellbooks = actorData?.spells ?? {};
      context.spellbookChoices = Object.fromEntries(
        Object.entries(context.spellbooks)
          .filter(([_, { inUse }]) => inUse)
          .map(([key, { label }]) => [key, label])
          .sort(([_0, n0], [_1, n1]) => collator.compare(n0, n1))
      );

      // Reverse mapping of pf1.config.divineFocus for readability
      const dfVariants = { DF: 1, MDF: 2, FDF: 3 };
      system.components ??= {};
      const df = system.components.divineFocus;
      // Force intrinsic DF components
      if (df === dfVariants.MDF) system.components.material = true;
      if (df === dfVariants.FDF) system.components.focus = true;

      // Generate component list according to spellbook
      const c = { ...system.components };
      context.components = c;
      if (spellbook) {
        const isDivine = spellbook.kind === "divine";
        if (isDivine) {
          if (df === dfVariants.FDF) c.focus = false;
          if (df === dfVariants.MDF) c.material = false;
        } else {
          c.divineFocus = false;
        }
      }

      context.alignments = this._prepareAlignments();
    }

    if (isBuff) {
      context.noDurationTiming = !system.duration.units || ["turn", "combat"].includes(system.duration.units);
    }

    // Prepare class specific stuff
    if (isClass) {
      context.isMythicPath = system.subType === "mythic";

      for (const [a, s] of Object.entries(system.savingThrows)) {
        const saveCfg = pf1.config.savingThrows[a];
        s.label = saveCfg.label;
        s.default = saveCfg.ability;
      }

      for (const [a, s] of Object.entries(system.fc)) {
        s.label = pf1.config.favouredClassBonuses[a];
      }

      context.isBaselikeClass = pf1.config.favoredClassTypes.has(system.subType);
      context.isRacialHD = system.subType === "racial";
      context.isNPCClass = system.subType === "npc";
      context.isPCClass = !context.isNPCClass && !context.isRacialHD;

      /** @type {pf1.applications.settings.HealthConfigModel} */
      const healthConfig = game.settings.get("pf1", "healthConfig");
      context.healthConfig = actor ? healthConfig.getClassHD(this.item, actor.type) : null;
      context.actorHealthConfig = healthConfig.getActorConfig(actor);
    }

    if (item.type === "consumable") {
      context.hasSpellType = pf1.const.spellLikeConsumables.has(item.subType);
    }

    if (isAmmo) {
      context.alignments = this._prepareAlignments();
    }

    // Prepare ammunition
    context.canUseAmmo = !context.isNaturalAttack && item.type !== "spell";
    if (context.canUseAmmo && item.system.ammo?.type) {
      context.defaultAmmo = item.defaultAmmo;
      if (context.defaultAmmo) {
        context.invalidDefaultAmmo = context.defaultAmmo.system.subType !== item.system.ammo.type;
      }
    }

    // Prepare traits
    const traitKeys = [
      "di",
      "dv",
      "ci",
      "armorProf",
      "descriptors",
      "languages",
      "subschool",
      "weaponGroups",
      "weaponProf",
      "creatureTypes",
      "creatureSubtypes",
    ];

    context.traits ??= {};
    for (const key of traitKeys) {
      const trait = system[key];
      if (!trait) continue;
      if (trait.empty) continue;

      context.traits[key] = trait.clone({ sheet: true });
    }

    // Prepare changeflags
    context.changeFlags = [];
    if (item.system.changeFlags?.size) {
      for (const id of item.system.changeFlags) {
        context.changeFlags.push({
          id,
          label: pf1.config.changeFlags[id] || id,
        });
      }
      context.changeFlags.sort((a, b) => collator.compare(a.label, b.label));
    }

    // Prepare stuff for changes
    if (item.changes?.size) {
      const customTargets = new Set(["skill", "cl", "sl", "concn"]);

      const buffTargets = pf1.utils.internal.getBuffTargets("buffs", { actor, item });
      let showPriority = false;
      context.changes =
        item.changes?.map((/** @type {ItemChange} */ ch) => {
          const target = buffTargets[ch.target];
          const typeLabel = pf1.config.bonusTypes[ch.type];
          const chData = {
            change: ch,
            isValid: !!target,
            label: target?.label ?? ch.target,
            isDeferred: ch.isDeferred,
            isCustom: customTargets.has(ch.target?.split(".")?.[0]),
            isSimple: ch.isSimple,
            cssClass: ch.cssClass,
            isAdd: ch.operator === "add",
            isSet: ch.operator === "set",
            ...ch,
            isValidType: !!typeLabel,
            typeLabel: typeLabel || ch.type,
            id: ch.id,
          };
          chData.priority ||= 0;
          if (chData.priority !== 0) showPriority = true;
          return chData;
        }) ?? [];

      context.changePriority = showPriority;
    }

    // Prepare stuff for items with context notes
    if (system.contextNotes) {
      context.contextNotes = system.contextNotes;
      const noteTargets = pf1.utils.internal.getBuffTargets("contextNotes", { actor, item });
      for (const n of context.contextNotes) {
        const target = noteTargets[n.target];
        n.isValid = !!target;
        n.label = target?.label ?? n.target;
      }
    }

    // Prepare condition display
    context.conditions = item.effects
      .filter((e) => !e.disabled && e.statuses.size)
      .flatMap((e) => [...e.statuses])
      .map((s) => pf1.registry.conditions.get(s)?.name || s);

    if (item.system.conditions?.length) {
      context.causedConditions = item.system.conditions.map((c) => pf1.registry.conditions.get(c)?.name || c);

      context.conditions.push(...context.causedConditions);
    }

    context.conditions = new Set(context.conditions.sort((a, b) => collator.compare(a, b)));

    // Add distance units
    context.distanceUnits = foundry.utils.deepClone(pf1.config.distanceUnits);
    if (item.type !== "spell") {
      for (const d of ["close", "medium", "long"]) {
        delete context.distanceUnits[d];
      }
    }

    // Parse notes
    if (system.attackNotes) {
      const value = system.attackNotes;
      foundry.utils.setProperty(context, "notes.attack", value);
    }

    // Add item flags
    this._prepareItemFlags(context);

    // Add actions
    context.actions = this.item.actions;

    context.distanceUnit = pf1.settings.distance.metric
      ? pf1.config.measureUnitsShort.m
      : pf1.config.measureUnitsShort.ft;

    // Prepare speeds
    if (item.type === "race") {
      // Speeds
      context.speeds = [];
      for (const key of pf1.const.movementKeys) {
        const value = item.system.speeds?.[key] ?? 0;
        if (value === 0) continue;
        let descriptor;
        if (key === "fly") {
          const fm = item.system.speeds.flyManeuverability || "average";
          descriptor = `PF1.Movement.FlyManeuverability.Quality.${fm}`;
        }
        context.speeds.push({
          value: pf1.utils.convertDistance(value)[0],
          mode: key,
          label: `PF1.Movement.Mode.${key}`,
          descriptor,
        });
      }
    }

    // Prepare alignment change
    if (this.item.alignmentChange) {
      context.alignmentChange = pf1.utils.internal.formatAlignmentChange(this.item.alignmentChange);
    }

    // Content source, fill in from registry
    if (context.showIdentified) {
      this._prepareContentSource(context);
    }

    context.dr = pf1.utils.internal.parseResistances(this.item.system.dr, "dr");
    context.eres = pf1.utils.internal.parseResistances(this.item.system.eres, "eres");

    // Trailing async awaits to ensure they're all awaited in one go instead of sequentially

    const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";

    context.descriptionHTML = {
      identified: noDesc,
      unidentified: noDesc,
      footer: null,
      header: null,
    };

    const enrichOptions = {
      secrets: context.owner,
      rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    // Main descriptions
    const pIdentDesc = context.showIdentified
      ? await this.item
          .getDescription({ rollData, header: false, footer: false, body: true, isolated })
          .then(async (desc) => await CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
          .then((html) => {
            context.descriptionHTML.identified = html || noDesc;
          })
      : null;

    const unidentDesc = system.description?.unidentified;

    const pUnidentDesc = unidentDesc
      ? CONFIG.ux.TextEditor.enrichHTML(unidentDesc, enrichOptions).then((html) => {
          context.descriptionHTML.unidentified = html || noDesc;
        })
      : null;

    // Instructions
    const instrDesc = system.description?.instructions;
    const pInstrDesc = instrDesc
      ? CONFIG.ux.TextEditor.enrichHTML(instrDesc, enrichOptions).then((html) => {
          context.descriptionHTML.instructions = html;
        })
      : null;

    // Header
    const phDesc = this.item
      .getDescription({ rollData, header: true, body: false, footer: false })
      .then((desc) => CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
      .then((html) => {
        context.descriptionHTML.header = html;
      });

    // Footer
    const pfDesc = this.item
      .getDescription({ rollData, header: false, body: false, footer: true })
      .then((d) => CONFIG.ux.TextEditor.enrichHTML(d, enrichOptions))
      .then((html) => {
        context.descriptionHTML.footer = html;
      });

    // Add script calls
    const pScripts = this._prepareScriptCalls(context);

    // Add links
    const pLinks = await this._prepareLinks(context);

    await Promise.all([pIdentDesc, pUnidentDesc, phDesc, pfDesc, pInstrDesc, pScripts, pLinks]);

    if (context.isChargeLinked) {
      context.resourceTag = system.uses.source;
    } else if (actorData?.resources?.[system.tag]) {
      context.resourceTag = system.tag;
    }

    return context;
  }

  _prepareContentSource(context) {
    const sources = this._getContentSources();
    if (!sources?.length) return;

    const main = this._selectContentSource(sources);

    context.bookSources = {
      all: sources,
      main,
      extras: sources.length > 1 ? sources.filter((s) => s !== main) : null,
    };
  }

  _selectContentSource(sources) {
    if (!sources?.length) return null;

    sources.sort((a, b) => b.datestamp - a.datestamp);

    return sources[0];
  }

  _getContentSources() {
    /** @type {pf1.models.components.SourceModel[]} */
    const sources = this.item.system.sources ?? [];
    return sources.map((source) => {
      const info = source.getFullInfo();
      info.title ||= source.id || game.i18n.localize("PF1.Unknown"); // Attempt to amend invalid/bad entries
      return info;
    });
  }

  _prepareAlignments() {
    const alignments = this.item.system.alignments ?? {};

    const choices = {};

    for (const type of Object.keys(pf1.config.damageResistances)) {
      choices[type] = {
        id: type,
        label: pf1.config.damageResistances[type],
        value: alignments[type] ?? false,
      };
    }

    return choices;
  }

  async _prepareLinks(context) {
    context.links = {
      list: [],
    };

    // Add charges link type
    if (pf1.const.chargeSharingItems.has(this.item.type)) {
      context.links.list.push({
        id: "charges",
        label: game.i18n.localize("PF1.Links.charges.Label"),
        help: game.i18n.localize("PF1.Links.charges.Help"),
        items: [],
        canDeleteLink: false,
      });
    }

    // Add children link type
    const item = this.item;
    context.links.list.push(
      {
        id: "children",
        label: game.i18n.localize("PF1.Links.children.Label"),
        help: game.i18n.localize("PF1.Links.children.Help"),
        items: [],
        canDeleteLink: true,
      },
      {
        id: "supplements",
        label: game.i18n.localize("PF1.Links.supplements.Label"),
        help: game.i18n.localize("PF1.Links.supplements.Help"),
        fields: {
          // TODO: Add child link creation toggle
          /*
          asChild: {
            type: "Boolean",
            label: game.i18n.localize("PF1.AsChild"),
          },
          */
          ...(item.system.constructor.metadata?.supplementLevel && {
            level: {
              type: "number",
              number: {
                min: 0,
                step: 1,
              },
              label: game.i18n.localize("PF1.Level"),
              tooltip: game.i18n.localize("PF1.Links.supplements.LevelHint"),
            },
          }),
        },
        items: [],
        canDeleteLink: true,
      }
    );

    // Post process data
    const actor = item.actor;
    for (const links of context.links.list) {
      links.cssClass = context.tabs.links[links.id]?.cssClass;

      const linkList = item.system.links?.[links.id] || [];
      for (const [index, item_] of linkList.entries()) {
        const linkData = foundry.utils.deepClone(item_);
        linkData.index = index; // Record index so sorted lists maintain data cohesion

        const linkedItem = pf1.utils.internal.fromUuid(linkData.uuid, actor);
        if (!linkedItem) linkData.broken = true;
        linkData.img = linkedItem?.img || Item.implementation.getDefaultArtwork(linkedItem);

        // Fill in name if it's not in the local data
        linkData.name ||= linkedItem?.name;

        // Add item to stack
        links.items.push(linkData);
      }
    }
  }

  _prepareItemFlags(context) {
    const flags = context.system.flags ?? {};
    context.flags ??= {};
    context.flags.boolean = flags.boolean ?? [];
    context.flags.dictionary = flags.dictionary ?? {};
  }

  async _prepareScriptCalls(context) {
    context.scriptCalls = null;

    const categories = pf1.registry.scriptCalls.filter((category) => category.itemTypes.has(this.item.type));
    // Don't show the Script Calls section if there are no categories for this item type
    if (!categories.length) return;

    context.scriptCalls = {};

    // Iterate over all script calls, and adjust data
    const scriptCalls = this.item.scriptCalls ?? [];

    // Create categories, and assign items to them
    for (const { id, name, info } of categories) {
      const items = scriptCalls.filter((sc) => sc.category === id && !sc.hide);
      if (!items.length) continue; // Hide empty categories

      context.scriptCalls[id] = {
        name,
        tooltip: info,
        items: items.sort((a, b) => b.priority - a.priority),
        dataset: {
          category: id,
        },
      };
    }

    // Add invalid category for cases where the category does not match anything else
    const catIds = new Set(categories.map((c) => c.id));
    const invalidSCs = scriptCalls.filter((sc) => !catIds.has(sc.category));
    if (invalidSCs.length) {
      context.scriptCalls._invalid = {
        name: game.i18n.localize("PF1.ScriptCalls.Errors.InvalidCategory"),
        items: invalidSCs,
      };
    }
  }

  /* -------------------------------------------- */

  /**
   * Get Sidebar Tooltip Content
   *
   * @internal
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {string}
   */
  _getSidebarTooltipContent(event, target) {
    const type = event.target.dataset.tooltipType;
    const content = [];
    switch (type) {
      case "weight":
        this._onHoverWeightTooltip(event, content);
        break;
      case "price":
        this._onHoverPriceTooltip(event, content);
        break;
      case "unidprice":
        this._onHoverPriceTooltip(event, content, false);
        break;
    }
    return content.join("<br>");
  }

  _onHoverWeightTooltip(event, content) {
    const unit = pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs;

    // TODO: better i18n support
    // Base weight
    const base = pf1.utils.limitPrecision(this.item.system.weight.converted.value, 3);
    content.push(game.i18n.format("PF1.StackDetails.Base", { value: `${base} ${unit}` }));

    // Multiplier
    const wmult = this.item.getWeightMultiplier();
    if (wmult !== 1) content.push(game.i18n.localize("PF1.WeightMult") + ": " + `×${wmult}`);

    // Single item
    const one = pf1.utils.limitPrecision(this.item.system.weight.converted.one, 3);
    if (one !== base) content.push(game.i18n.format("PF1.StackDetails.PerItem", { value: `${one} ${unit}` }));

    // Entire stack
    if (this.item.system.quantity > 1) {
      const total = pf1.utils.limitPrecision(this.item.system.weight.converted.total, 3);
      content.push(game.i18n.format("PF1.StackDetails.Stack", { value: `${total} ${unit}` }));
    }
  }

  _onHoverPriceTooltip(event, content, identified = true) {
    /** @type {pf1.models.item.PhysicalItemModel} */
    const system = this.item.system;

    let cp = system.getValue({ single: true, forceUnidentified: !identified });

    cp = Math.floor(cp); // getValue() can return decimals

    const valueParts = (cp) => {
      const c = pf1.utils.currency.split(cp);
      const inline = [];
      for (const [key, rawValue] of Object.entries(c)) {
        if (rawValue > 0) {
          const value = pf1.utils.limitPrecision(rawValue, 2);
          inline.push(game.i18n.format(`PF1.Currency.Inline.${key}`, { value }));
        }
      }
      return inline;
    };

    const inline = valueParts(cp);
    // Add base zero if no value
    if (inline.length === 0) {
      inline.push(game.i18n.format(`PF1.Currency.Inline.${pf1.config.currency.standard}`, { value: 0 }));
    }

    // Include base price if it differs from per item price
    const base = system.getValue({ base: true, forceUnidentified: identified === false });

    if (cp !== base || system.quantity > 1) {
      const inlineBase = valueParts(base);
      content.push(game.i18n.format("PF1.StackDetails.Base", { value: pf1.utils.i18n.join(inlineBase) }));
    }

    if (system.quantity > 1) {
      content.push(game.i18n.format("PF1.StackDetails.PerItem", { value: pf1.utils.i18n.join(inline) }));
    }
  }

  /**
   * Validate input formula for basic errors.
   *
   * @internal
   * @param {HTMLElement} el
   */
  async _validateFormula(el) {
    const formula = el.value;
    if (!formula) return;

    let roll;
    // Test if formula even works
    try {
      roll = Roll.create(formula || "0");
      await roll.evaluate({ allowInteractive: false });
    } catch (e) {
      el.dataset.tooltip = e.message;
      el.classList.add("invalid");
      el.setCustomValidity(e.message);
      return;
    }

    // Formulas not meant for checks or other rolls must be deterministic
    if (el.classList.contains("simple")) {
      if (!roll.isDeterministic || formula.includes("@")) {
        el.dataset.tooltip = "PF1.Warning.FormulaMustBeSimple";
        el.classList.add("invalid");
        el.setCustomValidity(game.i18n.localize("PF1.Warning.FormulaMustBeSimple"));
      }
    }
    // TODO: Make this selection better
    else if (!el.classList.contains("roll")) {
      if (!roll.isDeterministic) {
        el.dataset.tooltip = "PF1.Warning.FormulaMustBeDeterministic";
        el.classList.add("invalid");
        el.setCustomValidity(game.i18n.localize("PF1.Warning.FormulaMustBeDeterministic"));
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(...args) {
    super._onClose(...args);

    this.#controller?.abort();
    this.#controller = null;
  }

  /**
   * Activate listeners for interactive item sheet events
   *
   * @hidden
   * @override
   */
  _onRender(context, options) {
    super._onRender(context, options);

    const editable = this.isEditable;

    this.#resetPending();

    this.#controller?.abort();
    this.#controller = new AbortController();

    const html = this.element.querySelector(".window-content");

    new foundry.applications.ux.DragDrop.implementation({
      dragSelector: ".draggable",
      permissions: {
        dragstart: this._canDragStart.bind(this),
        drop: this._canDragDrop.bind(this),
      },
      callbacks: {
        dragstart: this._onDragStart.bind(this),
        //dragover: this._onDragOver.bind(this),
        drop: this._onDrop.bind(this),
      },
    }).bind(this.element);

    // Apply root element details
    html.dataset.tooltipClass = "pf1";
    html.classList.toggle("editable", editable);
    html.classList.toggle("locked", !editable);

    // Generic click listener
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

    const hasActor = !!this.actor;

    // Mark proficiency in indeterminate state if not forced but actor has it.
    if (
      hasActor &&
      this.item.system.proficient !== true &&
      ["weapon", "equipment", "attack"].includes(this.item.type)
    ) {
      if (this.item.system.isProficient) {
        const proficiency = html.querySelector("input[name='system.proficient']");
        if (proficiency) proficiency.indeterminate = true;
      }
    }

    // Mark broken in indeterminate state if it's automatically designated broken but not explicitly
    if (this.item.isPhysical) {
      if (this.item.system.isBroken && this.item.system.broken !== true) {
        const broken = html.querySelector("input[name='system.broken']");
        if (broken) {
          broken.indeterminate = true;
          broken.dataset.tooltip = "PF1.AutoBroken";
        }
      }
    }

    /* -------------------------------------------- */
    /*  Script Calls
    /* -------------------------------------------- */

    // Everything below here is only needed if the sheet is editable
    if (!editable) {
      for (const el of html.querySelectorAll("span.text-box")) {
        el.classList.add("readonly");
      }
      return;
    }

    this._onPostRender(html);
  }

  /**
   * Post-Render handling
   *
   * Sheet handling that is not needed for rendering
   *
   * @internal
   * @param {HTMLElement} html
   */
  async _onPostRender(html) {
    // Add warning about formulas
    for (const el of html.querySelectorAll("input.formula")) {
      this._validateFormula(el);
    }
  }

  /**
   * Click handler
   *
   * @param {PointerEvent} event
   */
  #onClick(event) {
    if (!event.cancelable) return; // Event has been canceled

    const target = event.target.closest("[data-action]");

    // Non-action click handler
    if (!target) {
      this._onClick(event, event.target);
    }
  }

  /**
   * Non-action button clicks
   *
   * @protected
   * @hidden
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target - Click target
   * @returns {boolean} - True if this click was handled, false otherwise
   */
  _onClick(event, target) {
    if (target.dataset.action) return;

    switch (target.tagName) {
      // <input> handler
      case "INPUT":
        // Select the whole text on click
        if (target.classList.contains("select-on-click")) {
          target.select();
          return true;
        }
        return false;
      // <span> handler
      // TODO: Convert to action
      case "SPAN":
        // Originally matched span.text-box.value, simplified here
        if (target.dataset.for && target.classList.contains("text-box")) {
          this._onSpanTextInput(event, target, this._commitSpanTextInputValue.bind(this));
          return true;
        }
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

    const { for: subject, wheelStep, min, max } = target.dataset;
    if (!wheelStep || !subject) return;

    const isInput = target instanceof HTMLInputElement;
    const value = isInput ? parseFloat(target.value) : parseFloat(target.textContent);
    if (Number.isNaN(value)) return;

    const increase = -Math.sign(event.deltaY);
    const amount = parseFloat(target.dataset.wheelStep) || 1;

    const minValue = min?.length ? parseInt(min) : -Infinity;
    const maxValue = max?.length ? parseInt(max) : Infinity;
    const newValue = Math.clamp(value + amount * increase, minValue, maxValue);

    if (isInput) {
      target.value = newValue;
    } else {
      target.textContent = `${newValue}`;
    }

    if (!this.#PENDING.leave[subject]) {
      this.#PENDING.leave[subject] = true;

      target.addEventListener("pointerleave", () => this._onFinishWheelUpdate(target), {
        passive: true,
        once: true,
        signal: this.#controller.signal,
      });
    }
  }

  static WHEEL_UPDATE_SCOPES = ["action"];

  /**
   * Finalize Wheel Update
   *
   * @protected
   * @param {HTMLElement} target
   * @returns {object|undefined} - object with wheel element info, undefined if this is not valid element
   */
  _onFinishWheelUpdate(target) {
    const updateTarget = target.dataset.for;
    delete this.#PENDING.leave[updateTarget];

    const isInput = target instanceof HTMLInputElement;

    const value = parseInt(isInput ? target.value : target.textContent);
    if (Number.isNaN(value)) throw new Error("Wheel update resulted in invalid value!");

    const [scope, id, subject] = updateTarget.split(".");

    if (!this.constructor.WHEEL_UPDATE_SCOPES.includes(scope))
      throw new Error(`Unsupported wheel update scope: ${scope}`);

    if (scope === "action") {
      const action = this.item.actions.get(id);
      if (!action) throw new Error(`Action "${id}" not found!`);

      switch (subject) {
        case "uses":
          //console.debug(`PF1 | Updating action "${action.id}" uses from`, action.uses?.self?.value || 0, "to", value);
          action.update({ "uses.self.value": value });
          return;
      }
    }

    // Return info, in case this was unhandled, to inheritors
    return { scope, id, subject, value };
  }

  /**
   * Pointer Enter event handler delegate
   *
   * @internal
   * @hidden
   * @param {PointerEvent} event
   */
  _onPointerEnter(event) {
    const target = event.target;

    // Sidebar tooltip
    if (target.matches(".details-tooltip")) {
      this._onDisplaySidebarTooltip(event, target);
    }
    // Open Change Menu
    else if (target.matches(".change[data-change-id] a.menu")) {
      this._onOpenChangeMenu(event, target);
    }
  }

  /**
   * Pointer Leave event handler delegate
   *
   * @internal
   * @hidden
   * @param {PointerEvent} event
   */
  _onPointerLeave(event) {
    const target = event.target;

    if (target.matches(".details-tooltip")) {
      game.tooltip.deactivate();
    } else if (target.matches(".change[data-change-id] a.menu")) {
      game.tooltip.deactivate();
    }
  }

  // --- ACTIONS ---

  /**
   * Open Material Selector
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onMaterialSelector(event, target) {
    event.preventDefault();

    const name = target.dataset.for;

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.MaterialSelector && o.name === name && o.document === this.item
    );
    app ??= new pf1.applications.MaterialSelector({ name, document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Open Alignment Change Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} _target - Click target
   */
  static _onEditAlignmentChange(event, _target) {
    event.preventDefault();

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.AlignmentChangeEditor && o.document === this.item
    );
    app ??= new pf1.applications.AlignmentChangeEditor({ document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Edit <span> input
   *
   * @internal
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @param {Function} callback
   */
  _onSpanTextInput(event, target, callback) {
    // Replace span element with an input (text) element
    const newEl = document.createElement(`INPUT`);
    newEl.type = "text";

    // Copy data props
    for (const [key, value] of Object.entries(target.dataset)) {
      newEl.dataset[key] = value;
    }

    // Copy wheeling information
    if (target.classList.contains("wheel-adjust")) {
      newEl.classList.add("wheel-adjust");
    }

    // Set value of new input element
    let prevValue = target.textContent;
    if (target.classList.contains("placeholder")) prevValue = "";

    const noCap = target.classList.contains("no-value-cap");

    const name = target.getAttribute("name");
    let maxValue;
    if (name) {
      newEl.name = name;
      prevValue = foundry.utils.getProperty(this.item, name) || "";
      if (typeof prevValue !== "string") prevValue = prevValue.toString();

      if (name.endsWith(".value") && !noCap) {
        const maxName = name.replace(/\.value$/, ".max");
        maxValue = foundry.utils.getProperty(this.item, maxName);
      }
    }
    newEl.value = prevValue;

    // Toggle classes
    const forbiddenClasses = new Set(["placeholder", "direct", "allow-relative"]);
    for (const cls of target.classList) {
      if (!forbiddenClasses.has(cls)) newEl.classList.add(cls);
    }

    // Replace span with input element
    const allowRelative = target.classList.contains("allow-relative"),
      clearValue = parseFloat(target.dataset.clearValue || "0");
    target.replaceWith(newEl);
    let changed = false;

    function resetSpanInput() {
      // console.debug("PF1 | Cancelling <span> edit, resetting element.");
      newEl.replaceWith(target);
      // Cleanup
      newEl.removeEventListener("keypress", keyPressHandler);
      newEl.removeEventListener("focusout", focusOutHandler);
      newEl.remove();
    }

    function keyPressHandler(event) {
      if (event.key !== "Enter") return;
      changed = true;
      if (allowRelative) {
        const number = pf1.utils.internal.adjustNumberByStringCommand(
          parseFloat(prevValue),
          newEl.value,
          maxValue,
          clearValue
        );
        newEl.value = number;
      }

      if (newEl.value.toString() === prevValue.toString()) {
        resetSpanInput();
      } else if (typeof callback === "function") {
        callback(event, newEl);
      }
    }

    function focusOutHandler(event) {
      if (changed) return;
      changed = true;

      if (allowRelative && parseFloat(prevValue) !== parseFloat(newEl.value)) {
        const number = pf1.utils.internal.adjustNumberByStringCommand(
          parseFloat(prevValue),
          newEl.value,
          maxValue,
          clearValue
        );
        newEl.value = number;
      }

      if (newEl.value === prevValue) {
        resetSpanInput();
      } else {
        callback(event, newEl);
      }
    }

    newEl.addEventListener("keypress", keyPressHandler, { signal: this.#controller.signal });
    newEl.addEventListener("focusout", focusOutHandler, { once: true, signal: this.#controller.signal });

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
   * @returns {Promise<void>}
   * @throws {Error}
   */
  _commitSpanTextInputValue(event, target) {
    const [scope, id, subject] = target.dataset.for.split(".");
    if (scope !== "action") throw new Error(`Unsupported update scope: ${scope}`);

    /** @type {pf1.components.Action} */
    const action = this.item.actions.get(id);

    const isInput = target instanceof HTMLInputElement;
    let value;
    if (isInput) value = target.value;
    else value = target.textContent;
    value = parseFloat(value);

    const paths = {
      uses: "uses.self.value",
    };

    const name = paths[subject];
    if (!name) throw new Error(`Invalid indirect update subject: ${subject}`);

    return action.update({ [name]: value });
  }

  /* -------------------------------------------- */

  /**
   * Open Compendium Browser
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCompendiumBrowser(event, target) {
    event.preventDefault();

    const category = target.dataset.category;

    // TODO: Apply filters
    pf1.applications.compendiums[category].render({ force: true, focus: true });
  }

  /**
   * Create Script Call
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateScriptCall(event) {
    // Find valid category
    const category = pf1.registry.scriptCalls.find((category) => category.itemTypes.has(this.item.type));
    if (!category) throw new Error("No valid script call categories found!");

    // Find semi-unique name
    let i = 1;
    const baseName = game.i18n.localize("PF1.ScriptCalls.NewName");
    let name = baseName;
    const names = new Set(this.item.scriptCalls?.map((s) => s.name) ?? []);
    while (names.has(name)) {
      name = `${baseName} (${i++})`;
    }

    const newScripts = await pf1.components.ItemScriptCall.create([{ name, category: category.id, type: "script" }], {
      parent: this.item,
    });

    if (newScripts) for (const script of newScripts) script.edit();
  }

  /**
   * Delete Script Call
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteScriptCall(event, target) {
    const scriptId = target.closest("[data-script-id]").dataset.scriptId;
    /** @type {pf1.components.ItemScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = event.shiftKey ? !skipDialogSetting : skipDialogSetting;
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.format("PF1.ScriptCalls.Delete.Title", { script: script.name }) },
          classes: ["pf1-v2", "delete-script-call"],
          content: `<p>${game.i18n.format("PF1.ScriptCalls.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) script.delete();
  }

  /**
   * Edit Script Call
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditScriptCall(event, target) {
    const scriptId = target.closest("[data-script-id]").dataset.scriptId;
    /** @type {pf1.components.ItemScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    script.edit({ editable: this.isEditable });
  }

  /**
   * Hide Script Call
   * or unhide
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onHideScriptCall(event, target) {
    const scriptId = target.closest("[data-script-id]").dataset.scriptId;
    /** @type {pf1.components.ItemScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    script.update({ hidden: !script.hidden });
  }

  /**
   * Open Help Browser
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onHelpBrowser(event, target) {
    event.preventDefault();

    pf1.applications.helpBrowser.openUrl(target.dataset.url);
  }

  /**
   * Use Item
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onUse(event, target) {
    const options = { event };
    if (event.shiftKey) options.skipDialog = true;
    return this.item.use(options);
  }

  /**
   * Display Chat Card
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCard(event, target) {
    this.item.displayCard();
  }

  /**
   * Edit Sources
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditSources(event, target) {
    pf1.applications.ContentSourceEditor.open(this.item, { editable: this.isEditable });
  }

  /**
   * By default, returns true only for GM
   *
   * @override
   * @hidden
   */
  _canDragStart(selector) {
    return true;
  }

  /**
   * Override of drag start event handler
   *
   * @internal
   * @override
   * @param {DragEvent} event
   */
  _onDragStart(event) {
    const elem = event.target;

    // Drag action
    const actionId = elem.dataset.actionId;
    if (actionId) {
      /** @type {pf1.components.Action} */
      const action = this.item.actions.get(actionId);
      const obj = { type: pf1.const.dragTypes.action, uuid: action.uuid, actionId: action.id, data: action.toObject() };
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }

    // Drag Change
    const changeId = elem.dataset.changeId;
    if (changeId) {
      /** @type {pf1.components.ItemChange} */
      const ch = this.item.changes.get(changeId);
      const obj = { type: pf1.const.dragTypes.change, data: ch.toObject(), changeId, uuid: ch.uuid };
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }

    // Drag link
    if (elem.matches(".links-item .item-name")) {
      const el = elem.closest("[data-uuid]");
      const type = el.closest("[data-tab]")?.dataset.tab;
      const uuid = pf1.utils.internal.uniformUuid(el.dataset.uuid, this.actor);
      const index = Number(el.dataset.index);
      const link = this.item.system.links?.[type]?.[index];
      const obj = { type: "Item", uuid, pf1Link: {} };
      if (link) obj.pf1Link.level = link.level;
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }
  }

  /**
   * Allow non-GM to drag&drop actions and items (for containers) to this sheet.
   *
   * @override
   * @hidden
   */
  _canDragDrop() {
    return this.isEditable;
  }

  /**
   * Handle item drop events
   *
   * @param {Event} event     - The originating drop event
   * @param {ItemPF} srcDoc   - The dropped item document
   * @param {object} dropData - The drop data
   * @returns {Promise<void>}
   */
  async _onDropItem(event, srcDoc, dropData) {
    const item = this.item;

    // Link charges
    if (event.target.closest(".uses-source")) {
      // If the dropped item isn't on the same actor, abort
      if (!srcDoc || srcDoc.actor !== item.actor) return;
      if (srcDoc.system.tag === item.system.tag) return; // Same item
      if (srcDoc.links.charges) {
        ui.notifications.warn("PF1.Warning.CannotCreateChargeLink2", {
          localize: true,
          format: { target: item.name, source: srcDoc.name, deepTarget: srcDoc.links.charges.name },
        });
        return; // Already has a resource parent
      }
      if (!srcDoc.actor.system.resources[srcDoc.system.tag]) return; // Not a valid resource

      // Add as resource parent
      await item.update({ "system.uses.source": srcDoc.system.tag });
    }
    // Links handler
    else {
      const linksTab = event.target.closest(".tab.links .tab[data-group='links']");
      if (linksTab) this._onDropLink(event, dropData);
    }
  }

  /**
   * @override
   * @hidden
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    if (!this.isEditable) return;

    event.preventDefault();
    event.stopPropagation();

    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);
    const { type, uuid } = dropData;

    // Dropped into a text box or textarea
    // Special case for charge link field
    const target = event.target;
    if (
      target.matches("textarea,input[type='text']") &&
      target.name !== "system.uses.source" &&
      !target.disabled &&
      !target.readOnly
    ) {
      return this._onDropText(event, dropData);
    }

    if (!type) return void console.warn("PF1 | Unrecognized drop data received"); // Weird drop, just bail out on it

    /** @type {ItemPF} */
    const item = this.item;

    const srcDoc = uuid ? await fromUuid(uuid) : null;

    switch (type) {
      // Handle actions
      case pf1.const.dragTypes.action: {
        const actionData = srcDoc.toObject();

        /** @type {ItemPF} */
        const parentItem = srcDoc.item;

        const actionId = actionData._id || dropData.actionId;

        this.changeTab("details", "primary", { event });

        // Re-order
        if (parentItem === item) {
          const targetActionId = event.target.closest(".item[data-action-id]")?.dataset.actionId;
          if (!targetActionId) return void console.debug("Action dropped at an indeterminate location; ignoring");

          // Dropped onto self, ignore.
          if (targetActionId === actionId) return void console.debug(`Action [${uuid}] dropped onto itself; ignoring`);

          /** @type {object[]} */
          const prevActions = item.toObject().system.actions ?? [];

          let targetIdx;
          if (targetActionId) targetIdx = prevActions.indexOf(prevActions.find((o) => o._id === targetActionId));
          else targetIdx = prevActions.length - 1;
          const srcIdx = prevActions.indexOf(prevActions.find((o) => o._id === actionId));

          const [actionData] = prevActions.splice(srcIdx, 1);
          prevActions.splice(targetIdx, 0, actionData);

          await this.item.update({ "system.actions": prevActions });
        }
        // Add to another item
        else {
          delete actionData._id;
          return pf1.components.Action.create([actionData], { parent: this.item });
        }
        break;
      }
      case pf1.const.dragTypes.change:
        return this._onDropChange(event, dropData);
      case "Item":
        return this._onDropItem(event, srcDoc, dropData);
      case pf1.const.dragTypes.source: {
        const src = dropData.data;
        const origin = await fromUuid(dropData.uuid);
        if (!origin) return;
        if (origin === this.item) return; // From same item

        const sources = this.item.toObject().system.sources ?? [];

        // Disallow same ID source copy
        if (src.id && sources.some((osrc) => (src.id ? osrc.id === src.id : osrc.title === src.title))) {
          ui.notifications.warn("PF1.ContentSource.Errors.DuplicateID", { localize: true });
          return;
        }

        sources.push(src);
        await this.item.update({ "system.sources": sources });
        if (!event.shiftKey) {
          pf1.applications.ContentSourceEditor.open(this.item);
          // TODO: Activate desired tab.
        }
        break;
      }
      case "Macro": {
        if (!uuid) return;
        const categories = pf1.registry.scriptCalls.filter((category) => category.itemTypes.has(this.item.type));
        if (categories.length === 0) {
          ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type } });
          return;
        }

        const categoryChoices = {};
        for (const c of categories) {
          categoryChoices[c.id] = c.name;
        }

        const preSelectCategory = event.target.closest(".script-calls [data-category]")?.dataset.category;

        const result = await foundry.applications.api.DialogV2.wait({
          window: { title: game.i18n.format("PF1.ScriptCalls.SelectCategory") },
          classes: ["pf1-v2", "script-category-select", "standard-form"],
          content: await foundry.applications.handlebars.renderTemplate(
            "systems/pf1/templates/apps/script-category-select.hbs",
            {
              id: "add-macro-" + this.id,
              categories: categoryChoices,
              category: preSelectCategory,
            }
          ),
          buttons: [
            {
              label: "PF1.Confirm",
              callback: (event, button, dialog) => new foundry.applications.ux.FormDataExtended(button.form).object,
            },
          ],
          modal: true,
        });

        if (!result) return;

        const { category, priority } = result;

        await pf1.components.ItemScriptCall.create(
          [
            {
              type: "macro",
              value: uuid,
              priority,
              category,
            },
          ],
          {
            parent: this.item,
          }
        );

        this.changeTab("advanced", "primary", { event });
        break;
      }
      default:
        ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type } });
        break;
    }
  }

  /**
   * Handle dropping content-linkable data to `<textarea>` or text `<input>`
   *
   * @internal
   * @param {DragEvent} event
   * @param {object} dropData
   */
  async _onDropText(event, dropData) {
    if (!dropData) return;

    const elem = event.target;
    if (elem.disabled || elem.readOnly) return;

    event.preventDefault();
    event.stopPropagation();

    let text;

    // Assume plain text if drop data is empty or misses some required common data
    if (foundry.utils.isEmpty(dropData) || !dropData.type || !dropData.uuid) {
      text = event.dataTransfer.getData("text");
      if (!text) return void ui.notifications.warn("PF1.Error.InvalidTextDrop", { localize: true });
    } else {
      text = await CONFIG.ux.TextEditor.getContentLink(dropData, { relativeTo: this.actor });
      if (!text) return void ui.notifications.warn("PF1.Error.InvalidContentLinkDrop", { localize: true });
    }

    // Insert text
    // TODO: Replace painted text if any
    // TODO: Insert at cursor position
    if (elem instanceof HTMLTextAreaElement) {
      elem.value = elem.value ? elem.value + "\n" + text : text;
    }
    // Regular input
    else {
      elem.value = elem.value + text;
    }

    this._onSubmitForm(this.options.form, event); // Save
  }

  /**
   * Handle drop into links
   *
   * @internal
   * @param {DragEvent} event
   * @param {object} data
   */
  async _onDropLink(event, data) {
    const elem = event.target;
    const category = elem.closest("[data-tab]").dataset.tab;

    // Try to extract the data
    if (!data.type) throw new Error("Invalid drop data received");

    const targetItem = await fromUuid(data.uuid);
    if (!targetItem || !(targetItem instanceof Item))
      throw new Error(`UUID did not resolve to valid item: ${data.uuid}`);

    // Add extra data
    const extraData = {};
    switch (category) {
      case "supplements": {
        const level = data.pf1Link?.level;
        if (Number.isNumeric(level)) extraData.level = level;
        break;
      }
    }

    await this.item.createItemLink(category, targetItem, extraData, { interactive: true });
  }

  /**
   * Handle {@link pf1.components.ItemChange} drop events.
   *
   * @internal
   * @param {DragEvent} event - The originating drop event
   * @param {object} data - The data extracted from the drop event
   * @returns {Promise<void>}
   */
  async _onDropChange(event, data) {
    const item = this.item;

    /** @type {pf1.components.ItemChange} */
    const change = await fromUuid(data.uuid);
    const chData = change.toObject();

    /** @type {ItemPF} */
    const parentItem = change.document;

    const changeId = chData._id || data.changeId;

    this.changeTab("changes", "primary", { event });

    const isSameItem = parentItem === item;

    // Sort in same item
    if (isSameItem) {
      const targetChangeId = event.target.closest(".change[data-change-id]")?.dataset.changeId;
      if (!targetChangeId) return void console.debug("Change dropped at an indeterminate location; ignoring");

      // Dropped onto self, ignore.
      if (changeId === targetChangeId) return void console.debug(`Change [${data.uuid}] dropped onto itself; ignoring`);

      // Re-arrange
      /** @type {Array<object>} */
      const changes = item.toObject().system.changes ?? [];
      const removed = changes.findSplice((c) => c._id === changeId);
      if (!removed) return;
      const idx = changes.findIndex((c) => c._id === targetChangeId);
      if (idx !== -1) {
        changes.splice(idx, 0, removed);
        return item.update({ "system.changes": changes });
      }
    }
    // Duplicate
    else {
      delete chData._id;
      return pf1.components.ItemChange.create([chData], { parent: item });
    }
  }

  /**
   * Handle spawning the TraitSelector application which allows a checkbox of multiple trait options
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event   The click event which originated the selection
   * @param {HTMLElement} target
   */
  static _onTraitSelector(event, target) {
    event.preventDefault();

    if (!this.isEditable) return;

    const options = {
      name: target.dataset.for,
      title: game.i18n.localize(target.dataset.title),
      subject: target.dataset.options,
      hasCustom: target.dataset.hasCustom !== "false",
    };

    const collator = pf1.utils.i18n.sortCollator;
    const sortTuple = (arr) => arr.sort(([_0, a], [_1, b]) => collator.compare(a, b));

    let choices;
    if (target.dataset.options in pf1.registry) {
      let entries = pf1.registry[target.dataset.options];
      if (target.dataset.resist) entries = entries.filter((e) => e.resist);
      choices = entries.map((e) => [e.id, e.name]);
      sortTuple(choices);
      options.choices = Object.fromEntries(choices);
    } else if (target.dataset.options in pf1.config) {
      options.choices = pf1.config[target.dataset.options];
    } else if (target.dataset.options === "subschool") {
      const school = target.dataset.school;
      const subs = new Set([...pf1.config.spellSubschoolsMap[school], ...this.item.system.subschool.base]);
      const choices = {};
      for (const key of subs) {
        choices[key] = pf1.config.spellSubschools[key];
      }
      options.choices = choices;
    } else if (target.dataset.options === "classSkills") {
      if (this.item.actor) {
        options.choices = Object.fromEntries(
          this.item.actor.allSkills
            .map((skill) => [skill, this.item.actor.getSkillInfo(skill).fullName])
            .sort(([_0, a], [_1, b]) => collator.compare(a, b))
        );
      } else {
        options.choices = pf1.config.skills;
      }
    }

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.TraitSelector && o.options.name === options.name
    );
    app ??= new pf1.applications.TraitSelector({ ...options, document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Handle spawning the ActorResistanceSelector application which allows a number entry of multiple trait options
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event   The click event which originated the selection
   * @param {HTMLElement} target
   */
  static _onResistanceSelector(event, target) {
    event.preventDefault();

    const options = {
      name: target.dataset.for,
      title: game.i18n.localize(target.dataset.title),
      fields: target.dataset.fields,
      width: target.dataset.options === "dr" ? 575 : 450,
      isDR: target.dataset.options === "dr",
    };

    const app = Object.values(this.item.apps).find(
      (app) => app instanceof pf1.applications.DamageResistanceSelector && app.options.name === options.name
    );

    if (app) {
      app.render(true);
      app.bringToFront();
    } else {
      new pf1.applications.DamageResistanceSelector({ document: this.item, ...options }).render(true);
    }
  }

  /**
   * Edit Movement Speeds
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditSpeeds(event, target) {
    event.preventDefault();

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.SpeedEditor && o.document === this.item
    );
    app ??= new pf1.applications.SpeedEditor({ document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Handle ambiguous clicks on actions
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event - The click event on the item
   * @param {HTMLElementEventMap} target
   */
  static async _onActionClick(event, target) {
    // Right click, edit
    if (event.button === 2) {
      this.constructor._onEditAction.call(this, event, target);
    }
    // Left click, expand
    else {
      this.constructor._onActionSummary.call(this, event, target);
    }
  }

  /**
   * Toggle inline display of an item's summary/description by expanding or hiding info div
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event - The click event on the item
   * @param {HTMLElementEventMap} target
   */
  static async _onActionSummary(event, target) {
    event.preventDefault();

    const li = event.target.closest(".item[data-action-id]");
    // Check whether pseudo-item belongs to another collection
    const action = this.item.actions.get(li.dataset.actionId);

    const rollData = action.getRollData();

    // For actions (embedded into a parent item), show only the action's summary instead of a complete one
    const { actionDescription, properties } = await action.getChatData({ chatcard: false, rollData });

    // Toggle summary
    if (li.classList.contains("expanded")) {
      const summary = li.querySelector(".action-summary");
      pf1.utils.dom.slideUp(summary, { remove: true });
    } else {
      const templateData = {
        description: actionDescription,
        properties,
      };
      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/items/parts/item-action-summary.hbs",
        templateData
      );

      const div = document.createElement("div");
      div.innerHTML = await CONFIG.ux.TextEditor.enrichHTML(content, {
        rollData,
        secrets: this.item.isOwner,
        evaluate: false,
      });

      const summary = div.firstElementChild;
      pf1.utils.dom.slideDown(summary, { parent: li });
    }
    li.classList.toggle("expanded");
  }

  /**
   * Open linked Document sheet.
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onOpenDocument(event, target) {
    event.preventDefault();
    const el = target.closest("[data-uuid],[data-item-id]");
    const { uuid, itemId } = el.dataset;

    let doc;
    if (itemId) doc = this.actor.items.get(itemId);
    else doc = await fromUuid(uuid, { relative: this.actor });

    doc.sheet.render(true, { focus: true }); // TODO: Handle AppV1 and AppV2 separately
  }

  /**
   * Get Unique Action Name
   *
   * @internal
   * @param {string} base
   */
  _getUniqueActionName(base) {
    base = base.replace(/\s*\(\d+\)$/, ""); // Strip existing number

    let name = base;
    const names = new Set(this.item.actions?.map((act) => act.name) ?? []);
    if (names.size === 0) return base;

    let iter = 1;
    // Find unique name
    while (names.has(name)) name = `${base} (${iter++})`;

    return name;
  }

  /**
   * Create Action
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateAction(event, target) {
    event.preventDefault();

    const baseName = ["weapon", "attack"].includes(this.item.type)
      ? game.i18n.localize("PF1.Attack")
      : game.i18n.localize("PF1.Use");

    const newActionData = {
      name: this._getUniqueActionName(baseName),
    };

    const newActions = await pf1.components.Action.create(newActionData, { parent: this.item });
    for (const action of newActions) action.sheet.render(true);
  }

  /**
   * Edit Action
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditAction(event, target) {
    event.preventDefault();

    const li = target.closest(".item[data-action-id]");
    if (!this.element.contains(li)) return;

    this.item.actions.get(li.dataset.actionId).sheet.render(true);
  }

  /**
   * Duplicate Action
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDuplicateAction(event, target) {
    const actionId = target.closest(".item[data-action-id]")?.dataset.actionId;

    const action = this.item.actions.get(actionId).toObject();
    action.name = this._getUniqueActionName(action.name);
    delete action._id;

    const [change] = await pf1.components.Action.create(action, { parent: this.item });

    change.sheet.render(true);
  }

  /**
   * Delete Action
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteAction(event, target) {
    const actionId = target.closest(".item[data-action-id]").dataset.actionId;
    const action = this.item.actions.get(actionId);

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = event.shiftKey ? !skipDialogSetting : skipDialogSetting;
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.format("PF1.DeleteActionTitle", { name: action.name }) },
          classes: ["pf1-v2", "delete-action"],
          content: `<p>${game.i18n.format("PF1.DeleteActionConfirmation", { name: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    action.delete();
  }

  /**
   * Open Text Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onOpenTextEditor(event, target) {
    event.preventDefault();

    if (!this.isEditable) throw new Error("Document is not editable!");

    const { path } = event.target.dataset;

    const value = await pf1.applications.HTMLEditor.wait({
      document: this.item,
      path,
      window: { title: `${game.i18n.localize("PF1.Instructions")} – ${this.item.name}` },
    });

    if (value === null) return;

    this.item.update({ [path]: value });
  }

  /**
   * Open sidebar tooltip
   *
   * @internal
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  async _onDisplaySidebarTooltip(event, target) {
    const content = this._getSidebarTooltipContent(event, target);
    if (!content) return;

    const template = document.createElement("template");
    template.innerHTML = content;

    game.tooltip.activate(target, {
      html: template.content,
      direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.RIGHT,
      cssClass: "pf1",
    });
  }

  /**
   * Open static tooltip for a Change
   *
   * @internal
   * @param {PointerEvent} event
   */
  async _onOpenChangeMenu(event) {
    const el = event.target;

    const changeId = el.dataset.changeId;
    if (!changeId) return;

    // Already open
    if (document.querySelector(`.locked-tooltip.pf1.change-${changeId}`)) return;

    const content = document.createElement("div");
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1/templates/items/parts/item-change-tooltip.hbs",
      { changeId }
    );

    //  Map to sheet actions
    content.addEventListener(
      "click",
      (event) => {
        const button = event.target;
        const { action } = button.dataset;

        const handler = this.options.actions[action];

        handler?.call(this, event, button);
      },
      { signal: this.#controller.signal }
    );

    await game.tooltip.activate(el, {
      html: content,
      locked: true,
      direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.LEFT,
      cssClass: "pf1 change-menu change-" + changeId,
    });
  }

  /**
   * Edit Change
   *
   * @internal
   * @this {ItemSheetPF}
   * @param {PointerEvent} event - Click event
   * @param {HTMLElement} target
   * @param {boolean} [tooltip] - Is this event from locked tooltip?
   * @returns {void}
   */
  static _onEditChange(event, target) {
    event.preventDefault();
    const el = event.target;
    const changeId = el.closest("[data-change-id]").dataset.changeId;
    const change = this.item.changes.get(changeId);
    if (!change) throw new Error(`Could not find change "${changeId}"`);

    // eslint-disable-next-line unicorn/prefer-query-selector
    const tooltip = document.getElementById("tooltip");
    const isTooltip = tooltip.contains(target);

    if (isTooltip) game.tooltip.dismissLockedTooltip(el.closest(".locked-tooltip"));
    return void pf1.applications.ChangeEditor.wait({ change, document: this.item });
  }

  /**
   * Duplicate Change
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static _onDuplicateChange(event, target) {
    event.preventDefault();

    const { changeId } = target.dataset;

    const changes = this.item.toObject().system.changes ?? [];
    const old = changes.find((c) => c._id === changeId);
    delete old._id;

    const tooltip = target.closest(".locked-tooltip");
    game.tooltip.dismissLockedTooltip(tooltip);

    return pf1.components.ItemChange.create([old], { parent: this.item });
  }

  /**
   * Delete Change
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteChange(event, target) {
    event.preventDefault();

    const changeId = target.dataset.changeId;

    const tooltip = target.closest(".locked-tooltip");
    game.tooltip.dismissLockedTooltip(tooltip);
    const change = this.item.changes.get(changeId);

    if (!change) throw new Error(`Change "${changeId}" not found!`);

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = change.isEmpty || (event.shiftKey ? !skipDialogSetting : skipDialogSetting);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.localize("PF1.Changes.Delete.Title") },
          classes: ["pf1-v2", "delete-change"],
          content: `<p>${game.i18n.format("PF1.Changes.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) change.delete();
  }

  /**
   * Create Change
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateChange(event, target) {
    event.preventDefault();

    const [change] = await pf1.components.ItemChange.create([{ modifier: "untyped" }], { parent: this.item });

    if (change) pf1.applications.ChangeEditor.wait({ change, document: this.item });
  }

  /**
   *  Create Context Note
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onCreateContextNote(event, target) {
    event.preventDefault();

    const contextNotes = this.item.toObject().system.contextNotes || [];
    contextNotes.push(pf1.components.ContextNote.schema.getInitialValue());
    const updateData = { "system.contextNotes": contextNotes };

    this.item.update(updateData);
  }

  /**
   * Delete Context Note
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<unknown>}
   */
  static async _onDeleteContextNote(event, target) {
    const li = target.closest(".context-note[data-note]");
    const noteIndex = Number(li.dataset.note);

    /** @type {Array<string>} */
    const contextNotes = this.item.toObject().system.contextNotes || [];
    contextNotes.splice(noteIndex, 1);
    const updateData = { "system.contextNotes": contextNotes };

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = event.shiftKey ? !skipDialogSetting : skipDialogSetting;
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.localize("PF1.ContextNotes.Delete.Title") },
          classes: ["pf1-v2", "delete-change"],
          content: `<p>${game.i18n.format("PF1.ContextNotes.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update(updateData);
  }

  /**
   * Select Context Note Target
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSelectContextNoteTarget(event, target) {
    event.preventDefault();

    if (!this.isEditable) return;

    // Prepare categories and changes to display
    const li = target.closest(".context-note[data-note]");
    const noteIndex = Number(li.dataset.note);
    const note = this.item.system.contextNotes[noteIndex];
    const categories = pf1.utils.internal.getBuffTargetDictionary("contextNotes", {
      actor: this.item.actor,
      item: this.item,
    });

    // Sort specific categories
    const sortable = new Set(["skill"]);
    const collator = pf1.utils.i18n.sortCollator;
    for (const category of categories) {
      if (!sortable.has(category.key)) continue;
      category.items.sort((a, b) => collator.compare(a.label, b.label));
    }

    const part1 = note?.target?.split(".")[0];
    const category = pf1.config.contextNoteTargets[part1]?.category ?? part1;

    // Show widget
    const result = await pf1.applications.CategorizedItemPicker.wait({
      window: { title: "PF1.Application.ContextNoteTargetSelector.Title" },
      categories,
      selected: { category, item: note?.target },
    });

    if (!result) return;

    const updateData = {};
    updateData[`system.contextNotes.${noteIndex}.target`] = result;
    this.item.update(updateData);
  }

  /**
   * Delete Link
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<unknown>}
   */
  static async _onDeleteLink(event, target) {
    event.preventDefault();

    const { type, uuid, index } = target.dataset;
    /** @type {Array<string>} */
    const links = this.item.toObject().system.links?.[type] ?? [];

    const deleted = links.splice(Number(index), 1);

    // Sanity check: Should happen only if update sneaks in between render and click
    if (deleted.uuid && deleted.uuid !== uuid) throw new Error("Link deletion UUID mismatch");

    // Call hook for deleting a link
    Hooks.callAll("pf1DeleteItemLink", this.item, deleted, type);

    const updateData = { "system.links": { [type]: links } };

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = event.shiftKey ? !skipDialogSetting : skipDialogSetting;
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.localize("PF1.Links.Delete.Title") },
          classes: ["pf1-v2", "delete-change"],
          content: `<p>${game.i18n.format("PF1.Links.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update(updateData);
  }

  static async _onDeleteResource(event, _target) {
    event.preventDefault();

    const updateData = { "system.uses.-=source": null };
    this.item.update(updateData);
  }

  /**
   * Makes a readonly text input editable, and focus it.
   *
   * The readonly state prevents it being submitted with rest of the form and causing data drift as it displays derives data.
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onProtectedInputText(event, target) {
    event.preventDefault();

    target.readOnly = false;

    // Get and set real value
    const { inputValue } = target.dataset;
    let origValue = inputValue ?? foundry.utils.getProperty(this.item._source, target.name);
    const displayValue = target.value;
    target.value = origValue || "";
    target.select();

    // Restore old display on unfocus if nothing was changed
    target.addEventListener(
      "blur",
      () => {
        if (typeof origValue === "number") origValue = origValue.toString();
        if (origValue === target.value) {
          target.readOnly = true;
          target.value = displayValue;
        }

        // Clear selection
        const s = document.getSelection();
        if (s.anchorNode === target || s.anchorNode === target.parentElement) s.removeAllRanges();
      },
      { once: true, passive: true, signal: this.#controller?.signal }
    );
  }

  /**
   * Create Linked Attack
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateLinkedAttack(event, target) {
    if (!this.actor) throw new Error(game.i18n.localize("PF1.Error.ItemNoOwner"));

    if (this.item.type !== "weapon") throw new Error("Only weapons can be created linked attacks from!");

    const item = this.item;

    const attackItem = pf1.documents.item.ItemAttackPF.fromItem(item);

    // Show in quickbar only if if the original item is there
    attackItem.system.showInQuickbar = item.system.showInQuickbar;

    // Create attack
    const newAttack = await Item.implementation.create(attackItem, { parent: this.actor });
    if (!newAttack) throw new Error("Failed to create attack from weapon");

    // Disable quick use of original weapon
    await item.update({ "system.showInQuickbar": false });

    // Create link
    await item.createItemLink("children", newAttack, undefined, { interactive: true });

    // Notify user
    ui.notifications.success("PF1.NotificationCreatedAttack", { format: { item: item.name } });
  }

  /**
   * Create Spellbook
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateSpellbook(event, target) {
    event.preventDefault();

    if (!this.actor) throw new Error(game.i18n.localize("PF1.Error.ItemNoOwner"));

    if (this.item.type !== "class") throw new Error("Only classes can create linked spellbooks!");

    await this.item.actor.createSpellbook({ ...this.item.system.casting, class: this.item.system.tag });

    // HACK: The above does not re-render this item sheet for some reason
    this.render();
  }

  /**
   * Open Entry Selector
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEntrySelector(event, target) {
    event.preventDefault();

    const options = {
      name: target.dataset.for,
      title: target.dataset.title,
      flag: target.dataset.flag === "true",
      boolean: target.dataset.boolean === "true",
      flat: target.dataset.flat === "true",
      fields: target.dataset.fields,
      dtypes: target.dataset.dtypes,
      choicesIdentifier: target.dataset.choices,
    };

    let app = Object.values(foundry.applications.instances).find(
      (o) => o instanceof pf1.applications.EntrySelector && o.name === options.name && o.document.id === this.id
    );
    app ??= new pf1.applications.EntrySelector({ ...options, document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Open Set Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditSet(event, target) {
    const options = {
      path: target.dataset.for,
      title: target.dataset.title,
      datalist: !["false", "no", "disabled"].includes(target.dataset.datalist),
      document: this.item,
    };

    const result = await pf1.applications.SetEditor.wait(options);

    // Check for no changes
    const newSet = new Set(result);
    newSet.delete(""); // Ensure new data doesn't include dupes

    const oldSet = new Set(foundry.utils.getProperty(this.item.toObject(), options.path) ?? []);

    // Update only if different
    if (oldSet.difference(newSet).size !== 0 || newSet.difference(oldSet).size !== 0) {
      this.item.update({ [options.path]: result });
    }
  }

  /**
   * Open Map Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditMap(event, target) {
    const options = {
      path: target.dataset.for,
      title: target.dataset.title,
      fields: target.dataset.fields.split(";"),
      type: target.dataset.type || "text",
      document: this.item,
    };

    const newMap = await pf1.applications.MapEditor.wait(options);

    delete newMap[""]; // Empty keys are bad

    const oldMap = foundry.utils.getProperty(this.item.toObject(), options.path) ?? {};

    // Remove deleted keys
    // TODO: use == update if most of the data has changed
    for (const key of Object.keys(oldMap)) {
      if (key in newMap) continue;
      newMap[`-=${key}`] = null;
    }

    this.item.update({ [options.path]: { ...newMap } });
  }

  /**
   * Select Item
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onItemSelector(event, target) {
    event.preventDefault();

    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });
    // This function should never be called without an actor
    if (!this.actor) throw new Error("No actor to find items from.");

    const { type, subType, category, empty, title, name } = target.dataset;

    const isAmmo = category === "ammo";
    const isCharge = category === "charges";

    const filter = (item) => {
      if (type && item.type !== type) return false;
      if (subType && item.subType !== subType) return false;

      if (isCharge) {
        if (!pf1.const.chargeSharingItems.has(item.type)) return false;
        if (!item.system.tag) return false; // Untagged items do not have resources
        if (!item.system.uses?.per) return false; // Doesn't have charge to link
        if (item.links.charges) return false; // Is inheriting charges
        if (item.system.tag === this.item.system.tag) return false;
      }

      if (isAmmo) {
        if (subType && item.system.subType !== subType) return false;
      }

      return true;
    };

    const options = {
      window: {
        title: `${game.i18n.format("PF1.SelectSpecific", { specifier: game.i18n.localize(title) })} - ${
          this.actor.name
        }`,
      },
      id: `${this.item.uuid}-item-selector`,
      actor: this.actor,
      empty: empty === "true" || empty !== "false",
      filterFunc: filter,
      selected: foundry.utils.getProperty(this.item, name),
    };

    const item = await pf1.utils.dialog.getItem(options);
    if (item === null) return;

    // Validate charge source linking
    if (isCharge) {
      if (!item.actor.system.resources[item.system.tag]) return; // Not a valid resource

      if (item.system.tag === this.item.system.tag) {
        ui.notifications.warn(game.i18n.localize("PF1.Warning.CannotSelfLink"));
        return; // Same item
      }

      // this item is already sharing charges itself
      const targetLinks = this.item.system.links?.charges ?? [];
      if (targetLinks.length > 0) {
        ui.notifications.warn(
          game.i18n.format("PF1.Warning.CannotCreateChargeLink", { target: item.name, source: this.item.name })
        );
        return;
      }

      // Link item tag instead of ID
      this.item.update({ [name]: item?.system.tag ?? null });
      return;
    }

    this.item.update({ [name]: item?.id ?? null });
  }

  /**
   * Control effect notes and footnotes
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onCreateCardNote(event, target) {
    event.preventDefault();

    const { name } = target.dataset;

    const notes = foundry.utils.getProperty(this.item.toObject(), name) ?? [];
    notes.push("");
    const updateData = { [name]: notes };

    this.item.update(updateData);
  }

  /**
   * Control effect notes and footnotes
   *
   * @internal
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<unknown>}
   */
  static async _onDeleteCardNote(event, target) {
    event.preventDefault();

    const { name, action } = target.dataset;

    /** @type {Array<string>} */
    const notes = foundry.utils.getProperty(this.item.toObject(), name) ?? [];
    const toDeleteNote = notes[Number(target.dataset.index)];
    notes.splice(Number(target.dataset.index), 1);
    const updateData = { [name]: notes };

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = toDeleteNote?.length === 0 || (event.shiftKey ? !skipDialogSetting : skipDialogSetting);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.format("PF1.CardNotes.Delete.Title") },
          classes: ["pf1-v2", "delete-card-note"],
          content: `<p>${game.i18n.format("PF1.CardNotes.Delete.Confirm", { content: toDeleteNote, item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update(updateData);
  }

  /**
   * Override to ignore readonly values.
   *
   * @override
   * @hidden
   */
  async submit(submitOptions = {}) {
    const formConfig = this.options.form;
    const form = this.form;
    const event = new SubmitEvent("submit", { cancelable: true });
    const formData = new foundry.applications.ux.FormDataExtended(form, { readonly: false });
    return formConfig.handler.call(this, event, form, formData, submitOptions);
  }

  /**
   * Override to ignore readonly values.
   *
   * @override
   * @hidden
   */
  async _onSubmitForm(formConfig, event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { handler, closeOnSubmit } = formConfig;
    const formData = new foundry.applications.ux.FormDataExtended(form, { readonly: false });
    try {
      await handler.call(this, event, form, formData);
    } catch (err) {
      ui.notifications.error(err, { console: true });
      return; // Do not close
    }
  }

  /**
   * Extend the parent class _updateObject method to ensure that damage ends up in an Array
   *
   * @hidden
   * @override
   * @param {Event} event        The form submission event
   * @param {HTMLFormElement} form The HTML form element
   * @param {FormDataExtended} formData    The object of form data to be applied to the update
   * @returns {Promise<void>}
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    const oldData = this.item.toObject();
    /**
     * System data in form data
     *
     * @type {pf1.models.item.BaseItemModel}
     */
    const system = formData.system;
    const links = system.links;

    if (links) {
      const oldLinks = oldData.system?.links ?? {};
      // Handle links arrays
      for (const [linkType, typedLinks] of Object.entries(links)) {
        if (Array.isArray(typedLinks)) continue; // Already handled by something else

        // Maintain array and merge new data in
        links[linkType] = foundry.utils.deepClone(oldLinks[linkType] ?? []);
        for (const [index, linkData] of Object.entries(typedLinks)) {
          links[linkType][index] = foundry.utils.mergeObject(links[linkType][index] ?? {}, linkData);
        }
      }
    }

    // Target for relative input handling
    const targetName = event.target?.name;

    // Handle relative input
    function relativeInput(key, { min = -Infinity, max = Infinity, current, quantity = false, decimals = 0 } = {}) {
      let value = foundry.utils.getProperty(system, key);
      if (value === undefined) return null;

      value = value.normalize("NFKD");

      // Not editing, unset value to prevent absurd changes
      if (targetName !== `system.${key}`) {
        foundry.utils.setProperty(system, key, undefined);
        return null;
      }

      // Add or subtract values
      let newValue;

      // Relative input
      if (/^(\+|-)([.\d]+)/.test(value)) {
        const operator = RegExp.$1;
        let value = parseFloat(RegExp.$2);
        if (operator === "-") value = -value;
        current ??= foundry.utils.getProperty(oldData.system, key);
        newValue = current + value;
      }
      // Exact value
      else if (/^=?-?\d*(\.\d+)?$/.test(value)) {
        newValue = parseFloat(value.replace(/^=/, ""));
      }
      // Cleared
      else if (value === "") {
        newValue = 0;
      }
      // Reset on invalid value
      else {
        newValue = 0;
        // Trigger warning for bad value
        event.target.setCustomValidity(game.i18n.localize("PF1.Warning.InvalidInput"));
      }

      foundry.utils.setProperty(system, key, pf1.utils.limitPrecision(Math.clamp(newValue, min, max), decimals));
      return newValue;
    }

    if (this.item.isPhysical) {
      // Ensure values are stored as lbs
      if (system.weight) {
        if (system.weight?.value !== undefined) {
          const current = pf1.utils.convertWeight(oldData.system.weight?.value ?? 0);
          const value = relativeInput("weight.value", { current, decimals: 2, quantity: true });
          if (value === null) {
            system.weight.value = undefined;
          } else {
            system.weight.value = pf1.utils.convertWeightBack(system.weight.value);
          }
        }

        if (system.weight?.reduction?.value !== undefined) {
          const current = pf1.utils.convertWeight(oldData.system.weight?.reduction?.value ?? 0);
          const value = relativeInput("weight.reduction.value", { min: 0, decimals: 2, current });
          if (value === null) {
            system.weight.reduction.value = undefined;
          } else {
            system.weight.reduction.value = pf1.utils.convertWeightBack(system.weight.reduction.value);
          }
        }
      }

      // Relative input handling, which also cancels updates if no relative input happened.
      // Avoids value drift caused by displayed value not agreeing with base value

      // Change currencies with relative values
      if (typeof system.currency === "object") {
        for (const currencyId of Object.keys(formData.system.currency)) {
          relativeInput(`currency.${currencyId}`, { min: 0 });
        }
      }
      relativeInput("quantity", { min: 0 });

      const priceDecimals = decimalPlaces(pf1.config.currency.standardRate);

      // Adjust with quantity
      relativeInput("price", { min: 0, quantity: true, decimals: priceDecimals });
      relativeInput("unidentified.price", { min: 0, quantity: true, decimals: priceDecimals });

      // Adjust current and max HP relatively
      relativeInput("hp.value", { min: 0, current: this.item.system.hp?.value });
      relativeInput("hp.base", { min: 1 });
      relativeInput("hardness", { min: 0 });

      relativeInput("weight.reduction.percent", { min: 0, max: 100, decimals: 0 });

      // Adjust current or max HP if adjusting the other would break logical constraints
      const nHpVal = system.hp?.value;
      const hpVal = nHpVal ?? oldData.system.hp?.value ?? 0;
      const nHpBase = system.hp?.base;
      const hpBase = Math.max(1, nHpBase ?? oldData.system.hp?.base ?? 1);

      // Adjust only if the relevant field was edited
      if (targetName === "system.hp.value") {
        const realMax = this.item.system.hp?.max || 0;
        if (Number.isFinite(nHpVal) && hpVal > realMax) {
          foundry.utils.setProperty(system, "hp.base", hpBase + (hpVal - realMax));
        }
      }
    }

    // Adjust Material Addons
    // The available addons can change depending in the chosen material,
    // so we need to get the values to build the addons on the item.
    const material = this.item.type === "equipment" ? system.armor?.material : system.material;
    if (material?.addon) {
      // Convert to array
      material.addon = Object.entries(material.addon)
        .filter(([_, chosen]) => chosen)
        .map(([key]) => key);
    }

    // Validate max uses formula and set current uses to maximum if null
    if (
      formData.system.uses?.maxFormula &&
      formData.system.uses?.maxFormula !== (this.item.system.uses?.maxFormula || "")
    ) {
      try {
        const roll = new pf1.dice.RollPF(formData.system.uses.maxFormula, this.item.getRollData()).evaluateSync();
        formData.system.uses.value ??= roll.total;
      } catch (err) {
        console.error("Max charges formula is invalid:", formData.system.uses?.maxFormula, "\n", err);
      }
    }

    const preparation = formData.system?.preparation;
    if (preparation) {
      if (typeof preparation.value === "boolean") {
        preparation.value = preparation.value === true ? 1 : 0;
        preparation.max = preparation.value;
      }
    }

    // Update the Item
    return formData;
  }
}
