import * as PF1CONST from "../const.mjs";
import { RollPF } from "@dice/roll.mjs";

const affirmative = new Set(["yes", "true", "1", "y"]);
const negatory = new Set(["no", "false", "0", "n"]);

/**
 * Basic item filter function for {@link findItem}
 *
 * @internal
 * @param {pf1.documents.ItemPF | object} item - Item or index entry to match
 * @param {object} query - Query data
 * @returns {boolean}
 */
export function matchItem(item, query) {
  const { name, type } = query;
  return item.name === name && (type ? item.type === type : true);
}

/**
 * Find item based on basic criteria.
 *
 * @internal
 * @param {string} name - Item name to search for
 * @param {object} [options] - Additional options
 * @param {string} [options.type] - Document type, such as "buff"
 * @returns {string | null} - Most appropriate matching item's UUID
 */
export async function findItem(name, { type } = {}) {
  // Items directory has priority
  const item = game.items.find((i) => pf1.chat.enrichers.matchItem(i, { name, type }));
  if (item) return item.uuid;

  const packTypePriority = {
    items: 1_000,
    world: 2_000,
    module: 3_000,
    system: 4_000,
  };

  const hiddenPacks = game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums");

  // Sort packs by above criteria
  const packs = [...game.packs]
    .map((p) => ({
      pack: p,
      visible: p.visible ?? true,
      disabled: hiddenPacks.has(p.collection),
      sort: packTypePriority[p.metadata.packageType],
    }))
    .filter((p) => !p.disabled && p.visible && p.pack.metadata.type === "Item")
    .sort((a, b) => a.sort - b.sort);

  for (const { pack } of packs) {
    if (!pack.indexed) await pack.getIndex();
    const item = pack.index.find((i) => pf1.chat.enrichers.matchItem(i, { name, type }));
    if (item) return item.uuid;
  }

  return null;
}

/**
 * Parses the DC from the link dataset into a value and resolves the formula.
 *
 * @param {HTMLLinkElement} a - The enricher element to which parse the DC.
 * @param {object} rollData - The given roll data for the formula if needed.
 */
function parseDC(a, rollData) {
  let dc = a.dataset.dc;
  // DC is not simple value
  // For supporting things like: @Save[ref;dc=15+@attributes.hd.total + 2]
  if (dc?.length && !/^\d+$/.test(dc)) {
    a.dataset.formula = dc;
    const roll = RollPF.safeRollSync(dc, rollData, { formula: dc }, {}, { minimize: true });
    dc = roll.total;
    a.dataset.dc = dc;
  }
}

/**
 * @typedef {(event: Event, target: HTMLElement) => void} EventHandler
 * @typedef {(match: RegExpMatchArray, options?: object) => HTMLElement} EnricherHandler
 */

/**
 * Helper class for making `CONFIG.TextEditor.enrichers` usage easier.
 */
export class PF1TextEnricher {
  /**
   * Enricher ID, used to distinguish it from other enrichers
   *
   * @type {string}
   */
  id;

  /**
   * Regular expression to find the text to be enriched.
   *
   * @type {RegExp}
   */
  pattern;

  /**
   * Function handling the details.
   *
   * @abstract
   * @type {EnricherHandler}
   */
  enricher;

  /**
   * Click handler
   *
   * @abstract
   * @type {EventHandler | void}
   */
  click;

  /**
   * @abstract
   * @type {EventHandler | void}
   */
  contextMenu;

  /**
   * @abstract
   * @type {EventHandler | void}
   */
  drag;

  /**
   * @param {string} id Unique identifier
   * @param {RegExp} pattern Pattern for content matching.
   * @param {EnricherHandler} enricher Function for generating enriched content.
   * @param {object} [interaction] Additional interaction options
   * @param {string[]} [interaction.match] CSS selectors for triggering click or drag handler
   * @param {EventHandler} [interaction.click] Click handler
   * @param {EventHandler} [interaction.drag] Drag handler
   * @param {EventHandler} [interaction.contextMenu] Context menu handler
   */
  constructor(id, pattern, enricher, { click, drag, contextMenu } = {}) {
    if (!(pattern instanceof RegExp)) throw new Error("TextEnricher pattern must be a regular expression");
    if (!pattern.global) throw new Error("TextEnricher pattern must be global");
    this.id = id;
    this.pattern = pattern;
    this.enricher = enricher.bind(this);
    if (click) this.click = click;
    if (drag) this.drag = drag;
    if (contextMenu) this.contextMenu = contextMenu;

    // Prevent Foundry from wrapping enrichers with no functionality
    if (!click && !drag && !contextMenu) this.onRender = null;
  }

  /**
   * On Render Callback
   *
   * Hooks event handlers on element render
   *
   * Called by Foundry after enriched text is properly prepared.
   *
   * @internal
   * @param {foundry.applications.elements.HTMLEnrichedContentElement} element
   */
  onRender(element) {
    if (this.click) {
      element.addEventListener("click", (event) => {
        if (element.classList.contains("broken")) return;
        event.stopPropagation();
        event.preventDefault();

        this.click(event, element.firstElementChild);
      });
    }

    if (this.drag) {
      element.addEventListener("drag", (event) => this.drag(event, element.firstElementChild));
    }

    if (this.contextMenu) {
      element.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.contextMenu(event, element.firstElementChild);
      });
    }
  }
}

/**
 * Set icon element at start of given parent element
 *
 * @param {HTMLElement} el
 * @param {string} icon
 */
function setIcon(el, icon) {
  const i = document.createElement("i");
  i.inert = true;
  i.classList.add(...icon.split(" "));
  el.prepend(i, " ");
}

/**
 * Parses duration string into distinct time and unit.
 *
 * @param {string} duration
 * @returns {[number,string,string]}
 */
function parseDuration(duration) {
  const re = /^(?<time>\d+)(?<unit>[a-z]+)?$/.exec(duration);
  if (!re) return [];
  const { time, unit } = re.groups;

  const unitLabel = (() => {
    switch (unit?.[0]?.toLowerCase()) {
      default:
      case "r":
        return _loc("PF1.Time.Period.round.Label");
      case "s":
        return _loc("PF1.Time.Period.second.Label");
      case "h":
        return _loc("PF1.Time.Period.hour.Label");
      case "m":
        return _loc("PF1.Time.Period.minute.Label");
    }
  })();

  return [parseInt(time), unit || "r", unitLabel];
}

/**
 * Create enriched element for interaction.
 *
 * @param {object} config - Element configuration
 * @param {string} [config.label] - Prefix label for the element
 * @param {string} [config.icon] - Font Awesome icon classes
 * @param {boolean} [config.click=false] - Is this a clickable element?
 * @param {boolean} [config.drag=false] - Is this draggable element?
 * @param {string} config.handler - {@link PF1TextEnricher} ID
 * @param {Record<string,string>} [config.options] - Additional options set as dataset elements.
 * @param {boolean} [config.broken=false] - Is this broken?
 * @param {Record<string,string>} [config.aliases] - Aliases for options
 * @returns {HTMLElement} - The element.
 */
export function createElement({ icon, click = false, drag = false, handler, options, broken = false, aliases } = {}) {
  const a = document.createElement("a");
  a.classList.add("pf1", "pf1-enriched");
  if (click || drag) a.classList.add("pf1-link");
  else a.classList.add("pf1-info");
  if (click) a.classList.add("pf1-enriched-button");
  if (drag) {
    a.classList.add("pf1-enriched-content");
    a.draggable = true;
  }
  if (icon) setIcon(a, icon);

  if (handler) a.dataset.handler = handler;

  if (broken) a.classList.add("broken");

  setElementOptions(a, options, aliases);

  a.dataset.tooltipClass = "pf1";

  return a;
}

/**
 * Get card's speaker actor
 *
 * @param {HTMLElement} target
 * @param {ChatMessage} [message]
 * @returns {pf1.documents.ActorPF | void}
 */
function getSpeaker(target, message) {
  const speaker = getSpeakerData(target, message);
  if (!speaker) return;
  return ChatMessage.getSpeakerActor(speaker);
}

/**
 * Get card's speaker data
 *
 * @param {HTMLElement} target - Element to search message card from.
 * @param {pf1.documents.ChatMessagePF} [message]
 * @returns {object | void} - Message's speaker data or undefined
 */
function getSpeakerData(target, message) {
  message ??= getMessage(target);
  return message?.speaker;
}

/**
 * Get Chat Message
 *
 * @param {HTMLElement} target
 * @returns {pf1.documents.ChatMessagePF | void}
 */
function getMessage(target) {
  const messageId = target.closest("[data-message-id]")?.dataset.messageId;
  return game.messages.get(messageId);
}

/**
 * Get sheet actor
 *
 * @param {HTMLElement} target
 * @returns {pf1.documents.ActorPF | void}
 */
function getSheetActor(target) {
  return getSheet(target)?.actor;
}

/**
 * Get application instance from target element
 *
 * @param {HTMLElement} target
 * @returns {foundry.applications.api.ApplicationV2 | Application}
 */
function escapeTooltip(value) {
  const str = String(value ?? "");
  if (typeof foundry !== "undefined" && typeof foundry?.utils?.escapeHTML === "function") {
    return foundry.utils.escapeHTML(str);
  }
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

function getSheet(target) {
  const el = target?.closest?.(".app[data-appid],.application");
  if (!el) return;
  let app;

  if (el.id) app = foundry.applications.instances.get(el.id);
  else if (el.dataset?.appid) app = ui.windows?.[el.dataset.appid];
  return app;
}

/**
 * Get relevant actors based on the enriched element data.
 *
 * @param {HTMLElement} button - Clicked element.
 * @param {boolean} required - Error if no actors are found.
 * @param root0
 * @param root0.as
 * @returns {Set<pf1.documents.ActorPF>} - Relevant actors
 */
export function getRelevantActors(button, required = true, { as } = {}) {
  const actors = [];

  as = as || button.dataset.as || (button.dataset.speaker ? "speaker" : null);
  const asSpeaker = as === "speaker";
  const asSheet = as === "sheet";
  const auto = ["auto", "context"].includes(as);

  // Speaker
  if (asSpeaker || auto) {
    const actor = getSpeaker(button);
    if (actor) actors.push(actor);
  }

  if (asSheet || auto) {
    const actor = getSheetActor(button);
    if (actor) actors.push(actor);
  }

  if (!as) {
    // Controlled tokens
    if (canvas.tokens.controlled.length) {
      const tokenActors = canvas.tokens.controlled.map((t) => t.actor);
      for (const actor of tokenActors) {
        if (actor) actors.push(actor);
      }
    }
    // Configured character
    else {
      const actor = game.user.character;
      if (actor) actors.push(actor);
    }
  }

  if (required && actors.length === 0) {
    ui.notifications.error(_loc("PF1.EnrichedText.Errors.NoActors"), { console: false });
    throw new Error("No valid actors found.");
  }

  return new Set(actors);
}

/**
 * Add tooltip to enriched element.
 *
 * @param {HTMLElement} el Target element
 * @param {object} options -
 * @param {object} options.prefix
 */
export function generateTooltip(el, { prefix, ...allowed } = {}) {
  const { roll, formula, bonus, speaker, name, level, as, card } = el.dataset;

  const tooltip = [];
  if (prefix) tooltip.push(escapeTooltip(prefix));

  if (name) tooltip.push(escapeTooltip(name));
  if (roll) {
    const safeRoll = escapeTooltip(roll);
    if (/d\d+/.test(roll)) tooltip.push(escapeTooltip(_loc("PF1.Roll.Label")) + `: ${safeRoll}`);
    else tooltip.push(escapeTooltip(_loc("PF1.TakeX", { number: roll })));
  }
  else if (formula) {
    const fel = document.createElement("code");
    fel.textContent = formula;
    tooltip.push(fel.outerHTML);
  }
  if (level) tooltip.push(escapeTooltip(_loc("PF1.Level")) + `: ${escapeTooltip(level)}`);
  if (bonus) tooltip.push(escapeTooltip(_loc("PF1.Bonus")) + `: ${escapeTooltip(bonus)}`);
  if (speaker || as === "speaker") tooltip.push(escapeTooltip(_loc("PF1.EnrichedText.AsSpeaker")));
  if (allowed.card) {
    if (card) tooltip.push(escapeTooltip(_loc("PF1.EnrichedText.AsCard")));
    else tooltip.push(escapeTooltip(_loc("PF1.EnrichedText.Direct")));
  }

  if (tooltip.length) el.dataset.tooltip = tooltip.join("<br>");
}

/**
 * Break down options string into dataset properties.
 *
 * @internal
 * @param {HTMLElement} el Target element
 * @param {string} options Options string
 * @param {Record<string,string>} aliases
 */
export function setElementOptions(el, options, aliases = {}) {
  if (!options) return;
  for (const option of options.split(";")) {
    let [key, value] = option.split("=", 2);
    key = key.toLowerCase();
    if (key in aliases) key = aliases[key];
    if (el.dataset[key]) el.dataset[key] += ";" + value;
    else el.dataset[key] = value ?? true;
  }
}

/**
 * `@Save` enricher click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 */
export function onSave(event, target) {
  const actors = getRelevantActors(target);

  // Add additional options
  const options = {};
  const { roll, bonus, type, dc } = target.dataset;
  if (!type) throw new Error("No save type defined");
  if (roll) options.staticRoll = roll;
  if (bonus) options.bonus = bonus;
  if (dc) options.dc = parseInt(dc);

  // Roll
  for (const actor of actors) {
    actor.rollSavingThrow(type, foundry.utils.deepClone(options));
  }
}

/**
 * `@Ability` enricher click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 */
export function onAbility(event, target) {
  const actors = getRelevantActors(target);

  // Add additional options
  const options = {};
  const { ability, action, bonus, roll, dc } = target.dataset;
  if (!ability) throw new Error("No ability check type defined");
  if (action) options.action = action;
  if (roll) options.staticRoll = roll;
  if (bonus) options.bonus = bonus;
  if (dc) options.dc = parseInt(dc);

  // Roll
  for (const actor of actors) {
    actor.system.rollAbility(ability, foundry.utils.deepClone(options));
  }
}

/**
 * `@Draw` enricher click handler
 *
 * @param {Event} _event - Triggering event
 * @param {HTMLElement} target - Triggered element
 */
export async function onDraw(_event, target) {
  const { ident } = target.dataset;
  if (!ident) throw new Error("No roll table defined");

  const table = await fromUuid(ident);
  if (!table) throw new Error(`Roll table not found for "${ident}"`);
  await table.draw({ roll: true, displayChat: true });
}

/**
 * `@Skill` enricher click handler
 *
 * @type {EventHandler}
 */
export function onSkill(event, target) {
  // Add additional options
  const options = {};
  const { skill, action, bonus, roll, info, dc } = target.dataset;
  if (!skill) throw new Error("No skill key defined");

  if (info) {
    let uuid;
    const contextSkill = _getContextSkill(target, skill);
    if (contextSkill instanceof pf1.documents.ItemPF) uuid = contextSkill.system.reference;
    else uuid = contextSkill?.reference;

    if (!uuid) throw new Error(`Journal entry not found for skill "${skill}"`);
    return void pf1.utils.openJournal(uuid);
  }

  if (action) options.action = action;
  if (roll) options.staticRoll = roll;
  if (bonus) options.bonus = bonus;
  if (dc) options.dc = parseInt(dc);

  const actors = getRelevantActors(target);

  // Roll
  for (const actor of actors) {
    actor.rollSkill(skill, foundry.utils.deepClone(options));
  }
}

/**
 * `@Skill` enricher right click handler
 *
 * @type {EventHandler}
 */
export function onSkillContextMenu(event, target) {
  const { skill: skillId } = target.dataset;

  const skill = _getContextSkill(target, skillId);

  let uuid;
  if (skill instanceof pf1.documents.ItemPF) uuid = skill.system.reference;
  else uuid = skill?.reference;

  if (!uuid) throw new Error(`Journal entry not found for skill "${skillId}"`);
  return pf1.utils.openJournal(uuid);
}

/**
 * Retrieve skill based on context
 *
 * @param {HTMLElement} target
 * @param {string} skill
 * @returns {pf1.documents.ItemPF<pf1.models.item.SkillModel> | object}
 */
function _getContextSkill(target, skill) {
  const actor = getRelevantActors(target, false, { as: "context" }).first();

  if (actor) return actor.skills.get(skill);

  return pf1.utils.packs.skills[skill];
}

/**
 * `@Use` enricher click handler
 *
 * @type {EventHandler}
 */
export function onUse(event, target) {
  // Add additional options
  const options = {};
  const { type, item: itemName, action: actionIdent, speaker } = target.dataset;
  if (!itemName) throw new Error("No item name defined");

  const actors = getRelevantActors(target);

  const collator = pf1.utils.i18n.searchCollator;

  for (const actor of actors) {
    const item = actor.items.find((item) => {
      if (type && item.type !== type) return false;
      return collator.compare(item.name, itemName) === 0;
    });

    if (!item) {
      const msg = _loc("PF1.Warning.NoItemOnActor", { actor: actor.name, item: itemName });
      ui.notifications.warn(msg, { console: false });
      console.warn("PF1 | @Use |", msg, actor);
      continue;
    }

    let itemAction;
    if (actionIdent) {
      const re = /^(?:tag:(?<actionTag>.*?)|id:(?<actionId>.*?))$/.exec(actionIdent);
      const { actionTag, actionId } = re?.groups ?? {};
      const actionName = !actionTag && !actionId ? actionIdent : null;
      itemAction = item.actions.find((act) => {
        if (actionId) return act.id === actionId;
        if (actionTag) return act.tag === actionTag;
        return collator.compare(act.name, actionName) === 0;
      });

      if (!itemAction) {
        const msg = _loc("PF1.Warning.NoActionInItem", { item: item.name, action: actionIdent });
        ui.notifications.warn(msg, { console: false });
        console.warn("PF1 | @Use |", msg, actor);
        continue;
      }

      itemAction.use();
    }
    else {
      item.use();
    }
  }
}

/**
 * `@Use` enricher right-click handler
 *
 * @type {EventHandler}
 */
export function onUseContextMenu(event, target) {
  const { type, item: itemIdentifier, action: actionIdent, speaker } = target.dataset;
  if (!itemIdentifier) throw new Error("No item name or ID defined");

  const actors = getRelevantActors(target).filter((actor) =>
    actor.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER),
  );

  const collator = pf1.utils.i18n.searchCollator;

  /**
   * Renders the item sheet for a specific item name and actor.
   *
   * @param {pf1.documents.ActorPF} actor - The actor from where to retrieve the item.
   * @param {string} itemIdentifier - The name of the item to look for.
   */
  const renderItemSheet = async (actor, itemIdentifier) => {
    /** @type {pf1.documents.ItemPF | undefined} */
    let item = await fromUuid(itemIdentifier);

    if (!item) {
      item = actor.items.find((item) => {
        if (type && item.type !== type) return false;
        return collator.compare(item.name, itemIdentifier) === 0;
      });
    }

    if (!item) {
      const msg = _loc("PF1.Warning.NoItemOnActor", { actor: actor.name, item: itemIdentifier });
      ui.notifications.warn(msg, { console: false });
      console.warn("PF1 | @Use |", msg, actor);
      return;
    }

    item.sheet?.render({ force: true });
  };

  // For one actor selected we don't need to worry much
  if (actors.size === 1) {
    const actor = actors.first();
    renderItemSheet(actor, itemIdentifier);
  }
  else {
    // On the other hand, for multiple actors we might need to let the user decide from a list
    pf1.utils.dialog
      .getActor({
        actors,
      })
      .then((actor) => {
        renderItemSheet(actor, itemIdentifier);
      });
  }
}

/**
 * Returns item action from message data and target dataset.
 *
 * @param {pf1.documents.ItemPF} item - The item from which to find the action.
 * @param {string} actionIdent - The action identifier.
 * @returns {pf1.models.components.Action | undefined} - The action if found.
 */
function _actionHandlerFindAction(item, actionIdent) {
  const re = /^(?:tag:(?<actionTag>.*?)|id:(?<actionId>.*?))$/.exec(actionIdent);
  const { actionTag, actionId } = re?.groups ?? {};
  const actionName = !actionTag && !actionId ? actionIdent : null;

  const collator = pf1.utils.i18n.searchCollator;

  return item.actions.find((act) => {
    if (actionId) return act.id === actionId;
    if (actionTag) return act.tag === actionTag;
    return collator.compare(act.name, actionName) === 0;
  });
}

/**
 * `@Action` enricher click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 * @returns {Promise<void>}
 */
export function onAction(event, target) {
  // Add additional options
  const { action: actionIdent } = target.dataset;

  const msgId = target.closest(".chat-message[data-message-id]")?.dataset.messageId;
  const msg = game.messages.get(msgId);
  const item = msg?.itemSource ?? getSheet(target)?.document;

  if (!(item instanceof Item)) {
    const warn = _loc("PF1.EnrichedText.Errors.NoItemInMessage");
    ui.notifications.warn(warn, { console: false });
    return void console.warn("PF1 | @Action |", warn, msg);
  }

  const action = _actionHandlerFindAction(item, actionIdent);
  const actor = item.actor;

  if (!action) {
    const msg = _loc("PF1.Warning.NoActionInItem", { item: item.name, actor: actor.name });
    ui.notifications.warn(msg, { console: false });
    return void console.warn("PF1 | @Action |", msg, actor);
  }

  return action.use();
}

/**
 * `@Action` enricher right-click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 * @returns {Promise<void>}
 */
export function onActionContextMenu(event, target) {
  const { action: actionIdent } = target.dataset;

  const msgId = target.closest(".chat-message[data-message-id]")?.dataset.messageId;
  const msg = game.messages.get(msgId);
  const item = msg.itemSource;

  if (!item) {
    const warn = _loc("PF1.EnrichedText.Errors.NoItemInMessage");
    ui.notifications.warn(warn, { console: false });
    return void console.warn("PF1 | @Action |", warn, msg);
  }

  const action = _actionHandlerFindAction(item, actionIdent);
  const actor = item.actor;

  if (!action) {
    const msg = _loc("PF1.Warning.NoActionInItem", { item: item.name, actor: actor.name });
    ui.notifications.warn(msg, { console: false });
    return void console.warn("PF1 | @Action |", msg, actor);
  }

  return action.sheet.render({ force: true });
}

/**
 * `@Heal` & `@Damage` enricher click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 */
export async function onHealth(event, target) {
  const { command, formula, speaker, nonlethal, wounds, vars, dual, card } = target.dataset;

  const actors = getRelevantActors(target, false);

  // Add additional options
  const options = {};
  if (nonlethal) options.asNonlethal = true;
  if (affirmative.has(dual)) options.dualHeal = true;
  if (wounds) options.asWounds = true;

  const message = getMessage(target);
  const speakerData = message ? getSpeakerData(target, message) : undefined;

  const targetRollData = vars === "target";
  let rollData;
  if (message) rollData = message.getRollData();
  else rollData = getSheet(target)?.document?.getRollData() ?? {};

  const damageTypes = [...pf1.registry.damageTypes.keys()].filter((dt) => target.dataset[dt] === "true");
  if (!damageTypes.length) damageTypes.push("untyped");

  // Generate card
  if (card) {
    const makeMessage = (roll) => {
      return {
        speaker: speakerData,
        type: "damage",
        rolls: [roll],
        // TODO: Make card flavor better
        sound: CONFIG.sounds.dice,
        system: {
          healing: command === "heal",
        },
      };
    };

    const msgs = [];
    const rollOpts = { damageType: damageTypes, healing: command === "heal" };

    // For speaker
    if (actors.size === 0) {
      const roll = await new pf1.dice.DamageRoll(formula, rollData, rollOpts).evaluate();
      const msg = makeMessage(roll);
      msgs.push(msg);
    }
    // For selected actors
    else {
      for (const actor of actors) {
        const _rollData = targetRollData ? actor.getRollData() : rollData;
        const roll = await new pf1.dice.DamageRoll(formula, _rollData, rollOpts).evaluate();

        const msg = makeMessage(roll);

        const tname = actor.token?.name ?? actor.name;
        msg.flavor = _loc("PF1.EnrichedText.Subject", { name: tname });

        msgs.push(msg);
      }
    }
    return ChatMessage.create(msgs);
  }

  const isHeal = command === "heal";

  // Apply directly (honoring `actors` from `as=speaker`/`as=sheet` and per-target `vars=target`)
  if (targetRollData && actors.size > 0) {
    const promises = [];
    for (const actor of actors) {
      const roll = await RollPF.safeRoll(formula, actor.getRollData());
      let value = roll.total;
      if (isHeal) value = -value;
      const damagePart = new pf1.models.action.DamagePartModel({
        formula,
        types: damageTypes,
      });
      damagePart.value = Math.abs(value);
      promises.push(
        pf1.documents.ActorPF.applyDamage(value, {
          ...options,
          event,
          element: target,
          targets: [actor],
          instances: [damagePart],
        }),
      );
    }
    await Promise.all(promises);
    return;
  }

  const roll = await RollPF.safeRoll(formula, rollData);
  let value = roll.total;
  if (isHeal) value = -value;

  const damagePart = new pf1.models.action.DamagePartModel({
    formula,
    types: damageTypes,
  });
  damagePart.value = Math.abs(value);

  await pf1.documents.ActorPF.applyDamage(value, {
    ...options,
    event,
    element: target,
    ...(actors.size > 0 ? { targets: [...actors] } : {}),
    instances: [damagePart],
  });
}

/**
 * `@Browse` enricher click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 */
export function onBrowse(event, target) {
  const { category, options, handler, tooltipClass, ...filters } = target.dataset;

  // TODO: Configure browser filters with options.
  // TODO: Find closest browser via Sørensen–Dice coefficient or something.

  const browser = pf1.applications.compendiums[category];

  for (const [id, value] of Object.entries(filters)) {
    filters[id] = value?.split(";").map((f) => f?.trim());
  }

  if (browser) browser.render({ force: true, focus: true, filters });
  else ui.notifications.error("PF1.EnrichedText.Errors.BrowserNotFound", { format: { category } });
}

/**
 * Handle Condition click
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 * @returns {void}
 */
export async function onCondition(event, target) {
  const { condition, toggle, remove, duration, options, vars, info } = target.dataset;

  const cond = pf1.registry.conditions.getAliased(condition);
  if (!cond) throw new Error(`Condition "${condition}" not found!`); // TODO: Error notification

  const enableConfig = !remove;

  let seconds = duration;
  // Determine duration
  if (duration && !info) {
    const [time, unit] = parseDuration(duration);
    if (time) {
      const units = {
        s: 1,
        r: CONFIG.time.roundTime,
        m: 60,
        h: 60 * 60,
      };
      seconds = time * (units[unit?.[0]] ?? CONFIG.time.roundTime);
    }
  }

  if (info) {
    /** @type {JournalEntry} */
    const journal = cond?.journal;
    if (!journal) throw new Error(`Journal entry not found for condition "${condition}"`);
    return void pf1.utils.openJournal(journal);
  }

  const targetRollData = vars === "target";
  let rollData;

  if (seconds && !Number.isFinite(seconds) && !targetRollData) {
    rollData = getMessage(target)?.getRollData();
    const roll = await RollPF.safeRoll(seconds, rollData);
    seconds = roll.total * CONFIG.time.roundTime;
  }

  const actors = getRelevantActors(target);

  for (const actor of actors) {
    let actorEnableConfig = enableConfig;
    if (!remove && seconds) {
      // Flat number
      if (Number.isFinite(seconds)) {
        actorEnableConfig = { duration: { seconds } };
      }
      // Formula duration roll (supports both `vars=target` and non-target rollData)
      else {
        const actorRollData = targetRollData ? actor.getRollData() : rollData;
        const roll = await RollPF.safeRoll(seconds, actorRollData);
        actorEnableConfig = {
          duration: { seconds: roll.total * CONFIG.time.roundTime },
        };
      }
    }

    if (toggle) {
      actor.toggleCondition(condition, actorEnableConfig, { pf1: { interactive: true } });
    }
    else {
      actor.setCondition(condition, actorEnableConfig, { pf1: { interactive: true } });
    }
  }
}

/**
 * `@Apply` enricher click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 * @returns {Promise<void>}
 */
export async function onApply(event, target) {
  const { uuid, level, vars } = target.dataset;

  const actors = getRelevantActors(target);
  if (actors.size === 0) return;

  /** @type {pf1.documents.ItemPF} */
  const sourceItem = await fromUuid(uuid);

  if (!sourceItem || !(sourceItem instanceof Item)) {
    const warn = _loc("PF1.EnrichedText.Errors.ItemNotFound");
    ui.notifications.warn(warn, { console: false });
    return void console.error("PF1 | @Apply |", warn, uuid);
  }

  // TODO: Support more types (race, class, and few others should never be here)
  if (sourceItem.type !== "buff") {
    return void ui.notifications.error(
      _loc("PF1.EnrichedText.Errors.UnsupportedItemType", { type: sourceItem.type }),
    );
  }

  // Prepare item
  const itemData = sourceItem.inCompendium
    ? game.items.fromCompendium(sourceItem, { clearFolder: true })
    : sourceItem.clone({}, { addSource: true }).toObject();

  itemData.system.active = true;

  if (!itemData._stats?.compendiumSource) {
    itemData._stats.duplicateSource ||= uuid;
  }

  let roll;
  const targetRollData = vars === "target";
  const message = getMessage(target);
  let rollData = targetRollData ? null : message?.getRollData();
  if (!targetRollData && level?.length) {
    roll = await RollPF.safeRoll(level, rollData);
    itemData.system.level = roll.total;
  }

  const promises = [];

  // Apply
  for (const actor of actors) {
    const actorItemData = foundry.utils.deepClone(itemData);

    if (targetRollData && level?.length) {
      rollData = actor.getRollData();
      roll = await RollPF.safeRoll(level, rollData);
      actorItemData.system.level = roll.total;
    }

    // Activate existing item with same source
    const old = actor.itemTypes[sourceItem.type].find(
      (i) => i._stats?.compendiumSource === uuid || i._stats?.duplicateSource === uuid,
    );

    const context = {
      actor,
      dataset: target.dataset,
      existing: old ?? null,
      message,
      rollData,
      event,
      target,
    };

    if (old) {
      const activationData = { system: { active: true } };
      if (roll) activationData.system.level = roll.total;
      pf1.utils.internal.callOldHook("pf1ApplyEnricher", "pf1.enricher.apply", false, activationData, context);
      Hooks.callAll("pf1.enricher.apply", activationData, context);
      const p = old.update(activationData);
      promises.push(p);
    }
    // Add new
    else {
      pf1.utils.internal.callOldHook("pf1ApplyEnricher", "pf1.enricher.apply", false, actorItemData, context);
      Hooks.callAll("pf1.enricher.apply", actorItemData, context);
      const p = Item.implementation.create(actorItemData, { parent: actor });
      promises.push(p);
    }
  }

  return Promise.all(promises);
}

/**
 * `@Toggle` enricher click handler
 *
 * @param {Event} event - Triggering event
 * @param {HTMLElement} target - Triggered element
 */
export async function onToggle(event, target) {
  /** @type {OnToggleData} */
  const { name, level, enable, disable, vars, type } = target.dataset;

  const actors = getRelevantActors(target);
  if (actors.size === 0) return;

  let state;
  if (enable) state = true;
  else if (disable) state = false;

  const targetRollData = vars === "target";
  const message = getMessage(target);
  let rollData = targetRollData ? null : message?.getRollData();

  for (const actor of actors) {
    let items = actor.items;
    if (type) items = actor.itemTypes[type];
    const item = items?.getName(name);

    // TODO: Attempt to find item based on source UUID

    if (item) {
      console.debug(
        `PF1 | @Toggle | Setting ${name} state to`,
        state ?? !item.activeState,
        `on ${actor.name} [${actor.uuid}]`,
      );
      // Special handling for buffs to assign level
      if (type === "buff" && level) {
        if (targetRollData) rollData = actor.getRollData();
        const roll = await RollPF.safeRoll(level, rollData);

        item.update({
          system: {
            active: state ?? !item.activeState,
            level: roll.total,
          },
        });
      }
      else {
        item.setActive(state ?? !item.activeState);
      }
    }
    else {
      console.debug(`PF1 | @Toggle | ${name} not found on ${actor.name} [${actor.uuid}]`);
      if (actors.size === 1) ui.notifications.error("PF1.EnrichedText.Errors.ItemNotFound", { localize: true });
    }
  }
}

/**
 * Text enrichers
 */
export const enrichers = [
  // @Apply
  new PF1TextEnricher(
    "apply",
    /@Apply\[(?<ident>.*?)(?:;(?<options>.*?))?\](?:\{(?<label>.*?)})?/g,
    async (match, _options) => {
      const { ident, options, label } = match.groups;

      const item = fromUuidSync(ident) ?? fromUuidSync(await findItem(ident, { type: "buff" }));

      if (!item) {
        console.warn("PF1 | @Apply | Could not find item", ident);
        return false;
      }

      const broken = !item;

      const a = createElement({ click: true, handler: "apply", options, broken });
      if (label) a.append(label);

      if (item) {
        a.dataset.name = `${_loc("DOCUMENT.Item")}: ${item.name}`;
        a.dataset.uuid = item.uuid;
        if (!label) a.append(item.name);

        generateTooltip(a);
      }

      setIcon(a, "fa-solid fa-angles-right");

      return a;
    },
    {
      click: onApply,
    },
  ),
  // @Toggle
  new PF1TextEnricher(
    "toggle",
    /@Toggle\[(?<ident>.*?)(?:;(?<options>.*?))?\](?:\{(?<label>.*?)})?/g,
    async (match, _options) => {
      const { ident, options, label } = match.groups;
      if (!ident) throw new Error("No target");

      const a = createElement({ click: true, handler: "toggle", options });

      a.dataset.name = ident.trim();

      generateTooltip(a);

      a.append(label || ident);

      if (a.dataset.enable) setIcon(a, "fa-solid fa-toggle-on");
      else if (a.dataset.disable) setIcon(a, "fa-solid fa-toggle-off");
      else setIcon(a, "fa-solid fa-shuffle");

      return a;
    },
    {
      click: onToggle,
    },
  ),
  // @Save
  new PF1TextEnricher(
    "save",
    /@Save\[(?<save>\w+)(;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,
    (match, { rollData } = {}) => {
      const { save, options, label } = match.groups;
      const a = createElement({ click: true, handler: "save", options });

      let dc = a.dataset.dc;
      // DC is not simple value
      // For supporting things like: @Save[ref;dc=15+@attributes.hd.total + 2]
      if (dc?.length && !/^\d+$/.test(dc)) {
        a.dataset.formula = dc;
        const roll = RollPF.safeRollSync(dc, rollData, { formula: dc }, {}, { minimize: true });
        dc = roll.total;
        a.dataset.dc = dc;
      }

      // TODO: Support formula for DC?

      const name = pf1.config.savingThrows[save]?.label;

      if (label) {
        a.append(label);
      }
      else {
        const title = dc?.length ? _loc("PF1.Chat.Buttons.Save", { type: name, dc }) : name;
        a.append(title);
      }

      a.dataset.type = save;
      if (dc?.length) a.dataset.sensitiveLabel = name;

      generateTooltip(a, { prefix: _loc("PF1.SavingThrow.RollLabel", { save: name }) });
      setIcon(a, "fa-solid fa-shield-halved");

      return a;
    },
    {
      click: onSave,
    },
  ),
  // @Ability
  new PF1TextEnricher(
    "ability",
    /@Ability\[(?<ability>\w+)(?:#(?<action>\w*?))?(;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,
    // TODO (jsdoc): better definition of `rollData`
    (/** @type {RegExpExecArray} */ match, /** @type {{rollData?: object}} */ { rollData }) => {
      /** @type {{ ability?: string; action?: string; label?: string; options?: string; }} */
      const { ability, action, label, options } = match.groups;

      let act;
      if (action) {
        act = pf1.registry.actions.ability.getAbility(ability)?.[action];
        if (!act) return;
      }

      /** @type {string | undefined} */
      let name = pf1.config.abilities[ability];
      if (!name) return false;

      const a = createElement({ click: true, handler: "ability", options });
      a.dataset.ability = ability;
      if (action) a.dataset.action = action;

      parseDC(a, rollData);
      const dc = a.dataset.dc;

      if (label) {
        a.append(label);
      }
      else {
        if (act) name = act.name;
        const title = dc?.length ? _loc("PF1.Chat.Buttons.Save", { type: name, dc }) : name;
        a.append(title);
      }
      if (dc?.length) a.dataset.sensitiveLabel = name;

      generateTooltip(a, { prefix: name });
      setIcon(a, "fa-solid fa-brain");

      return a;
    },
    {
      click: onAbility,
    },
  ),
  // @Skill
  new PF1TextEnricher(
    "skill",
    /@Skill\[(?<skill>\w+)(?:#(?<action>\w*?))?(;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,
    (match, { rollData }) => {
      const { action, label, options } = match.groups;
      let { skill: skillId } = match.groups;

      // TODO: Support skills on actors?
      let skl = pf1.utils.packs.skills[skillId];
      if (!skl) {
        skillId = pf1.utils.compat.getSkillId(skillId, { warn: false });
        skl = pf1.utils.packs.skills[skillId];
      }

      let act;
      if (action) {
        act = pf1.registry.actions.skill.get(`${skillId}.${action}`);
        if (!act) {
          const [mainId] = skillId.split(".", 1);
          act = pf1.registry.actions.skill.get(`${mainId}.${action}`);
        }
        if (!act) return;
      }

      const a = createElement({ click: true, handler: "skill", options });
      let name = skl?.label ?? skillId;
      a.dataset.skill = skillId;
      if (action) a.dataset.action = action;

      if (a.dataset.info) {
        const compendium = skl?.reference;
        if (!compendium) return;
        setIcon(a, "fa-solid fa-book");
      }
      else {
        setIcon(a, "fa-solid fa-hands-clapping");
      }

      parseDC(a, rollData);
      const dc = a.dataset.dc;

      if (label) {
        a.append(label);
      }
      else {
        if (act) name = act.name;
        const title = dc?.length ? _loc("PF1.Chat.Buttons.Save", { type: name, dc }) : name;
        a.append(title);
      }
      if (dc?.length) a.dataset.sensitiveLabel = name;

      generateTooltip(a, { prefix: name });

      return a;
    },
    {
      click: onSkill,
      contextMenu: onSkillContextMenu,
    },
  ),
  // @Use
  new PF1TextEnricher(
    "use",
    /@Use\[(?<item>.*?)(?:#(?<action>.*?))?(?:;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,

    (match, _options) => {
      /** @type {{ item?: string; action?: string; label?: string; options?: string; }} */
      const { item, action, label, options } = match.groups;
      const a = createElement({ click: true, handler: "use", options });

      if (label) a.append(label);
      else a.append(item?.trim());

      a.dataset.item = item?.trim();
      if (action) {
        const displayAction = action.replace(/^(id|tag):\s*/, "")?.trim();
        // TODO: pretty print action name if speaker option is enabled
        if (!label) a.append(` (${displayAction})`);
        a.dataset.action = action?.trim();
      }

      generateTooltip(a);
      setIcon(a, "fa-solid fa-trowel");

      return a;
    },
    {
      click: onUse,
      contextMenu: onUseContextMenu,
    },
  ),
  // @Action
  new PF1TextEnricher(
    "action",
    /@Action\[(?<action>.*?)(?:;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,
    (match, _options) => {
      const { action, label, options } = match.groups;
      const a = createElement({ click: true, handler: "action", options });
      // TODO: Pretty print the action name, especially if speaker option is enabled
      if (label) a.append(label);
      else a.append(action);

      a.dataset.speaker = true;
      a.dataset.action = action?.trim();

      generateTooltip(a);
      setIcon(a, "fa-solid fa-trowel");

      return a;
    },
    {
      click: onAction,
      contextMenu: onActionContextMenu,
    },
  ),
  // @Heal & @Damage
  new PF1TextEnricher(
    "health",
    /@(?<command>Heal|Damage)\[(?<formula>(?:[^[\]]|\[[^[\]]*])*?)(?:;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,
    (match, _options) => {
      const { command, formula, label, options } = match.groups;

      const aliases = {
        nl: "nonlethal",
      };

      const a = createElement({ click: true, handler: "health", options, aliases });
      a.dataset.command = command.toLowerCase();
      a.dataset.formula = formula;

      if (a.dataset.types) {
        for (const dt of pf1.registry.damageTypes.keys()) {
          if (dt === "nonlethal") continue; // Preserve nonlethal option
          delete a.dataset[dt];
        }

        for (let type of a.dataset.types.split(",")) {
          type = type.trim().toLowerCase();

          const matchEntry = [...pf1.registry.damageTypes.entries()].find(([key, dt]) => {
            if (key === type) return true; // Key match

            const name = dt.name.toLowerCase();
            if (name === type) return true; // Name match
            if (key.startsWith(type)) return true; // Partial key match
            if (name.startsWith(type)) return true; // Partial name match
          });
          const dt = matchEntry?.[0];

          if (dt) a.dataset[dt] = "true";
        }

        delete a.dataset.types;
      }

      if (a.dataset.nonlethal) {
        // Nonlethal damage does not work against wound points directly
        delete a.dataset.wounds;
      }

      if (label) a.append(label);
      else {
        a.append(
          _loc("PF1.EnrichedText.Health.Format", {
            value: formula,
            mod: a.dataset.nonlethal
              ? _loc("PF1.EnrichedText.Health.NL")
              : (a.dataset.wounds
                  ? _loc("PF1.EnrichedText.Health.Wounds")
                  : ""),
          }),
        );
      }

      generateTooltip(a, {
        card: true,
        prefix: _loc(command === "Heal" ? "PF1.Heal.Label" : "PF1.Damage.Label"),
      });

      const card = a.dataset.card === "true";

      const damageTypes = [...pf1.registry.damageTypes.keys()].filter((dt) => a.dataset[dt] === "true");

      if (!card && damageTypes.length) {
        // TODO: Currently doesn't support damage types on card generators
        for (const damageType of damageTypes) {
          setIcon(a, pf1.registry.damageTypes.get(damageType).icon);
        }
      }
      else if (a.dataset.command === "heal") setIcon(a, "fa-solid fa-heart-pulse");
      else setIcon(a, "fa-solid fa-heart-crack");

      return a;
    },
    {
      click: onHealth,
    },
  ),
  // @Browse
  new PF1TextEnricher(
    "browse",
    /@Browse\[(?<category>\w+)(?:;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,
    (match) => {
      const { category, label, options } = match.groups;
      const a = createElement({ click: true, handler: "browse", options });

      a.dataset.category = category;

      const browser = pf1.applications.compendiumBrowser.CompendiumBrowser.BROWSERS[category];
      if (!browser) return false;

      setIcon(a, "fa-solid fa-book");

      const typeLabel = _loc(browser.typeName);
      const title = _loc("PF1.EnrichedText.Browse", { value: typeLabel });

      if (label) a.append(label);
      else a.append(title);

      const prefix = label ? title : null;
      generateTooltip(a, { prefix });

      return a;
    },
    {
      click: onBrowse,
    },
  ),
  // Weight
  new PF1TextEnricher("weight", /@Weight\[(?<formula>.+?)(?:;(?<options>.*?))?\]/g, (match, rollData) => {
    const { formula, options } = match.groups;

    const a = createElement({ options });

    const isDual = !!a.dataset.dual;

    const re = /^(?<value>.+?)\s*(?<unit>lbs|kg)?$/.exec(formula);
    const { value, unit } = re?.groups ?? {};
    if (unit === "kg") {
      a.dataset.metric = "true";
      delete a.dataset.imperial;
    }
    else if (unit === "lbs") {
      a.dataset.imperial = "true";
      delete a.dataset.metric;
    }

    const sourceMetric = !!a.dataset.metric;
    const sourceImperial = !sourceMetric;

    const total = RollPF.safeRollSync(value || "0", rollData).total;

    let lbs = total,
      kg = total;

    if (sourceImperial) kg = pf1.utils.swapWeight(total, "lbs");
    if (sourceMetric) lbs = pf1.utils.swapWeight(total, "kg");

    const kgl = `${pf1.utils.limitPrecision(kg, 3)} ${pf1.config.weightUnitsShort.kg}`;
    const lbsl = `${pf1.utils.limitPrecision(lbs, 3)} ${pf1.config.weightUnitsShort.lbs}`;

    const isMetric = pf1.settings.weight.metric;

    let label;
    if (isDual) {
      if (isMetric) label = `${kgl} (${lbsl})`;
      else label = `${lbsl} (${kgl})`;
    }
    else if (isMetric) label = kgl;
    else label = lbsl;

    a.textContent = label;

    return a;
  }),
  // Distance
  new PF1TextEnricher("distance", /@Distance\[(?<formula>.+?)(?:;(?<options>.*?))?\]/g, (match, rollData) => {
    const { formula, options } = match.groups;

    const aliases = {
      m: "metric",
      i: "imperial",
      s: "sci",
    };

    const a = createElement({ options, aliases });
    const isDual = !!a.dataset.dual;

    // Non-formula value and units
    let { value, unit } = /^(?<value>\d+(?:\.\d+)?)\s*(?<unit>ft|in|mi|[kc]?m)?$/.exec(formula)?.groups ?? {};
    const isFormula = value !== formula && !unit;
    const hadUnit = !!unit;

    switch (unit) {
      case "cm":
      case "m":
      case "km":
        a.dataset.metric = "true";
        unit ||= "m";
        delete a.dataset.imperial;
        break;
      case "in":
      case "ft":
      case "mi":
        a.dataset.imperial = "true";
        unit ||= "ft";
        delete a.dataset.metric;
        break;
    }

    const sourceMetric = !!a.dataset.metric;
    unit ||= sourceMetric ? "m" : "ft";

    const exact = !!a.dataset.sci;

    let total;
    if (isFormula) {
      total = RollPF.safeRollSync(formula || "0", rollData).total;
    }
    else {
      total = Number(value);
    }

    let imperial = total;
    let metric = total;
    let imperialUnit = unit;
    let metricUnit = unit;

    if (sourceMetric) {
      [imperial, imperialUnit] = pf1.utils.swapDistance(total, unit, exact);
    }
    else {
      [metric, metricUnit] = pf1.utils.swapDistance(total, unit, exact);
    }

    const metricLabel = `${pf1.utils.limitPrecision(metric, 3)} ${pf1.config.measureUnitsShort[metricUnit]}`;
    const imperialLabel = `${pf1.utils.limitPrecision(imperial, 3)} ${pf1.config.measureUnitsShort[imperialUnit]}`;

    const isMetric = pf1.settings.distance.metric;

    a.textContent
      = (isMetric ? metricLabel : imperialLabel) + (isDual ? ` (${isMetric ? imperialLabel : metricLabel})` : "");
    a.dataset.tooltip = escapeTooltip(hadUnit ? formula : `${formula} ${unit}`);
    return a;
  }),
  // @Condition
  new PF1TextEnricher(
    "condition",
    /@Condition\[(?<condition>\w+)(?:;(?<options>.*?))?](?:\{(?<label>.*?)})?/g,
    (match) => {
      const { condition, options, label } = match.groups;

      // TODO: Find closest condition via Sørensen–Dice coefficient or something.
      let cond = pf1.registry.conditions.getAliased(condition);
      if (!cond) {
        // No direct match, find closest matching conditions and take the one with longest ID
        const condId = [
          ...pf1.registry.conditions.keys(),
          ...[...pf1.registry.conditions.values()].flatMap((e) => [...e.aliases]),
        ]
          .filter((c) => c.startsWith(condition))
          .sort((a, b) => b.length - a.length)[0];
        cond = pf1.registry.conditions.getAliased(condId);
      }
      let text = label || cond?.name || condition;

      const broken = !cond;

      const aliases = {
        disable: "remove",
      };

      const a = createElement({ click: true, handler: "condition", options, broken, aliases });
      if (!cond) a.classList.add("broken");

      a.dataset.condition = cond?.id || condition;

      if (a.dataset.info) {
        setIcon(a, "fa-solid fa-book");
        if (!cond?.journal) a.classList.add("broken");
      }
      else if (a.dataset.remove) {
        setIcon(a, "fa-solid fa-minus");
        a.dataset.tooltip = escapeTooltip(_loc("PF1.EnrichedText.Remove", { value: text }));
      }
      else if (a.dataset.toggle) {
        setIcon(a, "fa-solid fa-plus-minus");
        a.dataset.tooltip = escapeTooltip(_loc("PF1.EnrichedText.Toggle", { value: text }));
      }
      else {
        setIcon(a, "fa-solid fa-plus");
        a.dataset.tooltip = escapeTooltip(_loc("PF1.EnrichedText.Add", { value: text }));
      }

      if (a.dataset.duration) {
        let [period, , unit] = parseDuration(a.dataset.duration);
        if (!period) {
          // On parse failing, treat it as complex formula
          period = a.dataset.duration;
          unit = _loc("PF1.Time.Period.round.Label");
        }
        a.dataset.tooltip += "<br>" + escapeTooltip(_loc("PF1.EnrichedText.Condition.Duration", { unit, period }));
        text = _loc("PF1.ForDuration", {
          subject: text,
          duration: _loc("PF1.Time.Format", { value: period, unit }),
        });
      }

      a.append(text);

      return a;
    },
    {
      click: onCondition,
    },
  ),
  // @Draw
  new PF1TextEnricher(
    "draw",
    /@Draw\[(?<ident>.*?)\](?:\{(?<label>.*?)\})?/g,
    /**
     * @param {any} match
     * @param {unknown} _options
     * @returns
     */
    async (match, _options) => {
      const { ident, label } = match.groups;

      const table = fromUuidSync(ident) || game.tables.getName(ident);

      if (!table) {
        console.warn("PF1 | @Draw | Could not find roll table:", ident);
        return false;
      }

      const broken = !table;

      const a = createElement({ click: true, handler: "draw", broken });

      if (table) {
        a.dataset.name = `${_loc("DOCUMENT.RollTable")}: ${table.name}`;
        a.dataset.ident = table.uuid;

        a.append(label || table.name);

        generateTooltip(a);
      }

      setIcon(a, "fa-solid fa-th-list");

      return a;
    },
    {
      click: onDraw,
    },
  ),
  // Source
  new PF1TextEnricher("source", /@Source\[(?<ident>\w+)(?:;(?<options>.*?))?]/g, async (match, _options) => {
    const { ident, options } = match.groups;

    let source = pf1.registry.sources.get(ident);
    source ??= pf1.registry.sources.find((s) => s.abbr?.toLowerCase() === ident.toLowerCase());

    if (!source) return false;

    const a = createElement({ handler: "source", options, broken: !source });

    if (source) {
      a.append(source.name);
      let pages = a.dataset.pages;
      if (pages) {
        pages = pages.replaceAll(/,\s*/g, ", "); // Uniform comma spacing
        a.append(" ", _loc("PF1.ContentSource.Pages", { pages }));
      }

      // Tooltip
      const tips = [escapeTooltip(_loc("PF1.ContentSource.Info.ID") + ": " + source.id)];
      if (source.date) tips.push(escapeTooltip(_loc("PF1.ContentSource.Info.Release") + ": " + source.date));
      if (source.publisher) tips.push(escapeTooltip(_loc("PF1.ContentSource.Info.Publisher") + ": " + source.publisher));
      a.dataset.tooltip = tips.join("<br>");
    }

    setIcon(a, "fa-solid fa-bookmark");

    return a;
  }),
];

/**
 * Register in setup phase so modules can alter the enrichers before they're registered
 * ... and become largely immutable without deeper modification.
 * Otherwise this could be done in init phase.
 */
Hooks.once("setup", () => {
  CONFIG.TextEditor.enrichers.push(...enrichers);
});
