// IIFE is used here to eliminate residual scaffolding.

/*
 * Patch the `fromData` method used by Foundry to allow rolls from builds with a renamed roll class
 * to still be created from JSON for tooltips etc.
 * Introduced in v0.81.1 for Foundry v9.269
 * RollPF2 added with PF1 v11.1 for Foundry v12.331
 */
(function patchRollFromData() {
  const origFunc = Roll.fromData;
  Roll.fromData = function (data, ...args) {
    if (["RollPF$1", "RollPF2"].includes(data.class)) data.class = "RollPF";
    return origFunc.call(this, data, ...args);
  };
})();

/**
 * Patch ImagePopout image share handling function to respect identified status of items
 *
 * Synchronized with Foundry VTT v12.331
 *
 * HACK: This breaks Foundry API by turning it into async function, but since this is a socket handler, that should not matter.
 *
 * @see https://github.com/foundryvtt/foundryvtt/issues/8953
 */
(function patchShareImage() {
  const original_handleShareImage = foundry.applications.apps.ImagePopout._handleShareImage;
  foundry.applications.apps.ImagePopout._handleShareImage = async function ({
    image,
    title,
    caption,
    uuid,
    showTitle,
  } = {}) {
    const doc = await fromUuid(uuid);
    if (doc instanceof Item) {
      title = doc.name;
    }

    return original_handleShareImage.call(this, { image, title, caption, uuid, showTitle });
  };
})();

/**
 * Stop releasing modifiers on HTMLButtonElement.
 *
 * Check again on proper support of popouts. How blur is handled will have to be reevaluated
 *
 * Without this {@link pf1.utils.internal.getSkipActionPrompt()} does not work with buttons.
 *
 * Introduced Foundry VTT v10.291
 * Still needed with v13.350
 */
(function patchKeyboardManager() {
  foundry.helpers.interaction.KeyboardManager.prototype._onFocusIn = function (event) {
    const formElements = [HTMLInputElement, HTMLSelectElement, HTMLTextAreaElement, HTMLOptionElement];

    if (event.target.isContentEditable || formElements.some((cls) => event.target instanceof cls)) {
      this.releaseKeys();
    }
  };
})();
