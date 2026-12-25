import {
  copyLegacyDocumentFlags,
  hasCurrentMigrationMarker,
  initializeStateAndDialog,
  isMigrated,
  setMigratedVersion,
} from "./migration-utils.mjs";

const ICON_MAP = /** @type {const} */ ({
  gladius: "gladius",
  "all-for-one": "all-for-one",
  "punch-blast": "punch-blast",
  "icon-range": "arrow-drunk",
  "icon-gears": "gears",
  "icon-inventory-slot": "inventory-slot",
  "icon-coins": "coins",
  "icon-weight": "weight",
  "icon-magnifying-glass": "magnifying-glass",
  "icon-wheelbarrow": "wheelbarrow",
  "icon-battle-gear": "battle-gear",
  "icon-battery-pack": "battery-pack",
  "icon-magic-palm": "magic-palm",
  "icon-hand": "hand",
  "icon-hourglass": "hourglass",
  "icon-upgrade": "upgrade",
  "icon-expense": "expense",
  "icon-spell-book": "spell-book",
  "icon-brain": "brain",
  "icon-heart-plus": "heart-plus",
  "icon-divert": "divert",
});

const RA_ICON_MAP = /** @type {const} */ ({
  "archery-target": "archery-target",
  hand: "hand",
  uncertainty: "uncertainty",
  "bomb-explosion": "gooey-impact",
  sword: "gladius",
  "spear-head": "spear-head",
  "large-hammer": "gavel",
  fire: "small-fire",
  "frost-emblem": "frozen-orb",
  "lightning-bolt": "electric",
  acid: "acid",
  "horn-call": "bugle-call",
  doubled: "doubled",
  skull: "death-skull",
  sunbeams: "sunbeams",
});

/**
 * Parse untrusted chat HTML inside an inert document (no browsing context) so inline
 * event handlers (`onerror`, `onload`) and external resource fetches never execute.
 *
 * @param {string} htmlText
 * @returns {HTMLElement | null}
 */
function parseInertHtml(htmlText) {
  const source = String(htmlText ?? "");
  if (typeof DOMParser === "function") {
    const doc = new DOMParser().parseFromString(source, "text/html");
    return doc?.body ?? null;
  }
  if (typeof document !== "undefined" && typeof document.implementation?.createHTMLDocument === "function") {
    const inertDoc = document.implementation.createHTMLDocument("");
    const container = inertDoc.createElement("div");
    container.innerHTML = source;
    return container;
  }
  return null;
}

/**
 * Migrate chat messages.
 *
 * @param {object} options - Additional options
 * @param {boolean} [options.fast=true] - Skip already migrated documents.
 * @param {boolean} [options.legacy]
 * @param {object | null} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - Emit hooks
 * @param {MigrationState} [options._state] - Internal only. State tracker.
 */
export async function migrate({ fast, legacy = false, _state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "chat" });
    Hooks.callAll("pf1.migration.start", { scope: "chat" });
  }

  // Locally generated state tracker
  const localState = !_state;
  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Chat", dialog);

  if (localState) _state.start();

  const tracker = _state.createCategory("chat", "PF1.Migration.Category.Chat", true);

  console.log("PF1 | Migration | Chat log starting...");
  tracker.start();

  tracker.setTotal(game.messages.size);
  tracker.setInvalid(game.messages.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  const updates = [];

  const applyUpdates = async (force = false) => {
    if (!force && updates.length < pf1.migrations.UPDATE_CHUNK_SIZE) return;

    try {
      console.debug("PF1 | Migration | Chat Log | Applying updates to", updates.length, "chat message(s)");
      await ChatMessage.updateDocuments(updates);
    }
    catch (err) {
      console.error("Error migrating chat messages\n", err, "\n", { updates });
    }
    updates.length = 0;

    // HACK: Yield to keep UI somewhat responsive, without this it can become completely unresponsive for a long period of time
    // This issue probably can happen with the other document types, but is especially prone to happening with messages
    await pf1.utils.yieldRender();
  };

  // Do actual migration
  // One by one migration, this is slow but works
  for (const msg of game.messages) {
    if (fast && isMigrated(msg)) {
      tracker.ignoreEntry(msg);
      continue;
    }

    tracker.startEntry(msg);
    try {
      const updateData = await _migrateMessage(msg, { legacy, commit: false });
      if (!foundry.utils.isEmpty(updateData)) {
        updateData._id = msg.id;
        updates.push(updateData);

        if (_state && updateData.type && updateData.type !== msg.type) {
          _state.typeChanges = true;
        }
      }
    }
    catch (err) {
      console.error(err, msg);
      tracker.recordError(msg, err);
    }
    tracker.finishEntry(msg);

    await applyUpdates();
  }

  await applyUpdates(true);

  // Migration complete
  console.log("PF1 | Migration | Chat log complete!");
  tracker.finish();
  if (localState) _state.finish();

  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "chat" });
    Hooks.callAll("pf1.migration.finished", { scope: "chat" });
  }
}

/**
 * Migrate specific chat message.
 *
 * Exposed only for unit testing reasons.
 *
 * @internal
 * @param {pf1.documents.ChatMessagePF} cm - Chat Message document
 * @param {object} [options] - Additional options
 * @param {boolean} [options.legacy]
 * @param {boolean} [options.commit=true] - If false, no update is performed. Returns update data instead.
 * @param {MigrationState} [options._state] - State tracker. Internal use only.
 * @returns {Promise<pf1.documents.ChatMessagePF | object | null>} - Returns null if no update is needed, promise if commit is true, object otherwise.
 */
export async function _migrateMessage(cm, { legacy = false, commit = true, _state } = {}) {
  const updateData = _migrateMessageData(cm.toObject(), { legacy });

  if (updateData.type && updateData.type !== cm.type) {
    if (_state) {
      _state.typeChanges = true;
    }
    else console.warn("Document type changed! Refresh required!");

    const systemUpdate = foundry.utils.mergeObject(cm.system.toObject(), updateData.system, { applyOperators: true });
    updateData.system = _replace(systemUpdate);
  }

  const msgActionUpdate = _migrateCardActions(cm);
  if (msgActionUpdate) foundry.utils.mergeObject(updateData, msgActionUpdate);

  if (foundry.utils.isEmpty(updateData)) return null;

  if (!hasCurrentMigrationMarker(cm)) setMigratedVersion(updateData);

  if (commit) return cm.update(updateData);
  return updateData;
}

/**
 * Migrate Chat Message data
 *
 * @param {object} cmData - Chat message data (such as result of message.toObject())
 * @param {object} [options]
 * @param {boolean} [options.legacy]
 * @returns {object} - Update data
 */
export function _migrateMessageData(cmData, { legacy = false } = {}) {
  const updateData = {};

  const flags = cmData.flags?.pf1;

  // Copy non-skipped legacy pf1 flags to pf1-next without overwriting existing values
  copyLegacyDocumentFlags(cmData, updateData);

  const metadata = flags?.metadata;
  if (metadata) {
    updateData.type = "action";

    updateData.flags ??= {};
    updateData.flags.pf1 ??= {};
    updateData.flags.pf1.metadata = _del;
    updateData.system = metadata;

    if (typeof updateData.system.item !== "object") updateData.system.item = { id: updateData.system.item };
    if (typeof updateData.system.action !== "object") updateData.system.action = { id: updateData.system.action };
  }

  const ident = flags?.identifiedInfo;
  if (ident) {
    updateData.system ??= {};
    updateData.system.item ??= {};
    updateData.system.item.identified = ident.identified ?? true;
    updateData.system.item.name = ident.name;
    updateData.system.item.description = ident.description;
    updateData.system.action ??= {};
    updateData.system.action.name = ident.actionName;
    updateData.system.action.description = ident.actionDescription;

    updateData.flags ??= {};
    updateData.flags.pf1 ??= {};
    updateData.flags.pf1.identifiedInfo = _del;
  }

  // Speed is moved to config
  if (metadata?.speed) {
    updateData.system ??= {};
    updateData.system.config ??= {};
    updateData.system.config.speed = metadata.speed;
  }

  // Skill rank reference is moved to config
  if (metadata?.skill) {
    updateData.system ??= {};
    updateData.system.config ??= {};
    updateData.system.config.rank = metadata.skill.rank;
  }

  if (flags?.subject) {
    updateData.system ??= {};
    updateData.system.subject = flags.subject;
    updateData.flags ??= {};
    updateData.flags.pf1 ??= {};
    updateData.flags.pf1.subject = _del;
  }

  if (typeof updateData.system?.subject === "string") {
    updateData.system.subject = { info: updateData.system.subject };
  }

  // Migrate rolls
  if (cmData.rolls?.length) {
    let updated = false;
    const newRolls = [];
    for (let roll of cmData.rolls) {
      roll = JSON.parse(roll);
      const newRoll = _migrateRollData(roll);
      if (newRoll) {
        roll = newRoll;
        updated = true;
      }
      newRolls.push(JSON.stringify(roll));
    }
    if (updated) {
      updateData.rolls = newRolls;
    }
  }

  // TODO: Move .system?.rolls?.attacks to .rolls
  if (cmData.system?.rolls?.attacks?.length) {
    let updated = false;
    const attacks = foundry.utils.deepClone(cmData.system.rolls.attacks);

    for (const atk of attacks) {
      if (atk.attack) {
        const updateData = _migrateRollData(atk.attack); // D20RollPF
        if (updateData) {
          atk.attack = updateData;
          updated = true;
        }
      }

      const damages = atk.damage ?? [];
      for (const [i, dmg] of damages.entries()) {
        const updateData = _migrateRollData(dmg); // DamageRoll
        if (updateData) {
          damages[i] = updateData;
          updated = true;
        }
      }
    }

    if (updated) {
      foundry.utils.setProperty(updateData, "system.rolls.attacks", attacks);
    }
  }

  // Migrate inline rolls
  if (cmData.content?.length && cmData.content.includes("inline-roll inline-result")) {
    const html = parseInertHtml(cmData.content);
    if (html) {
      let updated = false;
      for (const inlineRoll of html.querySelectorAll(".inline-roll.inline-result")) {
        const rawRoll = inlineRoll.dataset?.roll;
        if (!rawRoll?.length) continue;

        let json;
        try {
          json = JSON.parse(decodeURIComponent(rawRoll));
        }
        catch {
          continue;
        }
        const newRoll = _migrateRollData(json);
        if (newRoll) {
          inlineRoll.dataset.roll = encodeURIComponent(JSON.stringify(newRoll));
          updated = true;
        }
      }
      if (updated) {
        updateData.content = html.innerHTML;
      }
    }
  }

  // Migrate icons
  if (cmData.content?.length && (cmData.content.includes("ra-") || cmData.content.includes("icon-pf-"))) {
    const content = updateData.content ?? cmData.content;
    const html = parseInertHtml(content);
    if (html) {
      let updated = false;

      for (const [oldIcon, newIcon] of Object.entries(RA_ICON_MAP)) {
        for (const iconElement of html.querySelectorAll(`.ra.ra-${oldIcon}`)) {
          iconElement.classList.remove("icon-pf", `ra-${oldIcon}`, "ra");
          iconElement.classList.add(`pf-${newIcon}`, "pf-icon");
          updated = true;
        }
      }

      for (const [oldIcon, newIcon] of Object.entries(ICON_MAP)) {
        for (const iconElement of html.querySelectorAll(`.icon-pf.${oldIcon}`)) {
          iconElement.classList.remove("icon-pf", oldIcon);
          iconElement.classList.add(`pf-${newIcon}`, "pf-icon");
          updated = true;
        }
      }

      if (updated) {
        updateData.content = html.innerHTML;
      }
    }
  }

  return updateData;
}

/**
 * Convert old chat actions to current ones
 *
 * @param {pf1.documents.ChatMessagePF} msg
 * @returns {object | null} - Update data
 * @since PF1 v12
 */
export function _migrateCardActions(msg) {
  if (!msg?.content?.length) return null;
  const dom = parseInertHtml(msg.content);
  if (!dom) return null;

  // Primary save button; unchanged
  // const save = dom.querySelector(".card-button-group [data-action='save']");

  const content = dom.querySelector(".pf1.chat-card");
  if (!content) return null;

  // Do not trust innerHTML to be good measure of actual changes
  let modified = false;

  // Add missing toggleDescription action to header
  const header = content.querySelector("header.card-header");
  if (header) {
    const description = content.querySelector(".card-content .item-description");
    if (description && !header.dataset.action) {
      header.dataset.action = "toggleDescription";
      modified = true;
    }
  }

  const targets = content.querySelector(".attack-targets");
  if (targets) {
    // Save action
    for (const el of targets.querySelectorAll(".saving-throws .click[data-save]")) {
      // <el data-save="ref"> -> <el data-action="save" data-save="ref">
      if (!el.dataset.action) {
        el.dataset.action = "save";
        modified = true;
      }
    }

    // Show defenses
    // <el class="ac"> -> <el class="ac" data-action="showDefenses">
    for (const el of targets.querySelectorAll(".target > :is(.ac,.cmd)")) {
      if (!el.dataset.action) {
        el.dataset.action = "showDefenses";
        modified = true;
      }
    }

    // Redundant data
    // Scrub redundant <el data-gm-sensitive-uuid="..."> repeating parent <el class="target" data-uuid="...">
    for (const el of targets.querySelectorAll("[data-gm-sensitive-uuid]")) {
      const parent = el.closest(".target");
      if (parent) {
        parent.dataset.uuid ??= el.dataset.gmSensitiveUuid;
      }
      delete el.dataset.gmSensitiveUuid;
      modified = true;
    }

    // Focus target
    // <img class="target-image"> -> <img class="target-image" data-action="focusToken">
    for (const el of targets.querySelectorAll(".target-image")) {
      if (!el.dataset.action) {
        el.dataset.action = "focusToken";
        modified = true;
      }
    }
  }

  if (modified) {
    return {
      content: dom.innerHTML,
    };
  }

  return null;
}

/**
 * Migrate Roll JSON
 *
 * Creates clone of the roll object.
 *
 * @param {object} roll JSON object
 * @param {boolean} inplace - Update in-place, modifying the original object
 * @returns {object | void} - Updated roll object or undefined if nothing was changed
 */
function _migrateRollData(roll, inplace = false) {
  roll = inplace ? roll : foundry.utils.deepClone(roll);
  let updated = false;

  // Fix corrupt roll class
  if (["RollPF2", "RollPF$1"].includes(roll.class)) {
    roll.class = "RollPF";
    updated = true;
  }

  // Delve deeper into the roll object
  for (const term of roll.terms ?? []) {
    // _number used in Die terms
    if (
      term._number !== null
      && typeof term._number === "object"
      && "class" in term._number
      && "terms" in term._number
    ) {
      const updatedRoll = _migrateRollData(term._number, true);
      if (updatedRoll) updated = true;
    }
    // roll used in parenthetical terms
    if (term.roll !== null && typeof term.roll === "object" && "class" in term.roll && "terms" in term.roll) {
      const updatedRoll = _migrateRollData(term.roll, true);
      if (updatedRoll) updated = true;
    }
  }

  return updated ? roll : undefined;
}
