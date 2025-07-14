/**
 * PF1 Constant Values
 *
 * These are not intended to be modified.
 *
 * These are available via `pf1.const`.
 *
 * @module
 */

/**
 * Action type to change context mapping.
 *
 * @see {@link pf1.documents.item.ItemPF.prototype.getContextChanges}
 */
export const actionTypeToContext = /** @type {const} */ ({
  mwak: "mwdamage",
  twak: "twdamage",
  rwak: "rwdamage",
  msak: "sdamage",
  rsak: "sdamage",
  spellsave: "sdamage",
});

/**
 * Message visibility
 *
 * Message visibility mode (roll mode) to non-roll message mapping.
 *
 * This will be obsoleted by Foundry ~v13
 */
export const messageVisibility = /** @type {const} */ ({
  publicroll: "PF1.Chat.Visibility.Public",
  gmroll: "PF1.Chat.Visibility.Private",
  blindroll: "PF1.Chat.Visibility.Blind",
  selfroll: "PF1.Chat.Visibility.Self",
});

/**
 * Movement speed keys
 */
export const movementKeys = /** @type {const} */ (["land", "fly", "swim", "climb", "burrow"]);

/**
 * Step distance in internal units (ft).
 */
export const step = 5;

/**
 * Keys for senses that have distance limitations.
 */
export const rangedSenses = new Set(["dv", "ts", "ls", "bse", "bs", "sc", "tr"]);
