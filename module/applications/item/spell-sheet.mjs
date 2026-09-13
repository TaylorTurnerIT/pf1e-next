import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `spell` type items.
 *
 * @hideconstructor
 */
export class SpellSheetPF extends ActionItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["spell"],
    makeDefault: true,
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-hand-sparkles",
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [
        ...super.PARTS.header.templates,
        "systems/pf1/templates/items/headers/spell-header.hbs",
        "systems/pf1/templates/items/parts/item-summary.hbs",
      ],
    },
    sidebar: {
      template: "systems/pf1/templates/items/sidebar/spell-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    description: {
      ...super.PARTS.description,
      template: "systems/pf1/templates/items/tabs/spell-description.hbs",
      templates: [
        "systems/pf1/templates/items/parts/item-instructions.hbs",
        "systems/pf1/templates/items/description/spell-header.hbs",
      ],
      scrollable: ["prose-mirror"],
    },
    details: {
      template: "systems/pf1/templates/items/tabs/spell-details.hbs",
      templates: [
        "systems/pf1/templates/items/parts/item-actions.hbs",
        "systems/pf1/templates/items/parts/item-action-summary.hbs",
        "systems/pf1/templates/items/parts/item-notes.hbs",
        "systems/pf1/templates/items/parts/spell-subschool.hbs",
        "systems/pf1/templates/items/parts/spell-descriptors.hbs",
        "systems/pf1/templates/items/parts/spell-learned-at.hbs",
        "systems/pf1/templates/items/parts/item-materials.hbs",
        "systems/pf1/templates/items/parts/item-alignments.hbs",
        "systems/pf1/templates/items/parts/item-tags.hbs",
      ],
      scrollable: [""],
    },
  };

  /**
   * @override
   * @hidden
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isSpell = true;

    const collator = pf1.utils.i18n.sortCollator;

    const actor = this.actor;

    const item = this.item;
    const system = item.system;

    /** @type {pf1.models.actor.components.SpellbookModel | null} */
    let spellbook = null;
    if (actor) spellbook = system.getSpellbook();

    context.isSpontaneousLike = spellbook?.spontaneous || spellbook?.spellPoints?.useSystem || false;
    context.isPreparedSpell = !context.isSpontaneousLike;
    context.usesSpellpoints = spellbook?.spellPoints.useSystem ?? false;
    context.standardSlots = !context.usesSpellpoints;
    if (!actor) {
      // Pretend this uses everything when not on an actor
      context.usesSpellpoints = true;
      context.standardSlots = true;
    }
    context.unlimitedCantrips = spellbook?.unlimitedCantrips === true && system.level === 0;
    context.isAtWill = system.atWill;
    context.spellbooks = actor?.system.spells ?? {};
    context.spellbookChoices = Object.fromEntries(
      Object.entries(context.spellbooks)
        .map(([key, { label }]) => [key, label])
        .sort(([_0, n0], [_1, n1]) => collator.compare(n0, n1)),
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
      }
      else {
        c.divineFocus = false;
      }
    }

    context.alignments = this._prepareAlignments();

    return context;
  }

  /** @inheritDoc */
  _prepareDetails(context) {
    super._prepareDetails(context);

    context.labels.learnedAt = {};

    if (context.system.learnedAt) {
      const labelSource = {
        class: pf1.utils.packs.classIdMap,
      };

      for (const [type, learned] of Object.entries(context.system.learnedAt)) {
        if (!learned) continue;

        const entries = [];
        const labels = labelSource[type] ?? {};
        for (const [id, level] of Object.entries(learned)) {
          entries.push({
            id,
            label: labels[id] || id,
            level,
            hasLevel: Number.isFinite(level),
          });
        }

        const collator = pf1.utils.i18n.sortCollator;
        entries.sort((a, b) => collator.compare(a.label, b.label));
        context.labels.learnedAt[type] = {};
        for (const clsInfo of entries) {
          context.labels.learnedAt[type][clsInfo.id] = clsInfo;
        }
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    const preparation = formData.system?.preparation;
    if (preparation) {
      if (typeof preparation.value === "boolean") {
        preparation.value = preparation.value === true ? 1 : 0;
        preparation.max = preparation.value;
      }
    }

    return formData;
  }
}
