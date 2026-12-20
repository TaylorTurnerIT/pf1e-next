import * as PF1CONST from "../../../const.mjs";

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
   * @override
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    id: "item-sheet-pf1-{id}",
    classes: ["pf1", "item"],
    position: {
      width: 800,
      height: 640,
    },
    window: {
      icon: "fa-solid fa-cube",
      contentClasses: ["standard-form"],
      resizable: true,
      controls: [
        {
          icon: "fa-solid fa-dice-d20",
          label: "PF1.Use.Verb",
          action: "use",
          visible: function () {
            return this.isSafeEditable && this.item.actions?.size > 0;
          },
          ownership: "OWNER",
        },
        {
          icon: "fa-regular fa-newspaper",
          label: "PF1.DisplayInChat",
          action: "card",
          ownership: "OBSERVER",
        },
        {
          icon: "fa-solid fa-screwdriver-wrench",
          label: "PF1.Migration.Verb",
          action: "migrate",
          visible: function () {
            return this.isEditable;
          },
          ownership: "OWNER",
        },
      ],
    },
    form: {
      submitOnChange: true,
    },
    actions: {
      // Sheet
      protectedInput: this._onProtectedInputText,
      selectItem: this._onItemSelector,

      // Item
      card: this._onCard,
      editSources: this._onEditSources,
      editText: this._onOpenTextEditor,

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
      editContextNote: this._onEditContextNote,
      createContextNote: this._onCreateContextNote,
      deleteContextNote: this._onDeleteContextNote,

      // Modifications
      editModification: this._onEditModification,
      createModification: this._onCreateModification,
      deleteModification: this._onDeleteModification,

      // Links
      deleteLink: this._onDeleteLink,
      deleteResource: this._onDeleteResource,

      // Traits
      editTraits: this._onTraitSelector,
      editSet: this._onEditSet,
      editMap: this._onEditMap,
      editResistances: this._onResistanceSelector,
      editMaterial: this._onMaterialSelector,
      editAlignmentChange: this._onEditAlignmentChange,

      // Active EFfects
      editActiveEffect: this.#onEditActiveEffect,
      editActiveEffectContext: { handler: this.#onEditActiveEffect, buttons: [2] },
      createActiveEffect: this.#onCreateActiveEffect,
      deleteActiveEffect: this.#onDeleteActiveEffect,

      // Utility & Tools
      browse: this._onCompendiumBrowser,
      help: this._onHelpBrowser,
      openDocument: this._onOpenDocument,
      openDocumentContext: { handler: this._onOpenDocument, buttons: [2] }, // right-click
      migrate: this._onMigrate,
    },
  };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.document.uuid.replaceAll(".", "-");

    // Add item type to selectors
    options.classes.push(`type-${options.document.type}`);

    return options;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1-next/templates/items/base-item-sheet.hbs",
      templates: [
        "systems/pf1-next/templates/internal/content-source-view.hbs",
        "systems/pf1-next/templates/internal/header-notifications.hbs",
        "systems/pf1-next/templates/items/parts/item-name.hbs",
      ],
    },
    header: {
      template: "systems/pf1-next/templates/items/headers/common-item-header.hbs",
      templates: ["systems/pf1-next/templates/internal/content-source-view.hbs"],
    },
    sidebar: {
      templates: [
        "systems/pf1-next/templates/items/parts/item-sidebar-inputs.hbs",
        "systems/pf1-next/templates/items/parts/item-sidebar-tags.hbs",
      ],
    },
    description: {
      scrollable: [".description-sections"],
    },
    changes: {
      template: "systems/pf1-next/templates/items/parts/item-changes.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-change-tooltip.hbs",
        "systems/pf1-next/templates/items/parts/item-resistances.hbs",
        "systems/pf1-next/templates/items/parts/item-proficiencies.hbs",
        "systems/pf1-next/templates/items/parts/item-class-skills.hbs",
        "systems/pf1-next/templates/items/parts/item-creature-type.hbs",
      ],
      scrollable: [""],
      identified: true,
    },
    links: {
      template: "systems/pf1-next/templates/items/parts/item-links.hbs",
      scrollable: [""],
    },
    advanced: {
      template: "systems/pf1-next/templates/items/tabs/common-advanced-tab.hbs",
      templates: ["systems/pf1-next/templates/items/parts/active-effects.hbs"],
      scrollable: [""],
      identified: true,
    },
  };

  /**
   * @override
   * @hidden
   */
  static TABS = {
    primary: {
      tabs: [
        { id: "description", label: "PF1.Description" },
        { id: "details", label: "PF1.Details" },
        { id: "changes", label: "PF1.Changes.many", identified: true },
        { id: "links", label: "PF1.Links.Label" },
        { id: "advanced", label: "PF1.Advanced", identified: true },
      ],
    },
    links: {
      tabs: [
        { id: "supplements", label: "PF1.Links.supplements.Label" },
        { id: "children", label: "PF1.Links.children.Label" },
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
        config.initial = "supplements";

        // Hide children if not on actor
        if (!this.item.actor) {
          config.tabs.findSplice((t) => t.id === "children");
        }
        break;
      case "primary": {
        config.initial = "description";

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
   * @override
   * @hidden
   */
  get title() {
    const actor = this.actor;
    if (actor) return `${this.item.name} – ${actor.name}`;
    return this.item.name;
  }

  get isFragile() {
    return !foundry.utils.isEmpty(this.item.system._pending);
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const collator = pf1.utils.i18n.sortCollator;

    const item = this.item,
      system = item.system,
      actor = item.actor;

    const isolated = !actor;
    const defaultAction = item.defaultAction;
    const rollData = defaultAction?.getRollData() ?? item.getRollData();

    const context = {
      ...(await super._prepareContext(options)),
      id: this.id,
      notifications: [],
      actor,
      item,
      isolated,
      document: item, // Reference used by unknown data
      source: item.system._source, // Raw saved system data
      name: item.name,
      system,
      fields: system.schema.fields,
      itemType: _loc(CONFIG.Item.typeLabels[item.type]),
      rollData,
      config: pf1.config,
      embedded: !!actor, // On actor
      editable: this.isSafeEditable,
      isOwner: this.item.isOwner,
      isGM: game.user.isGM,
      labels: item.getLabels({ rollData, isolated }),
      canClassLink: item.system.constructor.metadata?.classAssociation && !!rollData.classes,
      inContainer: item.inContainer ?? false,
      // Include raw tag data (from source to not get autofilled tag)
      tag: this.item._source.system.tag,
      choices: {},
      schema: this.document.system.schema,
      has: {
        summary: "summary" in system.schema.fields.description.fields,
      },
      tabs: {},
      parts: {},
      showIdentified: this.showIdentified,
      enh: system.getEnhancement?.(),
      get isEnhanced() {
        return this.enh?.bonus > 0;
      },
      disabled: {},
    };

    if (this.isFragile) {
      context.notifications.push({
        id: "need-migration",
        css: "migration error",
        text: _loc("PF1.Migration.Warnings.NeedCommit"),
        button: {
          label: "PF1.Migration.Verb",
          icon: "fa-solid fa-screwdriver-wrench",
          action: "migrate",
          visible: this.isEditable,
        },
      });
    }

    for (const groupId of Object.keys(this.constructor.TABS)) {
      context.tabs[groupId] = this._prepareTabs(groupId);
    }

    // Currency
    context.labels.standardCurrency = _loc(`PF1.Currency.Abbr.${pf1.config.currency.standard}`);

    if (context.canClassLink) {
      context.hasClassLink = !!item.system.class;
      context.classes = {};
      for (const [classTag, classData] of Object.entries(rollData.classes)) {
        context.classes[classTag] = classData.name;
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

    context.isActivatable = "actions" in item.system.schema.fields;
    context.hasAction = item.hasAction;
    context.hasAttack = item.hasAttack;
    context.hasDamage = item.hasDamage;

    context.unchainedActionEconomy = game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy");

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
        schoolLabel: pf1.config.spellSchools[school] || school || _loc("PF1.Unknown"),
        default: defaultSchool
          ? _loc("PF1.DefaultRef", { value: pf1.config.spellSchools[defaultSchool] })
          : _loc("PF1.None"),
      };

      context.identify.dc = 15 + context.aura.cl;
      context.identify.curse = context.identify.dc + 10;
    }
    else {
      context.aura = {
        cl: 0,
        default: _loc("PF1.None"), // BUG: Might be not none with CL increased, but none is correct until then
      };
    }

    const isEquipment = item.type === "equipment";
    const material = isEquipment ? this.item.system.armor?.material : this.item.system.material;
    if (material?.addon?.length) {
      context.materialAddons = {};
      for (const key of material.addon) {
        context.materialAddons[key] = true;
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

    context.distanceUnit = pf1.settings.distance.metric
      ? pf1.config.measureUnitsShort.m
      : pf1.config.measureUnitsShort.ft;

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
      case "main":
        await this._prepareMainContext(context, options);
        break;
      case "header":
        context.parts.header = `systems/pf1-next/templates/items/headers/${this.item.type}-header.hbs`;
        // Content source, fill in from registry
        this._prepareContentSource(context);
        break;
      case "description":
        context.has.instructions = "instructions" in this.item.system.schema.fields.description.fields;
        await this._prepareDescription(context, options);
        break;
      case "details":
        // Add actions
        if (context.isActivatable) {
          context.actions = [...this.item.actions].sort((a, b) => a.sort - b.sort);
        }
        this._prepareDetails(context, options);
        break;
      case "sidebar":
        this._prepareSidebarContext(context, options);
        break;
      case "changes":
        this._prepareChangesContext(context, options);
        break;
      case "links":
        await this._prepareLinksContext(context, options);
        break;
      case "advanced":
        this._prepareAdvancedContext(context, options);
        break;
    }

    return context;
  }

  /**
   * Prepare Content Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  async _prepareMainContext(context, options) {
    const item = this.item;
    const system = item.system;

    if (context.isChargeLinked) {
      context.resourceTag = system.uses.source;
    }
    else if (item.actor?.system.resources?.[system.tag]) {
      context.resourceTag = system.tag;
    }
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareDetails(context, options) {
    this._prepareModifications(context, options);
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareModifications(context, options) {
    /** @type {Record<string, pf1.models.item.modifications.abstract.BaseModification>} */
    const mods = this.item.system.mods ?? {};

    context.modifications = Object.entries(mods).map(([key, mod]) => {
      const info = {
        ...mod,
        key,
        modification: mod,
        labels: mod.getLabels(),
        identify: mod.constructor.metadata.identify,
      };

      return info;
    });

    if (context.showIdentified === false) {
      context.modifications = context.modifications.filter((c) => c.identify === false);
    }
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  async _prepareDescription(context, options) {
    const { rollData, isolated } = context;

    const item = this.item;
    const system = item.system;

    // Trailing async awaits to ensure they're all awaited in one go instead of sequentially

    const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";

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

    const showIdentified = this.showIdentified;

    // Main descriptions
    const descOpts = { rollData, header: false, footer: false, body: false, isolated, identified: showIdentified };

    const pIdentDesc = showIdentified
      ? await this.item
          .getDescription({ ...descOpts, body: true, identified: true, container: false })
          .then(async (desc) => await CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
          .then((html) => {
            context.descriptionHTML.identified = html;
          })
      : null;

    let pUnidentDesc;
    if ("unidentified" in system.schema.fields.description.fields) {
      const descOptsUnident = { ...descOpts, body: true, identified: false, container: false };

      pUnidentDesc = await this.item
        .getDescription(descOptsUnident)
        .then(async (desc) => await CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
        .then((html) => {
          context.descriptionHTML.unidentified = html;
        });
    }

    // Instructions
    // TODO: Check schema if item has instructions
    const instrDesc = system.description?.instructions;
    const pInstrDesc
      = instrDesc && showIdentified
        ? CONFIG.ux.TextEditor.enrichHTML(instrDesc, enrichOptions).then((html) => {
            context.descriptionHTML.instructions = html;
          })
        : null;

    // Header
    // TODO: Check metadata if item has header
    const phDesc = this.item
      .getDescription({ ...descOpts, header: true })
      .then((desc) => CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
      .then((html) => {
        context.descriptionHTML.header = html;
      });

    // Footer
    // TODO: Check metadata if item has footer
    const pfDesc = this.item
      .getDescription({ ...descOpts, footer: true })
      .then((d) => CONFIG.ux.TextEditor.enrichHTML(d, enrichOptions))
      .then((html) => {
        context.descriptionHTML.footer = html;
      });

    await Promise.all([pIdentDesc, pUnidentDesc, phDesc, pfDesc, pInstrDesc]);
  }

  /**
   * Prepare Sidebar Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareSidebarContext(context, options) {
    const item = this.item,
      system = item.system;

    context.showInCombat = "showInCombat" in system.schema.fields;

    this._addSidebarFields(context);
    context.sidebarFields.sort((a, b) => a.sort - b.sort);
  }

  /**
   * Prepare Changes Tab Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareChangesContext(context, options) {
    const item = this.item,
      system = item.system,
      actor = item.actor;

    const collator = pf1.utils.i18n.sortCollator;

    context.dr = pf1.utils.internal.parseResistances(this.item.system.dr, "dr");
    context.eres = pf1.utils.internal.parseResistances(this.item.system.eres, "eres");

    // Prepare alignment change
    const alignmentChange = this.item.system.alignmentChange;
    if (alignmentChange) {
      context.alignmentChange = pf1.utils.internal.formatAlignmentChange(alignmentChange);
    }

    // Add skill list to items that support them
    if (system.classSkills?.size) {
      context.classSkills = [...system.classSkills]
        .map((sklId) => ({
          id: sklId,
          label: this.actor?.getSkillInfo(sklId)?.fullName || pf1.utils.packs.skills[sklId]?.fullName || sklId,
        }));

      const noLabelSkills = context.classSkills.filter((skl) => skl.id === skl.label);
      if (noLabelSkills.length) {
        const allSkills = pf1.utils.getSkills(actor);
        for (const skl of noLabelSkills) {
          if (skl.id in allSkills) {
            skl.label = allSkills[skl.id].fullName;
          }
        }
      }

      context.classSkills.sort((a, b) => collator.compare(a.label, b.label));
    }

    // Prepare change flags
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
      const customTargets = new Set(["skill", "cl", "sl", "concentration", "asf"]);

      const buffTargets = pf1.utils.internal.getBuffTargets("buffs", { actor, item });

      let showPriority = false;
      context.changes
        = item.changes?.map((/** @type {pf1.models.components.Change} */ ch) => {
          const target = buffTargets[ch.target];
          const typeLabel = pf1.config.bonusTypes[ch.type];
          const chData = {
            change: ch,
            isValid: !!target,
            label: target?.label ?? ch.target,
            isDeferred: ch.isDeferred,
            isCustom: customTargets.has(ch.target?.split(".", 1)?.[0]),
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
      const noteTargets = pf1.utils.internal.getBuffTargets("contextNotes", { actor, item });
      context.contextNotes = {};
      for (const [key, note] of Object.entries(system.contextNotes)) {
        const target = noteTargets[note.target];
        const category = pf1.config.contextNoteCategories[target?.category];
        let label = category ? category.label + " – " : "";
        label += target?.label || note.target;

        context.contextNotes[key] = {
          ...note,
          note,
          isValid: !!target,
          label,
        };
      }
    }
  }

  /**
   * Prepare Links Tab Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareLinksContext(context, options) {
    context.links = {
      list: [],
    };

    // Add charges link type
    if (pf1.const.chargeSharingItems.has(this.item.type)) {
      context.links.list.push({
        id: "charges",
        label: _loc("PF1.Links.charges.Label"),
        help: _loc("PF1.Links.charges.Help"),
        items: [],
        canDeleteLink: false,
      });
    }

    // Add children link type
    const item = this.item;
    context.links.list.push(
      {
        id: "children",
        label: _loc("PF1.Links.children.Label"),
        help: _loc("PF1.Links.children.Help"),
        items: [],
        canDeleteLink: true,
      },
      {
        id: "supplements",
        label: _loc("PF1.Links.supplements.Label"),
        help: _loc("PF1.Links.supplements.Help"),
        fields: {
          // TODO: Add child link creation toggle
          /*
          asChild: {
            type: "Boolean",
            label: _loc("PF1.AsChild"),
          },
          */
          ...(item.system.constructor.metadata?.supplementLevel && {
            level: {
              type: "number",
              number: {
                min: 0,
                step: 1,
              },
              label: _loc("PF1.Level"),
              tooltip: _loc("PF1.Links.supplements.LevelHint"),
            },
          }),
        },
        items: [],
        canDeleteLink: true,
      },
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

  /**
   * Prepare Advanced Tab Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareAdvancedContext(context, options) {
    // Container info
    context.container = this.item.container;

    // Add item flags
    const flags = context.system.flags ?? {};
    context.flags ??= {};
    context.flags.boolean = flags.boolean ?? [];
    context.flags.dictionary = flags.dictionary ?? {};

    this._prepareScriptCalls(context);

    this._prepareActiveEffects(context, options);
  }

  /**
   * Prepare Active Effects
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareActiveEffects(context, options) {
    context.activeEffects = [];

    for (const ae of this.item.effects) {
      const isTracker = ae.type === "buff";

      context.activeEffects.push({
        id: ae.id,
        document: ae,
        img: ae.img,
        name: ae.name,
        isTracker,
        labels: {
          type: CONFIG.ActiveEffect.typeLabels[ae.type],
        },
        canDelete: !isTracker,
      });
    }
  }

  get showIdentified() {
    return true;
  }

  get canShowSource() {
    return true;
  }

  /**
   * Populate sidebar fields.
   *
   * @protected
   * @param {object} context
   */
  _addSidebarFields(context) {
    /** @type {SidebarField[]} */
    context.sidebarFields = [];
  }

  _prepareContentSource(context) {
    if (!this.canShowSource) return;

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
      info.title ||= source.id || _loc("PF1.Unknown"); // Attempt to amend invalid/bad entries
      return info;
    });
  }

  _prepareScriptCalls(context) {
    context.scriptCalls = null;

    const categories = pf1.registry.scriptCalls.filter((category) => category.itemTypes.has(this.item.type));
    // Don't show the Script Calls section if there are no categories for this item type
    if (!categories.length) return;

    context.scriptCalls = {};

    // Iterate over all script calls, and adjust data
    const scriptCalls = this.item.scriptCalls;

    // Create categories, and assign items to them
    for (const { id, name, info } of categories) {
      const items = scriptCalls?.filter((sc) => sc.category === id && !sc.hide) ?? [];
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
        name: _loc("PF1.ScriptCall.Errors.InvalidCategory"),
        items: invalidSCs,
      };
    }
  }

  /* -------------------------------------------- */

  /**
   * Get Sidebar Tooltip Content
   *
   * @abstract
   * @protected
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Array<string>}
   */
  async _getSidebarTooltipContent(event, target) {
    // const type = event.target.dataset.tooltipType;
    return [];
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
    }
    catch (e) {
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
        el.setCustomValidity(_loc("PF1.Warning.FormulaMustBeSimple"));
      }
    }
    // TODO: Make this selection better
    else if (!el.classList.contains("roll")) {
      if (!roll.isDeterministic) {
        el.dataset.tooltip = "PF1.Warning.FormulaMustBeDeterministic";
        el.classList.add("invalid");
        el.setCustomValidity(_loc("PF1.Warning.FormulaMustBeDeterministic"));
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
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender(context, options);

    const editable = this.isSafeEditable;

    this.element.classList.toggle("locked", !this.isSafeEditable);
    this.element.classList.toggle("editable", this.isSafeEditable);

    this.#resetPending();

    this.#controller?.abort();
    this.#controller = new AbortController();

    const html = this.window.content;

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
      hasActor
      && this.item.system.proficient !== true
      && ["weapon", "equipment", "attack"].includes(this.item.type)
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
   * @hidden
   * @protected
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target - Click target
   * @returns {boolean | void} - True if this click was handled, false otherwise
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
          this._onSpanTextInput(event, target);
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
    const value = parseFloat(isInput ? target.value : target.textContent);
    if (Number.isNaN(value)) return;

    const increase = -Math.sign(event.deltaY);
    const amount = parseFloat(target.dataset.wheelStep) || 1;

    const minValue = min?.length ? parseInt(min) : -Infinity;
    const maxValue = max?.length ? parseInt(max) : Infinity;
    const newValue = Math.clamp(value + amount * increase, minValue, maxValue);

    if (isInput) {
      target.value = newValue;
    }
    else {
      target.textContent = newValue;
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
   * @returns {object | void} - object with wheel element info, undefined if this is not valid element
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
          // console.debug(`PF1 | Updating action "${action.id}" uses from`, action.uses?.self?.value || 0, "to", value);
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
   * @hidden
   * @internal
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
   * @hidden
   * @internal
   * @param {PointerEvent} event
   */
  _onPointerLeave(event) {
    const target = event.target;

    if (target.matches(".details-tooltip")) {
      game.tooltip.deactivate();
    }
    else if (target.matches(".change[data-change-id] a.menu")) {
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
      (o) => o instanceof pf1.applications.MaterialSelector && o.name === name && o.document === this.item,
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
    if (!this.isSafeEditable) return;

    event.preventDefault();

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.AlignmentChangeEditor && o.document === this.item,
    );
    app ??= new pf1.applications.AlignmentChangeEditor({ document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Edit Active Effect
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onEditActiveEffect(event, target) {
    event.preventDefault();

    const { effectId } = target.closest("[data-effect-id]").dataset;

    this.item.effects.get(effectId).sheet.render(true);
  }

  /**
   * Create Active Effect
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onCreateActiveEffect(event, target) {
    event.preventDefault();

    const createOptions = {
      parent: this.item,
    };

    const options = {
      // Disallow tracker type
      types: ActiveEffect.TYPES.filter((t) => t !== "buff"),
    };

    // Directly create new AE if only one valid type is available
    if (options.types.length === 1) {
      return ActiveEffect.create({
        name: _loc("DOCUMENT.New", { type: _loc("DOCUMENT.ActiveEffect") }),
        img: this.item.img,
      },
      {
        parent: this.item,
        renderSheet: true,
      });
    }

    // Otherwise query user
    ActiveEffect.createDialog(undefined, createOptions, options);
  }

  /**
   * Delete Active Effect
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onDeleteActiveEffect(event, target) {
    event.preventDefault();

    const { effectId } = target.closest("[data-effect-id]").dataset;

    const ae = this.item.effects.get(effectId);
    if (ae.type === "buff") throw new Error("Tracker AEs not allowed to be deleted"); // Should not be possible

    let confirm = true;
    const skipConfirm = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    if (!skipConfirm) {
      confirm = await foundry.applications.api.DialogV2.confirm({
        id: "delete-active-effect-{id}",
        classes: ["pf1", "delete-active-effect"],
        window: {
          title: _loc("PF1.ActiveEffect.Delete.Title", { name: ae.name }),
          icon: "fa-solid fa-trash",
        },
        content: `<p>${_loc("PF1.ActiveEffect.Delete.Prompt", { item: this.item.name })}</p>`,
        modal: true, // Prevent other interactions until this dialog is resolved,
      });
    }

    if (confirm) return ae.delete();
  }

  /**
   * Edit <span> input
   *
   * @internal
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  _onSpanTextInput(event, target) {
    // Replace span element with an input (text) element
    const newEl = document.createElement("INPUT");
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
          clearValue,
        );
        newEl.value = number;
      }

      if (newEl.value.toString() === prevValue.toString()) {
        resetSpanInput();
      }
      else {
        this._onCommitSpanTextInput(event, newEl);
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
          clearValue,
        );
        newEl.value = number;
      }

      if (newEl.value === prevValue) {
        resetSpanInput();
      }
      else {
        this._onCommitSpanTextInput(event, newEl);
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
   * @throws {Error}
   * @returns {Promise<void>}
   */
  _onCommitSpanTextInput(event, target) {
    const [scope, id, subject] = target.dataset.for.split(".");
    if (scope !== "action") throw new Error(`Unsupported update scope: ${scope}`);

    /** @type {pf1.models.components.Action} */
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
   */
  static async _onCreateScriptCall(event) {
    // Find valid category
    const category = pf1.registry.scriptCalls.find((category) => category.itemTypes.has(this.item.type));
    if (!category) throw new Error("No valid script call categories found!");

    // Find semi-unique name
    let i = 1;
    const baseName = _loc("PF1.ScriptCall.NewName");
    let name = baseName;
    const names = new Set(this.item.scriptCalls?.map((s) => s.name));
    while (names.has(name)) {
      name = `${baseName} (${i++})`;
    }

    const newScripts = await pf1.models.components.ScriptCall.create(
      [{ name, category: category.id, type: "script" }],
      {
        parent: this.item,
      },
    );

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
    if (!this.isSafeEditable) return;

    const scriptId = target.closest("[data-script-id]").dataset.scriptId;
    /** @type {pf1.models.components.ScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-script-{id}",
          classes: ["pf1", "delete-prompt", "delete-script-call"],
          window: {
            title: _loc("PF1.ScriptCall.Delete.Title", { script: script.name }),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.ScriptCall.Delete.Confirm", { item: this.item.name })}</p>`,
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
    /** @type {pf1.models.components.ScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    script.edit({ editable: this.isSafeEditable });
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
    /** @type {pf1.models.components.ScriptCall} */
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

    ui.pf1Help.openUrl(target.dataset.url);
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
    this.item.system.displayCard();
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
    pf1.applications.ContentSourceEditor.open(this.item, { editable: this.isSafeEditable });
  }

  /**
   * Is editable and doing so is safe
   *
   * @internal
   * @type {boolean}
   */
  get isSafeEditable() {
    return this.isEditable && !this.isFragile;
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
   * @override
   * @internal
   * @param {DragEvent} event
   */
  _onDragStart(event) {
    const elem = event.target;

    // Drag action
    const actionId = elem.dataset.actionId;
    if (actionId) {
      /** @type {pf1.models.components.Action} */
      const action = this.item.actions.get(actionId);
      const obj = { type: pf1.const.dragTypes.action, uuid: action.uuid, actionId: action.id, data: action.toObject() };
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }

    // Drag Change
    const changeId = elem.dataset.changeId;
    if (changeId) {
      /** @type {pf1.models.components.Change} */
      const ch = this.item.changes.get(changeId);
      const obj = { type: pf1.const.dragTypes.change, data: ch.toObject(), changeId, uuid: ch.uuid };
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }

    if (elem.dataset.modificationId) {
      const { modificationId } = elem.dataset;
      const component = this.item.system.mods[modificationId];
      const dragData = {
        type: pf1.const.dragTypes.modification,
        data: component.toObject(),
        source: this.item.uuid,
        modificationId,
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
      return;
    }

    // Active Effect
    if (elem.dataset.effectId) {
      const effect = this.item.effects.get(elem.dataset.effectId);
      const dragData = effect?.toDragData();
      if (dragData) event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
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
    return this.isSafeEditable;
  }

  /**
   * Handle item drop events
   *
   * @param {Event} event     - The originating drop event
   * @param {pf1.documents.ItemPF} srcDoc   - The dropped item document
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
   * @category Foundry API
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    if (!this.isSafeEditable) return;

    event.preventDefault();
    event.stopPropagation();

    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);
    const { type, uuid } = dropData;

    // Dropped into a text box or textarea
    // Special case for charge link field
    const target = event.target;
    if (
      target.matches("textarea,input[type='text']")
      && target.name !== "system.uses.source"
      && !target.disabled
      && !target.readOnly
    ) {
      return this._onDropText(event, dropData);
    }

    if (!type) return void console.warn("PF1 | Unrecognized drop data received"); // Weird drop, just bail out on it

    const documentClass = foundry.utils.getDocumentClass(dropData.type);
    if (documentClass) {
      const doc = await documentClass.fromDropData(dropData);
      return this._onDropDocument(event, dropData, doc);
    }

    this._onDropComponent(event, dropData);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _onDropDocument(event, dropData, srcDoc) {
    switch (dropData.type) {
      case "ActiveEffect":
        this.changeTab("advanced", "primary");
        return this._onDropActiveEffect(event, srcDoc);
      case "Item":
        return this._onDropItem(event, srcDoc, dropData);
      case "Macro": {
        const categories = pf1.registry.scriptCalls.filter((category) => category.itemTypes.has(this.item.type));
        if (categories.length === 0) {
          ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type: dropData.type } });
          return;
        }

        const categoryChoices = {};
        for (const c of categories) {
          categoryChoices[c.id] = c.name;
        }

        const preSelectCategory = event.target.closest(".script-calls [data-category]")?.dataset.category;

        const result = await foundry.applications.api.DialogV2.wait({
          id: "select-script-category-{id}",
          classes: ["pf1", "script-category-select", "standard-form"],
          window: {
            title: _loc("PF1.ScriptCall.SelectCategory"),
            icon: "fa-solid fa-rectangle-list",
          },
          content: await foundry.applications.handlebars.renderTemplate(
            "systems/pf1-next/templates/apps/script-category-select.hbs",
            {
              id: "add-macro-" + this.id,
              categories: categoryChoices,
              category: preSelectCategory,
            },
          ),
          buttons: [{
            label: "PF1.Confirm",
            callback: (event, button, dialog) => new foundry.applications.ux.FormDataExtended(button.form).object,
          }],
          modal: true,
        });

        if (!result) return;

        const { category, priority } = result;

        await pf1.models.components.ScriptCall.create(
          [
            {
              type: "macro",
              value: dropData.uuid,
              priority,
              category,
            },
          ],
          {
            parent: this.item,
          },
        );

        this.changeTab("advanced", "primary", { event });
        break;
      }
    }
  }

  async _onDropComponent(event, dropData) {
    const item = this.item;
    const srcDoc = dropData.uuid ? await fromUuid(dropData.uuid) : null;

    switch (dropData.type) {
      // Handle actions
      case pf1.const.dragTypes.action: {
        const actionData = srcDoc.toObject();

        /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} */
        const parentItem = srcDoc.item;

        const actionId = actionData._id || dropData.actionId;

        this.changeTab("details", "primary", { event });

        // Re-order
        if (parentItem === item) {
          const targetActionId = event.target.closest(".item[data-action-id]")?.dataset.actionId;
          const target = this.item.actions.get(targetActionId);
          if (!target) return void console.debug("Action dropped at an indeterminate location; ignoring");

          // Dropped onto self, ignore.
          if (targetActionId === actionId) return void console.debug(`Action [${dropData.uuid}] dropped onto itself; ignoring`);

          /** @type {pf1.models.components.Action[]} */
          const siblings = item.actions.filter((a) => a.id !== srcDoc.id);

          const sortResults = foundry.utils.performIntegerSort(srcDoc, { target, siblings });

          const sortUpdates = {};
          for (const sr of sortResults) {
            sr.update._name = sr.target.name;
            sortUpdates[sr.target.id] = sr.update;
          }

          await this.item.update({ "system.actions": sortUpdates });
        }
        // Add to another item
        else {
          delete actionData._id;
          return pf1.models.components.Action.create([actionData], { parent: this.item });
        }
        break;
      }
      case pf1.const.dragTypes.change:
        return this._onDropChange(event, dropData);
      case pf1.const.dragTypes.modification:
        return this._onDropModification(event, dropData);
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
      default:
        ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type: dropData.type } });
        break;
    }
  }

  /**
   * Handle dropping content-linkable data to `<textarea>` or text `<input>`
   *
   * @internal
   * @param {DragEvent} event
   * @param {object} dropData
   * @returns {Promise<void>}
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
    }
    else {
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
    // Try to extract the data
    if (!data.type) throw new Error("Invalid drop data received");

    const elem = event.target;
    const category = elem.closest("[data-tab]").dataset.tab;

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
   * Handle spawning the TraitSelector application which allows a checkbox of multiple trait options
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event   The click event which originated the selection
   * @param {HTMLElement} target
   */
  static _onTraitSelector(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable) return;

    const options = {
      name: target.dataset.for,
      title: _loc(target.dataset.title),
      subject: target.dataset.options,
      hasCustom: target.dataset.hasCustom !== "false",
    };

    const { options: optionsId } = target.dataset;

    if (target.dataset.options in pf1.registry) {
      let entries = pf1.registry[optionsId];
      if (target.dataset.resist) entries = entries.filter((e) => e.resist);
      options.choices = entries.map((e) => ({ value: e.id, label: e.name }));
    }
    else if (optionsId in pf1.config) {
      options.choices = Object.entries(pf1.config[optionsId]).map(([k, v]) => ({ value: k, label: v }));
    }
    else if (optionsId === "subschool") {
      const school = target.dataset.school;
      const subs = new Set([...pf1.config.spellSubschoolsMap[school], ...this.item.system.subschool.base]);
      options.choices = subs.map((key) => ({ value: key, label: pf1.config.spellSubschools[key] ?? key, custom: !(key in pf1.config.spellSubschools) }));
    }
    else if (optionsId === "classSkills") {
      options.choices = [];
      const actor = this.actor;

      const choices = pf1.utils.getSkills(this.actor);
      for (const [id, info] of Object.entries(choices)) {
        // Skip extra entries
        if (actor && info.actor === false) continue;
        if (!import.meta.env.DEV) {
          if (info.extra) continue;
        }

        options.choices.push({
          ...info,
          value: id,
          label: info.fullName,
        });
      }
    }

    const collator = pf1.utils.i18n.sortCollator;
    options.choices.sort((a, b) => collator.compare(a.label, b.label));

    // Preserve abnormal entries
    for (const key of this.item.system._source[optionsId] ?? []) {
      if (options.choices.every((k) => k.value === key)) {
        options.choices.push({ value: key, label: key, custom: true });
      }
    }

    // TODO: Better singleton handling
    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.TraitSelector && o.options.name === options.name,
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
      isDR: target.dataset.options === "dr",
    };

    const app = Object.values(this.item.apps).find(
      (app) => app instanceof pf1.applications.DamageResistanceSelector && app.options.name === options.name,
    ) ?? new pf1.applications.DamageResistanceSelector({ document: this.item, ...options });

    app.render({ force: true, focus: true });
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
   * Migrate Document
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onMigrate(event, target) {
    const result = await foundry.applications.api.DialogV2.prompt({
      id: "migrate-item-{id}",
      classes: ["pf1", "migration-prompt"],
      window: {
        title: `${_loc("PF1.Migration.Verb")}: ${this.item.name}`,
        icon: "fa-solid fa-screwdriver-wrench",
      },
      position: {
        width: 360,
      },
      content: await foundry.applications.handlebars.renderTemplate("systems/pf1-next/templates/dialogs/migration-prompt.hbs"),
      ok: {
        callback: (event, button, app) => {
          const form = app.element.querySelector("form");
          return new foundry.applications.ux.FormDataExtended(form).object;
        },
      },
      modal: true,
    });

    if (!result) return;
    const options = { ...result, prune: true, fast: false };

    await pf1.migrations.item.migrate(this.item, options);

    ui.notifications.success("PF1.Migration.Dialog.Completed", { localize: true });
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

    if (!this.isSafeEditable) throw new Error("Document is not editable!");

    const { path, title } = event.target.dataset;

    const value = await pf1.applications.HTMLEditor.wait({
      document: this.item,
      path,
      window: { title: `${_loc(title)} – ${this.item.name}` },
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
    const content = await this._getSidebarTooltipContent(event, target);
    if (!content?.length) return;

    const template = document.createElement("template");
    template.innerHTML = content.join("<br>");

    game.tooltip.activate(target, {
      html: template.content,
      direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.RIGHT,
      cssClass: "pf1",
    });
  }

  /**
   * Delete Link
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDeleteLink(event, target) {
    if (!this.isSafeEditable) return;

    event.preventDefault();

    const { type, uuid, index } = target.dataset;
    /** @type {Array<string>} */
    const links = this.item.toObject().system.links?.[type] ?? [];

    const deleted = links.splice(Number(index), 1);

    // Sanity check: Should happen only if update sneaks in between render and click
    if (deleted.uuid && deleted.uuid !== uuid) throw new Error("Link deletion UUID mismatch");

    // Call hook for deleting a link
    pf1.utils.internal.callOldHook("pf1DeleteItemLink", "pf1.link.delete", false, this.item, deleted, type);
    Hooks.callAll("pf1.link.delete", this.item, type, deleted);

    const updateData = { "system.links": { [type]: links } };

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-link-{id}",
          classes: ["pf1", "delete-prompt", "delete-link"],
          window: {
            title: _loc("PF1.Links.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Links.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update(updateData);
  }

  static async _onDeleteResource(event, _target) {
    event.preventDefault();

    const updateData = { "system.uses.source": _del };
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
    const { inputValue, derived } = target.dataset;

    let origValue = inputValue;
    if (origValue === undefined) {
      if (derived) origValue = foundry.utils.getProperty(this.item, target.name);
      else origValue = foundry.utils.getProperty(this.item._source, target.name);
    }

    const displayValue = target.value;
    if (origValue !== undefined) {
      target.value = origValue;
    }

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
      { once: true, passive: true, signal: this.#controller?.signal },
    );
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
    if (!this.isSafeEditable) return;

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

    const oldSet = new Set(foundry.utils.getProperty(this.item.toObject(), options.path));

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
    if (!this.isSafeEditable) return;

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
      newMap[key] = _del;
    }

    this.item.update({ [options.path]: { ...newMap } });
  }

  /**
   * Select Item
   *
   * @todo Split into item selector and resource selector
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onItemSelector(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable)
      return void ui.notifications.warn("PF1.Migration.Warnings.NeedCommit", { localize: true });

    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });

    const { type, subType, category, empty, title, name } = target.dataset;

    const isAmmo = category === "ammo";
    if (isAmmo && !this.item.actor) throw new Error("Can not select ammo outside of actor!");

    const isCharge = category === "charges";

    const filter = (item) => {
      if (type && item.type !== type) return false;
      if (subType && item.subType !== subType) return false;

      if (item.inContainer) return false; // TODO (#3080): Allow access under certain circumstances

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
        title: _loc("PF1.SelectSpecific", { specifier: _loc(title) }),
      },
      id: `${this.item.uuid}-item-selector`,
      actor: this.actor,
      empty: empty === "true" || empty !== "false",
      filterFunc: filter,
      selected: foundry.utils.getProperty(this.item, name),
    };

    // Append item name
    options.window.title += ` – ${this.item.name}`;

    if (this.item.actor) {
      // Appen actor name
      options.window.title += ` – ${this.actor.name}`;
    }
    // No actor
    else {
      if (this.collection instanceof foundry.documents.collections.CompendiumCollection) {
        // TODO: Get relevant items
        throw new Error("Can not retrieve relevant item list in compendium.");
      }
      else {
        if (isCharge) {
          options.items = this.item.collection.filter((i) => pf1.const.chargeSharingItems.has(i.type));
        }
      }
    }

    // Pre-select charge source
    if (isCharge && options.selected) {
      let selected = options.items?.find((i) => i.system.tag === options.selected);
      selected ??= this.item.actor?.items.filter(filter).find((i) => i.system.tag === options.selected);
      if (selected) options.selected = selected._id;
    }

    console.log(options);
    const item = await pf1.utils.dialog.getItem(options);
    if (item === null) return void console.debug("PF1 | Item selection cancelled");

    // Validate charge source linking
    if (isCharge) {
      if (item.type === "spell" || item.links.charges || !item.isCharged || item.isSingleUse || item.isPhysical) {
        // Not a valid resource; this should not happen
        throw new Error("Invalid charge source!");
      }

      if (item.system.tag === this.item.system.tag) {
        ui.notifications.warn("PF1.Warning.CannotSelfLink", { localize: true });
        return; // Same item
      }

      // this item is already sharing charges itself
      const targetLinks = this.item.system.links?.charges ?? [];
      if (targetLinks.length > 0) {
        ui.notifications.warn("PF1.Warning.CannotCreateChargeLink", {
          format: { target: item.name, source: this.item.name },
        });
        return;
      }

      // Link item tag instead of ID
      this.item.update({ [name]: item?.system.tag ?? null });
      return;
    }

    this.item.update({ [name]: item?.id ?? null });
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
      "systems/pf1-next/templates/items/parts/item-change-tooltip.hbs",
      { changeId, editable: this.isSafeEditable },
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
      { signal: this.abortSignal },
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

    if (!this.isSafeEditable) return;

    const tooltip = target.closest(".locked-tooltip");
    game.tooltip.dismissLockedTooltip(tooltip);

    const { changeId } = target.dataset;

    const change = this.item.changes.get(changeId);
    const cdata = change.toObject();
    delete cdata._id;

    return pf1.models.components.Change.create(cdata, { parent: this.item });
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
    if (!this.isSafeEditable) return;

    event.preventDefault();

    const changeId = target.dataset.changeId;

    const tooltip = target.closest(".locked-tooltip");
    game.tooltip.dismissLockedTooltip(tooltip);
    const change = this.item.changes.get(changeId);

    if (!change) throw new Error(`Change "${changeId}" not found!`);

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-change-{id}",
          classes: ["pf1", "delete-prompt", "delete-change"],
          window: {
            title: _loc("PF1.Changes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Changes.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) change.delete();
    else console.debug("PF1 | Cancelled deletion of Change: %s", change.uuid);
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

    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });
    if (!this.isSafeEditable) throw new Error("Not editable");

    const [change] = await pf1.models.components.Change.create([{ modifier: "untyped" }], { parent: this.item });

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

    if (!this.isSafeEditable) return;

    const item = this.item;
    const notes = item.system._source.contextNotes ?? {};

    // Ensure ID uniqueness so this does not arbitrarily overwrite existing notes ever
    const noteId = pf1.utils.internal.getUniqueId(notes);

    // Create note
    await this.item.update({ "system.contextNotes": { [noteId]: { text: "" } } });

    // Open editor for created note
    return pf1.applications.ContextNoteEditor.wait({ document: item, noteId });
  }

  /**
   * Edit Context Note
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onEditContextNote(event, target) {
    if (!this.isSafeEditable) return;

    const { contextNoteId } = target.dataset;

    return pf1.applications.ContextNoteEditor.wait({ document: this.item, noteId: contextNoteId });
  }

  /**
   * Delete Context Note
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDeleteContextNote(event, target) {
    if (!this.isSafeEditable) return;

    const li = target.closest(".context-note[data-key]");
    const { key } = li.dataset;

    const note = this.item.system.contextNotes?.[key];
    if (!note) throw new Error(`Context note with key "${key}" not found!`);

    const effectiveSkipDialog
      = !note?.text || pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);

    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-context-note-{id}",
          classes: ["pf1", "delete-prompt", "delete-context-note"],
          window: {
            title: _loc("PF1.ContextNotes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.ContextNotes.Delete.Confirm", { item: this.item.name })}</p><blockquote>${note?.text}</blockquote>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    const updateData = { "system.contextNotes": { [key]: _del } };
    this.item.update(updateData);
  }

  /**
   * Edit Modification
   *
   * @protected
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditModification(event, target) {
    const { modificationId: modId } = event.target.dataset;

    const mods = this.item.system.mods;
    if (!(modId in mods)) throw new Error(`Modification "${modId}" does not exist!`);

    const result = await pf1.applications.ModificationEditor.wait({
      types: this.#getModificationTypes(),
      document: this.item,
      key: modId,
    });

    if (!result) return;

    const updateData = { system: { mods: { [modId]: result } } };
    this.item.update(updateData);
  }

  /**
   * Create Modification
   *
   * @protected
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateModification(event, target) {
    if (!this.isSafeEditable) return; // TODO: Notify lack of permission

    const result = await pf1.applications.ModificationEditor.wait({
      types: this.#getModificationTypes(),
      document: this.item,
      key: null,
    });

    if (!result) return;

    const mods = this.item.system._source.mods ?? {};
    const ids = new Set(Object.keys(mods));

    const id = pf1.utils.internal.getUniqueId(ids);

    const updateData = { system: { mods: { [id]: result } } };
    this.item.update(updateData);
  }

  /**
   * Delete Modification
   *
   * @protected
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteModification(event, target) {
    const { modificationId: modId } = event.target.dataset;

    const mods = this.item.system.mods;
    const mod = mods[modId];
    if (!mod) throw new Error(`Modification "${modId}" does not exist!`);

    const skipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);

    const confirmed = skipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-modification-{id}",
          classes: ["pf1", "delete-prompt", "delete-modification"],
          window: {
            title: _loc("PF1.Modification.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Modification.Delete.Confirm", { name: mod.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update({ system: { mods: { [modId]: _del } } });
  }

  #getModificationTypes() {
    const field = this.item.system.getFieldForProperty("mods");

    return Object.keys(field.element.types).map((key) => ({
      value: key,
      label: `PF1.Modification.Types.${key}.Label`,
    }));
  }

  /**
   * Handle {@link pf1.models.components.Change} drop events.
   *
   * @internal
   * @param {DragEvent} event - The originating drop event
   * @param {object} data - The data extracted from the drop event
   * @returns {Promise<void>}
   */
  async _onDropChange(event, data) {
    const item = this.item;

    /** @type {pf1.models.components.Change} */
    const change = await fromUuid(data.uuid);
    const chData = change.toObject();

    /** @type {pf1.documents.ItemPF} */
    const parentItem = change.document;

    this.changeTab("changes", "primary", { event });

    const isSameItem = parentItem === item;

    // Sort in same item
    if (isSameItem) {
      // Lost functionality from array to TOF conversion. Sorting having no purpose so it was not recreated.
      throw new Error("Sorting changes is not supported");
    }
    // Duplicate
    else {
      delete chData._id;
      return pf1.models.components.Change.create([chData], { parent: item });
    }
  }

  /**
   * Handle Modification drop events.
   *
   * @internal
   * @param {DragEvent} event - The originating drop event
   * @param {object} dropData - The data extracted from the drop event
   * @returns {Promise<void>}
   */
  _onDropModification(event, dropData) {
    this.changeTab("details", "primary", { event });
    // TODO: Scroll to mods

    const mods = this.item.system._source.mods ?? {};
    const ids = new Set(Object.keys(mods));

    const id = pf1.utils.internal.getUniqueId(ids);

    this.item.update({ system: { mods: { [id]: dropData.data } } });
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

    const newId = foundry.utils.randomID();
    const updateData = { [`system.notes.${newId}`]: { type: "footer" } };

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
    if (!this.isSafeEditable) return;

    event.preventDefault();

    const { key } = target.dataset;

    const toDeleteNote = this.item.system.notes[key];
    const updateData = { [`system.notes.${key}`]: _del };

    const effectiveSkipDialog
      = toDeleteNote.text.length === 0 || pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-card-note-{id}",
          classes: ["pf1", "delete-prompt", "delete-card-note"],
          window: {
            title: _loc("PF1.CardNotes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.CardNotes.Delete.Confirm", { item: this.item.name })}</p><blockquote>${toDeleteNote.text}</blockquote>`,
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
    const { handler } = formConfig;
    const formData = new foundry.applications.ux.FormDataExtended(form, { readonly: false });
    try {
      await handler.call(this, event, form, formData);
    }
    catch (err) {
      ui.notifications.error(err, { console: true });
      return; // Do not close
    }
  }

  /**
   * @override
   * @hidden
   * @param {Event} event        The form submission event
   * @param {HTMLFormElement} form The HTML form element
   * @param {FormDataExtended} formData    The object of form data to be applied to the update
   * @returns {Promise<void>}
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    /**
     * System data in form data
     *
     * @type {pf1.models.item.abstract.BaseItemModel}
     */
    const system = formData.system;
    const links = system.links;

    if (links) {
      const oldLinks = this.item.system._source.links ?? {};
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

    return formData;
  }

  /**
   * Handle relative input
   *
   * @protected
   * @param {string} name - Input name property
   * @param {string} key - Path
   * @param {object} updateData - Update data
   * @param {object} [options] - Additional options
   * @param {number} [options.min] - Minimum allowed value
   * @param {number} [options.max] - Maximum allowed value
   * @param {string | number} [options.current] - Current value
   * @param {number | null} [options.fallback] - Fallback value for odd values
   * @param {number} [options.decimals=0] - Allowed decimal precision
   * @returns {void}
   */
  _relativeInput(name, key, updateData, { min = -Infinity, max = Infinity, current, decimals = 0, fallback = 0 } = {}) {
    // Not editing, unset value to prevent absurd changes
    if (name !== `system.${key}`) {
      foundry.utils.deleteProperty(updateData, key);
      return null;
    }

    // Normalized input, defaulting to empty string
    const str = foundry.utils.getProperty(updateData, key)?.normalize("NFKD") ?? "";

    let newValue;

    // Empty, null, undefined, etc. cast to zero
    if (str === "") {
      newValue = 0;
    }
    // Relative input (-5, +5)
    else if (/^(?<value>[+-][\d.]+)$/.test(str)) {
      current ??= foundry.utils.getProperty(this.item.system._source, key);
      newValue = current + Number(str);
    }
    // Exact value (5, =-2)
    else if (/^=?-?(\d+\.)?\d+$/.test(str)) {
      newValue = parseFloat(str.replace(/^=/, ""));
    }
    // Reset on invalid value
    else {
      // Trigger warning for bad value
      throw new Error("Invalid value");
    }

    foundry.utils.setProperty(updateData, key, pf1.utils.limitPrecision(Math.clamp(newValue, min, max), decimals));
    return newValue;
  }

  #INTERACT_COOLDOWN = 100; // ms
  #LAST_INTERACTION = -Infinity;
  /**
   * Test if interaction should be blocked to eliminate double clicks or similar.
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
}
