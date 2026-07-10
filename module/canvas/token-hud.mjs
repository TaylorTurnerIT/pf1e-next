/**
 * Extension of core Token HUD
 *
 * Extends `CONFIG.Token.hudClass`
 *
 * @since PF1 v11
 */
export class TokenHUDPF extends CONFIG.Token.hudClass {
  /** @type {AbortController} */
  #controller;

  static PRELOAD_TEMPLATES = ["systems/pf1/templates/hud/quick-actions.hbs"];

  /** @hidden */
  static DEFAULT_OPTIONS = {
    actions: {
      useItem: { handler: this._onUseItem, buttons: [0, 2] },
    },
  };

  /**
   * @override
   * @hidden
   * @returns {Record<string, object>}
   * Synced with Foundry v13.342
   */
  _getStatusEffectChoices() {
    const core = super._getStatusEffectChoices();

    if (!this.actor) return core;

    const items = this.actor.itemTypes.buff ?? [];

    const buffs = [];
    for (const buff of items) {
      const id = `buff-${buff.id}`;
      buffs.push({
        id,
        title: buff.name,
        src: buff.img,
        isActive: buff.isActive,
        isOverlay: false,
        cssClass: buff.isActive ? "active" : "",
      });
    }

    const statuses = this.actor.statuses;
    // Collect auxiliary conditions
    const auxConditions = new Set();
    for (const statusId of statuses) {
      const condition = pf1.registry.conditions.get(statusId);
      if (!condition) continue; // Unrecognized
      for (const auxStatusId of condition.statuses) auxConditions.add(auxStatusId);
    }

    // Mark auxiliary conditions
    for (const statusId of statuses) {
      const effect = core[statusId];
      if (!effect) continue;
      if (effect.isActive) continue;

      // Auxiliary condition
      if (auxConditions.has(statusId)) effect.cssClass += " auxiliary";
      // Primary condition
      else {
        effect.isActive = true;
        effect.cssClass += " active";
      }
    }

    // Sort content, keeping dead as the first choice
    const conditions = {};
    if (core.dead) {
      conditions.dead = core.dead;
      delete core.dead;
    }

    const collator = pf1.utils.i18n.sortCollator;
    const sorted = Object.entries(core).sort((a, b) => collator.compare(a[1].title, b[1].title));
    for (const [id, status] of sorted) conditions[id] = status;

    buffs.sort((a, b) => collator.compare(a.title, b.title));
    for (const b of buffs) conditions[b.id] = b;

    return conditions;
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.addQuickActions(this, this.element);

    // HACK: Add separator between buffs and conditions
    // This is to avoid need for replacing and syncing the entire HBS file
    const palette = this.element.querySelector('.palette[data-palette="effects"]');
    const firstBuff = palette.querySelector("[data-status-id^='buff-']");
    if (firstBuff) {
      const hr = document.createElement("hr");
      hr.classList.add("pf1-buff-separator");
      firstBuff.before(hr);
    }
  }

  /**
   * Add quick action buttons to token HUD.
   *
   * @param {TokenHUDPF} app - HUD app
   * @param {HTMLElement} html - HUD element
   */
  async addQuickActions(app, html) {
    const token = app.object;
    const actor = app.actor;

    const quickActions = actor?.getQuickActions?.();

    if (!quickActions?.length) return;

    const templateData = {
      actions: quickActions,
    };

    const template = document.createElement("template");
    template.innerHTML = pf1.utils.handlebars.renderCachedTemplate(
      "systems/pf1/templates/hud/quick-actions.hbs",
      templateData,
    );
    const fragment = template.content;

    this.addQuickActionListeners(fragment);

    Hooks.callAll("pf1RenderQuickActions", app, token, fragment);

    html.querySelector(".col.middle").after(fragment);
  }

  /**
   * Add listeners to token HUD quick action element.
   *
   * @todo
   * - Convert click listeners to actions
   *
   * @param {DocumentFragment} html - Quick actions element
   */
  addQuickActionListeners(html) {
    const showReach = pf1.settings.performance.reachLimit >= 10;
    if (!showReach) return;

    const token = this.object;
    /** @type {ActorPF} */
    const actor = this.actor;
    if (!actor) return;

    this.#controller?.abort();
    this.#controller = new AbortController();

    for (const el of html.querySelectorAll(".token-quick-action")) {
      // Reach highlight on mouse hover

      const item = actor.items.get(el.dataset.itemId);
      const action = item.defaultAction;

      if (action) {
        el.addEventListener("pointerenter", () => pf1.canvas.attackReach.render(token, action), {
          passive: true,
          signal: this.#controller.signal,
        });
        el.addEventListener("pointerleave", () => pf1.canvas.attackReach.clear(), {
          passive: true,
          signal: this.#controller.signal,
        });
      }
    }
  }

  /**
   * @this {TokenHUDPF}
   * @param {PointerEvent} event - Click event
   * @param {HTMLElement} target - Target element
   * @returns {void}
   */
  static _onUseItem(event, target) {
    /** @type {ActorPF} */
    const actor = this.actor;
    if (!actor) return;

    const token = this.document;

    const isLeftCLick = event.button === 0;

    if (isLeftCLick) {
      const item = actor.items.get(target.dataset.itemId);

      if (event.ctrlKey) {
        return item.displayCard({ token });
      }
      else {
        return item.use({ event, token });
      }
    }
    // Right-click
    else {
      const item = actor.items.get(target.dataset.itemId);
      return item.sheet.render(true, { focus: true });
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    pf1.canvas.attackReach.clear();
  }

  /*
  // TODO: Do actual choice constraints
  _getMovementActionChoices() {
    const choices = super._getMovementActionChoices();

    //const token = this.token.document;
    //const allowed = token.allowedMovement;

    return choices;
  }
  */
}
