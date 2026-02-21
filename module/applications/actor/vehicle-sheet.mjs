import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * Sheet for `vehicle` type actors.
 *
 * @hideconstructor
 */
export class VehicleSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/actors/vehicle-sheet.hbs",
    "systems/pf1/templates/actors/limited-sheet.hbs",
  ];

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
    form: {
      root: true,
      scrollable: [".inventory-body"],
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
   * @hidden
   * @override
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    parts.form.template = "systems/pf1/templates/actors/vehicle-sheet.hbs";

    if (!game.user.isGM && this.actor.limited) {
      parts.form.template = "systems/pf1/templates/actors/limited-sheet.hbs";
    }

    return parts;
  }

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const isOwner = this.document.isOwner;

    const context = {
      ...(await super._prepareContext(options)),
      owner: isOwner,
      appId: this.appId,
      system: this.actor.system,
      limited: this.document.limited,
      editable: this.isEditable,
      rollData: this.actor.getRollData(),
      cssClass: isOwner ? "editable" : "locked",
      config: pf1.config,
      isGM: game.user.isGM,
      labels: {
        currency: game.i18n.localize(`PF1.Currency.Abbr.${this.itemValueDenomination}`),
      },
      isLootSheet: true, // inventory include unwanted data otherwise,
      fields: this.actor.system.schema.fields,
      settings: {
        metric: pf1.settings.distance.metric,
      },
    };

    context.vehicleSizes = Object.fromEntries(
      Object.entries(pf1.config.vehicles.size).map(([key, data]) => [key, data.label])
    );

    // Enrich descriptions
    const enrichHTMLOptions = {
      secrets: isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const noDesc = "<p>" + game.i18n.localize("PF1.NoDescription") + "</p>";

    const desc = context.system.details?.description;
    const pDesc = desc ? CONFIG.ux.TextEditor.enrichHTML(desc, enrichHTMLOptions) : Promise.resolve();
    pDesc.then((html) => {
      context.descriptionHTML = html || noDesc;
    });
    const notes = context.system.details?.notes;
    const pNotes = notes ? CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions) : Promise.resolve();
    pNotes.then((html) => {
      context.notesHTML = html;
    });
    await Promise.all([pDesc, pNotes]);

    // The Actor and its Items
    context.actor = this.actor;
    context.token = this.token;
    context.items = this.document.items
      .map((item) => this._prepareItem(item))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));

    // Prepare owned items
    this._prepareItems(context);

    //context.sellMultiplier = this.actor.getFlag("pf1", "sellMultiplier");

    const baseCurrency = this.actor.getTotalCurrency({ inLowestDenomination: true });
    context.hasCurrency = true; // Never fade currency field for this

    // Get total value
    const cpValue = this.calculateTotalItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;
    const cpSellValue = this.calculateSellItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;

    context.totalValue = pf1.utils.currency.split(cpValue, { standard: true, pad: true });
    const inlineTotalValue = Object.entries(context.totalValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    context.sellValue = pf1.utils.currency.split(cpSellValue, { standard: true, pad: true });
    const inlineSellValue = Object.entries(context.sellValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    context.labels.totalValue = game.i18n.format("PF1.Containers.TotalValue", {
      currencies: pf1.utils.i18n.join(inlineTotalValue, "c", false),
    });
    context.labels.sellValue = game.i18n.format("PF1.Containers.SellValue", {
      currencies: pf1.utils.i18n.join(inlineSellValue, "c", false),
    });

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

    return context;
  }

  get inCharacterGeneration() {
    return false;
  }

  /**
   * @protected
   * @param {string} fullId - Target ID
   * @param {object} context - Context object to store data into
   * @throws {Error} - If provided ID is invalid.
   * @override
   * @returns {Promise<void>}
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
      const notes = await actor.getContextNotesParsed(context, { all, rollData: lazy.rollData });
      return notes.map((n) => n.text);
    };

    let header, subHeader;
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
          { path: "@attributes.hp.bonus", value: lazy.rollData.attributes.hp.bonus }
        );

        sources.push({ sources: actor.getSourceDetails("system.attributes.hp.max"), untyped: true });
        break;

      case "ac":
        if (!system.attributes.ac[detail]) return;

        paths.push(
          { path: "@attributes.ac.normal.total", value: lazy.rollData.attributes.ac.normal.total },
          { path: "@attributes.ac.touch.total", value: lazy.rollData.attributes.ac.touch.total }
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
          { sources: actor.getSourceDetails("system.attributes.attack.shared") }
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
          { path: "@attributes.hardness.bonus", value: lazy.rollData.attributes.hardness.bonus }
        );

        sources.push({ sources: actor.getSourceDetails("system.attributes.hardness.total"), untyped: true });
        break;

      case "save":
        if (!system.attributes.savingThrows.save) return;

        paths.push(
          {
            path: `@attributes.savingThrows.save.total`,
            value: lazy.rollData.attributes.savingThrows.save.total,
          },
          {
            path: `@attributes.savingThrows.save.base`,
            value: lazy.rollData.attributes.savingThrows.save.base,
          }
        );

        sources.push({
          sources: actor.getSourceDetails(`system.attributes.savingThrows.save.total`),
          untyped: true,
        });

        notes = await getNotes("savingThrows");
        break;

      case "acceleration": {
        sources.push({ sources: actor.getSourceDetails(`system.details.acceleration`) });

        // Add base speed
        const speed = system.details.acceleration;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: `@details.acceleration`, value: tD, unit: tU });

        break;
      }
      case "currentSpeed": {
        sources.push({ sources: actor.getSourceDetails(`system.details.currentSpeed`) });

        // Add current speed
        const speed = system.details.currentSpeed;
        const speedOverland = system.details.currentSpeedOverland;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: `@details.currentSpeed`, value: tD, unit: tU });

        // Add overland speed
        const [oD] = pf1.utils.convertDistance(speedOverland.speed);
        const oU = isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi;
        paths.push({ path: `@details.currentSpeedOverland`, value: oD, unit: oU });

        break;
      }
      case "maxSpeed": {
        sources.push({ sources: actor.getSourceDetails(`system.details.maxSpeed`) });

        // Add base speed
        const speed = system.details.maxSpeed;
        const speedOverland = system.details.maxSpeedOverland;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: `@details.maxSpeed`, value: tD, unit: tU });

        // Add overland speed
        const [oD] = pf1.utils.convertDistance(speedOverland.speed);
        const oU = isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi;
        paths.push({ path: `@details.maxSpeedOverland`, value: oD, unit: oU });

        break;
      }
      default:
        return super._getTooltipContext(fullId, context);
    }

    context.header = header;
    context.subHeader = subHeader;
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
   * @this {ActorSheetPFVehicle}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSelectDriver(event, target) {
    target.disable = true;

    try {
      const newDriver = await pf1.utils.dialog.getActor({
        //document: true,
        actors: game.actors.filter(
          (a) =>
            ["character", "npc"].includes(a.type) &&
            a.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED)
        ),
      });

      if (!newDriver) return;

      await this.actor.update({ "system.driver.uuid": newDriver.uuid });
    } finally {
      target.disable = false;
    }
  }

  /**
   * Edit Driver
   *
   * @private
   * @this {ActorSheetPFVehicle}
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
   * @this {ActorSheetPFVehicle}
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
   * @this {ActorSheetPFVehicle}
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
            label: game.i18n.localize("PF1.SavingThrowFort"),
            action: "fort",
          },
          {
            label: game.i18n.localize("PF1.SavingThrowRef"),
            action: "ref",
          },
        ],
      });

      if (!saveId) return;

      this.actor.rollSavingThrow(saveId, { token: this.token });
    } finally {
      target.disabled = true;
    }
  }

  /**
   * Roll Driving Skill
   *
   * @private
   * @this {ActorSheetPFVehicle}
   * @param {PointerEvent} event
   * @param {HTMLElement} _target
   */
  static _onRollDriverSkill(event, _target) {
    event.preventDefault();

    /** @type {ActorPF} */
    const driver = fromUuidSync(this.actor.system.driver.uuid);

    if (!driver) {
      return void ui.notifications.error("PF1.Vehicles.WarnNoDriver", { localize: true });
    }

    const skill = this.actor.system.driver.skill;

    if (skill) {
      driver.rollSkill(skill, { token: this.token, event });
    } else {
      driver.rollAbilityTest("wis", { token: this.token, event });
    }
  }

  // --- Context Data Preparation ---

  /**
   * Organize and classify Owned Items - We just need attacks
   *
   * @param {object} context The rendering context
   * @private
   * @override
   */
  _prepareItems(context) {
    const attacks = context.items.filter((i) => i.type === "attack");

    const attackSections = Object.values(pf1.config.sheetSections.combatlite)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of attacks) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      } else {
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
        section.items.push(i);
      }
    }

    // Apply user filters
    const invCat = { key: "inventory", sections: inventory };
    const set = this._filters.sections.inventory ?? new Set();
    for (const section of inventory) {
      this._filterSection(invCat, section, set);
    }

    context.inventory = inventory;
  }

  /** @type {CoinType} */
  get itemValueDenomination() {
    return pf1.config.currency.standard;
  }

  /**
   * @hidden
   * @override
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
    } else {
      this.changeTab("summary", "primary");
    }
  }
}
