Hooks.once("init", function patchCore() {
  /*
  * Patch the `fromData` method used by Foundry to allow rolls from builds with a renamed roll class
  * to still be created from JSON for tooltips etc.
  * Introduced in v0.81.1 for Foundry v9.269
  * RollPF2 added with PF1 v11.1 for Foundry v12.331
  */
  const original_fromData = Roll.fromData;
  Roll.fromData = function (data, ...args) {
    if (["RollPF$1", "RollPF2"].includes(data.class)) data.class = "RollPF";

    return original_fromData.call(this, data, ...args);
  };

  /**
   * Patch ImagePopout image share handling function to respect identified status of items
   *
   * HACK: This breaks Foundry API by turning it into async function, but since this is a socket handler, that should not matter.
   *
   * @see https://github.com/foundryvtt/foundryvtt/issues/8953
   *
   * Synced with Foundry VTT v14.365
   */
  const original_handleShareImage = foundry.applications.apps.ImagePopout._handleShareImage;
  foundry.applications.apps.ImagePopout._handleShareImage = async function _handleShareImagePF1NameLeakProtector(options = {}) {
    if (options.uuid) {
      const doc = await fromUuid(options.uuid);
      if (doc instanceof Item) {
        options.title = doc.name;
      }
    }

    return original_handleShareImage.call(this, options);
  };
});
