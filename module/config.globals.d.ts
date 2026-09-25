// Ambient/global types related to config.mjs

/**
 * Valid types for {@link pf1.models.components.Change#target}.
 *
 * At runtime, the system's defaults can be expanded by adding to {@link pf1.config.buffTargets}.
 */
type BuffTarget = keyof typeof pf1.config.buffTargets;

/**
 * Valid modifier types.
 *
 * At runtime, the system's defaults can be expanded by adding to {@link pf1.config.bonusTypes}.
 */
type ModifierType = keyof typeof pf1.config.bonusTypes;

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
type ActivationType = keyof typeof pf1.config.abilityActivationTypes;

/**
 * Ability activation types when using Unchained rules
 */
type ActivationTypeUnchained = keyof typeof pf1.config.abilityActivationTypes_unchained;

/**
 * Consumable types IDs
 */
type ConsumableType = keyof typeof pf1.config.consumableTypes;

/**
 * Feat types IDs
 */
type FeatType = keyof typeof pf1.config.featTypes;

/**
 * Ability type IDs
 */
type AbilityType = keyof typeof pf1.config.abilityTypes;

/**
 * Weapon type
 */
type WeaponType = keyof typeof pf1.config.weaponTypes;

type WeaponGroup = keyof typeof pf1.config.weaponGroups;

type WeaponProperty = keyof typeof pf1.config.weaponProperties;

/**
 * Armor type
 */
type ArmorType = keyof typeof pf1.config.armorTypes;

/**
 * Ammunition types
 */
type AmmoType = keyof typeof pf1.config.ammoTypes;

/**
 * Durations types
 */
type DurationType = keyof typeof pf1.config.timePeriods;

/**
 * Duration end events
 */
type DurationEndEvent = keyof typeof pf1.config.durationEndEvents;

/**
 * Change flags.
 */
type ChangeFlag = keyof typeof pf1.config.changeFlags;

/**
 * Weapon proficiencies
 */
type WeaponProficiency = keyof typeof pf1.config.weaponProficiencies;

/**
 * Armor proficiencies
 */
type ArmorProficiency = keyof typeof pf1.config.armorProficiencies;

/**
 * Hold types for weapons
 */
type WeaponHoldType = keyof typeof pf1.config.weaponHoldTypes;

/**
 * Alignment ID
 */
type Alignment = keyof typeof pf1.config.alignments;

/**
 * Spell school
 */
type SpellSchool = keyof typeof pf1.config.spellSchools;
/**
 * Spell Sub-school
 */
type SpellSubschool = keyof typeof pf1.config.spellSubschools;
/**
 * Spell Descriptor
 */
type SpellDescriptor = keyof typeof pf1.config.spellDescriptors;

type SpellKind = keyof typeof pf1.config.spellcasting.kind;

type CasterType = keyof typeof pf1.config.spellcasting.type;

type FlyManeuverability = keyof typeof pf1.config.flyManeuverabilities;

type Alignment = keyof typeof pf1.config.alignments;

type Size = keyof typeof pf1.config.actorSizes;

type AgeCategory = keyof typeof pf1.config.ageCategories;

type Language = keyof typeof pf1.config.languages;

type SkillId = keyof typeof pf1.config.skills;
