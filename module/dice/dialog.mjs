/**
 * Render a dialog for the user to enter additional bonuses, set a static roll result, or take 10/20.
 *
 * @param {PromptOptions} [options] - Additional options determining what options to show in the dialog
 * @param {object} [context]
 * @returns {Promise<PromptFormData | null>} - A promise that resolves when the dialog is closed, representing dialog data, or null if cancelled.
 */
import * as PF1CONST from "../const.mjs";

export async function prompt(options = {}, context = {}) {
  const { speaker, flavor = "" } = options;

  const hasDC = Number.isFinite(options.dc);
  const visibleDC = game.user.isGM || !hasDC || !game.settings.get(PF1CONST.SYSTEM_ID, "obscureSaveDCs");

  let title = options.title || (speaker?.alias ? `${speaker.alias}: ${flavor}` : flavor);
  // Display DC, if allowed
  if (hasDC && visibleDC) title += ` (${_loc("PF1.DC.Threshold", { threshold: options.dc })})`;

  options.classes ??= [];

  const messageMode = options.messageMode || game.settings.get("core", "messageMode");
  const template = options.template || "systems/pf1-next/templates/chat/roll-dialog.hbs";

  options.staticRoll ??= null;

  // Checking for null or undefined values but accepting 0
  options.isStatic = !!options.staticRoll || Number.isNumeric(options.staticRoll);

  const d20 = options.isStatic ? options.staticRoll : options.rollTermFormula;

  const action = options.action;

  const templateData = {
    check: true,
    messageMode,
    // TODO: Move this standard roll obfuscation to dialog handling
    d20: d20 === pf1.dice.D20RollPF.STANDARD_ROLL ? "" : d20, // Do not show standard roll in the input field
    bonus: options.bonus,
    dc: options.dc,
    visibleDC,
    noDC: options.noDC === true,
    action,
    actions: options.actions,
    choices: {
      messageModes: { ...CONFIG.ChatMessage.modes },
    },
  };

  // Disable IC as message mode choice
  delete templateData.choices.messageModes.ic;

  if (options.compendium?.entry) {
    templateData.compendium = { uuid: options.compendium.entry };
  }

  const subjectIds = Object.entries(options.subject ?? {}).map(([type, id]) => `${type}-${id}`);

  const content = await foundry.applications.handlebars.renderTemplate(template, templateData);

  const dialogData = {
    id: "d20roll-prompt-{id}-" + subjectIds.join("-"),
    classes: ["pf1", "roll-prompt", ...subjectIds, ...options.classes],
    window: {
      title,
      icon: "fa-solid fa-dice-d20",
    },
    position: { width: 420 },
    content,
    actions: {
      journal: _onOpenJournal,
    },
    buttons: [
      {
        action: "normal",
        icon: "fa-solid fa-dice-d20",
        label: _loc("PF1.Normal"),
        callback: (event, button) => _getFormData(button.form),
        type: "submit",
      },
      {
        action: "take10",
        label: _loc("PF1.TakeX", { number: pf1.dice.D20RollPF.STATIC_ROLL.TEN }),
        callback: (event, button) => _getFormData(button.form, pf1.dice.D20RollPF.STATIC_ROLL.TEN),
        type: "button",
      },
      {
        action: "take20",
        label: _loc("PF1.TakeX", { number: pf1.dice.D20RollPF.STATIC_ROLL.TWENTY }),
        callback: (event, button) => _getFormData(button.form, pf1.dice.D20RollPF.STATIC_ROLL.TWENTY),
        type: "button",
      },
    ],
    render: (/** @type {PointerEvent} */ event, /** @type {foundry.applications.api.DialogV2} */ app) => {
      const html = app.element;

      // If the selected action has a base DC, set it as the placeholder for the DC input
      const dcEl = html.querySelector("input[name='dc']");
      if (dcEl) {
        const actionEl = html.querySelector("select[name='action']");
        if (actionEl) {
        // If action was given, set the DC to the action's base DC
          if (action) {
            _changeActionPlaceholder(actionEl, dcEl, options.actions, options.data);
          }

          // We listen to every change so we can adjust the DC placeholder
          actionEl.addEventListener("change", (_event) =>
            _changeActionPlaceholder(actionEl, dcEl, options.actions, options.data),
          );

          dcEl.addEventListener("change", (ev) => _validateDCFormula(app, ev));
        }
      }

      if (typeof options.onRender === "function") {
        options.onRender(app, event);
      }
    },
    close: () => null,
    subject: options.subject,
    rollOptions: options,
    rollContext: context,
  };

  if (options.dialogOptions) {
    foundry.utils.mergeObject(dialogData, options.dialogOptions);
  }

  return foundry.applications.api.DialogV2.wait(dialogData);
}

/**
 * Converts form element to object
 *
 * @private
 * @param {HTMLFormElement} html
 * @param {string} [d20] - d20 override
 * @returns {object} - Expanded form data
 */
function _getFormData(html, d20) {
  const formData = foundry.utils.expandObject(new foundry.applications.ux.FormDataExtended(html).object);
  if (d20) formData.d20 = d20;
  return formData;
}

/**
 * Open a journal entry by the given UUID.
 *
 * @private
 * @param {PointerEvent} event - Trigger event.
 * @param {HTMLElement} target - Trigger element.
 */
function _onOpenJournal(event, target) {
  pf1.utils.openJournal(target.dataset.uuid);
}

/**
 * Update the placeholder for the DC field.
 *
 * @private
 * @param {HTMLSelectElement} actionElement - The select element for the action.
 * @param {HTMLInputElement} dcElement - The input element for the DC.
 * @param {PromptOptions["actions"]} actions - The actions from where to get the action.
 * @param rollData
 */
const _changeActionPlaceholder = (actionElement, dcElement, actions, rollData) => {
  const action = actions?.find((action) => action.selectId === actionElement.value);
  const dcEval = action?.evaluateDC(rollData);
  dcElement.placeholder = dcEval?.total ?? _loc("PF1.NonApplicable");
  dcElement.dataset.tooltip = action?.baseDC ?? "";
};

/**
 * Sets the buttons as enabled or disabled.
 *
 * @param {foundry.applications.api.DialogV2} app - Associated app.
 * @param {boolean} enabled - Wheter to enable or disable the buttons.
 */
const _toggleButtons = (app, enabled) => {
  for (const button of app.element.querySelectorAll("footer button")) {
    button.disabled = !enabled;
  }
};

/**
 * Validate the DC formula and disable/enable the buttons.
 *
 * @param {foundry.applications.api.DialogV2} app - Associated app.
 * @param {PointerEvent} ev - The trigger event.
 */
const _validateDCFormula = (app, ev) => {
  /** @type {HTMLInputElement} */
  const dcEl = ev.target;
  const formula = dcEl.value;
  if (formula) {
    const dcRoll = pf1.dice.RollPF.safeRollSync(formula, {}, undefined, undefined, { minimize: true });
    if (dcRoll.err) {
      dcEl.setCustomValidity(dcRoll.err.message);
      dcEl.reportValidity();
      console.error("Invalid DC formula:", formula, "\n", dcRoll.err);
      _toggleButtons(app, false);
      return;
    }
  }
  // Clear any validation errors
  dcEl.setCustomValidity("");
  _toggleButtons(app, true);
};
