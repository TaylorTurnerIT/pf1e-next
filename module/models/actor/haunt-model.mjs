import { BaseActorModel } from "./abstract/base-actor-model.mjs";

/**
 * Haunt actor data model
 *
 * @hideconstructor
 */
export class HauntModel extends BaseActorModel {
  static metadata = Object.freeze({
    ...super.metadata,
    inventory: false,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      attributes: new fields.SchemaField({
        hp: new fields.SchemaField({
          base: new fields.NumberField({
            initial: 0,
            integer: true,
            nullable: false,
          }),
          offset: new fields.NumberField({
            initial: 0,
            integer: true,
            nullable: false,
          }),
          value: new fields.NumberField({ persisted: false, integer: true, initial: 0 }),
          max: new fields.NumberField({ persisted: false, integer: true, initial: 0 }),
        }),
        init: new fields.SchemaField({
          value: new fields.NumberField({
            initial: 10,
            integer: true,
            nullable: false,
          }),
        }),
      }),
      templates: new fields.SetField(new fields.StringField({ blank: false, required: true })),
      traits: new fields.SchemaField({
        size: new fields.StringField({
          required: true,
          initial: "med",
          choices: () => pf1.config.actorSizes,
        }),
      }),
      details: new fields.SchemaField({
        alignment: new fields.StringField({
          required: true,
          initial: "tn",
          choices: () => pf1.config.alignments,
        }),
        area: new fields.SchemaField({
          size: new fields.NumberField({
            initial: 0,
            integer: true,
            min: 0,
            nullable: false,
          }),
          type: new fields.StringField({
            initial: "circle",
            required: true,
            choices: () => pf1.utils.internal.getTemplateTypes(),
          }),
        }),
        aura: new fields.SchemaField({
          custom: new fields.BooleanField({
            initial: false,
          }),
          school: new fields.StringField(),
        }),
        cl: new fields.NumberField({
          initial: 1,
          integer: true,
          min: 1,
          nullable: false,
        }),
        cr: new fields.SchemaField({
          offset: new fields.NumberField({
            initial: 0,
            min: 0,
            nullable: false,
            integer: true,
          }),
          total: new fields.NumberField({ min: 0, initial: 0, persisted: false }),
          totalOffset: new fields.NumberField({ min: 0, initial: 0, integer: true, persisted: false }),
        }),
        destruction: new fields.HTMLField(),
        effect: new fields.HTMLField(),
        notes: new fields.HTMLField(),
        notice: new fields.SchemaField({
          dc: new fields.NumberField({
            initial: 0,
            integer: true,
            min: 0,
            nullable: false,
          }),
          desc: new fields.StringField(),
          value: new fields.StringField(),
        }),
        reset: new fields.SchemaField({
          value: new fields.StringField(),
          units: new fields.StringField({
            blank: true,
            choices: () => pf1.config.timePeriods,
          }),
        }),
        trigger: new fields.StringField(),
        weakness: new fields.StringField(),
      }),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // Migrate Alignment info
    const alignment = source.details?.alignment?.toLowerCase();
    if (alignment && alignment in pf1.config.alignments) {
      source.details.alignment = alignment;
    }

    // Migrate Aura info
    if (typeof source.details?.aura === "string") {
      source.details.aura = {
        custom: true,
        school: source.details.aura,
      };
    }

    // Migrate Area info
    if (typeof source.details?.area === "string") {
      source.details.area = {
        size: source.details.area.match(/\d+/)?.[0] ?? 0,
        type: "circle",
      };
    }

    // Migrate Reset info
    if (typeof source.details?.reset === "string") {
      source.details.reset = {
        value: source.details.reset,
        units: "spec",
      };
    }

    // Migrate Notice info
    if (typeof source.details?.notice === "string") {
      source.details.notice = {
        value: source.details.notice,
        dc: 0,
      };
    }

    // Migrate Notes
    if (typeof source.details?.notes?.value === "string") {
      source.details.notes = source.details.notes.value;
    }

    // Migrate CR info (only needed if base is higher than user, as base will no longer be used)
    if (source.details?.cr?.base !== undefined && source.details?.cr?.offset === undefined) {
      source.details.cr.offset = pf1.utils.CR.getStep(source.details.cr.base || 0);
    }

    return super.migrateData(source, ...args);
  }

  /**
   * Get challenge rating.
   *
   * @param {boolean} step
   * @returns {number} - CR
   */
  getCR({ step = false } = {}) {
    if (step) return pf1.utils.CR.getStep(this.details.cr.total);
    return this.details.cr.total;
  }

  prepareBaseData() {
    super.prepareBaseData();

    this.details.xp = { value: 0 };

    this.attributes.attack ??= { general: 0, shared: 0 };

    // Handle Health
    this.attributes.hp.max = this.attributes.hp.base;

    this.#addShims();
  }

  /**
   * Add shims
   *
   * @todo - Remove the need for these
   *
   * @internal
   */
  #addShims() {
    this.attributes.bab = { total: 0 };
    this.attributes.acp = { attackPenalty: 0 };
    this.attributes.woundThresholds = {};
  }

  prepareDerivedData() {
    super.prepareDerivedData();

    // Nothing
  }

  /** @inheritDoc */
  _prepareChanges(changes) {
    // BAB
    changes.push(
      new pf1.models.components.MetaChange({
        _id: "_bab", // HACK: Force ID to be special
        formula: "@attributes.bab.total",
        operator: "add",
        target: "~attackCore",
        type: "untypedPerm",
        flavor: _loc("PF1.BAB.Label"),
        builtIn: true,
      }),
    );
  }

  /** @override */

  _preparePostChanges() {
    this.details.cr.total = this.details.cr.offset;
    this.attributes.init.total = this.attributes.init.value;

    this._prepareTemplates();
    this._prepareCR();

    // Offset relative health
    const hp = this.attributes.hp;
    hp.value = hp.max + hp.offset;
  }

  _prepareCR() {
    // Gather CR Offset
    let crChange = 0;

    for (const key of this.templates.base) {
      const crDetail = pf1.config.hauntTemplates[key];
      if (!crDetail) continue;
      let crValue = crDetail.cr;

      // Check for bonus CR - this is a special case for when a template's
      // CR bonus is increased by the existence of a template with a specific tag.
      // In 1PP, this is only used for the "Elusive" template when "Persistent" is also applied.
      const { crBonusTag } = crDetail;
      if (crBonusTag && this.templates.base.has(crBonusTag)) {
        crValue += crDetail.crBonus;
      }

      crChange += crValue;
    }

    // Calculate CR offset
    const cr = Math.max(this.details.cr.offset + crChange, 0);

    // Reset CR
    // If the CR is undefined, then any step above 6 is a whole number
    // For example, a cr value of 9 would be a final CR of 4.
    this.details.cr.total = pf1.utils.CR.fromStep(cr);
    this.details.cr.totalOffset = cr;

    // Reset experience value
    let newXP;
    try {
      const crTotal = this.details.cr.total;
      newXP = pf1.utils.CR.getXP(crTotal);
    }
    catch {
      newXP = pf1.utils.CR.getXP(1);
    }

    this.details.xp.value = newXP;
  }

  _prepareTemplates() {
    const labels = Object.fromEntries(Object.entries(pf1.config.hauntTemplates).map(([key, { label }]) => [key, label]));
    /** @type {pf1.components.Trait<HauntTemplates>} */
    this.templates = new pf1.components.Trait(this.templates, labels);
  }

  /** @inheritDoc */
  getInitiativeOptions() {
    return {
      check: false,
    };
  }

  /** @inheritDoc */
  get alignment() {
    return this.details.alignment;
  }

  /* ----- Roll Data ----- */

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);

    // Alignment
    result.alignment = pf1.utils.Alignment.parse(this.parent.alignment);

    // Caster Level
    result.cl = result.details.cl;

    // Aura strength
    result.auraStrength = this.auraStrength;

    // Spoof size as Medium instead of letting it fail to Fine
    result.size = 4;

    // Add range info
    result.range = pf1.documents.ActorPF.getReach(this.traits.size);

    // Wound Threshold isn't applicable
    result.attributes.woundThresholds = { level: 0 };

    // Haunts don't have ACP
    result.attributes.acp = { attackPenalty: 0 };

    return result;
  }

  /* ----- Utility ----- */

  /**
   * Aura strength as number from 0 to 4.
   *
   * @see {@link pf1.config.auraStrengths}
   *
   * @type {number}
   */
  get auraStrength() {
    const cl = this.details.cl;
    if (cl < 1) {
      return 0;
    }
    else if (cl < 6) {
      return 1;
    }
    else if (cl < 12) {
      return 2;
    }
    else if (cl < 21) {
      return 3;
    }
    return 4;
  }

  /**
   * Generate cacheable data for compendium browser
   *
   * @returns {object}
   */
  _getCompendiumCache() {
    const cr = pf1.utils.CR.getStep(this.details.cr.total);
    if (!(cr > 0)) return null;

    return {
      cr,
    };
  }
}
