import * as PF1CONST from "../const.mjs";
import { NoAutocomplete } from "./mixins/no-autocomplete.mjs";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Level-up and class addition wizard.
 *
 * @hideconstructor
 */
export class LevelUpForm extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  #resolvers = Promise.withResolvers();
  /**
   * Promise for when the wizard finishes.
   *
   * Resolves either into the added or updated class item, or null if cancelled.
   *
   * @type {Promise<pf1.documents.ItemPF | null>}
   */
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * @internal
   * @type {pf1.documents.ActorPF}
   */
  get actor() {
    return this.options.actor;
  }

  /***
   * @internal
   * @type {pf1.documents.ItemPF<pf1.models.item.ClassModel>}
   */
  #item = this.options.item;

  get item() {
    return this.#item;
  }

  set item(cls) {
    if (cls.type !== "class") throw new Error("Can not level-up non-class items.");
    this.#item = cls;
    this.levelUp.isMythic = cls.subType === "mythic";
  }

  /**
   * Relevant token if any.
   *
   * @internal
   * @type {pf1.documents.TokenDocumentPF}
   */
  #token;

  /**
   * Temporary clone of the actor for seeing the results of various modifications with.
   *
   * @internal
   * @type {pf1.documents.ActorPF}
   */
  _simulacra;

  /**
   * Temporary clone of the class to simulate changes.
   *
   * @internal
   * @type {pf1.documents.ItemPF<pf1.models.item.ClassModel>}
   */
  _mold;

  /** @type {pf1.applications.settings.HealthConfigModel} */
  #HP_CONFIG = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");

  /**
   * Level-Up state
   *
   * @internal
   */
  levelUp = {
    level: {
      old: null,
      new: null,
      levelUp: null,
      hd: {
        old: null,
        new: null,
      },
    },
    health: {
      manual: null,
      type: null,
      value: 0,
    },
    fcb: {
      choice: "none",
      unavailable: false,
      available: true,
    },
    visibility: null,
    feats: 0,
    abilityScore: {
      new: 0,
      used: 0,
      get available() {
        return this.new - this.used;
      },
    },
    newFeatures: {},
  };

  /**
   * Old level data
   *
   * @internal
   * @type {LevelData}
   */
  oldLevel;

  /**
   * Next Level data
   *
   * @internal
   * @type {LevelData}
   */
  newLevel;

  static ICONS = {
    fcb: {
      none: "",
      hp: "systems/pf1-next/icons/skills/green_19.jpg",
      skill: "systems/pf1-next/icons/items/inventory/dice.jpg",
      alt: "systems/pf1-next/icons/skills/affliction_22.jpg",
    },
    health: {
      auto: "",
      manual: "systems/pf1-next/icons/skills/green_19.jpg",
      roll: "systems/pf1-next/icons/items/inventory/dice.jpg",
    },
  };

  #useBackgroundSkills = game.settings.get(PF1CONST.SYSTEM_ID, "skills").background;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "level-up-{id}",
    classes: ["pf1", "level-up"],
    position: {
      width: 820,
    },
    window: {
      icon: "fa-solid fa-arrow-up-right-dots",
      minimizable: false,
      resizable: false,
    },
    form: {
      handler: this._onFormUpdate,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    actions: {
      adjustAbility: this._onClickAbilityScoreOperator,
      openSheet: { handler: this._openItemSheet, buttons: [0, 2] },
      commit: this._onCommit,
      skip: this._onSkip,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      root: true,
      template: "systems/pf1-next/templates/apps/level-up.hbs",
    },
    summary: {
      template: "systems/pf1-next/templates/apps/level-up/summary.hbs",
      scrollable: [".feature-list"],
    },
    health: {
      template: "systems/pf1-next/templates/apps/level-up/health.hbs",
    },
    fcb: {
      template: "systems/pf1-next/templates/apps/level-up/fcb.hbs",
    },
    abilities: {
      template: "systems/pf1-next/templates/apps/level-up/ability-score.hbs",
    },
    footer: {
      template: "systems/pf1-next/templates/apps/level-up/footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    let { actor, item } = options;
    actor ??= item.actor;

    if (!(actor instanceof Actor)) throw new Error("LevelUpForm needs an actor");
    if (!["character", "npc"].includes(actor.type))
      throw new Error(`LevelUpForm only supports character and npc actors, received "${actor.type}"`);

    options.actor ??= actor;
    options.token ??= actor?.token;

    const parent = actor.uuid.replaceAll(".", "-");
    const tag = item.system.tag || pf1.utils.createTag(item.name);
    options.uniqueId = `${parent}-class-${tag}`;

    return options;
  }

  async #setup() {
    const item = this.item;

    this.levelUp.level = {
      old: item.system.level,
      new: item.system.level + 1,
      levelUp: item.system.level > 0,
      hd: {
        old: this.actor.system.attributes.hd.total,
        new: null,
      },
    };

    const config = this.levelUp;
    this.levelUp.abilityScore.upgrades = Object.fromEntries(
      Object.entries(pf1.config.abilities).map(([key, label]) => [
        key,
        {
          ...this.actor.system.abilities[key],
          key,
          label,
          added: 0,
          bonus: 0,
          get isEnhanced() {
            return this.total !== this.base;
          },
          get isNull() {
            return this.base === null;
          },
          get isValid() {
            return !this.isNull;
          },
          get isAvailable() {
            return this.isValid && config.abilityScore.available > 0;
          },
          get isModified() {
            return this.added !== 0;
          },
        },
      ]),
    );

    // By default hide NPCs for GMs
    if (!this.actor.hasPlayerOwner) {
      this.levelUp.visibility = pf1.const.messageMode.gm;
    }

    this._initSimulacra();
    await this._prepareAssociations();

    this._generateLevelDeltas();

    this._getMaximizedHealth();

    this._initHealth(); // Health initialization that doesn't need to be redone

    this._setHealth();
    this._setSkills();

    this._initChoices(); // Health choices depend on health init
  }

  /**
   * Create temporary clone actor to get correct values for the new level
   *
   * @hidden
   * @internal
   */
  _initSimulacra() {
    const actorData = this.actor.toObject();
    const id = this.item.id ?? "MOLD000000000000";
    // New items don't yet exist on actor, so we add simulation of one to the simulacra
    if (!this.item.id) {
      const itemData = this.item.toObject();
      itemData._id = id;
      actorData.items.push(itemData);
    }
    this._simulacra = new Actor.implementation(actorData);
    this._mold = this._simulacra.items.get(id);
  }

  /**
   * Initialize and diff level values
   *
   * Calculates many effects of the different levels.
   * - Skills
   * - Ability score effects
   * - HD changes
   * etc.
   *
   * @internal
   */
  _generateLevelDeltas() {
    const cfg = this.levelUp;

    // Determine differences between current and new level
    this.oldLevel ??= this.getLevelData(cfg.level.old);

    const newLevel = this.getLevelData(cfg.level.new);
    this.newLevel = newLevel;
    cfg.level.hd = {
      new: newLevel.hd,
      old: this.oldLevel.hd,
      delta: newLevel.hd - this.oldLevel.hd,
      total: newLevel.totalHD,
    };
    cfg.level.tier = {
      new: newLevel.mythicTier,
      old: this.oldLevel.mythicTier,
      total: newLevel.totalMythicTier,
    };

    // New feat count
    cfg.level.feats = newLevel.feats - this.oldLevel.feats;

    // Saves
    const oldSaves = this.actor.system.attributes?.savingThrows;
    if (oldSaves) {
      const newSaves = this._simulacra.system.attributes?.savingThrows;
      cfg.level.fort = newSaves.fort.total - oldSaves.fort.total;
      cfg.level.ref = newSaves.ref.total - oldSaves.ref.total;
      cfg.level.will = newSaves.will.total - oldSaves.will.total;
    }
    cfg.level.bab = this._simulacra.system.attributes?.bab?.total - this.actor.system.attributes?.bab?.total;

    cfg.health.raw = newLevel.hp - this.oldLevel.hp;

    // Prepare new skill ranks
    cfg.skills = {
      new: newLevel.skills,
      old: this.oldLevel.skills,
    };

    cfg.skills.delta = {
      adv: cfg.skills.new.value - cfg.skills.old.value,
      bg: cfg.skills.new.bg - cfg.skills.old.bg,
    };
    cfg.level.skills = cfg.skills.delta.adv + cfg.skills.delta.bg;

    // Prepare ability score upgrades
    if (this.levelUp.isMythic) {
      const tier = this.levelUp.level.tier.total;
      this.levelUp.abilityScore.new = pf1.config.tierAbilityScores[tier] ?? 0;
    }
    else {
      const hd = this.levelUp.level.hd.total;
      this.levelUp.abilityScore.new = pf1.config.levelAbilityScores[hd] ?? 0;
    }
  }

  /**
   * @internal
   */
  _regenerateDeltas() {
    this._generateLevelDeltas();

    this._setHealth();
    this._setSkills();
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    // Ensure promise is resolved
    this.#resolvers.resolve(null);
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    if (this.isLevelUp)
      return _loc("PF1.LevelUp.Increase", { class: this.item.name }) + ` – ${this.actor.name}`;
    else return _loc("PF1.LevelUp.Add", { class: this.item.name }) + ` – ${this.actor.name}`;
  }

  get isLevelUp() {
    return this.item.system.level > 0;
  }

  get isNewClass() {
    return !this.isLevelUp;
  }

  /**
   * Increase level of a class
   *
   * @public
   * @param {pf1.documents.ActorPF} actor - Owning actor
   * @param {pf1.documents.ItemPF} item - Class item
   * @param {object} [options={}] - Additional options
   * @param {pf1.documents.TokenDocumentPF} [options.token] - Associated token
   * @returns {Promise<pf1.documents.ItemPF | null | void>} - Updated class item if updated or null if process was cancelled. Undefined if this re-opened existing dialog.
   */
  static async increaseLevel(actor, item, { token, ...options } = {}) {
    let app = foundry.applications.instances.values().find((o) => o instanceof LevelUpForm && o.item === item);
    app ??= new this({ actor, item, token, ...options });

    app.render({ force: true, focus: true });

    return app.promise;
  }

  /**
   * Add class to actor
   *
   * @param {pf1.documents.ActorPF} actor - Owning actor
   * @param {object} itemData - Class item data
   * @param {object} [options={}] - Additional options
   * @param {pf1.documents.TokenDocumentPF} [options.token] - Associated token
   * @returns {Promise<pf1.documents.ItemPF | null>}
   */
  static async addClass(actor, itemData, { token } = {}) {
    // Add class item
    const item = new Item.implementation(itemData, { parent: actor });
    // Alter initial data
    item.updateSource({ system: { hp: 0, level: 0 } });
    item.reset();

    // Add level up form for new class
    const app = new this({ actor, item, token });
    app.render({ force: true, focus: true });
    return app.promise;
  }

  /**
   * Class association additions for the new level
   */
  async _prepareAssociations() {
    /** @type {number} */
    const newLevel = this.levelUp.level.new;

    const filterFunc = (/** @type {pf1.models.components.LinkModel} */ a) => (a.level ?? 1) === newLevel;
    const rootFilterFunc = (/** @type {pf1.models.components.LinkModel} */ a) => a.level === newLevel;

    const visited = new Set();

    const makeEntry = (item, parent) => ({
      name: item.name,
      img: item.img,
      item,
      uuid: item.uuid,
      parent,
      depth: (parent?.depth ?? -1) + 1,
      children: [],
    });

    const addEntry = async (entry) => {
      entry.parent?.children.push(entry);

      let supplements = entry.item.system.links?.supplements ?? [];
      if (filterFunc) supplements = supplements.filter(filterFunc);
      for (const supplement of supplements) {
        await addItemAssociations(supplement, entry);
      }
    };

    /**
     * Gets all supplements from a given item and returns them as an object with `uuid` and result
     * from `fromUuid`.
     *
     * @param {pf1.documents.ItemPF | pf1.models.components.LinkModel} item - The item from where to retrieve the supplements and flat it.
     * @param {(a: pf1.models.components.LinkModel) => boolean} [filterFunc] - An optional filter function to filter supplements.
     * @param {object} [parent] - The parent entry
     */
    const addItemAssociations = async (item, parent) => {
      const uuid = pf1.utils.internal.uniformUuid(item.uuid);
      if (visited.has(uuid)) return;
      visited.add(uuid);

      if (!(item instanceof Item)) item = await fromUuid(item.uuid);

      await addEntry(makeEntry(item, parent));
    };

    // We add the supplements gained at this level from the class
    const classEntry = makeEntry(this.item);
    classEntry.main = true;
    classEntry.depth = -1; // Not shown

    await Promise.all(
      this.item.system.links?.supplements
        ?.filter(filterFunc)
        ?.map((supplement) => addItemAssociations(supplement, classEntry)) ?? [],
    );

    /**
     * Other items adding entries at levels
     * Returns the item associations for the new level.
     * For example: Force Missile from Evocation School
     *
     * @see {@link pf1.models.item.abstract.BaseItemModel.metadata.supplementLevel}
     */
    const otherItems = this.actor.items
      .filter(
        (i) =>
          i.type !== "class"
          // Only items that allow supplement levels
          && i.system.constructor.metadata?.supplementLevel
          // Only items associated with this class
          && i.system.class === this.item.system.tag
          // Only items with at least one supplement gained at current level
          && i.system.links?.supplements?.some(rootFilterFunc),
      );

    const newOtherFeatures = [];
    const p = [];
    for (const item of otherItems) {
      if (visited.has(item.uuid)) return;
      visited.add(item.uuid);

      const entry = makeEntry(item);
      newOtherFeatures.push(entry);
      const ap = addEntry(entry);
      p.push(ap);
    }
    await Promise.all(p);

    // TODO: Items with no associated class
    this.levelUp.newFeatures.class = classEntry.children;
    this.levelUp.newFeatures.other = newOtherFeatures;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    if (options.isFirstRender) await this.#setup();

    const itemData = this.item.toObject();

    const context = {
      ...this.levelUp,
      item: itemData,
      document: this.item,
      actor: this.actor,
      config: pf1.config,
      labels: {},
      icons: this.constructor.ICONS,
      ready: this.isReady,
      noHDGain: this.levelUp.level.hd.delta === 0,
    };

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
    switch (partId) {
      case "footer":
        // Hopefully eventually obsoleted: https://github.com/foundryvtt/foundryvtt/issues/8856
        context.visibilityOptions = {
          [pf1.const.messageMode.public]: "CHAT.MODES.public",
          [pf1.const.messageMode.gm]: "CHAT.MODES.gm",
          [pf1.const.messageMode.blind]: "CHAT.MODES.blind",
          [pf1.const.messageMode.self]: "CHAT.MODES.self",
        };
        // Disallow self roll for non-GMs.
        if (!game.user.isGM) delete context.visibilityOptions[pf1.const.messageMode.self];
        break;
      case "summary":
        context.useBackgroundSkills = this.#useBackgroundSkills;
        break;
      case "abilities":
        context.abilityScore = this.levelUp.abilityScore;
        // Next ability score
        context.abilityScore.next = this._getNextAbilityScoreLandmark();
        break;
      case "fcb":
        this._prepareFCBPart(context);
        break;
    }

    return context;
  }

  _prepareFCBPart(context) {
    const fcb = this.levelUp.fcb;
    fcb.hp = context.item.system.fc?.hp?.value || 0;
    fcb.skill = context.item.system.fc?.skill?.value || 0;
    fcb.alt = context.item.system.fc?.alt?.value || 0;
  }

  /**
   * @override
   * @hidden
   */
  _onChangeForm(config, event) {
    super._onChangeForm(config, event);

    // Refresh parts
    const parts = [];

    // Assume adjusting certain bits means they're chosen, too
    switch (event.target.name) {
      case "health.manual":
        this.levelUp.health.type = "manual";
        break;
      case "fcb.notes":
        this.levelUp.fcb.choice = "alt";
        break;
    }

    // Refresh also part that was edited
    const partId = event.target.closest("[data-application-part]")?.dataset.applicationPart;
    if (partId) {
      parts.push(partId);
      this._adjustPartConfig(partId);
    }

    this.render({ parts });
  }

  /**
   * Perform modifications for specific part
   *
   * @param {keyof typeof this.constructor.PARTS} partId
   */
  _adjustPartConfig(partId) {
    switch (partId) {
      case "health":
        this._setHealth();
        break;
      case "fcb":
        // FCB affects multiple parts
        this._setHealth();
        this._setSkills();
        break;
    }
  }

  /**
   * Set current health value and any bonuses to it
   *
   * @internal
   */
  _setHealth() {
    const config = this.levelUp;
    const health = config.health;

    const hpOptions = this.#HP_CONFIG.getClassHD(this.item);

    health.rate = Math.round(hpOptions.rate * 100);

    health.value = health.delta;
    switch (health.type) {
      case "manual":
        // Raw includes constitution mod and such
        health.value = health.raw + health.manual;
        break;
      case "auto":
        health.value = health.raw;
        break;
      case "roll":
        health.value = health.raw;
        break;
    }

    // Apply FCB
    health.bonus = 0;
    if (config.fcb.choice === "hp") {
      health.value += 1;
      health.bonus += 1;
    }

    // Apply abl mod
    // result.health.value += result.health.ability.mod;
  }

  /**
   * Set skills ranks.
   *
   * @internal
   */
  _setSkills() {
    const config = this.levelUp;
    const skills = config.skills;

    skills.delta.ranks = skills.delta.adv;
    // Apply FCB
    if (config.fcb.choice === "skill") {
      skills.delta.ranks += 1;
    }
  }

  /**
   * Sync visible data to internal handling.
   *
   * @private
   * @this {LevelUpForm}
   * @param {Event} event
   * @param {HTMLFormElement} form
   * @param {FormDataExtended} formData
   */
  static async _onFormUpdate(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    const mhp = this.levelUp.health.manual;

    foundry.utils.mergeObject(this.levelUp, formData);

    if (mhp !== this.levelUp.health.manual) {
      this._setHealth();
    }
  }

  /**
   * @override
   * @hidden
   */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    // Always re-render summary
    if (options.parts) options.parts.push("summary");

    return options;
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    // Update state of commit button here instead of re-rendering the footer
    this.window.content.querySelector("footer button[data-action='commit']").disabled = !context.ready;
  }

  /**
   * Determine if this level-up is finalized.
   *
   * @returns {boolean}
   */
  get isReady() {
    if (!this.levelUp.health.type) return false;
    return this.levelUp.abilityScore.available === 0;
  }

  /**
   * Get level at which next ability score is gained.
   *
   * @internal
   * @returns {number | null}
   */
  _getNextAbilityScoreLandmark() {
    // Progression table
    const table = this.levelUp.isMythic ? pf1.config.tierAbilityScores : pf1.config.levelAbilityScores;

    // HD or tier
    const hdt = this.levelUp.isMythic ? this.levelUp.level.tier.total : this.levelUp.level.hd.total;

    const current = table[hdt] ?? 0;
    if (current > 0) return null;

    // Next ability score
    const gains = Object.keys(table)
      .map(Number)
      .find((level) => level > hdt);

    return gains;
  }

  /**
   * Default health selection if auto health is not used.
   *
   * @internal
   * @returns {string}
   */
  _getDefaultHealthOption() {
    if (this.levelUp.isMythic) return "static";
    if (this.levelUp.level.hd.delta === 0) return "none";
    if (this.levelUp.health.auto) return "auto";
    if (this.levelUp.health.maximized.left > 0) return "max";
    return "roll";
  }

  /**
   * Default hit points.
   *
   * @hidden
   * @internal
   * @returns {number}
   */
  _getDefaultHitPoints() {
    const hdGain = this.levelUp.level.hd.delta;
    return hdGain * Math.ceil(1 + (this.item.system.hd - 1) / 2);
  }

  /**
   * @hidden
   * @internal
   */
  _initHealth() {
    const actorHpConf = this.#HP_CONFIG.getActorConfig(this.item.actor);
    const clsConf = this.#HP_CONFIG.getClassHD(this.item);
    const { auto, rate } = clsConf;

    this.levelUp.health.auto = auto;
    this.levelUp.health.manual ??= this._getDefaultHitPoints();
    this.levelUp.health.hitDie = this.item.system.hd || 8;

    const { new: newHD, old: oldHD } = this.levelUp.level.hd;
    const { max: maxLimit, current: curMaxed } = this.levelUp.health.maximized;

    let delta;
    if (this.levelUp.isMythic) {
      delta = this.item.system.hd;
    }
    // Maximized available and class allows it
    else if (newHD <= maxLimit && clsConf.maximized) {
      // BUG: Does not work with multiple HD gained
      delta = this.levelUp.health.hitDie;
    }
    // Calculate auto health
    else if (auto) {
      const round = { up: Math.ceil, nearest: Math.round, down: Math.floor }[this.#HP_CONFIG.rounding];
      const dieHealth = 1 + (this.item.system.hd - 1) * rate;

      // BUG: This may fail with multiclassing
      // Continuous
      if (actorHpConf.continuous) {
        const oldHP = round((oldHD - curMaxed) * dieHealth);
        const newHP = round((newHD - curMaxed) * dieHealth);
        delta = newHP - oldHP;
      }
      // Discrete
      else {
        delta = round(dieHealth);
      }
    }
    // Manual health
    else {
      delta = this.levelUp.health.manual;
    }

    this.levelUp.health.delta = delta;

    // Con mod
    const hpAbl = this._simulacra.system.attributes?.hpAbility;
    this.levelUp.health.ability = {
      key: hpAbl,
      mod: this._simulacra.system.abilities[hpAbl]?.mod ?? 0,
      label: pf1.config.abilities[hpAbl],
    };
  }

  /**
   * @param {number} level
   * @returns {LevelData}
   */
  getLevelData(level) {
    const tempActor = this._simulacra;
    const cls = this._mold;
    cls.updateSource({ "system.level": level });
    tempActor.reset();

    const isMindless = tempActor.system.mindless ?? false;

    // Rank counting
    let advSkillRanks = 0;
    let bgSkillRanks = 0;

    const intMod = isMindless ? 0 : (tempActor.system.abilities?.int?.mod ?? 0);

    const classes = tempActor.itemTypes.class.filter((cls) => cls.subType !== "mythic");
    for (const cls of classes) {
      const hd = cls.system.hitDice;
      if (hd === 0) continue;

      const perLevel = cls.system.skillsPerLevel || 0;

      if (perLevel > 0) advSkillRanks += Math.max(1, perLevel + intMod) * hd;

      // Background skills
      if (this.#useBackgroundSkills && pf1.config.backgroundSkillClasses.has(cls.subType)) {
        const bgRanks = hd * pf1.config.backgroundSkillsPerLevel;
        if (bgRanks > 0) bgSkillRanks += bgRanks;
      }
    }

    if (tempActor.system.details?.bonusSkillRankFormula) {
      const rollData = tempActor.getRollData();
      const roll = Roll.defaultImplementation.safeRollSync(tempActor.system.details.bonusSkillRankFormula, rollData);
      if (roll.err) console.error(`An error occurred in the Bonus Skill Rank formula of actor ${tempActor.name}.`);
      advSkillRanks += roll.total || 0;
    }

    advSkillRanks += tempActor.system.details?.skills?.bonus || 0;

    const feats = tempActor.getFeatCount().max;

    return {
      skills: { value: advSkillRanks, bg: bgSkillRanks },
      feats,
      hd: cls.system.hitDice,
      totalHD: tempActor.system.attributes.hd.total,
      mythicTier: cls.system.mythicTier,
      totalMythicTier: tempActor.system.details.mythicTier,
      hp: tempActor.system.attributes.hp.max,
      bab: cls.system.babBase,
      fort: cls.system.savingThrows?.fort?.base || 0,
      ref: cls.system.savingThrows?.ref?.base || 0,
      will: cls.system.savingThrows?.will?.base || 0,
    };
  }

  /**
   * @todo Add better logic for determining this <26-01-22, Furyspark>
   *
   * @returns {boolean} Whether this form's associated class is a favoured class.
   */
  isFavouredClass() {
    return pf1.config.favoredClassTypes.has(this.item.subType);
  }

  /**
   * Open Item Sheet
   *
   * @private
   * @this {LevelUpForm}
   * @param {PointerEvent} event
   * @param {HTMLElement} button
   */
  static async _openItemSheet(event, button) {
    const uuid = button.dataset.itemUuid;
    const item = await fromUuid(uuid);

    item.sheet.render(true, { focus: true });
  }

  /**
   * Adjust Ability Score
   *
   * @private
   * @this {LevelUpForm}
   * @param {PointerEvent} event
   * @param {HTMLElement} button
   */
  static _onClickAbilityScoreOperator(event, button) {
    const { operator, key: ablKey } = button.dataset;

    // Determine how to adjust ability score
    const add = this._adjustAbilityScore(ablKey, operator);
    // Determine by how much
    const value = this._adjustAbilityScoreValue(ablKey, add);

    const abilities = this.levelUp.abilityScore;
    const upgrades = abilities.upgrades[ablKey];

    const cost = this._adjustAbilityScoreCost(ablKey, value);

    upgrades.value += value;
    upgrades.added += cost;
    abilities.used += cost;

    this._simulacra.updateSource({ system: { abilities: { [ablKey]: { value: upgrades.value } } } });

    // Cross-pollinate new data
    foundry.utils.mergeObject(upgrades, this._simulacra.system.abilities[ablKey]);

    this._regenerateDeltas(); // Re-initialize values in case the ability scores alter things

    this.render({ parts: ["abilities"] });
  }

  /**
   * @internal
   * @param {string} key - Ability score key
   * @param {string} op - Operator clicked
   * @returns {-1 | 0 | 1} - Direction of adjustment
   */
  _adjustAbilityScore(key, op = null) {
    switch (op) {
      case "add":
        return 1;
      default:
        return 0;
      case "subtract":
        return -1;
    }
  }

  /**
   * Determine actual ability score adjustment value.
   *
   * By default 1 for normal level-ups, 2 for mythic tiers.
   *
   * Uses {@link pf1.config.levelAbilityScoreMult} and {@link pf1.config.tierAbilityScoreMult} as multipliers.
   *
   * @param {string} key
   * @param {number} value
   * @returns {number}
   */
  _adjustAbilityScoreValue(key, value) {
    return value * (this.levelUp.isMythic ? pf1.config.tierAbilityScoreMult : pf1.config.levelAbilityScoreMult);
  }

  /**
   * Return cost of the adjustment.
   *
   * For homebrew support.
   *
   * @param {string} key
   * @param {number} value
   * @returns {number}
   */
  _adjustAbilityScoreCost(key, value) {
    return value;
  }

  /**
   * @hidden
   * @internal
   */
  _initChoices() {
    this._initFCBChoices();
    this._initHPChoices();
  }

  /**
   * @hidden
   * @internal
   */
  _initFCBChoices() {
    const cfg = this.levelUp;

    cfg.fcb.available = this.levelUp.level.hd.delta > 0 ? this.isFavouredClass() : false;
    cfg.fcb.unavailable = !cfg.fcb.available;

    if (!cfg.fcb.available) return;

    // Pre-select highest FCB
    const { hp, skill, alt } = this.item.system.fc;
    const fcb = [
      { id: "hp", value: hp?.value || 0 },
      { id: "skill", value: skill?.value || 0 },
      { id: "alt", value: alt?.value || 0 },
    ].sort((a, b) => b.value - a.value);

    const highest = fcb[0];
    if (highest.value > 0) this.levelUp.fcb.choice = highest.id;
  }

  /**
   * @hidden
   * @internal
   */
  _initHPChoices() {
    this.levelUp.health.type = this._getDefaultHealthOption();

    if (this.levelUp.isMythic) return;

    if (this.levelUp.level.hd.delta === 0) return;

    // Maximize auto health, too.
    if (this.levelUp.health.maximized > 0) {
      this.levelUp.health.delta = this.levelUp.health.hitDie;
      this.levelUp.health.type = "max";
    }
  }

  /**
   * Determine maximized HD gain
   */
  _getMaximizedHealth() {
    const maxLimit = this.#HP_CONFIG.maximized;

    this.levelUp.health.maximized = {
      left: 0,
      value: 0,
      max: maxLimit,
      current: 0,
    };

    const clsConf = this.#HP_CONFIG.getClassHD(this.item);
    if (!clsConf.maximized) return;
    if (maxLimit === 0) return;

    // Figure out how many maximized levels are left and how many of them are applied to current class
    let maximized = 0,
      current = 0,
      left = maxLimit;

    const allClasses = this.actor.itemTypes.class.sort((a, b) => a.sort - b.sort);
    const clsGroups = Actor.implementation._getCategorizedClasses(allClasses);

    const hdGain = this.levelUp.level.hd.delta;

    classGroupLoop: for (const group of clsGroups) {
      for (const cls of group) {
        if (!this.#HP_CONFIG.getClassHD(cls).maximized) continue;
        const hd = cls.system.hitDice;
        if (cls === this.item) {
          current += Math.min(left, hdGain);
        }
        left -= hd;
        maximized += hd;
        if (left <= 0) break classGroupLoop;
      }
    }

    this.levelUp.health.maximized = {
      left: Math.max(0, left),
      value: Math.min(maxLimit, maximized),
      max: maxLimit,
      current,
    };
  }

  /**
   * Get effective health roll formula.
   *
   * @hidden
   * @internal
   * @param {string} type
   * @returns {string}
   */
  _getHealthFormula(type) {
    const dieSize = this.item.system.hd;
    switch (type) {
      case "static":
        return String(dieSize);
      default:
        return `1d${dieSize}`;
    }
  }

  /**
   * Spoof roll, for maximized, auto and manual health.
   *
   * @hidden
   * @internal
   * @param {Roll} roll
   * @param {number} value
   * @returns {Roll}
   */
  _spoofHealthRoll(roll, value) {
    const data = roll.toJSON();
    data.total = value;
    data.terms[0].results[0].result = value;
    return Roll.defaultImplementation.fromData(data);
  }

  /**
   * Generate roll instance for the health gain.
   *
   * @hidden
   * @internal
   * @param {string} type
   * @param {string} formula
   * @returns {Promise<pf1.dice.RollPF>}
   */
  async _getHealthRoll(type, formula) {
    const roll = await Roll.defaultImplementation.safeRoll(formula);
    switch (type) {
      case "auto":
      case "max":
        return this._spoofHealthRoll(roll, this.levelUp.health.delta);
      case "manual":
        return this._spoofHealthRoll(roll, this.levelUp.health.manual);
      case "none":
        return null;
      default:
        return roll;
    }
  }

  /**
   * Commit level-up
   *
   * @hidden
   * @internal
   * @this {LevelUpForm}
   * @param {SubmitEvent} event
   */
  static async _onCommit(event) {
    this._disableSheet();

    const cfg = this.levelUp;
    const itemData = this.item.toObject().system;
    const updateData = {};

    const newLevel = itemData.level + 1;
    const cardData = {
      isMythic: this.levelUp.isMythic,
      level: {
        previous: itemData.level,
        new: newLevel,
      },
      newFeatures: this.levelUp.associations,
      noHDGain: this.levelUp.level.hd.delta === 0,
      hp: {},
    };

    const formula = this._getHealthFormula(cfg.health.type);
    const roll = await this._getHealthRoll(cfg.health.type, formula);

    const labels = {
      manual: "PF1.LevelUp.Chat.Health.Manual",
      roll: "PF1.LevelUp.Chat.Health.Roll",
      max: "PF1.LevelUp.Chat.Health.Auto",
      auto: "PF1.LevelUp.Chat.Health.Auto",
      static: "PF1.LevelUp.Chat.Health.Static",
    };

    cardData.hp = {
      label: labels[cfg.health.type],
      roll,
      add: roll?.toAnchor({ classes: ["inline-dsn-hidden"] }).outerHTML,
    };

    if (roll) {
      const hpValue = roll.total || 0;
      updateData.hp = (itemData.hp || 0) + hpValue;
    }

    // Apply FCB
    const fcbKey = cfg.fcb.choice;
    if (fcbKey) {
      const value = itemData.fc?.[fcbKey]?.value ?? 0;
      foundry.utils.setProperty(updateData, `fc.${fcbKey}.value`, value + 1);

      cardData.fc = {
        type: fcbKey,
        label: fcbKey === "none" ? "PF1.None" : `PF1.FavouredClass.${fcbKey}.one`,
        icon: pf1.config.favouredClassBonusIcons[fcbKey],
      };
    }

    if (fcbKey === "alt" && cfg.fcb.notes?.length && !itemData.fc?.alt?.notes) {
      foundry.utils.setProperty(updateData, "fc.alt.notes", cfg.fcb.notes);
    }

    // Gather information
    const oldFeatCount = this.actor.getFeatCount();

    const itemUpdates = [],
      newItems = [];

    // Apply ability score changes
    const ablUpdate = this._updateAbilityScore();
    if (ablUpdate) {
      if (ablUpdate.update) itemUpdates.push(ablUpdate.itemData);
      else newItems.push(ablUpdate.itemData);

      const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format;

      cardData.ability = {};
      for (const [key, { added }] of Object.entries(this.levelUp.abilityScore.upgrades)) {
        if (added === 0) continue;
        cardData.ability[key] = {
          value: added,
          formatted: formatter(added),
          label: pf1.config.abilities[key],
        };
      }
    }

    updateData.level = newLevel;
    let cls = this.item;
    // Update existing class item
    if (cls.actor && cls.id) {
      itemUpdates.unshift({ system: updateData, _id: cls.id });
    }
    // Create new class item
    else {
      cls.updateSource({ system: updateData });
      newItems.unshift(cls.toObject());
    }

    const operations = [];

    // Add items
    if (newItems.length > 0) {
      operations.push({
        action: "create",
        documentName: "Item",
        data: newItems,
        parent: this.actor,
        render: itemUpdates.length === 0,
      });
    }

    if (itemUpdates.length > 0) {
      operations.push({
        action: "update",
        documentName: "Item",
        updates: itemUpdates,
        parent: this.actor,
      });
    }

    const result = await foundry.documents.modifyBatch(operations);
    if (newItems.length > 0) {
      cls = result[0].find((i) => i.type === "class");
      if (cls) this.item = cls;
    }

    // Prepare remaining chat card info

    // Add extra info (new feats, skill ranks, etc.)
    const ex = {};
    cardData.extra = ex;

    // Show new feat count
    const featCount = this.actor.getFeatCount();
    featCount.new = Math.max(0, featCount.max - oldFeatCount.max);
    ex.feats = featCount;
    ex.enabled = featCount.new > 0;

    // Create chat message
    await this.createChatMessage(cardData);

    // Resolve promise and close interface
    this.#resolvers.resolve(cls);
    this.close();
  }

  /**
   * Skip wizard
   *
   * @hidden
   * @internal
   * @this {LevelUpForm}
   * @param {PointerEvent} event
   */
  static async _onSkip(event) {
    event.preventDefault();

    this._disableSheet();

    const updateData = { system: { level: this.levelUp.level.new } };

    const cls = this.item;

    // Old class
    if (cls.id && cls.actor === this.actor) {
      await cls.update(updateData);

      // Open class sheet for manual adjustment
      cls.sheet.render(true, { focus: true });
    }
    // New class item
    else {
      cls.updateSource(updateData);
      await Item.implementation.create(cls.toObject(), { parent: this.actor, renderSheet: true });
    }

    this.#resolvers.resolve(null);
    this.close();
  }

  /**
   * Disable all buttons and inputs and set progress indicator
   */
  _disableSheet() {
    const form = this.window.content;
    form.classList.add("saving");

    for (const button of form.querySelectorAll("button,input,select,a")) {
      button.disabled = true;
      button.inert = true;
    }
  }

  /**
   * @internal
   * @returns {object | void}
   */
  _updateAbilityScore() {
    // No ability score upgrades this level
    if (!this.levelUp.abilityScore.upgrades) return;

    const choices = {};
    for (const [key, { added }] of Object.entries(this.levelUp.abilityScore.upgrades)) {
      if (added === 0) continue;
      choices[key] = added;
    }

    if (Object.keys(choices).length === 0) return;

    const item = this.actor.itemTypes.feat.find((o) => o.getFlag("pf1-next", "levelUp") === true);

    // If a level up ability score feature already exists, update it
    if (item) {
      const changes = {};
      const oldIds = new Set(item.changes?.keys());

      for (const [target, value] of Object.entries(choices)) {
        const change = item.changes.find((o) => o.target === target);

        // Update previous change
        if (change && /^\d+$/.test(change.formula)) {
          const prevValue = parseInt(change.formula);
          changes[change.id] = { formula: String(prevValue + value) };
        }
        // Add new change
        else {
          const change = new pf1.models.components.Change({
            target,
            formula: String(value),
            type: "untypedPerm",
          }).toObject();

          change._id = pf1.utils.internal.getUniqueId(item, undefined, oldIds);

          changes[change._id] = change;
        }
      }

      return { itemData: { system: { changes: { ...changes } }, _id: item.id }, update: true };
    }
    // Add level up ability score feature if it doesn't exist yet
    else {
      let itemData = pf1.config.levelAbilityScoreFeature;

      const changes = {};
      for (const [target, formula] of Object.entries(choices)) {
        const id = pf1.utils.internal.getUniqueId(changes);

        changes[id] = new pf1.models.components.Change({
          target,
          formula: String(formula),
          type: "untypedPerm",
        }).toObject();
      }

      itemData = foundry.utils.mergeObject(
        itemData,
        {
          system: { changes },
          flags: {
            [PF1CONST.SYSTEM_ID]: {
              levelUp: true,
            },
          },
        },
        { inplace: false },
      );

      return { itemData, update: false };
    }
  }

  /**
   * @internal
   * @param {object} cardData
   * @returns {ReturnType<typeof pf1.documents.ChatMessagePF.create>}
   */
  async createChatMessage(cardData) {
    const templateData = {
      ...cardData,
      config: pf1.config,
      item: this.item,
      actor: this.actor,
    };

    const rolls = cardData.hp?.roll ? [cardData.hp.roll] : [];

    const messageData = {
      content: await foundry.applications.handlebars.renderTemplate(
        "systems/pf1-next/templates/chat/level-up.hbs",
        templateData,
      ),
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      speaker: ChatMessage.getSpeaker({ actor: this.actor, token: this.#token }),
      rolls,
      system: {
        subject: { class: "levelUp" },
      },
    };

    let msgMode = this.levelUp.visibility || game.settings.get("core", "messageMode");
    // Prevent self message from non-GMs.
    if (!game.user.isGM && msgMode === pf1.const.messageMode.self) msgMode = pf1.const.messageMode.gm;

    // Prevent IC message mode
    if (msgMode === pf1.const.messageMode.ic)
      msgMode = pf1.const.messageMode.public;

    ChatMessage.applyMode(messageData, msgMode);
    return ChatMessage.create(messageData);
  }
}
