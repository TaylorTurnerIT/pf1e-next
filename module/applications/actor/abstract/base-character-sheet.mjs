import { RollPF } from "@dice/roll.mjs";
import { ActorSheetPF } from "./actor-sheet.mjs";

/**
 * Abstract sheet for `character` and `npc` shared functionality.
 *
 * @hideconstructor
 */
export class BaseCharacterSheetPF extends ActorSheetPF {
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
      template: "systems/pf1/templates/actors/character/character-skills.hbs",
      templates: ["systems/pf1/templates/actors/character/character-skill-list.hbs"],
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
      case "skills": {
        const useBGSkills = game.settings.get("pf1", "allowBackgroundSkills");
        if (useBGSkills) {
          config.initial = "adventure";
          config.tabs = [
            { id: "adventure", label: "PF1.SkillTypeAdventure" },
            { id: "background", label: "PF1.SkillTypeBackground" },
          ];
        }

        break;
      }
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
      if (!Object.values(tabs).some((tab) => tab.active)) {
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

  /** @inheritDoc */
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
    } else {
      const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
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
    } else {
      const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoNotes") + "</p>";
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
      Object.entries(pf1.config.caster.progression).map(([key, data]) => [key, data.label])
    );
    context.choices.casterPreparation = Object.fromEntries(
      Object.entries(pf1.config.caster.type).map(([key, data]) => [key, data.label])
    );

    if (context.editable) {
      const restrictions = [];
      const labelSchool = game.i18n.localize("PF1.School");
      const labelSubschool = game.i18n.localize("PF1.Subschool");
      const labelDescriptor = game.i18n.localize("PF1.Descriptor");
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

      const bookSpells = spells.filter((obj) => obj.system.spellbookId === bookId);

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
      allClasses.unshift(["_hd", game.i18n.localize("PF1.HitDie.one")]);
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

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _buildMagicItemList(context) {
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
    } else {
      if (book.casterType === "low") max = 4;
      else if (book.casterType === "med") max = 6;
    }

    // Reduce spells to the nested spellbook structure
    const levels = [];
    for (let level = 0; level < 10; level++) {
      const levelData = book.levels[level];
      if (!levelData) continue; // Not valid spell level for this character

      const { valid } = levelData;

      levels[level] = {
        ...pf1.config.sheetSections.spells.spell,
        id: `level-${level}`,
        level,
        valid,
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
      label: game.i18n.localize("PF1.Unknown"),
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
      const { level } = levelData;
      return level <= max && level >= min;
    });
  }

  /* --- SKILLS --- */

  /**
   * Prepare adventure/background skill distinction if needed.
   *
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareSkillsets(context) {
    const { skills } = context;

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
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  _prepareSkills(context) {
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

    this._prepareSkillsets(context);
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
        ? game.i18n.format("PF1.CarryLabelKg", { kg: pf1.utils.i18n.numberFormat(carriedWeight) })
        : game.i18n.format("PF1.Carry.Label", { lbs: pf1.utils.i18n.numberFormat(carriedWeight) }),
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
        i.system._source.spellbook === bookId &&
        i.name === item.name &&
        i._stats.compendiumSource === item._stats.compendiumSource
    );

    let existingItem;
    // Ignore existing items if there's more than 1 matching
    if (priorItems.length > 1) existingItem = null;
    // Otherwise limit to the found existing item
    else existingItem = priorItems[0];

    return existingItem;
  }
}
