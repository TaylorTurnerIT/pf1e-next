/**
 * Convert string array into joined string according to current language.
 *
 * @param {Array<string>} strings - Array of strings to join
 * @param {"c"|"d"|"u"} type - conjunction = and, disjunction = or, unit = neither. Only the first letter matters.
 * @param {boolean} short - If true, effectively same as type being set to "u"
 * @returns {string} - Formatted string of all traits.
 */
export function join(strings, type = "u", short = true) {
  type = {
    c: "conjunction",
    d: "disjunction",
    u: "unit",
    a: "conjunction", // human-readable and
    o: "disjunction", // human-readable or
  }[type[0].toLowerCase()];

  return new Intl.ListFormat(game.i18n.lang, { style: short ? "short" : "long", type }).format(strings);
}

export const numberFormat = new Intl.NumberFormat(undefined).format;

/**
 * Commonly used collator for sorting
 *
 * @type {Intl.Collator}
 */
export let sortCollator;
/**
 * Commonly used collator for searching
 *
 * @type {Intl.Collator}
 */
export let searchCollator;

Hooks.once("i18nInit", () => {
  // Set above collators
  // game.i18n.lang is NOT available on init where we need it

  pf1.utils.i18n.sortCollator = new Intl.Collator(game.i18n.lang, { numeric: true, ignorePunctuation: false });
  pf1.utils.i18n.searchCollator = new Intl.Collator(game.i18n.lang, {
    numeric: true,
    ignorePunctuation: true,
    sensitivity: "base",
  });
});
