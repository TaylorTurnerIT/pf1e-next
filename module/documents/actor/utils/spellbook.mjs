/**
 * Spellbook details.
 *
 * @deprecated
 * @category Deprecated
 */
export class Spellbook {
  /**
   * Book key.
   */
  key;

  /**
   * Owning actor.
   */
  actor;

  /**
   * Raw spellbook data.
   */
  data;

  /**
   * All spells.
   */
  spells = [];

  level = {};

  /**
   * @param {string} bookKey Book key.
   * @param {ActorPF} actor Owning actor.
   */
  constructor(bookKey, actor) {
    this.key = bookKey;
    this.actor = actor;
    this.data = actor.system.spells[bookKey];
  }

  /**
   * Add spell to the spellbook and to its appropriate level.
   *
   * @param {pf1.documents.item.ItemPF<pf1.models.item.SpellModel>} spell
   */
  addSpell(spell) {
    this.spells.push(spell);

    // Basic sanity check
    const level = spell.system.level;
    if (Math.clamp(level, 0, 9) !== level) {
      console.error("Spell with impossible spell level:", spell);
      return;
    }

    // Ensure appropriate spell level exists
    this.level[level] ??= new SpellbookLevel(this);

    // Add spell to the spell level also
    this.level[level].spells.push(spell);
  }
}

/**
 * Spellbook leveled details.
 *
 * @deprecated
 * @category Deprecated
 */
export class SpellbookLevel {
  /**
   * Owning book.
   */

  book;
  /**
   * Spells for level.
   */
  spells = [];

  constructor(book) {
    this.book = book;
  }
}

/**
 * @deprecated
 * @category Deprecated
 */
export class SpellbookSlots {
  level = 0;
  max = 0;
  value = 0;
  domain = 0;
  domainMax = 0;
  domainUnused = 0;
  used = 0;
  total = 0;

  /**
   * @param {object} options - Options
   * @param {number} options.max - Maximum normal spells
   * @param {number} options.domain - Maximum domain spells
   * @param {number} options.level - Spell level
   */
  constructor({ max = 0, domain = 0, level = 0 } = {}) {
    this.level = level;

    // Enforce lack of domain slots for level 0
    if (level === 0) domain = 0;

    this.value = max + domain;
    this.max = max;

    this.domain = domain;
    this.domainMax = domain;
    this.domainUnused = domain;

    this.total = max + domain;
  }
}

/**
 * @deprecated
 * @category Deprecated
 */
export class SpellRanges {
  close;
  medium;
  long;

  cl;

  constructor(cl) {
    this.cl = cl;
    this.close = pf1.utils.calculateRange(null, "close", { cl })[0];
    this.medium = pf1.utils.calculateRange(null, "medium", { cl })[0];
    this.long = pf1.utils.calculateRange(null, "long", { cl })[0];
  }
}
