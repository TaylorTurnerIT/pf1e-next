/**
 * Custom variant of `foundry.helpers.Localization.localizeDataModel()` to use regular i18n keys instead of Foundry's special format.
 *
 * @param {foundry.abstract.DataModel} model - model.schema
 */
function localizeDataModel(model) {
  function localizeField(_v, _options) {
    // Localize field
    if (this.label) this.label = game.i18n.localize(this.label);
    if (this.hint) this.hint = game.i18n.localize(this.hint);
    if (this.placeholder) this.placeholder = game.i18n.localize(this.placeholder);

    // Special handling for options.choices since boolean doesn't support it but still records them in options.
    const choices = this.choices ?? this.options.choices;
    if (choices) {
      if (Array.isArray(choices)) {
        if (typeof choices[0] !== "string") {
          for (const entry of choices) {
            entry.label = game.i18n.localize(entry.label);
            // TODO: Group?
          }
        }
      }
      else if (typeof choices === "object") {
        for (const [key, value] of Object.entries(choices)) {
          choices[key] = game.i18n.localize(value);
        }
      }
      // Can't do anything about functions
    }

    if (this instanceof foundry.data.fields.EmbeddedDataField) {
      // NOP?
    }
    // TypedObjectField
    else if (this instanceof foundry.data.fields.TypedObjectField) {
      this.element.apply(localizeField, undefined, { initializeArrays: true });
    }
    // TypedSchemaField
    else if (this instanceof foundry.data.fields.TypedSchemaField) {
      for (const schema of Object.values(this.types)) schema.apply(localizeField, {}, { initializeArrays: true });
    }
  }

  model.schema.apply(localizeField, {}, { initializeArrays: true });
}

/**
 * Pre-localize non-document data models
 */
Hooks.once("i18nInit", () => {
  console.debug("PF1 | Pre-localizing...");
  for (const model of Object.values(pf1.applications.settings)) {
    if (foundry.utils.isSubclass(model, foundry.abstract.DataModel)) {
      localizeDataModel(model);
    }
  }
});
