/**
 * Convert Distance
 *
 * @see {@link pf1.utils.convertDistance}
 *
 * @example
 * With metric enabled
 * ```hbs
 * {{convertDistance 5}} -> 1.5
 * ```
 * With imperial
 * ```hbs
 * {{convertDistance 9 "m"}} -> 30
 * ```
 *
 * @internal
 * @group Handlebars
 * @param {number} value
 * @param {string} [type]
 * @returns {number}
 */
export function convertDistance(value, type) {
  return Number.isFinite(value)
    ? pf1.utils.convertDistance(value, typeof type === "string" ? type : undefined)[0]
    : value;
}

/**
 * Action Range
 *
 * @example
 * ```hbs
 * {{actionRange someAction actionRollData}} -> 30 ft
 * ```
 *
 * @internal
 * @group Handlebars
 * @param {pf1.models.components.Action} action
 * @param {object} rollData
 * @returns {string}
 */
export function actionRange(action, rollData) {
  if (!action?.hasRange) return null;

  const range = action.range.value;
  const rangeType = action.range.units;

  if (!rangeType) return null;
  if (rangeType === "spec") return null; // Special is its own thing

  rollData ??= action.getRollData();

  let [rng, unit] = pf1.utils.calculateRange(range, rangeType, rollData);

  [rng, unit] = pf1.utils.simplifyRange(rng, unit);

  return game.i18n.format("PF1.Range.Format", { distance: rng, units: pf1.config.measureUnitsShort[unit] || unit });
}

/**
 * Action Damage
 *
 * @see {@link pf1.utils.formula.actionDamage}
 * @example
 * ```hbs
 * {{actionDamage someAction}} -> 3d6
 * ```
 * @internal
 * @group Handlebars
 * @param {pf1.models.components.Action} action - Action
 * @param {object} [_rollData] - Deprecated
 * @param {object} [options] - Additional options
 * @returns {string} - Damage string
 */
export function actionDamage(action, _rollData, options) {
  if (!action.hasDamage) return null;
  return pf1.utils.formula.actionDamage(action, { simplify: options?.hash?.combine ?? true });
}

/**
 * Alt numberFormat helper to provide non-fixed point decimals and pretty fractionals and localized infinity.
 *
 * @example
 * ```hbs
 * {{numberFormatAlt 5.52 decimals=1}} -> 5.5
 * {{numberFormatAlt 5 decimals=1}} -> 5
 * {{numberFormatAlt 5.5 fraction=true}} -> 5 1/2
 * ```
 * Compare with core helper
 * ```hbs
 * {{numberFormat 5.52 decimals=1}} -> 5.5
 * {{numberFormat 5 decimals=1}} -> 5.0
 * ```
 *
 * @deprecated
 * @internal
 * @category Deprecated
 * @group Handlebars
 * @param {number} number
 * @param {object} [context]
 * @param {object} [context.hash]
 * @param {boolean} [context.hash.fraction] - Format as fractional.
 * @param {number} [context.hash.decimals] - Display up to this many decimals. Has no effect with fractional.
 * @returns {number | string} - Formatted number
 */
export function numberFormatAlt(number, { hash } = {}) {
  if (hash.decimals) number = pf1.utils.limitPrecision(number, hash.decimals);
  if (hash.fraction) return pf1.utils.fractionalToString(number);
  return pf1.utils.internal.toInfinity(number);
}

/**
 * Format Fractional in manner close to rulebooks
 *
 * @example
 * ```hbs
 * {{fractional 5.5}} -> 5 1/2
 * ```
 * @param {number} number
 * @returns {string}
 */
export function fractional(number) {
  return pf1.utils.fractionalToString(number);
}

export function localeNumber(number, { hash } = {}) {
  if (hash.decimals) number = pf1.utils.limitPrecision(number, hash.decimals);
  return pf1.utils.i18n.numberFormat(number);
}

/**
 * Register Handlebars Helpers as part of system initialization
 *
 * @internal
 * @group Handlebars
 */
export function register() {
  const helpers = {
    convertDistance,
    actionRange,
    actionDamage,
    numberFormatAlt,
    fractional,
    localeNumber,
  };

  for (const [id, fn] of Object.entries(helpers)) {
    if (id in Handlebars.helpers) console.error(`PF1 | Masking "${id}" HBS helper`);
    Handlebars.registerHelper(id, fn);
  }
}
