import { ItemSelector } from "@app/item-selector.mjs";
import { ActorSelector } from "@app/actor-selector.mjs";
import { TokenSelector } from "@root/applications/token-selector.mjs";

/** @import { GetActorOptions, GetItemOptions, GetTargetOptions } from "./dialog"; */

/**
 * Choose actor from list.
 *
 * This is simplified interface to {@link pf1.applications.ActorSelector}
 *
 * @param {GetActorOptions} options - Selection options
 * @returns {Promise<pf1.documents.ActorPF | string | null>} - Actor or null if cancelled.
 */
export async function getActor(options) {
  options.document ??= true;

  return ActorSelector.wait(options);
}

/**
 * Choose targets from list.
 *
 * This is simplified interface to {@link pf1.applications.TokenSelector}
 *
 * @param {GetTargetOptions} options - Selection options
 * @param {Array<string>} [ignoreDisp] - Dispositions to ignore. By default secret disposition is ignored.
 * @returns {Promise<pf1.documents.TokenDocumentPF | pf1.documents.TokenDocumentPF[] | string | string[] | null>} - Target or null if cancelled.
 */
export async function getToken(options, ignoreDisp = [CONST.TOKEN_DISPOSITIONS.SECRET]) {
  options.document ??= true;
  // If not present we rely on the first controlled token
  options.sourceToken ??= canvas.tokens.controlled[0]?.document;

  // Disposition filter function. Depending on the selected actor (if any)
  if (!options.filter && options.sourceToken) {
    options.filter = (source, target, disposition) => {
      const sourceDisp = source.disposition;

      if (ignoreDisp?.includes(sourceDisp)) return false;

      return target.disposition === pf1.applications.TokenSelector.getRelativeDisposition(sourceDisp, disposition);
    };
  }

  return TokenSelector.wait(options);
}

/**
 * Choose item from actor.
 *
 * This is simplified interface to {@link pf1.applications.ItemSelector}
 *
 * @param {GetItemOptions} options - Options
 * @returns {Promise<pf1.documents.ItemPF | string | null | false>} - Chosen item, null if cancelled, or false if none option was used.
 */
export async function getItem(options = {}) {
  options.document ??= true;

  if (!options.type && !options.subType && !options.filterFunc && !options.items)
    throw new Error("Insufficient filter rules provided.");

  options.filterFunc ||= (item) => {
    return (!options.type || item.type === options.type) && (!options.subType || item.subType === options.subType);
  };

  if (!options.window) options.window = {};

  // Provide nice basic title
  if (!options.window.title && !options.filterFunc && options.type) {
    options.window.title = _loc("PF1.SelectSpecific", {
      specifier: options.subType
        ? pf1.config[`${options.type}Types`]?.[options.subType]
        : _loc(CONFIG.Item.typeLabels[options.type]),
    });
  }

  return ItemSelector.wait(options);
}

/**
 * Query for a number from current user.
 *
 * @example
 * ```js
 * const num = await pf1.utils.dialog.getNumber({
 *   placeholder: "NaN",
 *   hint: "Amazing",
 *   label: "Gimme a number",
 * });
 * ```
 *
 * @param {object} [options={}] Additional options
 * @param {number} [options.min=null] Minimum value
 * @param {number} [options.max=null] Maximum value
 * @param {number} [options.step] Value stepping
 * @param {string} [options.title] Dialog title
 * @param {string} [options.label] A label preceding the number input.
 * @param {string} [options.hint] A hint displayed under the input.
 * @param {number} [options.initial] Initial value
 * @param {string} [options.placeholder] Placeholder value or description.
 * @param {string[]} [options.classes=[]] CSS classes to add.
 * @param {Function} [options.render] Render callback. Passed onto DialogV2.
 * @param {object} [options.dialog={}] Additional dialog options. Merged with the other DialogV2 options.
 * @returns {Promise<number | null>} Provided value or null if dialog was cancelled.
 */
export async function getNumber({
  title,
  label,
  hint,
  initial,
  placeholder,
  min,
  max,
  step,
  classes = [],
  render: renderCallback,
  dialog: dialogOptions = {},
} = {}) {
  const templateData = { value: initial, min, max, step, placeholder, label, hint };
  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/pf1-next/templates/apps/get-number.hbs",
    templateData,
  );

  const options = {
    window: {
      title: title || _loc("PF1.Application.GetNumber.Title"),
      icon: "fa-solid fa-hashtag",
    },
    classes: ["pf1", "get-number", ...classes],
    content,
    position: {
      width: 260,
    },
    buttons: [
      {
        icon: "fa-solid fa-check",
        label: "PF1.Application.GetNumber.Confirm",
        action: "confirm",
        default: true,
        callback: (event, button) => button.form.querySelector("input[name='number']").valueAsNumber,
      },
    ],
    render: (event, app) => {
      // Select contents of the number input
      // BUG: Does autofocus not work?
      app.element.querySelector("form input[name='number']").select();

      renderCallback?.(event, app);
    },
    close: () => NaN,
  };

  return foundry.applications.api.DialogV2.wait(foundry.utils.mergeObject(options, dialogOptions));
}
