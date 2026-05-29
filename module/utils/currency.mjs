/**
 * Split copper currency into multiple currencies favoring the one with highest rates.
 *
 * @param {number} cp - Copper
 * @param {object} [options] - Additional options
 * @param {CoinType[]} [options.omit=[]] - Omit these types from the result. Baseline currency can not be omitted.
 * @param {boolean} [options.pad=true] - Pad return value by including zeroed currencies
 * @param {boolean} [options.standard=true] - If true, no coinage of greater value than the {@link pf1.config.currency.standard standard currency} is included.
 * @returns {Record<CoinType,number>} The various currencies.
 */
export function split(cp, { omit = [], standard = true, pad = true } = {}) {
  const cc = pf1.config.currency;

  const rates = Object.entries(cc.rate).filter(([key]) => !omit.includes(key));
  rates.sort((a, b) => b[1] - a[1]);

  const maxRate = standard ? cc.standardRate : Infinity;

  const currencies = {};
  for (const [key, rate] of rates) {
    if (rate > maxRate) {
      if (pad) currencies[key] = 0;
      continue;
    }

    const value = Math.floor(cp / rate);
    if (value !== 0 || pad) {
      currencies[key] = value;
      cp -= value * rate;
    }
  }

  if (cp !== 0 || pad) {
    currencies[cc.base] = cp;
  }

  return currencies;
}

/**
 * Merges provided currencies into specified type.
 *
 * @param {object} currency - Currency object with keys according to {@link pf1.config.currencies}
 * @param {CoinType} [type] - Return coinage, defaults to {@link pf1.config.currency.base baseline currency}.
 * @returns {number} - Merged currency
 */
export function merge({ ...currency } = {}, type) {
  const { rate: rates, base } = pf1.config.currency;
  type ||= pf1.config.currency.base;

  let copper = 0;
  for (let [type, value] of Object.entries(currency)) {
    value ??= 0;
    if (!Number.isFinite(value)) throw new Error(`Invalid currency value "${value}" for type "${type}"`);
    if (value === 0) continue;
    /** @type {number} */
    const rate = rates[type];
    if (rate) {
      copper += value * rate;
    } else {
      if (type === base) copper += value;
      else throw new Error(`Invalid currency type: "${type}"`);
    }
  }

  if (type === base) return copper;
  return copper / rates[type];
}

/**
 * Convert given amount of copper to some other currency, excess is placed on less valuable coinage.
 *
 * @param {number} cp - Copper quantity
 * @param {CoinType} [target] - Target unit. Defaults to {@link pf1.config.currency.standard standard currency}.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.pad] - Pad return value by including zeroed currencies
 * @returns {Record<CoinType,number>} - Resulting conversion
 */
export function convert(cp, target, { pad = true } = {}) {
  if (!Number.isFinite(cp) || !(cp >= 0)) throw new Error(`Invalid currency quantity: ${cp}`);

  const cc = pf1.config.currency;
  target ||= cc.standard;

  if (target !== cc.base && cc.rate[target] === undefined) throw new Error(`Invalid currency type "${target}"`);

  const { base, rate } = cc;
  const rates = Object.entries(rate);
  rates.sort((a, b) => b[1] - a[1]);

  /** @type {number} */
  const maxRate = rate[target] ?? 1;

  const currencies = {};
  for (const [key, rate] of rates) {
    if (rate > maxRate) {
      if (pad) currencies[key] = 0;
      continue;
    }

    const value = Math.floor(cp / rate);
    if (value !== 0 || pad) {
      currencies[key] = value;
      cp -= value * rate;
    }
  }

  if (cp !== 0 || pad) {
    currencies[base] = cp;
  }

  return currencies;
}

/**
 * Format currency into human readable string
 *
 * @example
 * ```js
 * pf1.utils.currency.format({gp: 0.15}); // => "1 sp, 5 cp"
 * pf1.utils.currency.format({cp: 1500}); // => "15 gp"
 * pf1.utils.currency.format({pp: 2, gp: 20, cp: 33}); // => "40 gp, 3 sp, 3 cp"
 * pf1.utils.currency.format({pp: 0}); // => "0 gp"
 * pf1.utils.currency.format({gp: 0}, {pad:false}); // => ""
 * ```
 *
 * @experimental
 * @param {Record<CoinType,number>} currency
 * @param {object} [options]
 * @param {boolean} [options.pad] - Add padding result if there's no currencies, by default "0 gp".
 * @param {boolean} [options.html] - Wrap values and units in HTML elements
 * @returns {string}
 */
export function format(currency, { pad = true, html = false } = {}) {
  const base = pf1.utils.currency.merge(currency, pf1.config.currency.base);
  const totalValue = pf1.utils.currency.uniform(base, { pad: false });

  const parts = Object.entries(totalValue).map(([key, value]) => {
    let f = pf1.utils.i18n.numberFormat(value);
    if (html) f = `<span class="value">${f}</span>`;
    return game.i18n.format(`PF1.Currency.Inline.${key}`, { value: f });
  });

  if (pad && parts.length === 0) {
    let f = 0;
    if (html) f = `<span class="value">${f}</span>`;
    parts.push(game.i18n.format(`PF1.Currency.Inline.${pf1.config.currency.standard}`, { value: f }));
  }

  if (parts.length) {
    // FIXME: Need better HTML handling
    if (html) {
      const div = document.createElement("div");
      for (const [i, v] of parts.entries()) {
        div.innerHTML = v;

        for (const n of div.childNodes) {
          if (n.nodeName === "#text") {
            const s = document.createElement("span");
            s.classList.add("unit");
            s.textContent = n.textContent;
            n.replaceWith(s);
          }
        }

        parts[i] = div.innerHTML;
      }
    }
    return pf1.utils.i18n.join(parts);
  }
  return "";
}

/**
 * Cache for {@link types()}
 *
 * @hidden
 * @internal
 */
let _typesCache;

/**
 * Generate mapping of currency types, ordered with highest valued to lowest.
 *
 * @returns {Record<string, {label:string,rate:number}>}
 */
export function types() {
  if (!_typesCache) {
    // Show whether the actor has currency
    const types = {};

    const rates = Object.entries(pf1.config.currency.rate);
    if (!(pf1.config.currency.base in pf1.config.currency.rate)) {
      rates.push([pf1.config.currency.base, 1]);
    }
    rates.sort((a, b) => b[1] - a[1]);

    for (const [currencyId, rate] of rates) {
      types[currencyId] = {
        label: pf1.config.currencies[currencyId] ?? currencyId,
        rate,
      };
    }

    _typesCache = types;
  }

  const rv = {};
  for (const [id, info] of Object.entries(_typesCache)) {
    rv[id] = { ...info };
  }
  return rv;
}

/**
 * Pad currency object with missing types
 *
 * @param {Record<CoinType,number>} currency
 * @param {object} [options] - Additional options
 * @param {boolean} [options.standard=true] - Limit highest rate to standard currency.
 * @returns {Record<CoinType,number>}
 */
export function pad(currency, { standard = true } = {}) {
  const values = { ...currency };
  for (const key of Object.keys(currency)) delete currency[key];

  const types = Object.keys(pf1.utils.currency.types());

  // Limit maximum to standard rate
  let omit;
  if (standard) {
    const sr = pf1.config.currency.standard;
    omit = new Set(types.slice(0, types.indexOf(sr)));
  } else {
    omit = new Set();
  }

  for (const key of types) {
    const v = values[key];
    if (v) currency[key] = v;
    if (omit.has(key)) continue;
    currency[key] ??= 0;
  }

  return currency;
}

/**
 * Uniform common format
 *
 * @param {number} cp - Copper
 * @param {object} options
 * @param {boolean} [options.standard] - Limit highest to standard currency
 * @param {boolean} [options.pad] - Pad with some missing units
 * @returns {Record<CoinType,number>} - Currency object
 */
export function uniform(cp, { standard = true, pad = true } = {}) {
  const currency = pf1.utils.currency.split(cp, { standard, pad: false });
  if (pad) return pf1.utils.currency.pad(currency, { standard });
  return currency;
}
