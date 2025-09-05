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
export const rangedSenses = new Set(["lv", "dv", "ts", "ls", "bse", "bs", "sc", "tr", "ths"]);

export const distanceConversions = {
  exact: {
    in: {
      cm: 2.54,
    },
    ft: {
      cm: 30.48,
      m: 0.3048,
    },
    mi: {
      km: (5_280 * 0.3048) / 1_000,
    },
  },
  rounded: {
    ft: {
      cm: 30,
      inch: 12,
      m: 0.3,
    },
    in: {
      cm: 2.5,
    },
    mi: {
      km: 1.5,
    },
  },
};

/**
 * Item types that can share charges
 */
export const chargeSharingItems = new Set(/** @type {const} */ (["feat", "consumable", "attack", "equipment"]));

/**
 * Consumable item subtypes that can have a spell type
 */
export const spellLikeConsumables = new Set(/** @type {const} */ (["potion", "scroll", "wand", "staff"]));

/**
 * Range types that support minimum range
 */
export const minRangeType = new Set(/** @type {const} */ (["reach", "ft", "mi", "seeText"]));

/**
 * Range types that do not have definite range
 */
export const indefiniteRanges = new Set(/** @type {const} */ (["spec", "seeText", "unlimited", "personal"]));

/**
 * Durations without any time period (besides itself).
 */
export const indefiniteDurations = new Set(/** @type {const} */ (["inst", "perm"]));

/**
 * Data keys identifying health.
 */
export const healthKeys = new Set(/** @type {const} */ (["hp", "wounds", "vigor"]));

/**
 * Drag event types for system content
 *
 * @experimental
 * @readonly
 * @enum {string}
 */
export const dragTypes = /** @type {const} */ ({
  currency: "pf1Currency",
  action: "pf1Action",
  change: "pf1Change",
  source: "pf1Source",
  script: "pf1Script",
  conditional: "pf1Conditional",
});
