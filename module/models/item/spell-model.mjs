import * as PF1CONST from "../../const.mjs";
import { RollPF } from "../../dice/roll.mjs";
import { ActionItemModel } from "./abstract/action-item-model.mjs";

/**
 * Validates key to be safe alphanumerical
 *
 * @param {string} key
 */
function validateKey(key) {
  if (!/^[a-z][a-z0-9\s]+$/i.test(key)) {
    throw new Error("Key must not contain special characters");
  }
}

/**
 * Spell item data model
 *
 * @hideconstructor
 */
export class SpellModel extends ActionItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "spell",
    label: "CONFIG.Item.typeLabels.spell",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ changes: false }),
      learnedAt: new fields.SchemaField(
        {
          class: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            },
          ),
          domain: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            },
          ),
          subDomain: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            },
          ),
          elementalSchool: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            },
          ),
          bloodline: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            },
          ),
        },
        { ...optional },
      ),
      level: new fields.NumberField({ min: 0, integer: true, nullable: false, initial: 1, required: true }),
      clOffset: new fields.NumberField({ integer: true, ...optional }),
      slOffset: new fields.NumberField({ integer: true, ...optional }),
      school: new fields.StringField({ blank: false, required: true, initial: "uni" }),
      subschool: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      descriptors: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      components: new fields.SchemaField({
        value: new fields.StringField({ ...optional }),
        verbal: new fields.BooleanField({ ...optional }),
        somatic: new fields.BooleanField({ ...optional }),
        thought: new fields.BooleanField({ ...optional }),
        emotion: new fields.BooleanField({ ...optional }),
        material: new fields.BooleanField({ ...optional }),
        focus: new fields.BooleanField({ ...optional }),
        divineFocus: new fields.NumberField({ min: 0, integer: true, ...optional }),
      }),
      materials: new fields.SchemaField(
        {
          value: new fields.StringField({ ...optional }),
          focus: new fields.StringField({ ...optional }),
          gpValue: new fields.NumberField({ min: 0, ...optional }),
        },
        { ...optional },
      ),
      profile: new fields.StringField({ ...optional }),
      preparation: new fields.SchemaField(
        {
          value: new fields.NumberField({ integer: true, min: 0, nullable: false, ...optional }),
          max: new fields.NumberField({ integer: true, min: 0, nullable: false, ...optional }),
        },
        { ...optional },
      ),
      uses: new fields.SchemaField(
        {
          cost: new pf1.models.fields.FormulaField({ ...optional }),
        },
        { ...optional },
      ),
      atWill: new fields.BooleanField({ ...optional }),
      sr: new fields.BooleanField({ ...optional }),
      domain: new fields.BooleanField({ ...optional }),
      slotCost: new fields.NumberField({ integer: true, min: 0, ...optional }),
      spellPoints: new fields.SchemaField(
        {
          cost: new pf1.models.fields.FormulaField(),
        },
        { ...optional },
      ),
      // Additional Configs
      clCheck: new fields.BooleanField({ ...optional }),
    };

    // Spells don't have the following
    delete schema.subType;
    delete schema.tag;

    return schema;
  }

  /**
   * @override
   * @hidden
   * @param {object} data Creation data
   * @param {object} options Context options
   * @param {User} user Triggering user
   */
  async _preCreate(data, options, user) {
    await super._preCreate(data, options, user);

    // Following is only if the item is added on actor
    if (!this.parent.actor) return;

    const profile = this.getProfile()?.system;
    // Swap non-psychic components for psychic ones
    if (profile?.kind === "psychic") {
      if (this.components.verbal === true) {
        data.system.components.verbal = false;
        data.system.components.thought = true;
      }
      if (this.components.somatic === true) {
        data.system.components.somatic = false;
        data.system.components.emotion = true;
      }
    }

    this.constructor._adjustNewItem(this.parent, data, false);
  }

  /** @inheritDoc */
  static _adjustNewItem(item, itemData, override = false) {
    if (!item.actor) return;

    /** @type {pf1.models.item.SpellcastingModel} */
    const profile = item.system.getProfile()?.system;

    // Assign level if undefined
    if (override || !Number.isFinite(itemData.system?.level)) {
      const level = item.system.learnedAt?.class?.[profile?.class];
      if (Number.isFinite(level)) {
        itemData.system.level = Math.clamp(level, 0, 9);
      }
    }

    // Prepare if undefined
    if (override || !Number.isFinite(itemData.system?.preparation?.value)) {
      // Only spontaneous casters auto-prepare new spells
      if (["spontaneous"].includes(profile?.type)) {
        itemData.system.preparation ??= {};
        itemData.system.preparation.value = 1;
        itemData.system.preparation.max = 1;
      }
    }
  }

  /**
   * @override
   * @hidden
   * @param {object & {system:SpellModel}} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

    this._preparationPreUpdate(changed);
  }

  /**
   * Constrains and alters prepared slot updates to result in meaningful end results.
   *
   * @private
   * @param {object & {system:SpellModel}} changed Change data in pre-update
   */
  _preparationPreUpdate(changed) {
    const prep = changed.system.preparation;
    if (!prep) return;

    const current = this.preparation;
    const max = prep.max ?? current.max ?? 0;
    const left = prep.value ?? current.value ?? 0;
    // Constrain left and max to sane values
    if (left > max) {
      if (prep.max !== undefined) {
        prep.value = max;
      }
      else if (prep.value !== undefined) {
        prep.max = left;
      }
    }
    else if (left < max) {
      // Reset max to zero also when marking spell not known/prepared for spontaneous
      const sb = this.getProfile();
      if (sb?.system.spontaneous) prep.max = 0;
    }
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // Since 2023-01-05
    // Remove autoDeductCharges to plain charge cost
    if (source.uses) {
      const toggle = source.uses.autoDeductCharges;
      if (toggle !== undefined) {
        // Mimic old setting by setting cost to 0
        if (toggle === false) {
          source.uses.cost ??= "0";
        }
      }
      // Special handling for cantrips if the above didn't match
      else if (source.level === 0) {
        const defaultAction = source.actions?.[0];
        // Check for presence of obsoleted autoDeductCharges in first action
        if (defaultAction?.uses?.cost === true) {
          source.uses.cost ??= "0";
        }
      }
    }

    // Migrates the weird .shortDescription back to .description.value
    // Added with PF1 v10
    if (source.shortDescription?.length) {
      // If description.value exists, it's the older oversized pre-rendered version that is unwanted
      source.description ??= {};
      source.description.value = source.shortDescription;
    }

    // Convert .types string to .descriptors array
    if (source.types?.length) {
      const descriptors = source.types
        .split(",")
        .flatMap((x) => x.split(";"))
        .filter(Boolean)
        .map((x) => x.trim());

      const value = [];
      const custom = [];
      const entries = Object.entries(pf1.config.spellDescriptors);
      for (const desc of descriptors) {
        const exists = entries.find(
          ([k, v]) => desc.toLowerCase() === k.toLowerCase() || desc.toLowerCase() === v.toLowerCase(),
        );
        if (exists) {
          value.push(exists[0]);
        }
        else {
          custom.push(desc);
        }
      }

      source.descriptors = [...new Set([...value, ...custom])];
    }

    // Subschool string to string[]
    if (typeof source.subschool === "string") {
      // Split current custom string into options
      const customSubschools = source.subschool
        .split(",")
        .flatMap((x) => x.split(";"))
        .map((x) => x.trim())
        .filter(Boolean);

      // Attempt to parse custom entries
      const values = [];
      const entries = Object.entries(pf1.config.spellSubschools);
      for (const subschool of customSubschools) {
        for (const [ssId, ssLabel] of entries) {
          if (subschool in pf1.config.spellSubschools) {
            values.push(ssId);
            break;
          }
          const re = new RegExp(ssLabel, "i");
          if (re.test(subschool)) {
            values.push(ssId);
            break;
          }
        }
        values.push(subschool);
      }

      source.subschool = [...new Set(values)];
    }

    if (source.preparation) {
      // .preparation.autoDeductCharges:bool to .uses.cost:number
      // @since ??
      if (source.preparation.autoDeductCharges === false) {
        source.uses ??= {};
        source.uses.cost ??= "0";
      }
    }

    if (source.spellbook) {
      source.profile ||= source.spellbook;
    }

    return super.migrateData(source, ...args);
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.slotCost ??= 1;
    this.restricted = false;

    this.atWill ??= false;
    if (this.atWill) this.slotCost = 0;

    this.sr ??= true;
    this.domain ??= false;

    this.preparation ??= {};
    this.preparation.value ??= 0;
    this.preparation.max ??= 0;

    this.school ??= "misc";
    this.subschool ??= new Set();
    this.descriptors ??= new Set();

    this.learnedAt ??= {};

    this.spellPoints ??= {};
    this.spellPoints.enabled ??= false;

    this.components.value ??= "";
    this.components.verbal ?? false;
    this.components.somatic ??= false;
    this.components.thought ??= false;
    this.components.emotion ??= false;
    this.components.material ??= false;
    this.components.focus ??= false;
    this.components.divineFocus ??= 0;

    this.materials ??= {};
  }

  prepareDerivedData() {
    super.prepareDerivedData();

    const profile = this.getProfile()?.system;
    if (!profile) {
      this.spellPoints.enabled = false;
      return;
    }

    this.spellPoints.enabled = profile.spellPoints.enabled;

    // Restricted schools
    if (profile.restrictions.size) {
      this.restricted
        = profile.restrictions.has(this.school)
          || this.subschool.standard.intersects(profile.restrictions)
          || this.descriptors.standard.intersects(profile.restrictions);

      // Adjust slot cost only if it has not been explicitly set
      if (this.restricted && typeof this._source.slotCost !== "number") {
        this.slotCost *= pf1.config.restrictedSpellSlotMultiplier;
      }
    }

    // Soft set cantrips to zero default cost if spellcasting has unlimited cantrips
    if (this.level === 0 && profile?.cantrips.limited === false) {
      this.uses.cost = "0";
      if (this.preparation.max > 1) this.preparation.max = 1;
      if (this.preparation.value > 1) this.preparation.value = 1;
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source.profile) delete source.profile;
    if (source.domain === false) delete source.domain;

    if (source.atWill === false) delete source.atWill;
    if (source.sr === true) delete source.sr;

    if (!source.slOffset) delete source.slOffset;
    if (!source.clOffset) delete source.clOffset;
    if (source.slotCost === null) delete source.slotCost;

    if (source.components) {
      if (source.components.emotion === false) delete source.components.emotion;
      if (source.components.thought === false) delete source.components.thought;
      if (source.components.focus === false) delete source.components.focus;

      if (!source.components.divineFocus) delete source.components.divineFocus;

      if (source.components.material === false) delete source.components.material;
      if (source.components.somatic === false) delete source.components.somatic;
      if (source.components.verbal === false) delete source.components.verbal;

      if (!source.components.value) delete source.components.value;

      if (foundry.utils.isEmpty(source.components)) delete source.components;
    }

    if (source.materials) {
      if (!source.materials.value) delete source.materials.value;
      if (!source.materials.gpValue) delete source.materials.gpValue;
      if (!source.materials.focus) delete source.materials.focus;
      if (foundry.utils.isEmpty(source.materials)) delete source.materials;
    }

    if (source.descriptors?.length === 0) delete source.descriptors;
    if (source.subschool?.length === 0) delete source.subschool;

    if (source.preparation) {
      if (!source.preparation.max) delete source.preparation.max;
      if (!source.preparation.value) delete source.preparation.value;
      if (foundry.utils.isEmpty(source.preparation)) delete source.preparation;
    }

    if (source.learnedAt) {
      for (const [key, entries] of Object.entries(source.learnedAt)) {
        // Convert tuple to record
        if (Array.isArray(entries)) {
          const learned = {};
          for (const [classId, level] of entries) {
            // Skip invalid entries
            if (typeof classId !== "string" || !classId?.length) continue;

            // Split combined entries and transform them to object format
            for (let clsId of classId.split("/")) {
              clsId = clsId.trim().replace(".", "-"); // Sanitize
              if (clsId) learned[clsId] = level;
            }
          }
          source.learnedAt[key] = learned;
        }

        if (foundry.utils.isEmpty(source.learnedAt[key])) delete source.learnedAt[key];
      }
      if (foundry.utils.isEmpty(source.learnedAt)) delete source.learnedAt;
    }

    if (source.spellPoints) {
      if (!source.spellPoints.cost?.length) delete source.spellPoints.cost;
      if (foundry.utils.isEmpty(source.spellPoints)) delete source.spellPoints;
    }

    if (source.clCheck === false) delete source.clCheck;

    super.pruneData(source);
  }

  // GETTERS

  /** @type {boolean} */
  get usesSpellPoints() {
    const profile = this.getProfile();
    return profile?.system.spellPoints.enabled ?? false;
  }

  /**
   * @inheritDoc
   * @todo - Split this to another function that gives more feedback on what the problem is.
   * @remarks
   * Checks for at-will and preparation status.
   */
  get canUse() {
    if (this.atWill) return true;

    // Fail if the spell is not marked as prepared or known
    if (this.preparation.max === 0)
      return false;

    const profile = this.getProfile()?.system;
    if (!profile) return false;

    // Spell points
    if (profile.spellPoints.enabled) {
      // Can not test against available spell points without knowing the cost
      return true;
    }
    // Spontaneous
    else if (profile.spontaneous) {
      // Can not check cats without knowing cost
      return true;
    }

    // Prepared and any other scenarios
    return this.preparation.value > 0;
  }

  /**
   * Effective spell level
   *
   * @remarks
   * - Accounts for offset
   *
   * @type {number}
   */
  get effectiveLevel() {
    return this.level + (this.slOffset || 0);
  }

  /**
   * Effective caster level
   *
   * @remarks
   * - Accounts for offset
   * - Returns null if not linked to a valid spellbook.
   *
   * @type {number | null}
   */
  get casterLevel() {
    const profile = this.getProfile()?.system;
    if (!profile) return null;

    return profile.cl.total + (this.clOffset || 0);
  }

  // FUNCTIONS

  /**
   * Retrieve associated spellcasting profile
   *
   * @returns {pf1.documents.ItemPF<pf1.models.item.SpellcastingModel> | null} - Spellbook
   */
  getProfile() {
    if (!this.profile) return null;

    return this.parent.actor
      ?.itemTypes.spellcasting
      .find((sb) => sb.system.identifier === this.profile)
      ?? null;
  }

  /**
   * Number of remaining uses, or max.
   *
   * @param {boolean} max - Return max uses.
   * @returns {number} - Uses
   */
  getUses(max = false) {
    if (this.atWill) return Infinity;

    const profile = this.getProfile()?.system;

    const isSpontaneous = profile?.spontaneous ?? false,
      spellLevel = this.level;

    const maxPrepared = this.preparation?.max ?? 0,
      prepared = this.preparation?.value ?? 0;

    if (this.usesSpellPoints) {
      if (prepared > 0) {
        if (max) return Math.max(profile.spellPoints?.max ?? 0, prepared);
        return profile.spellPoints?.value ?? 0;
      }
    }
    else if (isSpontaneous) {
      if (prepared > 0) {
        const levelData = profile.levels[spellLevel];
        if (max) return Math.max(levelData?.max || 0, prepared);
        return levelData?.value || 0;
      }
    }
    else {
      if (max) return maxPrepared;
      return prepared;
    }

    return 0;
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * Spell components
   *
   * A wrapper around {@link components} and {@link materials} to produce standardized component letters.
   *
   * @example
   * Example with Discern Lies on Cleric
   * ```js
   * spell.system.getComponents(); // => ["V", "S", "M/DF"]
   * ```
   * Same with compacted components
   * ```js
   * spell.system.getComponents({compact:true}); // => ["V","S", "DF"]
   * ```
   *
   * @param {object} options - Additional options
   * @param {boolean} [options.compact] - Remove redundant components (e.g. M/DF becomes DF for divine caster)
   * @returns {string[]} - Component keys
   */
  getComponents({ compact = false } = {}) {
    const reSplit = pf1.const.re.traitSeparator,
      srcComponents = this.components,
      srcMaterials = this.materials;

    const profile = this.getProfile()?.system;

    const kind = profile?.kind,
      // isArcane = kind === "arcane",
      // isPsychic = kind === "psychic",
      isAlchemical = kind === "alchemy",
      isDivine = kind === "divine";

    const components = [];
    const labels = pf1.config.spellComponents;

    // PF1e APG p. 31: Alchemist extracts do not have verbal, somatic, or focus components;
    // only costly material components still apply when creating an extract.
    if (isAlchemical) {
      if (srcComponents.material && Number(srcMaterials.gpValue ?? 0) > 0) {
        let material = labels.material;
        if (srcMaterials.value && !compact) material = `${material} (${srcMaterials.value})`;
        if (material) components.push(material);
      }
      return components;
    }

    if (srcComponents.verbal) components.push(labels.verbal);
    if (srcComponents.somatic) components.push(labels.somatic);
    if (srcComponents.thought) components.push(labels.thought);
    if (srcComponents.emotion) components.push(labels.emotion);

    // Reverse mapping of pf1.config.divineFocus for readability
    const dfVariants = { DF: 1, MDF: 2, FDF: 3 };

    let df = srcComponents.divineFocus;

    // Display focus and material only if they aren't overridden by DF variant
    if (isDivine && df === dfVariants.MDF && compact) {
      // Downgrade to DF since material is not used
      df = dfVariants.DF;
    }
    else if (srcComponents.material) {
      let material = labels.material;
      // Display indeterminate M/DF only if spellcasting kind is not known
      if ((!kind || !compact) && df === dfVariants.MDF) material = `${material}/${labels.divineFocus}`;
      if (srcMaterials.value && !compact) material = `${material} (${srcMaterials.value})`;
      if (material) components.push(material);
    }

    if (isDivine && df === dfVariants.FDF && compact) {
      // Downgrade to DF since focus is not used
      df = dfVariants.DF;
    }
    else if (srcComponents.focus) {
      let focus = labels.focus;
      // Display indeterminate F/DF only if spellcasting kind is not known
      if ((!kind || !compact) && df === dfVariants.FDF) focus = `${focus}/${labels.divineFocus}`;
      if (srcMaterials.focus && !compact) focus = `${focus} (${srcMaterials.focus})`;
      if (focus) components.push(focus);
    }

    if (df === dfVariants.DF) components.push(labels.divineFocus);
    if (labels.value) components.push(...srcComponents.value.split(reSplit));

    return components;
  }

  // STATIC UTILITY METHODS

  /**
   * Get minimum spell level and caster level for a spell.
   *
   * @param {pf1.documents.ItemData<SpellData>} itemData - A spell item's data.
   * @returns {[number,number]} - A tuple containing the spell level and caster level in order.
   */
  static getMinCLFromData(itemData) {
    const learnedAt = Object.entries(itemData.system.learnedAt?.class ?? {});

    let sl = 9;
    let cl = 20;

    const tables = pf1.config.casterProgression.spellsPreparedPerDay.prepared;
    const fallback = Object.keys(tables).at(-1);

    for (const [classId, level] of learnedAt) {
      sl = Math.min(sl, level);

      const pt = pf1.config.classCasterType[classId] || fallback;

      // Use caster progression table to support alterations
      const table = tables[pt];
      const ncl = (table?.findIndex((ls) => ls.length === level + 1) ?? Infinity) + 1;

      cl = Math.min(cl, ncl ?? Infinity);
    }

    return [sl, cl];
  }

  /**
   * Convert spell into a consumable item.
   *
   * @param {object | pf1.documents.ItemPF<pf1.models.item.SpellModel>} origData - Spell item data or spell item document
   * @param {"wand" | "scroll" | "potion"} type - Consumable type
   * @param {object} [options] - Options & overrides
   * @param {string} [options.spellType="arcane"] - Spell type
   * @param {number} [options.cl] - Caster level
   * @param {number} [options.sl] - Spell level
   * @param {string} [options.unidentifiedName]
   * @param {number} [options.uses]
   * @param {boolean} [options.identified]
   * @param {pf1.documents.ItemPF} [options.item]
   * @returns {Promise<ConsumableSpellData | null>} - Item data for appropriate consumable, or null if dialog option was used and it was cancelled.
   */
  static async toConsumable(
    origData,
    type,
    { spellType = "arcane", cl, sl, unidentifiedName, uses, identified, item } = {},
  ) {
    if (origData instanceof Item) {
      origData = origData.toObject();
    }

    const isWand = type === "wand",
      isPotion = type === "potion",
      isScroll = type === "scroll";

    const [minLevel, minCl] = this.getMinCLFromData(origData);

    // Deprecated params
    const deprecatedOrigData = {
      sl: "Spell Level",
      cl: "Caster Level",
      spellType: "Spell Type",
      unidentifiedName: "Unidentified Name",
    };

    for (const [key, label] of Object.entries(deprecatedOrigData)) {
      if (origData[key] !== undefined) {
        foundry.utils.logCompatibilityWarning(
          `ItemSpellPF.toConsumable() should have ${label} override in the overrides parameter instead of item data.`,
          {
            since: "PF1 v12",
            until: "PF1 v13",
          },
        );

        switch (key) {
          case "sl":
            sl = origData.sl;
            break;
          case "cl":
            cl = origData.cl;
            break;
          case "spellType":
            spellType = origData.spellType;
            break;
          case "unidentifiedName":
            unidentifiedName = origData.unidentifiedName;
            break;
        }
        delete origData[key];
      }
    }

    // TODO: Deprecation for including options in item data
    sl ??= minLevel ?? 1;
    cl ??= minCl ?? 1;

    /** @type {ConsumableSpellData} */
    const itemData = {
      type: "consumable",
      name: origData.name,
      system: {
        subType: type,
        spellType,
        description: {},
        identified: identified ?? true,
        unidentified: {
          name: unidentifiedName || _loc(`PF1.Create.Item.${type}.Label`),
        },
        cl, // Caster level
        aura: { school: origData.system.school },
        uses: { per: "single" },
        price: { base: 0 },
        hardness: 0,
        hp: { value: 1, max: 1 },
        actions: origData.system.actions,
        sources: origData.system.sources ?? [],
      },
    };

    // Add basic item type source as source for the consumable
    const extraSources = {
      wand: { id: "PZO1110", pages: "496" },
      scroll: { id: "PZO1110", pages: "490-491" },
      potion: { id: "PZO1110", pages: "477-478" },
    };
    const xsrc = extraSources[type];
    if (xsrc) {
      const osrc = itemData.system.sources.find((s) => s.id === xsrc.id);
      if (osrc) {
        // Merge pages when same source already exists
        if (osrc.pages) osrc.pages += `, ${xsrc.pages}`;
        else osrc.pages = xsrc.pages;
      }
      else {
        itemData.system.sources.push(xsrc);
      }
    }

    // Initialize default action
    const actions = Object.values(itemData.system.actions).sort((a, b) => a.sort - b.sort);
    const defaultAction = actions[0];

    // Override activation as required by consumables
    defaultAction.activation.type = "standard";
    defaultAction.activation.unchained.type = "action";
    defaultAction.activation.unchained.cost = 2;

    // Fill in pseudo roll data object
    const rollData = {
      item: origData.system,
      ablMod: Math.floor(sl / 2), // Minimum usable ability modifier
      sl: sl,
      cl,
    };

    const overrides = { cl, sl, uses };

    if (isWand) {
      itemData.name = _loc("PF1.Create.Item.wand.Name", { name: origData.name });
      defaultAction.name = _loc("PF1.Use.Verb");
      itemData.img = "systems/pf1-next/icons/items/inventory/wand-star.jpg";
      itemData.system.price.base = 0;
      itemData.system.uses.pricePerUse = this.getConsumablePrice(origData, "wand", overrides);
      itemData.system.hardness = 5;
      itemData.system.hp.max = 5;
      itemData.system.hp.value = 5;
      // Set charges
      itemData.system.uses.maxFormula = "50";
      itemData.system.uses.value = uses ?? 50;
      itemData.system.uses.max = 50;
      itemData.system.uses.per = "charges";
    }
    else if (isPotion) {
      itemData.name = _loc("PF1.Create.Item.potion.Name", { name: origData.name });
      defaultAction.name = _loc("PF1.Drink");
      itemData.img = "systems/pf1-next/icons/items/potions/minor-blue.jpg";
      itemData.system.price.base = this.getConsumablePrice(origData, "potion", overrides);
      itemData.system.hardness = 1;
    }
    else if (isScroll) {
      itemData.name = _loc("PF1.Create.Item.scroll.Name", { name: origData.name });
      defaultAction.name = _loc("PF1.Use.Verb");
      itemData.img = "systems/pf1-next/icons/items/inventory/scroll-magic.jpg";
      itemData.system.price.base = this.getConsumablePrice(origData, "scroll", overrides);
    }

    const convertNotes = (data, keys = []) => {
      if (!data) return;

      // Replace attack and effect formula data
      for (const arrKey of keys) {
        const arr = data[arrKey];
        if (!arr) continue;
        for (let idx = 0; idx < arr.length; idx++) {
          arr[idx] = this._replaceConsumableConversionString(arr[idx], rollData);
        }
      }
    };

    // Adjust all actions
    for (const action of Object.values(itemData.system.actions)) {
      // Convert ranges
      // Special handling for potions
      if (isPotion && defaultAction === action) {
        // BUG: This is wrong for oils
        action.range.units = "personal";
        delete action.range.value;
      }

      // Convert template
      if (action.areaTemplate?.type) {
        action.areaTemplate.size = this._replaceConsumableConversionString(action.areaTemplate.size, rollData);
      }

      // Convert extra attacks
      const exAtk = action.extraAttacks;
      if (exAtk) {
        if (exAtk.formula?.count?.length)
          exAtk.formula.count = this._replaceConsumableConversionString(exAtk.formula.count, rollData);
        if (exAtk.formula?.bonus?.length)
          exAtk.formula.bonus = this._replaceConsumableConversionString(exAtk.formula.bonus, rollData);

        for (const bAtk of exAtk.manual ?? []) {
          bAtk.formula = this._replaceConsumableConversionString(bAtk.formula, rollData);
        }
      }

      // Set damage formula
      for (const dmgPart of action.damage?.parts ?? []) {
        dmgPart.formula = this._replaceConsumableConversionString(dmgPart.formula, rollData);
      }

      // Set save
      if (action.save?.type) {
        const oldSaveDC = action.save.dc;
        action.save.dc = `10 + ${sl}[${_loc("PF1.SpellLevel")}] + ${Math.floor(sl / 2)}[${_loc("PF1.Spellcasting.Ability")}]`;
        // Add DC offset
        if (oldSaveDC?.length) action.save.dc += ` + (${oldSaveDC})[${_loc("PF1.DC.Offset")}]`;
      }

      convertNotes(action.notes, ["effect", "footer"]);
    }

    convertNotes(itemData.system, ["attackNotes", "effectNotes"]);

    const itemCls = getDocumentClass("Item");

    // Set description
    const embedUuid = origData.uuid ?? origData._stats?.compendiumSource ?? itemData._stats?.compendiumSource;
    // TODO: Make range and duration appear as inline rolls that scale on item CL?
    itemData.system.description.value = `<div>@Embed[${embedUuid} header=true cite=false caption=false]</div>`;

    // Create and return synthetic item data
    return new itemCls(foundry.utils.expandObject(itemData)).toObject();
  }

  /**
   * Used in consumable creation
   *
   * @internal
   * @param {string} string - String to convert
   * @param {object} rollData - Roll data instance
   * @returns {string} - Converted string
   */
  static _replaceConsumableConversionString(string, rollData) {
    return string
      .replaceAll("@sl", `${rollData.sl}[${_loc("PF1.SpellLevel")}]`)
      .replaceAll("@cl", "@item.cl")
      .replaceAll("@ablMod", `${rollData.ablMod}[${_loc("PF1.AbilityScore.Long.one")}]`);
  }

  /**
   * Open Consumable conversion dialog.
   *
   * Automatically calls {@link toConsumable()} as appropriate.
   *
   * @param {object | pf1.documents.ItemPF<pf1.models.item.SpellModel>} itemData - Spell item data or spell item
   * @param {object} [options] - Additional options
   * @param {boolean} [options.allowSpell=true] - Allow spell creation
   * @param {string} [options.spellType="arcane"] - Spell type
   * @param {object} [options.actor=undefined] - The actor the consumable is being created on.
   * @param {pf1.documents.ItemPF<pf1.models.item.SpellModel>} [options.item=undefined] - Source item document
   * @param {boolean} [options.identified] - Initial identified state
   * @returns {Promise<null | false | object>} - Returns null if cancelled, false if no conversion is to take place (spell chosen), or converted data.
   */
  static async toConsumablePrompt(itemData, { allowSpell = true, spellType = "arcane", identified, item, actor } = {}) {
    const [sl, cl] = this.getMinCLFromData(itemData);

    if (itemData instanceof Item) {
      item ??= itemData;
      itemData = itemData.toObject();
    }

    const result = await pf1.applications.item.CreateConsumablePrompt.wait({
      itemData,
      sl,
      cl,
      identified,
      spellType,
      allowSpell,
      actor,
      document: item,
    });

    // Null or false, no conversion
    if (!result) return result;

    return this.toConsumable(itemData, result.type, result.overrides);
  }

  /**
   * Get the price of a consumable given the spell level and caster level.
   *
   * @param {object} itemData - Spell item data.
   * @param {"potion" | "wand" | "scroll" | "spell"} type - Consumable type.
   * @param {object} [overrides] - Data overrides
   * @param {number} [overrides.sl] - Spell level
   * @param {number} [overrides.cl] - Caster level
   * @param {number} [overrides.uses=50] - Number of uses (for wands)
   * @returns {number | undefined} - Price in GP, or undefined if type is invalid.
   */
  static getConsumablePrice(itemData, type, { sl, cl, uses = 50 } = {}) {
    const [minLevel, minCl] = this.getMinCLFromData(itemData);
    sl ??= minLevel ?? 1;
    cl ??= minCl ?? 1;

    const materials = itemData.system.materials?.gpValue ?? 0;

    const formula = pf1.config.spellCosts[type].formula;

    const rollData = { sl, cl, uses };

    let price = Roll.create(formula, rollData).evaluateSync().total;

    // Type specific adjustments
    switch (type) {
      case "wand":
        if (uses < 50) {
          price = (price / 50) * uses;
        }
        break;
      default:
        uses = 1;
        break;
    }

    // Add material cost
    price += materials * uses;

    const rate = pf1.config.currency.standardRate;
    const decimals = String(rate).length - 1;

    return pf1.utils.limitPrecision(price, decimals);
  }

  /**
   * Concentration DC
   *
   * @param {string} type - Type of concentration check. See {@link pf1.registry.Concentration}.
   * @param {object} [options] - Additional options
   * @throws {Error} - If type is invalid
   * @returns {number} - DC
   */
  getConcentrationDC(type = "defensive", options = {}) {
    const level = this.level || 0;
    const check = pf1.registry.actions.concentration.get(type);
    if (!check) {
      throw new Error(`Unrecognized concentration check type: "${type}"`);
    }
    return check.resolveDC(level, { ...options, sl: level });
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);

    result.sl = this.effectiveLevel || 0;

    const profile = this.getProfile()?.system;
    if (!profile) {
      const [sl, cl] = this.constructor.getMinCLFromData(this.parent);
      result.sl = sl;
      result.cl = cl;
      result.ablMod = Math.floor(sl / 2);
      return result;
    }

    profile.augmentRollData(result);

    result.cl = this.casterLevel || 0;

    return result;
  }

  // LIMITED USES

  /**
   * Add charges to the spell or its relevant resource pool (spell points or spontaneous spells).
   *
   * @override
   * @param {number} value - Number of charges to add
   * @param {object} [options] - Optional charge context (`{ slotLevel }` overrides spontaneous slot level for metamagic)
   * @returns {Promise<this | void>} Updated document or undefined if no update is possible or required.
   */
  async addCharges(value, options = {}) {
    if (this.atWill) return;
    if (!this.parent.actor) return;

    const profileId = this.profile;
    if (!profileId) throw new Error(`Spell "${this.parent.name}" lacks associated casting profile.`);

    const profile = this.getProfile();

    const useSP = profile?.system.spellPoints.enabled ?? false;

    // Spell points
    if (useSP) {
      const oldValue = this.getUses();
      const newValue = Math.max(0, oldValue + value);
      // Tracked on spellcasting profile
      return profile.update({ "system.spellPoints.value": newValue });
    }
    // Normal
    else {
      const { spontaneous: isSpontaneous } = profile.system;
      const { level } = this;
      const requestedSlotLevel = options?.slotLevel;
      let targetLevel = level;
      if (isSpontaneous && Number.isInteger(requestedSlotLevel)) {
        if (!profile.system.levels?.[requestedSlotLevel]) {
          throw new Error(`Spellcasting profile lacks level ${requestedSlotLevel} spell slots.`);
        }
        targetLevel = requestedSlotLevel;
      }

      let oldValue;
      if (isSpontaneous) oldValue = profile.system.levels[targetLevel].value;
      else oldValue = this.preparation.value;
      const newValue = Math.max(0, oldValue + value);

      // Spontaneous per-level casts (supports metamagic slotLevel override)
      if (isSpontaneous) {
        const key = `system.levels.${targetLevel}.value`;
        return profile?.update({ [key]: newValue });
      }
      // Preparation in item itself
      else {
        return this.parent.update({ "system.preparation.value": newValue });
      }
    }
  }

  /** @inheritDoc */
  get isCharged() {
    return !this.atWill;
  }

  /** @inheritDoc */
  get hasFiniteCharges() {
    if (this.atWill) return false;
    return this.getDefaultChargeCost() > 0;
  }

  /** @inheritDoc */
  get charges() {
    return this.getUses();
  }

  /** @inheritDoc */
  get maxCharges() {
    return this.getUses(true);
  }

  /**
   * Get default charge cost for spell actions.
   *
   * @param {object} [options] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @returns {number} - Default cost.
   */
  getDefaultChargeCost({ rollData } = {}) {
    if (this.atWill) return 0;

    if (this.usesSpellPoints) {
      rollData ??= this.parent.getRollData();
      const formula = this.getDefaultChargeFormula();
      return RollPF.safeRollSync(formula, rollData).total;
    }
    else {
      return super.getDefaultChargeCost({ rollData });
    }
  }

  /** @inheritDoc */
  getDefaultChargeFormula() {
    if (this.spellPoints.enabled) {
      return this.spellPoints.cost || game.settings.get(PF1CONST.SYSTEM_ID, "spellPointCost") || "0";
    }
    else {
      return super.getDefaultChargeFormula();
    }
  }

  /** @inheritDoc */
  async _recharge(updateData, options) {
    await super._recharge(updateData, options);

    const prepUpdates = this._rechargePreparation(options)?.preparation;
    if (!foundry.utils.isEmpty(prepUpdates)) updateData.preparation = prepUpdates;
  }

  /**
   * @internal
   * @category Internal
   * @param {typeof this.recharge} options
   * @returns {object | void} - Update data
   */
  _rechargePreparation(options) {
    const updateData = {};

    const { exact = false } = options;
    let { value, period, maximize = true } = options;

    const profile = this.getProfile()?.system,
      mode = profile?.type || "prepared";

    // Can not recharge non-prepared profiles
    if (mode !== "prepared") return;

    // Spellpoints are not on spells
    if (profile?.spellPoints?.enabled ?? false) return;

    if (exact && period !== "day") return;

    // Recharge on any period that is day or greater, or any
    const idx = pf1.config.limitedUsePeriodOrder.indexOf("day");
    const validPeriods = pf1.config.limitedUsePeriodOrder.slice(idx);
    if (!validPeriods.includes(period) && period !== "any") return;

    // No specific value given
    if (!Number.isFinite(value)) maximize = true;

    // Set value
    if (maximize) value = this.preparation.max || 0;
    // Clamp charge value
    value = Math.clamp(value, 0, this.preparation.max || 0);

    // Cancel pointless or bad update
    if (value === (this.preparation.value || 0) || !Number.isFinite(value)) return;

    updateData.preparation = { value };

    return updateData;
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  async getDescription({
    chatcard = false,
    data = {},
    actionId,
    rollData,
    header = true,
    body = true,
    isolated = false,
    placeholder = true,
    container = true,
  } = {}) {
    let bodyContent = "";
    if (body) {
      bodyContent = this.description.value;
      if (!bodyContent?.length && placeholder) {
        const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }

      if (container) {
        const elem = document.createElement("section");
        elem.classList.add("description-body");
        elem.innerHTML = bodyContent;

        if (header) {
          const separator = `<h3 class="description-header">${_loc("PF1.Description")}</h3>`;
          elem.insertAdjacentHTML("afterbegin", separator);
        }

        bodyContent = elem.outerHTML;
      }
    }

    let headerContent = "";
    if (header) {
      headerContent = pf1.utils.handlebars.renderCachedTemplate(
        "systems/pf1-next/templates/items/description/spell-header.hbs",
        {
          ...data,
          ...(await this._getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        },
      );
    }

    return headerContent + bodyContent;
  }

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    // Spell Level, School, and Components
    labels.level = pf1.config.spellLevels[this.level];
    labels.school = pf1.config.spellSchools[this.school];
    labels.subschool = pf1.utils.i18n.join([...(this.subschool.names ?? [])]);
    labels.components = this.getComponents({ compact: true }).join(" ");
    labels.descriptors = pf1.utils.i18n.join([...(this.descriptors.names ?? [])], "conjunction", false);

    labels.sr = (this.sr === true ? _loc("PF1.Yes") : _loc("PF1.No")).toLocaleLowerCase();

    if (this.components.divineFocus) {
      labels.divineFocus = pf1.config.divineFocus[this.components.divineFocus];
    }
  }

  /** @inheritDoc */
  async _getDescriptionData(options = {}) {
    const result = await super._getDescriptionData(options);

    options.rollData ||= result.rollData;

    result.labels = this.parent.getLabels(options);

    // Set information about when the spell is learned
    result.learnedAt = {};
    const classNames = pf1.utils.packs.classes;
    for (const category of ["class", "domain", "subDomain", "elementalSchool", "bloodline"]) {
      const learnedAt = this.learnedAt[category];
      if (!learnedAt) continue;
      if (!Object.keys(learnedAt).length) continue;
      result.learnedAt[category] = pf1.utils.i18n.join(
        Object.entries(learnedAt).map(([classId, level]) => `${classNames[classId] || classId} ${level}`),
      );
    }

    return result;
  }

  /** @inheritDoc */
  async getChatData(options) {
    const result = await super.getChatData(options);

    const commonProps = result.properties.find((i) => i.id === "common").value;

    if (this.sr) {
      commonProps.push({ text: _loc("PF1.SpellResistance.Label") });
    }

    // Add charges
    if (this.isCharged && !this.atWill) {
      if (this.usesSpellPoints) {
        commonProps.push({
          text: `${_loc("PF1.SpellPoints.Label")}: ${this.charges}/${this.maxCharges}`,
        });
      }
      else {
        commonProps.push({ text: `${_loc("PF1.Charge.many")}: ${this.charges}/${this.maxCharges}` });
      }
    }

    return result;
  }

  /* ----- Changes ----- */

  /** @inheritDoc */
  getConditionalTargets(targets) {
    super.getConditionalTargets(targets);

    // Add Caster Level target
    targets.push({
      id: "cl",
      label: _loc("PF1.CasterLevel.Label"),
      simple: true,
      sort: (targets.find((e) => e.id === "dc").sort ?? 5_000) + 100, // Sort after DC
    });

    const charges = targets.find((t) => t.id === "charges");

    // Relabel for spellpoints
    if (this.usesSpellPoints) charges.label = _loc("PF1.SpellPoints.Cost");
    else charges.disabled = true; // Non-spellpoint spells do not use charges
  }

  /**
   * @deprecated
   * @type {string}
   */
  get spellbook() {
    foundry.utils.logCompatibilityWarning("spell.system.spellbook is deprecated in favor of spell.system.profile", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.profile;
  }
}
