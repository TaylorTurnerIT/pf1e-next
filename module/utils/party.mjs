import * as PF1CONST from "../const.mjs";
import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/**
 * Party Rest Configuration Dialog
 */
export class PartyRestConfig extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  /** @type {RestConfig} */
  restConfig;

  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {AbortController} */
  #controller;

  constructor(config, options) {
    super(options);

    this.constructor._initializeConfig(config);
    this.restConfig = config;

    this.constructor._initializeActors(config);

    this.constructor._calculateHours(config, config.hours === null);
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "party-rest-{id}",
    form: {
      handler: this._onSubmit,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    classes: ["pf1", "party-rest", "standard-form"],
    window: {
      icon: "fa-solid fa-bed",
      title: "PF1.Application.PartyRest.Title",
      minimizable: false,
      resizable: true,
    },
    actions: {
      rest: this._onRest,
      toggle: this._onToggleCategory,
      sheet: { handler: this._onOpenSheet, buttons: [2] }, // 2: Context menu
    },
    position: {
      width: 500,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/party-rest.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  static _initializeConfig(config) {
    foundry.utils.mergeObject(
      config,
      {
        actors: [],
        watches: true,
        hours: null,
        restoreHealth: true,
        restoreUses: true,
        longTermCare: false,
        skipDialog: false,
        restOptions: {},
      },
      {
        overwrite: false,
      },
    );
  }

  /**
   * Prepare actors
   *
   * @param {object} config
   */
  static _initializeActors(config) {
    // Initialize rest data for actors
    // Use map to ensure no actor is listed twice
    const actors = new Map(
      config.actors
        .map((a) => this._initializeActor(a, config))
        .filter((a) => !!a)
        .map((a) => [a.uuid, a]),
    );

    config.actors = [...actors.values()];
  }

  /**
   * Prepare actor data
   *
   * @param {pf1.documents.ActorPF} actor
   * @param {object} config
   * @returns {object | void}
   */
  static _initializeActor(actor, config) {
    if (["haunt", "vehicle", "trap", "party"].includes(actor.type)) return;

    const { longTermCare, restoreHealth, restoreUses, restOptions } = config;

    const conscious = this._isConscious(actor);
    return {
      name: actor.token?.name || actor.name,
      img: actor.token?.img || actor.prototypeToken?.texture?.src || actor.img,
      uuid: actor.uuid,
      conscious,
      watch: conscious,
      options: {
        ...restOptions,
        longTermCare,
        restoreHealth,
        restoreUses,
      },
    };
  }

  /**
   * Check if actor is conscious.
   *
   * @param {pf1.documents.ActorPF} actor
   * @returns {boolean}
   */
  static _isConscious(actor) {
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");
    const actorHpConfig = hpConfig.getActorConfig(this.actor);

    const vigor = actorHpConfig.rules.useWoundsAndVigor;

    // TODO: Wounds & Vigor
    if (vigor) {
      const hp = actor.system.attributes.wounds;
      return hp.value >= hp.threshold;
    }
    // normal health
    else {
      const hp = actor.system.attributes.hp;
      return hp.value + hp.temp >= 0;
    }
  }

  /**
   * Calculate watch time
   *
   * @param {object} config
   * @param {boolean} updateTime
   */
  static _calculateHours(config, updateTime = true) {
    const noWatch = config.watches === "none";
    const duo = config.watches === "duo";
    const solo = !duo;

    // Count watchers and pretend zero watchers results in math related to single person sleeping
    const active = noWatch ? 1 : Math.max(1, config.actors.filter((a) => a.watch).length);

    const cfg = pf1.config.partyRest[active] ?? Object.values(pf1.config.partyRest).at(-1);

    let hours = config.hours;
    // Skip time update if it was manually adjusted
    if (updateTime) {
      if (solo) hours = cfg.hours;
      else hours = cfg.double ?? cfg.hours;
      config.hours = hours;
    }

    // Set time needed per watch
    if (active > 1) {
      const watchTime = Math.clamp(hours, 0, 24);
      config.watchTime = watchTime / (solo ? active : Math.floor(active / 2));
    }
    else {
      config.watchTime = 0;
    }

    // Check if double watches are available for this group with this many watchers
    config.duo = cfg.double ?? false;
    if (!config.duo && duo) config.watches = "solo";
  }

  /**
   * @override
   * @hidden
   */
  _prepareContext(_options) {
    const config = this.restConfig;

    return {
      id: this.id,
      ...config,
      buttons: [
        {
          type: "button",
          label: "PF1.Rest.Verb",
          icon: "fa-solid fa-bed",
          action: "rest",
        },
      ],
    };
  }

  /**
   * @override
   * @hidden
   */
  _onRender() {
    this.#controller?.abort();
    this.#controller = new AbortController();

    this.window.content.addEventListener("drop", this._onDrop.bind(this), {
      signal: this.#controller.signal,
      passive: true,
    });
  }

  /**
   * DragEvent drop handler
   *
   * @override
   * @hidden
   * @param {DragEvent} event - Drag event
   * @throws {Error} - On invalid drop data
   */
  async _onDrop(event) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);

    const { type, uuid } = data;
    if (type !== "Actor") throw new Error(`Received invalid drop data type: ${type}`);

    const actor = await fromUuid(uuid);
    this._addActor(actor);
  }

  /**
   * Add Actor
   *
   * @internal
   * @param {pf1.documents.ActorPF} actor
   * @throws {Error} - If either unsupported actor or duplicate actor is given.
   */
  async _addActor(actor) {
    const config = this.restConfig;

    const uuid = actor.uuid;
    if (config.actors.some((a) => a.uuid === uuid)) throw new Error("Duplicate actor added!");

    const info = this.constructor._initializeActor(actor, config);
    if (!info) throw new Error(`Received invalid actor: ${actor.name} [${actor.uuid}]`);

    config.actors.push(info);

    this.constructor._calculateHours(config);

    this.render({ parts: ["form"] });
  }

  /**
   * Toggle rest category for all participants.
   *
   * @param {Event} event - Click event
   * @param {HTMLElement} el - Clicked element
   */
  static _onToggleCategory(event, el) {
    const config = this.restConfig;

    const toggle = el.dataset.toggle;
    const isWatch = toggle === "watch";
    const state = config.actors.some((a) => (isWatch ? !a.watch : !a.options[toggle]));

    for (const a of config.actors) {
      if (isWatch) a.watch = state;
      else a.options[toggle] = state;
    }

    if (isWatch) this.constructor._calculateHours(config);

    this.render({ parts: ["form"] });
  }

  /**
   * Rest button handler
   *
   * @this {PartyRestConfig}
   * @param {Event} event - Click event
   * @param {HTMLElement} _el - Clicked element
   */
  static async _onRest(event, _el) {
    event.pf1NoRender = true;

    const config = this.restConfig;

    // Disable inputs
    const content = this.window.content;
    content.classList.add("resting");
    for (const el of content.querySelectorAll("input,button")) {
      el.disabled = true;
    }

    const rv = await this.constructor._performRest(config);
    if (rv === false) {
      config.cancelled = true;
    }
    else {
      ui.notifications.info(
        _loc("PF1.Application.PartyRest.Rested", {
          people: config.actors.length,
          hours: pf1.utils.limitPrecision(config.hours, 1),
        }),
      );
    }

    this.#resolvers.resolve(config);

    this.close();
  }

  /**
   * Perform rest on each individual actor
   *
   * @internal
   * @param {object} config - Rest configuration
   * @returns {Promise<boolean>} - False if cancelled.
   */
  static async _performRest(config) {
    if (pf1.utils.internal.callOldHook("pf1PrePartyRest", "pf1.party.rest.configure", true, config) === false) return false;
    if (Hooks.call("pf1.party.rest.configure", config) === false) return false;

    const { actors, hours } = config;

    const promises = [];
    for (const actorData of actors) {
      const { restoreHealth, restoreUses, longTermCare, ...options } = actorData.options;
      const actor = fromUuidSync(actorData.uuid);
      if (!actor) continue;
      const p = actor.performRest({ ...options, restoreHealth, restoreDailyUses: restoreUses, longTermCare });
      promises.push(p);
    }

    await Promise.allSettled(promises);

    if (hours > 0 && game.user.isGM) await game.time.advance(Math.floor(hours * 3_600));

    pf1.utils.internal.callOldHook("pf1PartyRest", "pf1.party.rest.finished", false, config);
    Hooks.callAll("pf1.party.rest.finished", config);

    return true;
  }

  /**
   * @param {Event} event - Triggering event
   * @param {HTMLElement} form - Form element
   * @param {FormDataExtended} formData - Form data
   */
  static _onSubmit(event, form, formData) {
    const config = this.restConfig;

    formData = foundry.utils.expandObject(formData.object);
    formData.actors = Object.values(formData.actors).map((a, idx) => foundry.utils.mergeObject(config.actors[idx], a));
    foundry.utils.mergeObject(config, formData);

    this.constructor._calculateHours(config, event.target.name !== "hours");

    if (event.pf1NoRender !== true) this.render({ parts: ["form"] });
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
   * @internal
   * @param {Event} event - Click event
   * @param {HTMLElement} target - Target element
   */
  static _onOpenSheet(event, target) {
    fromUuidSync(target.dataset.actorUuid).sheet.render(true);
  }

  static async quickRest({
    actors = [],
    hours,
    restoreUses = true,
    restoreHealth = true,
    longTermCare = true,
    restOptions = {},
    watches = "none",
  } = {}) {
    const config = { actors, hours, restoreUses, restoreHealth, longTermCare, restOptions, watches };

    this._initializeConfig(config);
    this._initializeActors(config);
    this._calculateHours(config, config.hours === null);

    await this._performRest(config);

    return config;
  }

  /**
   * Open Dialog
   *
   * @param {object} options - App options
   * @returns {Promise<object | null>} - Used configuration for rest or null if cancelled.
   */
  static async open(options) {
    const rd = new PartyRestConfig(options);
    rd.render(true);
    return rd.promise;
  }
}

/**
 * Rest Party
 *
 * Time is passed if used by the GM.
 *
 * @param {options} options - Additional options
 * @param {pf1.documents.ActorPF[]} options.actors - Actors to rest
 * @param {boolean} [options.watches=true] - People keep watch shifts.
 * @param {number} [options.hours=null] - How many hours to rest.
 * @param {boolean} [options.restoreHealth] - Restore health
 * @param {boolean} [options.restoreUses] - Restore daily uses
 * @param {boolean} [options.longTermCare] - Apply long term care
 * @param {object} [options.restOptions] - Additional options to pass to {@link pf1.documents.ActorPF.performRest}
 * @returns {object | null} - Object with configuration resting was performed with, null if cancelled.
 */
export async function rest({
  actors = [],
  watches = true,
  hours = null,
  restoreHealth = true,
  restoreUses = true,
  longTermCare = false,
  skipDialog = false,
  restOptions = {},
} = {}) {
  if (!Array.isArray(actors) || actors.length === 0) {
    const activeParty = getActiveParty();
    if (activeParty) {
      actors = activeParty.system?.resolvedMembers ?? [];
    }
  }
  actors = actors.filter((a) => a instanceof Actor && a.type !== "party" && a.isOwner);
  if (actors.length === 0) throw new Error("No valid actors chosen to rest");

  if (typeof watches === "boolean") watches = watches ? "solo" : "none";

  if (skipDialog) {
    return PartyRestConfig.quickRest({ actors, hours, restoreUses, restoreHealth, longTermCare, restOptions });
  }
  else {
    return PartyRestConfig.open({ actors, watches, hours, restoreUses, restoreHealth, longTermCare, restOptions });
  }
}

/* -------------------------------------------- */
/*  Active Party Registry & Lifecycle Helpers   */
/* -------------------------------------------- */

export const ACTIVE_PARTY_UNSET = "__unset__";

/**
 * List all world `party` actors sorted alphabetically by name.
 *
 * @returns {pf1.documents.ActorPF[]}
 */
export function getParties() {
  const actors = game.actors;
  if (!actors) return [];
  return Array.from(actors)
    .filter((a) => a?.type === "party")
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Retrieve the currently active `party` actor, or `null` if none is active.
 *
 * @returns {pf1.documents.ActorPF | null}
 */
export function getActiveParty() {
  if (!game.actors) return null;
  let activeId;
  try {
    activeId = String(game.settings?.get?.(PF1CONST.SYSTEM_ID, "activeParty") ?? "");
  }
  catch {
    activeId = "";
  }
  if (!activeId || activeId === ACTIVE_PARTY_UNSET) return null;
  const party = game.actors.get(activeId) ?? null;
  return party?.type === "party" ? party : null;
}

/**
 * Set the active world party actor (GM-only). Pass `null` or `""` to deactivate.
 *
 * @param {pf1.documents.ActorPF | string | null} partyOrId
 * @returns {Promise<string>}
 */
export async function setActiveParty(partyOrId) {
  if (!game.user?.isGM) return "";
  const id = typeof partyOrId === "string"
    ? partyOrId.trim()
    : (partyOrId?.type === "party" ? String(partyOrId.id ?? "") : "");
  await game.settings.set(PF1CONST.SYSTEM_ID, "activeParty", id);
  return id;
}

/**
 * Create a new `party` actor with player-friendly ownership (so players can open the sheet & shared stash).
 *
 * @param {object} [options]
 * @param {string} [options.name] - Party name.
 * @param {pf1.documents.ActorPF[]} [options.members] - Optional initial members.
 * @param {boolean} [options.activate=true] - Make this the active party.
 * @param {boolean} [options.renderSheet=false] - Open the new party's sheet after creation.
 * @returns {Promise<pf1.documents.ActorPF | null>}
 */
export async function createParty({
  name,
  members = [],
  activate = true,
  renderSheet = false,
} = {}) {
  if (!Actor.canUserCreate(game.user)) return null;

  const partyName = String(name ?? "").trim() || _loc("PF1.Party.DefaultName");
  const memberRefs = members
    .filter((m) => m && m.type !== "party" && m.uuid)
    .map((m) => ({ uuid: m.uuid, role: "", notes: "" }));

  const ownerLevel = CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  const party = await Actor.create({
    name: partyName,
    type: "party",
    img: pf1.config?.defaultIcons?.actors?.party ?? "icons/svg/tower-flag.svg",
    ownership: { default: ownerLevel },
    system: {
      members: memberRefs,
    },
  });

  if (!party) return null;
  if (activate && game.user?.isGM) {
    await setActiveParty(party);
  }
  if (renderSheet) {
    party.sheet?.render(true);
  }
  return party;
}

/**
 * Ensure a default world party exists on first load for an active GM when `activeParty` has never been set.
 * Never recreates a party if the GM intentionally deactivated or deleted it (`activeParty === ""`).
 *
 * @returns {Promise<pf1.documents.ActorPF | null>}
 */
export async function ensureDefaultParty() {
  if (!game.user?.isActiveGM) return getActiveParty();

  let currentSetting;
  try {
    currentSetting = String(game.settings.get(PF1CONST.SYSTEM_ID, "activeParty") ?? ACTIVE_PARTY_UNSET);
  }
  catch {
    return null;
  }

  if (currentSetting !== ACTIVE_PARTY_UNSET) {
    return getActiveParty();
  }

  const existing = getParties();
  if (existing.length > 0) {
    await setActiveParty(existing[0]);
    return existing[0];
  }

  // Seed initial party with any existing player-owned characters in the world
  const playerPcs = Array.from(game.actors ?? []).filter(
    (a) => a?.type === "character" && a.hasPlayerOwner,
  );
  return createParty({
    name: _loc("PF1.Party.DefaultName"),
    members: playerPcs,
    activate: true,
    renderSheet: false,
  });
}

/**
 * Add an actor to the currently active party (creating one first if GM and none exists).
 *
 * @param {pf1.documents.ActorPF} actor
 * @returns {Promise<pf1.documents.ActorPF | null>}
 */
export async function addActorToActiveParty(actor) {
  if (!actor || actor.type === "party") return null;
  let party = getActiveParty();
  if (!party && game.user?.isGM) {
    party = await createParty({ activate: true, renderSheet: false });
  }
  if (!party) return null;
  await party.system.addMembers([actor]);
  return party;
}

/**
 * Remove an actor from the currently active party.
 *
 * @param {pf1.documents.ActorPF | string} actorOrId
 * @returns {Promise<pf1.documents.ActorPF | null>}
 */
export async function removeActorFromActiveParty(actorOrId) {
  const party = getActiveParty();
  if (!party) return null;
  await party.system.removeMembers([actorOrId]);
  return party;
}
