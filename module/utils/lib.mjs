import * as PF1CONST from "../const.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Frequency at which yield to browser can happen.
 *
 * 32ms allows skipping single frame at standard 60hz
 */
const YIELD_FREQUENCY = 32;

/**
 * Creates a tag from a string.
 *
 * @example
 * ```js
 * pf1.utils.createTag("Wizard of Oz 2"); // => "wizardOfOz2"
 * pf1.utils.createTag("Wizard of Oz 2", {camelCase:false}); // => wizardofoz2
 * pf1.utils.createTag("Wizard of Oz 2", {camelCase:false,allowUpperCase:true}); // => WizardofOz2
 * pf1.utils.createTag("d'Artagnan"); // => dartagnan
 * pf1.utils.createTag("d'Artagnan", {allowUpperCase:true}); // => dArtagnan
 * ```
 *
 * @remarks
 * - Does not work well if at all with non-latin alphabet graphemes.
 *
 * @param {string} str - String to convert
 * @param {object} [options] - Additional options
 * @param {boolean} [options.allowUpperCase=false] - Do not forcibly lowercase everything.
 * @param {boolean} [options.camelCase=true] - Automatic camel case
 * @param {string | Function} [options.replacement=""] - Replacement for disallowed characters.
 * @param {boolean} [options.allowInitialNumbers=false] - If false, number prefix is removed.
 * @param {boolean} [options.allowUnderScore=true] - If false, underscore is removed.
 * @returns {string} - String suitable as a tag
 */
export function createTag(
  str,
  {
    allowUpperCase = false,
    camelCase = true,
    replacement = "",
    allowInitialNumbers = false,
    allowUnderScore = true,
  } = {},
) {
  if (typeof str !== "string") return ""; // FIXME: Should throw instead?

  str = str.normalize("NFD");
  if (!allowUnderScore) str = str.replaceAll("_", " ");

  str = str
    .replaceAll(/\p{Diacritic}/gu, "") // Remove diacritics
    .replaceAll(/[^a-zA-Z0-9_\s]/g, replacement) // Replace remaining non-latin letters
    .trim();

  if (!allowInitialNumbers) str = str.replace(/^\d+/, "");

  if (!str) return "";

  // Do not transform casing if it looks like a slug already
  // Allows createTag(createTag(str)) === createTag(str)
  if (camelCase) {
    if (/^[a-z][A-Za-z0-9_]+$/.test(str)) return str;
  }
  else {
    if (allowUpperCase) {
      if (/^[a-zA-Z0-9_]+$/.test(str)) return str;
    }
    else {
      if (/^[a-z0-9_]+$/.test(str)) return str;
    }
  }

  // Camel case and such, remove spaces
  str = str
    .split(/\s+/)
    .map((s, a) => {
      if (!allowUpperCase) s = s.toLowerCase();
      if (camelCase) {
        if (a > 0) s = s.slice(0, 1).toUpperCase() + s.slice(1);
        else s = s.slice(0, 1).toLowerCase() + s.slice(1);
      }
      return s;
    })
    .join("");

  return str;
}

/**
 * Turn some fractional numbers into pretty strings.
 *
 * @example
 * ```js
 * fractionalToString(1.75);  // => "1 3/4"
 * fractionalToString(7.125); // => "7 1/8"
 * fractionalToString(2);     // => "2"
 * fractionalToString(0.333); // => "1/3"
 * ```
 *
 * @remarks
 * - Only supports the following fractions: 1/8, 1/6, 1/4, 1/3, 1/2, 2/3, 3/4
 *
 * @param {number} n - Number to transform
 * @returns {string} - Representation of the fraction
 */
export function fractionalToString(n) {
  const base = Math.floor(n);
  const f = pf1.utils.limitPrecision(n - base, 4, "round");
  if (f === 0) return String(base);
  const rv = [];
  if (base !== 0) rv.push(base);
  switch (f) {
    case 0.125: // 1/8 & 10/80
      rv.push("1/8");
      break;
    case 0.1666: // ~1/6
    case 0.1625: // 13/80
      rv.push("1/6");
      break;
    case 0.25: // 1/4 & 20/80
      rv.push("1/4");
      break;
    case 0.333: // ~1/3
    case 0.3333:
    case 0.3375: // 23/80
      rv.push("1/3");
      break;
    case 0.5: // 1/2
      rv.push("1/2");
      break;
    case 0.6666:
    case 0.666: // ~2/3
    case 0.667: // ~2/3
    case 0.6625: // 63/80
      rv.push("2/3");
      break;
    case 0.75: // 3/4 & 60/80
      rv.push("3/4");
      break;
    // No default
  }
  return rv.join(" ");
};

/**
 * Challenge Rating helper functions.
 */

export class CR {
  /**
   * Parse CR string to produce a numeric representation
   *
   * Parses 1/8, 1/6, 1/4, 1/3, and 1/2 as exact decimals. Everything else is treated as regular number string and passed through parseFloat().
   *
   * @param {string} value - String to transform
   * @returns {number} - Transformed number
   */
  static fromString(value) {
    switch (value) {
      case "0":
        return 0;
      case "1/8":
        return 0.125;
      case "1/6":
        return 0.1625;
      case "1/4":
        return 0.25;
      case "1/3":
      case "⅓":
        return 0.3375;
      case "1/2":
      case "½":
        return 0.5;
    }
    return Math.max(0, parseFloat(value));
  }

  /**
   * Convert number to string representation.
   *
   * @param {number} value - Number to transform
   * @returns {string} - String representation
   */
  static fromNumber(value = 0) {
    return fractionalToString(value) || "0";
  }

  /**
   * Return the amount of experience granted by killing a creature of a certain CR.
   *
   * @param {number} cr - The creature's challenge rating
   * @returns {number | void} - The amount of experience granted per kill. Or undefined if the CR was invalid.
   */
  static getXP(cr) {
    if (cr < 1) return Math.floor(Math.max(400 * cr, 0));
    return pf1.config.CR_EXP_LEVELS[cr];
  }

  /**
   * Convert a CR step index to its corresponding CR value.
   *
   * @param {number} cr - The creature's challenge rating, an index into {@link pf1.config.crSteps}
   * @returns {number} - The corresponding CR value
   */
  static fromStep(cr) {
    return Math.max(0, pf1.config.crSteps[cr] ?? cr - 5);
  }

  /**
   * Get the CR step for a given CR value.
   *
   * @param {number} cr - The creature's challenge rating
   * @returns {number} - The corresponding CR step in {@link pf1.config.crSteps}
   */
  static getStep(cr) {
    const step = pf1.config.crSteps.indexOf(cr);
    return step === -1 ? cr + 5 : step;
  }
}

/**
 * Alignment helper functions.
 */
export class Alignment {
  /**
   * @param {typeof keyof pf1.config.alignments} [alignment] - The alignment string to parse
   */
  constructor(alignment) {
    this.alignment = alignment ? alignment.toLowerCase().padStart(2, "t") : "tn";
    this.base = this.alignment;
  }

  /**
   * Returns the alignment string.
   *
   * @returns {typeof keyof pf1.config.alignments} - The alignment string, e.g. "lg", "n", "ce"
   */
  toString() {
    return this.alignment;
  }

  /**
   * @type {boolean}
   */
  get good() {
    return this.alignment.includes("g");
  }

  /**
   * @type {boolean}
   */
  get evil() {
    return this.alignment.includes("e");
  }

  /**
   * @type {boolean}
   */
  get chaotic() {
    return this.alignment.includes("c");
  }

  /**
   * @type {boolean}
   */
  get lawful() {
    return this.alignment.includes("l");
  }

  /**
   * @type {boolean}
   */
  get neutral() {
    return this.alignment.includes("n");
  }

  /**
   * @type {boolean}
   */
  get trueNeutral() {
    return this.alignment === "tn";
  }

  /**
   * Retrieve the localized label for this alignment
   *
   * @returns {string} - The localized label
   */
  get label() {
    return pf1.config.alignments[this.alignment];
  }

  /**
   * Returns the number of steps between two different alignments
   *
   * @param {string | Alignment} alignment - The alignment to compare it to
   * @returns {number} - The number of steps between the two alignments
   */
  stepsTo(alignment) {
    alignment = Alignment.parse(alignment);

    let steps = 0;
    if (this.good !== alignment.good) steps++;
    if (this.lawful !== alignment.lawful) steps++;
    if (this.evil !== alignment.evil) steps++;
    if (this.chaotic !== alignment.chaotic) steps++;

    return steps;
  }

  /**
   * Change this alignment based on the provided parameters.
   *
   * @param {{type: "absolute", absolute: {value: typeof keyof pf1.config.alignments}} | {type: "relative", relative: {step: number; value: "e" | "g" | "c" | "l"}}} alignmentChange - Alignment change object
   */
  change(alignmentChange) {
    switch (alignmentChange.type) {
      case "absolute":
        this.alignment = alignmentChange.value.toLowerCase().padStart(2, "t");
        break;

      case "relative":
        {
          let [lawChaos, goodEvil] = [...this.alignment];
          switch (alignmentChange.value) {
            case "l":
              lawChaos = !this.chaotic || alignmentChange.step >= 2 ? "l" : "n";
              break;

            case "c":
              lawChaos = !this.lawful || alignmentChange.step >= 2 ? "c" : "n";
              break;

            case "g":
              goodEvil = !this.evil || alignmentChange.step >= 2 ? "g" : "n";
              break;

            case "e":
              goodEvil = !this.good || alignmentChange.step >= 2 ? "e" : "n";
          }

          if (lawChaos === "t" && goodEvil !== "n") lawChaos = "n";
          if (lawChaos === "n" && goodEvil === "n") lawChaos = "t";
          this.alignment = lawChaos + goodEvil;
        }
        break;
    }
  }

  /**
   * Returns the number of steps between two different alignments.
   *
   * @param {Alignment | string} alignment1 - The base alignment
   * @param {Alignment | string} alignment2 - The alignment to compare it to
   * @returns {number} - The number of steps between the two alignments
   */
  static stepsBetween(alignment1, alignment2) {
    return Alignment.parse(alignment1).stepsTo(Alignment.parse(alignment2));
  }

  /**
   * Turn an arbitrary input into an alignment object, if possible.
   *
   * @param {string | Alignment} align - Alignment string or instance.
   * @returns {Alignment} - An alignment instance
   */
  static parse(align) {
    if (align instanceof Alignment) return align;
    return new Alignment(align);
  }
}

/**
 * Size helper functions
 */
export class Size {
  /** Index to Key */
  static #indexToKey;
  /** Key to Index */
  static #keyToIndex;
  static #max;

  /**
   * Get size index from key
   *
   * @param {keyof typeof pf1.config.actorSizes} key - Size key
   * @returns {number | void} - Size index, 0 to 8
   */
  static getIndex(key = "med") {
    return this.#keyToIndex[key[0]];
  }

  /**
   * Get size key from index
   *
   * @param {number} index - Size index, 0 to 8
   * @returns {ActorSize | void} - Size key
   */
  static getKey(index = 4) {
    return this.#indexToKey[index];
  }

  /**
   * Maximum Size Index
   *
   * @type {number}
   * @defaultValue `8`
   */
  static get max() {
    return this.#max;
  }

  /** @internal */
  static _init() {
    this.#indexToKey ??= Object.keys(pf1.config.actorSizes);
    this.#keyToIndex ??= Object.fromEntries(this.#indexToKey.map((v, i) => [v[0], i]));
    this.#max = this.#indexToKey.length - 1;
    delete this._init;
  }
}

/**
 * Converts feet to what the world is using as a measurement unit.
 *
 * @example
 * With metric enabled
 * ```js
 * pf1.utils.convertDistance(30); // => [9, "m"]
 * ```
 *
 * @param {number} value - The value (in feet) to convert.
 * @param {"ft" | "mi" | "in"} type - The original type to convert from. Either 'ft' (feet, default),
 *                                'mi' (miles, in which case the result is in km (metric)),
 *                                or 'in' (inches, in which case the result is in cm (metric))
 * @returns {[range:number, unit:string]} An array containing the converted value in index 0 and the new unit key in index 1 (for use in {@link pf1.config.measureUnits}, for example)
 */
export const convertDistance = (value, type = "ft") => {
  value ??= 0; // Error tolerance for null/undefined

  const isMetric = pf1.settings.distance.metric;

  switch (type) {
    case "in":
    case "ft":
    case "mi":
      if (isMetric) return pf1.utils.swapDistance(value, type);
      break;
    case "cm":
    case "m":
    case "km":
      if (!isMetric) return pf1.utils.swapDistance(value, type);
      break;
  }

  return [value, type];
};

/**
 * Simplify range value to something more humanly readable but not necessarily precise
 *
 * @param {number} range
 * @param {string} type
 * @returns {[range:number, unit:string]} - Tuple of new range and unit
 */
export function simplifyRange(range, type = "ft") {
  switch (type) {
    case "km":
      if (range < 0.8) return [Math.floor(range * 1_000), "m"];
      break;
    case "m":
      if (range > 0) {
        if (range % 1_000 === 0) return [Math.floor(range / 1_000), "km"];
        if (range > 800) return [limitPrecision(range / 1_000, 2), "km"];
      }
      break;
    case "mi":
      if (range < 0.3) return [Math.floor(range * 5_280), "ft"];
      break;
    case "ft":
      if (range > 2_000) {
        if (range % 5_280 === 0) {
          return [Math.floor(range / 5_280), "mi"];
        }
        return [limitPrecision(range / 5_280, 2), "mi"];
      }
      break;
  }

  return [range, type];
}

/**
 * Converts what the world is using as a measurement unit to feet.
 *
 * @deprecated - Use {@link pf1.utils.getStandardDistance()} instead. To be removed with PF1 v13.
 * @category Deprecated
 * @param {number} value - The value (in the world's measurement unit) to convert back.
 * @param {"ft" | "mi" | "in"} type - The target type to convert back to. Either 'ft' (feet, default),
 *                                'mi' (miles, in which case the expected given value should be in km (metric)),
 *                                or 'in' (inches, in which case the expected given value should be in cm (metric))
 * @returns {[range:number, unit:"ft" | "mi" | "in"]} The resulting value and unit
 */
export const convertDistanceBack = (value, type = "ft") => {
  foundry.utils.logCompatibilityWarning(
    "pf1.utils.convertDistanceBack() is deprecated in favor of pf1.utils.getStandardDistance()",
    {
      since: "PF1 v12",
      until: "PF1 v13",
    },
  );

  // Mimic old behaviour
  if (pf1.settings.distance.metric) {
    const inType = type === "mi" ? "km" : "ft";
    return pf1.utils.getStandardDistance(value || 0, inType);
  }
  else {
    return [value, type];
  }
};

/**
 * Get given distance in standard (imperial) units.
 *
 * @param {number} value - Distance
 * @param {string} type - Input format. Defaults to currently active base unit (ft for imperial, m for metric).
 * @returns {[range:number, unit:"ft" | "mi" | "in"]} The resulting value and unit
 */
export function getStandardDistance(value, type) {
  value ??= 0;

  type ||= pf1.settings.distance.metric ? "m" : "ft";

  switch (type) {
    case "km":
    case "cm":
    case "m":
      return pf1.utils.swapDistance(value, type);
  }

  // No conversion otherwise
  return [value, type];
}

/**
 * Convert miles, feet and inches to metric units and kilometers, meters and centimeters to imperial units
 * as appropriate.
 *
 * @example
 * ```js
 * pf1.utils.swapDistance(30, "ft"); // => [9, "m"]
 * pf1.utils.swapDistance(9, "m"); // => [30, "ft"]
 * pf1.utils.swapDistance(1, "in"); // => [2.5, "cm"]
 * ```
 * @param {number} value - A numeric value representing the length of the distance
 * @param {"ft" | "m" | "mi" | "in" | "cm" | "km"} type - The distance unit
 * @param {boolean} exact - If true, conversions are by tactical map logic (5ft = 1.5m). If false, exact conversions are used.
 * @throws {Error} - On invalid parameters.
 * @returns {[range:number, unit:"ft" | "m" | "mi" | "in" | "cm" | "km"]} - The resulting value and unit
 */
export function swapDistance(value, type, exact = false) {
  if (!Number.isFinite(value)) throw new Error("value parameter must be a number");

  let conversions = pf1.const.distanceConversions;
  conversions = exact ? conversions.exact : conversions.rounded;

  switch (type) {
    case "ft":
      return [Math.round(value * 100 * conversions.ft.m) / 100, "m"]; // to meters
    case "m":
      return [Math.round((value * 100) / conversions.ft.m) / 100, "ft"]; // to feet
    case "mi":
      return [Math.round(value * 100 * conversions.mi.km) / 100, "km"]; // To km
    case "km":
      return [Math.round((value * 100) / conversions.mi.km) / 100, "mi"]; // To mi
    case "in":
      return [Math.round(value * 100 * conversions.in.cm) / 100, "cm"]; // To cm
    case "cm":
      return [Math.round((value * 100) / conversions.in.cm) / 100, "in"]; // To in
    default:
      throw new Error("type parameter must be defined");
  }
}

/**
 * Get distance in base unit, converting all other units to them as appropriate.
 *
 * @param {number} value
 * @param {string} type
 * @returns {number} - Feet or meters
 */
export function getBaseDistance(value, type) {
  switch (type) {
    case "in":
      return value / 12;
    case "m":
    case "ft":
      // No conversion
      break;
    case "mi":
      return value * 5_280;
    case "cm":
      return value / 100;
    case "km":
      return value * 1_000;
  }
  return value;
}

/**
 * Convert pounds or kilograms weight to the opposite regardless of what configuration is used.
 *
 * @example
 * ```js
 * pf1.utils.swapWeight(5, "kg"); // => 10
 * pf1.utils.swapWeight(10, "lbs"); // => 5
 * ```
 * @param {number} value - Pounds or kilos
 * @param {"kg" | "lbs"} type - Type the value is in
 * @throws {Error} - On invalid parameters.
 * @returns {number} - Pounds or kilos, opposite of what set type was
 */
export function swapWeight(value, type) {
  if (!Number.isFinite(value)) throw new Error("value parameter must be a number");
  switch (type) {
    case "kg":
      return value * 2; // to lbs
    case "lbs":
      return value / 2; // to kg
    default:
      throw new Error("type parameter must be defined");
  }
}

/**
 * Calculate overland speed per hour
 *
 * @see {@link https://www.aonprd.com/Rules.aspx?Name=Movement&Category=Exploration Exploration Movement rules}
 *
 * @example
 * With metric metric enabled
 * ```js
 * overlandSpeed(9); // => {speed:6, unit:'km'}
 * ```
 * With imperial
 * ```js
 * overlandSpeed(40); // => {speed:4, unit:'mi'}
 * ```
 *
 * @param {number} speed - Tactical speed
 * @returns {{speed:number,unit:string}} - Object with overland speed and unit.
 */
export function overlandSpeed(speed) {
  const system = pf1.settings.distance.system;
  const variant = pf1.settings.distance.metric ? pf1.settings.overlandVariant : "default";
  const { per, out, unit } = pf1.config.overlandSpeed[system][variant];

  return { speed: (speed / per) * out, unit };
}

/**
 * @returns {UnitSystem} Effective system of units
 */
export const getDistanceSystem = () => {
  let system = game.settings.get(PF1CONST.SYSTEM_ID, "distanceUnits"); // override
  if (system === "default") system = game.settings.get(PF1CONST.SYSTEM_ID, "units");
  return system;
};

/**
 * @returns {UnitSystem} Effective system of units
 */
export const getWeightSystem = () => {
  let system = game.settings.get(PF1CONST.SYSTEM_ID, "weightUnits"); // override
  if (system === "default") system = game.settings.get(PF1CONST.SYSTEM_ID, "units");
  return system;
};

/**
 * Converts lbs to what the world is using as a measurement unit.
 *
 * @param {number} value - The value (in lbs) to convert.
 * @returns {number} The converted value. In the case of the metric system, converts to kg.
 */
export const convertWeight = (value) => {
  // 1 kg is not exactly 2 lb but this conversion is officially used by Paizo/BBE
  return pf1.settings.weight.metric ? value / 2 : value;
};

/**
 * Converts back to lbs from what the world is using as a measurement unit.
 *
 * @example
 * With metric enabled
 * ```js
 * pf1.utils.convertWeightBack(10); // => 20
 * ```
 * With default imperial
 * ```js
 * pf1.utils.convertWeightBack(10); // => 10
 * ```
 *
 * @param {number} value - The value to convert back to lbs.
 * @returns {number} The converted value. In the case of the metric system, converts from kg.
 */
export const convertWeightBack = (value) => {
  // 1 kg is not exactly 2 lb but this conversion is officially used by Paizo/BBE
  return pf1.settings.weight.metric ? value * 2 : value;
};

/**
 * Sort an array in-place using a language-aware comparison function that can sort by a property key.
 * If no property key is provided, the array is sorted directly.
 *
 * @remarks
 * - Should favor using {@link pf1.utils.i18n.sortCollator} over this.
 *
 * @template T
 * @param {T[]} arr The array to sort
 * @param {string} [propertyKey=""] The property key to sort by, if any; can be a dot-separated path
 * @param {object} [sortOptions] - Options affecting the sorting of elements
 * @param {boolean} sortOptions.numeric - Whether numeric collation should be used, such that "1" < "2" < "10".
 * @param {boolean} sortOptions.ignorePunctuation - Whether punctuation should be ignored.
 * @param {boolean} [sortOptions.ascending=true] - Whether the sort should be ascending (true) or descending (false).
 * @returns {T[]} The sorted array
 */
export const naturalSort = (
  arr,
  propertyKey = "",
  { numeric = true, ignorePunctuation = false, ascending = true } = {},
) => {
  const collator = new Intl.Collator(game.i18n.lang, { numeric, ignorePunctuation });

  arr.sort((a, b) => {
    const propA = propertyKey ? (propertyKey in a ? a[propertyKey] : foundry.utils.getProperty(a, propertyKey)) : a;
    const propB = propertyKey ? (propertyKey in b ? b[propertyKey] : foundry.utils.getProperty(b, propertyKey)) : b;
    return collator.compare(propA, propB) * (ascending ? 1 : -1);
  });

  return arr;
};

/**
 * Opens journal or journal page.
 *
 * Pages are opened in collapsed state.
 *
 * @param {string} uuid - UUID to journal or journal page
 * @param {object} [options={}] - Additional rendering options
 * @returns {foundry.documents.JournalEntry | foundry.documents.JournalEntryPage | null} - Opened document
 */
export async function openJournal(uuid, options = {}) {
  const journal = await fromUuid(uuid);

  if (journal instanceof JournalEntryPage) {
    journal.parent.sheet.render(
      true,
      foundry.utils.mergeObject(
        {
          pageId: journal.id,
          editable: false,
          expanded: false,
          position: {
            width: 600,
            height: 700,
          },
        },
        options,
      ),
    );
  }
  else {
    journal.sheet.render(true, { editable: false, ...options });
  }

  return journal ?? null;
}

/**
 * A simple binary search to be used on sorted arrays
 *
 * @deprecated - With no replacement. To be removed with PF1 v13 alongside {@link findInCompendia}.
 * @internal
 * @category Deprecated
 * @template T
 * @param {T[]} searchArr - Sorted Array to be searched
 * @param {T} el - Element to be compared to array values
 * @param {function(T, T): number} compare_fn - Comparison function to be apply el to every element in ar. Should return an positive/ negative integer or 0 if matching.
 * @returns {number} Index where search is found or negative index indicating where it would be inserted
 */
export const binarySearch = (searchArr, el, compare_fn) => {
  let m = 0,
    n = searchArr.length - 1;
  while (m <= n) {
    const k = (n + m) >> 1,
      cmp = compare_fn(el, searchArr[k]);
    if (cmp > 0) {
      m = k + 1;
    }
    else if (cmp < 0) {
      n = k - 1;
    }
    else {
      return k;
    }
  }
  return -m - 1;
};

/**
 * Generate permutations of an array. Complexity is O(n!).
 * Should be safe up to 7, though you should probably consider something else if you're reaching that high often.
 *
 * @internal
 * @template T
 * @param {T[]} perm - The Array to be generated upon
 * @returns {Array.<T[]>|false} An Array containing all Array permutations or false if failed.
 */
function uniquePermutations(perm) {
  perm = perm.map((p) => p.trim()).filter((p) => p?.length > 0);

  if (perm.length > 7) {
    console.warn("Array too large. Not attempting.", perm);
    return false;
  }

  const total = new Set();

  for (let i = 0; i < perm.length; i = i + 1) {
    const rest = uniquePermutations([...perm.slice(0, i), ...perm.slice(i + 1)]);

    if (rest.length > 0) {
      for (const element of rest) {
        total.add([perm[i], ...element]);
      }
    }
    else {
      total.add([perm[i]]);
    }
  }
  return [...total];
}

/**
 * Searches through compendia quickly using the system generated index caches.
 * Exact matches excluding punctuation and case are prioritized before searching word order permutations.
 *
 * @deprecated - With no replacement. To be removed with PF1 v13.
 * @category Deprecated
 * @param {string} searchTerm - The name of the Document being searched for
 * @param {object} [options] - Provides a filter to limit search to specific packs or Document types
 * @param {string[]} [options.packs] - An array of packs to search in
 * @param {"Actor" | "Item" | "Scene" | "JournalEntry" | "Macro" | "RollTable" | "Playlist"} [options.type] - A Document type to limit which packs are searched in
 * @param {string} [options.docType] - Document type, such as "loot" or "npc"
 * @param {boolean} [options.disabled=false] - Include packs disabled for compendium browser.
 * @returns {{pack: CompendiumCollection, index: object}|false} The index and pack containing it or undefined if no match is found
 */
export const findInCompendia = (searchTerm, { packs = [], type, docType, disabled = false } = {}) => {
  foundry.utils.logCompatibilityWarning("pf1.utils.findInCompendia() is deprecated with no replacement", {
    since: "PF1 v12",
    until: "PF1 v13",
  });

  if (packs?.length) packs = packs.flatMap((o) => game.packs.get(o) ?? []);
  else packs = game.packs.filter((o) => !type || o.metadata.type === type);
  if (!disabled) packs = packs.filter((o) => o.config?.pf1?.disabled !== true);

  searchTerm = searchTerm.toLocaleLowerCase();

  const collator = pf1.utils.i18n.searchCollator;

  for (const pack of packs) {
    if (!pack.fuzzyIndex) {
      const index = foundry.utils.deepClone([...pack.index]);
      const collator = pf1.utils.i18n.sortCollator;
      index.sort((a, b) => collator.compare(a.name, b.name));
      pack.fuzzyIndex = index;
    }
    let filteredIndex = pack.fuzzyIndex;
    if (docType) filteredIndex = filteredIndex.filter((e) => e.type === docType);

    const found = binarySearch(filteredIndex, searchTerm, (sp, it) => collator.compare(sp, it.name));
    if (found > -1) {
      const entry = pack.index.get(filteredIndex[found]._id);
      return { pack, index: entry };
    }
  }

  let searchMutations = uniquePermutations(searchTerm.split(/[, _-]/));
  if (searchMutations) searchMutations = searchMutations.map((o) => o.join(" "));
  else {
    // If array is too long, search for just a reversed version and one that pivots around commas/ semicolons
    searchMutations = [null];

    const terms1 = searchTerm.split(/[ _-]/);
    terms1.reverse();
    searchMutations.push(terms1.join(" "));

    const terms2 = searchTerm.split(/[,;] ?/);
    terms2.reverse();
    searchMutations.push(terms2.flatMap((o) => o.split(" ")).join(" "));
  }

  for (const pack of packs) {
    let filteredIndex = pack.fuzzyIndex;
    if (docType) filteredIndex = filteredIndex.filter((e) => e.type === docType);

    // Skip first mutation since it is already searched for manually before computing mutations
    for (let mut = 1; mut < searchMutations.length; mut++) {
      const found = binarySearch(filteredIndex, searchMutations[mut], (sp, it) => collator.compare(sp, it.name));
      if (found > -1) {
        const entry = pack.index.get(filteredIndex[found]._id);
        if (entry) return { pack, index: entry };
      }
    }
  }

  return false;
};

/**
 * Variant of enrichHTML()
 *
 * @see {@link pf1.ux.TextEditorPF1}
 * @deprecated - Use TextEditor with evaluate:false option instead. To be removed with PF1 v13.
 * @category Deprecated
 * @param {string} content
 * @param {object} options
 * @returns {Promise<string>}
 */
export async function enrichHTMLUnrolled(content, options = {}) {
  foundry.utils.logCompatibilityWarning(
    "pf1.utils.enrichHTMLUnrolled() is deprecated in favor of regular TextEditor with evaluate:false set in options.",
    {
      since: "PF1 v12",
      until: "PF1 v13",
    },
  );
  options.evaluate = false;
  return CONFIG.ux.TextEditor.enrichHTML(content, options);
}

/**
 * Resolve range formula to numeric value.
 *
 * @param {string} [formula] Range formula. Only used with "mi", "ft", "m", "km" and similar types.
 * @param {"natural" | "melee" | "touch" | "reach" | "close" | "medium" | "long" | "mi"} [type="ft"] Formula type
 * @param {object} [rollData] Roll data for evaluating the formula
 * @returns {number} Range in feet for the defined formula
 */
export const calculateRangeFormula = (formula, type = "ft", rollData = {}) => {
  switch (type) {
    case "natural":
      return rollData.traits?.reach?.natural?.melee ?? 0;
    case "melee":
    case "touch":
      return rollData.range?.melee ?? 0;
    case "reach":
      return rollData.range?.reach ?? 0;
    case "close":
      return RollPF.safeRollSync(pf1.config.spellRangeFormulas.close, rollData).total;
    case "medium":
      return RollPF.safeRollSync(pf1.config.spellRangeFormulas.medium, rollData).total;
    case "long":
      return RollPF.safeRollSync(pf1.config.spellRangeFormulas.long, rollData).total;
    case "mi":
      return RollPF.safeRollSync(formula, rollData).total * 5_280;
    case "m":
      return (RollPF.safeRollSync(formula, rollData).total / 1.5) * 5;
    case "km":
      return ((RollPF.safeRollSync(formula, rollData).total * 1_000) / 1.5) * 5;
    default:
      return RollPF.safeRollSync(formula, rollData).total;
  }
};

/**
 * Calculates range formula and converts it.
 *
 * Wrapper around {@link calculateRangeFormula} and {@link convertDistance}
 *
 * @example
 * Simple example
 * ```js
 * const [range,unit] = calculateRange("@level", "mi", { level:2 });
 * // => range:10560, unit:"ft"
 * ```
 *
 * @param {string} formula - Range formula
 * @param {string} type - Type fed to calculateRangeFormula
 * @param {object} rollData - Roll data fed to calculateRangeFormula
 * @returns {[range:number, unit:string]} - Range value and unit tuple
 */
export function calculateRange(formula, type = "ft", rollData = {}) {
  const value = calculateRangeFormula(formula, type, rollData);
  return convertDistance(value, "ft");
}

/**
 * Refreshes all actor data and re-renders sheets.
 *
 * @internal
 * @param {object} [options] - Additional options
 * @param {boolean} [options.renderOnly=false] - If false, actors are reset also.
 * @param {boolean} [options.renderForEveryone=false] - Deprecated. If true, other players are told to re-render, too.
 */
export function refreshActors({ renderOnly = false, renderForEveryone = false } = {}) {
  // Reset base actors
  if (!renderOnly) {
    for (const a of game.actors) a.reset();

    // Reset unlinked actors in all scenes
    for (const scene of game.scenes) {
      const actors = scene.tokens.filter((t) => t.actor && !t.isLinked).map((t) => t.actor);

      for (const a of actors) a.reset();
    }
  }

  // Render system sheets. Doesn't matter if this renders more than necessary
  pf1.utils.renderApplications({ systemOnly: true });
}

/**
 * Re-render all open applications. Optionally limiting to just the the system apps.
 *
 * @param {object} [options] - Additional options
 * @param {boolean} [options.systemOnly=false] - Render only system apps.
 * @param {boolean} [options.force] - Force render
 */
export async function renderApplications({ systemOnly = false, force } = {}) {
  const applications = [];
  for (const app of Object.values(ui.windows)) {
    if (systemOnly && !app.options.classes.includes("pf1")) continue;
    applications.push(app);
  }
  for (const app of foundry.applications.instances.values()) {
    if (systemOnly && !app.options.classes.includes("pf1")) continue;
    applications.push(app);
  }

  applications.sort((a, b) => a.position.zIndex - b.position.zIndex);

  for (const app of applications) {
    if (app.minimized) continue;
    app.render(force, { zIndex: app.position.zIndex });
  }

  console.debug("PF1 |", applications.length, "application(s) re-rendered");
}

/**
 * Refresh all actor, item and action sheets.
 *
 * @internal
 * @param {object} [options] Additional options
 * @param {boolean} [options.reset=true] Reset underlying document.
 * @param {boolean} [options.actor] Include actor sheets
 * @param {boolean} [options.item] Include item sheets
 * @param {boolean} [options.action] Include action sheets
 */
export function refreshSheets({ reset = true, actor = true, item = true, action = true } = {}) {
  for (const app of Object.values(ui.windows)) {
    if (
      (actor && app instanceof foundry.appv1.sheets.ActorSheet)
      || (item && app instanceof foundry.appv1.sheets.ItemSheet)
      || (action && app instanceof pf1.applications.component.ActionSheet)
    ) {
      if (reset && app.object instanceof Document) app.object.reset();
      app.render();
    }
  }
}

/**
 * Determines what ability modifier is appropriate for a given score.
 *
 * @example
 * ```js
 * pf1.utils.getAbilityModifier(15); // => 2
 * pf1.utils.getAbilityModifier(6, { damage: 1 }); // => -2
 * ```
 *
 * @param {number} [score] - The score to find the modifier for.
 * @param {object} [options={}] - Options for this function.
 * @param {number} [options.penalty=0] - A penalty value to take into account.
 * @param {number} [options.damage=0] - Ability score damage to take into account.
 * @returns {number} The modifier for the given score.
 */
export function getAbilityModifier(score, options = {}) {
  if (score === null) return 0;

  const penalty = Math.abs(options.penalty ?? 0);
  const damage = Math.abs(options.damage ?? 0);
  return Math.max(-5, Math.floor((score - 10) / 2) - Math.floor(penalty / 2) - Math.floor(damage / 2));
}

/**
 * Create throttling function.
 *
 * Returned function will execute after defined delay. Multiple calls will be discarded until the callback is executed and new timeout can start.
 *
 * @param {Function} callback - Callback function
 * @param {number} delay - Delay in milliseconds
 * @returns {Function}
 */
export function throttle(callback, delay) {
  let timeoutId = -1;
  return () => {
    if (timeoutId <= 0) {
      timeoutId = setTimeout(() => {
        timeoutId = -1;
        callback();
      }, delay);
    }
    return timeoutId;
  };
}

/**
 * Create limiting function
 *
 * The function is called immediately, unless it was recently called in which case the call is discarded until defined amount of time has passed.
 *
 * @param {Function} callback - Function to call
 * @param {number} ms - Milliseconds that must pass before the wrapped function can be called again.
 * @returns {Function} - Limited function
 */
export function limit(callback, ms = 100) {
  let lastCall = 0;
  return (...args) => {
    const t0 = performance.now();
    if (t0 - lastCall < ms) return;
    lastCall = t0;
    callback(...args);
  };
}

/**
 * Get iterator for all actors.
 *
 * @param {object} [options] - Options for which actors to fetch.
 * @param {Array<string>|null} [options.types] - Array of actor types to accept. Returns all if undefined.
 * @param {boolean} [options.base=true] - Return base actors (from game.actors).
 * @param {string | foundry.documents.Scene | null} [options.scene] - Specific scene. Sets `scenes` and `base` to false.
 * @param {boolean} [options.scenes=false] - All scenes.
 * @param {boolean} [options.linked=true] - Get linked actors from scenes.
 * @param {boolean} [options.unlinked=true] - Get unlinked actors from scenes.
 * @param {Array<string | foundry.documents.User>} [options.users=[game.user]] - Test specific users permission, either User instances or user IDs. Defaults to current user.
 * @param {string | number} [options.ownership=CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER] - What permission level (`CONST.DOCUMENT_OWNERSHIP_LEVELS`) to test user for, if user is defined.
 *
 * @yields {pf1.documents.ActorPF} - Relevant actors
 */
export function* getActors({
  base = true,
  types,
  scene,
  scenes = false,
  linked = true,
  unlinked = true,
  users = [game.user],
  ownership = CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
} = {}) {
  users = users.map((user) => (user instanceof User ? user : game.users.get(user)));

  const testUsers = (actor) =>
    users.length > 0 ? users.some((user) => actor.testUserPermission(user, ownership)) : true;

  if (base) {
    for (const actor of game.actors) {
      if (types && !types.includes(actor.type)) continue;
      if (!testUsers(actor)) continue;
      yield actor;
    }
  }

  let sceneList;
  if (scene) {
    if (scene instanceof Scene) sceneList = [scene];
    else sceneList = [game.scenes.get(scene)];
  }
  else if (scenes) {
    sceneList = [...game.scenes];
  }

  for (const scene of sceneList) {
    for (const token of scene.tokens) {
      const actor = token.actor;
      if (!actor) continue;

      if (types && !types.includes(actor.type)) continue;

      // Test at least one user has appropriate ownership
      if (!testUsers(actor)) continue;

      const isLinked = token.isLinked;
      // Yield linked only if such are desired and we didn't already return base actors
      if (isLinked && linked && !base) yield actor;
      // Yield unlinked only if desired
      else if (!isLinked && unlinked) yield actor;
    }
  }
}

/**
 * Parse alignment string and provide breakdown of it.
 *
 * Each alignment is either 0 or 1, except for neutral which can reach 2 for true neutral.
 *
 * @deprecated - Use {@link pf1.utils.Alignment.parse} instead. To be removed with PF1 v13.
 * @category Deprecated
 * @param {string} align - Alignment string.
 * @returns {{lawful:number, evil:number, chaotic:number, good:number, neutral:number}}
 * @since PF1 v10
 */
export function parseAlignment(align) {
  foundry.utils.logCompatibilityWarning(
    "You are accessing pf1.utils.parseAlignment, which is now namespaced under pf1.utils.Alignment.parse",
    {
      since: "PF1 v12",
      until: "PF1 v13",
    },
  );
  return pf1.utils.Alignment.parse(align);
}

/**
 * Limit precision.
 *
 * Reduces number of decimals but does not insist on those decimals to be there.
 *
 * @experimental
 * @param {number} number - Number to adjust
 * @param {number} [decimals] - Maximum number of decimals
 * @param {"floor" | "ceil" | "round"} [method] - Rounding method.
 * @returns {number} - Adjusted number
 */
export function limitPrecision(number, decimals = 2, method = "floor") {
  const mult = 10 ** decimals;
  return Math[method](number * mult) / mult;
}

/**
 * Tests if two items are in same sub-group.
 *
 * Generally categorizes items by subtype though spells are categorized by same spellcasting profile (if on actor) and level.
 *
 * @param {pf1.documents.ItemPF | object} item0 - First item to test
 * @param {pf1.documents.ItemPF | object} item1 - Second item to test
 * @returns {boolean} - Equivalency
 */
export function isItemSameSubGroup(item0, item1) {
  if (item0.type !== item1.type) return false;

  if (item0.type === "spell") {
    // Compare spellcasting entries only for documents with actor
    if (item0.actor && item0.system.profile !== item1.system.profile) return false;

    // Otherwise check level
    return item0.system.level === item1.system.level;
  }

  const i0subtype = item0.system.subType || CONFIG.Item.dataModels[item0.type].schema.getInitialValue().subType;

  if (i0subtype) {
    const i1subtype = item1.system.subType || CONFIG.Item.dataModels[item1.type].schema.getInitialValue().subType;
    return i0subtype === i1subtype;
  }

  return true;
}

/**
 * Clone value.
 *
 * Similar to `foundry.utils.deepClone()` but does not return references for DataModel instances.
 *
 * @remarks
 * - Documents are returned as references (unless source option is enabled)
 * - PIXI graphics are returned as references
 * - DataModels are extracted like objects with `parent` excluded
 * - Unsupported objects call .toObject() when present, otherwise as references
 *
 * @template T
 * @param {T} original - Original data
 * @param {object} [options] - Additional options
 * @param {boolean} [options.strict=false] - Throw an error if a reference would be returned.
 * @param {boolean} [options.source=false] - Return source data instead for supporting data.
 * @param {string[]} [options.skip] - Skip keys
 * @throws {Error} - With strict mode if reference would be returned.
 * @returns {T} - Cloned data
 */
export function deepClone(original, { strict = false, source = false, skip = [] } = {}) {
  return _deepClone(original, strict, source, skip);
}

/**
 * Faster deepClone() without destructuring.
 *
 * @hidden
 * @internal
 * @template T
 * @param {T} original - Original data
 * @param {boolean} strict - Strict mode
 * @param {boolean} source - Clone source data
 * @param {number} _depth - Recursion depth
 * @returns {T} - Cloned data
 */
function _deepClone(original, strict = false, source = false, _depth = 0) {
  if (_depth > 100) {
    throw new Error("Maximum depth exceeded. Be sure your object does not contain cyclical data structures.");
  }
  _depth++;

  // Simple types (null, undefined, number, string, bigint, function,...)
  if (typeof original !== "object" || original === null) return original;

  // Array
  // Does not clone injected extra data (e.g. array.foo = 5)
  if (Array.isArray(original)) return original.map((value) => _deepClone(value, strict, source, _depth));
  // Set
  if (original instanceof Set) return original.map((v) => _deepClone(v, strict, source, _depth));

  // Dates
  if (original instanceof Date) return new Date(original);

  // Return documents as is
  if (original instanceof foundry.abstract.Document) {
    if (source) return original.toObject();
    if (strict) throw new Error("Document instance encountered");
    return original;
  }

  if (original instanceof PIXI.DisplayObject) {
    if (strict) throw new Error("PIXI graphic encountered");
    return original;
  }

  // Unsupported advanced objects
  if (original instanceof foundry.abstract.DataModel) {
    if (source) return original.toObject();
    // Otherwise treat as regular object
  }
  else if (original.constructor && original.constructor !== Object) {
    if (typeof original.toObject === "function") return original.toObject();
    else if (typeof original.toJSON === "function") return original.toJSON();
    if (strict) throw new Error(`Unsupported advanced object: ${original.constructor.name}`);
    return original;
  }

  // DataModels and other plain objects
  const clone = {};
  for (const [key, data] of Object.entries(original)) {
    if (key.startsWith("_")) continue;
    clone[key] = _deepClone(data, strict, source, _depth);
  }

  return clone;
}

let _lastYield = performance.now();
/**
 * Yield to browser to allow UI to remain responsive.
 *
 * MUST be awaited or this has no meaningful effect.
 *
 * @returns {Promise<void>}
 */
export async function yieldRender() {
  const now = performance.now();
  if (now - _lastYield < YIELD_FREQUENCY) return;
  _lastYield = now;

  if (globalThis.scheduler?.yield) {
    return scheduler.yield();
  }
  else {
    // Fallback for Safari
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
}

/**
 * Sleep for a time.
 *
 * MUST be awaited or this has no effect.
 *
 * @param {number} ms - Milliseconds
 * @returns {Promise<void>}
 */
export async function sleep(ms = 0) {
  return new Promise((resolve) => setTimeout(() => resolve(), ms));
}

/**
 * Get full potential skill list
 *
 * @param {pf1.documents.ActorPF} [actor] - For specific actor
 */
export function getSkills(actor) {
  const choices = {};

  if (actor) {
    for (const skl of actor.itemTypes.skill) {
      const id = skl.system.fullIdentifier;
      choices[id] = {
        id,
        label: skl.name,
        fullName: skl.system.fullName,
        actor: true,
      };
    }
  }

  for (const [key, info] of Object.entries(pf1.utils.packs.skills)) {
    choices[key] ??= {
      ...info,
      id: key,
      disabled: info.extra,
      actor: false,
    };
  }

  for (const [grouping, group] of Object.entries(pf1.config.auxSkills)) {
    for (const [id, label] of Object.entries(group)) {
      const fullId = `${grouping}.${id}`;
      choices[fullId] ??= {
        label,
        fullName: `${choices[grouping]?.label || grouping} (${label})`,
        extra: true,
        actor: false,
      };
    }
  }

  return choices;
}
