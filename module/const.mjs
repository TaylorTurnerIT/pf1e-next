/**
 * Constants
 *
 * These are not intended to be modified, but exist for consistent usage.
 *
 * These are available at runtime via `pf1.const`.
 *
 * @readonly
 * @module
 */

/**
 * Independent Foundry system ID for PF1e-Next.
 *
 * @readonly
 */
export const SYSTEM_ID = "pf1-next";

/**
 * Upstream system ID retained for legacy data and importer compatibility.
 *
 * @readonly
 */
export const LEGACY_SYSTEM_ID = "pf1";

/**
 * Base Foundry system asset path for PF1e-Next.
 *
 * @readonly
 */
export const SYSTEM_PATH = `systems/${SYSTEM_ID}`;

/**
 * Monotonic migration schema version decoupled from the public `game.system.version`.
 *
 * Bump this constant only when world, document, or compendium migration steps change.
 * Keeping it independent from the package version ensures releases such as `0.1.0-alpha.1`
 * or `0.1.0` do not re-trigger migrations or fail minimum-version checks against inherited
 * PF1 schema thresholds (`SUPPORTED_MINIMUM_VERSION = "0.82.5"` and `MUST_COMMIT` `11.5`/`12.0`).
 *
 * @readonly
 */
export const MIGRATION_SCHEMA_VERSION = "12.0.0";

/**
 * @readonly
 */
export const re = /** @type {const} */ ({
  traitSeparator: /\s*;\s*/g,
});

/**
 * Action type to change context mapping.
 *
 * @see {@link pf1.documents.ItemPF.getContextChanges}
 *
 * @readonly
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
 * Movement speed keys
 *
 * @readonly
 */
export const movementKeys = /** @type {const} */ (["land", "fly", "swim", "climb", "burrow"]);

/**
 * Step distance in internal units (ft).
 *
 * @readonly
 */
export const step = 5;

/**
 * Keys for senses that have distance limitations.
 *
 * @readonly
 */
export const rangedSenses = new Set(["lv", "dv", "ts", "ls", "bse", "bs", "sc", "tr", "ths"]);

// typedoc hack
const _distanceConversions = /** @type {const} */ ({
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
});

/**
 * Distance Conversions
 *
 * Used by {@link pf1.utils.swapDistance}
 *
 * @readonly
 */
export const distanceConversions = Object.freeze(_distanceConversions);

/**
 * Item types that can share charges
 *
 * @readonly
 */
export const chargeSharingItems = new Set(/** @type {const} */ (["feat", "consumable", "attack", "equipment"]));

/**
 * Consumable item subtypes that can have a spell type
 *
 * @readonly
 */
export const spellLikeConsumables = new Set(/** @type {const} */ (["potion", "scroll", "wand", "staff"]));

/**
 * Range types that support minimum range
 *
 * @readonly
 */
export const minRangeType = new Set(/** @type {const} */ (["reach", "ft", "mi", "seeText"]));

/**
 * Range types that do not have definite range
 *
 * @readonly
 */
export const indefiniteRanges = new Set(/** @type {const} */ (["spec", "seeText", "unlimited", "personal"]));

/**
 * Durations without any time period (besides itself).
 *
 * @readonly
 */
export const indefiniteDurations = new Set(/** @type {const} */ (["inst", "perm"]));

/**
 * Data keys identifying health.
 *
 * @readonly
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
  modification: "pf1Modification",
});

/**
 * Valid trait keys
 *
 * @readonly
 */
export const traitKeys = new Set(
  /** @type {const} */ ([
    "di",
    "dv",
    "ci",
    "armorProf",
    "weaponProf",
    "weaponGroups",
    "languages",
    "creatureTypes",
    "creatureSubtypes",
  ]),
);

/**
 * Error states for when an item does not meet the requirements for an attack.
 *
 * @readonly
 * @enum {number}
 */
export const ACTION_ERRORS = Object.freeze({
  NO_ACTOR_PERM: 1,
  DISABLED: 2,
  INSUFFICIENT_QUANTITY: 3,
  INSUFFICIENT_CHARGES: 4,
  MISSING_AMMO: 5,
  INSUFFICIENT_AMMO: 6,
  DISALLOWED_ACTION_TYPE: 7,
  NOT_PREPARED: 8,
});

/**
 * Error states relating to combat
 *
 * @readonly
 * @enum {number}
 */
export const COMBAT_ERRORS = Object.freeze({
  NO_COMBAT: 1,
  NO_COMBATANT: 2,
});

/**
 * Message Modes
 *
 * Foundry does not provide an enum anymore for core message modes.
 *
 * Actually this is `keyof typeof CONFIG.ChatMessage.modes` but that refuses to work.
 *
 * @hidden
 * @internal
 * @type {Record<MessageModeID, string>}
 * @enum
 */
export const messageMode = Object.freeze({
  public: "public",
  gm: "gm",
  blind: "blind",
  self: "self",
  ic: "ic",
});
