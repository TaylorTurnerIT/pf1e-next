/**
 * Semantic Aliases
 */

/**
 * Formula
 *
 * A string representing a formula that can be resolved by Foundry's roll evaluation.
 *
 * Not all formula fields support random elements (dice).
 *
 * @see {@link https://foundryvtt.com/article/dice/}
 * @example Half HD
 * ```
 * floor(@attributes.hd.total / 2)
 * ```
 * @example Sneak Attack damage
 * ```
 * (ceil(@class.level / 2))d6
 * ```
 */
type Formula = string & { __brand?: "Formula" };

/**
 * HTML
 */
type HTML = string & { __brand?: "HTML" };

/**
 * Freeform Text
 */
type FreeText = string & { __brand?: "Text" };

/**
 * UUID
 */
type UUID = string & { __brand?: "UUID" };

/**
 * Dot notation Data Path
 *
 * @example
 * ```
 * system.attributes.hd.total
 * ```
 */
type DataPath = string & { __brand?: "Data Path" };

/**
 * Slug
 *
 * Simple string with no spaces, special character and does not start with a number.
 */
type Slug = string & { __brand?: "Slug" };

/**
 * Actor type IDs
 */
type ActorTypes = keyof typeof MODELS.ACTOR;

/**
 * Item type IDs
 */
type ItemTypes = keyof typeof MODELS.ITEM;

/**
 * Chat message type IDs.
 */
type MessageTypes = keyof typeof MODELS.MESSAGE;

/**
 * Generic data in all documents.
 *
 * @category Foundry API
 */
type BaseDocumentData = {
  name: string;
  img: string;
  _id: string;
  system: object;
};

/**
 * Damage type IDs
 */
type DamageTypes = keyof typeof pf1.registry.DamageTypes._defaultData;

/**
 * Condition IDs
 */
type Conditions = keyof typeof pf1.registry.Conditions._defaultData;

/**
 * Creature type IDs
 */
type CreatureTypes = keyof typeof pf1.config.creatureTypes;

/**
 * Creature subtype IDs
 */
type CreatureSubtypes = keyof typeof pf1.config.creatureSubtypes;

/**
 * Material IDs
 */
type MaterialTypes = keyof typeof pf1.registry.Materials._defaultData;

/**
 * Skill ID
 */
type SkillId = string & { __brand?: "skill" };
