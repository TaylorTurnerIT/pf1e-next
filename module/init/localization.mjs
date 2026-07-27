/**
 * Custom variant of `foundry.helpers.Localization.localizeDataModel()` to use regular i18n keys instead of Foundry's special format.
 *
 * @param {foundry.abstract.DataModel} model - model.schema
 */
function localizeDataModel(model) {
  function localizeField(_v, _options) {
    // Localize field
    if (this.label) this.label = game.i18n.localize(this.label);
    if (this.hint) this.hint = game.i18n.localize(this.hint);
    if (this.placeholder) this.placeholder = game.i18n.localize(this.placeholder);

    // Special handling for options.choices since boolean doesn't support it but still records them in options.
    const choices = this.choices ?? this.options.choices;
    if (choices) {
      if (Array.isArray(choices)) {
        if (typeof choices[0] !== "string") {
          for (const entry of choices) {
            entry.label = game.i18n.localize(entry.label);
            // TODO: Group?
          }
        }
      }
      else if (typeof choices === "object") {
        for (const [key, value] of Object.entries(choices)) {
          choices[key] = game.i18n.localize(value);
        }
      }
      // Can't do anything about functions
    }

    if (this instanceof foundry.data.fields.EmbeddedDataField) {
      // NOP?
    }
    // TypedObjectField
    else if (this instanceof foundry.data.fields.TypedObjectField) {
      this.element.apply(localizeField, undefined, { initializeArrays: true });
    }
    // TypedSchemaField
    else if (this instanceof foundry.data.fields.TypedSchemaField) {
      for (const schema of Object.values(this.types)) schema.apply(localizeField, {}, { initializeArrays: true });
    }
  }

  model.schema.apply(localizeField, {}, { initializeArrays: true });
}

/**
 * Pre-localization
 */
Hooks.once("i18nInit", function pf1i18nInit() {
  console.debug("PF1 | Pre-localizing...");

  // Data models not attached to documents
  for (const model of Object.values(pf1.applications.settings)) {
    if (foundry.utils.isSubclass(model, foundry.abstract.DataModel)) {
      localizeDataModel(model);
    }
  }

  const collator = pf1.utils.i18n.sortCollator;

  // Localize pf1.config objects once up-front
  const toLocalize = [
    "abilities",
    "abilitiesShort",
    "alignments",
    "alignmentsShort",
    "currencies",
    "distanceUnits",
    "itemActionTypes",
    "senses",
    "timePeriods",
    "effectDurations",
    "durationEndEvents",
    "ac",
    "featTypes",
    "featTypesPlurals",
    "traitTypes",
    "racialTraitCategories",
    "raceTypes",
    "conditionTypes",
    "lootTypes",
    "flyManeuverabilities",
    "favouredClassBonuses",
    "abilityTypes",
    "weaponGroups",
    "weaponTypes",
    "weaponProperties",
    "spellComponents",
    "spellDescriptors",
    "spellSchools",
    "spellSubschools",
    "spellLevels",
    "spellcasting",
    "armorProficiencies",
    "weaponProficiencies",
    "actorSizes",
    "abilityActivationTypes",
    "abilityActivationTypesPlurals",
    "limitedUsePeriods",
    "equipmentTypes",
    "equipmentSlots",
    "implantSlots",
    "implantTypes",
    "consumableTypes",
    "attackTypes",
    "buffTypes",
    "divineFocus",
    "classSavingThrows",
    "classBAB",
    "classTypes",
    "creatureTypes",
    "creatureSubtypes",
    "measureUnits",
    "measureUnitsShort",
    "areaExpansion",
    "targetDisposition",
    "speedUnits",
    "speedUnitsShort",
    "weightUnitsShort",
    "languages",
    "weaponHoldTypes",
    "auraStrengths",
    "conditionalTargets",
    "bonusTypes",
    "abilityActivationTypes_unchained",
    "abilityActivationTypesPlurals_unchained",
    "actorStatures",
    "ammoTypes",
    "damageResistances",
    "vehicles",
    "woundThresholdConditions",
    "changeFlags",
    "hauntTemplateLabels",
    "traps",
  ];

  // Config (sub-)objects to be sorted
  const toSort = new Set([
    "skills",
    "traitTypes",
    "racialTraitCategories",
    "conditionTypes",
    "consumableTypes",
    "creatureTypes",
    "creatureSubtypes",
    "featTypes",
    "weaponProperties",
    "spellSchools",
    "languages",
  ]);

  /**
   * Helper function to recursively localize object entries
   *
   * @param {object} obj - The object to be localized
   * @param {string} cat - The object's name
   * @returns {object} The localized object
   */
  const doLocalize = (obj, cat) => {
    // Create tuples of (key, localized object/string)
    const localized = Object.entries(obj).map(([key, value]) => {
      if (typeof value === "string") {
        if (value === "") return [key, ""];
        if (import.meta.env.DEV) {
          if (!game.i18n.has(value)) console.warn(`${cat} : "${value}" is not valid i18n key`);
        }
        return [key, game.i18n.localize(value)];
      }
      else if (typeof value === "object") return [key, doLocalize(value, `${cat}.${key}`)];
      return [key, value];
    });

    if (toSort.has(cat)) {
      // Sort simple strings, fall back to sorting by label for objects/categories
      localized.sort(([aKey, aValue], [bKey, bValue]) => {
        // Move misc to bottom of every list
        if (aKey === "misc") return 1;
        else if (bKey === "misc") return -1;

        // Regular sorting of localized strings
        const labelA = typeof aValue === "string" ? aValue : aValue._label;
        const labelB = typeof bValue === "string" ? bValue : bValue._label;
        return collator.compare(labelA, labelB);
      });
    }

    // Get the localized and sorted object out of tuple
    return Object.fromEntries(localized);
  };

  const doLocalizePaths = (obj, paths = []) => {
    for (const path of paths) {
      const value = foundry.utils.getProperty(obj, path);
      if (value) {
        foundry.utils.setProperty(obj, path, game.i18n.localize(value));
      }
    }
  };

  const doLocalizeKeys = (obj, keys = []) => {
    keys = new Set(keys);
    for (const path of Object.keys(foundry.utils.flattenObject(obj))) {
      const key = path.split(".").at(-1);
      if (!keys.has(key)) continue;

      const value = foundry.utils.getProperty(obj, path);
      if (value) {
        foundry.utils.setProperty(obj, path, game.i18n.localize(value));
      }
    }
  };

  // Localize and sort CONFIG objects
  for (const o of toLocalize) {
    pf1.config[o] = doLocalize(pf1.config[o], o);
  }

  // Localize labels ({label})
  const localizeLabels = [
    "skills",
    "buffTargets",
    "buffTargetCategories",
    "contextNoteTargets",
    "contextNoteCategories",
    "savingThrows",
    "ageCategories",
    "chatNotes",
    "vehicleMaterials",
    "hitDieProgression",
  ];
  for (const l of localizeLabels) {
    for (const [k, v] of Object.entries(pf1.config[l])) {
      pf1.config[l][k].label = game.i18n.localize(v.label);
    }
  }

  // Extra attack structure
  doLocalizeKeys(pf1.config.extraAttacks, ["label", "flavor"]);

  // Spell conversion hints
  doLocalizeKeys(pf1.config.spellCosts, ["hint"]);

  // Level-up data
  doLocalizePaths(pf1.config.levelAbilityScoreFeature, ["name", "system.description.value"]);

  // Point buy data
  doLocalizeKeys(pf1.config.pointBuy, ["label"]);

  // Caster type labels
  doLocalizeKeys(pf1.config.caster.type, ["label"]);
  doLocalizeKeys(pf1.config.caster.progression, ["label", "hint"]);

  // Localize registry data
  for (const registry of Object.values({ ...pf1.registry, ...pf1.registry.actions })) {
    if (registry instanceof pf1.registry.Registry) registry.localize();
  }
});
