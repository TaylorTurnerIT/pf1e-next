/**
 * Extension of `TextEditor` to support unevaluated rolls in pleasant inline roll style.
 *
 * Should be used via `foundry.applications.ux.TextEditor.implementation` or `CONFIG.ux.TextEditor`
 *
 * Extends `CONFIG.ux.TextEditor`
 *
 * @example
 * ```js
 * foundry.applications.ux.TextEditor.implementation.enrichHTML(text, {evaluate:false})
 * ```
 *
 * @hideconstructor
 */
export class TextEditorPF1 extends CONFIG.ux.TextEditor {
  /**
   * Override to support unrolled enrichment.
   *
   * @override
   * @hidden
   * @param {RegExpMatchArray} match - RegExp match
   * @param {object} rollData - Roll data
   * @param {EnrichmentOptions} options - Parser options
   * @returns {HTMLElement}
   */
  static async _createInlineRoll(match, rollData, options) {
    let [command, formula, closing, label] = match.slice(1, 5);

    // Return to normal handling under certain conditions
    if (options.evaluate !== false || options.roll === false || command) {
      return super._createInlineRoll(match, rollData, options);
    }

    // Handle the possibility of the roll formula ending with a closing bracket
    if (closing.length === 3) formula += "]";

    const rollCls = Roll.defaultImplementation;

    // Extract components of the matched command
    const resolvedFormula = rollCls.replaceFormulaData(formula.trim() || "0", rollData || {});

    let pLabel;
    if (!label) {
      /** @type {pf1.dice.RollPF} */
      const roll = new rollCls(resolvedFormula);
      if (roll.isDeterministic) {
        roll.evaluateSync();
        pLabel = String(roll.total);
      }
      else {
        pLabel = pf1.utils.formula.simplify(resolvedFormula);
      }
    }

    // Construct the roll element
    const a = document.createElement("a");
    a.classList.add("inline-preroll", "inline-formula");
    a.dataset.formula = resolvedFormula;
    a.dataset.tooltip = formula;
    a.innerHTML = `<i class="fa-solid fa-dice-d20"></i> ${label || pLabel || resolvedFormula}`;

    return a;
  }

  /**
   * Override to support secondary ::label
   *
   * Only used by Noon's macros, so supporting this is a bit questionable.
   *
   * @override
   * @hidden
   * @param {RegExpMatchArray} match - RegExp match
   * @param {EnrichmentOptions} options - Enricher options
   */
  static async _createContentLink(match, options) {
    const a = await super._createContentLink(match, options);

    const name = match[4];
    if (name?.indexOf("::") > -1) {
      foundry.utils.logCompatibilityWarning(
        "Content link label override with double colon (::) is deprecated with no replacement.",
        {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
          once: true,
        },
      );

      const args = name.split("::"),
        label = args.pop();

      if (args.length > 0) {
        for (const arg of args) {
          let [key, value] = arg.split(/(?<!\\):/);
          if (!(key && value)) {
            value = key;
            key = "extra";
          }
          switch (key) {
            case "icon":
              a.firstChild.className = "fa-solid fa-" + value;
              break;
            case "class":
              a.classList.add(...value.split(" "));
              break;
            default:
              a.setAttribute("data-" + key, value);
          }
        }
        a.lastChild.textContent = label;
      }
    }

    return a;
  }
}
