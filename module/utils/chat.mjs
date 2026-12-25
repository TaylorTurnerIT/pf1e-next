/**
 * Obfuscate roll details
 *
 * @param {ChatMessage} cm - Chat message instance
 * @param {HTMLElement} html - HTML element
 */
import * as PF1CONST from "../const.mjs";

export function hideRollInfo(cm, html) {
  const whisper = cm.whisper || [];
  const isBlind = whisper.length > 0 && cm.blind;
  const isVisible = whisper.length > 0 ? whisper.includes(game.user.id) || (cm.isAuthor && !isBlind) : true;
  if (isVisible) return;

  for (const el of html.querySelectorAll(".dice-formula")) {
    el.textContent = "???";
  }
  for (const el of html.querySelectorAll(".dice-total")) {
    el.textContent = "?";
  }
  for (const el of html.querySelectorAll(".dice")) {
    el.textContent = "";
  }
  for (const el of html.querySelectorAll(".success,.failure")) {
    el.classList.remove("success", "failure");
  }
}

/**
 * Generates an info block containing an item's identified info for GMs
 *
 * @remarks This HTML has to be generated in a synchronous way, as adding to a rendered chat message's content
 *          will cause erratic scrolling behaviour.
 * @param {object} info - An object containing the item's identified info
 * @param {pf1.documents.ItemPF} info.item
 * @param {pf1.models.components.Action} info.action
 * @returns {string} HTML string containing the info block
 */
function getIdentifiedBlock({ item, action } = {}) {
  return pf1.utils.handlebars.renderCachedTemplate("systems/pf1-next/templates/chat/parts/gm-description.hbs", {
    action,
    item,
    hasUniqueActionName: action?.name && item.name !== action?.name,
  });
}

/**
 * Mark the targets the target selector reported problems for when the action was used.
 *
 * @param {object} metadata - Chat message system metadata.
 * @param {HTMLElement} html - Chat message content.
 * @returns {void}
 */
function markFlaggedTargets(metadata, html) {
  const problems = metadata.targetProblems;
  if (!problems?.length) return;

  const byTarget = new Map();
  for (const problem of problems) {
    if (!byTarget.has(problem.uuid)) byTarget.set(problem.uuid, []);
    byTarget.get(problem.uuid).push(problem);
  }

  for (const [uuid, targetProblems] of byTarget) {
    const elem = html.querySelector(`.attack-targets .target[data-uuid="${CSS.escape(uuid)}"]`);
    // Target was dropped by the action's own filtering, or target display is disabled
    if (!elem) continue;

    const icon = document.createElement("i");
    icon.className = "fa-solid fa-triangle-exclamation target-flag";
    icon.dataset.tooltipText = targetProblems
      .map((problem) => pf1.applications.TargetSelector.getProblemLabel(problem))
      .join("; ");

    elem.classList.add("flagged");
    elem.append(icon);
  }
}

/**
 * Hydrate target AC / CMD cells client-side strictly for viewers who have permission to see them.
 * Keeps non-owned NPC AC/CMD out of persisted public `ChatMessage.content`.
 *
 * @param {HTMLElement} targetEl - Target container element with `data-uuid`.
 * @param {pf1.documents.ActorPF} actor - Permitted actor document.
 */
function hydrateTargetDefenseValues(targetEl, actor) {
  const attrs = actor?.system?.attributes;
  if (!attrs) return;
  const setVal = (selector, val) => {
    const el = targetEl.querySelector(selector);
    if (el && val !== undefined && val !== null) el.textContent = String(val);
  };
  setVal(".cmd .normal .value", attrs.cmd?.total);
  setVal(".cmd .flatFooted .value", attrs.cmd?.flatFootedTotal);
  setVal(".ac .normal .value", attrs.ac?.normal?.total);
  setVal(".ac .touch .value", attrs.ac?.touch?.total);
  setVal(".ac .flatFooted .value", attrs.ac?.flatFooted?.total);
}

export async function addExtraGMInfo(cm, html) {
  if (!game.user.isGM) return;

  for (const targetEl of html.querySelectorAll(".attack-targets .target[data-uuid]")) {
    const uuid = targetEl.dataset.uuid;
    if (!uuid) continue;
    let actor = fromUuidSync(uuid);
    if (actor instanceof foundry.documents.TokenDocument) actor = actor.actor;
    if (actor) hydrateTargetDefenseValues(targetEl, actor);
  }

  if (!["item", "action"].includes(cm.type)) return;

  const metadata = cm.system;

  // Flag targets the target selector took issue with
  markFlaggedTargets(metadata, html);

  // Show identified info box for GM if item was unidentified when rolled
  const { identified, id: itemId } = metadata.item;

  if (identified === false && itemId) {
    const desc = html.querySelector(".card-content > .description-body");
    if (!desc) return;
    desc.insertAdjacentHTML("beforeEnd", await getIdentifiedBlock(metadata));
  }
}

/**
 * Add GM-sensitive info for GMs and hide GM-sensitive info for players
 *
 * @param {pf1.documents.ChatMessagePF} cm - Chat message
 * @param {HTMLElement} html - Chat message content
 * @returns {void}
 */
export function hideGMSensitiveInfo(cm, html) {
  // Handle adding of GM-sensitive info. No other processing for GM
  if (game.user.isGM) return addExtraGMInfo(cm, html);

  // Hide info about unowned tokens
  for (const elem of html.querySelectorAll(".target :is(.ac,.cmd,.saving-throws)")) {
    // Quickly hide element
    elem.classList.add("hidden");

    // Then check for stuff
    const uuid = elem.closest(".target[data-uuid]")?.dataset.uuid;
    if (!uuid) continue;

    /** @type {pf1.documents.TokenDocumentPF | pf1.documents.ActorPF} */
    let actor = fromUuidSync(uuid);
    if (actor instanceof foundry.documents.TokenDocument) actor = actor.actor;

    //  Show element again, since we have permission
    if (actor?.testUserPermission?.(game.user, "OBSERVER")) {
      const targetEl = elem.closest(".target[data-uuid]");
      if (targetEl) hydrateTargetDefenseValues(targetEl, actor);
      elem.classList.remove("hidden");
    }
    // Remove element completely, since we don't have permission or target is missing and can't know
    else {
      elem.remove();
    }
  }

  const showDCs = !game.settings.get(PF1CONST.SYSTEM_ID, "obscureSaveDCs");
  if (!showDCs) for (const elem of html.querySelectorAll(".difficulty-class .threshold.sensitive")) elem.remove();

  // Message author, regardless of actor ownership, sees the rest
  if (cm.isAuthor) return;

  const actor = ChatMessage.getSpeakerActor(cm.speaker);
  // Exit if allowed to see, follow-up is for hiding info
  if (actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER)) return;

  // Hide text enricher DCs and strip hidden DC/formula/tooltip attributes
  for (const elem of html.querySelectorAll(".pf1-link[data-dc][data-sensitive-label]")) {
    for (const node of Array.from(elem.childNodes)) if (node.nodeName === "#text") node.remove();
    if (elem.children.length > 0) elem.append(" ");
    elem.append(elem.dataset.sensitiveLabel);
    delete elem.dataset.sensitiveLabel;
    delete elem.dataset.dc;
    delete elem.dataset.formula;
    delete elem.dataset.tooltip;
    delete elem.dataset.tooltipText;
    delete elem.dataset.tooltipHtml;
  }

  // Hide info
  for (const elem of html.querySelectorAll(".gm-sensitive")) elem.remove();

  // Alter GM inner texts
  for (const elem of html.querySelectorAll("[data-gm-sensitive-inner]")) {
    if (showDCs && elem.dataset.action === "save") continue;

    elem.textContent = elem.dataset.gmSensitiveInner;
    delete elem.dataset.gmSensitiveInner;
    if (!showDCs) delete elem.dataset.dc;
  }

  if (game.settings.get(PF1CONST.SYSTEM_ID, "obscureInlineRolls")) {
    // Turn rolls into raw strings
    /** @type {HTMLElement[]} */
    const inlineEls = html.querySelectorAll(".inline-roll");
    for (const elem of inlineEls) {
      if (!elem.dataset.roll) continue;

      let roll;
      try {
        roll = Roll.fromJSON(unescape(elem.dataset.roll));
      }
      catch (err) {
        console.error(`Inline roll in chat message ${cm.id} had invalid data`, err);
        continue;
      }

      const nroll = Roll.defaultImplementation.safeRollSync(String(roll.total));
      elem.dataset.roll = escape(JSON.stringify(nroll));
      elem.dataset.tooltipText = String(roll.total);
      elem.classList.add("obfuscated");
    }

    // Obfuscate simple rolls (e.g. saving throws)
    /** @type {HTMLElement[]} */
    const results = html.querySelectorAll(".dice-roll .dice-result");
    for (const result of results) {
      // Hide natural roll and bonus, leaving only total
      /** @type {HTMLElement[]} */
      const rollEls = result.querySelectorAll(".roll-total");
      for (const elem of rollEls) {
        elem.replaceChildren(
          ...[...elem.children].filter((el) => el.classList.contains("total") || el.tagName === "I"),
        );
        elem.classList.add("obfuscated");
        elem.classList.remove("has-details");

        delete elem.dataset.tooltip;
        delete elem.dataset.tooltipText;
        delete elem.dataset.tooltipHtml;
      }

      /** @type {HTMLElement[]} */
      const detailEls = result.querySelectorAll(".dice-tooltip");
      for (const elem of detailEls) {
        elem.remove();
      }
    }
  }
}

/**
 * Alter presented ammo recovery options
 *
 * @param {ChatMessage} cm - Chat message instance
 * @param {HTMLElement} html - HTML element
 */
export function alterAmmoRecovery(cm, html) {
  const recoveryData = cm.getFlag("pf1-next", "ammoRecovery");
  if (!recoveryData) return;

  for (const atkEl of html.querySelectorAll(".chat-attack")) {
    const attackIndex = atkEl.dataset.index;
    const atkData = recoveryData[attackIndex];
    if (!atkData) continue;

    for (const ammoEl of atkEl.querySelectorAll(".ammo[data-ammo-id]")) {
      const ammoId = ammoEl.dataset.ammoId;
      const ammoData = atkData[ammoId];
      if (!ammoData) continue;
      const { recovered } = ammoData;
      if (recovered === undefined) continue;
      // TODO: Disable button & track proper quantities
      // TODO: Mark partial recovery

      for (const actEl of ammoEl.querySelectorAll(".inline-action")) {
        if (recovered > 0) actEl.classList.add("recovered");
        else actEl.classList.add("recovery-failed");
      }
    }
  }
}

/**
 * Render target defense results
 *
 * @param {ChatMessage} cm - Chat message instance
 * @param {HTMLElement} html - HTML element
 */
export function alterTargetDefense(cm, html) {
  const defenseData = cm.getFlag("pf1-next", "targetDefense");
  if (!defenseData) return;

  for (const targetEl of html.querySelectorAll(".attack-targets .target[data-uuid]")) {
    const uuid = targetEl.dataset.uuid;
    const targetDefense = foundry.utils.getProperty(defenseData, uuid)?.save;
    if (!targetDefense) continue;

    // data-saving-throw is obsolete
    for (const saveEl of targetEl.querySelectorAll("[data-save],[data-saving-throw]")) {
      const save = saveEl.dataset.save || saveEl.dataset.savingThrow;
      const value = targetDefense[save];
      if (Number.isFinite(value)) {
        saveEl.querySelector(".value").textContent = value;
      }
    }
  }
}

/**
 * Remove invisible targets
 *
 * @param {ChatMessage} cm - Chat message instance
 * @param {HTMLElement} html - HTML element
 * @param {boolean} recursive - Is this recursive call?
 */
export function hideInvisibleTargets(cm, html, recursive = false) {
  const targetsElem = html.querySelector(".pf1 .attack-targets");
  if (!targetsElem) return; // No targets

  // Delay until canvas ready if it's not yet so.
  if (!canvas.ready) {
    if (recursive) return;
    targetsElem.classList.add("hidden");
    if (game.settings.get("core", "noCanvas")) {
      // Canvas disabled, remove targets
      targetsElem.remove();
    }
    else {
      Hooks.once("canvasReady", () => hideInvisibleTargets(cm, html, true));
    }
    return;
  }

  const targetElems = targetsElem.querySelectorAll(".target");
  const targets = [...targetElems].map((elem) => ({ uuid: elem.dataset.uuid, elem }));

  let hasVisible = false;
  for (const t of targets) {
    /** @type {pf1.documents.TokenDocumentPF} */
    const token = fromUuidSync(t.uuid);
    if (!token) continue;
    t.token = token.object;

    const isVisible = t.token?.isVisible;
    const isObserver = token.actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER) ?? false;

    // Hide if token invisible and user isn't observer of token
    if ((!isVisible && !isObserver) || token.isSecret) t.elem.remove();
    else hasVisible = true;
  }

  // Hide targets if there's none visible to not reveal presence of invisible targets
  if (hasVisible) targetsElem.classList.remove("hidden");
  else targetsElem.remove();
}

const getTokenByUuid = (uuid) => fromUuidSync(uuid)?.object;

/**
 * Pan to defined token
 *
 * Provided here to allow overriding the behaviour.
 *
 * @internal
 * @param {Token} token - Token to pan to
 * @param {number} [duration=250] - Animation duration
 */
export function panToToken(token, duration = 250) {
  canvas.animatePan({ ...token.center, duration });
}

/**
 * Add mouse hover interactions to targets
 *
 * @param {ChatMessage} cm - Chat message instance
 * @param {HTMLElement} html - HTML element
 */
export function addTargetCallbacks(cm, html) {
  const targetElems = html.querySelectorAll(".attack-targets .target[data-uuid]");

  const _mouseEnterCallback = (event, uuid) => getTokenByUuid(uuid)?._onHoverIn(event, { hoverOutOthers: false });

  const _mouseLeaveCallback = (event, uuid) => getTokenByUuid(uuid)?._onHoverOut(event);

  // Add callbacks
  for (const elem of targetElems) {
    const uuid = elem.dataset.uuid;
    const t = fromUuidSync(uuid);
    if (!t) continue;

    // Image element events
    const imgElem = elem.querySelector(".target-image");
    imgElem.addEventListener("pointerenter", (ev) => _mouseEnterCallback(ev, uuid), { passive: true });
    imgElem.addEventListener("pointerleave", (ev) => _mouseLeaveCallback(ev, uuid), { passive: true });
  }
}

/* Card Listeners */

/**
 * Add listeners
 *
 * @internal
 * @param {pf1.documents.ChatMessagePF} cm
 * @param {HTMLElement} html
 */
export function addListeners(cm, html) {
  pf1.canvas.attackReach.addMessageListeners(html);
}

/**
 * Parses activation for later use in the chat message.
 *
 * @todo Move to better location
 *
 * @internal
 * @param {import("@root/models/components/action").Activation} activation - Activation object.
 * @returns {string} Activation type string.
 */
export function parseActivationLabel(activation) {
  /** @type {boolean} */
  const isUnchainedActionEconomy = game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy");
  const activationTypes = isUnchainedActionEconomy
    ? pf1.config.abilityActivationTypes_unchained
    : pf1.config.abilityActivationTypes;
  const activationTypesPlural = isUnchainedActionEconomy
    ? pf1.config.abilityActivationTypesPlurals_unchained
    : pf1.config.abilityActivationTypesPlurals;

  /** @type {string} */
  const activationType = activation.type || "nonaction";
  if (activation.type === "special") {
    return activationTypes.special;
  }
  else if (activation.cost > 1 && activationTypesPlural[activationType]) {
    return [activation.cost.toString(), activationTypesPlural[activationType]].filterJoin(" ");
  }
  else {
    return [
      ["minute", "hour", "action"].includes(activationType) && activation.cost ? activation.cost.toString() : "",
      activationTypes[activationType],
    ].filterJoin(" ");
  }
}

Hooks.on("renderChatMessageHTML", messageRenderHookHandler);

/**
 * @param {pf1.documents.ChatMessagePF} msg
 * @param {HTMLElement} html
 */
function messageRenderHookHandler(msg, html) {
  try {
    messageHookPriorityHack(msg, html);
    pf1.utils.chat.addListeners(msg, html);
    messageContentVisibility(msg, html);
  }
  catch (err) {
    console.error(err);
  }
}

/**
 * Manage message content visibility
 *
 * @param {pf1.documents.ChatMessagePF} cm - Chat message instance
 * @param {HTMLElement} html - HTML element
 */
function messageContentVisibility(cm, html) {
  // Hide roll info
  pf1.utils.chat.hideRollInfo(cm, html);

  // Hide GM sensitive info
  pf1.utils.chat.hideGMSensitiveInfo(cm, html);

  // Display placeholder if no description is present.
  const desc = html.querySelector(".card-content .description-body");
  const hasDesc = Boolean(desc?.textContent.trim().length);
  if (desc && !hasDesc) {
    desc.append(_loc("PF1.NoDescription"));
  }

  // Hide non-visible targets for players
  if (!game.user.isGM) pf1.utils.chat.hideInvisibleTargets(cm, html);

  // Create target callbacks
  pf1.utils.chat.addTargetCallbacks(cm, html);

  // Alter target defense options
  pf1.utils.chat.alterTargetDefense(cm, html);

  // Automatically collapse the content if user has enabled it
  const autoCollapse = game.settings.get(PF1CONST.SYSTEM_ID, "autoCollapseItemCards");

  if (autoCollapse && hasDesc) {
    const content = html.querySelector(".card-content");
    const keepHeader = game.settings.get(PF1CONST.SYSTEM_ID, "keepCardHeader");
    const desc = content.querySelector(".description-body");

    if (keepHeader && desc) desc.classList.add("hidden");
    else content.classList.add("hidden");
  }

  // Optionally hide chat buttons
  if (game.settings.get(PF1CONST.SYSTEM_ID, "hideChatButtons")) {
    for (const button of html.querySelectorAll(".card-buttons")) button.remove();
  }

  // Alter ammo recovery options
  pf1.utils.chat.alterAmmoRecovery(cm, html);
}

/**
 * Hack for {@link pf1.documents.ChatMessagePF.renderHTML} and {@link pf1.documents.ChatMessagePF.getHTML} happening too soon or too late for modules getting the render hook.
 *
 * Replace this with proper functionality once Foundry supports it.
 * Ref: https://github.com/foundryvtt/foundryvtt/issues/12602
 *
 * @todo - Move handling to ChatMessage.system.renderHTML()
 *
 * @param {pf1.documents.ChatMessagePF} msg
 * @param {HTMLElement} html
 */
function messageHookPriorityHack(msg, html) {
  switch (msg.type) {
    case "check":
      html.classList.add("basic-check", "pf1");

      if (msg.isContentVisible && !foundry.utils.isEmpty(msg.system.notes)) {
        const noteGroups = [];

        for (const [key, notes] of Object.entries(msg.system.notes)) {
          if (notes.length === 0) continue;

          const noteConfig = pf1.config.chatNotes[key];

          noteGroups.push({
            id: key,
            header: noteConfig?.label || key,
            sort: noteConfig?.sort || 10_000,
            notes,
          });
        }

        noteGroups.sort((a, b) => a.sort - b.sort);

        const template = document.createElement("template");
        template.innerHTML = pf1.utils.handlebars.renderCachedTemplate(
          "systems/pf1-next/templates/chat/parts/message-footer.hbs",
          {
            message: msg,
            noteGroups,
          },
        );

        html.querySelector(".message-content").append(template.content);
      }
      break;
    case "damage":
      html.classList.add("damage-card", "pf1");
      break;
    case "item":
      html.classList.add("item-card", "pf1");
      break;
    case "action":
      html.classList.add("action-card", "pf1");
      if (!msg.actionSource?.actor?.isOwner) {
        const recoverAmmoButtons = html.querySelectorAll("[data-action*=recoverAmmo i]");
        for (const button of recoverAmmoButtons) {
          button.remove();
        }
      }
      break;
    default:
      if (msg.isRoll) html.classList.add("basic-roll", "pf1");
      break;
  }
}
