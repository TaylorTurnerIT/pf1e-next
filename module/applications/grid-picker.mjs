const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/**
 * Option selector based on a grid.
 */
export class GridPicker extends HandlebarsApplicationMixin(ApplicationV2) {
  #controller = new AbortController();
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "dialog",
    // application is included to benefit from Foundry's closing animations
    classes: ["application", "grid-picker", "pf1", "widget"],
    window: {
      frame: false,
    },
    actions: {
      select: this._onSelect,
    },
  };

  /** @hidden */
  static PARTS = {
    grid: {
      template: "systems/pf1-next/templates/widgets/grid-picker.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  _prepareContext(options) {
    let choices = this.options.choices;
    // Convert array of tuples to be uniform
    if (Array.isArray(choices) && Array.isArray(choices[0])) {
      choices = choices.map(([key, label]) => ({ key, label }));
    }

    return {
      title: this.options.title,
      grid: {
        rows: this.options.rows,
        columns: this.options.columns,
      },
      cells: {
        width: this.options.width,
        height: this.options.height,
      },
      selected: this.options.selected,
      choices,
    };
  }

  /**
   * Select
   *
   * @this {GridPicker}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onSelect(event, target) {
    event.preventDefault();
    event.stopPropagation();

    this.#resolvers.resolve(target.dataset.key);

    this.close();
  }

  /**
   * Cancel if clicked off the app
   *
   * @param {PointerEvent} event
   */
  _onCancel(event) {
    if (this.element.contains(event.target)) return;

    this.close();
  }

  /**
   * @override
   * @hidden
   */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);

    game.tooltip.deactivate(); // Kill any tooltip being rendered, just in case

    // Without the delay, this might end up triggering immediately
    setTimeout(() => {
      document.addEventListener("pointerdown", this._onCancel.bind(this), { signal: this.#controller.signal });
    }, 20);
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.element.style.maxHeight = this.element.scrollHeight + "px";
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    this.#controller = null;
    this.#resolvers.resolve(null);
  }

  /**
   * Initialize, render & wait for picker to resolve
   *
   * @param {object} args
   * @param {HTMLElement} args.target
   * @param {object} args.options
   * @param {HTMLElement} [args.options.parent] - Parent element to align next to
   * @param {object} [renderOpts] - Render options
   * @returns {Promise<string | undefined>} - Choice
   */
  static async wait({ target, ...options } = {}, renderOpts = {}) {
    renderOpts.force = true;

    // Position based on target element
    if (target) {
      const rect = target.getBoundingClientRect();
      // TODO: Maybe adjust positioning post render instead in first render where picker render size is known?
      renderOpts.position ??= {};
      renderOpts.position.top = rect.bottom + 2;
      renderOpts.position.left = rect.right - 150;
    }

    const app = new this(options);
    app.render(renderOpts);

    return app.promise;
  }
}
