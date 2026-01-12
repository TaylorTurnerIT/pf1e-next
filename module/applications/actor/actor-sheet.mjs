import { RollPF } from "@dice/roll.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Extend the basic ActorSheet class to do all the PF things!
 * This sheet is an Abstract layer which is not used.
 */
export class ActorSheetPF extends foundry.appv1.sheets.ActorSheet {
  /** @hidden */
  static _warnedAppV1 = true; // TODO: We know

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
   * Whether the skills are currently locked.
   *
   * @internal
   * @type {boolean}
   */
  _skillsLocked = true;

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

  #ACTIONS;

  /**
   * Which fields to track edits for
   *
   * @hidden
   * @internal
   */
  static EDIT_TRACKING = ["system.details.biography.value", "system.details.notes.value"];

  /**
   * @hidden
   * @param {...any} args
   */
  constructor(...args) {
    super(...args);

    this._initializeActions();
  }

  /**
   * @internal
   * @hidden
   * @todo Remove with AppV2 conversion
   */
  _initializeActions() {
    const actions = {};

    for (const cls of this.constructor.inheritanceChain()) {
      if (!Object.hasOwn(cls, "ACTIONS")) continue;

      for (const [key, value] of Object.entries(cls.ACTIONS)) {
        if (!value) throw new Error(`Action missing handler: ${key}`);
        actions[key] = value;
      }
    }

    this.#ACTIONS = actions;
  }

  /**
   * @hidden
   * @todo Remove with AppV2 conversion
   */
  static BASE_APPLICATION = this;

  /**
   * Copy of AppV2 function
   *
   * @hidden
   * @internal
   * @todo Remove with AppV2 conversion
   */
  static *inheritanceChain() {
    // eslint-disable-next-line unicorn/no-this-assignment
    let cls = this;
    while (cls) {
      yield cls;
      if (cls === this.BASE_APPLICATION) return;
      cls = Reflect.getPrototypeOf(cls);
    }
  }

  /** @hidden */
  static get defaultOptions() {
    const options = super.defaultOptions;
    return {
      ...options,
      classes: [...options.classes, "pf1", "actor"],
      scrollY: [
        ".combat-attacks",
        ".item-groups-list",
        ".skills-list",
        ".traits",
        ".actor-notes",
        ".editor-content[data-edit='system.details.biography.value']",
      ],
      dragDrop: [
        { dragSelector: ".item[data-item-id]" },
        { dragSelector: ".currency .denomination" },
        { dragSelector: "li.skill[data-skill]" },
        { dragSelector: ".saving-throw[data-save]" },
        { dragSelector: ".attribute[data-attribute]" },
        { dragSelector: ".attribute.attack[data-attribute]" },
        { dragSelector: "li.generic-defenses[data-drag]" },
        { dragSelector: ".ability-scores .ability[data-ability]" },
        { dragSelector: ".spellcasting-concentration[data-drag]" },
        { dragSelector: ".spellcasting-cl" },
      ],
      tabs: [
        {
          navSelector: "nav.tabs[data-group='primary']",
          contentSelector: "section.primary-body",
          initial: "summary",
          group: "primary",
        },
        {
          navSelector: "nav.tabs[data-group='skillset']",
          contentSelector: "section.skillset-body",
          initial: "adventure",
          group: "skills",
        },
        {
          navSelector: "nav.tabs[data-group='spellbooks']",
          contentSelector: "section.spellbooks-body",
          initial: "primary",
          group: "spellbooks",
        },
      ],
    };
  }

  /**
   * Temporary action mapping until AppV2 conversion.
   *
   * @internal
   * @hidden
   * @experimental
   */
  static ACTIONS = {
    __proto__: null, // Evict JS prototype inheritance

    // Sheet
    toggleFilter: this._onToggleFilter,
    toggleItemSummary: this._onItemSummary,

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
    editItem: this._onEditItem,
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

    toggleLock: this._onToggleSkillLock,

    // Conditions
    toggleCondition: this._onToggleCondition,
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
  };

  get currentPrimaryTab() {
    return this._tabs.find((t) => t.group === "primary")?.active || null;
  }

  get currentSpellbookKey() {
    return this._tabs.find((t) => t.group === "spellbooks")?.active || "primary";
  }

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   */
  async close(options) {
    for (const sf of Object.values(this.#searchFilters)) sf.unbind();
    this.#searchFilters = {};

    this.#controller?.abort();

    return super.close(options);
  }

  /**
   * @hidden
   * @override
   */
  async getData() {
    const isOwner = this.actor.isOwner;

    const isMetricDist = pf1.settings.distance.metric;

    const context = {
      actor: this.actor,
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
      race: this.actor.race?.toObject(),
      usesAnySpellbook: Object.values(this.actor.system.spells).some((book) => book.inUse),
      sourceData: {},
      skillsLocked: this._skillsLocked,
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
    };

    if (context.usesAnySpellbook) {
      context.choices.casterProgression = Object.fromEntries(
        Object.entries(pf1.config.caster.progression).map(([key, data]) => [key, data.label])
      );
      context.choices.casterPreparation = Object.fromEntries(
        Object.entries(pf1.config.caster.type).map(([key, data]) => [key, data.label])
      );
    }

    for (const items of Object.values(context.itemTypes)) {
      items.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    }

    const rollData = this.actor.getRollData();
    context.rollData = rollData;
    context.system = this.actor.system;
    context.source = this.actor._source.system;

    context.inCharacterGeneration = this.inCharacterGeneration;

    context.hasProficiencies = context.isCharacter || pf1.settings.npcProficiencies;

    // BAB iteratives
    if (!context.unchainedActions) {
      const bab = context.rollData.attributes?.bab?.total;
      if (bab > 0) {
        const numAttacks = 1 + RollPF.safeRollSync(pf1.config.iterativeExtraAttacks, { bab }).total || 0;
        const iters = Array.fromRange(numAttacks).map(
          (attackCount) => bab + RollPF.safeRollSync(pf1.config.iterativeAttackModifier, { attackCount }).total
        );
        context.iteratives = `+${iters.join(" / +")}`;
      }
    }

    // Currency
    context.currency = pf1.utils.currency.types();
    for (const [cid, cdata] of Object.entries(context.currency)) {
      cdata.value = this.actor.system.currency?.[cid];
      cdata.alt = this.actor.system.altCurrency?.[cid];
      context.hasCurrency ||= cdata.value > 0;
      context.hasAltCurrency ||= cdata.alt > 0;
    }

    // Enrich descriptions
    const enrichHTMLOptions = {
      secrets: isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };
    const bio = context.system.details?.biography?.value;
    const pBio = bio ? CONFIG.ux.TextEditor.enrichHTML(bio, enrichHTMLOptions) : Promise.resolve();
    pBio.then((html) => {
      context.biographyHTML = html;
    });
    const notes = context.system.details?.notes?.value;
    const pNotes = notes ? CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions) : Promise.resolve();
    pNotes.then((html) => {
      context.notesHTML = html;
    });
    await Promise.all([pBio, pNotes]);

    // The Actor and its Items
    context.token = this.token;

    context.items = this.actor.items
      .map((item) => this._prepareItem(item))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));

    context.labels = this.actor.getLabels();
    context.filters = this._filters;

    context.labels.currency = `PF1.Currency.Inline.${pf1.config.currency.standard}`;

    // Generic melee and ranged attack bonuses, only present for sheet.
    {
      const attributes = context.system.attributes,
        /** @type {Record<string, AbilityScoreData>} */
        abilities = context.system.abilities,
        sizeModifier = Object.values(pf1.config.sizeMods)[context.system.traits.size.value],
        baseBonus = attributes.attack.shared + attributes.attack.general + sizeModifier,
        meleeAbility = abilities[attributes.attack.meleeAbility]?.mod ?? 0,
        rangedAbility = abilities[attributes.attack.rangedAbility]?.mod ?? 0;

      context.genericAttacks = {
        melee: {
          ability: attributes.attack.meleeAbility,
          abilityMod: meleeAbility,
          modifier: baseBonus + attributes.attack.melee + meleeAbility,
        },
        ranged: {
          ability: attributes.attack.rangedAbility,
          abilityMod: rangedAbility,
          modifier: baseBonus + attributes.attack.ranged + rangedAbility,
        },
      };
    }

    // Add inventory value
    {
      const cpValue = this.calculateTotalItemValue({ inLowestDenomination: true, recursive: true });
      const totalValue = pf1.utils.currency.uniform(cpValue);
      const inlineTotalValue = Object.entries(totalValue).map(([key, value]) =>
        game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
      );
      context.labels.totalValue = game.i18n.format("PF1.TotalItemValue", {
        currencies: pf1.utils.i18n.join(inlineTotalValue),
      });
    }

    // Ability Scores
    context.abilities = foundry.utils.deepClone(context.system.abilities);
    for (const [a, abl] of Object.entries(context.abilities)) {
      abl.label = pf1.config.abilities[a];
      abl.enabled = !this.actor.changeFlags.has(`noAblScore.${a}`);
      abl.totalLabel = abl.enabled ? abl.total : "—";
    }

    // Armor Class
    context.ac = foundry.utils.deepClone(context.system.attributes.ac);
    for (const [key, ac] of Object.entries(context.ac)) {
      ac.label = pf1.config.ac[key];
    }

    // Saving Throws
    context.saves = foundry.utils.deepClone(context.system.attributes.savingThrows);
    for (const [a, savingThrow] of Object.entries(context.saves)) {
      savingThrow.label = pf1.config.savingThrows[a]?.label;
    }

    // Update skill labels
    context.skills = foundry.utils.deepClone(context.system.skills);
    for (const [skillId, skill] of Object.entries(context.skills)) {
      const sklConfig = pf1.config.skills[skillId];

      skill.key = skillId;
      skill.path = skillId;
      skill.skillId = skillId;
      skill.label = sklConfig?.label || skill.name || skillId;
      skill.arbitrary = sklConfig?.subskills ?? false;
      skill.compendiumEntry = sklConfig?.journal || skill.journal || null;
      skill.untrained = skill.rt === true && !(skill.rank > 0);

      if (skill.subSkills != null) {
        for (const [subSkillId, subSkill] of Object.entries(skill.subSkills)) {
          subSkill.key = `${skillId}.${subSkillId}`;
          subSkill.path = `${skillId}.subSkills.${subSkillId}`;
          subSkill.skillId = skillId;
          subSkill.subSkillId = subSkillId;
          subSkill.label ||= subSkill.name;
          subSkill.compendiumEntry = subSkill.journal || null;
          subSkill.untrained = subSkill.rt === true && !(subSkill.rank > 0);
          subSkill.custom = true; // All subskills are custom
        }
      }
    }

    // Feat count
    {
      const feats = this.actor.getFeatCount();
      // Additional values
      feats.bonus = feats.formula + feats.changes;
      feats.issues = 0;
      if (feats.missing > 0 || feats.excess) feats.issues += 1;
      if (feats.disabled > 0) feats.issues += 1;
      context.featCount = feats;
    }

    // Update traits
    context.labels.senses = this._prepareSenseLabels();
    context.labels.anySenses = !foundry.utils.isEmpty(context.labels.senses);
    context.traits = {
      dr: pf1.utils.internal.parseResistances(this.actor.system.traits?.dr, "dr"),
      eres: pf1.utils.internal.parseResistances(this.actor.system.traits?.eres, "eres"),
    };

    const traitKeys = [
      "di",
      "dv",
      "ci",
      "armorProf",
      "languages",
      "weaponGroups",
      "weaponProf",
      "creatureTypes",
      "creatureSubtypes",
    ];

    for (const key of traitKeys) {
      /** @type {pf1.documents.components.Trait} */
      const trait = context.system.traits[key];
      if (!trait || trait.empty) {
        context.traits[key] = { cssClass: "inactive" };
        continue;
      }

      context.traits[key] = trait.clone({ sheet: true });
    }

    // Prepare owned items
    this._prepareItems(context);

    // Compute encumbrance
    context.encumbrance = this._prepareEncumbrance();

    // Prepare skillsets
    this._prepareSkillsets(context);

    this._prepareSkills(context);

    // Fetch the game settings relevant to sheet rendering.
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get("pf1", "healthConfig");
    context.healthConfig = hpConfig.getActorConfig(this.actor);
    context.useWoundsAndVigor = context.healthConfig.rules.useWoundsAndVigor;

    // Determine hidden elements
    this._prepareHiddenElements();
    context.hiddenElems = this._hiddenElems;

    // Create a table of magic items, only for GM
    if (game.user.isGM) {
      context.magicItems = {
        identified: [],
        unidentified: [],
      };

      const magicItems = this.actor.items.filter((o) => {
        if (!o.isPhysical) return false;
        if (!o.system.carried) return false;
        if (o.system.quantity === 0) return false;

        const school = o.system.aura?.school;
        const cl = o.system.cl;
        return school?.length > 0 && cl > 0;
      });

      for (const item of magicItems) {
        const itemData = {
          name: item.name,
          unidentifiedName: item.system.unidentified?.name,
          img: item.img,
          id: item.id,
          cl: item.system.cl,
          aura: {
            strength: pf1.config.auraStrengths[item.auraStrength],
            school: pf1.config.spellSchools[item.system.aura?.school] || item.system.aura?.school,
          },
          identifyDC: 15 + item.system.cl,
          identified: item.system.identified === true,
          quantity: item.system.quantity || 0,
        };

        if (itemData.identified) context.magicItems.identified.push(itemData);
        else context.magicItems.unidentified.push(itemData);
      }
    }

    // Prepare (interactive) labels
    if (this.actor.itemTypes.class.length === 0) {
      const dataFilters = `classType=base${this.actor.type === "npc" ? ",npc,racial" : ""}`;
      context.labels.firstClass = game.i18n.format("PF1.Info_FirstClass", {
        browser: `<a data-action="browse" data-category="classes" data-filters="${dataFilters}" data-tooltip="PF1.BrowseClasses"><i class="fa-solid fa-folder-plus"></i> ${game.i18n.localize(
          "PF1.Info_FirstClass_Compendium"
        )}</a>`,
        create: `<i class="fa-solid fa-plus"></i>`,
      });
    }

    // Get conditions that are inherited from items
    const inheritedEffects = this.actor.appliedEffects.filter(
      (ae) => ae.parent instanceof Item && ae.statuses.size > 0
    );
    const condImmunities = this.actor.getConditionImmunities();

    const racial = {};
    if (this.actor.statuses.has("incorporeal")) {
      if (this.actor.system.traits.creatureSubtypes.standard.has("incorporeal"))
        racial.incorporeal = game.i18n.localize("PF1.Race");
    }

    const collator = pf1.utils.i18n.sortCollator;

    context.conditions = pf1.registry.conditions
      .filter((cond) => cond.showInBuffsTab)
      .map((cond) => ({
        id: cond.id,
        img: cond.texture,
        immune: condImmunities.has(cond.id),
        active: this.actor.statuses.has(cond.id),
        items: new Set(inheritedEffects.filter((ae) => ae.statuses.has(cond.id)).map((ae) => ae.parent)),
        get inherited() {
          return this.items.size > 0;
        },
        racial: racial[cond.id],
        label: cond.name,
        compendium: cond.journal,
      }))
      .sort((a, b) => collator.compare(a.label, b.label));

    context._editorState = pf1.applications.utils.restoreEditState(this, context);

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
  _prepareItem(item) {
    const type = item.type;
    const subType = item.subType;

    const result = pf1.utils.deepClone(item.system);
    result.document = item;
    result.system = item.system;
    result.type = type;
    result.id = item.id;
    result.img = item.img;
    result.isActive = item.system.isActive;
    result.isPhysical = item.isPhysical ?? false;
    result.isPhysicalLike = item.system.isQuasiPhysical ?? false;
    result.isSingleUse = item.system.isSingleUse;
    result.isCharged = item.system.isCharged;
    if (result.isCharged) {
      result.hasResource = result.isCharged && !result.isSingleUse;
      result.charges = item.system.charges;
      result.maxCharges = item.system.maxCharges;
      result.noMaxCharges = !Number.isFinite(result.maxCharges);
      result.hasUses = result.maxCharges > 0;
    }

    const defaultAction = item.defaultAction;
    const rollData = defaultAction?.getRollData() ?? item.getRollData();

    result.labels = item.getLabels({ actionId: defaultAction?.id, rollData });
    result.hasAction =
      item.hasAction || item.getScriptCalls("use").length > 0 || item.getScriptCalls("postUse").length > 0;
    if (defaultAction) {
      result.hasAttack = defaultAction.hasAttack;
      result.hasMultiAttack = defaultAction.hasMultiAttack;
      result.hasDamage = defaultAction.hasDamage;
      result.hasRange = defaultAction.hasRange;
      result.hasEffect = defaultAction.hasEffect;
      if (this._canShowRange(item)) {
        result.range = foundry.utils.mergeObject(
          defaultAction?.range ?? {},
          {
            min: defaultAction?.getRange({ type: "min", rollData }),
            max: defaultAction?.getRange({ type: "max", rollData }),
          },
          { inplace: false }
        );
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

      result.usesAmmo = !!defaultAction.ammo?.type;
      if (result.usesAmmo && defaultAction.ammo?.cost > 0) {
        result.ammoRemaining = this.actor.items.get(defaultAction.item.system.ammo?.default)?.system.quantity ?? 0;
      }
    }

    result.sort = item.sort;
    result.showIdentified = item.system.showIdentified !== false;
    result.name = item.name; // Copy name over from item to handle identified state correctly

    result.isEmpty = false;
    if (result.isPhysical) {
      result.quantity ||= 0;
      result.isStack = result.quantity > 1;
      result.destroyed = result.hp?.value <= 0;
      result.isEmpty = result.quantity === 0;
      result.disabled ||= result.destroyed;
    }

    // Some non-physical items simulate broken state
    result.isBroken = item.system.isBroken ?? false;

    result.uncharged = false;
    if (result.isActive && result.isCharged && !result.isSingleUse) {
      // TODO: Do charge test in action selection instead of here
      //const smallestUsage = Math.min(...item.actions.map((a) => a.getChargeCost()));
      //const itemCharges = result.uses?.value != null ? result.uses.value : 1;
      //if (itemCharges < smallestUsage) result.empty = true;
    }

    result.disabled = result.destroyed || result.uncharged || (!result.isActive && !result.isEmpty);

    if (result.isPhysical) {
      // Do not count unequipped physical items as disabled
      if (item.system.activeState === false) result.disabled = false;
    }

    const typeLabelId = `PF1.Subtypes.Item.${type}.${subType}.Single`;
    result.typeLabel = game.i18n.has(typeLabelId) ? game.i18n.localize(typeLabelId) : undefined;

    if (item.type === "class") {
      result.xpUnbound = pf1.config.xpUnboundClasses.has(item.subType);
    }

    return result;
  }

  /**
   * Prepare item section
   *
   * @protected
   * @param {object} section
   */
  _prepareSection(section) {
    section.items ??= [];
  }

  /**
   * @protected
   * @param {object} item - Item render data
   * @param {object} section - Item section
   * @param {object} context - Render context
   */
  _prepareItemForSection(item, section, context) {
    if (section.interface.value) {
      let stack = item.document.getValue({ single: false, recursive: true, sellValue: 1, inLowestDenomination: true });
      // Convert to standard currency
      const { rate } = pf1.utils.currency.types()[this.itemValueDenomination];
      stack /= rate;
      // Apply precision constraints
      let precision = 2;
      if (stack >= 100) precision = 1;
      else if (stack >= 2_000) precision = 0;
      stack = pf1.utils.limitPrecision(stack, precision);

      item.price = {
        value: item.document.getValue({ single: true, recursive: false, sellValue: 1 }),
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

  /**
   * Determine if the item can have its range shown on this sheet.
   *
   * @protected
   * @param {Item} item
   * @returns {boolean}
   */
  _canShowRange(item) {
    return item.type === "attack";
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
            const range = game.i18n.format("PF1.RangeFormat", { distance, units: pf1.config.measureUnitsShort[units] });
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

  /**
   * Insert a spell into the spellbook object when rendering the character sheet
   *
   * @internal
   * @param {object} data - The Actor data being prepared
   * @param {Array} spells - The spell data being prepared
   * @param {string} bookKey - The key of the spellbook being prepared
   * @returns {object} - Spellbook data
   */
  _prepareSpellbook(data, spells, bookKey) {
    /** @type {pf1.models.actor.components.SpellbookModel} */
    const book = this.actor.system.spells?.[bookKey];
    if (!book) return;

    const min = book.hasCantrips ? 0 : 1;
    let max = 9;
    if (book.autoSpellLevelCalculation) {
      const cl = book.cl.autoSpellLevelTotal;

      const castsPerDay = pf1.config.casterProgression.castsPerDay[book.mode]?.[book.casterType]?.[cl - 1];
      // Check against undefined protects against bad CL modifications.
      max = castsPerDay === undefined ? 0 : castsPerDay.length - 1;
    } else {
      if (book.casterType === "low") max = 4;
      else if (book.casterType === "med") max = 6;
    }

    // Reduce spells to the nested spellbook structure
    const spellbook = [];
    for (let level = 0; level < 10; level++) {
      const levelData = book.levels[level];
      if (!levelData) continue; // Not valid spell level for this character

      const valid = levelData.valid && !Number.isNaN(levelData.max);

      spellbook[level] = {
        ...pf1.config.sheetSections.spells.spell,
        id: `level-${level}`,
        level,
        valid,
        usesSlots: true,
        spontaneous: book.spontaneous,
        prepared: book.prepared,
        canPrepare: data.actor.type === "character",
        label: pf1.config.spellLevels[level],
        items: [],
        uses: levelData.value || 0,
        slots: levelData.slots,
        hasIssues: valid && levelData.hasIssues,
        lowAbilityScore: levelData.lowAbilityScore,
        lowLevel: levelData.lowLevel,
        known: levelData.known,
        preparation: levelData.preparation,
        invalidSlots: levelData.invalidSlots,
        mismatchSlots: levelData.mismatchSlots,
        invalidKnown: levelData.invalidKnown,
        mismatchKnown: levelData.mismatchKnown,
        domain: levelData.domain,
        data: levelData,
        isSchool: book.isSchool,
        unlimitedCasts: level === 0 && book.unlimitedCantrips,
      };
    }

    // Add arbitrary level for collecting invalid spells
    const invalidLevelData = {
      id: `level-invalid`,
      level: 99,
      label: game.i18n.localize("PF1.Unknown"),
      valid: false,
      items: [],
    };

    // Sort spells into their respective levels
    for (const spell of spells) {
      const lvl = spell.level ?? min;
      const levelData = spellbook[lvl] ?? invalidLevelData;

      levelData.items.push(spell);
    }

    // Append invalid level if it has anything
    if (invalidLevelData.items.length > 0) spellbook.push(invalidLevelData);

    // Return only levels with something
    return spellbook.filter((levelData) => {
      if (!levelData) return false;
      if (levelData.items.length > 0) return true;
      const { level } = levelData;
      return level <= max && level >= min;
    });
  }

  /**
   * Prepare adventure/background skill distinction if needed.
   *
   * @internal
   * @param {object} context
   */
  _prepareSkillsets(context) {
    const skills = context.skills;

    const sets = {
      all: { skills: {} },
      adventure: { skills: {} },
      background: { skills: {} },
    };

    const collator = pf1.utils.i18n.sortCollator;

    // Sort skills by label
    const keys = Object.keys(skills).sort((a, b) => {
      if (skills[a].custom && !skills[b].custom) return 1;
      if (!skills[a].custom && skills[b].custom) return -1;
      return collator.compare(skills[a].label, skills[b].label);
    });

    for (const skillId of keys) {
      const skl = skills[skillId];
      // Include all but Lore and Artistry in all
      if (!pf1.config.backgroundOnlySkills.has(skillId)) sets.all.skills[skillId] = skl;
      if (skl.background) sets.background.skills[skillId] = skl;
      else sets.adventure.skills[skillId] = skl;
    }

    context.skillsets = sets;
  }

  /**
   * Calculate used and available skill ranks.
   *
   * @internal
   * @param {object} context - HBS context
   */
  _prepareSkills(context) {
    context.useBGSkills = game.settings.get("pf1", "allowBackgroundSkills");

    const abilities = context.system.abilities;

    const isMindless = abilities?.int?.value === null;
    const intMod = isMindless ? 0 : (abilities?.int?.mod ?? 0);

    // Rank counting
    const skillRanks = { allowed: 0, used: 0, bgAllowed: 0, bgUsed: 0, sentToBG: 0 };

    // Count used skill ranks
    for (const skl of Object.values(context.rollData.skills)) {
      if (context.useBGSkills && skl.background) {
        skillRanks.bgUsed += skl.rank;
      } else {
        skillRanks.used += skl.rank;
      }

      for (const subSkl of Object.values(skl.subSkills ?? {})) {
        if (context.useBGSkills && skl.background) {
          skillRanks.bgUsed += subSkl.rank;
        } else {
          skillRanks.used += subSkl.rank;
        }
      }
    }

    // Allowed skill ranks from HD, classes, intelligence, FCB, etc.
    const classes = this.actor.itemTypes.class.filter((cls) => cls.system.subType !== "mythic");

    for (const cls of classes) {
      // Favoured Class Bonus
      if (pf1.config.favoredClassTypes.has(cls.subType)) {
        skillRanks.allowed += cls.system.fc?.skill?.value || 0;
      }

      // Mindless get nothing else
      if (isMindless) continue;

      const hd = cls.system.hitDice;
      if (hd === 0) continue;

      const perLevel = cls.system.skillsPerLevel || 0;

      // Int from HD still applies even if skills per level is zero.
      skillRanks.allowed += Math.max(1, perLevel + intMod) * hd;

      // Background skills
      if (context.useBGSkills && pf1.config.backgroundSkillClasses.has(cls.subType)) {
        const bgranks = hd * pf1.config.backgroundSkillsPerLevel;
        if (bgranks > 0) skillRanks.bgAllowed += bgranks;
      }
    }

    // Calculate from changes
    skillRanks.allowed += this.actor.system.details?.skills?.bonus || 0;

    // Adventure skills transferred to background skills
    if (context.useBGSkills && skillRanks.bgUsed > skillRanks.bgAllowed) {
      skillRanks.sentToBG = skillRanks.bgUsed - skillRanks.bgAllowed;
      skillRanks.allowed -= skillRanks.sentToBG;
      skillRanks.bgAllowed += skillRanks.sentToBG;
    }

    context.skillRanks = skillRanks;
  }

  /* -------------------------------------------- */

  /**
   * Prepare encumbrance data for display
   *
   * @protected
   * @returns {object} - An object describing the character's encumbrance level
   */
  _prepareEncumbrance() {
    /** @type {pf1.models.actor.BaseCharacterModel} */
    const system = this.actor.system;
    const { encumbrance } = system.attributes;
    const carriedWeight = encumbrance.carriedWeight;
    const load = {
      light: encumbrance.levels.light,
      medium: encumbrance.levels.medium,
      heavy: encumbrance.levels.heavy,
    };

    const enc = {
      pct: {
        light: Math.clamp((carriedWeight * 100) / load.light, 0, 99.5),
        medium: Math.clamp(((carriedWeight - load.light) * 100) / (load.medium - load.light), 0, 99.5),
        heavy: Math.clamp(((carriedWeight - load.medium) * 100) / (load.heavy - load.medium), 0, 99.5),
      },
      encumbered: {
        light: encumbrance.level >= pf1.config.encumbranceLevels.medium,
        medium: encumbrance.level >= pf1.config.encumbranceLevels.heavy,
        heavy: encumbrance.carriedWeight >= encumbrance.levels.heavy,
      },
      ...load,
      aboveHead: encumbrance.levels.overhead,
      offGround: encumbrance.levels.carry,
      dragPush: encumbrance.levels.drag,
      value: encumbrance.carriedWeight,
      carryLabel: pf1.settings.weight.metric
        ? game.i18n.format("PF1.CarryLabelKg", { kg: carriedWeight })
        : game.i18n.format("PF1.CarryLabel", { lbs: carriedWeight }),
    };

    return enc;
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers
  /* -------------------------------------------- */

  /**
   * Activate event listeners using the prepared sheet HTML
   *
   * @override
   * @hidden
   * @param {JQuery<HTMLElement>} jq The prepared HTML object ready to be rendered into the DOM
   */
  activateListeners(jq) {
    super.activateListeners(jq);

    this.#resetPending();

    this.#controller?.abort();
    this.#controller = new AbortController();

    const editable = this.isEditable;

    const system = this.actor.system;

    const html = jq[0];

    // Generic listeners
    html.addEventListener("click", this.#onClick.bind(this), { signal: this.#controller.signal });
    html.addEventListener("contextmenu", this.#onContext.bind(this), { signal: this.#controller.signal });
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

    // Action element
    if (target) {
      this._onClickAction(event, target);
    }
    // Otherwise check if the click happened in the app
    else {
      this._onClick(event, event.target);
    }
  }

  /**
   * Handle action button clicks
   *
   * @hidden
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target - Action element
   * @returns {boolean} - true if handler was found, false otherwise.
   * @throws {Error}
   */
  _onClickAction(event, target) {
    const fn = this.#ACTIONS[target.dataset.action];
    if (!fn) {
      throw new Error(`Action not found: ${target.dataset.action}`);
    }

    fn.call(this, event, target);
    return true;
  }

  /**
   * Non-action button clicks
   *
   * @protected
   * @hidden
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
        return false;
      // <span> handler
      case "SPAN":
        // Originally matched span.text-box.value, simplified here
        if ((target.dataset.for || target.hasAttribute("name")) && target.classList.contains("text-box")) {
          // TODO: Remove callback use?
          this._onSpanTextInput(event, target, this._commitSpanTextInputValue.bind(this));
          return true;
        }
    }

    return false;
  }

  /**
   * Context handler
   *
   * @param {PointerEvent} event
   */
  #onContext(event) {
    const target = event.target.closest("[data-context-action]");

    if (this.element[0].contains(target)) {
      if (target.classList.contains("disabled")) return;
      this._onContextAction(event, target);
    } else {
      this._onContext(event, event.target);
    }
  }

  /**
   * Handle right-click actions
   *
   * @protected
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {boolean} - True if click was handled, false otherwise.
   */
  _onContextAction(event, target) {
    const fn = this.#ACTIONS[target.dataset.contextAction];
    if (!fn) return false;

    fn.call(this, event, target);

    return true;
  }

  /**
   * Non-action context clicks
   *
   * @protected
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target - Click target
   * @returns {boolean} - True if this click was handled, false otherwise
   */
  _onContext(event, target) {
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
          //console.debug(`PF1 | Updating item "${item.id}" active state from`, item.activeState, "to", target.checked);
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
   * @returns {object|undefined} - object with wheel element info, undefined if this is not valid element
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
      /** @type {ItemPF} */
      const item = this.actor.items.get(id);
      if (!item) throw new Error(`Item "${id}" not found!`);

      switch (subject) {
        case "uses":
          //console.debug(`PF1 | Updating item "${item.id}" uses from`, item.system.uses?.value || 0, "to", value);
          item.addCharges(value - item.charges);
          return;
        case "level":
          //console.debug(`PF1 | Updating item "${item.id}" level from`, item.system.level || 0, "to", value);
          item.update({ "system.level": value });
          return;
        case "casts":
          //console.debug(`PF1 | Updating item "${item.id}" casts from`, item.system.preparation?.value || 0, "to", value);
          item.update({ "system.preparation.value": value });
          return;
        case "prepared":
          //console.debug(`PF1 | Updating item "${item.id}" preparation from`, item.system.preparation?.max || 0, "to", value);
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
   * @internal
   * @hidden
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
   * @internal
   * @hidden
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
   * @experimental
   * @todo Convert into extended tooltip?
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  async _onWeightTooltip(event, target) {
    const itemId = target.closest("[data-item-id]").dataset.itemId;
    /** @type {ItemPF} */
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) return;

    const weight = item?.system.weight?.converted;

    const contents = [];
    const quantity = item.system.quantity || 0;
    contents.push(game.i18n.format("PF1.StackDetails.Base", { value: weight.value }));
    if (quantity > 1)
      contents.push(
        game.i18n.format("PF1.StackDetails.Stack", {
          value: pf1.utils.limitPrecision(weight.value * quantity, 2, "floor"),
        })
      );
    if (weight.contents > 0) {
      contents.push(
        game.i18n.format("PF1.StackDetails.Contents", { value: weight.contents }),
        game.i18n.format("PF1.StackDetails.Total", { value: weight.total })
      );
    }

    const template = document.createElement("template");
    template.innerHTML = contents.join("<br>");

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

    const context = { actor: this.actor, bonusTypes: pf1.config.bonusTypes, config: pf1.config };
    await this._getTooltipContext(id, context);

    context.sources = context.sources?.filter((list) => list.sources?.length > 0);

    if (
      !(
        context.header ||
        context.paths?.length > 0 ||
        context.sources?.length > 0 ||
        context.details?.length > 0 ||
        context.notes?.length > 0
      )
    )
      return;

    for (const src of context.sources) {
      src.sources = src.sources.map((s) => ({
        ...s,
        type: s.type || pf1.config.bonusTypes[s.modifier || "untyped"] || s.modifier,
      }));
    }

    const template = document.createElement("template");
    template.innerHTML = renderCachedTemplate("systems/pf1/templates/extended-tooltip.hbs", context);

    Hooks.callAll("renderPF1ExtendedTooltip", this, id, template);

    game.tooltip.activate(target, {
      html: template.content,
      cssClass: "pf1 extended",
      direction: target.dataset.tooltipDirection || undefined,
    });
  }

  /**
   * @protected
   * @param {string} fullId - Target ID
   * @param {object} context - Context object to store data into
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

    let header, subHeader;
    const details = [];
    const paths = [];
    const sources = [];
    let notes;

    const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(fullId);
    const { id, detail } = re?.groups ?? {};

    switch (id) {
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
            },
          ],
        });

        if (system.attributes.cmbAbility) {
          sources.push({
            sources: [
              {
                name: pf1.config.abilities[system.attributes.cmbAbility],
                value: system.abilities?.[system.attributes.cmbAbility]?.mod,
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
      case "asf": {
        // TODO: Make ASF proper change target
        const asfSources = [];
        const equipment = this.actor.itemTypes.equipment.filter((item) => item.isActive);

        for (const item of equipment) {
          const itemASF = item.system.spellFailure || 0;
          if (itemASF > 0) asfSources.push({ name: item.name, value: `${itemASF}%` });
        }

        if (asfSources.length > 0) {
          sources.push({ sources: asfSources, untyped: true });
        }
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
        sources.push({ sources: actor.getSourceDetails("system.traits.reach.total.melee") });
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
            untyped: true,
            sources: [{ name: race.name, value: race.system.quadruped ?? false, isBoolean: true }],
          });
        }
        break;
      }
      case "negativeLevels":
        paths.push({ path: "@attributes.energyDrain", value: system.attributes.energyDrain, signed: false });
        break;
      case "item": {
        const [itemId, target] = detail.split(".");
        /** @type {ItemPF} */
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

            //header = dmgformula; // No different than on sheet

            const dmgSources = [];

            subHeader = game.i18n.localize("PF1.Details");

            const damage = action.damage;
            for (const dmg of damage.parts ?? []) {
              dmgSources.push({
                name: dmg.formula,
                value: pf1.utils.formula.simplify(dmg.formula || "0", rollData, { strict: false }),
                type: pf1.utils.i18n.join(dmg.names),
                //unvalued: true,
              });
            }
            for (const dmg of damage.nonCritParts ?? []) {
              dmgSources.push({
                name: dmg.formula,
                value: pf1.utils.formula.simplify(dmg.formula || "0", rollData, { strict: false }),
                type: pf1.utils.i18n.join(dmg.names),
                //unvalued: true,
              });
            }

            const ablKey = action.ability?.damage;
            if (ablKey) {
              const isNatural = action.item.subType === "natural";
              const abl = rollData.abilities?.[ablKey];

              const ablMax = action.ability?.max ?? Infinity;
              const dmgAblBaseMod = Math.min(abl?.mod ?? 0, ablMax);
              const held = action.held || item?.system.held || "1h";
              let ablDmgMult =
                action.ability.damageMult ?? (isNatural ? null : pf1.config.abilityDamageHeldMultipliers[held]) ?? 1;
              if (isNatural && !(action.naturalAttack?.primary ?? true)) {
                ablDmgMult = action.naturalAttack?.secondary?.damageMult ?? 0.5;
              }

              const dmgAblMod = dmgAblBaseMod >= 0 ? Math.floor(dmgAblBaseMod * ablDmgMult) : dmgAblBaseMod;

              dmgSources.push({
                value: dmgAblMod,
                type: pf1.config.abilities[ablKey],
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
              // <span class="span3">+ {{localize "PF1.Conditionals.Plural"}}</span>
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
              key: game.i18n.localize("PF1.MaximumRangeIncrements"),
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
              key: game.i18n.localize("PF1.Range"),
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
          });
        }

        sources.push(
          {
            label: game.i18n.localize("PF1.CarryStrength"),
            sources: actor.getSourceDetails("system.details.carryCapacity.bonus.total"),
            untyped: true,
          },
          {
            label: game.i18n.localize("PF1.CarryMultiplier"),
            sources: [...actor.getSourceDetails("system.details.carryCapacity.multiplier.total"), ...bonusMults],
            decimals: 1,
            untyped: true,
          }
        );
        break;
      }
      case "feats": {
        const feats = this.actor.getFeatCount();

        if (feats.levels > 0) {
          sources.push({
            sources: [{ name: game.i18n.localize("PF1.FromLevels"), value: feats.levels }],
            untyped: true,
          });
        }
        if (feats.mythic > 0) {
          sources.push({
            sources: [{ name: game.i18n.localize("PF1.FromMythic"), value: feats.mythic }],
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
                name: game.i18n.format("PF1.SourceInfoSkillRank_ClassFC", { className: cls.name }),
                value: fcSkills,
                untyped: true,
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
                name: game.i18n.format("PF1.SourceInfoSkillRank_ClassBase", { className: cls.name }),
                value: bgranks,
                untyped: true,
              });
            }
          }

          if (!isBG) {
            const perLevel = cls.system.skillsPerLevel || 0;
            skillSources.push({
              name: game.i18n.format("PF1.SourceInfoSkillRank_ClassBase", { className: cls.name }),
              value: perLevel * hd,
              untyped: true,
            });
          }
        }

        // Ability ability score
        if (!isBG && !isMindless) {
          const intMod = system.abilities?.int?.mod;
          if (intMod !== 0) {
            skillSources.push({
              name: game.i18n.localize("PF1.AbilityInt"),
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
              name: game.i18n.localize("PF1.Transferred"),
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
            cls = lazy.rollData.classes?.[spellbook.class];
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
                  key: game.i18n.localize("PF1.Damage"),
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
                  },
                ],
              },
              {
                sources: [
                  {
                    name: game.i18n.localize("PF1.Size"),
                    value: Object.values(pf1.config.sizeMods)[system.traits.size.value],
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
   * @param {Function} callback - Submission handler
   * @returns {*}
   */
  _onSpanTextInput(event, target, callback) {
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

    function submitValue(event) {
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
      }
      // Pass it to callback
      else {
        newEl.disabled = true;
        try {
          callback(event, newEl, newValue);
        } catch (err) {
          console.error("Error handling user input\n", err, "\n", target);
          resetSpanInput();
        }
      }
    }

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
   * @returns {Promise<void>}
   * @throws {Error}
   */
  _commitSpanTextInputValue(event, target, newValue) {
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

    /** @type {ItemPF} */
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

    //console.debug("PF1 | Indirect update to", item.name, "at", name, value);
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
   * @param {"bab"|"cmb"|"defenses"|"concentration"|"cl"|"initiative"|"abilityScore"|"attack"} type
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

    const skipDialog = pf1.utils.internal.getSkipActionPrompt();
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
   */
  static _onItemCard(event, target) {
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
   */
  static _onToggleCondition(event, target) {
    event.preventDefault();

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

    this.actor.toggleCondition(conditionId);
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
   * Toggle skill lock.
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onToggleSkillLock(event, target) {
    event.preventDefault();

    this._skillsLocked = !this._skillsLocked;

    target.classList.toggle("unlocked", !this._skillsLocked);

    const tab = target.closest(".tab");
    tab.classList.toggle("locked", this._skillsLocked);

    for (const el of tab.querySelectorAll(".lockable")) {
      if (["INPUT", "SELECT"].includes(el.tagName)) {
        el.disabled = this._skillsLocked;
      } else {
        el.classList.toggle("hide-contents", this._skillsLocked);
      }
    }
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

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
   */
  static _onItemSummary(event, target) {
    event.preventDefault();

    const li = target.closest(".item[data-item-id]");
    this._toggleItemSummary(li);
  }

  /**
   * Toggle inline display of an item's summary/description by expanding or hiding info div
   *
   * @protected
   * @param {HTMLElement} elem - The element to open. Likely will have the `item` class in CSS.
   * @param {boolean} [animation=true] - Whether to animate expansion and collapse or not.
   */
  async _toggleItemSummary(elem, { animation = true, rollData } = {}) {
    // Check whether pseudo-item belongs to another collection
    const itemId = elem.dataset.itemId;
    const item = this.actor.items.get(itemId);

    const listEl = elem.closest(".item-list[data-list]");
    const list = listEl?.dataset.list;
    const tab = listEl?.closest(".tab[data-tab]").dataset.tab;
    const expandedId = `${tab}.${list}.${itemId}`;

    rollData ??= item.defaultAction?.getRollData() ?? item.getRollData();

    const collapse = elem.classList.contains("expanded");

    // Close summary
    if (collapse) {
      const summary = elem.querySelector(".item-summary");
      this._expandedItems.delete(expandedId);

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
        secrets: this.actor.isOwner,
        evaluate: false,
        relativeTo: this.actor,
      });

      const summary = div.firstElementChild;
      await pf1.utils.dom.slideDown(summary, { animate: animation, parent: elem }).finished;

      this._expandedItems.add(expandedId);
    }

    elem.classList.toggle("expanded", !collapse);
  }

  /* -------------------------------------------- */

  /**
   * Create primary skill
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateSkill(event, target) {
    event.preventDefault();

    const isBackground = target.closest(".skills-list").dataset.background === "true";

    const skillData = {
      name: game.i18n.format("DOCUMENT.New", { type: game.i18n.localize("PF1.Skill") }),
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
      name: game.i18n.format("DOCUMENT.New", { type: game.i18n.localize("PF1.Skill") }),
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    // TODO (jsdoc): investigate if we can automate types discovery on setting
    const skipDialogSetting = /** @type {boolean} */ (game.settings.get("pf1", "skipDestructivePrompts"));
    const effectiveSkipDialog = event.shiftKey ? !skipDialogSetting : skipDialogSetting;
    if (!effectiveSkipDialog) {
      confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.format("PF1.DeleteSkillTitle", { name: info.fullName }), icon: "fa-solid fa-trash" },
        content: `<p>${game.i18n.localize("PF1.DeleteSkillConfirmation")}</p>`,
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
    this.actor.displayDefenseCard({ token: this.token, event });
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

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    /** @type {ItemPF} */
    const item = this.actor.items.get(itemId);

    item.use({ ev: event, token: this.token });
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
   */
  static async _onEquipItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const isEquipped = item.system.equipped ?? false;
    if (!isEquipped && item.system.quantity <= 0) return void console.debug("PF1 | Can't equip zero quantity item.");

    item.setActive(!isEquipped);
  }

  /**
   * Toggle Carried
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCarryItem(event, target) {
    event.preventDefault();

    const itemId = target.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (!item.isPhysical) throw new Error(`Item "${itemId}" is not physical!`);

    const isCarried = item.system.carried;
    if (!isCarried && item.system.quantity <= 0) return void console.debug("PF1 | Can't carry zero quantity item.");

    item.update({ "system.carried": !isCarried });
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
   * @param {ItemPF} [options.original]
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
        pf1.models.item.PhysicalItemModel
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

    this.actor.convertCurrency(category, currencyType);
  }

  /**
   * Create Item
   * Handle creating a new Owned Item for the actor using initial data defined in the HTML dataset
   *
   * @private
   * @this {ActorSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCreateItem(event, target) {
    event.preventDefault();

    const [categoryId, sectionId] = target.dataset.create?.split(".") ?? [];
    const createData = foundry.utils.deepClone(pf1.config.sheetSections[categoryId]?.[sectionId]?.create);
    if (!createData) throw new Error(`No creation data found for "${categoryId}.${sectionId}"`);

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
      // TODO (#3392): this logic is repeated a lot and could be refactored
      /** @type {boolean} */
      const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
      const effectiveSkipDialog = event.shiftKey ? !skipDialogSetting : skipDialogSetting;
      if (effectiveSkipDialog) return item.delete();

      // Find linked items that would be deleted with this
      const linked = new Set();
      /**
       * @param {ItemPF} item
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

      const templateData = {
        entries: [...linked].map((i) => ({
          name: i.name,
          uuid: i.uuid,
          type: game.i18n.localize(CONFIG.Item.typeLabels[i.type]),
        })),
        header: game.i18n.localize("PF1.DeleteItemConfirmation"),
        notice: game.i18n.localize("PF1.DeleteChildLinks"),
      };

      const msg = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/internal/consequence-list.hbs",
        templateData
      );

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.format("PF1.DeleteItemTitle", { name: item.name }), icon: "fa-solid fa-trash" },
        classes: ["pf1-v2", "delete-item"],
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
        title: game.i18n.localize("PF1.GiveItemToActor"),
      },
      actors: targets,
    });

    if (!recipient) return; // No actor chosen

    if (recipient.isOwner) {
      const itemData = item.toObject();
      delete itemData.system?.links?.children;
      const newItem = await Item.implementation.create(itemData, { parent: recipient });
      // Delete only if item was successfully created
      if (newItem) await item.delete();
    } else {
      game.socket.emit("system.pf1", {
        eventType: "giveItem",
        targetActor: recipient.uuid,
        item: item.uuid,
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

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

    const maneuver = target.dataset.type === "cmb";
    const ranged = target.dataset.ranged === "true";

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

    this.actor.rollSavingThrow(saveId, { token: this.token, skipDialog });
  }

  /* -------------------------------------------- */

  /**
   * Filters item by {@link pf1.config.sheetSections sheet section} config.
   *
   * @internal
   * @param {Item} item - Item to filter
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
   * @param {object} context - Render context
   */
  _prepareItems(context) {
    // Categorize items as inventory, spellbook, features, and classes
    const inventory = Object.values(pf1.config.sheetSections.inventory)
      .map((data) => foundry.utils.deepClone(data))
      .sort((a, b) => a.sort - b.sort);

    for (const section of inventory) {
      this._prepareSection(section);
    }

    // Partition items by category
    /** @type {pf1.documents.item.ItemPhysicalPF[]} */
    const items = [],
      /** @type {pf1.documents.item.ItemSpellPF[]} */
      spells = [],
      /** @type {ItemPF[]} */
      other = [];
    for (const item of context.items) {
      if (item.type === "spell") spells.push(item);
      else if (item.isPhysical) items.push(item);
      else other.push(item);
    }

    // Organize Spellbook
    let hasASF = false;
    let hasSpellbooks = false;
    const spellbookSections = {};
    const spellbooksIds = Object.keys(this.actor.system._source.spells ?? {});
    const spellbooks = context.system.spells;
    for (const bookId of spellbooksIds) {
      const spellbook = spellbooks[bookId];

      // Required for spellbook selection in settings
      spellbookSections[bookId] = { ...spellbook, label: spellbook.label };

      // The rest are unnecessary processing if spellbook is not enabled
      if (!spellbook.inUse) continue;

      hasSpellbooks = true;
      const book = spellbookSections[bookId];
      const spellbookSpells = spells.filter((obj) => obj.system.spellbookId === bookId);
      // Level sections
      book.sections = this._prepareSpellbook(context, spellbookSpells, bookId);
      book.rollData = context.rollData.spells[bookId];
      book.classId = spellbook.class;
      book.class = context.rollData.classes[spellbook.class];
      if (spellbook.arcaneSpellFailure) hasASF = true;
    }

    if (hasASF) {
      // TODO: Make ASF proper change target

      const asf = this.actor.itemTypes.equipment
        .filter((item) => item.isActive)
        .reduce((total, item) => total + (item.system.spellFailure || 0), 0);

      context.asf = {
        total: asf,
      };
    }

    // Class selection list, only used by spellbooks
    if (hasSpellbooks) {
      const collator = pf1.utils.i18n.sortCollator;
      const allClasses = this.actor.itemTypes.class
        .map((cls) => [cls.system.tag, cls.name])
        .sort(([_0, a], [_1, b]) => collator.compare(a, b));
      allClasses.unshift(["_hd", game.i18n.localize("PF1.HitDie")]);
      context.classList = Object.fromEntries(allClasses);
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
        section.items ??= [];
        section.items.push(item);
      }
    }

    // Remove implant section if cybertech is disabled and no implants are present
    if (!ct && this.actor.itemTypes.implant.length === 0) {
      inventory.findSplice((cat) => cat.id === "implants");
    }

    // Organize Features
    const featureSections = Object.values(pf1.config.sheetSections.features)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of other) {
      const ablType = i.abilityType;
      i.typelabel = pf1.config.abilityTypes[ablType]?.short || pf1.config.abilityTypes.na.short;

      const section = featureSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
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
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of other) {
      const section = buffSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
    }

    // Attacks
    let attackSections = Object.values(pf1.config.sheetSections.combat)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    // TODO: Support weapons in combat tab
    for (const i of other) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
    }

    // Add secondary references to items in certain sections
    // Unlike others, these are in addition to the normal locations instead of exclusive
    // TODO: Refactor this to be controlled by the sections config
    const cweapons = attackSections.find((c) => c.id === "weapon");
    if (cweapons) cweapons.items = items.filter((i) => i.type === "weapon" && i.document.system.showInCombat);
    const cspells = attackSections.find((c) => c.id === "spell");
    if (cspells) cspells.items = spells.filter((i) => i.document.system.showInCombat);
    const feats = other.filter((i) => i.type === "feat" && i.document.system.showInCombat);
    const cfeat = attackSections.find((c) => c.id === "feat");
    if (cfeat) cfeat.items = feats.filter((i) => i.subType === "feat");
    const classfeat = attackSections.find((c) => c.id === "classFeat");
    if (classfeat) classfeat.items = feats.filter((i) => i.subType === "classFeat");
    const racefeat = attackSections.find((c) => c.id === "racial");
    if (racefeat) racefeat.items = feats.filter((i) => i.subType === "racial");
    const miscfeat = attackSections.find((c) => c.id === "miscFeat");
    if (miscfeat) miscfeat.items = feats.filter((i) => i.subType === "misc");
    const cequipment = attackSections.find((c) => c.id === "equipment");
    if (cequipment) cequipment.items = items.filter((i) => i.type === "equipment" && i.document.system.showInCombat);
    const cconsumables = attackSections.find((c) => c.id === "consumable");
    if (cconsumables)
      cconsumables.items = items.filter((i) => i.type === "consumable" && i.document.system.showInCombat);

    // Hide empty sections if they're marked to be hidden
    attackSections = attackSections.filter((i) => !(i.hideEmpty && !(i.items?.length > 0)));

    // Classes
    const classSections = Object.values(pf1.config.sheetSections.classes)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of other) {
      const section = classSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
    }

    const categories = [
      { key: "inventory", sections: inventory },
      { key: "features", sections: featureSections },
      { key: "buffs", sections: buffSections },
      { key: "attacks", sections: attackSections },
    ];

    for (const [bookId, sb] of Object.entries(spellbookSections)) {
      if (!sb.inUse) continue;
      if (!sb.sections) console.warn(bookId, sb);
      categories.push({ key: `spellbook-${bookId}`, sections: sb.sections });
    }

    // Apply section filters
    for (const cat of categories) {
      const set = this._filters.sections[cat.key];
      if (!set) continue;

      for (const section of cat.sections) {
        if (!section) continue;

        this._filterSection(cat, section, set);
      }
    }

    // Assign and return
    context.inventory = inventory;
    context.spellbookData = spellbookSections;
    context.features = featureSections;
    context.buffs = buffSections;
    context.attacks = attackSections;
    context.classes = classSections;
    context.quickActions = this.actor.getQuickActions();
  }

  /**
   * Filter inventory section
   *
   * Called in {@link _prepareItems()}
   *
   * @internal
   * @typedef SectionData
   * @property {boolean} [_preparedOnly]
   * @property {boolean} [_hideEmpty]
   * @property {boolean} [_verbal]
   * @property {boolean} [_somatic]
   * @property {boolean} [_material]
   * @property {boolean} [_emotion]
   * @property {boolean} [_thought]
   * @property {boolean} [_hidden]
   * @property {pf1.documents.item.ItemPF[]} items
   *
   * @param {object} category - Category data
   * @param {SectionData} section - Section data
   * @param {Set<string>} filters - Active filters
   */
  _filterSection(category, section, filters) {
    // Prepare special filters
    let min = 0;
    section._preparedOnly = filters.has("prepared");
    section._hideEmpty = filters.has("empty");
    section._verbal = filters.has("verbal");
    section._somatic = filters.has("somatic");
    section._material = filters.has("material");
    section._emotion = filters.has("emotion");
    section._thought = filters.has("thought");
    if (section._preparedOnly) min += 1;
    if (section._hideEmpty) min += 1;
    if (section._verbal) min += 1;
    if (section._somatic) min += 1;
    if (section._material) min += 1;
    if (section._emotion) min += 1;
    if (section._thought) min += 1;

    const inFilters = filters.has(section.id);

    section._hidden = filters.size > min && !inFilters;

    // Special handling for prepared filter
    if (section._preparedOnly) {
      section.items = section.items.filter((i) => i.maxCharges > 0);
    }
    // Hide empty section if filtered for it
    if (section._hideEmpty && !inFilters && !(section.items?.length > 0)) {
      section._hidden = true;
    }
    // Hide spells with given components
    if (section._verbal) {
      section.items = section.items.filter((i) => !i.components?.verbal);
    }
    if (section._somatic) {
      section.items = section.items.filter((i) => !i.components?.somatic);
    }
    if (section._material) {
      section.items = section.items.filter((i) => !i.components?.material);
    }
    if (section._emotion) {
      section.items = section.items.filter((i) => !i.components?.emotion);
    }
    if (section._thought) {
      section.items = section.items.filter((i) => !i.components?.thought);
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const setting = game.settings.get("pf1", "skipRollDialogs");
    const skipDialog = event.shiftKey ? !setting : setting;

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
   * @private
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
      fields: target.dataset.fields,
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
   */
  _render(force, options = {}) {
    pf1.applications.utils.saveEditState(this, options);

    return super._render(force, options);
  }

  /**
   * @override
   * @hidden
   */
  async _renderInner(...args) {
    const jq = await super._renderInner(...args);

    const html = jq[0];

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

      if (elem) this._toggleItemSummary(elem, { instant: true });
      // Delete IDs belonging to items no longer found in the actor
      else this._expandedItems.delete(expandedId);
    }

    return jq;
  }

  /**
   * @override
   * @hidden
   * @param {DragEvent} event
   */
  _onDrop(event) {
    const data = CONFIG.ux.TextEditor.getDragEventData(event);
    if (data.type === pf1.const.dragTypes.currency) {
      return this._onDropCurrency(event, data);
    }

    return super._onDrop(event);
  }

  /**
   * @hidden
   * @internal
   * @param event
   * @param data
   */
  async _onDropCurrency(event, data) {
    const sourceActor = await fromUuid(data.actorUuid || "");

    const { currency, amount, containerId, alt } = data;

    return pf1.applications.CurrencyTransfer.wait(
      { actor: sourceActor, container: containerId, alt },
      { actor: this.actor, amount: Object.fromEntries([[currency, parseInt(amount)]]) }
    );
  }

  /**
   * @override
   * @hidden
   */
  async _onDropItem(event, data) {
    if (!this.actor.isOwner) return void ui.notifications.warn("PF1.Error.NoActorPermission", { localize: true });

    const sourceItem = await Item.implementation.fromDropData(data);

    const sourceActor = await fromUuid(data.actorUuid || "");
    const sameActor = sourceItem.actor === this.actor && !data.containerId;

    const itemData = game.items.fromCompendium(sourceItem, {
      clearFolder: true,
      keepId: sameActor,
      clearSort: !sameActor,
    });

    // Handle item sorting within the same actor
    if (sameActor) return this._onSortItem(event, itemData);

    // Make item unidentified if ALT is held
    // Alt is used for this as it also hides tokens when placed on scene
    if (sourceItem.isPhysical && game.user.isGM && event.altKey) {
      if (itemData.system.identified !== false) {
        console.debug("PF1 | User Input: Alt | Force unidentifying added item:", itemData.name);
        itemData.system.identified = false;
      }
    }

    // Create the owned item
    this._alterDropItemData(itemData, sourceItem);
    const rv = await this._onDropItemCreate(event, itemData, sourceItem);

    // Remove from container if item was successfully created
    if (data.containerId && rv?.length && sourceActor === this.actor) {
      const container = this.actor.allItems.find((o) => o.id === data.containerId);
      if (container) container.deleteContainerContent(data.itemId);
    }

    return rv;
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
      data.system.spellbook = this.currentSpellbookKey;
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
   * @param {ItemPF} item - Temporary item to do sorting on.
   */
  _sortNewItem(item) {
    const type = item.type;

    const isClass = type === "class";

    // Get old items of same general category
    const oldItems = this.actor.itemTypes[type]
      .filter((oldItem) => (isClass ? true : pf1.utils.isItemSameSubGroup(item, oldItem)))
      .sort((a, b) => b.sort - a.sort);

    if (oldItems.length) {
      item._source.sort = oldItems[0].sort + CONST.SORT_INTEGER_DENSITY;
    }
  }

  /**
   * Adjust item before addition, overriding data
   *
   * @internal
   * @param data
   * @param {ItemPF} item - Temporary item document before creation
   */
  _adjustNewItem(item, data) {
    item.system.constructor._adjustNewItem?.(item, data, true);
  }

  /**
   * @hidden
   * @internal
   * @param {Event} event - Drop event
   * @param {object} itemData - Item data
   * @param {Item} [sourceItem] - Source item document
   * @returns {Promise<Item[] | void>} - Created items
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
      if (itemData.type === "spell" && this.currentPrimaryTab !== "spellbook") {
        const spells = this.actor.system.spells ?? {};
        const spellType = spells[this.currentSpellbookKey]?.kind || "arcane";

        const resultData = await pf1.documents.item.ItemSpellPF.toConsumablePrompt(itemData, {
          spellType,
          actor: this.actor,
          allowSpell: Object.values(spells).some((s) => s.inUse),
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

      const newItem = new Item.implementation(itemData, { parent: this.actor });
      this._sortNewItem(newItem);
      this._adjustNewItem(newItem, itemData);

      // Choose how to import class
      if (itemData.type === "class") {
        if (!(event && event.shiftKey)) {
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
   * @internal
   * @param {Item|object} item - Item document or raw data for such
   */
  _focusTabByItem(item) {
    let tabId;
    switch (item.type) {
      case "race":
      case "class":
        tabId = "summary";
        break;
      case "spell":
        // Focus also the subtab
        this.activateTab(item.system.spellbook || "primary", { group: "spellbooks" });
        tabId = "spellbook";
        break;
      case "buff":
        tabId = "buffs";
        break;
      case "feat":
        tabId = "feats";
        break;
      case "attack":
        tabId = "combat";
        break;
    }

    if (CONFIG.Item.dataModels[item.type].isPhysical) {
      tabId = "inventory";
    }

    if (tabId) this.activateTab(tabId, { group: "primary" });
  }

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
   * @hidden
   * @override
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
      return cur + i.system.getValue({ recursive, sellValue: 1, inLowestDenomination: true });
    }, 0);

    return inLowestDenomination ? total : total / pf1.config.currency.standardRate;
  }

  calculateSellItemValue({ inLowestDenomination = false, recursive = false } = {}) {
    const items = this.actor.items.filter((o) => o.isPhysical);

    const sellMultiplier = this.actor.getFlag("pf1", "sellMultiplier") || 0.5;

    let total = 0;
    for (const item of items) {
      total += item.system.getValue?.({ recursive, sellValue: sellMultiplier, inLowestDenomination: true }) ?? 0;
    }

    return inLowestDenomination ? total : total / pf1.config.currency.standardRate;
  }

  /**
   * @override
   * @param {HTMLElement} form
   */
  _disableFields(form) {
    super._disableFields(form);

    // Ensure search inputs are always functional
    for (const el of form.querySelectorAll("input[type='search']")) {
      el.disabled = false;
    }
  }
}
