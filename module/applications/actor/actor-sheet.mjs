import { ActorTraitSelector } from "@app/trait-selector.mjs";
import { DamageResistanceSelector } from "@app/damage-resistance-selector.mjs";
import { ActorRestDialog } from "./actor-rest.mjs";
import { PointBuyCalculator } from "@app/point-buy-calculator.mjs";
import { Widget_ItemPicker } from "@app/item-picker.mjs";
import { getSkipActionPrompt } from "@documents/settings.mjs";
import { CurrencyTransfer } from "@app/currency-transfer.mjs";
import { RollPF } from "@dice/roll.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/** @import {AbilityScoreData} from "@documents/actor/actor.d.ts" */

/**
 * Extend the basic ActorSheet class to do all the PF things!
 * This sheet is an Abstract layer which is not used.
 */
export class ActorSheetPF extends foundry.appv1.sheets.ActorSheet {
  static _warnedAppV1 = true; // TODO: We know

  /**
   * Track the set of item filters which are applied
   *
   * @protected
   * @internal
   * @type {Record<string, Record<string, Set<string>>>}
   */
  _filters = {
    sections: {},
    search: {},
  };

  /** Item search */
  searchCompositioning = false; // for IME
  searchRefresh = true; // Lock out same term search unless sheet also refreshes
  searchDelay = 250; // arbitrary ?ms for arbitrarily decent reactivity; MMke this configurable?
  searchDelayEvent = null; // setTimeout id
  effectiveSearch = {}; // prevent searching the same thing

  /**
   * Track item updates from the actor sheet.
   *
   * @internal
   * @private
   * @type {object[]}
   */
  _itemUpdates = [];

  /**
   * Track hidden elements of the sheet.
   *
   * @internal
   * @private
   * @type {Record<string, boolean>}
   */
  _hiddenElems = {};

  /**
   * Whether the skills are currently locked.
   *
   * @private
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

  /**
   * Which fields to track edits for
   *
   * @internal
   */
  static EDIT_TRACKING = ["system.details.biography.value", "system.details.notes.value"];

  /** @override */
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
        { dragSelector: ".saving-throw[data-savingthrow]" },
        { dragSelector: ".attribute[data-attribute]" },
        { dragSelector: ".attribute[data-attack]" },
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

  get currentPrimaryTab() {
    return this._tabs.find((t) => t.group === "primary")?.active || null;
  }

  get currentSpellbookKey() {
    return this._tabs.find((t) => t.group === "spellbooks")?.active || "primary";
  }

  /* -------------------------------------------- */

  /**
   * Add some extra data when rendering the sheet to reduce the amount of logic required within the template.
   */
  async getData() {
    const isOwner = this.actor.isOwner;

    const isMetricDist = pf1.utils.getDistanceSystem() === "metric";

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
      race: this.actor.race != null ? this.actor.race.toObject() : null,
      usesAnySpellbook: Object.values(this.actor.system.attributes.spells.spellbooks).some((book) => book.inUse),
      sourceData: {},
      skillsLocked: this._skillsLocked,
      units: {
        weight:
          pf1.utils.getWeightSystem() === "metric" ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
        distance: {
          tactical: isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
          overland: isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi,
        },
      },
      unchainedActions: game.settings.get("pf1", "unchainedActionEconomy"),
      choices: {},
    };

    if (context.usesAnySpellbook) {
      context.choices.casterProgression = Object.fromEntries(
        Object.entries(pf1.config.caster.progression).map(([key, data]) => [key, data.label])
      );
      context.choices.casterPreparation = Object.fromEntries(
        Object.entries(pf1.config.caster.type).map(([key, data]) => [key, data.label])
      );
    }

    Object.values(context.itemTypes).forEach((items) => items.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)));

    const rollData = this.actor.getRollData();
    context.rollData = rollData;
    context.system = foundry.utils.deepClone(this.actor.system);
    context.source = this.actor._source.system;

    context.inCharacterGeneration = this.inCharacterGeneration;

    context.hasProficiencies = context.isCharacter || game.settings.get("pf1", "npcProficiencies");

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

    // Show whether the item has currency
    context.hasCurrency = Object.values(this.actor.system.currency).some((o) => o > 0);
    context.hasAltCurrency = Object.values(this.actor.system.altCurrency).some((o) => o > 0);

    // Enrich descriptions
    const enrichHTMLOptions = {
      secrets: isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };
    const bio = context.system.details?.biography?.value;
    const pBio = bio ? CONFIG.ux.TextEditor.enrichHTML(bio, enrichHTMLOptions) : Promise.resolve();
    pBio.then((html) => (context.biographyHTML = html));
    const notes = context.system.details?.notes?.value;
    const pNotes = notes ? CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions) : Promise.resolve();
    pNotes.then((html) => (context.notesHTML = html));
    await Promise.all([pBio, pNotes]);

    // The Actor and its Items
    context.token = this.token;

    context.items = this.actor.items.map((item) => this._prepareItem(item));
    context.items.sort((a, b) => (a.sort || 0) - (b.sort || 0));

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
      const totalValue = pf1.utils.currency.split(cpValue, { pad: true });
      context.labels.totalValue = game.i18n.format("PF1.TotalItemValue", totalValue);
    }

    // Ability Scores
    for (const [a, abl] of Object.entries(context.system.abilities)) {
      abl.label = pf1.config.abilities[a];
      abl.enabled = abl.value !== null;
      abl.totalLabel = abl.enabled ? abl.total : "—";
    }

    // Armor Class
    for (const [a, ac] of Object.entries(context.system.attributes.ac)) {
      ac.label = pf1.config.ac[a];
    }

    // Saving Throws
    for (const [a, savingThrow] of Object.entries(context.system.attributes.savingThrows)) {
      savingThrow.label = pf1.config.savingThrows[a];
    }

    // Update skill labels
    for (const [skillId, skill] of Object.entries(context.system.skills ?? {})) {
      skill.key = skillId;
      skill.path = skillId;
      skill.skillId = skillId;
      skill.label = pf1.config.skills[skillId] || skill.name;
      skill.arbitrary = pf1.config.arbitrarySkills.includes(skillId);
      skill.compendiumEntry = pf1.config.skillCompendiumEntries[skillId] || skill.journal || null;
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
      // Feat count
      const feats = this.actor.getFeatCount();
      // Additional values
      feats.bonus = feats.formula + feats.changes;
      feats.issues = 0;
      if (feats.missing > 0 || feats.excess) feats.issues += 1;
      if (feats.disabled > 0) feats.issues += 1;
      context.featCount = feats;
    }

    // Update traits
    this._prepareTraits(context.system.traits);
    context.labels.senses = this._prepareSenseLabels();
    context.traits = {
      dr: pf1.utils.internal.parseResistances(this.actor.system.traits?.dr, "dr"),
      eres: pf1.utils.internal.parseResistances(this.actor.system.traits?.eres, "eres"),
    };

    // Prepare owned items
    this._prepareItems(context);

    // Compute encumbrance
    context.encumbrance = this._computeEncumbrance();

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
      this.actor.items
        .filter((o) => {
          if (!o.isPhysical) return false;
          if (!o.system.carried) return false;
          if (o.system.quantity === 0) return false;

          const school = o.system.aura?.school;
          const cl = o.system.cl;
          return school?.length > 0 && cl > 0;
        })
        .forEach((item) => {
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
        });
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

    // Conditions
    const conditions = this.actor.system.conditions;
    // Get conditions that are inherited from items
    const inheritedEffects = this.actor.appliedEffects.filter((ae) => ae.parent instanceof Item && ae.statuses.size);
    const condImmunities = this.actor.getConditionImmunities();

    const racial = {};
    if (this.actor.statuses.has("incorporeal")) {
      if (this.actor.system.traits.creatureSubtypes.standard.has("incorporeal"))
        racial["incorporeal"] = game.i18n.localize("PF1.Race");
    }

    context.conditions = pf1.utils.naturalSort(
      pf1.registry.conditions
        .filter((cond) => cond.showInBuffsTab)
        .map((cond) => ({
          id: cond.id,
          img: cond.texture,
          immune: condImmunities.has(cond.id),
          active: conditions[cond.id] ?? false,
          items: new Set(inheritedEffects.filter((ae) => ae.statuses.has(cond.id)).map((ae) => ae.parent)),
          get inherited() {
            return this.items.size > 0;
          },
          racial: racial[cond.id],
          label: cond.name,
          compendium: cond.journal,
        })),
      "label"
    );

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

    const result = foundry.utils.deepClone(item.system);
    result.document = item;
    result.type = type;
    result.id = item.id;
    result.img = item.img;
    result.isActive = item.isActive;
    result.isPhysical = item.isPhysical ?? false;
    result.isPhysicalLike = item.isQuasiPhysical ?? false;
    result.isSingleUse = item.isSingleUse;
    result.isCharged = item.isCharged;
    if (result.isCharged) {
      result.hasResource = result.isCharged && !result.isSingleUse;
      result.charges = item.charges;
      result.maxCharges = item.maxCharges;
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
    result.showUnidentifiedData = item.showUnidentifiedData;
    result.name = item.name; // Copy name over from item to handle identified state correctly

    result.isEmpty = false;
    if (result.isPhysical) {
      result.quantity ||= 0;
      result.isStack = result.quantity > 1;
      result.destroyed = result.hp?.value <= 0;
      result.isEmpty = result.quantity == 0;
      result.disabled ||= result.destroyed;
    }

    // Some non-physical items simulate broken state
    result.isBroken = item.isBroken ?? false;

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
      if (item.system.equipped === false) result.disabled = false;
      // Do not count unimplanted implants as disabled
      else if (item.system.implanted === false) result.disabled = false;
    }

    const typeLabelId = `PF1.Subtypes.Item.${type}.${subType}.Single`;
    result.typeLabel = game.i18n.has(typeLabelId) ? game.i18n.localize(typeLabelId) : undefined;

    if (item.type === "class") {
      if (["mythic", "racial"].includes(item.subType)) {
        result.xpUnbound = true;
      }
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
      item.price = {
        value: item.document.getValue({ single: true, recursive: false, sellValue: 1 }),
        stack: item.document.getValue({ single: false, recursive: true, sellValue: 1 }),
      };
    }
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
    const spellbooks = this.actor.system.attributes?.spells?.spellbooks ?? {};
    for (const k of Object.keys(spellbooks)) {
      const key = `spellbook-info_${k}`;
      if (this._hiddenElems[key] == null) this._hiddenElems[key] = true;
    }
  }

  _prepareTraits(traits) {
    const damageTypes = pf1.registry.damageTypes.getLabels({ sort: false });
    const map = {
      // "dr": PF1.damageTypes,
      di: damageTypes,
      dv: damageTypes,
      ci: pf1.config.conditionTypes,
      languages: pf1.config.languages,
      armorProf: pf1.config.armorProficiencies,
      weaponProf: pf1.config.weaponProficiencies,
      creatureTypes: pf1.config.creatureTypes,
      creatureSubtypes: pf1.config.creatureSubtypes,
    };

    for (const [key, choices] of Object.entries(map)) {
      const trait = traits[key];
      if (!trait) continue;
      const values = trait.total;

      trait.selected = values.reduce((obj, t) => {
        obj[t] = {
          // Label
          label: choices[t] || t,
          // Safe ID to use in CSS ID selector
          cssId: pf1.utils.createTag(t, { allowUpperCase: true, camelCase: true }),
        };
        return obj;
      }, {});

      trait.cssClass = !foundry.utils.isEmpty(trait.selected) ? "" : "inactive";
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
          if (value.length) {
            const values = value
              .split(pf1.config.re.traitSeparator)
              .map((c) => c.trim())
              .filter((c) => c);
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
    const book = this.actor.system.attributes?.spells?.spellbooks?.[bookKey];
    if (!book) return;

    const min = book.hasCantrips ? 0 : 1;
    let max = 9;
    if (book.autoSpellLevelCalculation) {
      const cl = book.cl.autoSpellLevelTotal;

      const castsPerDay =
        pf1.config.casterProgression.castsPerDay[book.spellPreparationMode]?.[book.casterType]?.[cl - 1];
      // Check against undefined protects against bad CL modifications.
      max = castsPerDay !== undefined ? castsPerDay.length - 1 : 0;
    } else {
      if (book.casterType === "low") max = 4;
      else if (book.casterType === "med") max = 6;
    }

    // Reduce spells to the nested spellbook structure
    const spellbook = [];
    for (let level = 0; level < 10; level++) {
      const spellLevel = book.spells?.[`spell${level}`];
      if (!spellLevel) {
        console.error(`Bad data for spell level ${level} in spellbook "${bookKey}" for actor "${this.actor.name}"`);
        continue;
      }

      const valid = !isNaN(spellLevel.max);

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
        uses: spellLevel.value || 0,
        slots: spellLevel.slots,
        hasIssues: valid && spellLevel.hasIssues,
        lowAbilityScore: spellLevel.lowAbilityScore,
        lowLevel: spellLevel.lowLevel,
        known: spellLevel.known,
        preparation: spellLevel.preparation,
        invalidSlots: spellLevel.invalidSlots,
        mismatchSlots: spellLevel.mismatchSlots,
        invalidKnown: spellLevel.invalidKnown,
        mismatchKnown: spellLevel.mismatchKnown,
        domain: spellLevel.domain,
        data: spellLevel,
        isSchool: book.isSchool,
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

    // Mark cantrips as invalid if it shouldn't exist
    if (!book.hasCantrips) spellbook[0].valid = false;

    // Append invalid level if it has anything
    if (invalidLevelData.items.length) spellbook.push(invalidLevelData);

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
    const skills = context.system.skills;

    const sets = {
      all: { skills: {} },
      adventure: { skills: {} },
      background: { skills: {} },
    };

    // sort skills by label
    const keys = Object.keys(skills).sort(function (a, b) {
      if (skills[a].custom && !skills[b].custom) return 1;
      if (!skills[a].custom && skills[b].custom) return -1;
      return ("" + skills[a].label).localeCompare(skills[b].label);
    });

    keys.forEach((a) => {
      const skl = skills[a];
      // Include all but Lore and Artistry in all
      if (!pf1.config.backgroundOnlySkills.includes(a)) sets.all.skills[a] = skl;
      if (skl.background) sets.background.skills[a] = skl;
      else sets.adventure.skills[a] = skl;
    });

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
      if (skl.subSkills != null) {
        for (const subSkl of Object.values(skl.subSkills)) {
          if (context.useBGSkills && skl.background) {
            skillRanks.bgUsed += subSkl.rank;
          } else {
            skillRanks.used += subSkl.rank;
          }
        }
      } else if (context.useBGSkills && skl.background) {
        skillRanks.bgUsed += skl.rank;
      } else {
        skillRanks.used += skl.rank;
      }
    }

    // Allowed skill ranks from HD, classes, intelligence, FCB, etc.
    this.actor.itemTypes.class
      .filter((cls) => cls.system.subType !== "mythic")
      .forEach((cls) => {
        // Favoured Class Bonus
        if (pf1.config.favoredClassTypes.includes(cls.subType)) {
          skillRanks.allowed += cls.system.fc?.skill?.value || 0;
        }

        // Mindless get nothing else
        if (isMindless) return;

        const hd = cls.hitDice;
        if (hd === 0) return;

        const perLevel = cls.system.skillsPerLevel || 0;

        // Int from HD still applies even if skills per level is zero.
        skillRanks.allowed += Math.max(1, perLevel + intMod) * hd;

        // Background skills
        if (context.useBGSkills && pf1.config.backgroundSkillClasses.includes(cls.subType)) {
          const bgranks = hd * pf1.config.backgroundSkillsPerLevel;
          if (bgranks > 0) skillRanks.bgAllowed += bgranks;
        }
      });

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
   * Compute the level and percentage of encumbrance for an Actor.
   *
   * @returns {object}               An object describing the character's encumbrance level
   * @private
   */
  _computeEncumbrance() {
    const system = this.actor.system;
    const carriedWeight = system.attributes.encumbrance.carriedWeight;
    const load = {
      light: system.attributes.encumbrance.levels.light,
      medium: system.attributes.encumbrance.levels.medium,
      heavy: system.attributes.encumbrance.levels.heavy,
    };
    const usystem = pf1.utils.getWeightSystem();
    const carryLabel =
      usystem === "metric"
        ? game.i18n.format("PF1.CarryLabelKg", { kg: carriedWeight })
        : game.i18n.format("PF1.CarryLabel", { lbs: carriedWeight });

    const enc = {
      pct: {
        light: Math.clamp((carriedWeight * 100) / load.light, 0, 99.5),
        medium: Math.clamp(((carriedWeight - load.light) * 100) / (load.medium - load.light), 0, 99.5),
        heavy: Math.clamp(((carriedWeight - load.medium) * 100) / (load.heavy - load.medium), 0, 99.5),
      },
      encumbered: {
        light: system.attributes.encumbrance.level >= pf1.config.encumbranceLevels.medium,
        medium: system.attributes.encumbrance.level >= pf1.config.encumbranceLevels.heavy,
        heavy: system.attributes.encumbrance.carriedWeight >= system.attributes.encumbrance.levels.heavy,
      },
      light: system.attributes.encumbrance.levels.light,
      medium: system.attributes.encumbrance.levels.medium,
      heavy: system.attributes.encumbrance.levels.heavy,
      aboveHead: system.attributes.encumbrance.levels.overhead,
      offGround: system.attributes.encumbrance.levels.carry,
      dragPush: system.attributes.encumbrance.levels.drag,
      value: system.attributes.encumbrance.carriedWeight,
      carryLabel,
    };

    return enc;
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers
  /* -------------------------------------------- */

  /**
   * Activate event listeners using the prepared sheet HTML
   *
   * @param {JQuery} html The prepared HTML object ready to be rendered into the DOM
   */
  activateListeners(html) {
    super.activateListeners(html);

    const system = this.actor.system;
    const source = this.actor._source.system;

    const dom = html[0];
    const qdrIn = dom.querySelector(".tab.attributes .quadruped input");
    if (qdrIn) {
      const qdr = system.attributes?.quadruped ?? false;
      const rqdr = this.actor.race?.system.quadruped ?? false;
      if (qdr !== rqdr && !qdr) qdrIn.indeterminate = true;
    }

    // Activate Item Filters
    const filterLists = html.find(".filter-list");
    filterLists.each(this._initializeFilterItemList.bind(this));
    filterLists.on("click", ".filter-rule", this._onToggleFilter.bind(this));

    // Search boxes
    {
      const sb = html.find(".search-input");
      sb.on("change input", this._searchFilterChange.bind(this));
      sb.on("compositionstart compositionend", this._searchFilterCompositioning.bind(this)); // for IME
      this.searchRefresh = true;
      // Filter tabs on followup refreshes
      sb.each(function () {
        if (this.value.length > 0) $(this).change();
      });
    }

    // Item summaries
    html.find(".item .item-name").click((event) => this._onItemSummary(event));

    // Allow opening items even if the sheet isn't editable.

    // General items
    html.find(".item-edit").on("click", this._onItemEdit.bind(this));
    // General items (right click)
    html.find(".item .item-name").contextmenu(this._onItemEdit.bind(this));
    // Quick items (right click)
    html.find(".quick-actions li").contextmenu(this._onItemEdit.bind(this));
    // Race item special right-click handler
    html.find(".race.item").contextmenu(this._onItemEdit.bind(this));

    // Spellbook config toggle
    html.find("a.hide-show").click(this._hideShowElement.bind(this));

    // Open skill compendium entry
    html.find("a.compendium-entry").click(this._onOpenCompendiumEntry.bind(this));

    // Open compendium browser
    html.find('a[data-action="browse"]').click(this._onOpenCompendiumBrowser.bind(this));

    html
      // "pointerenter" would be better, but Foundry tooltip behaves unpredictably with it.
      .on("pointerover", "[data-tooltip-extended]", this._activateExtendedTooltip.bind(this))
      .on("pointerleave", "[data-tooltip-extended]", () => game.tooltip.deactivate());

    // Everything below here is only needed if the sheet is editable
    if (!this.isEditable) {
      html.find("span.text-box").addClass("readonly");
      return;
    }

    // Add general text box (span) handler
    html.find("span.text-box.direct").on("click", (event) => {
      this._onSpanTextInput(event, this._adjustActorPropertyBySpan.bind(this));
    });

    // Click to change text input
    html.find('*[data-action="input-text"]').click((event) => this._onInputText(event));
    html
      .find('*[data-action="input-text"].wheel-change')
      .on("wheel", (event) => this._onInputText(event.originalEvent));

    // Select the whole text on click
    html.find(".select-on-click").click(this._selectOnClick.bind(this));

    /* -------------------------------------------- */
    /*  Abilities, Skills, Defenses and Traits
    /* -------------------------------------------- */

    // Ability Checks
    html.find(".ability-name").click(this._onRollAbilityTest.bind(this));

    // BAB Check
    html.find(".attribute.bab .rollable").click(this._onRollBAB.bind(this));

    // Generic attack weapon and CMB checks
    html.find(".attribute.attack .rollable").click(this._onRollAttack.bind(this));

    // Initiative Check
    html.find(".attribute.initiative .rollable").click(this._onRollInitiative.bind(this));

    // Saving Throw
    html.find(".saving-throw .rollable").click(this._onRollSavingThrow.bind(this));

    // Adjust skill rank
    html.find("span.text-box.skill-rank").on("click", (event) => {
      this._onSpanTextInput(event, this._adjustActorPropertyBySpan.bind(this));
    });

    // Add arbitrary skill
    html.find(".skills .skill.arbitrary .skill-create").click((ev) => this._onArbitrarySkillCreate(ev));

    // Add custom skill
    html.find(".skills .controls > .skill-create").click((ev) => this._onSkillCreate(ev));

    // Edit skill
    html.find(".skills .skill > .controls > .skill-edit").on("click", (ev) => this._onSkillEdit(ev));
    // Delete custom skill
    html.find(".skills .skill > .controls > .skill-delete").click((ev) => this._onSkillDelete(ev));

    // Item Action control
    html.find(".item-actions a.item-action").click(this._itemActivationControl.bind(this));

    // Roll Skill Checks
    html.find(".tab.skills .skill > .action.roll").click(this._onRollSkillCheck.bind(this));

    // Trait Selector
    html.find(".trait-selector").click(this._onTraitSelector.bind(this));

    // Resistance Selector
    html.find(".resistance-selector").click(this._onResistanceSelector.bind(this));

    // Display defenses
    html.find(".generic-defenses .rollable").click((ev) => {
      ev.preventDefault();
      this.actor.displayDefenseCard({ token: this.token });
    });

    // Rest
    html.find(".rest").click(this._onRest.bind(this));

    // Point Buy Calculator
    html.find("button.pointbuy-calculator").click(this._onPointBuyCalculator.bind(this));

    // Alignment
    html.find(".control.alignment").click(this._onControlAlignment.bind(this));

    // Edit senses
    html.find(".senses-selector").on("click", this._onSensesSelector.bind(this));

    /* -------------------------------------------- */
    /*  Inventory
    /* -------------------------------------------- */

    // Owned Item management
    html.find(".item-create").on("click", (ev) => this._onItemCreate(ev));
    html.find(".item-delete").on("click", this._onItemDelete.bind(this));
    html.find(".item-give").on("click", this._onItemGive.bind(this));
    html.find(".item-split:not(.disabled)").on("click", this._onItemSplit.bind(this));

    // Item Rolling
    html.find(".item .item-image").on("click", (event) => this._onItemCard(event));

    // Quick add item quantity
    html.find("a.item-control.item-quantity-add").click((ev) => {
      this._quickChangeItemQuantity(ev, 1);
    });
    // Quick subtract item quantity
    html.find("a.item-control.item-quantity-subtract").click((ev) => {
      this._quickChangeItemQuantity(ev, -1);
    });

    // Quick (un)equip item
    html.find(".item:not(.empty) a.item-control.item-equip").click((ev) => {
      this._quickEquipItem(ev);
    });

    // Quick carry item
    html.find(".item:not(.empty) a.item-control.item-carry").click((ev) => {
      this._quickCarryItem(ev);
    });

    // Quick (un)identify item
    html.find("a.item-control.item-identify").click((ev) => {
      this._quickIdentifyItem(ev);
    });

    // Quick toggle item property
    html.find("a.item-control.item-toggle-prepared").click(this._itemPreparedToggle.bind(this));

    // Duplicate item
    html.find("a.item-control.item-duplicate").click(this._duplicateItem.bind(this));

    // Quick Action
    html.find(".quick-actions li").click(this._quickAction.bind(this));

    // Convert currency
    html.find("a.convert-currency").click(this._convertCurrency.bind(this));

    // Set item charges
    html
      .find(".item-detail.item-uses span.text-box.value")
      .on("wheel", this._setItemUses.bind(this))
      .on("click", (event) => {
        this._onSpanTextInput(event, this._setItemUses.bind(this));
      });

    // Dynamic tooltips

    // Weight details tooltip
    // TODO: Move to extended tooltip handling?
    html[0].querySelectorAll(".item-list .item[data-item-id] .item-detail.item-weight").forEach((el) => {
      el.addEventListener(
        "pointerenter",
        (ev) => {
          const el0 = ev.currentTarget;
          const item = this.actor.items.get(el0.closest("[data-item-id]").dataset.itemId);
          const weight = item?.system.weight?.converted;

          if (weight && weight.total > 0) {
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
              contents.push(game.i18n.format("PF1.StackDetails.Contents", { value: weight.contents }));
              contents.push(game.i18n.format("PF1.StackDetails.Total", { value: weight.total }));
            }

            const template = document.createElement("template");
            template.innerHTML = contents.join("<br>");

            game.tooltip.activate(el0, {
              html: template.content,
              direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.LEFT,
              cssClass: "pf1",
            });
          }
        },
        { passive: true }
      );
      el.addEventListener("pointerleave", () => game.tooltip.deactivate(), { passive: true });
    });

    /* -------------------------------------------- */
    /*  Classes
    /* -------------------------------------------- */

    // Level Up
    html.find(".level-up").click(this._onLevelUp.bind(this));

    /* -------------------------------------------- */
    /*  Spells
    /* -------------------------------------------- */

    // Set specific spell's (max) uses
    html
      .find(".item-list .spell-uses span.text-box[data-type='amount']")
      .on("wheel", this._setSpellUses.bind(this))
      .on("click", (event) => {
        this._onSpanTextInput(event, this._setSpellUses.bind(this));
      });
    html
      .find(".item-list .spell-uses span.text-box[data-type='max']")
      .on("wheel", this._setMaxSpellUses.bind(this))
      .on("click", (event) => {
        this._onSpanTextInput(event, this._setMaxSpellUses.bind(this));
      });

    // Set spell level uses for spontaneous spellbooks
    html
      .find(".spell-uses .spell-slots.spontaneous span.text-box")
      .on("wheel", this._adjustActorPropertyBySpan.bind(this))
      .on("click", (event) => {
        this._onSpanTextInput(event, this._adjustActorPropertyBySpan.bind(this));
      });
    // Set base amount of spell uses for a given spell level
    html.find(".spell-uses .spell-max span.text-box").on("click", (event) => {
      this._onSpanTextInput(event, this._adjustActorPropertyBySpan.bind(this));
    });

    // Set spell point amount
    html
      .find(".spell-points-current .value span.text-box")
      .on("wheel", this._adjustActorPropertyBySpan.bind(this))
      .on("click", (event) => {
        this._onSpanTextInput(event, this._adjustActorPropertyBySpan.bind(this));
      });

    html.find(".spellcasting-concentration.rollable").click(this._onRollConcentration.bind(this));

    html.find(".spellcasting-cl.rollable").click(this._onRollCL.bind(this));

    /* -------------------------------------------- */
    /*  Buffs
    /* -------------------------------------------- */

    html
      .find(".item-detail.item-active input[type='checkbox']")
      .off("change")
      .on("change", this._setItemActive.bind(this));

    html
      .find(".item-detail.item-level span.text-box")
      .on("wheel", this._setBuffLevel.bind(this))
      .on("click", (event) => {
        this._onSpanTextInput(event, this._setBuffLevel.bind(this));
      });

    // Toggle condition
    html.find(".condition .checkbox").click(this._onToggleCondition.bind(this));
    html.find(".condition .checkbox").on("contextmenu", this._onEditCondition.bind(this));

    /* -------------------------------------------- */
    /*  Skills
    /* -------------------------------------------- */

    html.find(".skill-lock-button").on("click", this._onToggleSkillLock.bind(this));
  }

  /**
   * Handle extended tooltip on hover activation.
   *
   * Async to reduce UX impact.
   *
   * @private
   * @param {Event} event
   */
  async _activateExtendedTooltip(event) {
    const el = event.currentTarget;
    const id = el.dataset.tooltipExtended;
    if (!id) return;

    const context = { actor: this.actor, bonusTypes: pf1.config.bonusTypes, config: pf1.config };
    await this._getTooltipContext(id, context);

    context.sources = context.sources?.filter((list) => list.sources?.length > 0);

    if (
      !(
        context.header ||
        context?.paths?.length > 0 ||
        context?.sources?.length > 0 ||
        context?.details?.length > 0 ||
        context?.notes?.length > 0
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

    game.tooltip.activate(el, {
      html: template.content,
      cssClass: "pf1 extended",
      direction: el.dataset.tooltipDirection || undefined,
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

    const getNotes = async (context, all = true) =>
      (await actor.getContextNotesParsed(context, { all, rollData: lazy.rollData, roll: false })).map((n) => n.text);

    let header, subHeader;
    const details = [];
    const paths = [];
    const sources = [];
    let notes;

    const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(fullId);
    const { id, detail } = re?.groups ?? {};

    switch (id) {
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

        const isMetricDist = pf1.utils.getDistanceSystem() === "metric";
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

        const allSources = actor.getSourceDetails(`system.attributes.ac.${detail}.total`);
        allSources.sort((a, b) => a.disabled - b.disabled); // Move disabled to the end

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

        if (armor.length) {
          sources.push({
            label: game.i18n.localize("PF1.AC.Armor.Short"),
            sources: armor,
          });
        }
        if (shield.length) {
          sources.push({
            label: game.i18n.localize("PF1.AC.Shield.Short"),
            sources: shield,
          });
        }
        if (natural.length) {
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

        const hasAbility = ability.base !== null;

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
        this.actor.itemTypes.equipment
          .filter((item) => item.isActive)
          .reduce((cur, item) => {
            const itemASF = item.system.spellFailure || 0;
            if (itemASF > 0) asfSources.push({ name: item.name, value: `${itemASF}%` });
            return cur + itemASF;
          }, 0);

        if (asfSources.length) {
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
          const isMetricDist = pf1.utils.getDistanceSystem() === "metric";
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
        switch (target) {
          case "level":
            paths.push({
              path: `@classes.${item.system.tag}.level`,
              value: lazy.rollData.classes[item.system.tag].level,
            });
            if (item.subType === "mythic") {
              paths.push({
                path: `@classes.${item.system.tag}.mythicTier`,
                value: lazy.rollData.classes[item.system.tag].mythicTier,
              });
            } else {
              paths.push({
                path: `@classes.${item.system.tag}.unlevel`,
                value: lazy.rollData.classes[item.system.tag].unlevel,
              });
            }
            break;
          case "resources": {
            if (!item.isCharged || item.isSingleUse) return;

            paths.push({ path: `@resources.${item.system.tag}.value`, value: item.system.uses?.value });
            if (item.system.uses?.max > 0) {
              paths.push({ path: `@resources.${item.system.tag}.max`, value: item.system.uses?.max });
            }
            break;
          }
          case "attacks": {
            const action = item.defaultAction;
            if (!action?.hasAttack) return;
            const attacks =
              action
                ?.getAttacks({ full: true, resolve: true, conditionals: true, bonuses: true })
                ?.map((atk) => atk.bonus)
                .sort((a, b) => b - a) ?? [];

            if (attacks.length == 0) return;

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

            sources.push({ sources: dmgSources });

            sources.push({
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
            });

            /*
            const hasOptionalConditionals = action?.conditionals.find((c) => !c.default);
            if (hasOptionalConditionals) {
              // <span class="span3">+ {{localize "PF1.Conditionals"}}</span>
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
              ...(action.range ?? {}),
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

        sources.push({
          label: game.i18n.localize("PF1.CarryStrength"),
          sources: actor.getSourceDetails("system.details.carryCapacity.bonus.total"),
          untyped: true,
        });
        sources.push({
          label: game.i18n.localize("PF1.CarryMultiplier"),
          sources: [...actor.getSourceDetails("system.details.carryCapacity.multiplier.total"), ...bonusMults],
          decimals: 1,
          untyped: true,
        });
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
        this.actor.changes
          .filter((c) => c.target === "bonusFeats")
          .forEach((c) => {
            if (c.parent || c.flavor) {
              featSources.push({
                name: c.parent?.name ?? c.flavor,
                value: c.value,
              });
            }
          });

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

        this.actor.itemTypes.class
          .filter((cls) => cls.system.subType !== "mythic")
          .forEach((cls) => {
            // Favoured Class Bonus
            // Apply FCB regardless if mindless if user applied such
            if (pf1.config.favoredClassTypes.includes(cls.subType)) {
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
            if (isMindless) return;

            const hd = cls.hitDice;
            if (hd === 0) return;

            // Background skills
            if (useBGSkills && pf1.config.backgroundSkillClasses.includes(cls.subType)) {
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
          });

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
        const spellbook = system.attributes?.spells?.spellbooks?.[bookId];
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
              sources: actor.getSourceDetails(`system.attributes.spells.spellbooks.${bookId}.cl.total`),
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
              sources: actor.getSourceDetails(`system.attributes.spells.spellbooks.${bookId}.cl.total`),
              untyped: true,
            });
            notes = await getNotes(`spell.cl.${bookId}`);
            break;
          case "concentration": {
            paths.push({
              path: `@spells.${bookId}.concentration.total`,
              value: spellbook.concentration?.total,
            });
            sources.push({
              sources: actor.getSourceDetails(`system.attributes.spells.spellbooks.${bookId}.concentration.total`),
              untyped: true,
            });
            notes = await getNotes(`spell.concentration.${bookId}`);
            break;
          }
          case "range": {
            const unit = subTarget;
            paths.push({
              path: `@spells.${bookId}.range.${unit}`,
              value: spellbook.range?.[unit],
              unit:
                pf1.utils.getDistanceSystem() === "metric"
                  ? pf1.config.measureUnitsShort.m
                  : pf1.config.measureUnitsShort.ft,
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
              const types = action.damage?.parts?.map((d) => d.names).flat() ?? [];

              if (types.length) {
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
              }
            );

            sources.push({
              sources: [
                {
                  name: game.i18n.localize("PF1.Size"),
                  value: Object.values(pf1.config.sizeMods)[system.traits.size.value],
                },
              ],
            });

            sources.push({ sources: actor.getSourceDetails("system.attributes.attack.general") });
            sources.push({ sources: actor.getSourceDetails(`system.attributes.attack.${subTarget}`) });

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
   * @protected
   * @param {Event} event - Triggering event
   * @param {Function} callback - Submission handler
   * @param {number} displayValue - An alternate value to fill in the input field
   */
  _onSpanTextInput(event, callback, displayValue = null) {
    const el = event.target;
    const parent = el.parentElement;

    const isNumber = el.dataset.dtype === "Number" || el.type === "number";

    // Replace span element with an input (text) element
    const newEl = document.createElement("INPUT");
    newEl.type = "text";
    // Copy data props
    for (const [key, value] of Object.entries(el.dataset)) {
      newEl.dataset[key] = value;
    }

    if (isNumber) newEl.size = 12; // HTML defaults to 20

    const noCap = el.classList.contains("no-value-cap");
    const name = el.getAttribute("name"); // span has no .name attribute even if name="" is used

    let prevValue = 0,
      maxValue;

    if (name) {
      newEl.setAttribute("name", name);
      prevValue = displayValue || foundry.utils.getProperty(this.actor, name) || 0;
      if (name.endsWith(".value") && !noCap && isNumber) {
        const maxName = name.replace(/\.value$/, ".max");
        maxValue = foundry.utils.getProperty(this.actor, maxName);
      }
    } else {
      if (!el.classList.contains("placeholder")) {
        prevValue = isNumber ? parseFloat(el.innerText || "0") : el.innerText || "";
      }
    }

    // Add constraints if they exist
    if (el.dataset.min) newEl.min = el.dataset.min;
    if (el.dataset.step) newEl.step = el.dataset.step;
    if (el.dataset.max) newEl.max = el.dataset.max;

    // Set value of new input element
    newEl.value = `${prevValue || 0}`;

    // Toggle classes
    const forbiddenClasses = ["placeholder", "direct", "allow-relative"];
    for (const cls of el.classList) {
      if (!forbiddenClasses.includes(cls)) newEl.classList.add(cls);
    }

    const allowRelative = el.classList.contains("allow-relative"),
      clearValue = isNumber ? parseFloat(el.dataset.clearValue || "0") : "";

    // Replace span with input element
    parent.replaceChild(newEl, el);

    let changed;
    newEl.addEventListener(
      "change",
      (event) => {
        event.preventDefault();
        event.stopPropagation(); // Prevent Foundry acting on this
        changed = true;

        let newValue;
        if (allowRelative) {
          newValue = pf1.utils.internal.adjustNumberByStringCommand(prevValue, newEl.value, maxValue, clearValue);
          newEl.value = newValue;
        } else {
          newValue = parseFloat(newEl.value || "0");
        }

        // Reset if nothing changed
        if (newValue === prevValue) {
          parent.replaceChild(el, newEl);
        }
        // Pass it to callback
        else {
          newEl.readOnly = true;
          callback(event, el);
        }
      },
      { once: true }
    );

    newEl.addEventListener(
      "focusout",
      (event) => {
        if (changed) return;

        const newValue = parseFloat(newEl.value || "0");
        if (newValue === prevValue) {
          parent.replaceChild(el, newEl);
        }
      },
      { passive: true, once: true }
    );

    // Select text inside new element
    newEl.focus();
    newEl.select();
  }

  /**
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
   * @param {DragEvent} event - Drag start event
   * @param {"bab"|"cmb"|"defenses"|"concentration"|"cl"|"initiative"|"abilityScore"|"attack"} type
   * @param {string} [subType] Type specific subtype
   */
  _onDragMiscStart(event, type, subType) {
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
        result.attack = subType;
        break;
      default:
        throw new Error(`Unrecognized drag source: ${type}`);
    }

    event.dataTransfer.setData("text/plain", JSON.stringify(result));
  }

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
   * @param _i
   * @param {HTMLElement} ul
   */
  _initializeFilterItemList(_i, ul) {
    const filters = ul.querySelectorAll(".filter-rule");
    for (const li of filters) {
      const set = (this._filters.sections[li.dataset.category] ??= new Set());
      if (set.has(li.dataset.filter)) li.classList.add("active");
    }
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  async _onRest(event) {
    event.preventDefault();

    const skipDialog = pf1.documents.settings.getSkipActionPrompt();
    if (skipDialog) {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await this.actor.performRest({ verbose: true });
      } finally {
        button.disabled = false;
      }
    } else {
      const app = Object.values(this.actor.apps).find((app) => app instanceof ActorRestDialog);
      if (app) {
        app.render(true);
        app.bringToFront();
      } else new ActorRestDialog({ document: this.actor }).render({ force: true });
    }
  }

  /* -------------------------------------------- */

  /**
   * Handle rolling of an item from the Actor sheet, obtaining the Item instance and dispatching to it's roll method
   *
   * @param event
   * @private
   */
  _onItemCard(event) {
    event.preventDefault();
    event.stopPropagation();

    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (item == null) return;
    return item.displayCard(undefined, { token: this.token });
  }

  _mouseWheelAdd(event, el) {
    const isInput = el.tagName === "INPUT";
    const { originalEvent } = event;

    if (originalEvent && originalEvent instanceof WheelEvent && originalEvent.ctrlKey) {
      event.preventDefault();
      const value = (isInput ? parseFloat(el.value) : parseFloat(el.innerText)) || 0;
      if (Number.isNaN(value)) return;

      const increase = -Math.sign(originalEvent.deltaY);
      const amount = parseFloat(el.dataset.wheelStep) || 1;

      if (isInput) {
        el.value = value + amount * increase;
      } else {
        el.innerText = (value + amount * increase).toString();
      }
    }
  }

  _setItemUses(event) {
    if (!(event.originalEvent instanceof MouseEvent)) event.preventDefault();
    const el = event.currentTarget;

    this._mouseWheelAdd(event, el);

    // Update on lose focus
    if (event.originalEvent instanceof MouseEvent) {
      el.addEventListener("pointerleave", this._commitItemUsesBound, { passive: true, once: true });
    } else {
      this._commitItemUses(event);
    }
  }

  /**
   * Commit changes from {@link _setItemUses}
   *
   * @internal
   * @param {Event} event
   * @returns {Promise}
   */
  async _commitItemUses(event) {
    const el = event.currentTarget;
    /** @type {string} */
    const itemId = el.closest(".item").dataset.itemId;
    /** @type {ItemPF} */
    const item = this.actor.items.get(itemId);

    const value = el.tagName === "INPUT" ? Number(el.value) : Number(el.innerText);

    return item.addCharges(value - item.charges);
  }
  _commitItemUsesBound = this._commitItemUses.bind(this); // To avoid multiple anonymous function registrations

  _setSpellUses(event) {
    if (!(event.originalEvent instanceof MouseEvent)) event.preventDefault();
    const el = event.currentTarget;
    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    this._mouseWheelAdd(event, el);

    const prevValue = item.system.preparation?.value ?? 0;
    const value = el.tagName === "INPUT" ? Number(el.value) : Number(el.innerText);

    this.setItemUpdate(item.id, "system.preparation.value", value);
    if (prevValue < value) {
      const maxValue = item.system.preparation.max ?? 0;
      this.setItemUpdate(item.id, "system.preparation.max", Math.max(maxValue, value));
    }

    // Update on lose focus
    if (event.originalEvent instanceof MouseEvent) {
      el.addEventListener("pointerleave", () => this._updateItems(), { passive: true, once: true });
    } else this._updateItems();
  }

  _setMaxSpellUses(event) {
    if (!(event.originalEvent instanceof MouseEvent)) event.preventDefault();
    const el = event.currentTarget;
    const itemId = el.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    this._mouseWheelAdd(event, el);

    const prevValue = item.system.preparation?.max ?? 0;
    const value = el.tagName === "INPUT" ? Number(el.value) : Number(el.innerText);
    this.setItemUpdate(item.id, "system.preparation.max", Math.max(0, value));
    if (prevValue > value) {
      const curValue = item.system.preparation.value ?? 0;
      this.setItemUpdate(item.id, "system.preparation.value", Math.min(curValue, value));
    }
    if (value < 0) {
      el.tagName === "INPUT" ? (el.value = 0) : (el.innerText = 0);
    }

    // Update on lose focus
    if (event.originalEvent instanceof MouseEvent) {
      el.addEventListener("pointerleave", () => this._updateItems(), { passive: true, once: true });
    } else this._updateItems();
  }

  async _adjustActorPropertyBySpan(event, oldEl) {
    if (!(event.originalEvent instanceof MouseEvent)) event.preventDefault();
    const el = event.currentTarget;
    this._mouseWheelAdd(event, el);

    // Get base value
    const rawValue = el.tagName === "INPUT" ? el.value : el.innerText;
    let value = el.dataset.dtype === "String" ? rawValue : Number(rawValue);

    // Adjust value if needed
    const name = el.getAttribute("name"); // .name is not available on non-inputs
    if (name?.match(/^system\.abilities\.([a-zA-Z0-9]+)\.value$/)) {
      if (Number.isNaN(parseInt(value))) value = null;
      else value = parseInt(value);
    }

    // Add constraints if any
    if (el.min) value = Math.max(Number(el.min), value);
    if (el.max) value = Math.min(Number(el.max), value);
    if (el.step) value = value.toNearest(Number(el.step));

    let updateData;
    if (name) {
      if (value === foundry.utils.getProperty(this.actor, name)) {
        // Restore input
        if (oldEl) el.parentElement.replaceChild(oldEl, el);
        return;
      }
      updateData = { [name]: value };
    }
    // Values that depend on transformations
    else if (el.dataset.for) {
      // TODO: Use el.dataset.type to apply transformations here and check for changed values with those
      updateData = { [el.dataset.for]: value };
    }

    // Update on lose focus
    if (event.originalEvent instanceof MouseEvent) {
      // When is this ever used?
      el.addEventListener("pointerleave", async (event) => this._updateObject(event, this._getSubmitData(updateData)), {
        once: true,
      });
    } else {
      const rv = await this._updateObject(event, this._getSubmitData(updateData));
      // No update, restore old element
      if (!rv && oldEl) el.parentElement.replaceChild(oldEl, el);
    }
  }

  _setBuffLevel(event) {
    if (!(event.originalEvent instanceof MouseEvent)) event.preventDefault();
    const el = event.currentTarget;
    const itemId = el.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    this._mouseWheelAdd(event, el);
    const value = el.tagName === "INPUT" ? Number(el.value) : Number(el.innerText);

    this.setItemUpdate(item.id, "system.level", value);

    if (event.originalEvent instanceof MouseEvent) {
      el.addEventListener("pointerleave", () => this._updateItems(), { passive: true, once: true });
    } else this._updateItems();
  }

  _hideShowElement(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const target = this.element.find(`.${a.dataset.for}`);

    if (target.hasClass("hidden")) {
      $(a).find("i").removeClass("fa-arrow-circle-down").addClass("fa-arrow-circle-up");
      target.removeClass("hidden");
      target.hide();
      target.slideDown(200);

      this._hiddenElems[a.dataset.for] = false;
    } else {
      $(a).find("i").removeClass("fa-arrow-circle-up").addClass("fa-arrow-circle-down");
      target.slideUp(200, () => target.addClass("hidden"));

      this._hiddenElems[a.dataset.for] = true;
    }
  }

  _onToggleCondition(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const conditionId = a.dataset.conditionId;

    const immunities = this.actor.getConditionImmunities();

    if (immunities.has(conditionId)) {
      if (!this.actor.statuses.has(conditionId)) {
        return void ui.notifications.warn(
          game.i18n.format("PF1.Warning.ImmuneToCondition", {
            name: this.actor.name,
            condition: pf1.registry.conditions.get(conditionId)?.name || conditionId,
          })
        );
      }
    }

    this.actor.toggleCondition(conditionId);
  }

  async _onEditCondition(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const conditionId = a.dataset.conditionId;
    const cond = pf1.registry.conditions.get(conditionId);
    if (!cond) throw new Error(`Invalid condition ID: ${conditionId}`);

    const immunities = this.actor.getConditionImmunities();

    if (immunities.has(conditionId)) {
      if (!this.actor.statuses.has(conditionId)) {
        return void ui.notifications.warn(
          game.i18n.format("PF1.Warning.ImmuneToCondition", {
            name: this.actor.name,
            condition: pf1.registry.conditions.get(conditionId)?.name || conditionId,
          })
        );
      }
    }

    let ae;

    if (this.actor.statuses.has(conditionId)) {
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

    const { bottom, left } = a.getBoundingClientRect();

    const rounds = await pf1.utils.dialog.getNumber({
      title: cond.name + " – " + game.i18n.localize("PF1.Duration"),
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
   * @param {MouseEvent} event
   */
  _onToggleSkillLock(event) {
    event.preventDefault();
    this._skillsLocked = !this._skillsLocked;

    const target = event.currentTarget;
    target.classList.toggle("unlocked", !this._skillsLocked);

    const tab = target.closest(".tab");
    tab.classList.toggle("locked", this._skillsLocked);

    tab.querySelectorAll(".lockable").forEach((el) => {
      if (["INPUT", "SELECT"].includes(el.tagName)) {
        el.disabled = this._skillsLocked;
      } else {
        el.classList.toggle("hide-contents", this._skillsLocked);
      }
    });
  }

  /**
   * Handle opening a compendium browser
   *
   * @private
   * @param {Event} event   The originating click event
   */
  _onOpenCompendiumBrowser(event) {
    event.preventDefault();
    const a = event.currentTarget;

    const [cat0, cat1] = a.dataset.source?.split(".") ?? [];

    const cfg = pf1.config.sheetSections[cat0]?.[cat1]?.browse ?? {
      category: a.dataset.category || cat0,
      type: a.dataset.type,
    };

    const browser = pf1.applications.compendiums[cfg.category];
    if (!browser) throw new Error(`Could not find "${cfg.category}" browser`);

    const filters = {};

    // Basic filters
    for (const [key, value] of Object.entries(cfg)) {
      if (["level", "category"].includes(key)) continue;
      filters[key] = (Array.isArray(value) ? value : [value]).filter((i) => i);
      if (key === "classType" && this.actor.type === "npc") {
        filters[key] = [...filters[key], "npc", "racial"];
      }
    }

    // Inline filter customization
    const custom = a.dataset.filters;
    if (custom) {
      const parts = custom.split(";");
      for (const part of parts) {
        const [key, value] = part.split("=");
        filters[key] = value.split(",");
      }
    }

    // Special handling for level
    if (cfg.level && a.dataset.level) {
      filters.level = a.dataset.level;
      const bookId = a.closest("[data-group][data-tab]")?.dataset.tab;
      if (bookId) {
        const clsId = this.actor.system.attributes?.spells?.spellbooks?.[bookId]?.class;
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
   * @param {Event} event   The originating click event
   * @private
   */
  async _onOpenCompendiumEntry(event) {
    const uuid = event.currentTarget.dataset.compendiumEntry;

    pf1.utils.openJournal(uuid);
  }

  _onRollConcentration(event) {
    event.preventDefault();

    const spellbookKey = $(event.currentTarget).closest(".spellbook-group").data("tab");
    this.actor.rollConcentration(spellbookKey, { token: this.token });
  }

  _onRollCL(event) {
    event.preventDefault();

    const spellbookKey = $(event.currentTarget).closest(".spellbook-group").data("tab");
    this.actor.rollCL(spellbookKey, { token: this.token });
  }

  _setItemActive(event) {
    event.preventDefault();
    const el = event.currentTarget;
    const state = el.checked;
    const itemId = el.closest(".item").dataset.itemId;

    this.actor.items.get(itemId).setActive(state);
  }

  _onLevelUp(event) {
    event.preventDefault();
    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    return pf1.applications.LevelUpForm.increaseLevel(this.actor, item, { token: this.token });
  }

  /* -------------------------------------------- */

  /**
   * @param {JQuery.ClickEvent<HTMLElement>} event - The click event on the item
   * @private
   */
  _onItemSummary(event) {
    event.preventDefault();
    const li = event.target.closest(".item[data-item-id]");
    this.openItemSummary(li);
  }

  /**
   * Toggle inline display of an item's summary/description by expanding or hiding info div
   *
   * @protected
   * @param {JQuery<HTMLElement>} elem - The element to open. Likely will have the `item` class in CSS.
   * @param {boolean} [instant=false] - Whether to instantly show the expansion (true), or animate it (false)
   */
  async openItemSummary(elem, { instant = false, rollData } = {}) {
    // Check whether pseudo-item belongs to another collection
    const itemId = elem.dataset.itemId;
    const item = this.actor.items.get(itemId);

    const listEl = elem.closest(".item-list[data-list]");
    const list = listEl?.dataset.list;
    const tab = listEl?.closest(".tab[data-tab]").dataset.tab;
    const expandedId = `${tab}.${list}.${itemId}`;

    rollData ??= item.defaultAction?.getRollData() ?? item.getRollData();

    // Toggle summary
    if (elem.classList.contains("expanded")) {
      this._expandedItems.delete(expandedId);
      const summary = elem.querySelector(".item-summary");
      summary.inert = true;
      if (instant) summary.remove();
      else $(summary).slideUp(200, () => summary.remove());
    } else {
      const templateData = await item.getChatData({ chatcard: false, extended: true, rollData });

      // Clear empty prop lists
      templateData.properties = templateData.properties.filter((p) => p.value);

      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/actors/parts/actor-item-summary.hbs",
        templateData
      );
      let div = document.createElement("div");
      div.innerHTML = await CONFIG.ux.TextEditor.enrichHTML(content, {
        rollData,
        secrets: this.actor.isOwner,
        evaluate: false,
      });
      div = div.firstElementChild; // The template has only one root element

      if (!instant) $(div).hide();
      elem.append(div);
      if (!instant) $(div).slideDown(200);

      this._expandedItems.add(expandedId);
    }
    elem.classList.toggle("expanded");
  }

  /**
   * Makes a readonly text input editable, and focus it.
   *
   * @private
   * @param {Event} event
   */
  _onInputText(event) {
    event.preventDefault();
    const elem = event.target;

    if (!elem || elem?.disabled) return;

    elem.readOnly = false;
    const value = foundry.utils.getProperty(this.actor, elem.name);

    const origValue = elem.value;
    elem.value = value;

    let changed = false;

    const wheelEvent = event instanceof WheelEvent;
    if (wheelEvent) {
      this._mouseWheelAdd(event, elem);
    } else {
      elem.select();
    }

    const ac = new AbortController();

    const handler = (event) => {
      // Clear selection if any
      const s = document.getSelection();
      if (s.anchorNode === elem || s.anchorNode === elem.parentElement) s.removeAllRanges();

      ac.abort();

      changed ||= `${value}` !== elem.value;

      if (changed) {
        this._onSubmit(event);
      } else {
        elem.readOnly = true;
        elem.value = origValue;
      }
    };
    const keyHandler = (event) => {
      if (event.key === "Enter") {
        changed = true;
        handler(event);
      }
    };

    if (wheelEvent) {
      elem.addEventListener("pointerout", handler, { passive: true, signal: ac.signal });
      changed = true;
    } else {
      elem.addEventListener("focusout", handler, { passive: true, signal: ac.signal });
      elem.addEventListener("keydown", keyHandler, { passive: true, signal: ac.signal });
    }
    elem.addEventListener("click", handler, { passive: true, signal: ac.signal });
  }

  /* -------------------------------------------- */

  async _onArbitrarySkillCreate(event) {
    event.preventDefault();
    const skillId = $(event.currentTarget).parents(".skill").attr("data-skill");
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

  async _onSkillCreate(event) {
    event.preventDefault();
    const isBackground = $(event.currentTarget).parents(".skills-list").attr("data-background") === "true";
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

  _onSkillEdit(event) {
    event.preventDefault();
    const el = event.target.closest(".skill");
    const mainSkillId = el.dataset.skill;
    const subSkillId = el.dataset.subSkill;

    return this._editSkill(mainSkillId, subSkillId);
  }

  async _onSkillDelete(event) {
    event.preventDefault();
    const el = event.target.closest(".skill");
    const mainSkillId = el.dataset.skill;
    const subSkillId = el.dataset.subSkill;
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
    if (!getSkipActionPrompt()) {
      confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.format("PF1.DeleteSkillTitle", { name: info.fullName }), icon: "fa-solid fa-trash" },
        content: `<p>${game.i18n.localize("PF1.DeleteSkillConfirmation")}</p>`,
        modal: true, // Prevent other interactions until this dialog is resolved,
      });
    }
    if (confirm) deleteSkill();
  }

  async _onPointBuyCalculator(event) {
    event.preventDefault();

    const app = Object.values(this.actor.apps).find((app) => app instanceof PointBuyCalculator);
    if (app) {
      app.render(true);
      app.bringToFront();
    } else new PointBuyCalculator({ document: this.actor }).render({ force: true });
  }

  async _onSensesSelector(event) {
    event.preventDefault();

    const app = Object.values(this.actor.apps).find((app) => app instanceof pf1.applications.SensesSelector);
    if (app) {
      app.render(true);
      app.bringToFront();
    } else {
      new pf1.applications.SensesSelector({ document: this.actor }).render({ force: true });
    }
  }

  async _onControlAlignment(event) {
    event.preventDefault();
    const a = event.currentTarget;

    const items = Object.entries(pf1.config.alignmentsShort).map(([value, label]) => ({ value, label }));
    const w = new Widget_ItemPicker(
      (alignment) => {
        this.actor.update({ "system.details.alignment": alignment });
      },
      { items, columns: 3 }
    );
    w.render($(a));
  }

  /**
   * Activate an item from item control button.
   *
   * @param {MouseEvent} event Click event
   */
  _itemActivationControl(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const itemId = a.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);

    item.use({ ev: event, token: this.token });
  }

  async _quickChangeItemQuantity(event, add = 1) {
    event.preventDefault();
    if (event.shiftKey) add *= 5;
    if (event.ctrlKey) add *= 10;

    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    const curQuantity = item.system.quantity || 0;
    let newQuantity = Math.max(0, curQuantity + add);

    if (item.type === "container") newQuantity = Math.min(newQuantity, 1);

    item.update({ "system.quantity": newQuantity });
  }

  async _quickEquipItem(event) {
    event.preventDefault();
    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    item.setActive(!item.activeState);
  }

  async _quickCarryItem(event) {
    event.preventDefault();
    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (item.isPhysical) {
      item.update({ "system.carried": !item.system.carried });
    }
  }

  async _quickIdentifyItem(event) {
    event.preventDefault();

    if (!game.user.isGM) {
      return void ui.notifications.error(game.i18n.localize("PF1.Error.CantIdentify"));
    }
    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    if (item.isPhysical) {
      item.update({ "system.identified": !item.system.identified });
    }
  }

  async _itemPreparedToggle(event) {
    event.preventDefault();
    const el = event.currentTarget;

    const itemId = el.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);
    const property = el.dataset.name;

    const updateData = { system: {} };
    foundry.utils.setProperty(updateData.system, property, foundry.utils.getProperty(item.system, property) ? 0 : 1);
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

    delete itemData.system.links?.children;
    delete itemData.system.links?.charges;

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
      if (unidentified?.name && CONFIG.Item.documentClasses[itemData.type]?.isPhysical) {
        const unidentNames = new Set(relatedItems.map((i) => i.getName(true))); // Player visible names instead of unidentified names
        unidentified.name = searchUnusedName(unidentified.name, unidentNames);
      }
    }
  }

  async _duplicateItem(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const itemId = a.closest(".item[data-item-id]").dataset.itemId;
    const item = this.actor.items.get(itemId);
    const itemData = item.toObject();

    this._prepareDuplicateItem(itemData, { original: item });

    await Item.implementation.create(itemData, { parent: this.actor, renderSheet: true });
  }

  _quickAction(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const itemId = a.dataset.itemId;
    const item = this.actor.items.get(itemId);
    if (!item) return;

    return item.use({ token: this.token });
  }

  _convertCurrency(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const currencyType = a.dataset.type;
    const category = a.dataset.category;

    this.actor.convertCurrency(category, currencyType);
  }

  /**
   * Handle creating a new Owned Item for the actor using initial data defined in the HTML dataset
   *
   * @private
   * @param {Event} event
   */
  _onItemCreate(event) {
    event.preventDefault();
    const el = event.currentTarget;

    const [categoryId, sectionId] = el.dataset.create?.split(".") ?? [];
    const createData = foundry.utils.deepClone(pf1.config.sheetSections[categoryId]?.[sectionId]?.create);
    if (!createData) throw new Error(`No creation data found for "${categoryId}.${sectionId}"`);

    const type = createData.type || el.dataset.type;
    const subType = createData.system?.subType;

    createData.name = Item.implementation.defaultName({ type, subType, parent: this.actor });
    const newItem = new Item.implementation(createData);

    // Add type specific data
    switch (type) {
      case "spell": {
        newItem.updateSource({
          system: {
            level: parseInt(el.dataset.level),
            spellbook: el.dataset.book,
          },
        });
        break;
      }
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
   * Handle editing an existing Owned Item for the Actor
   *
   * @param {Event} event   The originating click event
   * @private
   */
  _onItemEdit(event) {
    event.preventDefault();
    const li = event.currentTarget.closest(".item");
    const item = this.actor.items.get(li.dataset.itemId);

    item.sheet.render(true, { focus: true });
  }

  /**
   * Handle deleting an existing Owned Item for the Actor
   *
   * @private
   * @param {Event} event   The originating click event
   * @returns {Promise<*>} - Promise for when the interaction completes
   */
  async _onItemDelete(event) {
    event.preventDefault();

    const button = event.currentTarget;
    if (button.disabled) return;

    const li = event.currentTarget.closest(".item");
    const item = this.actor.items.get(li.dataset.itemId);

    button.disabled = true;

    if (getSkipActionPrompt()) return item.delete();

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
    if (item.type === "class") {
      const associations = item.getFlag("pf1", "links.classAssociations") ?? {};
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

    button.disabled = false;
  }

  async _onItemGive(event) {
    event.preventDefault();

    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    const targets = game.actors.filter(
      (a) => a !== this.actor && a.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED)
    );
    if (targets.length === 0) ui.notifications.warn("PF1.Error.NoGiftTargets", { localize: true });

    const target = await pf1.utils.dialog.getActor({
      window: {
        title: game.i18n.localize("PF1.GiveItemToActor"),
      },
      actors: targets,
    });

    if (!target) return; // No actor chosen

    if (target.isOwner) {
      const itemData = item.toObject();
      delete itemData.system?.links?.children;
      const newItem = await Item.implementation.create(itemData, { parent: target });
      // Delete only if item was successfully created
      if (newItem) await item.delete();
    } else {
      game.socket.emit("system.pf1", {
        eventType: "giveItem",
        targetActor: target.uuid,
        item: item.uuid,
      });
      // Deleting will be performed on the gm side as well to prevent race conditions
    }
  }

  async _onItemSplit(event) {
    event.preventDefault();

    const itemId = event.currentTarget.closest(".item").dataset.itemId;
    const item = this.actor.items.get(itemId);

    const quantity = item.system.quantity;
    if (quantity < 2) throw new Error("Can't split stack with less than 2 items");

    const options = {
      total: quantity,
      title: game.i18n.format("PF1.Dialog.SplitItem.Title", { name: item.name }),
    };

    // Position the dialog near click location
    const clickEl = event.target.getBoundingClientRect();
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

    this._prepareDuplicateItem(itemData, { rename: false, original: item });

    await Item.implementation.createDocuments([itemData], { parent: this.actor });
    await item.update({ "system.quantity": keep });
  }

  /**
   * Handle rolling an Ability check, either a test or a saving throw
   *
   * @protected
   * @param {Event} event   The originating click event
   */
  _onRollAbilityTest(event) {
    event.preventDefault();

    /** @type {AbilityId} */
    const ability = event.currentTarget.closest(".ability").dataset.ability;
    this.actor.rollAbilityTest(ability, { token: this.token });
  }

  /**
   * Roll basic BAB check
   *
   * @protected
   * @param {Event} event
   */
  _onRollBAB(event) {
    event.preventDefault();

    this.actor.rollBAB({ token: this.token });
  }

  /**
   * Roll generic attack
   *
   * @protected
   * @param {Event} event
   */
  _onRollAttack(event) {
    event.preventDefault();
    /** @type {HTMLElement} */
    let el = event.target;
    if (!el.classList.contains("rollable")) el = el.closest(".rollable");

    const maneuver = el.dataset.type !== "weapon";
    const ranged = el.dataset.ranged === "true";

    this.actor.rollAttack({ maneuver, ranged, token: this.token });
  }

  /**
   * Roll initiative
   *
   * @protected
   * @param {Event} event
   */
  _onRollInitiative(event) {
    event.preventDefault();

    this.actor.rollInitiative({
      createCombatants: true,
      rerollInitiative: game.user.isGM,
      token: this.token,
    });
  }

  /**
   * Roll saving throw
   *
   * @protected
   * @param {Event} event
   */
  _onRollSavingThrow(event) {
    event.preventDefault();

    /** @type {SaveId} */
    const saveId = event.currentTarget.closest(".saving-throw").dataset.savingthrow;
    this.actor.rollSavingThrow(saveId, { token: this.token });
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
    const [items, spells, other] = context.items.reduce(
      (arr, item) => {
        if (item.type === "spell") arr[1].push(item);
        else if (item.isPhysical) arr[0].push(item);
        else arr[2].push(item);
        return arr;
      },
      [[], [], []]
    );

    // Organize Spellbook
    let hasASF = false;
    let hasSpellbooks = false;
    const spellbookSections = {};
    const spellbooks = context.system.attributes.spells.spellbooks;
    for (const [bookId, spellbook] of Object.entries(spellbooks)) {
      // Required for spellbook selection in settings
      spellbookSections[bookId] = { ...spellbook };
      // The rest are unnecessary processing if spellbook is not enabled
      if (!spellbook.inUse) continue;
      hasSpellbooks = true;
      const book = spellbookSections[bookId];
      const spellbookSpells = spells.filter((obj) => obj.spellbook === bookId);
      book.sections = this._prepareSpellbook(context, spellbookSpells, bookId);
      book.prepared = spellbookSpells.filter(
        (obj) => obj.preparation.mode === "prepared" && obj.preparation.prepared
      ).length;
      book.rollData = context.rollData.spells[bookId];
      book.classId = spellbook.class;
      book.class = context.rollData.classes[spellbook.class];
      if (spellbook.arcaneSpellFailure) hasASF = true;
    }

    if (hasASF) {
      // TODO: Make ASF proper change target
      const asf = this.actor.itemTypes.equipment
        .filter((item) => item.isActive)
        .reduce((cur, item) => {
          const itemASF = item.system.spellFailure || 0;
          return cur + itemASF;
        }, 0);

      context.asf = {
        total: asf,
      };
    }

    // Class selection list, only used by spellbooks
    if (hasSpellbooks) {
      const lang = game.settings.get("core", "language");
      const allClasses = this.actor.itemTypes.class
        .map((cls) => [cls.system.tag, cls.name])
        .sort(([_0, a], [_1, b]) => a.localeCompare(b, lang));
      allClasses.unshift(["_hd", game.i18n.localize("PF1.HitDie")]);
      context.classList = Object.fromEntries(allClasses);
    }

    // Implant capacity
    const ct = game.settings.get("pf1", "cybertech");
    // All implanted cybertech applies, even disabled as long as they're implanted
    const cybertech = this.actor.itemTypes.implant.filter((i) => i.subType === "cybertech" && i.system.implanted);
    if (ct || cybertech.length) {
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

    if (this.actor.itemTypes.feat.length) {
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
   * @param {object} category - Category data
   * @param {object} section - Section data
   * @param {Set<string>} filters - Active filters
   */
  _filterSection(category, section, filters) {
    // Prepare special filters
    let min = 0;
    section._preparedOnly = filters.has("prepared");
    section._hideEmpty = filters.has("empty");
    if (section._preparedOnly) min += 1;
    if (section._hideEmpty) min += 1;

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
  }

  /**
   * Handle rolling a Skill check
   *
   * @param {Event} event   The originating click event
   * @private
   */
  _onRollSkillCheck(event) {
    event.preventDefault();
    const el = event.target;
    const skill = el.dataset.skill;
    const subSkill = el.dataset.subSkill;
    const skillId = subSkill ? `${skill}.${subSkill}` : skill;

    this.actor.rollSkill(skillId, { token: this.token });
  }

  /* -------------------------------------------- */

  /**
   * Handle toggling of filters to display a different set of owned items
   *
   * @param {Event} event     The click event which triggered the toggle
   * @private
   */
  _onToggleFilter(event) {
    event.preventDefault();

    const li = event.currentTarget;
    const { category, filter } = li.dataset;
    const set = (this._filters.sections[category] ??= new Set());

    const tabLikeFilters = game.settings.get("pf1", "invertSectionFilterShiftBehaviour")
      ? !event.shiftKey
      : event.shiftKey;

    if (tabLikeFilters) {
      for (const f of Array.from(set)) {
        if (f !== filter) {
          set.delete(f);
        }
      }
    }

    if (set.has(filter)) set.delete(filter);
    else set.add(filter);
    this.render();
  }

  _searchFilterCommit(event) {
    const actor = this.actor;
    const search = this._filters.search[event.target.dataset.category].toLowerCase();
    const category = event.target.dataset.category;

    // TODO: Do not refresh if same search term, unless the sheet has updated.
    if (this.effectiveSearch[category] === search && !this.searchRefresh) return;
    this.effectiveSearch[category] = search;
    this.searchRefresh = false;

    const matchSearch = (name) => name.toLowerCase().includes(search); // MKAhvi: Bad method for i18n support.

    $(event.target)
      .closest(".tab")
      .find(".item-list .item")
      .each(function () {
        const jq = $(this);
        if (search?.length > 0) {
          const item = actor.items.get(this.dataset.itemId);
          if (matchSearch(item.name)) jq.show();
          else jq.hide();
        } else jq.show();
      });
  }

  // IME related
  _searchFilterCompositioning(event) {
    this.searchCompositioning = event.type === "compositionstart";
  }

  _searchFilterChange(event) {
    event.preventDefault();
    event.stopPropagation();

    // Accept input only while not compositioning

    const search = event.target.value;
    const category = event.target.dataset.category;
    const changed = this._filters.search[category] !== search;

    if (this.searchCompositioning || changed) clearTimeout(this.searchDelayEvent); // reset
    if (this.searchCompositioning) return;

    //if (unchanged) return; // nothing changed
    this._filters.search[category] = search;

    if (event.type === "input") {
      // Delay search
      if (changed) this.searchDelayEvent = setTimeout(() => this._searchFilterCommit(event), this.searchDelay);
    } else {
      this._searchFilterCommit(event);
    }
  }

  /* -------------------------------------------- */

  /**
   * Handle spawning the ActorTraitSelector application which allows a checkbox of multiple trait options
   *
   * @param {Event} event   The click event which originated the selection
   * @private
   */
  _onTraitSelector(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const label = a.parentElement.querySelector("label");

    const collator = new Intl.Collator(game.i18n.lang, { numeric: true, ignorePunctuation: false });
    const sortTuple = (arr) => arr.sort(([_0, a], [_1, b]) => collator.compare(a, b));

    let choices;
    if (a.dataset.options in pf1.registry) {
      let entries = pf1.registry[a.dataset.options];
      if (a.dataset.resist) entries = entries.filter((e) => e.resist);
      choices = entries.map((e) => [e.id, e.name]);
      sortTuple(choices);
      choices = Object.fromEntries(choices);
    } else {
      choices = pf1.config[a.dataset.options];
    }

    const path = a.dataset.for;

    const options = {
      name: path,
      title: label.innerText,
      subject: a.dataset.options,
      hasCustom: a.dataset.hasCustom !== "false",
      choices,
    };

    const app = Object.values(this.actor.apps).find(
      (app) => app instanceof ActorTraitSelector && app.options.name === options.name
    );
    if (app) {
      app.render(true);
      app.bringToFront();
    } else new ActorTraitSelector({ ...options, document: this.actor }).render({ force: true });
  }

  /**
   * Handle spawning the ActorResistanceSelector application which allows a number entry of multiple trait options
   *
   * @param {Event} event   The click event which originated the selection
   * @private
   */
  _onResistanceSelector(event) {
    event.preventDefault();
    const a = event.currentTarget;

    const options = {
      name: a.dataset.for,
      title: a.innerText,
      fields: a.dataset.fields,
      dtypes: a.dataset.dtypes,
      width: a.dataset.options === "dr" ? 575 : 450,
      isDR: a.dataset.options === "dr",
    };

    const app = Object.values(this.actor.apps).find(
      (app) => app instanceof DamageResistanceSelector && app.options.name === options.name
    );

    if (app) {
      app.render(true);
      app.bringToFront();
    } else {
      new DamageResistanceSelector({ document: this.actor, ...options }).render(true);
    }
  }

  setItemUpdate(id, key, value) {
    let obj = this._itemUpdates.find((o) => o._id === id);
    if (!obj) {
      obj = { _id: id };
      this._itemUpdates.push(obj);
    }

    obj[key] = value;
  }

  /** @override */
  _render(force, options = {}) {
    pf1.applications.utils.saveEditState(this, options);

    return super._render(force, options);
  }

  /** @override */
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

      if (elem) this.openItemSummary(elem, { instant: true });
      // Delete IDs belonging to items no longer found in the actor
      else this._expandedItems.delete(expandedId);
    }

    return jq;
  }

  async _onSubmit(event, { updateData = null, preventClose = false, preventRender = false } = {}) {
    event.preventDefault();

    if (this._itemUpdates?.length) preventRender = true;

    await super._onSubmit(event, { updateData, preventClose, preventRender });

    // Update items
    await this._updateItems();
  }

  async _updateItems() {
    const updates = this._itemUpdates;
    this._itemUpdates = [];

    // Memorize variables in document
    for (const d of updates) {
      const item = this.actor.items.get(d._id);
      if (!item) {
        console.error("Item update for non-existing item:", d._id, d);
        continue;
      }
      delete d._id;
      await item.update(d);
    }
  }

  async _onDropCurrency(event, data) {
    const sourceActor = await fromUuid(data.actorUuid || "");

    const { currency, amount, containerId, alt } = data;

    return new CurrencyTransfer(
      { actor: sourceActor, container: containerId, alt },
      { actor: this.actor, amount: Object.fromEntries([[currency, parseInt(amount)]]) }
    ).render(true);
  }

  /**
   * @override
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
    const rv = await this._onDropItemCreate(itemData);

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
        data.system.size = this.actor.system.traits?.size?.base || "med";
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
    item.constructor._adjustNewItem?.(item, data, true);
  }

  async _onDropItemCreate(itemData) {
    const itemDatas = itemData instanceof Array ? itemData : [itemData];

    const creationData = [];
    for (const itemData of itemDatas) {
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
        const spells = this.actor.system.attributes?.spells?.spellbooks ?? {};
        const spellType = spells[this.currentSpellbookKey]?.kind || "arcane";

        const resultData = await pf1.documents.item.ItemSpellPF.toConsumablePrompt(itemData, {
          spellType,
          actor: this.actor,
          allowSpell: Object.values(spells).some((s) => s.inUse),
        });

        if (resultData) {
          creationData.push(resultData);
          continue;
        } else if (resultData === null) continue;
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
   * @param {*} item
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
      case "weapon":
      case "equipment":
      case "consumable":
      case "loot":
      case "container":
        tabId = "inventory";
        break;
      case "attack":
        tabId = "combat";
        break;
    }

    if (tabId) this.activateTab(tabId, { group: "primary" });
  }

  /**
   * Allow drag start always.
   * Foundry blocks this if sheet is not editable, which blocks copying items.
   *
   * @override
   * @param {string} selector Selector string
   */
  _canDragStart(selector) {
    // Conditionally block currency transfer
    if (selector.includes(".denomination")) return this.isEditable;
    return true;
  }

  _onDragStart(event) {
    const elem = event.target;
    if (elem.classList.contains("denomination")) {
      const isAlt = elem.classList.contains("alt-currency");
      const denomination = elem.dataset.denomination;
      const currency = isAlt ? this.actor.system.altCurrency : this.actor.system.currency;
      const dragData = {
        actorUuid: this.actor.uuid,
        type: "Currency",
        alt: isAlt,
        currency: denomination,
        amount: currency[denomination],
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
    } else if (elem.dataset?.skill) {
      this._onDragSkillStart(event);
    } else if (elem.dataset?.attribute) {
      this._onDragMiscStart(event, elem.dataset.attribute);
    } else if (elem.dataset?.drag) {
      this._onDragMiscStart(event, elem.dataset.drag);
    } else if (elem.dataset?.savingthrow) {
      this._onDragSaveStart(event, elem.dataset.savingthrow);
    } else if (elem.dataset?.ability) {
      this._onDragMiscStart(event, "abilityScore", elem.dataset.ability);
    } else if (elem.dataset?.attack) {
      this._onDragMiscStart(event, "attack", elem.dataset.attack);
    } else {
      super._onDragStart(event);
    }
  }

  _selectOnClick(event) {
    event.preventDefault();
    const el = event.currentTarget;
    el.select();
  }

  _updateObject(event, formData) {
    this.searchRefresh = true;

    return super._updateObject(event, formData);
  }

  calculateTotalItemValue({ inLowestDenomination = false, recursive = false } = {}) {
    const items = this.actor.items.filter((item) => item.isPhysical && item.system.price != null);

    const total = items.reduce((cur, i) => {
      return cur + i.getValue({ recursive, sellValue: 1, inLowestDenomination: true });
    }, 0);

    return inLowestDenomination ? total : total / pf1.config.currency.standardRate;
  }

  calculateSellItemValue({ inLowestDenomination = false, recursive = false } = {}) {
    const items = this.actor.items.filter((o) => o.isPhysical);

    const sellMultiplier = this.actor.getFlag("pf1", "sellMultiplier") || 0.5;

    const total = items.reduce((cur, i) => {
      return cur + i.getValue({ recursive, sellValue: sellMultiplier, inLowestDenomination: true });
    }, 0);

    return inLowestDenomination ? total : total / pf1.config.currency.standardRate;
  }

  /**
   * @override
   * @param {HTMLElement} form
   */
  _disableFields(form) {
    super._disableFields(form);

    // Ensure search inputs are always functional
    for (const el of form.getElementsByTagName("INPUT")) {
      if (el.type === "search") el.disabled = false;
    }
  }
}
