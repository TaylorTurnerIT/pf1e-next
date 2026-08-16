/**
 * Currency Helper Functions
 *
 * The documentation assumes standard currency, but {@link pf1.config.currency} allows customizing all of it.
 *
 * For homebrew alterations of currency:
 * Assume `gold` and `gp` mentioned in the documentation here means _standard currency_ in the configiuration.
 * Similarly assume `copper` and `cp` mentioned here mean the lowest valued currency.
 *
 * @module
 */

/**
 * Split copper currency into multiple currencies favoring the one with highest rates.
 *
 * @example
 * ```js
 * split(7521); // => { pp: 0, gp: 75, sp: 2, cp: 1 }
 * split(7521, { standard: false }); // => { pp: 7, gp: 5, sp: 2, cp: 1 }
 * split(7521, { omit: ["pp","gp"] }); // => { sp: 752, cp: 1 }
 * split(500); // => { pp: 0, gp: 5, sp: 0, cp: 0 }
 * split(500, { pad: false }); // => { gp: 5 }
 * ```
 *
 * @param {number} cp - Copper
 * @param {object} [options] - Additional options
 * @param {CoinType[]} [options.omit=[]] - Omit these types from the result. Baseline currency can not be omitted.
 * @param {boolean} [options.pad=true] - Pad return value by including zeroed currencies
 * @param {boolean} [options.standard=true] - If true, no coinage of greater value than the {@link pf1.config.currency.standard standard currency} is included. Same as highest="gp".
 * @param {CoinType} [options.highest] - Highest coinage to allow.
 * @returns {Record<CoinType,number>} The various currencies.
 */
export function split(cp, { omit = [], standard = true, highest, pad = true } = {}) {
  const cc = pf1.config.currency;

  const rates = Object.entries(cc.rate).filter(([key]) => !omit.includes(key));
  rates.sort((a, b) => b[1] - a[1]);

  let maxRate;
  if (highest) maxRate = rates.find(([u]) => u === highest)[1];
  else if (standard) maxRate = cc.standardRate;
  maxRate ??= Infinity;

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
 * Merges provided currencies into specified type (defaults to lowest denominator [copper]).
 *
 * @example
 * ```js
 * merge({ pp: 5, gp: 20, sp: 5, cp: 123 }, "sp"); // => 717.3
 * merge({ pp: 4, gp: 3, sp: 2, cp: 1 }, "gp"); // => 43.21
 * merge({ pp: 4 }, "sp"); // => 400
 * ```
 * @param {object} currency - Currency object with keys according to {@link pf1.config.currencies}
 * @param {CoinType} [output] - Return coinage, defaults to {@link pf1.config.currency.base baseline currency}.
 * @returns {number} - Merged currency
 */
export function merge({ ...currency } = {}, output = pf1.config.currency.base) {
  const currencyIds = Object.keys(currency);
  if (currencyIds.length === 1 && output in currency) return currency[output];

  const { rate: rates, base } = pf1.config.currency;

  let copper = 0;
  for (const type of currencyIds) {
    const value = currency[type] ?? 0;
    if (!Number.isFinite(value)) throw new Error(`Invalid currency value "${value}" for type "${type}"`);
    if (value === 0) continue;
    /** @type {number} */
    const rate = rates[type];
    if (rate) {
      copper += value * rate;
    }
    else {
      if (type === base) copper += value;
      else throw new Error(`Invalid currency type: "${type}"`);
    }
  }

  if (output === base) return copper;
  return copper / rates[output];
}

/**
 * Convert given amount of copper to some other currency, excess is placed on less valuable coinage.
 *
 * @example
 * ```js
 * convert(7531, "gp"); // => { pp: 0, gp: 75, sp: 3, cp: 1 }
 * convert(7530, "sp", { pad:false }); // => { sp: 753 }
 * ```
 * @param {number} cp - Copper quantity
 * @param {CoinType} [target] - Target unit. Defaults to {@link pf1.config.currency.standard standard currency}.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.pad] - Pad return value by including zeroed currencies
 * @returns {Record<CoinType,number>} - Resulting conversion
 */
export function convert(cp, target, { pad = true } = {}) {
  if (!Number.isFinite(cp) || cp < 0) throw new Error(`Invalid currency quantity: ${cp}`);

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
 * pf1.utils.currency.format({gp:5}, {html:true}); // => "<span class='value'>5</span> <span class='unit'>gp</span>"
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
  const totalValue = pf1.utils.currency.split(base, { standard: true, pad: false });

  const parts = Object.entries(totalValue).map(([key, value]) => {
    let f = pf1.utils.i18n.numberFormat(value);
    if (html) f = `<span class="value">${f}</span>`;
    return _loc(`PF1.Currency.Inline.${key}`, { value: f });
  });

  if (pad && parts.length === 0) {
    let f = 0;
    if (html) f = `<span class="value">${f}</span>`;
    parts.push(_loc(`PF1.Currency.Inline.${pf1.config.currency.standard}`, { value: f }));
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
            s.textContent = n.textContent.trim();
            n.replaceWith(s);
            // HACK: Fix spacing
            if (n.textContent.startsWith(" ")) s.before(" ");
            else if (n.textContent.endsWith(" ")) s.after(" ");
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
 * @example
 * Default output with no customization
 * ```js
 * {
 *   pp: { label: 'PP', rate: 1000 },
 *   gp: { label: 'GP', rate: 100 },
 *   sp: { label: 'SP', rate: 10 },
 *   cp: { label: 'CP', rate: 1 },
 * }
 * ```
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
 * @example
 * ```js
 * pad({ gp: 5 }); // => { gp: 5, sp: 0, cp: 0 }
 * pad({ gp: 5 }, { standard:false }); // => { pp: 0, gp: 5, sp: 0, cp: 0 }
 * pad({ sp: 5 }, { highest: "sp" }); // => { sp: 5, cp: 0 }
 * ```
 *
 * @param {Record<CoinType,number>} currency - Currency object
 * @param {object} [options] - Additional options
 * @param {boolean} [options.standard=true] - Limit highest rate to standard currency. Same as highest="gp"
 * @param {string} [options.highest] - Highest unit to limit to.
 * @returns {Record<CoinType,number>}
 */
export function pad(currency, { standard = true, highest } = {}) {
  const values = { ...currency };
  for (const key of Object.keys(currency)) delete currency[key];

  const types = Object.keys(pf1.utils.currency.types());

  // Limit maximum to standard rate
  let omit;
  if (highest) {
    omit = new Set(types.slice(0, types.indexOf(highest)));
  }
  else if (standard) {
    omit = new Set(types.slice(0, types.indexOf(pf1.config.currency.standard)));
  }
  else {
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
 * Unlike {@link split} which has similar functionality, this does not fill in higher order currencies if they have nothing.
 *
 * If non-padded result is desired, {@link split} should be used directly as this would give identical result if the same option was supported.
 *
 * This is a wrapper around {@link split} and {@link pad} functions.
 *
 * @example
 * ```js
 * uniform(7530); // => { gp: 75, sp: 3, cp: 0 }
 * uniform(30); // => { gp: 0, sp: 3, cp: 0 }
 * uniform(30, { highest: "sp" }); // => { sp: 3, cp: 0 }
 * ```
 *
 * @param {number} cp - Copper
 * @param {object} options
 * @param {CoinType} [options.highest] - Limit padding to this unit.
 * @returns {Record<CoinType,number>} - Currency object
 */
export function uniform(cp, { highest } = {}) {
  const currency = pf1.utils.currency.split(cp, { standard: true, highest, pad: false });
  return pf1.utils.currency.pad(currency, { standard: true, highest });
}
