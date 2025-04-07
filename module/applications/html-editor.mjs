/**
 * HTML Editor
 *
 * Generic HTML text editor.
 *
 * @group Applications
 */
export class HTMLEditor extends foundry.applications.api.DocumentSheetV2 {
  /** @override */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId += `-${options.path.replaceAll(".", "-")}`;

    return options;
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1-v2", "html-editor"],
    window: {
      minimizable: false,
      resizable: true,
    },
    position: {
      height: 520,
      width: 580,
    },
    sheetConfig: false,
    form: {
      closeOnSubmit: true,
      submitOnChange: true,
    },
  };

  /** @override */
  static PARTS = {
    form: {},
  };

  async render(options, _options) {
    const opts = _options ?? options;
    if (opts?.renderContext === "updateItem") {
      const instructionUpdate = !!opts?.renderData?.system?.description?.instructions;
    }
    return super.render(options, _options);
  }

  /** @override */
  _prepareContext() {
    return {
      content: foundry.utils.getProperty(this.document, this.options.path),
      path: this.options.path,
      editable: this.isEditable,
    };
  }

  async _renderHTML(context, options) {
    return {
      form: new foundry.data.fields.HTMLField().toInput({
        value: context.content,
        name: context.path,
        toggled: false,
      }),
    };
  }

  /**
   * @override
   * @param {object} result
   * @param {HTMLElement} content
   * @param {object} options
   */
  _replaceHTML(result, content, options) {
    // Re-render only if the edited data was changed
    if (options.renderContext === "updateItem" && !foundry.utils.hasProperty(options.renderData, this.options.path))
      return;

    // Replace content
    content.replaceChildren(result.form);
  }

  /** @override */
  _processSubmitData(event, form, submitData) {
    if (this.options.callback) return this.options.callback(submitData);
    else this.document.update(submitData);
  }
}
