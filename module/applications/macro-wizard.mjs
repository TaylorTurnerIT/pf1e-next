const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** @import { MacroDropData } from "./macro-wizard"; */

export class MacroWizard extends HandlebarsApplicationMixin(ApplicationV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Drag & Drop Event Data
   *
   * @type {MacroDropData}
   */
  get dropData() {
    return this.options.dropData;
  }

  /**
   * Supported document types
   */
  static DOCUMENT_TYPES = ["Item", "Action"];

  /**
   * Supported drop data types.
   */
  static DROP_TYPES = [
    "skill",
    "concentration",
    "cl",
    "save",
    "abilityScore",
    "initiative",
    "bab",
    "attack",
    "defenses",
    "pf1Action", // must be in sync with pf1.const.dragTypes.action
  ];

  static MACRO_TYPES = ["use", "toggle", "card", "sheet"];
  /** @type {Record<string, boolean>} */
  #MACRO_TYPES = this.constructor.MACRO_TYPES.reduce((types, type) => {
    types[type] = false;
    return types;
  }, {});

  static DOCUMENT_DEFAULTS = /** @type {const} */ ({
    Item: {
      base: { toggle: true, use: true, card: true, sheet: true },
      class: { toggle: false, use: false },
      race: { toggle: false, use: false },
      spell: { toggle: false },
      weapon: { toggle: false },
      spellcasting: { toggle: false, use: false, card: false },
    },
    Actor: {
      base: { roll: true },
    },
    Action: {
      base: { use: true, sheet: true, toggle: false, card: false },
    },
  });

  /**
   * Available options to actor rolls
   */
  static ACTOR_ROLL_OPTIONS = {
    defaults: { skip: true },
  };

  /**
   * Default script type priority
   */
  static DEFAULT_TYPE = ["use", "toggle", "card", "sheet"];

  static IMAGES = /** @type {const} */ ({
    defenses: "systems/pf1-next/icons/items/armor/shield-light-metal.png",
    cmb: "systems/pf1-next/icons/feats/improved-grapple.jpg",
    save: "systems/pf1-next/icons/items/inventory/dice.jpg", // TODO: Replace
    skill: "systems/pf1-next/icons/items/inventory/dice.jpg", // TODO: Replace
    cl: "systems/pf1-next/icons/spells/wind-grasp-eerie-3.jpg",
    concentration: "systems/pf1-next/icons/skills/light_01.jpg",
    bab: "systems/pf1-next/icons/skills/yellow_08.jpg",
    initiative: "systems/pf1-next/icons/skills/weapon_41.jpg",
    abilityScore: "systems/pf1-next/icons/skills/blue_35.jpg",
    "attack.melee": "systems/pf1-next/icons/skills/weapon_23.jpg",
    "attack.ranged": "systems/pf1-next/icons/skills/arrow_07.jpg",
    "attack.cmb": "systems/pf1-next/icons/feats/improved-grapple.jpg",
  });

  /**
   * Generated JS
   */
  #script = "";

  /**
   * Script configuration
   */
  #config = { type: undefined, skipDialog: false, actor: "origin" };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    switch (options.type) {
      case "attack": {
        const { attack, range } = options.dropData;
        let subType;
        if (attack === "cmb") subType = "attack.cmb";
        else if (range === "ranged") subType = "attack.ranged";
        else subType = "attack.melee";
        options.img ||= this.constructor.IMAGES[subType];
        break;
      }
      default:
        options.img ||= this.constructor.IMAGES[options.type] || options.document?.img;
        break;
    }

    return super._initializeApplicationOptions(options);
  }

  /** @type {foundry.abstract.Document} */
  get document() {
    return this.options.document;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "macro-wizard"],
    window: {
      icon: "fa-solid fa-code",
      title: "PF1.Application.MacroWizard.Title",
      resizable: true,
    },
    form: {
      handler: this._onSubmit,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    position: {
      width: 500,
    },
    actions: {
      create: this._onCreate,
    },
  };

  /** @hidden */
  static PARTS = {
    main: {
      template: "systems/pf1-next/templates/apps/macro-wizard.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    const parts = [super.title];
    switch (this.document.documentName) {
      case "Actor":
        parts.push(this._generateName());
        break;
      case "Action":
        parts.push(this.document.item.name, this.document.name);
        break;
      case "Item":
        parts.push(this.document.name);
        break;
    }
    return parts.join(" – ");
  }

  /**
   * @override
   * @hidden
   */
  _prepareContext(options) {
    const doc = this.document;

    return {
      img: this.options.img,
      source: {
        document: doc,
        type: doc.documentName,
        uuid: doc.uuid,
      },
    };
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
    switch (partId) {
      case "main":
        this._prepareMainContext(context);
        break;
      case "footer":
        this._prepareFooterContext(context);
        break;
    }

    return context;
  }

  /**
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareMainContext(context) {
    const document = this.document;

    context.isActor = document instanceof Actor;

    // TODO: Make this less of a mess.
    const macroTypes = this.#MACRO_TYPES;
    const defaultMacroTypeOptions = this.constructor.DOCUMENT_DEFAULTS[document?.documentName];
    /** @type {Record<string,boolean>} */
    let macroTypeOptions;
    if (defaultMacroTypeOptions) {
      macroTypeOptions = foundry.utils.mergeObject(macroTypes, defaultMacroTypeOptions?.base ?? {}, { inplace: false });
      macroTypeOptions = foundry.utils.mergeObject(macroTypeOptions, defaultMacroTypeOptions?.[document?.type] ?? {});
    }
    else {
      macroTypeOptions = foundry.utils.deepClone(defaultMacroTypeOptions);
    }

    const isAction = document instanceof pf1.models.components.Action;

    // Disable options that are impossible
    if (document) {
      if (typeof document.system.displayCard !== "function") macroTypeOptions.card = false;
      if (typeof document.system.setActive !== "function") macroTypeOptions.toggle = false;
      if (!document.hasAction && !isAction) macroTypeOptions.use = false;
    }

    context.options = macroTypeOptions;
    context.config = this.#config;

    context.choices = {
      scriptTypes: {},
      actor: {
        origin: "PF1.Application.MacroWizard.Options.OriginActor",
        generic: "PF1.Application.MacroWizard.Options.AnyActor",
        selected: "PF1.Application.MacroWizard.Options.SelectedTokens",
      },
    };

    for (const key of Object.keys(macroTypes)) {
      if (macroTypeOptions[key] === false) continue;
      context.choices.scriptTypes[key] = _loc(`PF1.Application.MacroWizard.Type.${key}`);
    }

    context.hasTypeChoices = !foundry.utils.isEmpty(context.choices.scriptTypes);

    // Ensure script type is valid
    if (!context.config.type) {
      for (const type of this.constructor.DEFAULT_TYPE) {
        if (macroTypeOptions[type]) {
          context.config.type = type;
          break;
        }
      }
    }

    context.placeholder = this._generateName();

    const macroType = this.options.type;

    const actorOptions = {};
    if (context.isActor) {
      foundry.utils.mergeObject(actorOptions, this.constructor.ACTOR_ROLL_OPTIONS.defaults);
      foundry.utils.mergeObject(actorOptions, this.constructor.ACTOR_ROLL_OPTIONS[macroType] ?? {});
    }

    context.disabled = {
      skipDialog: context.isActor ? !actorOptions.skip : !["use"].includes(context.config.type),
    };

    const fields = foundry.data.fields;
    context.fields = {
      boolean: new fields.BooleanField(),
      js: new fields.JavaScriptField({ language: "javascript", indent: 2 }),
    };

    this.#generateScript();

    context.script = this.#script;
  }

  /**
   * Prepare Footer Context
   *
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareFooterContext(context) {
    context.buttons = [
      {
        action: "create",
        label: "SIDEBAR.ACTIONS.CREATE.Macro",
        icon: "fa-solid fa-save",
      },
    ];
  }

  /**
   * Create Macro
   *
   * @private
   * @this {MacroWizard}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCreate(event, target) {
    this.#resolvers.resolve({
      name: this.#config.name || this._generateName(),
      img: this.options.img,
      script: this.#script,
      scriptType: this.#config.type,
      type: this.options.type,
    });

    this.close({ force: true });
  }

  /**
   * Generate Script
   */
  #generateScript() {
    const script = this._generateScript();

    this.#script = script.join("\n");
  }

  /**
   * Generate JS-safe string
   *
   * Attempts to produce easier to read string than JSON.stringify() would create.
   *
   * @param {string} name
   * @returns {string}
   */
  _getSafeString(name) {
    const hasSingle = name.includes("'");
    const hasDouble = name.includes('"');

    if (hasSingle && hasDouble) {
      // eslint-disable-next-line unicorn/prefer-string-raw
      return `"${name.replaceAll('"', '\\"')}"`;
    }
    else if (hasDouble) {
      return `'${name}'`;
    }
    else {
      return `"${name}"`;
    }
  }

  /**
   * Simplified Object Serialization for Script Generation
   *
   * @private
   * @param {object} obj
   * @returns {string}
   */
  _serializeObject(obj) {
    const opts = Object.entries(obj)
      .map(([key, value]) => `${key}: ${value}`)
      .join(", ");
    if (opts) {
      return `{ ${opts} }`;
    }
    else {
      return "{}";
    }
  }

  /**
   * Generate Script Lines
   *
   * @returns {string[]}
   */
  _generateScript() {
    if (this.document instanceof Actor) {
      return this._generateActorScript();
    }
    else {
      return this._generateDocumentScript();
    }
  }

  /**
   * Generate either item or action script.
   *
   * @returns {string[]}
   */
  _generateDocumentScript() {
    const document = this.document;

    const config = this.#config;
    const script = [];

    const baseVar = this.document.documentName.toLowerCase();

    switch (config.actor) {
      // Applicable to any actor
      case "generic":
      case "selected": {
        let typeGet = `.${document.type}`;
        if (!/^[a-z]+$/i.test(document.type)) typeGet = `[${document.type}]`;
        script.push(`const ${baseVar} = actor.itemTypes${typeGet}.getName(${this._getSafeString(document.name)});`, "");
        break;
      }
      // Origin actor
      case "origin": {
        const actor = document.actor;
        const item = document instanceof Item ? document : document.item;
        const action = document instanceof pf1.models.components.Action ? document : null;

        if (actor) script.push(`// Actor: ${actor.name} [${actor.id}]`);
        if (item) script.push(`// Item: ${item.name} [${item.id}]`);
        if (action) script.push(`// Action: ${action.name} [${action.id}]`);
        if (actor || item || action) script.push("");

        script.push(`const ${baseVar} = await fromUuid("${document.uuid}");`, "");
        break;
      }
    }

    // TODO: Make the output handling prettier
    const options = {},
      params = [];
    const generateOptionsString = ({ skip = false } = {}) => {
      if (skip && config.skipDialog) options.skipDialog = true;
      if (!foundry.utils.isEmpty(options)) {
        params.push("options");
        script.push(`const options = ${this._serializeObject(options)};`);
      }
    };

    switch (config.type) {
      case "use":
        generateOptionsString({ skip: true });
        script.push(`${baseVar}.system.use(${params.join(", ")});`);
        break;
      case "toggle":
        script.push(
          `const currentState = ${baseVar}.system.activeState ?? ${baseVar}.system.isActive;`,
          `${baseVar}.system.setActive(!currentState);`,
        );
        break;
      case "card":
        script.push(`${baseVar}.system.displayCard();`);
        break;
      case "sheet":
        script.push(`${baseVar}.sheet.render(true);`);
        break;
    }

    this._generalizeScript(script);

    return script;
  }

  _generateActorScript() {
    const document = this.document;

    const config = this.#config;
    const script = [];

    const baseVar = this.document.documentName.toLowerCase();

    if (this.#config.actor === "origin") {
      if (document instanceof Actor) {
        script.push(`// Actor: ${document.name} [${document.id}]`, "");
      }
      script.push(`const ${baseVar} = await fromUuid("${document.uuid}");`, "");
    }

    // TODO: Make the output handling prettier
    const options = {},
      params = [];
    const generateOptionsString = ({ skip = false } = {}) => {
      if (skip && config.skipDialog) options.skipDialog = true;
      if (!foundry.utils.isEmpty(options)) {
        params.push("options");
        script.push(`const options = ${this._serializeObject(options)};`);
      }
    };

    switch (this.options.type) {
      case "abilityScore": {
        const { ability } = this.options.dropData;
        params.push(this._getSafeString(ability));
        generateOptionsString({ skip: true });
        script.push(`actor.system.rollAbility(${params.join(", ")});`);
        break;
      }
      case "skill": {
        const { skill: skillId } = this.options.dropData;
        params.push(this._getSafeString(skillId));
        generateOptionsString({ skip: true });
        script.push(`actor.rollSkill(${params.join(", ")});`);
        break;
      }
      case "save": {
        const { save: saveId } = this.options.dropData;
        params.push(this._getSafeString(saveId));
        generateOptionsString({ skip: true, newParam: true });
        script.push(`actor.rollSavingThrow(${params.join(", ")});`);
        break;
      }
      case "cl": {
        const { profileId } = this.options.dropData;
        generateOptionsString({ skip: true, newParam: true });
        script.push(
          "actor.itemTypes.spellcasting",
          `  .find(scp => scp.system.identifier === "${profileId}")`,
          `  .system.rollCasterLevel(${params.join(", ")});`,
        );
        break;
      }
      case "concentration": {
        const { profileId } = this.options.dropData;
        generateOptionsString({ skip: true, newParam: true });
        script.push(
          "actor.itemTypes.spellcasting",
          `  .find(scp => scp.system.identifier === "${profileId}")`,
          `  .system.rollConcentration(${params.join(", ")});`,
        );
        break;
      }
      case "bab":
        generateOptionsString({ skip: true });
        script.push(`actor.system.rollBAB(${params.join(", ")});`);
        break;
      case "initiative":
        options.createCombatants = true;
        generateOptionsString({ skip: true });
        script.push(`actor.rollInitiative(${params.join(", ")});`);
        break;
      case "attack": {
        const { attack, range } = this.options.dropData;
        options.ranged = range === "ranged";
        if (attack === "cmb") options.maneuver = true;
        generateOptionsString({ skip: true });
        script.push(`actor.rollAttack(${params.join(", ")});`);
        break;
      }
      case "defenses":
        script.push("actor.displayDefenseCard();");
        break;
      default:
        console.warn(`Unhandled script type: ${this.options.type}`);
        break;
    }

    this._generalizeScript(script);

    return script;
  }

  _generalizeScript(script) {
    // Wrap macro for selected actors
    if (this.#config.actor !== "selected") return;

    // Indent
    for (let i = 0; i < script.length; i++) {
      script[i] = "  " + script[i];
    }
    // Wrap
    script.unshift(
      "const actors = canvas.tokens.controlled.map(t => t.actor).filter(a => a?.isOwner);",
      "",
      "for (const actor of actors) {",
    );
    script.push("}");
  }

  /**
   * Generate Default Name
   *
   * @returns {string}
   */
  _generateName() {
    const doc = this.document;
    if (doc instanceof Actor) {
      const getProfileName = (profileId) => doc.system.spells?.[profileId]?.parent.name;

      switch (this.options.type) {
        case "abilityScore": {
          const { ability } = this.options.dropData;
          return _loc("PF1.Application.MacroWizard.Name.ability", {
            ability: pf1.config.abilities[ability],
          });
        }
        case "save": {
          const { save: saveId } = this.options.dropData;
          const saveName = _loc("PF1.SavingThrow.one" + saveId.capitalize());
          return _loc("PF1.Application.MacroWizard.Name.save", { type: saveName });
        }
        case "skill": {
          const { skill: skillId } = this.options.dropData;
          const skillInfo = doc.getSkillInfo(skillId);
          const name = _loc("PF1.Application.MacroWizard.Name.skill", {
            skill: skillInfo?.fullName || _loc("PF1.Unknown"),
          });
          return name;
        }
        case "cl": {
          const { profileId } = this.options.dropData;
          return _loc("PF1.Application.MacroWizard.Name.cl", { profile: getProfileName(profileId) });
        }
        case "concentration": {
          const { profileId } = this.options.dropData;
          return _loc("PF1.Application.MacroWizard.Name.concentration", { profile: getProfileName(profileId) });
        }
        case "bab":
          return _loc("PF1.Application.MacroWizard.Name.bab");
        case "initiative":
          return _loc("PF1.Application.MacroWizard.Name.initiative");
        case "attack":
        case "cmb": {
          const { attack, range } = this.options.dropData;
          const isMelee = range ? range === "melee" : true;
          return _loc(
            attack === "cmb"
              ? "PF1.Application.MacroWizard.Name.cmb"
              : (isMelee
                  ? "PF1.Application.MacroWizard.Name.meleeAttack"
                  : "PF1.Application.MacroWizard.Name.rangedAttack"),
          );
        }
        case "defenses":
          return _loc("PF1.Application.MacroWizard.Name.defenses");
        default:
          throw new Error(`Failed to generate a name for "${this.options.type}" macro.`);
      }
    }
    else {
      let name = doc.name;
      if (doc.documentName === "Action") {
        name = _loc("PF1.Application.MacroWizard.ActionName", { item: doc.item.name, action: name });
      }

      return _loc(`PF1.Application.MacroWizard.Name.${this.#config.type}`, { name });
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(null);
  }

  /**
   * @private
   * @this {MacroWizard}
   * @param {Event} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static _onSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    foundry.utils.mergeObject(this.#config, formData.config);

    this.render({ parts: ["main"] });
  }

  /**
   * Initialize, render, and wait for
   *
   * @public
   * @param {object} options - App options
   * @returns {object | null}
   */
  static wait(options = {}) {
    const app = new this(options);
    app.render({ force: true, focus: true });
    return app.promise;
  }
}
