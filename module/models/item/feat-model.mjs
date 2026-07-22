import { ActionItemModel } from "./abstract/action-item-model.mjs";

/**
 * Feature item data model
 *
 * Class features, feats, traits, templates, racial traits, etc.
 *
 * @hideconstructor
 */
export class FeatModel extends ActionItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "feat",
    label: "CONFIG.Item.typeLabels.feat",
    classAssociation: true,
    supplementLevel: true,
    passive: false,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "feat" }),
      traitType: new fields.StringField({ ...optional }),
      traitCategory: new fields.StringField({ ...optional }),
      racePoints: new fields.NumberField({ ...optional, min: 0, integer: true, nullable: true }),
      abilityType: new fields.StringField({ ...optional }),
      associations: new fields.SchemaField(
        {
          classes: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        },
        { ...optional },
      ),
      crOffset: new pf1.models.fields.FormulaField(),
      inherited: new fields.BooleanField({ ...optional }),
      acquired: new fields.BooleanField({ ...optional }),
      simple: new fields.BooleanField({ ...optional }),
      summons: new fields.BooleanField({ ...optional }),
      disabled: new fields.BooleanField({ ...optional }),
      class: new fields.StringField({ ...optional }), // Associated class
      ...pf1.models.item.factory.material(),
      ...pf1.models.item.factory.ammo(),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  /**
   * @override
   * @hidden
   * @param {object} context - Context
   * @param {User} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    if (game.user.id === userId && this.isActive) {
      this.parent._executeScriptCalls("toggle", { state: false });
    }
  }

  /** @inheritDoc */
  _activeStateChange(changed) {
    const active = changed.system?.disabled;
    if (active !== undefined) return !active;
  }

  /** @inheritDoc */
  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.feat.${subType}.one`;
    return null;
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // Remove tuples
    // @since PF1 v9
    const classAssociations = source.associations?.classes;
    if (classAssociations?.length && typeof classAssociations[0] !== "string") {
      source.associations.classes = classAssociations.flat();
    }

    return super.migrateData(source, ...args);
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "feat";
    this.abilityType ||= "na";

    this.inherited ??= false;
    this.acquired ??= false;
    this.simple ??= false;
    this.summons ??= false;
    this.disabled ??= false;

    this.associations ??= {};
    this.associations.classes ??= new Set();

    if (this.alignmentChange) {
      this.alignmentChange.priority = 100;
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (source.showInCombat === false) delete source.showInCombat;

    if (!source.traitType) delete source.traitType;
    if (!source.traitCategory) delete source.traitCategory;
    if (!source.racePoints) delete source.racePoints;
    if (source.abilityType === "na") delete source.abilityType;
    if (source.associations) {
      if (!source.associations.classes?.length) delete source.associations.classes;
      if (foundry.utils.isEmpty(source.associations)) delete source.associations;
    }
    if (!source.crOffset) delete source.crOffset;
    if (source.inherited === false) delete source.inherited;
    if (source.acquired === false) delete source.acquired;
    if (source.simple === false) delete source.simple;
    if (source.summons === false) delete source.summons;
    if (source.disabled === false) delete source.disabled;

    if (!source.class) delete source.class;

    if (source.uses) {
      if (source.uses.per) {
        // Nothing
      }
      else if (source.uses.source) {
        // Nothing
      }
      else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getRollData(result, options) {
    super.getRollData(result, options);

    // Add fake CL based on associated class level or HD
    result.cl = result.class?.level || result.attributes?.hd?.total;
  }

  // ACTIVE STATE HANDlING

  /** @inheritDoc */
  async setActive(active, context) {
    return this.parent.update({ "system.disabled": !active }, context);
  }

  /** @inheritDoc */
  get isActive() {
    return this.disabled !== true;
  }

  // OUTER DATA OPERATION HANDLERS

  /**
   * Add or remove class associations on level change.
   *
   * Called from ItemBasePF._onXOperation functions
   *
   * @hidden
   * @internal
   * @param {number} curLevel Current level, before the change.
   * @param {number} newLevel New level, after the change.
   * @param {object} [options] - Additional options
   * @param {"delete" | "update" | "create"} [options.event] - Relevant event
   */
  async _onLevelChange(curLevel = 0, newLevel = 0, { event } = {}) {
    const actor = this.parent.actor;
    if (!actor) return;

    if (curLevel === newLevel) return;

    // Add items associated to this class
    if (newLevel > curLevel) {
      await pf1.models.item.utils.level.addItems(this, actor, curLevel, newLevel, { associatedClass: this.class });
    }
    // Remove items associated to this class
    else if (newLevel < curLevel) {
      await pf1.models.item.utils.level.removeItems(this, actor, newLevel, { event });
    }
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    /** @type {{subType: FeatType, abilityType: AbilityType}} */
    const { subType, abilityType } = this;

    labels.subType = pf1.config.featTypes[subType];
    labels.featType = pf1.config.featTypes[subType];

    labels.abilityType = pf1.config.abilityTypes[this.abilityType]?.short;
    if (this.subType === "trait") {
      labels.traitType = pf1.config.traitTypes[this.traitType];
    }
    else if (this.subType === "racial") {
      labels.raceType = pf1.config.raceTypes[this.traitType];
      labels.traitCategory = pf1.config.racialTraitCategories[this.traitCategory];
    }

    // Ability type
    if (abilityType && abilityType !== "none") {
      labels.abilityType = pf1.config.abilityTypes[abilityType].short;
      labels.abilityTypeLong = pf1.config.abilityTypes[abilityType].long;
    }
    else if (labels.abilityType) {
      delete labels.abilityType;
    }

    // Subtype specific data
    if (subType === "template") {
      labels.acquired = this.acquired ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
      labels.inherited = this.inherited ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
      labels.simpleTemplate = this.simple ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
      labels.usableWithSummons = this.summons ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
    }

    if (this.abilityType === "sp") {
      // TODO: Need actual ability to specify this
      labels.sr = game.i18n.localize("PF1.Yes");
    }
  }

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
    let headerContent = header
      ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1/templates/items/description/effect-header.hbs", {
          ...data,
          ...(await this._getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    if (this.subType === "template") {
      headerContent += header
        ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1/templates/items/description/template-header.hbs", {
            ...data,
            ...(await this._getDescriptionData({ rollData, actionId, isolated })),
            chatcard: chatcard === true,
          })
        : "";
    }

    let bodyContent = "";
    if (body) {
      bodyContent = this.description.value;
      if (!bodyContent?.length && placeholder) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }

      if (container) {
        const elem = document.createElement("section");
        elem.classList.add("description-body");
        elem.innerHTML = bodyContent;

        if (header) {
          const separator = `<h3 class="description-header">${game.i18n.localize("PF1.Description")}</h3>`;
          elem.insertAdjacentHTML("afterbegin", separator);
        }

        bodyContent = elem.outerHTML;
      }
    }

    return headerContent + bodyContent;
  }

  /** @inheritDoc */
  async _getDescriptionData(options = {}) {
    const defaultAction = this.defaultAction;

    options.rollData ??= defaultAction?.getRollData() ?? this.parent.getRollData();
    const context = await super._getDescriptionData(options);
    context.labels = this.parent.getLabels(options);

    return context;
  }

  /** @inheritDoc */
  async getChatData(options) {
    const result = await super.getChatData(options);

    const commonProps = result.properties.find((i) => i.id === "common").value;

    // Add ability type label
    if (result.labels.abilityType) {
      commonProps.push({ text: result.labels.abilityType });
    }

    return result;
  }
}
