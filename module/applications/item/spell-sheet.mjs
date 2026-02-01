import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `spell` type items.
 *
 * @hideconstructor
 */
export class SpellSheetPF extends ActionItemSheetPF {
  static SHEET_CONFIG = {
    types: ["spell"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-hand-sparkles",
    },
    actions: {
      createSpellbook: this._onCreateSpellbook,
    },
  };

  /**
   * @hidden
   * @override
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isSpell = true;

    const collator = pf1.utils.i18n.sortCollator;

    /** @type {ActorPF} */
    const actor = this.actor;

    const item = this.item;
    /** @type {pf1.models.item.SpellModel} */
    const system = item.system;

    /** @type {pf1.models.actor.components.SpellbookModel|null} */
    let spellbook = null;
    if (actor) spellbook = system.spellbook;

    context.isSpontaneousLike = spellbook?.spontaneous || spellbook?.spellPoints?.useSystem || false;
    context.isPreparedSpell = !context.isSpontaneousLike;
    context.usesSpellpoints = spellbook?.spellPoints?.useSystem ?? false;
    context.standardSlots = !context.usesSpellpoints;
    if (!this.item.actor) {
      // Pretend this uses everything when not on an actor
      context.usesSpellpoints = true;
      context.standardSlots = true;
    }
    context.unlimitedCantrips = spellbook?.unlimitedCantrips === true && system.level === 0;
    context.isAtWill = system.atWill;
    context.spellbooks = actor?.system.spells ?? {};
    context.spellbookChoices = Object.fromEntries(
      Object.entries(context.spellbooks)
        .filter(([_, { inUse }]) => inUse)
        .map(([key, { label }]) => [key, label])
        .sort(([_0, n0], [_1, n1]) => collator.compare(n0, n1))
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

    context.alignments = this._prepareAlignments();

    return context;
  }

  /**
   * @hidden
   * @override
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

  /**
   * Create Spellbook
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateSpellbook(event, target) {
    event.preventDefault();

    if (!this.actor) throw new Error(game.i18n.localize("PF1.Error.ItemNoOwner"));

    if (this.item.type !== "class") throw new Error("Only classes can create linked spellbooks!");

    await this.item.actor.createSpellbook({ ...this.item.system.casting, class: this.item.system.tag });

    // HACK: The above does not re-render this item sheet for some reason
    this.render();
  }
}
