/**
 * String Term override to support booleans as numbers
 *
 * Should be obsoleted by: https://github.com/foundryvtt/foundryvtt/issues/12139
 *
 * @internal
 */
export class StringTermPF extends foundry.dice.terms.StringTerm {
  // biome-ignore lint/correctness/noUnreachableSuper: hack
  constructor({ term, options } = {}) {
    if (["true", "false"].includes(term))
      // biome-ignore lint/correctness/noConstructorReturn: hack
      return new foundry.dice.terms.NumericTerm({ number: term === "true" ? 1 : 0, options });

    super({ term, options });
  }
}
