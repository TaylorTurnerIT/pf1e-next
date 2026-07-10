/**
 * User Interaction Blocker
 *
 * Basic application for blocking user interactions when such could cause damage.
 *
 * @internal
 */
export class UserInteractionBlocker extends foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.api.ApplicationV2,
) {
  #resolvers = Promise.withResolvers();
  /** @type {Promise<void>} */
  get promise() {
    return this.#resolvers.promise;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "dialog",
    id: "pf1-interaction-blocker",
    classes: ["pf1", "pf1-interaction-blocker", "themed", "theme-light"],
    window: {
      frame: false,
    },
    position: {
      top: 200,
    },
  };

  /** @hidden */
  static PARTS = {
    header: {
      template: "systems/pf1/templates/widgets/interaction-blocker-header.hbs",
    },
    status: {
      template: "systems/pf1/templates/widgets/interaction-blocker-status.hbs",
    },
  };

  static LABELS = {
    actors: "PF1.Migration.Category.Actors",
    items: "PF1.Migration.Category.Items",
    scenes: "PF1.Migration.Category.Scenes",
    packs: "PF1.Migration.Category.Packs",
  };

  #state;
  constructor({ state, ...options } = {}) {
    super(options);

    if (state) {
      state.report = this._onReport.bind(this);

      for (const [id, label] of Object.entries(this.constructor.LABELS)) {
        state[id] ??= {};
        state[id].label = game.i18n.localize(label);
        state[id].collection ??= {};
        state[id].collection.max = 0;
      }

      this.#state = state;
    }
  }

  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    if (options.isFirstRender === true) {
      if (!this.state) {
        options.parts = ["header"];
      }
    }
    else {
      if (this.state) {
        options.parts = ["status"];
      }
      else {
        options.parts = [];
      }
    }
  }

  get state() {
    return this.#state;
  }

  /**
   * @override
   * @hidden
   */
  _onFirstRender(options) {
    super._onFirstRender(options);
    this.element.showModal();
  }

  /**
   * @override
   * @hidden
   * @param {string} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "header":
        context.text = this.options.text;
        break;
      case "status": {
        const state = this.state;
        if (state) {
          const { actors, items, scenes, packs } = state;
          context.state = { actors, items, scenes, packs };
          context.actors = {};
          context.items = {};
        }
        break;
      }
    }

    return context;
  }

  refresh() {
    this.render({ parts: ["status"] });
  }

  _onReport(report) {
    const map = {
      item: "items",
      actor: "actors",
    };

    const category = map[report.category] || report.category;
    const state = this.#state[category];

    state.count += report.count ?? 0;
    state.current = report.pack;

    if (report.collection) {
      state.collection = report.collection;
    }

    this.refresh();
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve();
  }

  static init(options) {
    return new this(options);
  }

  block() {
    this.render(true);
  }
}
