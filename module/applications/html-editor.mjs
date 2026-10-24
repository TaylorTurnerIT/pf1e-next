/**
 * HTML Editor
 *
 * Generic HTML text editor.
 *
 * @example
 * ```js
 * const result = await HTMLEditor.wait({
 *   document: item,
 *   path: "system.foo",
 *   window: { title: "your title" }
 * })
 * if (result === null) return;
 *
 * item.update({ "system.foo": result });
 * ```
 *
 * @group Applications
 * @hideconstructor
 */
export class HTMLEditor extends foundry.applications.api.ApplicationV2 {
  #resolvers = Promise.withResolvers();

  get promise() {
    return this.#resolvers.promise;
  }

  get document() {
    return this.options.document;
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
    ownershipConfig: false,
    form: {
      handler: this._onSubmit,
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

    // BUG: Non-functional due to transition to regular AppV2 and render is not hooked
    // Re-render only if the edited data was changed
    if (options.renderContext === "updateItem") {
      if (this.document instanceof Item) {
        if (foundry.utils.hasProperty(options.renderData, this.options.path)) return true;
      }
      else if (this.document instanceof pf1.models.components.Action) {
        const action = foundry.utils.getProperty(options.renderData, `system.actions.${this.document.id}`);
        if (action && foundry.utils.hasProperty(action, this.options.path)) return true;
      }

      return false;
    }
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    return {
      content: foundry.utils.getProperty(this.document.toObject?.() ?? this.document, this.options.path),
      path: this.options.path,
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
   * @this {HTMLEditor}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static _onSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);
    const value = foundry.utils.getProperty(formData, this.options.path);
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
   * Open and wait for edit
   *
   * @param {object} args
   * @param {foundry.abstract.Document | } args.document
   * @param {string} args.path - Path to the value
   * @param {object} [args.options] - Render options
   * @returns {Promise<string | void>}
   */
  static wait({ document, path, ...options } = {}) {
    const app = new this({ document, path });
    app.render({ force: true, ...options });
    return app.promise;
  }
}
