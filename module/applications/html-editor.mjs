/**
 * HTML Editor
 *
 * Generic HTML text editor.
 *
 * @group Applications
 * @hideconstructor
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

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "html-editor-{id}",
    classes: ["pf1", "html-editor"],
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

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = `${options.document.uuid.replaceAll(".", "-")}-${options.path.replaceAll(".", "-")}`;

    return options;
  }

  /**
   * @override
   * @hidden
   */
  _canRender(options) {
    if (this.#resolved) return false;

    // Re-render only if the edited data was changed
    if (options.renderContext === "updateItem") {
      if (!foundry.utils.hasProperty(options.renderData, this.options.path)) return false;
    }
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    return {
      content: foundry.utils.getProperty(this.document.toObject(), this.options.path),
      path: this.options.path,
      editable: this.isEditable,
    };
  }

  /**
   * @override
   * @hidden
   */
  async _renderHTML(context, _options) {
    return new foundry.data.fields.HTMLField().toInput({
      value: context.content,
      name: context.path,
      toggled: false,
    });
  }

  /**
   * @override
   * @hidden
   */
  _replaceHTML(result, content, _options) {
    content.replaceChildren(result);
  }

  /**
   * @override
   * @hidden
   */
  _processSubmitData(event, form, submitData) {
    const value = foundry.utils.getProperty(submitData, this.options.path);
    this.#resolved = true;
    this.#resolvers.resolve(value);
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);
    this.#resolved = true;
    this.#resolvers.resolve(null);
  }

  /**
   * Wait for edit
   *
   * @param {object} args
   * @param {foundry.abstract.Document} args.document
   * @param {string} args.path - Path to the value
   * @param {object} args.options - Options
   * @returns {Promise<string | void>}
   */
  static wait({ document, path, ...options } = {}) {
    const app = new this({ document, path });
    app.render({ force: true, ...options });
    return app.promise;
  }
}
