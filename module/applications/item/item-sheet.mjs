import { ActorTraitSelector } from "@app/trait-selector.mjs";
import { SpeedEditor } from "@app/speed-editor.mjs";
import { getSkipActionPrompt } from "@documents/settings.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";
import { FlagSelector } from "@app/flag-selector.mjs";

// Calculate decimal places for correct treatment of custom currencies
const decimalPlaces = (n) => {
  let d = 0;
  while ((n /= 10) >= 1) d++;
  return d;
};

/**
 * Override and extend the core ItemSheet implementation to handle game system specific item types
 *
 * @type {ItemSheet}
 */
export class ItemSheetPF extends foundry.appv1.sheets.ItemSheet {
  static _warnedAppV1 = true; // TODO: We know

  constructor(...args) {
    super(...args);

    // Add item type to selectors
    this.options.classes.push(`type-${this.item.type}`);

    /**
     * Track action updates from the item sheet.
     *
     * @property
     * @private
     * @type {object[]}
     */
    this._actionUpdates = [];

    // Activate more reasonable default links sub-tab per item type.
    // Related core issue: https://github.com/foundryvtt/foundryvtt/issues/9748
    const links = this._tabs.find((t) => t.group === "links");
    if (this.item.type === "class") {
      links.active = "classAssociations";
    } else if (["feat", "consumable", "attack", "equipment"].includes(this.item.type)) {
      links.active = "charges";
    }
  }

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
  static EDIT_TRACKING = ["system.description.value", "system.description.unidentified"];

  /* -------------------------------------------- */

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      width: 800,
      classes: ["pf1", "sheet", "item"],
      scrollY: [".tab", ".buff-flags", ".editor-content"],
      dragDrop: [
        {
          dragSelector: "li.action-part",
          dropSelector: ".tab.details",
        },
        {
          dragSelector: ".tab.changes li.change",
          dropSelector: null,
        },
        {
          dragSelector: ".tab.links .item-name",
          dropSelector: ".tab.links .tab[data-group='links']",
        },
      ],
      tabs: [
        {
          navSelector: "nav.tabs[data-group='primary']",
          contentSelector: "section.primary-body",
          initial: "description",
          group: "primary",
        },
        {
          navSelector: "nav.tabs[data-group='links']",
          contentSelector: "section.links-body",
          initial: "children",
          group: "links",
        },
        {
          navSelector: "nav.tabs[data-group='description']",
          contentSelector: ".description-container",
          initial: "identified",
          group: "description",
        },
      ],
    });
  }

  /* -------------------------------------------- */

  /**
   * Return a dynamic reference to the HTML template path used to render this Item Sheet
   *
   * @returns {string} - Template path
   */
  get template() {
    const path = "systems/pf1/templates/items";
    return `${path}/${this.item.type}.hbs`;
  }

  get title() {
    const actor = this.actor;
    if (actor) return `${super.title} – ${actor.name}`;
    return super.title;
  }

  /* -------------------------------------------- */

  /** @override */
  async _render(force, options) {
    pf1.applications.utils.saveEditState(this, options);

    return super._render(force, options);
  }

  /**
   * Prepare item sheet data
   * Start with the base item data and extending with additional properties for rendering.
   */
  async getData() {
    const lang = game.settings.get("core", "language");

    /** @type {ItemPF} */
    const item = this.item,
      system = item.system;

    const actor = item.actor,
      actorData = actor?.system;

    const isolated = !actor;

    const defaultAction = item.defaultAction;

    const rollData = defaultAction?.getRollData() ?? item.getRollData();

    const context = {
      cssClass: this.isEditable ? "editable" : "locked",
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
      isGM: game.user.isGM,
      labels: item.getLabels({ rollData, isolated }),
      canClassLink: pf1.config.classAssociations.includes(item.type) && !!rollData.classes,
      inContainer: item.inContainer ?? false,
      // Include raw tag data (from source to not get autofilled tag)
      tag: this.item._source.system.tag,
    };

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
      context.hitDieSizes = context.config.hitDieSizes.reduce((all, size) => {
        all[size] = game.i18n.format("PF1.DieSize", { size });
        return all;
      }, {});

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

    if (item.links.charges) context.inheritCharges = item.links.charges;
    context.isCharged = !["single", "", undefined].includes(system.uses?.per);
    context.defaultChargeFormula = item.getDefaultChargeFormula();

    context.limitedUsePeriods = { ...pf1.config.limitedUsePeriods };
    if (!item.isPhysical) delete context.limitedUsePeriods.single;
    context.isRechargeable = pf1.config.limitedUsePeriodOrder.includes(system.uses?.per);

    context.isActivatable = !["race", "class", "container", "loot"].includes(item.type);
    context.hasAction = item.hasAction;
    context.hasAttack = item.hasAttack;
    context.hasDamage = item.hasDamage;
    context.showBothDescriptions = context.isGM && context.isPhysical;
    context.showUnidentifiedData = item.showUnidentifiedData;
    context.showIdentified = !item.showUnidentifiedData;
    context.isIdentified = item.system.identified !== false;
    context.showIdentifiedData = context.showIdentified;
    if (context.showIdentified && context.isPhysical) context.showBothDescriptions = true;
    context.unchainedActionEconomy = game.settings.get("pf1", "unchainedActionEconomy");

    context.showInCombat = ["weapon", "spell", "equipment", "consumable"].includes(item.type);
    if (item.type === "feat" && ["feat", "classFeat", "racial", "misc"].includes(item.subType))
      context.showInCombat = true;

    // Identification information
    context.identify ??= {};
    context.identify.dc = 0;

    // Aura
    const auraStrength = rollData.item.auraStrength;
    if (auraStrength) {
      const defaultSchool = item.defaultSchool;
      const school = system.aura.school || defaultSchool;

      context.aura = {
        cl: rollData.item.cl,
        strength: auraStrength,
        strengthLabel: pf1.config.auraStrengths[auraStrength],
        school,
        schoolLabel: pf1.config.spellSchools[school] || school || game.i18n.localize("PF1.Unknown"),
        default: defaultSchool
          ? game.i18n.format("PF1.DefaultRef", { value: pf1.config.spellSchools[defaultSchool] })
          : game.i18n.localize("PF1.None"),
      };

      context.identify.dc = 15 + rollData.item.cl;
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

      if (!item.actor)
        context.hasSpellbook = true; // Not true, but avoids unwanted behaviour.
      else {
        context.hasSpellbook = Object.values(rollData.spells ?? {}).find(
          (book) => !!book.class && book.class === system.tag && book.inUse
        );
      }
    }

    /** @type {DescriptionAttribute[]} */
    context.descriptionAttributes = [];

    // Override description attributes
    if (context.isPhysical) {
      // Add quantity
      context.descriptionAttributes.push({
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
      });

      // Add weight
      context.descriptionAttributes.push({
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
      });

      const priceDecimals = decimalPlaces(pf1.config.currency.standardRate);

      // Add price
      if (context.isGM) {
        context.descriptionAttributes.push(
          {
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
          },
          {
            isNumber: true,
            isRelative: true,
            name: "system.unidentified.price",
            label: game.i18n.localize("PF1.UnidentifiedPriceShort"),
            value: item.getValue({ sellValue: 1, forceUnidentified: true }),
            decimals: priceDecimals,
            tooltip: "unidprice",
            id: "data-unidentifiedPrice",
            constraints: {
              min: 0,
              step: 0.01,
            },
          }
        );
      } else if (context.showUnidentifiedData) {
        context.descriptionAttributes.push({
          isNumber: true,
          isRelative: true,
          name: "system.unidentified.price",
          fakeName: true,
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
      }

      // Add hit points
      if (!context.isImplant) {
        context.descriptionAttributes.push({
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
        });

        // Add hardness
        context.descriptionAttributes.push({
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
        });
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
        if (item.type === "loot" && pf1.config.unequippableLoot.includes(this.item.subType)) disableEquipping = true;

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
      context.classSkills = Array.from(system.classSkills)
        .map((s) => this.actor?.getSkillInfo(s)?.name || pf1.config.skills[s] || s)
        .sort((a, b) => a.localeCompare(b));
    }

    // Prepare attack-specific stuff
    if (isAttack) {
      context.alignmentTypes = this._prepareAlignments(system.alignments);
    }

    const material = isEquipment ? this.item.system.armor?.material : this.item.system.material;
    if (material?.addon?.length) {
      context.materialAddons =
        material.addon.reduce((obj, v) => {
          obj[v] = true;
          return obj;
        }, {}) ?? {};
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
          context.isRanged = wsubtype === "ranged" || system.properties?.["thr"] === true;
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
      context.alignmentTypes = this._prepareAlignments(system.alignments);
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
      context.hasMultipleSlots = item.hasSlots;

      context.hasSubCategory = ["armor", "shield"].includes(subType);
      context.isArmorOrShield = ["armor", "shield"].includes(item.subType);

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
      let spellbook = null;
      if (actor) {
        const bookId = system.spellbook;
        spellbook = actorData?.attributes.spells?.spellbooks[bookId];
      }

      context.isSpontaneousLike = spellbook?.spontaneous || spellbook?.spellPoints?.useSystem || false;
      context.isPreparedSpell = !context.isSpontaneousLike;
      context.usesSpellpoints = spellbook != null ? (spellbook.spellPoints?.useSystem ?? false) : false;
      context.standardSlots = !context.usesSpellpoints;
      if (!this.item.actor) {
        // Pretend this uses everything when not on an actor
        context.usesSpellpoints = true;
        context.standardSlots = true;
      }
      context.isAtWill = system.atWill;
      context.spellbooks = actorData?.attributes.spells.spellbooks ?? {};
      context.spellbookChoices = Object.fromEntries(
        Object.entries(context.spellbooks)
          .filter(([_, { inUse }]) => inUse)
          .map(([key, { label }]) => [key, label])
          .sort(([_0, n0], [_1, n1]) => n0.localeCompare(n1, lang))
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

      context.alignmentTypes = this._prepareAlignments(system.alignments);
    }

    if (this.item.type === "buff") {
      context.noDurationTiming = !system.duration.units || system.duration.units === "turn";
    }

    // Prepare class specific stuff
    if (isClass) {
      context.isMythicPath = system.subType === "mythic";

      for (const [a, s] of Object.entries(system.savingThrows)) {
        s.label = pf1.config.savingThrows[a];
      }
      for (const [a, s] of Object.entries(system.fc)) {
        s.label = pf1.config.favouredClassBonuses[a];
      }

      context.isBaselikeClass = pf1.config.favoredClassTypes.includes(system.subType);
      context.isRacialHD = system.subType === "racial";
      context.isNPCClass = system.subType === "npc";
      context.isPCClass = !context.isNPCClass && !context.isRacialHD;

      /** @type {pf1.applications.settings.HealthConfigModel} */
      const healthConfig = game.settings.get("pf1", "healthConfig");
      context.healthConfig = actor ? healthConfig.getClassHD(this.item, actor.type) : null;
      context.actorHealthConfig = healthConfig.getActorConfig(actor);
    }

    if (item.type === "consumable") {
      context.hasSpellType = ["potion", "scroll", "wand", "staff"].includes(item.subType);
    }

    // Prepare ammunition
    context.canUseAmmo = !context.isNaturalAttack && item.type !== "spell";
    if (context.canUseAmmo && item.system.ammo?.type) {
      context.defaultAmmo = item.defaultAmmo;
      if (context.defaultAmmo) {
        context.invalidDefaultAmmo = context.defaultAmmo.system.extraType !== item.system.ammo.type;
      }
    }

    // Prepare {value: [], custom: []} objects
    const damageTypes = pf1.registry.damageTypes.getLabels({ sort: false });
    const traitsMap = {
      di: damageTypes,
      dv: damageTypes,
      ci: pf1.config.conditionTypes,
      armorProf: pf1.config.armorProficiencies,
      descriptors: pf1.config.spellDescriptors,
      languages: pf1.config.languages,
      subschool: pf1.config.spellSubschools,
      weaponGroups: pf1.config.weaponGroups,
      weaponProf: pf1.config.weaponProficiencies,
      creatureTypes: pf1.config.creatureTypes,
      creatureSubtypes: pf1.config.creatureSubtypes,
    };

    for (const [traitKey, labels] of Object.entries(traitsMap)) {
      if (!system[traitKey]) continue;

      const trait = pf1.utils.deepClone(system[traitKey]);

      context[traitKey] = trait;

      // TODO: Alphasort
      trait.selected = {};
      for (const id of trait.standard) {
        trait.selected[id] = labels[id] || id;
      }

      // Add custom entry
      let i = 1;
      for (const id of trait.custom) {
        trait.selected[`custom${i++}`] = id;
      }

      trait.active = !foundry.utils.isEmpty(trait.selected);
    }

    // Prepare stuff for changes
    if (item.changes?.size) {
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
            isCustom: ["skill", "cl", "sl", "concn"].includes(ch.target?.split(".")?.[0]),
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
          if (chData.priority != 0) showPriority = true;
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
      .map((e) => Array.from(e.statuses))
      .flat()
      .map((s) => pf1.registry.conditions.get(s)?.name || s);

    if (item.system.conditions?.length) {
      context.causedConditions = item.system.conditions.map((c) => pf1.registry.conditions.get(c)?.name || c);

      context.conditions.push(...context.causedConditions);
    }

    context.conditions = new Set(context.conditions.sort((a, b) => a.localeCompare(b)));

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

    context.distanceUnit = game.i18n.localize(
      pf1.utils.getDistanceSystem() === "imperial" ? "PF1.Distance.ftShort" : "PF1.Distance.mShort"
    );

    // Prepare speeds
    if (item.type === "race") {
      // Speeds
      context.speeds = [];
      for (const key of pf1.const.movementKeys) {
        const value = item.system.speeds?.[key] ?? 0;
        if (value == 0) continue;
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

    // Content source, fill in from registry
    if (context.showIdentifiedData) {
      this._prepareContentSource(context);
    }

    context.dr = pf1.utils.internal.parseResistances(this.item.system.dr, "dr");
    context.eres = pf1.utils.internal.parseResistances(this.item.system.eres, "eres");

    // Trailing async awaits to ensure they're all awaited in one go instead of sequentially

    context.descriptionHTML = {
      identified: null,
      unidentified: null,
      footer: null,
      header: null,
    };

    const enrichOptions = {
      secrets: context.owner,
      rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";

    // Fetch the main description parts

    // Identified props
    const pIdentDesc = context.showIdentified
      ? this.item.getDescription({ rollData, header: false, footer: false, body: true, isolated })
      : null;
    // Header
    const phDescP = this.item.getDescription({ rollData, header: true, body: false, footer: false });
    // Footer
    const pfDescP = this.item.getDescription({ rollData, header: false, body: false, footer: true });

    await Promise.all([pIdentDesc, phDescP, pfDescP]);

    // Enrich descriptions

    // Header
    const hDesc = await phDescP;
    if (hDesc) {
      context.descriptionHTML.header = await CONFIG.ux.TextEditor.enrichHTML(hDesc, enrichOptions);
    }

    // Footer
    const fDesc = await pfDescP;
    if (fDesc) {
      context.descriptionHTML.footer = await CONFIG.ux.TextEditor.enrichHTML(fDesc, enrichOptions);
    }

    // Instructions
    const instrDesc = system.description?.instructions;
    if (instrDesc) {
      context.descriptionHTML.instructions = await CONFIG.ux.TextEditor.enrichHTML(instrDesc, enrichOptions);
    }

    // Identified props
    const identDesc = await pIdentDesc;
    if (identDesc) {
      context.descriptionHTML.identified = await CONFIG.ux.TextEditor.enrichHTML(identDesc, enrichOptions);
    }
    context.descriptionHTML.identified ||= noDesc;

    // Superficial desc
    const basicDesc = system.description?.unidentified;
    if (basicDesc) {
      context.descriptionHTML.unidentified = await CONFIG.ux.TextEditor.enrichHTML(basicDesc, enrichOptions);
    }
    context.descriptionHTML.unidentified ||= noDesc;

    // Add script calls
    const pScripts = this._prepareScriptCalls(context);

    // Add links
    const pLinks = this._prepareLinks(context);

    await Promise.all([pScripts, pLinks]);

    if (this.constructor.EDIT_TRACKING?.length)
      context._editorState = pf1.applications.utils.restoreEditState(this, context);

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

  _prepareAlignments(alignments) {
    const alignmentChoices = {};

    Object.keys(pf1.config.damageResistances).forEach((dType) => {
      if (!["magic", "epic"].includes(dType)) alignmentChoices[dType] = pf1.config.damageResistances[dType];
    });

    return {
      choices: alignmentChoices,
      values: foundry.utils.deepClone(alignments),
    };
  }

  async _prepareLinks(context) {
    context.links = {
      list: [],
    };

    // Add charges link type
    if (["feat", "consumable", "attack", "equipment"].includes(this.item.type)) {
      context.links.list.push({
        id: "charges",
        label: game.i18n.localize("PF1.LinkTypeCharges"),
        help: game.i18n.localize("PF1.LinkHelpCharges"),
        items: [],
      });
    }

    // Add class associations
    if (context.isClass) {
      context.links.list.push({
        id: "classAssociations",
        label: game.i18n.localize("PF1.LinkTypeClassAssociations"),
        help: game.i18n.localize("PF1.LinkHelpClassAssociations"),
        fields: {
          level: {
            type: "Number",
            label: game.i18n.localize("PF1.Level"),
          },
        },
        items: [],
      });
    }

    // Add children link type
    context.links.list.push({
      id: "children",
      label: game.i18n.localize("PF1.LinkTypeChildren"),
      help: game.i18n.localize("PF1.LinkHelpChildren"),
      items: [],
    });

    context.links.list.push({
      id: "supplements",
      label: game.i18n.localize("PF1.LinkTypeSupplements"),
      help: game.i18n.localize("PF1.LinkHelpSupplements"),
      fields: {
        /*
        // TODO: Add child link creation toggle
        asChild: {
          type: "Boolean",
          label: game.i18n.localize("PF1.AsChild"),
        },
        */
      },
      items: [],
    });

    // Post process data
    const item = this.item,
      actor = item.actor;
    for (const links of context.links.list) {
      const items = item.system.links?.[links.id] || [];
      for (let index = 0; index < items.length; index++) {
        const linkData = foundry.utils.deepClone(items[index]);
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
    context.flags.boolean = flags.boolean ?? {};
    context.flags.dictionary = flags.dictionary ?? {};
  }

  async _prepareScriptCalls(context) {
    context.scriptCalls = null;

    const categories = pf1.registry.scriptCalls.filter((category) => {
      if (!category.itemTypes.includes(this.item.type)) return false;
      return !(category.hidden === true && !game.user.isGM);
    });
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
  /*  Form Submission                             */
  /* -------------------------------------------- */

  /**
   * Extend the parent class _updateObject method to ensure that damage ends up in an Array
   *
   * @protected
   * @param event
   * @param formData
   */
  async _updateObject(event, formData) {
    formData = foundry.utils.expandObject(formData);

    const oldData = this.item.toObject();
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
      if (value.match(/^(\+|-)([.\d]+)/)) {
        const operator = RegExp.$1;
        let value = parseFloat(RegExp.$2);
        if (operator === "-") value = -value;
        current ??= foundry.utils.getProperty(oldData.system, key);
        newValue = current + value;
      }
      // Exact value
      else if (value.match(/^=?-?\d*(\.\d+)?$/)) {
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
            system.weight.value = pf1.utils.convertWeightBack(system.weight.value / this.item.getWeightMultiplier());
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
      const relativeKeys = ["currency.pp", "currency.gp", "currency.sp", "currency.cp", "quantity"];
      for (const key of relativeKeys) {
        relativeInput(key, { min: 0 });
      }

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

    // Update the Item
    return super._updateObject(event, formData);
  }

  /* -------------------------------------------- */

  _onHoverTooltip(event) {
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
    const unit =
      pf1.utils.getWeightSystem() === "metric" ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs;
    const value = pf1.utils.limitPrecision(this.item.system.weight.converted.value, 3);
    // TODO: better i18n support
    const mValue = `${value} ${unit}`;
    content.push(game.i18n.format("PF1.StackDetails.Base", { value: mValue }));
  }

  _onHoverPriceTooltip(event, content, identified = true) {
    let cp = this.item.getValue({
      sellValue: 1,
      single: true,
      inLowestDenomination: true,
      forceUnidentified: !identified,
    });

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
    if (inline.length == 0) {
      inline.push(game.i18n.format(`PF1.Currency.Inline.${pf1.config.currency.standard}`, { value: 0 }));
    }

    // Include base price if it differs from per item price
    const base = (this.item.system.price ?? 0) * (pf1.config.currency.standardRate ?? 1);
    if (cp !== base) {
      const inlineBase = valueParts(base);
      content.push(game.i18n.format("PF1.StackDetails.Base", { value: pf1.utils.i18n.join(inlineBase) }));
    }

    content.push(game.i18n.format("PF1.StackDetails.PerItem", { value: pf1.utils.i18n.join(inline) }));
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
   * Activate listeners for interactive item sheet events
   *
   * @param {JQuery<HTMLElement>} jq
   */
  activateListeners(jq) {
    super.activateListeners(jq);

    const hasActor = !!this.actor;

    const html = jq[0];

    if (this.item.isPhysical) {
      for (const el of html.querySelectorAll(".details-tooltip")) {
        el.addEventListener(
          "pointermove",
          (ev) => {
            const content = this._onHoverTooltip(ev);
            if (!content) return;

            const template = document.createElement("template");
            template.innerHTML = content;

            game.tooltip.activate(el, {
              html: template.content,
              direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.RIGHT,
              cssClass: "pf1",
            });
          },
          { passive: true }
        );
        el.addEventListener("pointerleave", (ev) => game.tooltip.deactivate(), { passive: true });
      }
    }

    // Action interactions
    jq.find(".actions .item-list .item .item-name")
      // Edit action
      .on("contextmenu", this._onActionEdit.bind(this))
      // Action summaries
      .on("click", this._onActionSummary.bind(this));

    // Action control
    jq.find(".actions .action-controls a").on("click", this._onActionControl.bind(this));

    // Instructions control
    jq.find(".tab.description .instructions .controls a.html-editor").on("click", this._onOpenTextEditor.bind(this));

    // Open help browser
    jq.find("a.help-browser[data-url]").click(this._openHelpBrowser.bind(this));

    // Open entry/trait editor/viewer
    jq.find(".entry-selector").on("click", this._onEntrySelector.bind(this));
    jq.find(".trait-selector").on("click", this._onTraitSelector.bind(this));
    jq.find(".flag-selector").on("click", this._onFlagSelector.bind(this));

    // Resistance Selector
    jq.find(".resistance-selector").click(this._onResistanceSelector.bind(this));

    // Content source editor
    jq.find(".content-source .control a.edit").click(() =>
      pf1.applications.ContentSourceEditor.open(this.item, { editable: this.isEditable })
    );

    // Mark proficiency in indeterminate state if not forced but actor has it.
    if (
      hasActor &&
      this.item.system.proficient !== true &&
      ["weapon", "equipment", "attack"].includes(this.item.type)
    ) {
      if (this.item.isProficient) {
        const proficiency = jq.find("input[name='system.proficient']")[0];
        if (proficiency) proficiency.indeterminate = true;
      }
    }

    // Mark broken in indeterminate state if it's automatically designated broken but not explicitly
    if (this.item.isPhysical) {
      if (this.item.isBroken && this.item.system.broken !== true) {
        const broken = jq.find("input[name='system.broken']")[0];
        if (broken) {
          broken.indeterminate = true;
          broken.dataset.tooltip = "PF1.AutoBroken";
        }
      }
    }

    // Add warning about formulas
    jq.find("input.formula").each(async (_, el) => this._validateFormula(el));

    // Linked item clicks
    jq.find(".tab[data-tab='links'] .links-item .item-name .source-item").on("click", this._openLinkedItem.bind(this));

    jq.find('a[data-action="browse"]').click(this._onOpenCompendiumBrowser.bind(this));

    // Modify note changes
    jq.find(".context-note-control").click(this._onNoteControl.bind(this));
    jq.find(".context-note .context-note-target").click(this._onNoteTargetControl.bind(this));

    // Create new change
    jq.find(".tab.changes .controls a.add-change").click(this._onCreateChange.bind(this));

    // Effect notes and footnotes
    jq.find(".card-notes .controls a").click(this._onCardNoteControl.bind(this));

    // Link control
    jq.find(".link-control").click(this._onLinkControl.bind(this));

    /* -------------------------------------------- */
    /*  Script Calls
    /* -------------------------------------------- */

    jq.find(".script-calls .item-list .item").on("contextmenu", this._onScriptCallEdit.bind(this));
    jq.find(".script-calls .item-control").on("click", this._onScriptCallControl.bind(this));

    // Everything below here is only needed if the sheet is editable
    if (!this.isEditable) {
      jq.find("span.text-box").addClass("readonly");
      return;
    }

    // Add drop handler to textareas and text inputs
    jq.find("textarea, input[type='text']").on("drop", this._onTextAreaDrop.bind(this));

    // Changes
    html.querySelectorAll(".tab.changes .changes .change[data-change-id]").forEach((el) => {
      // Sticky tooltip controls
      el.querySelector(".controls a.menu").addEventListener("pointerenter", this._onOpenChangeMenu.bind(this), {
        passive: true,
      });
      // Right click open change editor
      el.addEventListener("contextmenu", this._onEditChange.bind(this));
    });

    // Create attack
    if (["weapon"].includes(this.item.type)) {
      jq.find("button[name='create-attack']").click(this._createAttack.bind(this));
    }

    // Create spellbook
    if (this.item.type === "class") {
      jq.find("button[name='create-spellbook']").click(this._createSpellbook.bind(this));
    }

    // Open the Material Editor
    jq.find(".material-selector")?.on("click", this._onMaterialSelector.bind(this));

    // Listen to field entries
    jq.find(".item-selector").click(this._onItemSelector.bind(this));

    // Click to change text input
    jq.find('*[data-action="input-text"]').click((event) => this._onInputText(event));

    // Select the whole text on click
    jq.find(".select-on-click").click(this._selectOnClick.bind(this));

    jq.find(".speed-editor").click(this._onSpeedEdit.bind(this));

    /* -------------------------------------------- */
    /*  Actions
    /* -------------------------------------------- */

    // Modify action charges
    jq.find(".action-parts .item-uses span.text-box.value")
      .on("wheel", this._setActionUses.bind(this))
      .on("click", (event) => {
        this._onSpanTextInput(event, this._setActionUses.bind(this));
      });

    // Open charge source with right click
    jq.find(".item-link[data-item-id]").on("contextmenu", (event) => {
      event.preventDefault();
      const itemId = event.currentTarget.dataset.itemId;
      const item = this.actor.items.get(itemId);
      item?.sheet.render(true, { focus: true });
    });

    /* -------------------------------------------- */
    /*  Script Calls
    /* -------------------------------------------- */

    html.querySelector(".script-calls .item-create")?.addEventListener("click", this._onScriptCallCreate.bind(this));
  }

  _onMaterialSelector(event) {
    event.preventDefault();

    const a = event.currentTarget;
    const options = {
      name: a.dataset.for,
      document: this.item,
    };

    //const isEquipment = this.item.type === "equipment";
    const itemData = this.item.toObject();
    const material = foundry.utils.getProperty(itemData, options.name);
    //const material = isEquipment ? itemData.armor?.material : itemData.material;
    options.baseMaterial = material?.base;
    options.normalMaterial = material?.normal;
    options.addonMaterials = new Set(material?.addon);

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.MaterialSelector && o.name === options.name && o.document === this.item
    );

    app ??= new pf1.applications.MaterialSelector(options);

    app.render({ force: true, focus: true });
  }

  _onSpanTextInput(event, callback = null) {
    const el = event.currentTarget;
    const parent = el.parentElement;

    // Replace span element with an input (text) element
    const newEl = document.createElement(`INPUT`);
    newEl.type = "text";
    if (el.dataset?.dtype) newEl.dataset.dtype = el.dataset.dtype;

    // Set value of new input element
    let prevValue = el.innerText;
    if (el.classList.contains("placeholder")) prevValue = "";

    const noCap = el.classList.contains("no-value-cap");

    const name = el.getAttribute("name");
    let maxValue;
    if (name) {
      newEl.setAttribute("name", name);
      prevValue = foundry.utils.getProperty(this.item, name) ?? "";
      if (typeof prevValue !== "string") prevValue = prevValue.toString();

      if (name.endsWith(".value") && !noCap) {
        const maxName = name.replace(/\.value$/, ".max");
        maxValue = foundry.utils.getProperty(this.item, maxName);
      }
    }
    newEl.value = prevValue;

    // Toggle classes
    const forbiddenClasses = ["placeholder", "direct", "allow-relative"];
    for (const cls of el.classList) {
      if (!forbiddenClasses.includes(cls)) newEl.classList.add(cls);
    }

    // Replace span with input element
    const allowRelative = el.classList.contains("allow-relative"),
      clearValue = parseFloat(el.dataset.clearValue || "0");
    parent.replaceChild(newEl, el);
    let changed = false;
    newEl.addEventListener("keypress", (event) => {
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
        this.render();
      } else if (typeof callback === "function") {
        callback(event);
      }
    });
    newEl.addEventListener("focusout", (event) => {
      if (!changed) {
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

        if (newEl.value.toString() === prevValue.toString()) {
          this.render();
        } else if (typeof callback === "function") {
          callback(event);
        }
      }
    });

    // Select text inside new element
    newEl.focus();
    newEl.select();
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

  _setActionUses(event) {
    if (!(event.originalEvent instanceof MouseEvent)) event.preventDefault();
    const el = event.currentTarget;
    const actionId = el.closest(".item[data-action-id]").dataset.actionId;
    const action = this.item.actions.get(actionId);

    this._mouseWheelAdd(event, el);

    const value = el.tagName === "INPUT" ? Number(el.value) : Number(el.innerText);
    this.setActionUpdate(action.id, "uses.self.value", value);

    // Update on lose focus
    if (event.originalEvent instanceof MouseEvent) {
      el.addEventListener("pointerleave", () => this._updateActions(), { passive: true, once: true });
    } else this._updateActions();
  }

  setActionUpdate(id, key, value) {
    let obj = this._actionUpdates.find((o) => o._id === id);
    if (!obj) {
      obj = { _id: id };
      this._actionUpdates.push(obj);
    }

    obj[key] = value;
  }

  async _updateActions() {
    const updates = this._actionUpdates;
    this._actionUpdates = [];

    // Memorize variables in document
    for (const d of updates) {
      const action = this.item.actions.get(d._id);
      if (!action) {
        console.error("Item update for non-existing item:", d._id, d);
        continue;
      }
      await action.update(d);
    }
  }

  /* -------------------------------------------- */

  _onOpenCompendiumBrowser(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const category = a.dataset.category;

    pf1.applications.compendiums[category].render({ force: true, focus: true });
  }

  async _onScriptCallCreate(event) {
    await this._onSubmit(event, { preventRender: true });

    // Find valid category
    const category = pf1.registry.scriptCalls.contents.find((category) => category.itemTypes.includes(this.item.type));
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

    newScripts?.forEach((script) => script.edit());
  }

  async _onScriptCallControl(event) {
    event.preventDefault();
    const a = event.currentTarget;
    /** @type {pf1.components.ItemScriptCall} */
    const script = this.item.scriptCalls ? this.item.scriptCalls.get(a.closest(".item")?.dataset.itemId) : null;

    // Delete item
    if (script && a.classList.contains("item-delete")) {
      const confirmed = event.shiftKey
        ? true
        : await foundry.applications.api.DialogV2.confirm({
            window: { title: game.i18n.format("PF1.ScriptCalls.Delete.Title", { script: script.name }) },
            classes: ["pf1-v2", "delete-script-call"],
            content: `<p>${game.i18n.format("PF1.ScriptCalls.Delete.Confirm", { item: this.item.name })}</p>`,
            modal: true, // Require dialog to be resolved
          });

      if (confirmed) script.delete();
    }
    // Edit item
    else if (script && a.classList.contains("item-edit")) {
      script.edit();
    }
    // Toggle hidden
    else if (script && a.classList.contains("item-hide")) {
      await this._onSubmit(event, { preventRender: true });
      script.update({ hidden: !script.hidden });
    }
  }

  _onScriptCallEdit(event) {
    event.preventDefault();
    const el = event.currentTarget;

    /** @type {pf1.components.ItemScriptCall} */
    const script = this.item.scriptCalls?.get(el.dataset.itemId);
    script?.edit({ editable: this.isEditable });
  }

  /**
   * Handle dropping content-linkable data to `<textarea>` or text `<input>`
   *
   * @internal
   * @param {DragEvent} event
   */
  async _onTextAreaDrop(event) {
    const eventData = CONFIG.ux.TextEditor.getDragEventData(event.originalEvent);
    if (!eventData) return;

    const elem = event.currentTarget;
    if (elem.disabled || elem.readOnly) return;

    event.preventDefault();
    event.stopPropagation();

    const link = await CONFIG.ux.TextEditor.getContentLink(eventData, { relativeTo: this.actor });
    if (!link) return void ui.notifications.warn("PF1.Error.InvalidContentLinkDrop", { localize: true });

    // Insert link
    // TODO: Replace painted text if any
    elem.value = !elem.value ? link : elem.value + "\n" + link;

    return this._onSubmit(event); // Save
  }

  _openHelpBrowser(event) {
    event.preventDefault();
    const a = event.currentTarget;

    pf1.applications.helpBrowser.openUrl(a.dataset.url);
  }

  /**
   * By default, returns true only for GM
   *
   * @override
   */
  _canDragStart(selector) {
    return true;
  }

  /**
   * @internal
   * @override
   * @param {DragEvent} event
   */
  _onDragStart(event) {
    const elem = event.target;

    // Drag action
    const actionId = elem.dataset.actionId;
    if (actionId) {
      /** @type {pf1.components.ItemAction} */
      const action = this.item.actions.get(actionId);
      const obj = { type: "pf1Action", uuid: action.uuid, actionId: action.id, data: action.toObject() };
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }

    // Drag Change
    const changeId = elem.dataset.changeId;
    if (changeId) {
      /** @type {pf1.components.ItemChange} */
      const ch = this.item.changes.get(changeId);
      const obj = { type: "pf1Change", data: ch.toObject(), changeId, uuid: ch.uuid };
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
   * @protected
   */
  _canDragDrop() {
    return this.isEditable;
  }

  /**
   * @internal
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    if (!this.isEditable) return;

    event.preventDefault();
    event.stopPropagation();

    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);
    const { type, uuid } = dropData;
    if (!type) return; // Weird drop, just bail out on it

    /** @type {ItemPF} */
    const item = this.item;

    const srcDoc = uuid ? await fromUuid(uuid) : null;

    switch (type) {
      // Handle actions
      case "pf1Action": {
        const actionData = srcDoc.toObject();

        /** @type {ItemPF} */
        const parentItem = srcDoc.item;

        const actionId = actionData._id || dropData.actionId;

        this.activateTab("details", { group: "primary" });

        // Re-order
        if (parentItem === item) {
          const targetActionId = event.target.closest(".item[data-action-id]")?.dataset.actionId;
          if (!targetActionId) return void console.debug("Action dropped at an indeterminate location; ignoring");

          // Dropped onto self, ignore.
          if (targetActionId === actionId) return void console.debug(`Action [${uuid}] dropped onto itself; ignoring`);

          /** @type {object[]} */
          const prevActions = item.toObject().system.actions ?? [];

          let targetIdx;
          if (!targetActionId) targetIdx = prevActions.length - 1;
          else targetIdx = prevActions.indexOf(prevActions.find((o) => o._id === targetActionId));
          const srcIdx = prevActions.indexOf(prevActions.find((o) => o._id === actionId));

          const [actionData] = prevActions.splice(srcIdx, 1);
          prevActions.splice(targetIdx, 0, actionData);

          await this.item.update({ "system.actions": prevActions });
        }
        // Add to another item
        else {
          delete actionData._id;
          return pf1.components.ItemAction.create([actionData], { parent: this.item });
        }
        break;
      }

      case "pf1Change": {
        return this._onChangeDrop(event, dropData);
      }

      case "Item": {
        // Add drop handler to link tabs
        const linksTab = event.target.closest(".tab.links .tab[data-group='links']");
        if (linksTab) this._onLinksDrop(event, dropData);
        break;
      }
      case "pf1ContentSourceEntry": {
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
        const categories = pf1.registry.scriptCalls.filter((category) => category.itemTypes.includes(this.item.type));
        if (categories.length === 0) {
          ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type } });
          return;
        }

        const categoryChoices = categories.reduce((choices, c) => {
          choices[c.id] = c.name;
          return choices;
        }, {});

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

        this.activateTab("advanced", "primary");
        break;
      }

      default:
        ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type } });
        break;
    }
  }

  async _onLinksDrop(event, data) {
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
      case "classAssociations": {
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
  async _onChangeDrop(event, data) {
    const item = this.item;
    const srcDoc = data.uuid ? await fromUuid(data.uuid) : null;
    const chData = srcDoc.toObject();

    /** @type {ItemPF} */
    const parentItem = srcDoc.parent;

    const changeId = chData._id || data.changeId;

    this.activateTab("changes", { group: "primary" });

    // Sort in same item
    if (parentItem === item) {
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
      if (idx >= 0) {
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
   * Handle spawning the ActorTraitSelector application which allows a checkbox of multiple trait options
   *
   * @param {Event} event   The click event which originated the selection
   * @private
   */
  _onTraitSelector(event) {
    event.preventDefault();

    if (!this.isEditable) return;

    const a = event.currentTarget;
    const options = {
      name: a.dataset.for,
      title: game.i18n.localize(a.dataset.title),
      subject: a.dataset.options,
      hasCustom: a.dataset.hasCustom !== "false",
    };

    const collator = new Intl.Collator(game.i18n.lang, { numeric: true, ignorePunctuation: false });
    const sortTuple = (arr) => arr.sort(([_0, a], [_1, b]) => collator.compare(a, b));

    let choices;
    if (a.dataset.options in pf1.registry) {
      let entries = pf1.registry[a.dataset.options];
      if (a.dataset.resist) entries = entries.filter((e) => e.resist);
      choices = entries.map((e) => [e.id, e.name]);
      sortTuple(choices);
      options.choices = Object.fromEntries(choices);
    } else if (a.dataset.options in pf1.config) {
      options.choices = pf1.config[a.dataset.options];
    } else if (a.dataset.options === "subschool") {
      const school = a.dataset.school;
      const subs = new Set([...pf1.config.spellSubschoolsMap[school], ...this.item.system.subschool.base]);
      const choices = subs.reduce((acc, curr) => ({ ...acc, [curr]: pf1.config.spellSubschools[curr] }), {});
      options.choices = choices;
    } else if (a.dataset.options === "classSkills") {
      if (this.item.actor) {
        options.choices = Object.fromEntries(
          this.item.actor.allSkills
            .map((skill) => [skill, this.item.actor.getSkillInfo(skill).name])
            .sort(([_0, a], [_1, b]) => collator.compare(a, b))
        );
      } else {
        options.choices = pf1.config.skills;
      }
    }

    new ActorTraitSelector({
      ...options,
      document: this.item,
    }).render(true);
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
      width: a.dataset.options === "dr" ? 575 : 450,
      isDR: a.dataset.options === "dr",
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
   * Handle spawning the FlagSelector application which allows a checkbox of multiple trait options
   *
   * @param {Event} event   The click event which originated the selection
   * @private
   */
  _onFlagSelector(event) {
    event.preventDefault();

    if (!this.isEditable) return;

    const a = event.currentTarget;
    const options = {
      name: a.dataset.for,
      title: game.i18n.localize(a.dataset.title),
      subject: a.dataset.options,
      choices: pf1.config[a.dataset.options],
    };

    new FlagSelector({
      ...options,
      document: this.item,
    }).render(true);
  }

  _onSpeedEdit(event) {
    event.preventDefault();

    const app = Object.values(ui.windows).find((o) => {
      return o instanceof SpeedEditor && o.document === this.item;
    });
    if (app) {
      app.render(true);
      app.bringToFront();
    } else new SpeedEditor({ document: this.item }).render({ force: true });
  }

  /**
   * Toggle inline display of an item's summary/description by expanding or hiding info div
   *
   * @protected
   * @param {JQuery.ClickEvent<HTMLElement>} event - The click event on the item
   */
  async _onActionSummary(event) {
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
      $(summary).slideUp(200, () => summary.remove());
    } else {
      const templateData = {
        description: actionDescription,
        properties,
      };
      let content = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/items/parts/item-action-summary.hbs",
        templateData
      );
      content = await CONFIG.ux.TextEditor.enrichHTML(content, {
        rollData,
        secrets: this.item.isOwner,
        evaluate: false,
      });

      const div = $(content);
      div.hide();
      li.append(...div);
      div.slideDown(200);
    }
    li.classList.toggle("expanded");
  }

  /**
   * Open linked item sheet.
   *
   * @param {Event} event
   */
  async _openLinkedItem(event) {
    event.preventDefault();
    const el = event.target.closest(".links-item[data-uuid],.links-item[data-item-id]");
    const { uuid } = el.dataset;

    const item = await fromUuid(uuid, { relative: this.actor });
    item.sheet.render(true, { focus: true });
  }

  async _onActionControl(event) {
    event.preventDefault();
    event.stopPropagation();

    const a = event.currentTarget;

    const getUniqueActionName = (baseName) => {
      baseName = baseName.replace(/\s*\(\d+\)$/, ""); // Strip existing number
      let name = baseName;
      const names = new Set(this.item.actions?.map((act) => act.name) ?? []);
      let iter = 1;
      // Find unique name
      while (names.has(name)) name = `${baseName} (${iter++})`;
      return name;
    };

    // Edit action
    if (a.classList.contains("edit-action")) {
      return this._onActionEdit(event);
    }
    // Add action
    else if (a.classList.contains("add-action")) {
      await this._onSubmit(event, { preventRender: true });

      const baseName = ["weapon", "attack"].includes(this.item.type)
        ? game.i18n.localize("PF1.Attack")
        : game.i18n.localize("PF1.Use");

      const newActionData = {
        name: getUniqueActionName(baseName),
      };

      const newActions = await pf1.components.ItemAction.create([newActionData], { parent: this.item });
      newActions.forEach((action) => action.sheet.render(true));
      return;
    }
    // Remove action
    else if (a.classList.contains("delete-action")) {
      const li = a.closest(".item[data-action-id]");
      const action = this.item.actions.get(li.dataset.actionId);

      const confirmed = event.shiftKey
        ? true
        : await foundry.applications.api.DialogV2.confirm({
            window: { title: game.i18n.format("PF1.DeleteActionTitle", { name: action.name }) },
            classes: ["pf1-v2", "delete-action"],
            content: `<p>${game.i18n.format("PF1.DeleteActionConfirmation", { name: this.item.name })}</p>`,
            modal: true, // Require dialog to be resolved
          });

      if (confirmed === true) {
        await this._onSubmit(event, { preventRender: true });
        action.delete();
      }
    }
    // Duplicate action
    else if (a.classList.contains("duplicate-action")) {
      const li = a.closest(".item[data-action-id]");
      const actions = this.item.toObject().system.actions ?? [];
      const action = foundry.utils.deepClone(actions.find((act) => act._id === li.dataset.actionId) ?? {});
      action.name = getUniqueActionName(action.name);
      action._id = foundry.utils.randomID(16);
      actions.push(action);
      const updateData = { "system.actions": actions };
      await this._updateObject(event, this._getSubmitData(updateData));
      this.item.actions.get(action._id)?.sheet.render(true);
    }
  }

  async _onActionEdit(event) {
    event.preventDefault();
    event.stopPropagation();

    const li = event.target.closest(".item[data-action-id]");
    this.item.actions.get(li.dataset.actionId).sheet.render(true);
  }

  /**
   * @internal
   * @param {Event} event
   */
  async _onOpenTextEditor(event) {
    event.preventDefault();

    if (!this.isEditable) throw new Error("Document is not editable!");

    const app = new pf1.applications.HTMLEditor({
      document: this.item,
      path: event.target.dataset.path,
      window: { title: `${game.i18n.localize("PF1.Instructions")} – ${this.item.name}` },
    });

    app.render(true);
  }

  async _onOpenChangeMenu(event) {
    const el = event.target;

    const changeId = el.dataset.changeId;
    if (!changeId) return;

    const content = document.createElement("div");
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1/templates/items/parts/item-change-tooltip.hbs",
      { changeId }
    );

    content.querySelector(".duplicate").addEventListener("click", (ev) => this._onDuplicateChange(ev, el));
    content.querySelector(".delete").addEventListener("click", (ev) => this._onDeleteChange(ev, el));
    content.querySelector(".edit").addEventListener("click", (ev) => this._onEditChange(ev, el, true));

    if (!document.querySelector(`.locked-tooltip.pf1.change-${changeId}`)) {
      await game.tooltip.activate(el, {
        html: content,
        locked: true,
        direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.LEFT,
        cssClass: "pf1 change-menu change-" + changeId,
      });
    }
  }

  /**
   * @internal
   * @param {Event} event - Click event
   * @param {boolean} [tooltip] - Is this event from locked tooltip?
   */
  _onEditChange(event, tooltip = false) {
    event.preventDefault();
    const el = event.target;
    const changeId = el.closest("[data-change-id]").dataset.changeId;
    const change = this.item.changes.get(changeId);
    if (change) {
      if (tooltip) game.tooltip.dismissLockedTooltip(el.closest(".locked-tooltip"));
      return void pf1.applications.ChangeEditor.wait({ change, document: this.item });
    }
  }

  _onDuplicateChange(event) {
    event.preventDefault();
    const el = event.target;
    const changeId = el.dataset.changeId;
    if (!changeId) return;
    const changes = this.item.toObject().system.changes ?? [];
    const old = changes.find((c) => c._id === changeId);
    if (old) {
      game.tooltip.dismissLockedTooltip(el.closest(".locked-tooltip"));
      delete old._id;
      return pf1.components.ItemChange.create([old], { parent: this.item });
    }
  }

  _onDeleteChange(event) {
    event.preventDefault();
    const el = event.target;
    const changeId = el.dataset.changeId;
    game.tooltip.dismissLockedTooltip(el.closest(".locked-tooltip"));
    this.item.changes.get(changeId)?.delete();
  }

  async _onCreateChange(event) {
    event.preventDefault();

    const [change] = await pf1.components.ItemChange.create([{ modifier: "untyped" }], { parent: this.item });
    if (change) pf1.applications.ChangeEditor.wait({ change, document: this.item });
  }

  async _onNoteControl(event) {
    event.preventDefault();
    const a = event.currentTarget;

    // Add new note
    if (a.classList.contains("add-note")) {
      const contextNotes = this.item.toObject().system.contextNotes || [];
      contextNotes.push(pf1.components.ContextNote.schema.getInitialValue());
      const updateData = { "system.contextNotes": contextNotes };
      return this._updateObject(event, this._getSubmitData(updateData));
    }
    // Remove a note
    if (a.classList.contains("delete-note")) {
      const li = a.closest(".context-note");
      const contextNotes = this.item.toObject().system.contextNotes || [];
      contextNotes.splice(Number(li.dataset.note), 1);
      const updateData = { "system.contextNotes": contextNotes };
      return this._updateObject(event, this._getSubmitData(updateData));
    }
  }

  async _onNoteTargetControl(event) {
    event.preventDefault();
    const a = event.currentTarget;

    if (!this.isEditable) return;

    // Prepare categories and changes to display
    const li = a.closest(".context-note");
    const noteIndex = Number(li.dataset.note);
    const note = this.item.system.contextNotes[noteIndex];
    const categories = pf1.utils.internal.getBuffTargetDictionary("contextNotes", {
      actor: this.item.actor,
      item: this.item,
    });

    // Sort specific categories
    const sortable = new Set(["skill"]);
    const lang = game.settings.get("core", "language");
    for (const category of categories) {
      if (!sortable.has(category.key)) continue;
      category.items.sort((a, b) => a.label.localeCompare(b.label, lang));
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

  async _onLinkControl(event) {
    event.preventDefault();
    const a = event.currentTarget;

    // Delete link
    if (a.classList.contains("delete-link")) {
      const { type, uuid, index } = a.dataset;
      const links = this.item.toObject().system.links?.[type] ?? [];

      const deleted = links.splice(Number(index), 1);

      // Sanity check: Should happen only if update sneaks in between render and click
      if (deleted.uuid && deleted.uuid !== uuid) throw new Error("Link deletion UUID mismatch");

      // Call hook for deleting a link
      Hooks.callAll("pf1DeleteItemLink", this.item, deleted, type);

      const updateData = { "system.links": { [type]: links } };
      return this._updateObject(event, this._getSubmitData(updateData));
    }
  }

  /**
   * Makes a readonly text input editable, and focus it.
   *
   * @param {Event} event
   * @private
   */
  _onInputText(event) {
    event.preventDefault();

    /** @type {HTMLElement} */
    const elem = event.target;

    elem.readOnly = false;

    // Get and set real value
    const { inputValue } = elem.dataset;
    let origValue = inputValue ?? foundry.utils.getProperty(this.item, elem.name);
    const displayValue = elem.value;
    elem.value = origValue;
    elem.select();

    // Restore old display on unfocus if nothing was changed
    elem.addEventListener(
      "blur",
      () => {
        if (typeof origValue === "number") origValue = origValue.toString();
        if (origValue === elem.value) {
          elem.readOnly = true;
          elem.value = displayValue;
        }

        // Clear selection
        const s = document.getSelection();
        if (s.anchorNode === elem || s.anchorNode === elem.parentElement) s.removeAllRanges();
      },
      { once: true, passive: true }
    );
  }

  async _createAttack(event) {
    if (!this.actor) throw new Error(game.i18n.localize("PF1.Error.ItemNoOwner"));

    await this._onSubmit(event, { preventRender: true });

    const item = this.item;

    const attackItem = pf1.documents.item.ItemAttackPF.fromItem(item);

    // Show in quickbar only if if the original item is there
    attackItem.system.showInQuickbar = item.system.showInQuickbar;

    // Create attack
    const newAttack = await Item.implementation.create(attackItem, { parent: this.actor });
    if (!newAttack) throw new Error("Failed to create attack from weapon");

    // Disable quick use of weapon
    await item.update({ "system.showInQuickbar": false });

    // Create link
    await item.createItemLink("children", newAttack, undefined, { interactive: true });

    // Notify user
    ui.notifications.info("PF1.NotificationCreatedAttack", { format: { item: item.name } });
  }

  async _createSpellbook(event) {
    event.preventDefault();
    if (this.item.actor == null) throw new Error(game.i18n.localize("PF1.Error.ItemNoOwner"));
    await this._onSubmit(event, { preventRender: true });

    await this.item.actor.createSpellbook({ ...this.item.system.casting, class: this.item.system.tag });

    // HACK: The above does not re-render the item sheet for some reason
    this.render();
  }

  _onEntrySelector(event) {
    event.preventDefault();

    //if (!this.isEditable) return; // Learned at data can't be seen otherwise

    const a = event.currentTarget;
    const options = {
      name: a.dataset.for,
      title: a.dataset.title,
      flag: a.dataset.flag === "true",
      boolean: a.dataset.boolean === "true",
      flat: a.dataset.flat === "true",
      fields: a.dataset.fields,
      dtypes: a.dataset.dtypes,
    };

    const app = Object.values(foundry.applications.instances).find((o) => {
      return o instanceof pf1.applications.EntrySelector && o.name === options.name && o.document.id === this.id;
    });

    if (app) {
      app.render(true);
      app.bringToFront();
    } else {
      new pf1.applications.EntrySelector({
        ...options,
        document: this.item,
      }).render({ force: true });
    }
  }

  async _onItemSelector(event) {
    event.preventDefault();
    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });
    // This function should never be called without an actor
    if (!this.actor) throw new Error("No actor to find items from.");

    const { type, subType, kind, empty, selected, label, name } = event.currentTarget.dataset;

    const filter = (item) => {
      if (type && item.type !== type) return false;
      if (subType && item.subType !== subType) return false;
      if (subType === "ammo" && kind) {
        if (item.system.extraType !== kind) return false;
      }
      return true;
    };

    const options = {
      window: {
        title: `${game.i18n.format("PF1.SelectSpecific", { specifier: game.i18n.localize(label) })} - ${
          this.actor.name
        }`,
      },
      id: `${this.item.uuid}-item-selector`,
      actor: this.actor,
      empty: empty === "true" || empty !== "false",
      filterFunc: filter,
      selected,
    };

    const item = await pf1.utils.dialog.getItem(options);
    if (item === null) return;

    this.item.update({ [name]: item?.id ?? null });
  }

  /**
   * Control effect notes and footnotes
   *
   * @internal
   * @param {Event} event
   * @returns {Promise<void>}
   */
  async _onCardNoteControl(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const name = a.dataset.name;
    const action = a.dataset.action;

    const notes = foundry.utils.getProperty(this.item.toObject(), name) ?? [];

    switch (action) {
      case "add": {
        notes.push("");
        const updateData = { [name]: notes };
        return this._updateObject(event, this._getSubmitData(updateData));
      }
      case "delete": {
        notes.splice(Number(a.dataset.index), 1);
        const updateData = { [name]: notes };
        return this._updateObject(event, this._getSubmitData(updateData));
      }
    }
  }

  _selectOnClick(event) {
    event.preventDefault();
    const el = event.currentTarget;
    el.select();
  }
}

/**
 * @typedef {object} DescriptionAttribute
 * @property {string} name - Data path to which the input will be written
 * @property {boolean} [fakeName] - Is player lied to about what they're editing. Unused.
 * @property {string} id
 * @property {boolean} [isNumber] - Whether the input is a number (text input)
 * @property {boolean} [isBoolean] - Whether the input is a boolean (checkbox)
 * @property {boolean} [isRange] - Whether this is a dual input for a value and a maximum value
 * @property {string} label - The label for the input
 * @property {string | boolean | number | {value: string | number, name: string}} value - The value that is show in the sidebar.
 *   Ranges require an object with `value` and `name` properties.
 * @property {{value: string | number, name: string}} [max] - Maximum value for a range input
 * @property {number} [decimals] - Number of decimals to display for `number`s
 * @property {boolean} [fakeValue] - Is {@link DescriptionAttribute#inputValue} actually used.
 * @property {string} [inputValue] - Value that will appear in the input field when it is edited,
 *                                   overriding the default value retrieved from the item data
 *                                   using {@link DescriptionAttribute#name}
 */
