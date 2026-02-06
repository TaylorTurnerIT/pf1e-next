// Ambient/global types related to config.mjs

/**
 * Valid types for the `subTarget` property of an {@link ItemChange}.
 * At runtime, the system's defaults can be expanded by adding to {@link pf1.config.buffTargets}.
 */
type BuffTarget = keyof typeof pf1.config.buffTargets;

/**
 * Valid types for the `modifier` property of an {@link ItemChange}.
 * At runtime, the system's defaults can be expanded by adding to {@link pf1.config.bonusModifiers}.
 */
type ModifierType = keyof typeof pf1.config.bonusModifiers;

/**
 * A unit system determining which measurement units are used.
 *
 * @see {@link pf1.config.measureUnits}
 */
type UnitSystem = "imperial" | "metric";

/**
 * Valid sizes for actors.
 *
 * @see {@link pf1.config.actorSizes}
 */
type ActorSize = keyof typeof pf1.config.actorSizes;

/**
 * Valid statures for actors.
 *
 * @see {@link pf1.config.actorStatures}
 */
type ActorStature = keyof typeof pf1.config.actorStatures;

/**
 * Valid target dispositions for filtering.
 */
type TargetDisposition = keyof typeof pf1.config.targetDisposition;

/**
 * Types of coins.
 *
 * Used e.g. in actors' `system.attributes.currency`.
 */
type CoinType = keyof typeof pf1.config.currencies;

/**
 * Ability IDs
 */
type AbilityId = keyof typeof pf1.config.abilities;

/**
 * Saving throw IDs
 */
type SaveId = keyof typeof pf1.config.savingThrows;

/**
 * Ability activation types
 */
type AbilityActivationTypes = keyof typeof pf1.config.abilityActivationTypes;

/**
 * Ability activation types when using Unchained rules
 */
type AbilityActivationTypesUnchained = keyof typeof pf1.config.abilityActivationTypes_unchained;

/**
 * Consumable types IDs
 */
type ConsumableTypes = keyof typeof pf1.config.consumableTypes;

/**
 * Feat types IDs
 */
type FeatTypes = keyof typeof pf1.config.featTypes;

/**
 * Ability types IDs
 */
type AbilityTypes = keyof typeof pf1.config.abilityTypes;

/**
 * Weapon types
 */
type WeaponTypes = keyof typeof pf1.config.weaponTypes;

/**
 * Ammunition types
 */
type AmmoTypes = keyof typeof pf1.config.ammoTypes;

/**
 * Duration end events
 */
type DurationEndEvents = keyof typeof pf1.config.durationEndEvents;

/**
 * Change flags.
 */
type ChangeFlags = keyof typeof pf1.config.changeFlags;

/**
 * Weapon proficiencies
 */
type WeaponProficiencies = keyof typeof pf1.config.weaponProficiencies;

/**
 * Armor proficiencies
 */
type ArmorProficiencies = keyof typeof pf1.config.armorProficiencies;

/**
 * Hold types for weapons
 */
type WeaponHoldTypes = keyof typeof pf1.config.weaponHoldTypes;
