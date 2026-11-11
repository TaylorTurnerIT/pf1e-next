/**
 * @internal
 * @typedef {foundry.dice.terms.RollTerm | FormulaPart} AnyTerm
 */

/**
 * Removes flairs from a formula.
 *
 * @param {string} formula Formula
 * @returns {string} Stripped formula
 */
export const unflair = (formula) => formula.replaceAll(/\[[^\]]*]/g, "");

/**
 * Verifies if the formula represents a number
 *
 * @param {string | number} formula
 * @returns {boolean} - Represents a number
 */
export const isNumberFormula = (formula) => Number.isFinite(Number(formula));

/**
 * Combine formula with flair.
 *
 * @experimental
 * @internal
 * @param {string | number} [formula]
 * @param {string} [flavor]
 * @returns {string}
 */
export function combineFlavor(formula, flavor) {
  if (!formula && formula !== 0) return formula;

  if (!isNumberFormula(formula)) {
    formula = `(${formula})`;
  }

  return flavor ? `${formula}[${safeFlair(flavor)}]` : String(formula);
}

/**
 * Ensures a flair is safe and does not escape its bounds.
 *
 * @see {@link replacements}
 *
 * @experimental
 * @param {string} flair - Original flair text
 * @returns {string} - Safe flair text
 */
export const safeFlair = (flair) => {
  for (const [orig, repl] of pf1.utils.formula.replacements) {
    flair = flair.replace(orig, repl);
  }
  return flair;
};

/**
 * Replacements for {@link safeFlair}
 *
 * @experimental
 */
export const replacements = /** @type {const} */ ([
  ["[", "("],
  ["]", ")"],
]);

/**
 * Compress basic math and space in produced formula.
 *
 * @param {string} formula - Formula to compress
 * @returns {string} - Compressed formula
 */
export const compress = (formula) =>
  formula
    .replaceAll(/\s+/g, "") // remove whitespaces
    .replaceAll("+-", "-") // + -n = -n
    .replaceAll("--", "+") // - -n = +n
    .replaceAll("-+", "-") // - +n = -n
    .replaceAll(/\+\++/g, "+"); // + +n = +n

/**
 * @param {AnyTerm} t - Term to test
 * @returns {boolean} - Is deemed simple.
 */
const isSimpleTerm = (t) => t instanceof foundry.dice.terms.NumericTerm || t?.simple || false;

/**
 * Formula Part
 *
 * Container for one or more terms
 *
 * @hidden
 * @internal
 * @hideconstructor
 */
class FormulaPart {
  /** @type {AnyChunk[]} */
  terms = [];
  simple = false;

  constructor(terms = [], simple = false, evaluate = true) {
    this.terms = terms.filter((t) => !!t);
    this.simple = simple;

    if (evaluate) this.evaluate();
  }

  get isDeterministic() {
    return this.terms.every((t) => t.isDeterministic);
  }

  #formula;
  get formula() {
    if (this.#formula) return this.#formula;

    const f = this.terms
      .map((t) => {
        if (t.isDeterministic) return String(t.total);
        else if (t instanceof foundry.dice.terms.FunctionTerm) return String(t.simplify || t.expression);
        // Dice eat up prefix parentheticals in v12
        else if (
          t instanceof foundry.dice.terms.Die
          && t._number instanceof Roll
          && t._number.terms.length === 1
          && t._number.terms[0] instanceof foundry.dice.terms.ParentheticalTerm
        ) {
          // Simplify prefix parenthetical part of (X)dY
          const formula = t._number.terms[0].roll.formula;
          const iformula = simplify(formula);
          t._number = new Roll.defaultImplementation(iformula).evaluateSync({ maximize: true });
          return t.formula;
        }
        else {
          return t.formula;
        }
      })
      .join("");

    const roll = new Roll.defaultImplementation(f);
    if (roll.isDeterministic) this.#formula = roll.evaluateSync({ minimize: true }).total.toString();
    else this.#formula = f;

    return this.#formula;
  }

  _total;

  evaluate() {
    const roll = new Roll.defaultImplementation(this.formula).evaluateSync({ minimize: true });
    this._total = roll.total;
  }

  get total() {
    if (this._total === undefined) {
      console.error("Must be evaluated first!", this);
      throw new Error("Must be evaluated first!");
    }
    return this._total;
  }
}

/**
 * Combine ["-", term] into single {@link FormulaPart}
 *
 * @param {AnyTerm[]} terms - Terms to handle
 * @returns {Array<AnyTerm>} - New terms
 */
function negativeTerms(terms) {
  const nterms = [];
  while (terms.length > 0) {
    const term = terms.shift();
    if (term instanceof foundry.dice.terms.OperatorTerm && term.operator === "-") {
      // Add preceding + if operators are fully consumed
      if (!(nterms.at(-1) instanceof foundry.dice.terms.OperatorTerm)) {
        const nt = new foundry.dice.terms.OperatorTerm({ operator: "+" });
        nt._evaluated = true;
        nterms.push(nt);
      }
      nterms.push(new FormulaPart([term, terms.shift()], true));
    }
    else nterms.push(term);
  }
  return nterms;
}

/**
 * Combine string terms with adjacent terms
 *
 * @param {AnyTerm[]} terms - Terms to handle
 * @returns {Array<AnyTerm>} - Reduced terms
 */
function stringTerms(terms) {
  const nterms = [];
  while (terms.length > 0) {
    const term = terms.shift();
    if (term instanceof foundry.dice.terms.StringTerm) {
      // Partial dice terms combine left
      if (/^d\d/.test(term.expression)) {
        nterms.push(new FormulaPart([nterms.pop(), term]));
      }
      // Rest combine right
      else {
        nterms.push(new FormulaPart([term, terms.shift()]));
      }
    }
    else nterms.push(term);
  }
  return nterms;
}

/**
 * Combine [term, operator, term] cases into singular {@link FormulaPart}
 *
 * @param {AnyTerm[]} terms - Terms to combine
 * @param {string[]} operators - Operators to look for
 * @param {boolean} simpleOnly - Only combine simple terms
 * @returns {AnyTerm[]} - Product
 */
function triTermOps(terms, operators, simpleOnly = false) {
  const eterms = [];
  while (terms.length > 0) {
    const term = terms.shift();
    if (term instanceof foundry.dice.terms.OperatorTerm && operators.includes(term.operator)) {
      // Only combine simple terms
      if (simpleOnly && !(isSimpleTerm(eterms.at(-1)) && isSimpleTerm(terms[0]))) {
        // Fall through
      }
      // Combine all
      else {
        const left = eterms.pop(),
          right = terms.shift();
        eterms.push(new FormulaPart([left, term, right], isSimpleTerm(left) && isSimpleTerm(right)));
        continue;
      }
    }
    eterms.push(term);
  }

  return eterms;
}

/**
 * Replace 0dX with 0
 *
 * Alters terms in-place.
 *
 * @param {foundry.dice.terms.RollTerm[]} terms - Term array
 * @returns {foundry.dice.terms.RollTerm[]} - Same term array as it was given.
 */
function replaceZeroDice(terms) {
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    if (term instanceof foundry.dice.terms.Die && term.number === 0) {
      terms.splice(i, 1, foundry.dice.terms.RollTerm.fromData({ number: 0, class: "NumericTerm", _evaluated: true }));
    }
  }

  return terms;
}

/**
 * Simplifies formula to very basic level.
 *
 * @param {string} formula - Formula
 * @param {object} [rollData={}] - Roll data
 * @param {object} [options] - Additional options
 * @param {boolean} [options.strict] - Attempt to return something even slightly valid even with bad formulas
 * @throws {Error} - On invalid formula
 * @returns {string} - Simpler formula
 */
export function simplify(formula, rollData = {}, { strict = true } = {}) {
  formula = compress(Roll.replaceFormulaData(unflair(formula), rollData, { missing: 0 }));

  // Produce nicer formula
  formula = Roll.defaultImplementation
    .parse(formula)
    .map((t) => {
      if (t instanceof foundry.dice.terms.ParentheticalTerm) {
        if (t.isDeterministic) {
          // Parenthetical term doesn't have separate evaluate calls yet
          t.evaluate({ minimize: true });
          return String(t.total);
        }
        else {
          const iformula = simplify(t.roll.formula);
          const isSingleTerm = Roll.defaultImplementation.parse(iformula).length === 1;
          if (isSingleTerm) return iformula;
          else return `(${iformula})`;
        }
      }
      return t.formula;
    })
    .join("");

  const roll = new Roll.defaultImplementation(formula);

  // Evaluate
  try {
    roll.evaluateSync({ minimize: true });
  }
  catch (err) {
    if (strict) throw err;
    else return compress(formula);
  }

  // Old evaluation, fails with parenthetical terms followed by d6 or the like
  // terms.forEach((term) => term.evaluateSync({ minimize: true }));
  let terms = replaceZeroDice(roll.terms);

  // Negatives (combine - with the following term)
  terms = negativeTerms(terms);

  // PEMDAS
  // Foundry doesn't support juxtaposition so it's not handled here

  // Exponents
  terms = triTermOps(terms, ["**"]);
  // Multiply/Divide
  terms = triTermOps(terms, ["/", "*"]);
  // Conditionals
  terms = triTermOps(terms, ["==", "===", ">", ">=", "<", "<=", "!=", "!=="]);
  // Plus/Minus
  terms = triTermOps(terms, ["+", "-"], true);
  // String terms
  terms = stringTerms(terms);

  // Make final pass
  const final = new FormulaPart(terms, undefined, false);

  return final.formula.replaceAll(/ \+ 0\b/g, "");
}

/**
 * Get action's damage formula.
 *
 * @internal
 * @param {pf1.models.components.Action} action - Action
 * @param {object} [options] - Additional options
 * @param {boolean} [options.simplify] - Simplify and compress the resulting formula before returning.
 * @param {boolean} [options.strict] - Strict option to pass to {@link pf1.utils.formula.simplify simplify}.
 * @returns {string} - Damage string
 */
export function actionDamage(action, { simplify = true, strict = true } = {}) {
  const actor = action.actor,
    item = action.item,
    actorData = actor?.system;

  const parts = [];

  const lazy = {
    get rollData() {
      this._cache ??= action.getRollData();
      return this._cache;
    },
  };

  const handleFormula = (formula, change) => {
    try {
      switch (typeof formula) {
        case "string": {
          // Ensure @item.level and similar gets parsed correctly
          const rd = formula.includes("@") ? (change?.parent?.getRollData() ?? lazy.rollData) : {};
          // intentionally matching "0" and ""
          if (formula != 0) {
            const newformula = pf1.utils.formula.simplify(formula, rd, { strict });
            if (newformula != 0) parts.push(newformula);
          }
          break;
        }
        case "number":
          // intentionally matching "0" and ""
          if (formula != 0) parts.push(String(formula));
          break;
      }
    }
    catch (err) {
      console.error(`Action damage formula parsing error with "${formula}"`, err, "\n", { action, change });
      parts.push("NaN");
    }
  };

  const handleParts = (parts) => {
    for (const { formula } of parts) handleFormula(formula);
  };

  // Normal damage parts
  handleParts(action.damage.parts);

  const isNatural = action.item.subType === "natural";

  // Include ability score only if the string isn't too long yet
  const dmgAbl = action.ability.damage;
  if (dmgAbl) {
    const ablMax = action.ability?.max ?? Infinity;
    const dmgAblBaseMod = Math.min(actorData?.abilities?.[dmgAbl]?.mod ?? 0, ablMax);
    let held = action.held || item?.system.held || "1h";
    if (held === "oh" && this.actor?.changeFlags.has("doubleSlice")) held = "1h";
    let ablDmgMult
      = action.ability.damageMult ?? (isNatural ? undefined : pf1.config.abilityDamageHeldMultipliers[held]) ?? 1;
    if (isNatural && !(action.naturalAttack?.primary ?? true)) {
      ablDmgMult = action.naturalAttack?.secondary?.damageMult ?? 0.5;
    }

    const dmgAblMod = dmgAblBaseMod >= 0 ? Math.floor(dmgAblBaseMod * ablDmgMult) : dmgAblBaseMod;
    if (dmgAblMod !== 0) parts.push(dmgAblMod);
  }

  // Include damage parts that don't happen on crits
  handleParts(action.damage.nonCritParts);

  // Include general sources. Item enhancement bonus is among these.
  for (const s of action.allDamageSources) handleFormula(s.formula, s);

  // Something probably went wrong
  // Early exit from invalid formulas
  if (parts.length === 0 || parts.includes("NaN")) {
    console.warn("Action damage resulted in invalid formula:", parts.join(" + "), action);
    return "NaN";
  }

  const semiFinal = pf1.utils.formula.compress(parts.join("+"));
  if (!simplify) return semiFinal;

  // Simplification turns 1d12+1d8+6-8+3-2 into 1d12+1d8-1
  try {
    const rollData = semiFinal.includes("@") ? lazy.rollData : undefined;
    const final = pf1.utils.formula.simplify(semiFinal, rollData, { strict });
    return pf1.utils.formula.compress(final);
  }
  catch (err) {
    console.error("Invalid action damage formula:", parts.join(" + "), action, err);
    return "NaN";
  }
}
