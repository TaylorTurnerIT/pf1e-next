import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * Sheet for `vehicle` type actors.
 *
 * @hideconstructor
 */
export class VehicleSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1/templates/actors/limited-sheet.hbs"];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.Vehicle",
    types: ["vehicle"],
    makeDefault: true,
  };

  /**
   * Define default rendering options for the NPC sheet
   *
   * @hidden
   * @returns {object} The default rendering options
   */
  static DEFAULT_OPTIONS = {
    classes: ["vehicle"],
    window: {
      icon: "fa-solid fa-ship",
      controls: [
        {
          icon: "fa-solid fa-shield-heart",
          label: "PF1.Defenses",
          action: "defensesCard",
          ownership: "OBSERVER",
        },
      ],
    },
    position: {
      width: 800,
      height: 740,
    },
    tabs: [{ navSelector: "nav.tabs", contentSelector: "section.primary-body", initial: "summary", group: "primary" }],
    scrollY: [".tab.summary"],
    actions: {
      selectDriver: this._onSelectDriver,
      editDriver: this._onEditDriver,
      removeDriver: this._onRemoveDriver,

      rollDriverSkill: this._onRollDriverSkill,

      rollSave: this._onRollSave,
    },
  };

  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1/templates/actors/vehicle-sheet.hbs",
      scrollable: [".inventory-body"],
    },
    header: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-header.hbs",
    },
    summary: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-summary.hbs",
      scrollable: [""],
    },
    cargo: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-cargo.hbs",
      templates: ["systems/pf1/templates/actors/parts/actor-inventory-contents.hbs"],
      scrollable: [".inventory-body"],
    },
    description: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-description.hbs",
    },
    notes: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-notes.hbs",
    },
  };

  static TABS = {
    primary: {
      initial: "summary",
      tabs: [
        { id: "summary", label: "PF1.Summary" },
        { id: "inventory", label: "PF1.Vehicles.Cargo" },
        { id: "description", label: "PF1.Description" },
        { id: "notes", label: "PF1.Notes" },
      ],
    },
  };

  /**
   * @override
   * @hidden
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    if (this.actor.limited) {
      parts.main.template = "systems/pf1/templates/actors/limited-sheet.hbs";
    }

    return parts;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const isOwner = this.document.isOwner;

    const actor = this.actor,
      system = actor.system;

    const context = await super._prepareContext(options);

    Object.assign(context, {
      owner: isOwner,
      appId: this.appId,
      actor,
      system,
      token: this.token ?? actor.token,
      limited: this.document.limited,
      editable: this.isEditable,
      rollData: actor.getRollData(),
      cssClass: isOwner ? "editable" : "locked",
      config: pf1.config,
      isGM: game.user.isGM,
      fields: actor.system.schema.fields,
      settings: {
        metric: pf1.settings.distance.metric,
      },
      choices: {},
    });

    return context;
  }

  /** @inheritDoc */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    const actor = this.actor;
    const system = actor.system;

    // Enrich descriptions
    const enrichHTMLOptions = {
      secrets: actor.isOwner,
      rollData: context.rollData,
      relativeTo: actor,
      evaluate: false,
    };

    switch (partId) {
      case "header":
        context.space = pf1.config.vehicles.size[system.traits.size.base]?.space;
        context.vehicleSizes = Object.fromEntries(
          Object.entries(pf1.config.vehicles.size).map(([key, data]) => [key, data.label]),
        );
        break;
      case "summary":
        // Compute Driver data
        context.driver = this._computeDriverData(context.system.driver.uuid, context.system.driver.skill);
        context.driver.driverSkill = context.system.driver.skill;
        if (!context.driver.uuid) {
          context.driver.skills = pf1.utils.deepClone(context.config.skills);
          if (context.driver.driverSkill && !context.driver.skills[context.driver.driverSkill]) {
            context.driver.skills[context.driver.driverSkill] = context.driver.driverSkill;
          }
          context.driver.skillBonus = 0;
        }
        break;
      case "cargo": {
        this._prepareInventory(context);

        context.isLootSheet = true; // inventory includes unwanted data otherwise since this inherits from actor sheet handling

        const baseCurrency = system.getTotalCurrency();
        context.hasCurrency = true; // Never fade currency field for this

        this._getCargoCapacity(context);

        this._addItemsValue(context, baseCurrency);

        context.labels.currency = game.i18n.localize(`PF1.Currency.Abbr.${this.itemValueDenomination}`);
        break;
      }
      case "description": {
        const desc = context.system.details?.description;
        if (desc) {
          context.descriptionHTML = await CONFIG.ux.TextEditor.enrichHTML(desc, enrichHTMLOptions);
        }
        else {
          const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
          context.descriptionHTML = noDesc;
        }
        break;
      }
      case "notes": {
        const notes = context.system.details?.notes;
        if (notes) {
          context.notesHTML = await CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions);
        }
        else {
          const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoNotes") + "</p>";
          context.notesHTML = noDesc;
        }
        break;
      }
    }

    return context;
  }

  get inCharacterGeneration() {
    return false;
  }

  /**
   * @override
   * @protected
   * @param {string} fullId - Target ID
   * @param {object} context - Context object to store data into
   * @throws {Error} - If provided ID is invalid.
   * @returns {Promise<void>}
   */
  async _getTooltipContext(fullId, context) {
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
      const notes = await actor.getContextNotesParsed(context, { all, rollData: lazy.rollData });
      return notes.map((n) => n.text);
    };

    const details = [];
    const paths = [];
    const sources = [];
    let notes;

    const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(fullId);
    const { id, detail } = re?.groups ?? {};

    switch (id) {
      case "hp":
        paths.push(
          { path: "@attributes.hp.max", value: lazy.rollData.attributes.hp.max },
          { path: "@attributes.hp.base", value: lazy.rollData.attributes.hp.base || 0 },
          { path: "@attributes.hp.value", value: lazy.rollData.attributes.hp.value },
          { path: "@attributes.hp.bonus", value: lazy.rollData.attributes.hp.bonus },
        );

        sources.push({ sources: actor.getSourceDetails("system.attributes.hp.max"), untyped: true });
        break;

      case "ac":
        if (!system.attributes.ac[detail]) return;

        paths.push(
          { path: "@attributes.ac.normal.total", value: lazy.rollData.attributes.ac.normal.total },
          { path: "@attributes.ac.touch.total", value: lazy.rollData.attributes.ac.touch.total },
        );
        if (lazy.rollData.traits.type === "sea") {
          paths.push({ path: "@attributes.ac.stopped.total", value: lazy.rollData.attributes.ac.stopped.total });
        }

        sources.push({
          sources: actor.getSourceDetails(`system.attributes.ac.${detail}.total`),
          untyped: true,
        });

        notes = await getNotes("ac");
        break;

      case "cmb":
        paths.push({
          path: "@attributes.cmb.total",
          value: system.attributes.cmb.total,
        });

        sources.push(
          {
            sources: [
              {
                name: game.i18n.localize("PF1.Size"),
                value: Object.values(pf1.config.sizeSpecialMods)[system.traits.size.value],
              },
            ],
          },
          { sources: actor.getSourceDetails("system.attributes.attack.general") },
          { sources: actor.getSourceDetails("system.attributes.cmb.bonus") },
          { sources: actor.getSourceDetails("system.attributes.attack.shared") },
        );

        notes = [...(await getNotes("attack")), ...(await getNotes("melee")), ...(await getNotes("cmb"))];
        break;

      case "material":
        paths.push({ path: "@material.base", value: system.material.base });
        break;

      case "hardness":
        paths.push(
          { path: "@attributes.hardness.total", value: lazy.rollData.attributes.hardness.total },
          { path: "@attributes.hardness.base", value: system.attributes.hardness.base },
          { path: "@attributes.hardness.bonus", value: lazy.rollData.attributes.hardness.bonus },
        );

        sources.push({ sources: actor.getSourceDetails("system.attributes.hardness.total"), untyped: true });
        break;

      case "save":
        if (!system.attributes.savingThrows.save) return;

        paths.push(
          {
            path: "@attributes.savingThrows.save.total",
            value: lazy.rollData.attributes.savingThrows.save.total,
          },
          {
            path: "@attributes.savingThrows.save.base",
            value: lazy.rollData.attributes.savingThrows.save.base,
          },
        );

        sources.push({
          sources: actor.getSourceDetails("system.attributes.savingThrows.save.total"),
          untyped: true,
        });

        notes = await getNotes("savingThrows");
        break;

      case "acceleration": {
        sources.push({ sources: actor.getSourceDetails("system.details.acceleration") });

        // Add base speed
        const speed = system.details.acceleration;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: "@details.acceleration", value: tD, unit: tU });

        break;
      }
      case "currentSpeed": {
        sources.push({ sources: actor.getSourceDetails("system.details.currentSpeed") });

        // Add current speed
        const speed = system.details.currentSpeed;
        const speedOverland = system.details.currentSpeedOverland;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: "@details.currentSpeed", value: tD, unit: tU });

        // Add overland speed
        const [oD] = pf1.utils.convertDistance(speedOverland.speed);
        const oU = isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi;
        paths.push({ path: "@details.currentSpeedOverland", value: oD, unit: oU });

        break;
      }
      case "maxSpeed": {
        sources.push({ sources: actor.getSourceDetails("system.details.maxSpeed") });

        // Add base speed
        const speed = system.details.maxSpeed;
        const speedOverland = system.details.maxSpeedOverland;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: "@details.maxSpeed", value: tD, unit: tU });

        // Add overland speed
        const [oD] = pf1.utils.convertDistance(speedOverland.speed);
        const oU = isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi;
        paths.push({ path: "@details.maxSpeedOverland", value: oD, unit: oU });

        break;
      }
      default:
        return super._getTooltipContext(fullId, context);
    }

    context.details = details;
    context.paths = paths;
    context.sources = sources;
    context.notes = notes ?? [];
  }

  // --- ACTIONS ---

  /**
   * Select Driver
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSelectDriver(event, target) {
    target.disable = true;

    try {
      const newDriver = await pf1.utils.dialog.getActor({
        // document: true,
        actors: game.actors.filter(
          (a) =>
            ["character", "npc"].includes(a.type)
            && a.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED),
        ),
      });

      if (!newDriver) return;

      await this.actor.update({ "system.driver.uuid": newDriver.uuid });
    }
    finally {
      target.disable = false;
    }
  }

  /**
   * Edit Driver
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditDriver(event, target) {
    const actor = await fromUuid(target.dataset.actorUuid);
    actor.sheet.render(true);
  }

  /**
   * Remove Driver
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} _event
   * @param {HTMLElement} _target
   */
  static _onRemoveDriver(_event, _target) {
    // TODO: Confirm?
    this.actor.update({ "system.driver.uuid": "" });
  }

  /**
   * Roll Saving Throw
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRollSave(event, target) {
    target.disabled = true;
    try {
      /** @type {SaveId} */
      const saveId = await foundry.applications.api.DialogV2.wait({
        window: { title: game.i18n.localize("PF1.Dialog.VehicleSave.Title") },
        content: `<p>${game.i18n.localize("PF1.Dialog.VehicleSave.Message")}</p>`,
        buttons: [
          {
            label: game.i18n.localize("PF1.SavingThrow.fort"),
            action: "fort",
          },
          {
            label: game.i18n.localize("PF1.SavingThrow.ref"),
            action: "ref",
          },
        ],
      });

      if (!saveId) return;

      this.actor.rollSavingThrow(saveId, { token: this.token });
    }
    finally {
      target.disabled = true;
    }
  }

  /**
   * Roll Driving Skill
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} _target
   * @returns {Promise<void>}
   */
  static async _onRollDriverSkill(event, _target) {
    event.preventDefault();

    /** @type {ActorPF<pf1.models.actor.abstract.BaseCharacterModel>} */
    const driver = fromUuidSync(this.actor.system.driver.uuid);

    if (!driver) {
      return void ui.notifications.error("PF1.Vehicles.WarnNoDriver", { localize: true });
    }

    const skill = this.actor.system.driver.skill;

    if (skill) {
      return driver.rollSkill(skill, { token: this.token, event });
    }
    else {
      return driver.rollAbilityTest("wis", { token: this.token, event });
    }
  }

  // --- Context Data Preparation ---

  /**
   * Organize and classify Owned Items - We just need attacks
   *
   * @override
   * @private
   * @param {object} context The rendering context
   */
  _prepareItems(context) {
    super._prepareItems(context);

    const attacks = context.items.filter((i) => i.type === "attack");

    const attackSections = Object.values(pf1.config.sheetSections.combatlite)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of attacks) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
      else {
        console.warn("Could not find a sheet section for", i.name);
      }
    }

    context.attacks = attackSections;

    // Categorize items as inventory, spellbook, features, and classes
    const inventory = Object.values(pf1.config.sheetSections.inventory)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    // Alter inventory columns
    for (const section of inventory) {
      section.interface = { ...section.interface, value: true, actions: false, noEquip: true };
    }

    const items = context.items.filter((i) => i.isPhysical);

    // Organize Inventory
    for (const i of items) {
      const section = inventory.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        this._prepareItemForSection(i, section);
        section.items.push(i);
      }
    }

    // Apply user filters
    const set = this._filters.sections.inventory ?? new Set();
    for (const section of inventory) {
      this._filterSection("inventory", section, set);
    }

    context.inventory = inventory;
  }

  _getCargoCapacity(context) {
    let carriedWeight = 0;
    for (const category of context.inventory) {
      if (!category.items?.length) continue;
      for (const item of category.items) {
        carriedWeight += item.system.weight.total;
      }
    }

    carriedWeight = pf1.utils.convertWeight(carriedWeight);
    const weightLabel = pf1.utils.i18n.numberFormat(carriedWeight);

    context.encumbrance = {
      value: carriedWeight,
      carryLabel: pf1.settings.weight.metric
        ? game.i18n.format("PF1.CarryLabelKg", { kg: weightLabel })
        : game.i18n.format("PF1.Carry.Label", { lbs: weightLabel }),
    };
  }

  /** @type {CoinType} */
  get itemValueDenomination() {
    return pf1.config.currency.standard;
  }

  /**
   * @override
   * @hidden
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    // Convert distances back to backend imperial format
    const convertibleKeys = ["currentSpeed", "maxSpeed", "acceleration"];
    for (const key of convertibleKeys) {
      const value = formData.system.details[key];
      if (Number.isFinite(value)) {
        formData.system.details[key] = pf1.utils.getStandardDistance(value)[0];
      }
    }

    return formData;
  }

  _computeDriverData(driverId, skillId) {
    if (!driverId || this.actor.pack) return {};

    /** @type {ActorPF} */
    const driver = fromUuidSync(driverId);
    if (!driver) return {};

    const rollData = driver.getRollData();
    let driverBonus = driver.getSkillInfo(skillId)?.mod;
    driverBonus ??= rollData.abilities.wis.mod;

    const skills = {};
    for (const skillId of driver.allSkills) {
      const skill = driver.getSkillInfo(skillId);
      skills[skillId] = skill.fullName;
    }

    return {
      name: driver.name,
      img: driver.img,
      uuid: driver.uuid,
      skills: skills,
      skillBonus: driverBonus,
    };
  }

  /** @inheritDoc */
  _focusTabByItem(item) {
    const isPhysical = CONFIG.Item.dataModels[item.type].isPhysical ?? false;

    if (isPhysical) {
      this.changeTab("inventory", "primary");
    }
    else {
      this.changeTab("summary", "primary");
    }
  }
}
