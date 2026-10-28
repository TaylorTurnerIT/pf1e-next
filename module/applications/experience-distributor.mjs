import { NoAutocomplete } from "./mixins/no-autocomplete.mjs";
import { DragDrop } from "@app/mixins/drag-drop.mjs";

/** @import { ExperienceDistributorActor } from "./experience-distributor"; */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class ExperienceDistributor extends DragDrop(HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2))) {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "experience-distributor-{id}",
    classes: ["pf1", "experience-distributor", "standard-form"],
    window: {
      icon: "fa-solid fa-trophy",
      title: "PF1.Application.XPDistributor.Title",
      minimizable: false,
      resizable: true,
    },
    actions: {
      split: this._doSplitReward,
      full: this._doFullReward,
    },
    dragDrop: [{ dragSelector: null, dropSelector: "form" }],
    position: {
      width: 460,
      height: 840,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/experience-distributor.hbs",
      scrollable: [".selectors"],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  get title() {
    if (this.combat?.name) return [super.title, this.combat.name].join(" – ");
    return super.title;
  }

  /**
   * Bonus XP granted
   *
   * @type {number}
   */
  _bonusXP = 0;

  /**
   * Special actor data array
   *
   * @type {ExperienceDistributorActor[]}
   */
  #actors;
  get actors() {
    return this.#actors;
  }

  /** @type {pf1.documents.CombatPF} */
  #combat;
  get combat() {
    return this.#combat;
  }

  /**
   * @param options.combat
   * @param {object} options - App options
   * @param {pf1.documents.ActorPF[]} [options.actors] - Actors in combat
   */
  constructor({ actors = [], combat, ...options } = {}) {
    super(options);

    this.#combat = combat;
    this.#actors = [...new Set(actors)].map((actor) => this.constructor.getActorData(actor)).filter((o) => !!o);
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context) {
    switch (partId) {
      case "footer":
        context.buttons = [
          {
            action: "split",
            label: "PF1.Application.XPDistributor.SplitEvenly",
            type: "button", // non-default
            icon: "fa-solid fa-people-arrows",
          },
          {
            action: "full",
            label: "PF1.Application.XPDistributor.GiveToAll",
            type: "submit", // default
            icon: "fa-solid fa-star",
          },
        ];
        break;
      case "form":
        context.combat = this.combat;
        // Add combatants
        context.actors = {
          characters: this.characters,
          npcs: this.npcs,
        };
        // Add labels
        context.xp = {
          total: pf1.utils.i18n.numberFormat(this.totalExperience),
          split: pf1.utils.i18n.numberFormat(this.splitExperience),
        };
        context.bonusXP = this._bonusXP;
        break;
    }

    return context;
  }

  /* -------------------------------------------- */

  /**
   * Get PC actors
   *
   * @type {ExperienceDistributorActor[]}
   */
  get characters() {
    return this.actors.filter((o) => !o.isNPC);
  }

  /* -------------------------------------------- */

  /**
   * Get NPC actors
   *
   * @type {ExperienceDistributorActor[]}
   */
  get npcs() {
    return this.actors.filter((o) => o.isNPC);
  }

  /* -------------------------------------------- */

  /**
   * Handle Drop Event
   *
   * @override
   * @hidden
   * @param {DragEvent} event - The originating DragEvent
   */
  async _onDrop(event) {
    event.preventDefault();
    const data = CONFIG.ux.TextEditor.getDragEventData(event);

    if (data.type !== "Actor") return;

    // Add actor
    const actor = await pf1.documents.ActorPF.fromDropData(data);

    // Prevent duplicate characters (not NPCs)
    if (actor.type !== "character" || this.actors.every((o) => o.actor !== actor)) {
      // Add actor to list
      const actorData = this.constructor.getActorData(actor);
      actorData.selected = true;
      this.actors.push(actorData);

      this.render({ parts: ["form"] });
    }
  }

  /* -------------------------------------------- */

  /**
   * The event handler for changes to form input elements
   *
   * @override
   * @hidden
   * @param {ApplicationFormConfiguration} formConfig   The configuration of the form being changed
   * @param {Event} event                               The triggering event
   * @returns {void}
   */
  _onChangeForm(formConfig, event) {
    event.preventDefault();

    /** @type {HTMLInputElement} */
    const el = event.target;

    if (el.type === "checkbox") {
      const actor = this.actors.find(({ id }) => id === el.dataset.id);
      if (actor) actor.selected = el.checked;
    }

    if (el.name === "bonusXP") {
      this._bonusXP = el.valueAsNumber;
      if (Number.isNaN(this._bonusXP)) this._bonusXP = 0;
    }

    this.render({ parts: ["form"] });
  }

  /* -------------------------------------------- */

  /**
   * Split reward for each
   *
   * @this {ExperienceDistributor}
   * @param {Event} event
   * @returns {ReturnType<typeof this._giveExperience>}
   */
  static async _doSplitReward(event) {
    event.preventDefault();

    return this._giveExperience(true);
  }

  /**
   * Full reward for each
   *
   * @internal
   * @this {ExperienceDistributor}
   * @param {Event} event
   * @returns {ReturnType<typeof this._giveExperience>}
   */
  static async _doFullReward(event) {
    event.preventDefault();

    return this._giveExperience(false);
  }

  /**
   * Distributes experience to all PC actors
   *
   * @internal
   * @this {ExperienceDistributor}
   * @param {boolean} splitEvenly - Should XP be split evenly?
   * @returns {Promise<void>}
   */
  async _giveExperience(splitEvenly = false) {
    const total = this.totalExperience;
    const split = this.splitExperience;
    const value = splitEvenly ? split : total;
    const characters = this.characters.filter((o) => o.selected);

    if (characters.length === 0) {
      return void ui.notifications.error("PF1.Application.XPDistributor.Warnings.NoRecipients", { localize: true });
    }

    if (value <= 0) {
      return void ui.notifications.error("PF1.Application.XPDistributor.Warnings.NoReward", { localize: true });
    }

    if (splitEvenly)
      console.debug("PF1 | XP Reward |", total, "split evenly as", split, "to", characters.length, "characters");
    else
      console.debug("PF1 | XP Reward |", total, "to all");

    for (const entry of characters) {
      const result = { value };

      pf1.utils.internal.callOldHook("pf1GainXp", "pf1.combat.reward", false, entry.actor, result);
      Hooks.callAll("pf1.combat.reward", this, entry.actor, result);

      entry.value = Math.floor(result.value);
    }

    const updates = characters
      .filter((o) => o.value > 0 && Number.isSafeInteger(o.value))
      .map((o) => ({
        _id: o.actor.id,
        "system.details.xp.value": o.actor.system.details.xp.value + o.value,
      }));

    this.close();

    await Actor.implementation.updateDocuments(updates);

    ui.notifications.success("PF1.Application.XPDistributor.Result", { format: { xp: value }, console: false });
  }

  /* -------------------------------------------- */

  /**
   * Total experience the encounter is worth, including regular XP reward and bonus XP.
   *
   * @returns {number} - Total value
   */
  get totalExperience() {
    const npcs = this.npcs.filter((o) => o.selected);
    return npcs.reduce((cur, o) => cur + o.xp, this._bonusXP);
  }

  /* -------------------------------------------- */

  /**
   * Split experience, as split across all characters.
   *
   * @returns {number} - Reward value
   */
  get splitExperience() {
    const characters = this.characters.filter((o) => o.selected);
    if (characters.length === 0) return 0;
    const xp = this.totalExperience;
    return Math.floor(xp / characters.length);
  }

  /* -------------------------------------------- */

  /**
   * @protected
   * @param {pf1.documents.ActorPF<pf1.models.actor.NPCModel>} actor
   * @returns {ExperienceDistributorActor}
   */
  static getActorData(actor) {
    if (!(actor instanceof Actor)) return null;

    const cr = actor.system.getCR?.() ?? 0;
    const xp = pf1.utils.CR.getXP(cr);

    return {
      id: foundry.utils.randomID(16),
      isNPC: actor.type !== "character",
      actor,
      selected: this._shouldActorBeSelected(actor),
      cr,
      xp,
      xpLabel: pf1.utils.i18n.numberFormat(xp),
    };
  }

  /* -------------------------------------------- */

  /**
   * Should the actor be selected by default.
   *
   * @param {pf1.documents.ActorPF} actor
   * @returns {boolean}
   */
  static _shouldActorBeSelected(actor) {
    const isPC = actor.type === "character";
    if (isPC) return true;

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get("pf1", "healthConfig");
    const healthConfig = hpConfig.getActorConfig(actor);
    const useWoundsAndVigor = healthConfig.rules.useWoundsAndVigor ?? false;

    return useWoundsAndVigor ? actor.system.attributes?.wounds?.value <= 0 : actor.system.attributes?.hp?.value < 0;
  }

  /* -------------------------------------------- */

  /**
   * Open XP distributor dialog based on passed combat instance.
   *
   * @param {Combat} combat - Combat instance
   * @returns {ExperienceDistributor} - Application instance
   */
  static fromCombat(combat) {
    const app = new this({ actors: combat.combatants.map((c) => c.actor), combat });

    if (app.characters.length > 0) {
      app.render({ force: true });
    }
    else {
      app.close();
    }

    return app;
  }
}
