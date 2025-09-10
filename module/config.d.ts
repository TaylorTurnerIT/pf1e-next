export {};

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

declare module "./config.mjs" {
  type TokenSize = {
    /**
     * Width, in cells
     *
     * @defaultValue 1
     */
    w: number;
    /**
     * Height, in cells
     *
     * @defaultValue 1
     */
    h: number;
    /**
     * Scale ratio
     *
     * @defaultValue 1
     */
    scale: number;
  };
}
