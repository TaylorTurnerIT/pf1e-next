/**
 * HTML Editor
 *
 * Generic HTML text editor.
 *
 * @group Applications
 */
export class HTMLEditor extends foundry.applications.api.DocumentSheetV2 {
  #resolvers = Promise.withResolvers();

  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Promise state tracker, since it has none inherently
   */
  #resolved = false;

  /** @override */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "html-editor-{id}",
    classes: ["pf1-v2", "html-editor"],
    window: {
      icon: "fa-regular fa-pen-to-square",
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
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = `${options.document.uuid.replaceAll(".", "-")}-${options.path.replaceAll(".", "-")}`;

    return options;
  }

  /** @override */
  _canRender(options) {
    if (this.#resolved) return false;

    // Re-render only if the edited data was changed
    if (options.renderContext === "updateItem") {
      if (!foundry.utils.hasProperty(options.renderData, this.options.path)) return false;
    }
  }

  /** @override */
  _prepareContext() {
    return {
      content: foundry.utils.getProperty(this.document.toObject(), this.options.path),
      path: this.options.path,
      editable: this.isEditable,
    };
  }

  /** @override */
  async _renderHTML(context, _options) {
    return new foundry.data.fields.HTMLField().toInput({
      value: context.content,
      name: context.path,
      toggled: false,
    });
  }

  /** @override */
  _replaceHTML(result, content, _options) {
    content.replaceChildren(result);
  }

  /** @override */
  _processSubmitData(event, form, submitData) {
    const value = foundry.utils.getProperty(submitData, this.options.path);
    this.#resolved = true;
    this.#resolvers.resolve(value);
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    this.#resolved = true;
    this.#resolvers.resolve(null);
  }

  /**
   * Wait for edit
   *
   * @param {foundry.abstract.Document} options.document
   * @param {object} options - Options
   * @param {string} options.path - Path to the value
   * @returns {Promise<string | void>}
   */
  static wait({ document, path, ...options } = {}) {
    const app = new this({ document, path });
    app.render({ force: true, ...options });
    return app.promise;
  }
}
