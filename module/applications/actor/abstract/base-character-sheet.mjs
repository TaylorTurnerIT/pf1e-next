import { ActorSheetPF } from "./actor-sheet.mjs";

/**
 * Abstract sheet for `character` and `npc` shared functionality.
 *
 * @hideconstructor
 */
export class BaseCharacterSheetPF extends ActorSheetPF {
  /**
   * Setting cache
   *
   * @hidden
   */
  _settings = Object.freeze({
    skills: game.settings.get("pf1", "skills"),
  });

  static DEFAULT_OPTIONS = {
    window: {
      controls: [
        {
          icon: "fa-solid fa-bed",
          label: "PF1.Rest.Verb",
          action: "rest",
          ownership: "OWNER",
        },
        {
          icon: "fa-solid fa-shield-heart",
          label: "PF1.Defenses",
          action: "defensesCard",
          ownership: "OBSERVER",
        },
      ],
    },
    actions: {
      // Skills
      rollSkill: this._onRollSkill,
      createSkill: this.#onCreateSkill,
      initSkills: this.#onInitSkills,
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static PARTS = {
    main: {
      root: true,
      template: null,
      templates: [
        // Needed by multiple sub-parts, but not the main
        "systems/pf1/templates/actors/parts/actor-item-summary.hbs",
        "systems/pf1/templates/internal/item-search.hbs",
        "systems/pf1/templates/actors/parts/actor-item-nav-filters.hbs",
        "systems/pf1/templates/tooltips/source-breakdown-tooltip.hbs",
      ],
    },
    summary: {
      template: "systems/pf1/templates/actors/character/character-summary.hbs",
      templates: [
        "systems/pf1/templates/actors/parts/actor-defenses_tables.hbs",
        "systems/pf1/templates/actors/parts/actor-level.hbs",
      ],
      scrollable: [
        // Classes
        ".classes-body .item-groups-list",
      ],
    },
    attributes: {
      template: "systems/pf1/templates/actors/character/character-attributes.hbs",
      templates: ["systems/pf1/templates/actors/character/character-traits.hbs"],
      scrollable: [".traits"],
    },
    combat: {
      template: "systems/pf1/templates/actors/character/character-combat.hbs",
      templates: ["systems/pf1/templates/actors/parts/actor-defenses_tables.hbs"],
      scrollable: [".item-groups-list"],
    },
    inventory: {
      template: "systems/pf1/templates/actors/character/character-inventory.hbs",
      templates: [
        "systems/pf1/templates/actors/parts/actor-inventory-contents.hbs",
        "systems/pf1/templates/tooltips/item-weight-tooltip.hbs",
        "systems/pf1/templates/actors/parts/actor-currency.hbs",
      ],
      scrollable: [".item-groups-list"],
    },
    features: {
      template: "systems/pf1/templates/actors/character/character-features.hbs",
      scrollable: [".item-groups-list"],
    },
    skills: {
      template: "systems/pf1/templates/actors/character/character-skills-tab.hbs",
      templates: [
        "systems/pf1/templates/actors/character/character-skill.hbs",
        "systems/pf1/templates/actors/character/character-skill-list.hbs",
      ],
      scrollable: [".skills-list.adventure", ".skills-list.background"],
    },
    spells: {
      template: "systems/pf1/templates/actors/character/character-spellbooks.hbs",
      templates: [
        "systems/pf1/templates/actors/character/character-spellbook.hbs",
        "systems/pf1/templates/actors/parts/actor-spellbook-issues.hbs",
      ],
      scrollable: [],
    },
    buffs: {
      template: "systems/pf1/templates/actors/character/character-buffs.hbs",
      scrollable: [".item-groups-list"],
    },
    biography: {
      template: "systems/pf1/templates/actors/character/character-biography.hbs",
      scrollable: [""],
    },
    notes: {
      template: "systems/pf1/templates/actors/character/character-notes.hbs",
      templates: ["systems/pf1/templates/internal/table_magic-items.hbs"],
      scrollable: [".editor-content"],
    },
    settings: {
      template: "systems/pf1/templates/actors/character/character-settings.hbs",
      templates: ["systems/pf1/templates/actors/parts/actor-settings-ability-scores.hbs"],
      scrollable: [""],
      mode: "edit",
    },
  };

  static TABS = {
    primary: {
      initial: "summary",
      // TODO: Move this to character/npc specific subclass
      tabs: [
        { id: "summary", label: "PF1.Summary" },
        { id: "attributes", label: "PF1.Attributes" },
        { id: "combat", label: "PF1.Combat" },
        { id: "inventory", label: "PF1.Inventory.Label" },
        { id: "feats", label: "PF1.Feature.many" },
        { id: "skills", label: "PF1.Skill.many" },
        { id: "spellbook", label: "PF1.Spells" },
        { id: "buffs", label: "PF1.Buffs" },
        { id: "biography", label: "PF1.Biography" },
        { id: "notes", label: "PF1.Notes" },
        { id: "settings", label: "PF1.Settings" },
      ],
    },
    skills: {
      tabs: [],
    },
    spellbooks: {
      tabs: [],
    },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);

    switch (group) {
      case "primary": {
        const noBooks = foundry.utils.isEmpty(this.actor.system._source.spells);
        if (noBooks) config.tabs.findSplice((t) => t.id === "spellbook");
        break;
      }
      case "spellbooks": {
        let best;
        for (const bookId of Object.keys(this.actor.system._source.spells ?? {})) {
          const book = this.actor.system.spells[bookId];
          best ??= book;
          if (book.cl.total > best?.cl?.total) best = book;
          config.tabs.push({
            id: bookId,
            label: book.label,
          });
        }
        config.initial = best?.id;
        break;
      }
      case "skills":
        config.initial = pf1.config.defaultSkillSet;
        for (const [id, set] of Object.entries(pf1.config.skillSets)) {
          if (this._settings.skills.background === false && set.background) continue;
          config.tabs.push({ id, label: set.label });
        }
        break;
    }

    return config;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _prepareTabs(group) {
    const tabs = super._prepareTabs(group);

    if (group === "primary") {
      // Re-activeate summary tab if previously active tab has gone missing
      if (Object.values(tabs).every((tab) => !tab.active)) {
        tabs.summary.active = true;
        tabs.summary.cssClass = [tabs.summary.cssClass, "active"].filterJoin(" ");
      }
    }

    return tabs;
  }

  /**
   * @override
   * @hidden
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    if (parts.spells) {
      for (const bookId of Object.keys(this.actor.system._source.spells ?? {})) {
        parts.spells.scrollable.push(`.tab.spellbook-group[data-tab="${bookId}"] .item-groups-list`);
      }
    }

    for (const id of Object.keys(pf1.config.skillSets)) {
      parts.skills.scrollable.push(`.skills-list.skill-set-${id}`);
    }

    return parts;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    const actor = this.actor,
      system = actor.system;

    context.race = this.actor.race?.toObject();

    context.inCharacterGeneration = this.inCharacterGeneration;

    context.asf = context.actor.spellFailure;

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

    // Implant capacity
    // All implanted cybertech applies, even disabled as long as they're implanted
    const cybertech = context.itemTypes.implant.filter((i) => i.subType === "cybertech" && i.system.implanted);
    if (context.settings.cybertech || cybertech.length > 0) {
      const load = cybertech.reduce((total, item) => total + (item.system.implant || 0), 0);
      const abilities = system.abilities;
      context.implants = {
        load,
        max: Math.min(abilities.int?.total, abilities.con?.total),
      };
    }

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
      case "combat":
        this._prepareCombat(context);
        break;
      case "attributes":
        this._prepareAttributes(context);
        break;
      case "features":
        this._prepareFeatures(context);
        break;
      case "skills":
        this._prepareSkills(context);
        break;
      case "notes":
        await this._prepareNotes(context);
        break;
      case "biography":
        await this._prepareBiography(context);
        break;
      case "spells":
        this._prepareSpells(context);
        break;
    }

    return context;
  }

  /**
   * Biography tab context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  async _prepareBiography(context) {
    const enrichOptions = {
      secrets: context.isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const bio = context.system.details?.biography?.value;
    if (bio) {
      context.biographyHTML = await CONFIG.ux.TextEditor.enrichHTML(bio, enrichOptions);
    }
    else {
      const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
      context.biographyHTML = noDesc;
    }
  }

  /**
   * Notes tab context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  async _prepareNotes(context) {
    const enrichOptions = {
      secrets: context.isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const notes = context.system.details?.notes?.value;
    if (notes) {
      context.notesHTML = await CONFIG.ux.TextEditor.enrichHTML(notes, enrichOptions);
    }
    else {
      const noDesc = "<p class='placeholder'>" + _loc("PF1.NoNotes") + "</p>";
      context.notesHTML = noDesc;
    }

    this._buildMagicItemList(context);
  }

  /**
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareAttributes(context) {
    context.hasProficiencies = context.isCharacter || pf1.settings.npcProficiencies;

    // Ability Scores
    context.abilities = foundry.utils.deepClone(context.system.abilities);
    for (const [a, abl] of Object.entries(context.abilities)) {
      abl.label = pf1.config.abilities[a];
      abl.enabled = !this.actor.changeFlags.has(`noAblScore.${a}`);
      abl.totalLabel = abl.enabled ? abl.total : "—";
    }

    // Traits
    context.labels.senses = this._prepareSenseLabels();
    context.labels.anySenses = !foundry.utils.isEmpty(context.labels.senses);
    context.traits = {
      dr: pf1.utils.internal.parseResistances(this.actor.system.traits?.dr, "dr"),
      eres: pf1.utils.internal.parseResistances(this.actor.system.traits?.eres, "eres"),
    };

    for (const key of pf1.const.traitKeys) {
      /** @type {pf1.components.Trait} */
      const trait = context.system.traits[key];
      if (!trait || trait.empty) {
        context.traits[key] = { cssClass: "inactive" };
        continue;
      }

      context.traits[key] = trait.clone({ sheet: true });
    }
  }

  /**
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareInventory(context) {
    super._prepareInventory(context);

    this._prepareEncumbrance(context);
  }

  /**
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareFeatures(context) {
    // Feat count
    const feats = this.actor.getFeatCount();
    // Additional values
    feats.bonus = feats.formula + feats.changes;
    feats.issues = 0;
    if (feats.missing > 0 || feats.excess) feats.issues += 1;
    if (feats.disabled > 0) feats.issues += 1;
    context.featCount = feats;

    // Organize Features
    context.features = Object.values(pf1.config.sheetSections.features)
      .map(this._cloneSection)
      .sort((a, b) => a.sort - b.sort);

    for (const i of context.abstractItems) {
      const { abilityType } = i.system;
      i.abilityType = pf1.config.abilityTypes[abilityType]?.short || pf1.config.abilityTypes.na.short;

      const section = context.features.find((section) => this._applySectionFilter(i, section));
      if (section) section.items.push(i);
    }

    if (this.actor.itemTypes.feat.length > 0) {
      const section = context.features.find((f) => f.path === "features.feat");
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

    this._applyItemSectionFilters("features", context.features);
  }

  /**
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareSpells(context) {
    context.usesAnySpellbook = !foundry.utils.isEmpty(this.actor.system.spells);

    context.choices.casterProgression = Object.fromEntries(
      Object.entries(pf1.config.caster.progression).map(([key, data]) => [key, data.label]),
    );
    context.choices.casterPreparation = Object.fromEntries(
      Object.entries(pf1.config.caster.type).map(([key, data]) => [key, data.label]),
    );

    if (context.editable) {
      const restrictions = [];
      const labelSchool = _loc("PF1.School");
      const labelSubschool = _loc("PF1.Subschool");
      const labelDescriptor = _loc("PF1.Descriptor");
      for (const [key, label] of Object.entries(pf1.config.spellSchools)) {
        restrictions.push({ value: key, label, group: labelSchool });
      }
      for (const [key, label] of Object.entries(pf1.config.spellSubschools)) {
        restrictions.push({ value: key, label, group: labelSubschool });
      }
      for (const [key, label] of Object.entries(pf1.config.spellDescriptors)) {
        restrictions.push({ value: key, label, group: labelDescriptor });
      }
      context.choices.schoolRestrictions = restrictions;
    }

    /** @type {ReturnType<typeof this.constructor._prepareItem>[]} */
    const spells = context.items.filter((i) => i.type === "spell");

    // Hide spellbook info
    const spellbookIds = Object.keys(this.actor.system._source.spells ?? {});
    for (const bookId of spellbookIds) {
      const key = `spellbook-info_${bookId}`;
      if (this._hiddenElems[key] == null) {
        this._hiddenElems[key] = true;
      }
    }

    // Organize spellbooks
    context.spellbooks = {};
    const spellbooksIds = Object.keys(this.actor.system._source.spells ?? {});
    /** @type {Record<string, pf1.models.actor.components.SpellbookModel>} */
    const spellbooks = context.system.spells;

    for (const bookId of spellbooksIds) {
      const spellbook = spellbooks[bookId];

      const tabConfig = context.tabs.spellbooks[bookId];

      const bookSpells = spells.filter((obj) => obj.system.spellbook === bookId);

      const bookData = {
        ...spellbook, // FIXME: Have more specific data instead of everything
        model: spellbook,
        fields: spellbook.schema.fields,
        label: spellbook.label,
        tab: tabConfig,
        rollData: context.rollData.spells[bookId], // FIXME: What is this for?
        classId: spellbook.class,
        class: context.rollData.classes[spellbook.class],
        paths: {
          restrictions: `system.spells.${bookId}.restrictions`,
        },
        sections: this._prepareSpellbookLevels(context, bookSpells, bookId),
        range: spellbook.range,
        hiddenConfig: this._hiddenElems[`spellbook-info_${bookId}`],
        levelConfig: [],
      };

      for (let level = bookData.minSpellLevel; level <= bookData.maxSpellLevel; level++) {
        bookData.levelConfig.push({
          label: `PF1.SpellLevels.${level}`,
          path: `system.spells.${bookId}.levels.${level}`,
          source: bookData.levels[level],
        });
      }

      context.spellbooks[bookId] = bookData;
    }

    // Class selection list, only used by spellbooks
    if (spellbooksIds.length) {
      const collator = pf1.utils.i18n.sortCollator;
      const allClasses = this.actor.itemTypes.class
        .map((cls) => [cls.system.tag, cls.name])
        .sort(([_0, a], [_1, b]) => collator.compare(a, b));
      allClasses.unshift(["_hd", _loc("PF1.HitDie.one")]);
      context.classList = Object.fromEntries(allClasses);
    }

    for (const [bookId, sb] of Object.entries(context.spellbooks)) {
      const key = `spellbook-${bookId}`;
      this._applyItemSectionFilters(key, sb.sections);
    }
  }

  /**
   * Prepare context.labels.senses data
   *
   * @protected
   * @returns {object}
   */
  _prepareSenseLabels() {
    const result = {};

    for (const [key, value] of Object.entries(this.actor.system.traits.senses)) {
      switch (key) {
        // Low-light is special
        case "ll":
          if (value.enabled) {
            result[key] = {
              label: pf1.config.senses[key],
              cssId: key,
            };
          }
          break;
        // See invisibility & See in darkness are booleans
        case "si":
        case "sid":
          if (value) {
            result[key] = {
              label: pf1.config.senses[key],
              cssId: key,
            };
          }
          break;
        // Custom needs special handling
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
        // All others conform
        default:
          if (value.total > 0) {
            const [distance, units] = pf1.utils.convertDistance(value.total);
            const range = _loc("PF1.Range.Format", {
              distance,
              unit: pf1.config.measureUnitsShort[units],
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

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _buildMagicItemList(context) {
    // Create a table of magic items, only for GM
    if (!game.user.isGM) return;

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

  /* --- SPELLS --- */

  /**
   * Insert a spell into the spellbook object when rendering the character sheet
   *
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context - The Actor data being prepared
   * @param {Array<pf1.documents.ItemPF<pf1.models.item.SpellModel>>} spells - The spell data being prepared
   * @param {string} bookId - The key of the spellbook being prepared
   * @returns {Array<object> | void} - Level data
   */
  _prepareSpellbookLevels(context, spells, bookId) {
    /** @type {pf1.models.actor.components.SpellbookModel} */
    const book = this.actor.system.spells?.[bookId];
    if (!book) return;

    const min = book.hasCantrips ? 0 : 1;
    let max = 9;
    if (book.autoSlots) {
      const cl = book.cl.class;

      const castsPerDay = pf1.config.casterProgression.castsPerDay[book.mode]?.[book.casterType]?.[cl - 1];
      // Check against undefined protects against bad CL modifications.
      max = castsPerDay === undefined ? 0 : castsPerDay.length - 1;
    }
    else {
      if (book.casterType === "low") max = 4;
      else if (book.casterType === "med") max = 6;
    }

    // Reduce spells to the nested spellbook structure
    const levels = [];
    for (let level = 0; level < 10; level++) {
      const levelData = book.levels[level];
      if (!levelData) continue; // Not valid spell level for this character

      const { valid } = levelData;
      const inValidRange = level <= max && level >= min; // TODO: Move to spellbook validation?

      levels[level] = {
        ...pf1.config.sheetSections.spells.spell,
        id: `level-${level}`,
        level,
        valid: valid && inValidRange,
        inValidRange,
        usesSlots: true,
        spontaneous: book.spontaneous,
        prepared: book.prepared,
        canPrepare: context.actor.type === "character",
        label: pf1.config.spellLevels[level],
        items: [],
        uses: levelData.value || 0,
        casts: levelData.casts,
        slots: levelData.slots,
        known: levelData.known,
        preparation: levelData.preparation,
        domain: levelData.domain,
        isSchool: book.isSchool,
        unlimitedCasts: levelData.max === Infinity,
        problems: null,
      };

      // Check for problems if valid spell level
      if (valid) {
        const issues = book._getIssues(level);
        if (issues.any) levels[level].issues = issues;
      }
    }

    // Add arbitrary level for collecting invalid spells
    const invalidLevelData = {
      id: "level-invalid",
      level: 99,
      label: _loc("PF1.Unknown"),
      valid: false,
      items: [],
    };

    // Sort spells into their respective levels
    for (const spell of spells) {
      const lvl = spell.system.level ?? min;
      const levelData = levels[lvl] ?? invalidLevelData;

      levelData.items.push(spell);
    }

    // Append invalid level if it has anything
    if (invalidLevelData.items.length > 0) levels.push(invalidLevelData);

    // Return only levels with something
    return levels.filter((levelData) => {
      if (!levelData) return false;
      if (levelData.items.length > 0) return true;
      return levelData.inValidRange;
    });
  }

  /* --- SKILLS --- */

  #prepareSkill(skl) {
    /** @type {pf1.models.item.SkillModel} */
    const system = skl.item.system;

    const actor = this.actor;

    Object.assign(skl, {
      ...system.getInfo(),
      labels: {
        ability: pf1.config.abilitiesShort[system.ability] || "—",
      },
      icons: [],
    });

    Object.defineProperties(skl, {
      even: {
        value: false,
        enumerable: false,
        writable: true,
      },
      _css: {
        value: null,
        enumerable: false,
        writable: true,
      },
      css: {
        get() {
          if (!this._css) {
            const css = new Set();
            if (this.broken || !this.identifier) css.add("broken");
            if (this.untrained) css.add("untrained");
            if (this.grouping && actor.skills.has(this.grouping)) css.add("sub-skill");
            if (this.subskills) css.add("skill-group");
            if (this.reference) css.add("compendium");
            if (this.rt) css.add("rt");
            if (this.acp) css.add("acp");
            css.add(this.even ? "even-entry" : "odd-entry");
            this._css = [...css].join(" ");
          }
          return this._css;
        },
        enumerable: true,
      },
    });

    if (skl.children?.length) {
      for (const subSkl of skl.children) {
        this.#prepareSkill(subSkl);
      }
    }
  }

  /**
   * Calculate used and available skill ranks.
   *
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareSkills(context) {
    context.skills = {
      groups: Object.keys(context.tabs.skills).length,
      sets: this.document.getSkillTree({ sort: true, sets: true }),
      background: this._settings.skills.background,
      consolidated: this._settings.skills.consolidated,
      notifications: [],
    };

    let skillCount = 0;

    for (const set of Object.values(context.skills.sets)) {
      skillCount += set.skills.length;
      set.set = set.id;
      for (const skl of set.skills) {
        this.#prepareSkill(skl, context);
      }
    }

    context.noSkills = skillCount === 0;

    const abilities = context.system.abilities;

    const isMindless = abilities?.int?.value === null;
    const intMod = isMindless ? 0 : (abilities?.int?.mod ?? 0);

    // Rank counting
    const ranks = { allowed: 0, used: 0, bg: { allowed: 0, used: 0 }, transferred: 0 };

    // Count used skill ranks
    for (const skl of this.document.itemTypes.skill) {
      if (context.skills.background && skl.system.background) {
        ranks.bg.used += skl.system.rank;
      }
      else {
        ranks.used += skl.system.rank;
      }
    }

    const { consolidated } = this._settings.skills;

    // Allowed skill ranks from HD, classes, intelligence, FCB, etc.
    const classes = this.actor.itemTypes.class.filter((cls) => cls.system.subType !== "mythic");

    for (const cls of classes) {
      // Favoured Class Bonus
      if (pf1.config.favoredClassTypes.has(cls.subType)) {
        ranks.allowed += cls.system.fc?.skill?.value || 0;
      }

      // Mindless get nothing else
      if (isMindless) continue;

      const hd = cls.system.hitDice;
      if (hd === 0) continue;

      const perLevel = cls.system.skillsPerLevel || 0;

      // Int from HD still applies even if skills per level is zero.
      if (consolidated)
        // Consolidated rule halves skill gains
        ranks.allowed += Math.max(1, Math.floor(perLevel / 2) + Math.floor(intMod / 2)) * hd;
      else
        ranks.allowed += Math.max(1, perLevel + intMod) * hd;

      // Background skills
      if (this._settings.skills.background && pf1.config.backgroundSkillClasses.has(cls.subType)) {
        let bgranks = hd * pf1.config.backgroundSkillsPerLevel;
        if (bgranks > 0) {
          if (consolidated) bgranks = Math.floor(bgranks / 2); // Imaginary house rule
          ranks.bg.allowed += bgranks;
        }
      }
    }

    // Calculate from changes
    ranks.allowed += this.actor.system.details?.skills?.bonus || 0;

    // Adventure skills transferred to background skills
    const transferred = ranks.bg.used - ranks.bg.allowed;
    if (this._settings.skills.background && transferred > 0) {
      ranks.transferred = transferred;
      ranks.allowed -= ranks.transferred;
      ranks.bg.allowed += ranks.transferred;
    }

    context.skills.ranks = ranks;

    // Apply striping
    // Order must NOT change after this
    for (const set of Object.values(context.skills.sets)) {
      let i = 0;
      for (const skill of set.skills) {
        skill._index = i;
        skill.even = (i++ % 2) === 0;

        for (const sskill of skill.children) {
          sskill._index = i;
          sskill.even = (i++ % 2) === 0;
        }
      }
    }

    this._handleSkillErrors(context);
  }

  _handleSkillErrors(context) {
    // Missing grouping skill
    for (const set of Object.values(context.skills.sets)) {
      for (const skl of set.skills) {
        if (skl.grouping && !this.actor.skills.has(skl.grouping)) {
          const text = _loc("PF1.Warning.MissingParentSkill", { id: skl.grouping, skill: skl.name });

          context.skills.notifications.push({ text, type: "error", css: "warning", icon: "fa-solid fa-triangle-exclamation" });
          skl.icons.unshift({
            icon: "fa-solid fa-triangle-exclamation",
            text,
            type: "error",
          });
          skl.broken = true;
        }
      }
    }

    // Skill ID conflicts
    if (this.actor.skills.size === this.actor.itemTypes.skill.length)
      return;

    const seen = new Set(), reported = new Set();

    for (const skl of this.actor.itemTypes.skill) {
      const id = skl.system.fullIdentifier;
      if (seen.has(id) && !reported.has(id)) {
        const text = _loc("PF1.Warning.DuplicateID", { id });
        context.skills.notifications.push({ text, type: "error", css: "warning", icon: "fa-solid fa-triangle-exclamation" });
        reported.add(id);

        for (const set of Object.values(context.skills.sets)) {
          for (const skill of set.skills) {
            if (skill.id === id) {
              skill.icons.unshift({
                icon: "fa-solid fa-triangle-exclamation",
                text,
                type: "error",
              });
              skill.broken = true;
            }

            for (const skl of skill.children) {
              if (skl.id === id) {
                skill.icons.unshift({
                  icon: "fa-solid fa-triangle-exclamation",
                  text,
                });
              }
            }
          }
        }
      }
      seen.add(id);
    }
  }

  /* INVENTORY */

  /**
   * @inheritDoc
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareEncumbrance(context) {
    /** @type {pf1.models.actor.abstract.BaseCharacterModel} */
    const system = this.actor.system;
    const { encumbrance } = system.attributes;
    const carriedWeight = pf1.utils.convertWeight(encumbrance.carriedWeight);

    const heavy = pf1.utils.convertWeight(system.attributes.encumbrance.levels.heavy);

    const load = {
      heavy: heavy,
      medium: Math.floor((heavy / 3) * 2),
      light: Math.floor(heavy / 3),
    };

    context.encumbrance = {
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
      aboveHead: pf1.utils.i18n.numberFormat(heavy),
      offGround: pf1.utils.i18n.numberFormat(heavy * 2),
      dragPush: pf1.utils.i18n.numberFormat(heavy * 5),
      value: encumbrance.carriedWeight,
      carryLabel: pf1.settings.weight.metric
        ? _loc("PF1.CarryLabelKg", { kg: pf1.utils.i18n.numberFormat(carriedWeight) })
        : _loc("PF1.Carry.Label", { lbs: pf1.utils.i18n.numberFormat(carriedWeight) }),
    };
  }

  /**
   * Focuses certain tab based on provided item.
   *
   * @internal
   * @param {pf1.documents.ItemPF | object} item - Item document or raw data for such
   */
  _focusTabByItem(item) {
    let tabId;

    // TODO: Use sheet section config?
    switch (item.type) {
      case "race":
      case "class":
        tabId = "summary";
        break;
      case "spell":
        // Focus also the subtab
        this.changeTab(item.system.spellbook, "spellbooks");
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

    if (tabId) this.changeTab(tabId, "primary");
  }

  /** @inheritDoc */
  _getExistingEquivalentItem(event, item) {
    if (this.tabGroups.primary !== "spellbook") return super._getExistingEquivalentItem(event, item);

    // Special handling for spells
    const bookId = this.tabGroups.spellbooks;

    const priorItems = this.actor.itemTypes.spell.filter(
      (i) =>
        i.system.spellbook === bookId
        && i.name === item.name
        && i._stats.compendiumSource === item._stats.compendiumSource,
    );

    let existingItem;
    // Ignore existing items if there's more than 1 matching
    if (priorItems.length > 1) existingItem = null;
    // Otherwise limit to the found existing item
    else existingItem = priorItems[0];

    return existingItem;
  }

  /** @inheritDoc */
  async _getTooltipContext(fullId, context) {
    // Lazy roll data
    const lazy = {
      get rollData() {
        this._cache ??= actor.getRollData();
        return this._cache;
      },
    };

    let rollData;

    const getNotes = async (context, all = true) => {
      const notes = await actor.getContextNotesParsed(context, { all, rollData, roll: false });
      return notes.map((n) => n.text);
    };

    const actor = this.actor,
      system = actor.system;

    // eslint-disable-next-line no-unassigned-vars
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
        });

        sources.push({
          sources: [
            {
              name: _loc("PF1.Size"),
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
          { sources: actor.getSourceDetails("system.attributes.attack.shared") },
        );

        notes = [...(await getNotes("attack")), ...(await getNotes("melee")), ...(await getNotes("cmb"))];
        break;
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
            { path: "@ac.natural.total", value: lazy.rollData.ac?.natural?.total },
          );
        }
        paths.push(
          { path: "@armor.type", value: lazy.rollData.armor?.type },
          { path: "@shield.type", value: lazy.rollData.shield?.type },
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
            label: _loc("PF1.AC.Armor.Short"),
            sources: armor,
          });
        }
        if (shield.length > 0) {
          sources.push({
            label: _loc("PF1.AC.Shield.Short"),
            sources: shield,
          });
        }
        if (natural.length > 0) {
          sources.push({
            label: _loc("PF1.AC.Natural.Short"),
            sources: natural,
          });
        }

        notes = await getNotes("ac");
        break;
      }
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
      case "asf":
        paths.push({ path: "@asf.base", value: lazy.rollData.asf.base, unit: "%" });
        sources.push({
          sources: actor.getSourceDetails("system.asf.base"),
          untyped: true,
        });
        break;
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
      case "hit-points": {
        const hp = system.attributes.hp;
        paths.push(
          { path: "@attributes.hp.value", value: hp.value },
          { path: "@attributes.hp.offset", value: hp.offset },
          { path: "@attributes.hp.max", value: hp.max },
          { path: "@attributes.hp.temp", value: hp.temp },
          { path: "@attributes.hp.nonlethal", value: hp.nonlethal },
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
          { path: "@attributes.vigor.max", value: vigor.max },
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
          { path: "@attributes.wounds.threshold", value: wounds.threshold },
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
          { sources: actor.getSourceDetails(`system.attributes.speed.${mode}.total`) },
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
          { path: `@attributes.speed.${mode}.unhindered`, value: tR, unit: tU },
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
      case "abilityScore": {
        const abl = detail;
        const ability = system.abilities[detail] ?? {};

        const hasAbility = !actor.changeFlags.has(`noAblScore.${abl}`);

        paths.push(
          { path: `@abilities.${abl}.total`, value: ability.total, sign: false },
          { path: `@abilities.${abl}.value`, value: ability.value, sign: false },
          { path: `@abilities.${abl}.mod`, value: ability.mod, sign: true },
        );

        if (hasAbility) {
          paths.push(
            { path: `@abilities.${abl}.damage`, value: ability.damage, sign: false },
            { path: `@abilities.${abl}.drain`, value: ability.drain, sign: false },
            { path: `@abilities.${abl}.undrained`, value: ability.undrained, sign: false },
            { path: `@abilities.${abl}.penalty`, value: ability.penalty, sign: false },
            { path: `@abilities.${abl}.base`, value: ability.base, sign: false },
            { path: `@abilities.${abl}.baseMod`, value: ability.baseMod, sign: true },
            { path: `@abilities.${abl}.unmod`, value: ability.unmod, sign: true },
          );
        }

        if (hasAbility) {
          sources.push(
            { sources: actor.getSourceDetails(`system.abilities.${abl}.total`) },
            { sources: actor.getSourceDetails(`system.abilities.${abl}.penalty`) },
            {
              label: _loc("PF1.ModifierOnly"),
              sources: actor.getSourceDetails(`system.abilities.${abl}.mod`),
            },
            {
              label: _loc("PF1.CheckOnly"),
              sources: actor.getSourceDetails(`system.abilities.${abl}.checkMod`),
            },
          );
        }

        notes = await getNotes(`abilityChecks.${abl}`);
        break;
      }
      case "acp": {
        const isSkill = detail === "skill";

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
          },
        );

        sources.push(
          {
            sources: actor.getSourceDetails("system.attributes.acp.total"),
            untyped: true,
          },
          {
            label: _loc("PF1.EquipSlots.armor"),
            sources: actor.getSourceDetails(isSkill ? "system.attributes.acp.armorBonus.skill" : "system.attributes.acp.armorBonus"),
            untyped: true,
          },
          {
            label: _loc("PF1.EquipSlots.shield"),
            sources: actor.getSourceDetails(isSkill ? "system.attributes.acp.shieldBonus.skill" : "system.attributes.acp.shieldBonus"),
            untyped: true,
          },
        );
        break;
      }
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
            label: _loc("PF1.EquipSlots.armor"),
            sources: actor.getSourceDetails("system.attributes.mDex.armorBonus"),
            untyped: true,
          },
          {
            label: _loc("PF1.EquipSlots.shield"),
            sources: actor.getSourceDetails("system.attributes.mDex.shieldBonus"),
            untyped: true,
          },
        );
        break;
      }
      case "implants": {
        rollData = actor.getRollData();

        const cybertech = this.actor.itemTypes.implant.filter((i) => i.subType === "cybertech" && i.system.implanted);
        paths.push(
          { path: "@abilities.int.total", value: rollData.abilities.int.total },
          { path: "@abilities.con.total", value: rollData.abilities.con.total },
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
      case "age-category":
        rollData = actor.getRollData();

        paths.push(
          { path: "@traits.ageCategory.base", value: system.traits.ageCategory.base },
          { path: "@ageCategory.value", value: rollData.ageCategory.value },
          { path: "@ageCategory.physical", value: rollData.ageCategory.physical },
          { path: "@ageCategory.mental", value: rollData.ageCategory.mental },
        );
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
      case "size":
        paths.push(
          { path: "@traits.size.base", value: system.traits.size.base },
          { path: "@size", value: lazy.rollData.size },
        );
        sources.push({
          sources: actor.getSourceDetails("system.traits.size.value"),
        });
        break;
      case "stature":
        paths.push({ path: "@traits.stature", value: system.traits.stature });
        break;
      case "reach":
        paths.push(
          { path: "@traits.reach.total.melee", value: system.traits.reach.total.melee },
          { path: "@traits.reach.total.reach", value: system.traits.reach.total.reach },
          { path: "@traits.reach.natural.melee", value: system.traits.reach.natural.melee },
          { path: "@traits.reach.natural.reach", value: system.traits.reach.natural.reach },
        );

        sources.push(
          {
            sources: [
              {
                value: system.traits.reach.base.melee,
                type: "base",
                label: _loc("PF1.Changes.Target.Reach"),
              },
            ],
          },
          { sources: actor.getSourceDetails("system.traits.reach.total.melee") },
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
      case "carryCapacity": {
        paths.push(
          { path: "@attributes.encumbrance.level", value: system.attributes.encumbrance.level },
          { path: "@details.carryCapacity.bonus.total", value: system.details.carryCapacity.bonus.total },
          {
            path: "@details.carryCapacity.multiplier.total",
            value: pf1.utils.limitPrecision(system.details.carryCapacity.multiplier.total, 2),
          },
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
            name: _loc("PF1.Size") + (isQuadruped ? ` (${_loc("PF1.Quadruped")})` : ""),
            value: `×${smult}`,
            builtIn: true,
          });
        }

        sources.push(
          {
            label: _loc("PF1.Carry.Strength"),
            sources: actor.getSourceDetails("system.details.carryCapacity.bonus.total"),
            builtIn: true,
          },
          {
            label: _loc("PF1.Carry.Multiplier"),
            sources: [...actor.getSourceDetails("system.details.carryCapacity.multiplier.total"), ...bonusMults],
            decimals: 1,
            builtIn: true,
          },
        );
        break;
      }
      case "feats": {
        const feats = this.actor.getFeatCount();

        if (feats.levels > 0) {
          sources.push({
            sources: [{ name: _loc("PF1.Sources.Levels"), value: feats.levels }],
            untyped: true,
          });
        }
        if (feats.mythic > 0) {
          sources.push({
            sources: [{ name: _loc("PF1.Sources.Mythic"), value: feats.mythic }],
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
            name: _loc("PF1.BonusFeatFormula"),
            value: feats.formula,
          });
        }
        sources.push({ sources: featSources, untyped: true });
        break;
      }
      case "skills": {
        const background = this._settings.skills.background;
        const consolidated = this._settings.skills.consolidated;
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
                name: _loc("PF1.Sources.Class.FCB", { class: cls.name }),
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
          if (background && pf1.config.backgroundSkillClasses.has(cls.subType)) {
            const bgranks = hd * pf1.config.backgroundSkillsPerLevel;
            bgAllowed += bgranks;
            if (bgranks > 0 && isBG) {
              skillSources.push({
                name: _loc("PF1.Sources.Class.Base", { class: cls.name }),
                value: bgranks,
                builtIn: true,
              });
            }
          }

          if (!isBG) {
            let perLevel = cls.system.skillsPerLevel || 0;
            if (consolidated) perLevel = Math.floor(perLevel / 2);
            skillSources.push({
              name: _loc("PF1.Sources.Class.Base", { class: cls.name }),
              value: perLevel * hd,
              builtIn: true,
            });
          }
        }

        // Ability ability score
        if (!isBG && !isMindless) {
          let intMod = system.abilities.int?.mod;
          if (consolidated) intMod = Math.floor(intMod / 2);
          if (intMod !== 0) {
            skillSources.push({
              name: _loc("PF1.AbilityScores.int.Label"),
              value: intMod * system.attributes.hd.total,
            });
          }
        }

        // Count transfers for background skills
        if (background) {
          let bgUsed = 0;

          // Count used skill ranks
          for (const skl of Object.values(system.skills)) {
            if (skl.subSkills) {
              for (const subSkl of Object.values(skl.subSkills)) {
                if (skl.background) {
                  bgUsed += subSkl.rank;
                }
              }
            }
            else if (skl.background) {
              bgUsed += skl.rank;
            }
          }

          // Adventure skills transferred to background skills
          const sentToBG = bgUsed - bgAllowed;
          if (sentToBG > 0) {
            skillSources.push({
              name: _loc("PF1.Skill.Transferred"),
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
          },
        );
        break;
      }
      case "skill": {
        rollData = actor.getRollData();

        const skillId = detail,
          skillParts = skillId.split(".", 2),
          mainId = skillParts.pop(),
          grouping = skillParts.pop(),
          skill = this.actor.getSkillInfo(skillId, { rollData });

        header = `<code>${skillId}</code>`;

        const path = grouping ? `${grouping}.subSkills.${mainId}` : mainId;

        paths.push(
          { path: `@skills.${path}.mod`, value: skill.mod },
          { path: `@skills.${path}.rank`, value: skill.rank },
        );

        sources.push({ sources: actor.getSourceDetails(`system.skills.${path}.mod`) });

        notes = await getNotes(`skill.${skillId}`);
        if (grouping) notes.push(...(await getNotes(`skill.${grouping}`, false)));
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
              { path: `@spells.${bookId}.cl.total`, value: spellbook.cl.total },
            );

            let cls;
            // TODO: get proper spellbook roll data
            if (spellbook.class === "_hd") cls = { level: system.attributes.hd.total };
            else cls = actor.classes[spellbook.class];
            if (cls) paths.push({ path: "@class.level", value: cls.level });

            sources.push({
              sources: actor.getSourceDetails(`system.spells.${bookId}.cl.total`),
            });
            break;
          }
          case "ability": {
            const ablMod = system.abilities[spellbook.ability]?.mod;
            paths.push(
              {
                path: `@spells.${bookId}.abilityMod`,
                value: ablMod,
              },
              {
                path: "@ablMod",
                value: ablMod,
              },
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
              },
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
              { path: `@spells.${bookId}.spellPoints.max`, value: spellbook.spellPoints.max },
            );
            break;
          case "slots": {
            // hint = _loc("PF1.SpellsTotalEachDay");
            header = _loc("PF1.SpellsTotalEachDay");

            const levelData = spellbook.levels[subTarget];

            details.push(
              {
                key: _loc("PF1.Normal"),
                value: pf1.utils.internal.toInfinity(levelData.slots.base),
              },
              {
                key: spellbook.isSchool ? _loc("PF1.School") : _loc("PF1.Domain"),
                value: levelData.domain.max,
              },
            );

            const slotSources = [
              {
                name: _loc("PF1.Base"),
                value: pf1.utils.internal.toInfinity(spellbook.isSpontaneous ? levelData.casts.base : levelData.preparation.base),
              },
            ];

            if (spellbook.abilityScoreBonusSlots) {
              slotSources.push({
                name: _loc("PF1.AbilityScore.Bonus"),
                value: levelData.slots.ability,
              });
            }

            if (levelData.offset) {
              slotSources.push({
                name: _loc("PF1.CustomBonus"),
                value: levelData.offset,
              });
            }
            if (spellbook.castPerDayAllOffset) {
              slotSources.push({
                name: _loc("PF1.Spellbook.Config.CustomAllLevels"),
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
                key: _loc("PF1.SpellComponents.Type.focus.Label"),
                value: materials.focus,
              });
            }
            if (materials.value) {
              details.push({
                key: _loc("PF1.SpellComponents.Type.material.Label"),
                value: materials.value,
              });
            }
            break;
          }
          case "school": {
            if (item.system.subschool) {
              details.push({
                key: _loc("PF1.Subschool"),
                value: pf1.utils.i18n.join([...(item.system.subschool.names ?? [])]),
              });
            }

            if (item.system.descriptors?.total?.size) {
              details.push({
                key: _loc("PF1.DescriptorPlural"),
                value: pf1.utils.i18n.join([...(item.system.descriptors.names ?? [])], "conjunction", false),
              });
            }

            const action = item.defaultAction;

            if (action?.hasDamage) {
              const types = action.damage?.parts?.flatMap((d) => d.names) ?? [];

              if (types.length > 0) {
                details.push({
                  key: _loc("PF1.Damage.Label"),
                  value: pf1.utils.i18n.join(types),
                });
              }
            }
            break;
          }
        }
        break;
      }
      default:
        return super._getTooltipContext(fullId, context);
    }

    Object.assign(context, {
      header,
      hint,
      subHeader,
      details,
      paths,
      sources,
      notes: notes ?? [],
    });
  }

  /**
   * Initialize default skill set
   *
   * @private
   * @this {BaseCharacterSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onInitSkills(event, target) {
    event.preventDefault();

    target.disabled = true;

    if (!this.isEditable) throw new Error("Actor is not editable!");
    if (!this.isSafeEditable) throw new Error("Actor is not safe to edit!");

    const operations = [];

    if (this.actor.itemTypes.skill.length > 0) {
      // TODO: Recognize differences and offer a dialog to choose what to take?

      const content = document.createElement("div");
      content.innerHTML = _loc("PF1.Skill.Defaults.Reset.Confirm");

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: "PF1.Skill.Defaults.Reset.Title" },
        content,
      });

      if (confirm !== true) return; // Cancelled

      operations.push({
        action: "delete",
        ids: this.actor.itemTypes.skill.map((i) => i.id),
        documentName: "Item",
        parent: this.actor,
      });
    }

    const skills = await pf1.utils.internal.getSkillSet();

    const importOptions = { clearOwnership: true, clearSort: true, clearFolder: true };
    operations.push({
      action: "create",
      data: skills.map((skl) => game.items.fromCompendium(skl, importOptions)),
      documentName: "Item",
      parent: this.actor,
    });

    return foundry.documents.modifyBatch(operations);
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

    if (!this.actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.actor.name } });
    }

    const { skill: skillId } = target.dataset;

    return this.actor.rollSkill(skillId, { token: this.activeToken, event });
  }

  /**
   * Create Skill
   *
   * @this {BaseCharacterSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onCreateSkill(event, target) {
    event.preventDefault();

    const { grouping, set } = target.dataset;

    if (!set) throw new Error("Skill set not defined!");

    const parentSkill = grouping ? this.actor.itemTypes.skill.find((i) => i.system.fullIdentifier === grouping && !i.system.grouping) : undefined;
    if (grouping && !parentSkill)
      throw new Error(`Parent skill "${grouping}" not found!`);

    const { ability, acp, rt, reference } = parentSkill?.system ?? {};

    Item.create({
      name: _loc("DOCUMENT.New", { type: parentSkill ? parentSkill.name : _loc(CONFIG.Item.typeLabels.skill) }),
      type: "skill",
      system: {
        grouping,
        custom: true,
        identifier: "",
        ability,
        acp,
        rt,
        sets: [set],
        reference,
      },
    }, { parent: this.actor, renderSheet: true });
  }
}
