import { getSkipActionPrompt } from "module/documents/settings.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Extension of core Token HUD
 *
 * @since PF1 v11
 */
export class TokenHUDPF extends foundry.applications.hud.TokenHUD {
  static DEFAULT_OPTIONS = {
    actions: {
      useItem: { handler: this._onUseItem, buttons: [0, 2] },
    },
  };

  /**
   * @override
   * @returns {Record<string, object>}
   * Synced with Foundry v13.342
   */
  _getStatusEffectChoices() {
    const core = super._getStatusEffectChoices(),
      buffs = {};

    if (!this.actor) return core;

    const items = this.actor.itemTypes.buff ?? [];
    for (const buff of items) {
      const id = `buff-${buff.id}`;
      buffs[id] = {
        id,
        title: buff.name,
        src: buff.img,
        isActive: buff.isActive,
        isOverlay: false,
        cssClass: buff.isActive ? "active" : "",
      };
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

    return { ...core, ...buffs };
  }

  _onRender(context, options) {
    super._onRender(context, options);

    this.addQuickActions(this, this.element);
  }

  /**
   * Add quick action buttons to token HUD.
   *
   * @param {TokenHUD} app - HUD app
   * @param {HTMLElement} html - HUD element
   */
  async addQuickActions(app, html) {
    const token = app.object;
    const actor = token.actor;

    const quickActions = actor?.getQuickActions?.();

    if (!quickActions?.length) return;

    const templateData = {
      actions: quickActions,
    };

    const template = document.createElement("template");
    template.innerHTML = renderCachedTemplate("systems/pf1/templates/hud/quick-actions.hbs", templateData);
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
   * @param {DocumentFragment} html - Quick actions element
   */
  addQuickActionListeners(html) {
    const showReach = game.settings.get("pf1", "performance").reachLimit >= 10;
    if (!showReach) return;

    const token = this.object;
    /** @type {Actor} */
    const actor = this.actor;
    if (!actor) return;

    for (const el of html.querySelectorAll(".token-quick-action")) {
      // Reach highlight on mouse hover

      const item = actor.items.get(el.dataset.itemId);
      const action = item.defaultAction;

      if (action) {
        el.addEventListener("pointerenter", () => pf1.canvas.attackReach.render(token, action), { passive: true });
        el.addEventListener("pointerleave", () => pf1.canvas.attackReach.clear(), { passive: true });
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
    const token = this.object;
    /** @type {Actor} */
    const actor = this.actor;
    if (!actor) return;

    const isLeftCLick = event.button == 0;

    if (isLeftCLick) {
      const item = actor.items.get(target.dataset.itemId);

      if (event.ctrlKey) {
        return item.displayCard({ token: token.document });
      } else {
        return item.use({ ev: event, token: token.document, skipDialog: getSkipActionPrompt() });
      }
    }
    // Right-click
    else {
      const item = actor.items.get(target.dataset.itemId);
      return item.sheet.render(true, { focus: true });
    }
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
