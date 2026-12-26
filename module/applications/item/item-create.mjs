import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";
import {
  ABILITY_TYPE_OPTIONS,
  BASE_ARMOR_CHASSIS_OPTIONS,
  BASE_WEAPON_CHASSIS_OPTIONS,
  BUFF_SUBTYPE_OPTIONS,
  CONSUMABLE_SUBTYPE_OPTIONS,
  WONDROUS_SLOT_OPTIONS,
  buildQuickCreateItemData,
  getDestinationTabForCategory,
  getQuickCreateCategories,
  getQuickCreateCategory,
  getStarterPresetsForCategory,
} from "../../ux-next/item-authoring/starter-presets.ts";

const { Application, HandlebarsApplicationMixin } = foundry.applications.api;

const ABILITY_SCORE_CHOICES = Object.freeze([
  { value: "str", label: "Strength" },
  { value: "dex", label: "Dexterity" },
  { value: "con", label: "Constitution" },
  { value: "int", label: "Intelligence" },
  { value: "wis", label: "Wisdom" },
  { value: "cha", label: "Charisma" },
]);

const ARMOR_CATEGORY_TO_EQUIPMENT_SUBTYPE = Object.freeze({
  light: "lightArmor",
  medium: "mediumArmor",
  heavy: "heavyArmor",
});

/**
 * Resolve the best initial Quick Create category for a given Foundry type/subType and allowed category list.
 *
 * @param {readonly object[]} categories
 * @param {string | undefined} type
 * @param {string | undefined} subType
 * @returns {object | null}
 */
function resolveInitialCategory(categories, type, subType) {
  if (!categories.length) return null;
  if (type === "equipment") {
    if (subType === "armor" || subType === "shield") {
      const armorCat = categories.find((c) => c.id === "armor");
      if (armorCat) return armorCat;
    }
    if (subType && subType !== "armor" && subType !== "shield") {
      const wondrousCat = categories.find((c) => c.id === "wondrous");
      if (wondrousCat) return wondrousCat;
    }
  }

  if (type) {
    const exact = categories.find((c) => c.foundryType === type);
    if (exact) return exact;
    const accepted = categories.find((c) => c.acceptedFoundryTypes.includes(type));
    if (accepted) return accepted;
  }

  return categories[0];
}

/**
 * Resolve an allowed Foundry item type for the active Quick Create category.
 *
 * @param {object | null} category
 * @param {Set<string> | undefined} allowedTypes
 * @param {string | undefined} preferredType
 * @returns {string}
 */
function resolveAllowedFoundryType(category, allowedTypes, preferredType) {
  if (!category) {
    if (preferredType && (!allowedTypes || allowedTypes.has(preferredType))) return preferredType;
    if (allowedTypes && allowedTypes.size > 0) return [...allowedTypes][0];
    return preferredType || CONFIG.Item.defaultType;
  }

  if (category.id === "other") {
    const candidates = allowedTypes && allowedTypes.size > 0
      ? category.acceptedFoundryTypes.filter((t) => allowedTypes.has(t))
      : [...category.acceptedFoundryTypes];
    if (preferredType && candidates.includes(preferredType)) return preferredType;
    if (candidates.length > 0) return candidates[0];
  }

  if (!allowedTypes || allowedTypes.has(category.foundryType)) {
    return category.foundryType;
  }

  const fallback = category.acceptedFoundryTypes.find((t) => allowedTypes.has(t));
  if (fallback) return fallback;
  return [...allowedTypes][0] ?? category.foundryType;
}

/**
 * Derivate of Foundry's Item.createDialog() functionality with Guided Quick Create categories,
 * quick setup controls, starter presets, and post-create tab routing.
 */
export class ItemCreateDialog extends HandlebarsApplicationMixin(NoAutocomplete(Application)) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Data supplied to dialog for creation
   *
   * @type {object}
   */
  initialData;

  /**
   * Data to create actual item from
   *
   * @type {object}
   */
  createData = {};

  /**
   * Guided Quick Create UI state
   *
   * @type {{
   *   categoryId: string | null,
   *   presetId: string,
   *   presetAbility: string,
   *   weaponChassisId: string,
   *   armorChassisId: string,
   *   wondrousSlot: string,
   *   abilityType: string,
   *   buffSubType: string,
   *   consumableSubType: string,
   *   customType: string,
   *   preserveInitialSubType: boolean,
   * }}
   */
  quickState = {
    categoryId: null,
    presetId: "blank",
    presetAbility: "str",
    weaponChassisId: "",
    armorChassisId: "",
    wondrousSlot: "slotless",
    abilityType: "ex",
    buffSubType: "temp",
    consumableSubType: "potion",
    customType: "",
    preserveInitialSubType: false,
  };

  constructor({ creationData = {}, ...options } = {}) {
    super(options);

    this.initialData = foundry.utils.deepClone(creationData);
    this._initializeQuickState();
    this._updateCreationData(this.initialData);
  }

  /**
   * Initialize guided Quick Create state while strictly honoring caller `options.types` and `creationData`.
   *
   * @internal
   */
  _initializeQuickState() {
    const categories = getQuickCreateCategories(this.options.types);
    const desiredType = this.initialData.type || this.packType || CONFIG.Item.defaultType;
    const desiredSubType = this.initialData.system?.subType;

    const category = resolveInitialCategory(categories, desiredType, desiredSubType);
    const resolvedType = resolveAllowedFoundryType(category, this.options.types, desiredType);

    this.quickState.categoryId = category?.id ?? null;
    this.quickState.presetId = "blank";
    this.quickState.customType = resolvedType;
    this.quickState.preserveInitialSubType = Boolean(desiredSubType);

    if (typeof this.initialData.system?.slot === "string" && this.initialData.system.slot) {
      this.quickState.wondrousSlot = this.initialData.system.slot;
    }
    if (typeof this.initialData.system?.abilityType === "string" && this.initialData.system.abilityType) {
      this.quickState.abilityType = this.initialData.system.abilityType;
    }
    if (resolvedType === "buff" && typeof desiredSubType === "string" && desiredSubType) {
      this.quickState.buffSubType = desiredSubType;
    }
    if (resolvedType === "consumable" && typeof desiredSubType === "string" && desiredSubType) {
      this.quickState.consumableSubType = desiredSubType;
    }
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.createOptions ??= {};

    if (options.types) options.types = new Set(options.types);

    return options;
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    return _loc("DOCUMENT.Create", { type: _loc("DOCUMENT.Item") });
  }

  getDefaultName() {
    const type = this.createData.type;
    const subType = this.createData.system?.subType;

    const { parent, pack } = this.options.createOptions;

    return Item.implementation.defaultName({ type, subType, pack, parent });
  }

  /**
   * Pack this item is being created in.
   *
   * @type {foundry.documents.collections.CompendiumCollection | void}
   */
  get pack() {
    const { pack: packId } = this.options.createOptions;
    return game.packs.get(packId);
  }

  /**
   * Get most common item type in pack.
   *
   * @type {string | void}
   */
  get packType() {
    const pack = this.pack;
    if (!pack) return;
    if (pack.index.size === 0) return;

    const typeCounts = Object.create(null);
    for (const e of pack.index) {
      typeCounts[e.type] ??= 0;
      typeCounts[e.type]++;
    }

    const types = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]);
    const commonType = types[0];
    return commonType?.[0];
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "dialog",
    id: "create-item-{id}",
    form: {
      handler: this._onSubmit,
      closeOnSubmit: true,
    },
    window: {
      icon: "fa-regular fa-square-plus",
      contentTag: "form",
      contentClasses: ["standard-form", "dialog-form"],
      minimizable: false,
    },
    position: {
      height: "auto",
      width: 560,
    },
    classes: ["pf1", "pf1n-app", "dialog", "create-document", "create-item"],
    actions: {
      selectCategory: this._onSelectCategory,
      selectPreset: this._onSelectPreset,
      cancelCreate: this._onCancelCreate,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/widgets/item-create.hbs",
    },
  };

  /**
   * @param {string} type - Item type
   * @returns {Record<string,string>|null} - Option mapping
   */
  getSubtypes(type) {
    switch (type) {
      case "class":
        return pf1.config.classTypes;
      case "race":
        return null;
      case "attack":
        return pf1.config.attackTypes;
      case "feat":
        return pf1.config.featTypes;
      case "weapon": {
        const subtypes = {};
        for (const [key, value] of Object.entries(pf1.config.weaponTypes)) {
          subtypes[key] = value._label;
        }
        return subtypes;
      }
      case "equipment": {
        const subtypes = {};
        for (const [key, value] of Object.entries(pf1.config.equipmentTypes)) {
          subtypes[key] = value._label;
        }
        return subtypes;
      }
      case "consumable":
        return pf1.config.consumableTypes;
      case "loot":
        return pf1.config.lootTypes;
      case "spell":
        return null;
      case "buff":
        return pf1.config.buffTypes;
      case "implant":
        return pf1.config.implantTypes;
      case "container":
        return null;
      case "ammo":
        return pf1.config.ammoTypes;
      default:
        return null;
    }
  }

  /**
   * Resolve the post-create destination tab for the currently selected category/type.
   *
   * @returns {"forge" | "effects" | null}
   */
  getDestinationTab() {
    if (this.quickState.categoryId) {
      const catId = this.quickState.categoryId;
      // Only route to effects for supported item types; skip containers/spellcasting
      if (catId === "other" && ["container", "spellcasting"].includes(this.createData.type)) {
        return null;
      }
      return getDestinationTabForCategory(catId);
    }

    if (this.createData.type === "weapon") return "forge";
    if (this.createData.type === "equipment" && ["armor", "shield"].includes(this.createData.system?.subType)) {
      return "forge";
    }
    if (["container", "spellcasting"].includes(this.createData.type)) return null;
    return "effects";
  }

  /**
   * Build the final Foundry Item create payload from current guided Quick Create state.
   *
   * @param {object} [formObject]
   * @returns {{ createData: object, destinationTab: "forge" | "effects" | null, footerHint: string }}
   */
  buildFinalCreatePayload(formObject = {}) {
    const mergedForm = foundry.utils.expandObject(formObject);
    this._syncQuickStateFromForm(mergedForm);

    const categoryId = this.quickState.categoryId;
    if (!categoryId) {
      const data = this._updateCreationData(mergedForm);
      const destinationTab = this.getDestinationTab();
      return {
        createData: data,
        destinationTab,
        footerHint: destinationTab === "forge" ? "Opens to Enchantment & Material" : "Opens to Effects",
      };
    }

    const category = getQuickCreateCategory(categoryId);
    const resolvedType = resolveAllowedFoundryType(
      category,
      this.options.types,
      mergedForm.type || this.quickState.customType,
    );

    const rawName = typeof mergedForm.name === "string" ? mergedForm.name : (this.createData.name ?? "");
    const built = buildQuickCreateItemData({
      name: rawName,
      categoryId,
      presetId: this.quickState.presetId,
      presetAbility: this.quickState.presetAbility,
      wondrousSlot: this.quickState.wondrousSlot,
      abilityType: this.quickState.abilityType,
      weaponChassisId: this.quickState.weaponChassisId || undefined,
      armorChassisId: this.quickState.armorChassisId || undefined,
      consumableSubType: this.quickState.consumableSubType,
      buffSubType: this.quickState.buffSubType,
      foundryTypeOverride: resolvedType,
    });

    const system = foundry.utils.deepClone(built.system);

    // Normalize chassis price into PhysicalItemModel `{ base, unit }` structure & enrich Forge compatibility fields
    if (typeof system.price === "number") {
      system.price = { base: system.price, unit: "gp" };
    }
    if (categoryId === "weapon" && this.quickState.weaponChassisId) {
      const chassis = BASE_WEAPON_CHASSIS_OPTIONS.find((c) => c.id === this.quickState.weaponChassisId);
      if (chassis) {
        system.weaponSubtype = chassis.isRanged ? "ranged" : chassis.handedness;
        if (chassis.isFinesseable) {
          system.properties = ["fin"];
        }
      }
    }
    if (categoryId === "armor" && this.quickState.armorChassisId) {
      const chassis = BASE_ARMOR_CHASSIS_OPTIONS.find((c) => c.id === this.quickState.armorChassisId);
      if (chassis) {
        if (chassis.subType === "armor") {
          system.equipmentSubtype = ARMOR_CATEGORY_TO_EQUIPMENT_SUBTYPE[chassis.armorCategory] ?? "lightArmor";
        }
        else {
          system.equipmentSubtype = chassis.id === "buckler" ? "buckler" : "heavyShield";
        }
      }
    }

    // Preserve explicit caller initial subType if the user kept the initial category and didn't override it
    if (
      this.quickState.preserveInitialSubType
      && this.initialData.system?.subType
      && (!this.quickState.armorChassisId && !this.quickState.weaponChassisId)
    ) {
      const validSubtypes = this.getSubtypes(resolvedType);
      if (validSubtypes && this.initialData.system.subType in validSubtypes && !mergedForm.system?.subType) {
        system.subType = this.initialData.system.subType;
      }
    }

    if (mergedForm.system?.subType) {
      system.subType = mergedForm.system.subType;
    }

    const combined = foundry.utils.mergeObject(
      this.initialData,
      {
        name: rawName,
        type: built.type,
        ...(mergedForm.folder ? { folder: mergedForm.folder } : {}),
        system,
      },
      { inplace: false },
    );

    if (!combined.folder) delete combined.folder;

    const validSubtypes = this.getSubtypes(combined.type);
    if (!validSubtypes) {
      delete combined.system.subType;
    }
    else if (!combined.system.subType || !(combined.system.subType in validSubtypes)) {
      combined.system.subType = Object.keys(validSubtypes)[0];
    }

    this.createData = combined;
    const destinationTab = this.getDestinationTab();

    return {
      createData: combined,
      destinationTab,
      footerHint: built.footerHint,
    };
  }

  /**
   * Sync guided Quick Create state fields from form input values.
   *
   * @param {object} formObj
   */
  _syncQuickStateFromForm(formObj) {
    if (!formObj || typeof formObj !== "object") return;
    if (typeof formObj.name === "string") this.createData.name = formObj.name;
    if (typeof formObj.folder === "string") this.createData.folder = formObj.folder;
    if (typeof formObj.type === "string" && formObj.type) {
      this.quickState.customType = formObj.type;
    }
    if (typeof formObj.weaponChassisId === "string") this.quickState.weaponChassisId = formObj.weaponChassisId;
    if (typeof formObj.armorChassisId === "string") this.quickState.armorChassisId = formObj.armorChassisId;
    if (typeof formObj.wondrousSlot === "string" && formObj.wondrousSlot) {
      this.quickState.wondrousSlot = formObj.wondrousSlot;
    }
    if (typeof formObj.abilityType === "string" && formObj.abilityType) {
      this.quickState.abilityType = formObj.abilityType;
    }
    if (typeof formObj.buffSubType === "string" && formObj.buffSubType) {
      this.quickState.buffSubType = formObj.buffSubType;
    }
    if (typeof formObj.consumableSubType === "string" && formObj.consumableSubType) {
      this.quickState.consumableSubType = formObj.consumableSubType;
    }
    if (typeof formObj.presetAbility === "string" && formObj.presetAbility) {
      this.quickState.presetAbility = formObj.presetAbility;
    }
  }

  /**
   * Called by {@link _preparePartContext}
   *
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} _options
   * @returns {object}
   */
  _prepareFormContext(context, _options) {
    const { parent, pack } = this.options.createOptions;

    let collection;
    if (!parent) {
      if (pack) collection = game.packs.get(pack);
      else collection = game.items;
    }

    const folders = Object.fromEntries(
      (collection?._formatFolderSelectOptions() ?? []).map(({ id, name }) => [id, name]),
    );

    const collator = pf1.utils.i18n.sortCollator;
    const allTypes = Object.fromEntries(
      Object.entries(CONFIG.Item.typeLabels)
        .map(([key, label]) => [key, _loc(label)])
        .sort(([_key0, label0], [_key1, label1]) => collator.compare(label0, label1)),
    );
    delete allTypes.base;
    delete allTypes.spellcasting;

    if (this.options.types) {
      for (const type of Object.keys(allTypes)) {
        if (!this.options.types.has(type)) delete allTypes[type];
      }
    }

    const availableCategories = getQuickCreateCategories(this.options.types);
    const activeCategory = this.quickState.categoryId
      ? availableCategories.find((c) => c.id === this.quickState.categoryId) ?? availableCategories[0] ?? null
      : null;

    if (activeCategory) {
      this.quickState.categoryId = activeCategory.id;
      const resolvedType = resolveAllowedFoundryType(activeCategory, this.options.types, this.quickState.customType);
      this.quickState.customType = resolvedType;
      this.createData.type = resolvedType;
    }

    const createData = this.createData;
    createData.system ??= {};

    let subtypes = this.getSubtypes(createData.type);
    if (!subtypes && createData.system?.subType !== undefined) delete createData.system.subType;
    if (subtypes) {
      subtypes = Object.fromEntries(
        Object.entries(subtypes).sort(([_key0, label0], [_key1, label1]) => collator.compare(label0, label1)),
      );
      if (!subtypes[createData.system.subType]) {
        createData.system.subType = Object.keys(subtypes)[0];
      }
    }
    else {
      createData.system.subType = undefined;
    }

    const categoryCards = availableCategories.map((cat) => ({
      id: cat.id,
      label: cat.label,
      description: cat.description,
      selected: activeCategory?.id === cat.id,
    }));

    const availablePresets = activeCategory
      ? getStarterPresetsForCategory(activeCategory.id)
      : [];
    if (availablePresets.length > 0 && !availablePresets.some((p) => p.id === this.quickState.presetId)) {
      this.quickState.presetId = availablePresets[0].id;
    }
    const presetCards = availablePresets.map((preset) => ({
      id: preset.id,
      label: preset.label,
      description: preset.description,
      selected: this.quickState.presetId === preset.id,
    }));

    // Build Other Gear type choices restricted to other.acceptedFoundryTypes & options.types
    let otherTypes = null;
    if (activeCategory?.id === "other") {
      otherTypes = Object.fromEntries(
        Object.entries(allTypes).filter(([key]) => activeCategory.acceptedFoundryTypes.includes(key)),
      );
      if (Object.keys(otherTypes).length <= 1) otherTypes = null;
    }

    const quickDetailKind = activeCategory?.quickDetailKind ?? "none";
    const destinationTab = this.getDestinationTab();
    const footerHint = activeCategory
      ? activeCategory.footerHint
      : (destinationTab === "forge" ? "Opens to Enchantment & Material" : "Opens to Effects");

    context.name = createData.name ?? "";
    context.defaultName = this.getDefaultName(false);
    context.folder = createData.folder;
    context.type = createData.type;
    context.subtype = createData.system?.subType || null;
    context.typeHint = CONFIG.Item.typeHints?.[context.type];
    context.choices = {
      folders,
      types: allTypes,
      subtypes,
      otherTypes,
    };
    if (Object.keys(folders).length === 0) delete context.choices.folders;

    context.quickCreate = {
      guided: availableCategories.length > 0,
      categories: categoryCards,
      showCategoryGrid: categoryCards.length > 1,
      activeCategoryLabel: activeCategory?.label ?? "",
      presets: presetCards,
      hasPresets: presetCards.length > 1,
      showPresetAbilityPicker: this.quickState.presetId === "ability-booster",
      abilityScoreChoices: ABILITY_SCORE_CHOICES.map((opt) => ({
        ...opt,
        selected: opt.value === this.quickState.presetAbility,
      })),
      quickDetailKind,
      isWeaponChassis: quickDetailKind === "weapon-chassis",
      isArmorChassis: quickDetailKind === "armor-chassis",
      isWondrousSlot: quickDetailKind === "wondrous-slot",
      isAbilityType: quickDetailKind === "ability-type",
      isBuffSubType: quickDetailKind === "buff-subtype",
      isConsumableSubType: quickDetailKind === "consumable-subtype",
      isOtherCategory: activeCategory?.id === "other",
      weaponChassisOptions: BASE_WEAPON_CHASSIS_OPTIONS.map((c) => ({
        value: c.id,
        label: c.label,
        selected: c.id === this.quickState.weaponChassisId,
      })),
      armorChassisOptions: BASE_ARMOR_CHASSIS_OPTIONS.map((c) => ({
        value: c.id,
        label: c.label,
        selected: c.id === this.quickState.armorChassisId,
      })),
      wondrousSlotOptions: WONDROUS_SLOT_OPTIONS.map((opt) => ({
        ...opt,
        selected: opt.value === this.quickState.wondrousSlot,
      })),
      abilityTypeOptions: ABILITY_TYPE_OPTIONS.map((opt) => ({
        ...opt,
        selected: opt.value === this.quickState.abilityType,
      })),
      buffSubTypeOptions: BUFF_SUBTYPE_OPTIONS.map((opt) => ({
        ...opt,
        selected: opt.value === this.quickState.buffSubType,
      })),
      consumableSubTypeOptions: CONSUMABLE_SUBTYPE_OPTIONS.map((opt) => ({
        ...opt,
        selected: opt.value === this.quickState.consumableSubType,
      })),
      destinationTab,
      footerHint,
      submitLabel: "Create & Open Sheet",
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
    context = await super._preparePartContext(partId, context, options);

    if (partId === "form") {
      this._prepareFormContext(context, options);
    }

    return context;
  }

  /**
   * Select a plain-English Quick Create category.
   *
   * @private
   * @this {ItemCreateDialog}
   * @param {PointerEvent} _event
   * @param {HTMLElement} target
   */
  static async _onSelectCategory(_event, target) {
    const categoryId = target?.dataset?.categoryId;
    if (!categoryId) return;
    const allowed = getQuickCreateCategories(this.options.types);
    const match = allowed.find((c) => c.id === categoryId);
    if (!match) return;

    this.quickState.categoryId = match.id;
    this.quickState.preserveInitialSubType = false;
    this.quickState.customType = resolveAllowedFoundryType(match, this.options.types, match.foundryType);
    this.createData.type = this.quickState.customType;
    this.createData.system ??= {};
    if (match.defaultSubType) {
      this.createData.system.subType = match.defaultSubType;
    }

    const presets = getStarterPresetsForCategory(match.id);
    if (!presets.some((p) => p.id === this.quickState.presetId)) {
      this.quickState.presetId = presets[0]?.id ?? "blank";
    }

    await this.render({ parts: ["form"] });
  }

  /**
   * Select a starter preset template.
   *
   * @private
   * @this {ItemCreateDialog}
   * @param {PointerEvent} _event
   * @param {HTMLElement} target
   */
  static async _onSelectPreset(_event, target) {
    const presetId = target?.dataset?.presetId;
    if (!presetId) return;
    this.quickState.presetId = presetId;
    await this.render({ parts: ["form"] });
  }

  /**
   * Cancel dialog explicitly without creating an item.
   *
   * @private
   * @this {ItemCreateDialog}
   */
  static async _onCancelCreate() {
    await this.close();
  }

  /**
   * @override
   * @hidden
   * @param {object} formConfig
   * @param {Event} event
   */
  _onChangeForm(formConfig, event) {
    const raw = new foundry.applications.ux.FormDataExtended(event.currentTarget).object;
    this._syncQuickStateFromForm(foundry.utils.expandObject(raw));
    if (!this.quickState.categoryId || this.quickState.categoryId === "other") {
      this._updateCreationData(raw);
    }

    super._onChangeForm(formConfig, event);

    // Don't re-render on text input changes to preserve typing focus.
    if (event.target instanceof HTMLInputElement) return;

    this.render({ parts: ["form"] });
  }

  /**
   * @internal
   * @param {object} data
   * @returns {typeof this.createData}
   */
  _updateCreationData(data = {}) {
    // Fill in default type based on pack contents or use default type
    data.type ||= this.packType || CONFIG.Item.defaultType;

    // If type does not match restrictions, assume first allowed type is correct
    if (this.options.types && !this.options.types.has(data.type)) {
      data.type = [...this.options.types][0];
    }

    this.createData = foundry.utils.mergeObject(this.initialData, data, { inplace: false });

    this.createData.system ??= {};

    // Clean up data
    if (!data.folder && !this.initialData.folder) delete this.createData.folder;

    const subtypes = this.getSubtypes(this.createData.type);
    if (!subtypes) delete this.createData.system.subType;

    // HACK: Allows creating spellcasting config with invalid data
    if (data.type === "spellcasting") {
      this.createData.system.tag = "placeholder";
    }

    return this.createData;
  }

  /**
   * @override
   * @this {ItemCreateDialog}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {FormDataExtended} formData
   */
  static async _onSubmit(event, form, formData) {
    const { createData, destinationTab } = this.buildFinalCreatePayload(formData.object);

    if (!createData.name?.trim()) {
      createData.name = this.getDefaultName(false);
    }
    if (!createData.folder) delete createData.folder;
    if (!createData.name?.trim()) {
      const { pack, parent } = this.options.createOptions;
      createData.name = Item.implementation.defaultName({ type: createData.type, parent, pack });
    }

    const shouldRenderSheet = this.options.createOptions.renderSheet !== false;
    const createOpts = { ...this.options.createOptions, renderSheet: false };

    const promise = Promise.resolve(Item.implementation.create(createData, createOpts)).then(async (created) => {
      if (created && shouldRenderSheet && created.sheet) {
        const sheet = created.sheet;
        if (destinationTab) {
          if (sheet.options && typeof sheet.options === "object") {
            sheet.options.initialTab = destinationTab;
          }
          await sheet.render({ force: true, tab: destinationTab });
          if (typeof sheet.changeTab === "function") {
            const hasTab = typeof sheet._getTabsConfig !== "function"
              || Boolean(sheet._getTabsConfig("primary")?.tabs?.some((t) => t.id === destinationTab));
            if (hasTab) {
              sheet.changeTab(destinationTab, "primary", { force: true });
            }
          }
        }
        else {
          await sheet.render({ force: true });
        }
      }
      return created;
    });

    this.#resolvers.resolve(promise);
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
   * Wait for dialog to be resolved.
   *
   * @param {object} [options] Options to pass to the constructor.
   * @param {object} [renderOptions] - Options to render call
   * @returns {Promise<pf1.documents.ItemPF | null>} Created item or null.
   */
  static wait(options = {}, renderOptions = {}) {
    const app = new this(options);
    app.render({ ...renderOptions, force: true });
    return app.promise;
  }

  static waitPrompt(...args) {
    foundry.utils.logCompatibilityWarning(
      "pf1.applications.item.CreateDialog.waitPrompt() is deprecated in favor of pf1.applications.item.CreateDialog.wait()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.wait(...args);
  }
}
