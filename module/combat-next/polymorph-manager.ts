/**
 * Pure-TypeScript PF1e-Next 1-Click Polymorph & Wild Shape Manager (Phase 2-3).
 *
 * Wired directly to `module/engine/polymorph-engine.ts` and `module/engine/bonus-ledger.ts`.
 * Zero Foundry VTT globals.
 *
 * Enforces exact PF1e RAW (CRB pp. 211-213, APG p. 98, Paizo Size-Stacking FAQ):
 * - Complete 1-click catalog covering `Beast Shape I-IV`, `Elemental Body I-IV`,
 *   `Form of the Dragon I-III`, `Plant Shape I-III`, `Giant Form I-II`, and
 *   non-polymorph size spells (`Enlarge Person`, `Reduce Person`, `Strong Jaw`).
 * - Exact Wild Shape progression including Cave Druid archetype L6 delay
 *   (`effectiveDruidLevel = druidLevel - 2`, unlocked at L6, no Plant forms).
 * - Single-Polymorph Law (switching directly between forms supersedes the prior
 *   form while preserving the original base character snapshot).
 * - Exact CRB p. 211-212 gear melding (suppresses physical armor/shield & activated
 *   items while preserving continuous wondrous items, and retains `Wild` armor AC
 *   along with ACP, ASF, and speed penalties strictly during Wild Shape per CRB p. 463).
 * - Replaces base-form biological senses and racial/base natural armor while polymorphed,
 *   applies CRB p. 212 pre-polymorph base-size ability adjustments for creatures smaller
 *   than Small or larger than Medium, and tracks spellcasting restrictions (`Natural Spell`
 *   / `Eschew Materials` exemptions per CRB pp. 123, 131, 212).
 * - Suppresses non-polymorph actual size spells (`Enlarge Person` / `Reduce Person`)
 *   while polymorphed so size bonuses never double-stack.
 * - Synthesizes natural attack routines with exact PF1e primary/secondary/single-attack
 *   Strength scaling and size attack modifiers.
 * - 1-click lossless `revertForm()` restoring the exact original character state.
 *
 * Provenance: original_book_verified: false.
 */

import {
  BonusLedger,
  type BonusLedgerEntry,
} from "../engine/bonus-ledger";
import {
  PRE_POLYMORPH_SIZE_ADJUSTMENTS,
  evaluatePolymorphState,
  filterBonusEntriesForPolymorph,
  getPrePolymorphSizeAdjustment,
  type ActiveSizeEffect,
  type EquippedGearItem,
  type PolymorphEvaluationResult,
} from "../engine/polymorph-engine";
import {
  ABILITY_KEYS,
  SpecificityTier,
  createRuleCitation,
  type AbilityKey,
  type PolymorphFormRule,
  type RuleCitation,
  type SizeKey,
} from "../engine/types";
import { scaleDamageDieBySize } from "../rules/elements/damage-dice";

/* -------------------------------------------------------------------------- */
/*  PF1e Size Tables (CRB p. 195, p. 199)                                     */
/* -------------------------------------------------------------------------- */

export interface SizeModifiers {
  readonly size: SizeKey;
  readonly acAndAttack: number;
  readonly cmbAndCmd: number;
  readonly fly: number;
  readonly stealth: number;
  readonly defaultReachFt: number;
}

export const PF1_SIZE_MODIFIERS: Readonly<Record<SizeKey, SizeModifiers>> = Object.freeze({
  fine: Object.freeze({ size: "fine", acAndAttack: 8, cmbAndCmd: -8, fly: 8, stealth: 16, defaultReachFt: 0 }),
  dim: Object.freeze({ size: "dim", acAndAttack: 4, cmbAndCmd: -4, fly: 6, stealth: 12, defaultReachFt: 0 }),
  tiny: Object.freeze({ size: "tiny", acAndAttack: 2, cmbAndCmd: -2, fly: 4, stealth: 8, defaultReachFt: 0 }),
  sm: Object.freeze({ size: "sm", acAndAttack: 1, cmbAndCmd: -1, fly: 2, stealth: 4, defaultReachFt: 5 }),
  med: Object.freeze({ size: "med", acAndAttack: 0, cmbAndCmd: 0, fly: 0, stealth: 0, defaultReachFt: 5 }),
  lg: Object.freeze({ size: "lg", acAndAttack: -1, cmbAndCmd: 1, fly: -2, stealth: -4, defaultReachFt: 10 }),
  huge: Object.freeze({ size: "huge", acAndAttack: -2, cmbAndCmd: 2, fly: -4, stealth: -8, defaultReachFt: 15 }),
  grg: Object.freeze({ size: "grg", acAndAttack: -4, cmbAndCmd: 4, fly: -6, stealth: -12, defaultReachFt: 20 }),
  col: Object.freeze({ size: "col", acAndAttack: -8, cmbAndCmd: 8, fly: -8, stealth: -16, defaultReachFt: 30 }),
});

/* -------------------------------------------------------------------------- */
/*  Polymorph Form Catalog Types & Built-In Presets                           */
/* -------------------------------------------------------------------------- */

export type PolymorphSpellFamily =
  | "beast-shape-1"
  | "beast-shape-2"
  | "beast-shape-3"
  | "beast-shape-4"
  | "elemental-body-1"
  | "elemental-body-2"
  | "elemental-body-3"
  | "elemental-body-4"
  | "form-of-the-dragon-1"
  | "form-of-the-dragon-2"
  | "form-of-the-dragon-3"
  | "plant-shape-1"
  | "plant-shape-2"
  | "plant-shape-3"
  | "giant-form-1"
  | "giant-form-2";

export type WildShapeCreatureCategory = "animal" | "elemental" | "plant" | "magical-beast" | "dragon" | "giant" | "ooze";

export interface PolymorphCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly spellFamily: PolymorphSpellFamily;
  readonly spellLevel: number;
  readonly creatureCategory: WildShapeCreatureCategory;
  /** Minimum effective Druid level required for standard Wild Shape (`null` if not a Wild Shape form). */
  readonly wildShapeMinEffectiveLevel: number | null;
  /** Minimum Cave Druid class level when unlocked via Cave Druid special ooze progression (optional). */
  readonly caveDruidMinLevel?: number | null;
  readonly citation: RuleCitation;
  readonly rule: PolymorphFormRule;
}

const CRB = (page: number): RuleCitation => createRuleCitation("Core Rulebook", { page });

function makeFormEntry(entry: Omit<PolymorphCatalogEntry, "rule"> & {
  readonly rule: Omit<PolymorphFormRule, "key" | "id" | "sourceTag" | "specificityTier" | "citation">;
}): PolymorphCatalogEntry {
  const fullRule: PolymorphFormRule = Object.freeze({
    key: "PolymorphForm",
    id: `poly:${entry.id}`,
    sourceTag: `polymorph:${entry.id}`,
    specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
    citation: entry.citation,
    ...entry.rule,
  });
  return Object.freeze({
    ...entry,
    rule: fullRule,
  });
}

/**
 * Canonical 1-click PF1e Polymorph form catalog covering Beast Shape I-IV,
 * Elemental Body I-IV, Form of the Dragon I-III, Plant Shape I-III, Giant Form I-II,
 * and Cave Druid Ooze Wild Shape.
 */
export const POLYMORPH_FORM_CATALOG: Readonly<Record<string, PolymorphCatalogEntry>> = Object.freeze({
  /* -------------------------- Beast Shape I-IV --------------------------- */
  "beast-shape-1-wolf": makeFormEntry({
    id: "beast-shape-1-wolf",
    name: "Wolf (Beast Shape I)",
    spellFamily: "beast-shape-1",
    spellLevel: 3,
    creatureCategory: "animal",
    wildShapeMinEffectiveLevel: 4,
    citation: CRB(247),
    rule: {
      subschoolTag: "beast-shape",
      formName: "Wolf (Beast Shape I)",
      targetSize: "med",
      abilityBonuses: { str: { value: 2, bonusType: "size" } },
      naturalArmorBonus: 2,
      speeds: { land: 50 },
      senses: { lowLightVision: true, scent: 30 },
      reachFt: 5,
      naturalAttacks: [
        // Beast Shape I does NOT grant Trip (requires Beast Shape II, CRB pp. 247-248)
        { name: "Bite", dice: "1d6", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "jaws" },
      ],
      specialQualities: ["low-light-vision", "scent"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "beast-shape-1-eagle": makeFormEntry({
    id: "beast-shape-1-eagle",
    name: "Eagle (Beast Shape I)",
    spellFamily: "beast-shape-1",
    spellLevel: 3,
    creatureCategory: "animal",
    wildShapeMinEffectiveLevel: 4,
    citation: CRB(247),
    rule: {
      subschoolTag: "beast-shape",
      formName: "Eagle (Beast Shape I)",
      targetSize: "sm",
      abilityBonuses: { dex: { value: 2, bonusType: "size" } },
      naturalArmorBonus: 1,
      speeds: { land: 10, fly: 30 },
      flyManeuverability: "average",
      senses: { lowLightVision: true },
      reachFt: 5,
      naturalAttacks: [
        { name: "Talon", dice: "1d4", damageTypes: ["slashing"], primary: true, count: 2, limbId: "talons" },
        { name: "Bite", dice: "1d4", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "beak" },
      ],
      specialQualities: ["low-light-vision"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "beast-shape-2-tiger": makeFormEntry({
    id: "beast-shape-2-tiger",
    name: "Dire Tiger (Beast Shape II)",
    spellFamily: "beast-shape-2",
    spellLevel: 4,
    creatureCategory: "animal",
    wildShapeMinEffectiveLevel: 6,
    citation: CRB(248),
    rule: {
      subschoolTag: "beast-shape",
      formName: "Dire Tiger (Beast Shape II)",
      targetSize: "lg",
      abilityBonuses: {
        str: { value: 4, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
      },
      naturalArmorBonus: 4,
      speeds: { land: 40 },
      senses: { lowLightVision: true, scent: 30 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Bite", dice: "2d6", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "jaws", traits: ["grab"] },
        // Bestiary 1 Dire Tiger has 2d4 claws; Beast Shape II does NOT grant Rake (requires Beast Shape III, CRB p. 248)
        { name: "Claw", dice: "2d4", damageTypes: ["bludgeoning", "slashing"], primary: true, count: 2, limbId: "foreclaws", traits: ["grab"] },
      ],
      specialQualities: ["low-light-vision", "scent", "pounce", "grab"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "beast-shape-2-bat": makeFormEntry({
    id: "beast-shape-2-bat",
    name: "Tiny Bat (Beast Shape II)",
    spellFamily: "beast-shape-2",
    spellLevel: 4,
    creatureCategory: "animal",
    wildShapeMinEffectiveLevel: 6,
    citation: CRB(248),
    rule: {
      subschoolTag: "beast-shape",
      formName: "Tiny Bat (Beast Shape II)",
      targetSize: "tiny",
      abilityBonuses: {
        dex: { value: 4, bonusType: "size" },
        str: { value: -2, bonusType: "size" },
      },
      naturalArmorBonus: 1,
      speeds: { land: 5, fly: 40 },
      flyManeuverability: "good",
      senses: { lowLightVision: true },
      reachFt: 0,
      naturalAttacks: [
        { name: "Bite", dice: "1d3", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "jaws" },
      ],
      specialQualities: ["low-light-vision"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "beast-shape-3-behemoth-hippo": makeFormEntry({
    id: "beast-shape-3-behemoth-hippo",
    name: "Behemoth Hippopotamus (Beast Shape III)",
    spellFamily: "beast-shape-3",
    spellLevel: 5,
    creatureCategory: "animal",
    wildShapeMinEffectiveLevel: 8,
    citation: CRB(248),
    rule: {
      subschoolTag: "beast-shape",
      formName: "Behemoth Hippopotamus (Beast Shape III)",
      targetSize: "huge",
      abilityBonuses: {
        str: { value: 6, bonusType: "size" },
        dex: { value: -4, bonusType: "size" },
      },
      naturalArmorBonus: 6,
      // Bestiary 2 Behemoth Hippopotamus: land 50 ft., no swim speed, no scent, no hold-breath under Beast Shape III
      speeds: { land: 50 },
      senses: { lowLightVision: true },
      reachFt: 15,
      naturalAttacks: [
        { name: "Bite", dice: "4d8", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "jaws", traits: ["grab"] },
      ],
      specialQualities: ["low-light-vision", "trample", "grab"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  // Replaces non-RAW Huge Hydra (illegal for Beast Shape IV, which caps Magical Beasts at Large, CRB p. 248)
  "beast-shape-4-chimera": makeFormEntry({
    id: "beast-shape-4-chimera",
    name: "Chimera (Beast Shape IV)",
    spellFamily: "beast-shape-4",
    spellLevel: 6,
    creatureCategory: "magical-beast",
    wildShapeMinEffectiveLevel: null,
    citation: CRB(248),
    rule: {
      subschoolTag: "beast-shape",
      formName: "Chimera (Beast Shape IV)",
      targetSize: "lg",
      abilityBonuses: {
        str: { value: 6, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 2, bonusType: "size" },
      },
      naturalArmorBonus: 6,
      speeds: { land: 30, fly: 50 },
      flyManeuverability: "poor",
      senses: { darkvision: 60, lowLightVision: true, scent: 30 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Bite (Dragon)", dice: "2d6", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "dragon-head" },
        { name: "Bite (Lion)", dice: "1d8", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "lion-head" },
        { name: "Gore", dice: "1d8", damageTypes: ["piercing"], primary: true, count: 1, limbId: "goat-head" },
        { name: "Claw", dice: "1d6", damageTypes: ["bludgeoning", "slashing"], primary: true, count: 2, limbId: "foreclaws" },
      ],
      specialQualities: ["darkvision-60", "low-light-vision", "scent"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "cave-druid-ooze-carnivorous-crystal": makeFormEntry({
    id: "cave-druid-ooze-carnivorous-crystal",
    name: "Carnivorous Crystal (Cave Druid Wild Shape)",
    spellFamily: "beast-shape-3",
    spellLevel: 5,
    creatureCategory: "ooze",
    wildShapeMinEffectiveLevel: null,
    caveDruidMinLevel: 10,
    citation: createRuleCitation("Advanced Player's Guide", { page: 98 }),
    rule: {
      subschoolTag: "wild-shape",
      formName: "Carnivorous Crystal (Cave Druid Wild Shape)",
      targetSize: "med",
      abilityBonuses: { str: { value: 4, bonusType: "size" } },
      // APG p. 98: Cave Druid ooze form grants NO natural armor bonus
      naturalArmorBonus: 0,
      // Bestiary 3 Carnivorous Crystal: speed 10 ft., climb 10 ft., slam 7d8 piercing/slashing (no supernatural subsonic hum)
      speeds: { land: 10, climb: 10 },
      senses: { blindsense: 30 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Slam", dice: "7d8", damageTypes: ["piercing", "slashing"], primary: true, count: 1, limbId: "pseudopod" },
      ],
      specialQualities: ["blindsense-30", "ooze-form", "immune-poison", "immune-sneak-attack", "immune-critical"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: true,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  // Replaces non-RAW Huge Black Pudding (illegal for Cave Druid L12 Tiny/Large ooze, APG p. 98)
  "cave-druid-ooze-gelatinous-cube": makeFormEntry({
    id: "cave-druid-ooze-gelatinous-cube",
    name: "Gelatinous Cube (Cave Druid Wild Shape)",
    spellFamily: "beast-shape-4",
    spellLevel: 6,
    creatureCategory: "ooze",
    wildShapeMinEffectiveLevel: null,
    caveDruidMinLevel: 12,
    citation: createRuleCitation("Advanced Player's Guide", { page: 98 }),
    rule: {
      subschoolTag: "wild-shape",
      formName: "Gelatinous Cube (Cave Druid Wild Shape)",
      targetSize: "lg",
      // APG p. 98 L12: as Beast Shape IV Large Magical Beast (+6 Str, -2 Dex, +2 Con) with 0 natural armor
      abilityBonuses: {
        str: { value: 6, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 2, bonusType: "size" },
      },
      naturalArmorBonus: 0,
      speeds: { land: 15 },
      senses: { blindsense: 60 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Slam", dice: "1d6", damageTypes: ["bludgeoning"], primary: true, count: 1, limbId: "pseudopod" },
      ],
      specialQualities: ["blindsense-60", "ooze-form", "immune-poison", "immune-sneak-attack", "immune-critical"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: true,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "cave-druid-ooze-ochre-jelly": makeFormEntry({
    id: "cave-druid-ooze-ochre-jelly",
    name: "Ochre Jelly (Cave Druid Wild Shape)",
    spellFamily: "beast-shape-4",
    spellLevel: 6,
    creatureCategory: "ooze",
    wildShapeMinEffectiveLevel: null,
    caveDruidMinLevel: 12,
    citation: createRuleCitation("Advanced Player's Guide", { page: 98 }),
    rule: {
      subschoolTag: "wild-shape",
      formName: "Ochre Jelly (Cave Druid Wild Shape)",
      targetSize: "lg",
      // APG p. 98 L12: as Beast Shape IV Large Magical Beast (+6 Str, -2 Dex, +2 Con), 0 NA, blindsense 60, Bestiary reach 5 ft.
      abilityBonuses: {
        str: { value: 6, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 2, bonusType: "size" },
      },
      naturalArmorBonus: 0,
      speeds: { land: 10, climb: 10 },
      senses: { blindsense: 60 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Slam", dice: "2d4", damageTypes: ["bludgeoning"], primary: true, count: 1, limbId: "pseudopod", traits: ["grab", "constrict"] },
      ],
      specialQualities: ["blindsense-60", "ooze-form", "grab", "constrict", "immune-poison", "immune-sneak-attack", "immune-critical"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: true,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  /* ------------------------- Elemental Body I-IV ------------------------- */
  "elemental-body-1-air": makeFormEntry({
    id: "elemental-body-1-air",
    name: "Small Air Elemental (Elemental Body I)",
    spellFamily: "elemental-body-1",
    spellLevel: 4,
    creatureCategory: "elemental",
    wildShapeMinEffectiveLevel: 6,
    citation: CRB(276),
    rule: {
      subschoolTag: "elemental-body",
      formName: "Small Air Elemental (Elemental Body I)",
      targetSize: "sm",
      abilityBonuses: { dex: { value: 2, bonusType: "size" } },
      naturalArmorBonus: 2,
      speeds: { fly: 60 },
      flyManeuverability: "perfect",
      senses: { darkvision: 60 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Slam", dice: "1d4", damageTypes: ["bludgeoning"], primary: true, count: 1, limbId: "body" },
      ],
      specialQualities: ["darkvision-60", "whirlwind"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "elemental-body-2-earth": makeFormEntry({
    id: "elemental-body-2-earth",
    name: "Medium Earth Elemental (Elemental Body II)",
    spellFamily: "elemental-body-2",
    spellLevel: 5,
    creatureCategory: "elemental",
    wildShapeMinEffectiveLevel: 8,
    citation: CRB(276),
    rule: {
      subschoolTag: "elemental-body",
      formName: "Medium Earth Elemental (Elemental Body II)",
      targetSize: "med",
      abilityBonuses: { str: { value: 4, bonusType: "size" } },
      naturalArmorBonus: 5,
      speeds: { land: 20, burrow: 20 },
      senses: { darkvision: 60 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Slam", dice: "1d8", damageTypes: ["bludgeoning"], primary: true, count: 1, limbId: "fists" },
      ],
      specialQualities: ["darkvision-60", "earth-glide"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "elemental-body-3-air": makeFormEntry({
    id: "elemental-body-3-air",
    name: "Large Air Elemental (Elemental Body III)",
    spellFamily: "elemental-body-3",
    spellLevel: 6,
    creatureCategory: "elemental",
    wildShapeMinEffectiveLevel: 10,
    citation: CRB(277),
    rule: {
      subschoolTag: "elemental-body",
      formName: "Large Air Elemental (Elemental Body III)",
      targetSize: "lg",
      abilityBonuses: {
        str: { value: 2, bonusType: "size" },
        dex: { value: 4, bonusType: "size" },
      },
      naturalArmorBonus: 4,
      speeds: { fly: 60 },
      flyManeuverability: "perfect",
      senses: { darkvision: 60 },
      reachFt: 10,
      naturalAttacks: [
        { name: "Slam", dice: "1d8", damageTypes: ["bludgeoning"], primary: true, count: 2, limbId: "arms" },
      ],
      specialQualities: ["darkvision-60", "whirlwind", "immune-bleed", "immune-critical", "immune-sneak-attack"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "elemental-body-4-earth": makeFormEntry({
    id: "elemental-body-4-earth",
    name: "Huge Earth Elemental (Elemental Body IV)",
    spellFamily: "elemental-body-4",
    spellLevel: 7,
    creatureCategory: "elemental",
    wildShapeMinEffectiveLevel: 12,
    citation: CRB(277),
    rule: {
      subschoolTag: "elemental-body",
      formName: "Huge Earth Elemental (Elemental Body IV)",
      targetSize: "huge",
      abilityBonuses: {
        str: { value: 8, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 4, bonusType: "size" },
      },
      naturalArmorBonus: 6,
      speeds: { land: 20, burrow: 20 },
      senses: { darkvision: 60 },
      reachFt: 15,
      naturalAttacks: [
        { name: "Slam", dice: "2d8", damageTypes: ["bludgeoning"], primary: true, count: 2, limbId: "fists" },
      ],
      // CRB p. 277: Elemental Body IV grants DR 5/—
      specialQualities: ["darkvision-60", "earth-glide", "dr-5-untyped", "immune-bleed", "immune-critical", "immune-sneak-attack"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  /* ----------------------- Form of the Dragon I-III ---------------------- */
  "form-of-the-dragon-1-gold": makeFormEntry({
    id: "form-of-the-dragon-1-gold",
    name: "Medium Gold Dragon (Form of the Dragon I)",
    spellFamily: "form-of-the-dragon-1",
    spellLevel: 6,
    creatureCategory: "dragon",
    wildShapeMinEffectiveLevel: null,
    citation: CRB(286),
    rule: {
      subschoolTag: "form-of-the-dragon",
      formName: "Medium Gold Dragon (Form of the Dragon I)",
      targetSize: "med",
      abilityBonuses: {
        str: { value: 4, bonusType: "size" },
        con: { value: 2, bonusType: "size" },
      },
      naturalArmorBonus: 4,
      speeds: { land: 40, fly: 60, swim: 60 },
      flyManeuverability: "poor",
      // CRB p. 286: Form of the Dragon I grants darkvision 60 ft. (blindsense requires FotD III)
      senses: { darkvision: 60 },
      reachFt: 5,
      naturalAttacks: [
        { name: "Bite", dice: "1d8", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "jaws" },
        { name: "Claw", dice: "1d6", damageTypes: ["bludgeoning", "slashing"], primary: true, count: 2, limbId: "foreclaws" },
        { name: "Wing", dice: "1d4", damageTypes: ["bludgeoning"], primary: false, count: 2, limbId: "wings" },
      ],
      specialQualities: ["breath-weapon-6d8-fire", "resist-fire-20", "vulnerability-cold", "darkvision-60"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "form-of-the-dragon-2-red": makeFormEntry({
    id: "form-of-the-dragon-2-red",
    name: "Large Red Dragon (Form of the Dragon II)",
    spellFamily: "form-of-the-dragon-2",
    spellLevel: 7,
    creatureCategory: "dragon",
    wildShapeMinEffectiveLevel: null,
    citation: CRB(286),
    rule: {
      subschoolTag: "form-of-the-dragon",
      formName: "Large Red Dragon (Form of the Dragon II)",
      targetSize: "lg",
      abilityBonuses: {
        str: { value: 6, bonusType: "size" },
        con: { value: 4, bonusType: "size" },
      },
      naturalArmorBonus: 6,
      speeds: { land: 40, fly: 90 },
      flyManeuverability: "poor",
      // CRB p. 286: Form of the Dragon II grants darkvision 60 ft. (no blindsense) and resist 30 (not immunity)
      senses: { darkvision: 60 },
      reachFt: 10,
      naturalAttacks: [
        { name: "Bite", dice: "2d6", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "jaws" },
        { name: "Claw", dice: "1d8", damageTypes: ["bludgeoning", "slashing"], primary: true, count: 2, limbId: "foreclaws" },
        { name: "Wing", dice: "1d6", damageTypes: ["bludgeoning"], primary: false, count: 2, limbId: "wings" },
        { name: "Tail Slap", dice: "1d8", damageTypes: ["bludgeoning"], primary: false, count: 1, limbId: "tail" },
      ],
      specialQualities: ["breath-weapon-8d8-fire", "resist-fire-30", "vulnerability-cold", "dr-5-magic", "darkvision-60"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "form-of-the-dragon-3-gold": makeFormEntry({
    id: "form-of-the-dragon-3-gold",
    name: "Huge Gold Dragon (Form of the Dragon III)",
    spellFamily: "form-of-the-dragon-3",
    spellLevel: 8,
    creatureCategory: "dragon",
    wildShapeMinEffectiveLevel: null,
    citation: CRB(286),
    rule: {
      subschoolTag: "form-of-the-dragon",
      formName: "Huge Gold Dragon (Form of the Dragon III)",
      targetSize: "huge",
      abilityBonuses: {
        str: { value: 10, bonusType: "size" },
        con: { value: 8, bonusType: "size" },
      },
      naturalArmorBonus: 8,
      speeds: { land: 40, fly: 120, swim: 60 },
      flyManeuverability: "poor",
      // CRB p. 286: Form of the Dragon III grants darkvision 120 ft. and blindsense 60 ft.
      senses: { darkvision: 120, blindsense: 60 },
      reachFt: 15,
      naturalAttacks: [
        { name: "Bite", dice: "2d8", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "jaws" },
        { name: "Claw", dice: "2d6", damageTypes: ["bludgeoning", "slashing"], primary: true, count: 2, limbId: "foreclaws" },
        { name: "Wing", dice: "1d8", damageTypes: ["bludgeoning"], primary: false, count: 2, limbId: "wings" },
        { name: "Tail Slap", dice: "2d6", damageTypes: ["bludgeoning"], primary: false, count: 1, limbId: "tail" },
      ],
      specialQualities: ["breath-weapon-12d8-fire", "immune-fire", "vulnerability-cold", "dr-10-magic", "frightful-presence", "darkvision-120", "blindsense-60"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  /* -------------------------- Plant Shape I-III -------------------------- */
  // Replaces non-RAW Large Assassin Vine (illegal for Plant Shape I, which caps at Small/Medium, CRB p. 321)
  "plant-shape-1-yellow-musk-creeper": makeFormEntry({
    id: "plant-shape-1-yellow-musk-creeper",
    name: "Yellow Musk Creeper (Plant Shape I)",
    spellFamily: "plant-shape-1",
    spellLevel: 5,
    creatureCategory: "plant",
    wildShapeMinEffectiveLevel: 8,
    citation: CRB(321),
    rule: {
      subschoolTag: "plant-shape",
      formName: "Yellow Musk Creeper (Plant Shape I)",
      targetSize: "med",
      abilityBonuses: {
        str: { value: 2, bonusType: "size" },
        con: { value: 2, bonusType: "size" },
      },
      naturalArmorBonus: 2,
      // Bestiary 1 Yellow Musk Creeper: Medium plant, speed 5 ft., tendril 1d4, no energy resistance under Plant Shape I
      speeds: { land: 5 },
      senses: { lowLightVision: true },
      reachFt: 5,
      naturalAttacks: [
        { name: "Tendril", dice: "1d4", damageTypes: ["bludgeoning"], primary: true, count: 1, limbId: "tendril" },
      ],
      specialQualities: ["low-light-vision"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "plant-shape-2-shambling-mound": makeFormEntry({
    id: "plant-shape-2-shambling-mound",
    name: "Shambling Mound (Plant Shape II)",
    spellFamily: "plant-shape-2",
    spellLevel: 6,
    creatureCategory: "plant",
    wildShapeMinEffectiveLevel: 10,
    citation: CRB(321),
    rule: {
      subschoolTag: "plant-shape",
      formName: "Shambling Mound (Plant Shape II)",
      targetSize: "lg",
      abilityBonuses: {
        str: { value: 4, bonusType: "size" },
        con: { value: 2, bonusType: "size" },
      },
      naturalArmorBonus: 4,
      speeds: { land: 20, swim: 20 },
      senses: { darkvision: 60, lowLightVision: true },
      reachFt: 10,
      naturalAttacks: [
        { name: "Slam", dice: "2d6", damageTypes: ["bludgeoning"], primary: true, count: 2, limbId: "vines", traits: ["grab", "constrict"] },
      ],
      // CRB p. 321 Plant Shape II grants resist 20 electricity (capped from immunity) and resist 10 fire
      specialQualities: ["darkvision-60", "low-light-vision", "grab", "constrict", "resist-electricity-20", "resist-fire-10"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "plant-shape-3-treant": makeFormEntry({
    id: "plant-shape-3-treant",
    name: "Treant (Plant Shape III)",
    spellFamily: "plant-shape-3",
    spellLevel: 7,
    creatureCategory: "plant",
    wildShapeMinEffectiveLevel: 12,
    citation: CRB(321),
    rule: {
      subschoolTag: "plant-shape",
      formName: "Treant (Plant Shape III)",
      targetSize: "huge",
      abilityBonuses: {
        str: { value: 8, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 4, bonusType: "size" },
      },
      naturalArmorBonus: 6,
      speeds: { land: 30 },
      // Bestiary 1 Treant: low-light vision only (no darkvision), full DR 10/slashing, vulnerability to fire
      senses: { lowLightVision: true },
      reachFt: 15,
      naturalAttacks: [
        { name: "Slam", dice: "2d6", damageTypes: ["bludgeoning"], primary: true, count: 2, limbId: "branches" },
      ],
      specialQualities: ["low-light-vision", "dr-10-slashing", "trample", "vulnerability-fire"],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  /* --------------------------- Giant Form I-II --------------------------- */
  "giant-form-1-fire-giant": makeFormEntry({
    id: "giant-form-1-fire-giant",
    name: "Fire Giant (Giant Form I)",
    spellFamily: "giant-form-1",
    spellLevel: 7,
    creatureCategory: "giant",
    wildShapeMinEffectiveLevel: null,
    citation: CRB(290),
    rule: {
      subschoolTag: "giant-form",
      formName: "Fire Giant (Giant Form I)",
      targetSize: "lg",
      abilityBonuses: {
        str: { value: 6, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 4, bonusType: "size" },
      },
      naturalArmorBonus: 4,
      speeds: { land: 40 },
      senses: { lowLightVision: true },
      reachFt: 10,
      naturalAttacks: [
        { name: "Slam", dice: "1d8", damageTypes: ["bludgeoning"], primary: true, count: 2, limbId: "fists" },
      ],
      // CRB p. 290 Giant Form I: rock catching + rock throwing + resist fire 20 + vulnerability to cold
      specialQualities: ["low-light-vision", "resist-fire-20", "vulnerability-cold", "rock-catching", "rock-throwing"],
      // Humanoid polymorph resizes worn gear instead of melding (CRB p. 212)
      meldGearPolicy: "resize-keep-worn",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),

  "giant-form-2-storm-giant": makeFormEntry({
    id: "giant-form-2-storm-giant",
    name: "Storm Giant (Giant Form II)",
    spellFamily: "giant-form-2",
    spellLevel: 8,
    creatureCategory: "giant",
    wildShapeMinEffectiveLevel: null,
    citation: CRB(290),
    rule: {
      subschoolTag: "giant-form",
      formName: "Storm Giant (Giant Form II)",
      targetSize: "huge",
      abilityBonuses: {
        str: { value: 8, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 6, bonusType: "size" },
      },
      naturalArmorBonus: 6,
      // CRB p. 290 Giant Form II grants +10 ft. enhancement bonus to speed (Storm Giant 50/40 -> 60/50); Storm Giants lack rock throwing
      speeds: { land: 60, swim: 50 },
      senses: { lowLightVision: true },
      reachFt: 15,
      naturalAttacks: [
        { name: "Slam", dice: "2d6", damageTypes: ["bludgeoning"], primary: true, count: 2, limbId: "fists" },
      ],
      specialQualities: ["low-light-vision", "immune-electricity", "speed-enhancement-10"],
      meldGearPolicy: "resize-keep-worn",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    },
  }),
});

/* -------------------------------------------------------------------------- */
/*  Non-Polymorph Size Spells (Enlarge Person / Reduce Person / Strong Jaw)   */
/* -------------------------------------------------------------------------- */

export interface SizeSpellPreset {
  readonly id: "enlarge-person" | "reduce-person" | "strong-jaw";
  readonly name: string;
  readonly sizeEffect: ActiveSizeEffect;
  readonly bonusEntries: readonly BonusLedgerEntry[];
  readonly citation: RuleCitation;
}

export const NON_POLYMORPH_SIZE_SPELLS: Readonly<Record<SizeSpellPreset["id"], SizeSpellPreset>> = Object.freeze({
  "enlarge-person": Object.freeze({
    id: "enlarge-person",
    name: "Enlarge Person",
    sizeEffect: Object.freeze({
      id: "spell:enlarge-person",
      name: "Enlarge Person",
      sourceTag: "spell:enlarge_person",
      kind: "actual",
      sizeStepDelta: 1,
      isPolymorphSource: false,
    }),
    bonusEntries: Object.freeze([
      {
        id: "spell:enlarge-person",
        target: "str",
        value: 2,
        bonusType: "size",
        sourceTag: "spell:enlarge_person",
        sourceLabel: "Enlarge Person",
      },
      {
        id: "spell:enlarge-person",
        target: "dex",
        value: -2,
        bonusType: "size",
        sourceTag: "spell:enlarge_person",
        sourceLabel: "Enlarge Person",
      },
    ]),
    citation: CRB(278),
  }),

  "reduce-person": Object.freeze({
    id: "reduce-person",
    name: "Reduce Person",
    sizeEffect: Object.freeze({
      id: "spell:reduce-person",
      name: "Reduce Person",
      sourceTag: "spell:reduce_person",
      kind: "actual",
      sizeStepDelta: -1,
      isPolymorphSource: false,
    }),
    bonusEntries: Object.freeze([
      {
        id: "spell:reduce-person",
        target: "dex",
        value: 2,
        bonusType: "size",
        sourceTag: "spell:reduce_person",
        sourceLabel: "Reduce Person",
      },
      {
        id: "spell:reduce-person",
        target: "str",
        value: -2,
        bonusType: "size",
        sourceTag: "spell:reduce_person",
        sourceLabel: "Reduce Person",
      },
    ]),
    citation: CRB(330),
  }),

  "strong-jaw": Object.freeze({
    id: "strong-jaw",
    name: "Strong Jaw",
    sizeEffect: Object.freeze({
      id: "spell:strong-jaw",
      name: "Strong Jaw",
      sourceTag: "spell:strong_jaw",
      kind: "effective",
      sizeStepDelta: 2,
      isPolymorphSource: false,
    }),
    bonusEntries: Object.freeze([]),
    citation: createRuleCitation("Advanced Player's Guide", { page: 247 }),
  }),
});

/* -------------------------------------------------------------------------- */
/*  Wild Shape Progression & Cave Druid L6 Delay Check                        */
/* -------------------------------------------------------------------------- */

export interface WildShapeEligibilityInput {
  readonly druidLevel: number;
  readonly archetype?: "standard" | "cave-druid" | string;
  readonly form: string | PolymorphCatalogEntry;
}

export interface WildShapeEligibilityResult {
  readonly eligible: boolean;
  readonly druidLevel: number;
  readonly effectiveWildShapeLevel: number;
  readonly requiredDruidLevel: number | null;
  readonly archetype: string;
  readonly reason:
    | "eligible"
    | "unknown-form"
    | "wild-shape-not-unlocked"
    | "cave-druid-wild-shape-delayed-to-level-6"
    | "cave-druid-cannot-assume-plant-form"
    | "not-a-wild-shape-form"
    | "insufficient-druid-level";
}

function isCaveDruidArchetype(archetype?: string): boolean {
  if (!archetype) return false;
  const norm = archetype.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return norm === "cave-druid" || norm === "cavedruid";
}

/**
 * Verifies Wild Shape form eligibility per CRB p. 51 and APG p. 98 (Cave Druid):
 * - Standard Druid unlocks Wild Shape at Level 4 (`effective = druidLevel`).
 * - Cave Druid delays Wild Shape unlock to **Level 6** with `effective = druidLevel - 2`,
 *   forbids Plant Shape forms, and adds Ooze forms at Level 10/12.
 */
export function checkWildShapeEligibility(
  input: WildShapeEligibilityInput,
): WildShapeEligibilityResult {
  const level = Math.max(0, Math.floor(input.druidLevel));
  const caveDruid = isCaveDruidArchetype(input.archetype);
  const archetypeName = caveDruid ? "cave-druid" : (input.archetype?.trim() || "standard");

  const entry = typeof input.form === "string"
    ? POLYMORPH_FORM_CATALOG[input.form]
    : input.form;

  if (!entry) {
    return {
      eligible: false,
      druidLevel: level,
      effectiveWildShapeLevel: caveDruid ? (level >= 6 ? level - 2 : 0) : (level >= 4 ? level : 0),
      requiredDruidLevel: null,
      archetype: archetypeName,
      reason: "unknown-form",
    };
  }

  if (caveDruid) {
    if (level < 6) {
      return {
        eligible: false,
        druidLevel: level,
        effectiveWildShapeLevel: 0,
        requiredDruidLevel: 6,
        archetype: archetypeName,
        reason: "cave-druid-wild-shape-delayed-to-level-6",
      };
    }

    const effective = level - 2;
    if (entry.creatureCategory === "plant") {
      return {
        eligible: false,
        druidLevel: level,
        effectiveWildShapeLevel: effective,
        requiredDruidLevel: null,
        archetype: archetypeName,
        reason: "cave-druid-cannot-assume-plant-form",
      };
    }

    if (entry.creatureCategory === "ooze" && entry.caveDruidMinLevel) {
      const eligible = level >= entry.caveDruidMinLevel;
      return {
        eligible,
        druidLevel: level,
        effectiveWildShapeLevel: effective,
        requiredDruidLevel: entry.caveDruidMinLevel,
        archetype: archetypeName,
        reason: eligible ? "eligible" : "insufficient-druid-level",
      };
    }

    if (entry.wildShapeMinEffectiveLevel === null) {
      return {
        eligible: false,
        druidLevel: level,
        effectiveWildShapeLevel: effective,
        requiredDruidLevel: null,
        archetype: archetypeName,
        reason: "not-a-wild-shape-form",
      };
    }

    const requiredDruidLevel = entry.wildShapeMinEffectiveLevel + 2;
    const eligible = effective >= entry.wildShapeMinEffectiveLevel;
    return {
      eligible,
      druidLevel: level,
      effectiveWildShapeLevel: effective,
      requiredDruidLevel,
      archetype: archetypeName,
      reason: eligible ? "eligible" : "insufficient-druid-level",
    };
  }

  // Standard Druid (CRB p. 51)
  if (level < 4) {
    return {
      eligible: false,
      druidLevel: level,
      effectiveWildShapeLevel: 0,
      requiredDruidLevel: 4,
      archetype: archetypeName,
      reason: "wild-shape-not-unlocked",
    };
  }

  if (entry.wildShapeMinEffectiveLevel === null) {
    return {
      eligible: false,
      druidLevel: level,
      effectiveWildShapeLevel: level,
      requiredDruidLevel: null,
      archetype: archetypeName,
      reason: "not-a-wild-shape-form",
    };
  }

  const eligible = level >= entry.wildShapeMinEffectiveLevel;
  return {
    eligible,
    druidLevel: level,
    effectiveWildShapeLevel: level,
    requiredDruidLevel: entry.wildShapeMinEffectiveLevel,
    archetype: archetypeName,
    reason: eligible ? "eligible" : "insufficient-druid-level",
  };
}

/* -------------------------------------------------------------------------- */
/*  Actor State, Natural Attack Synthesis & 1-Click Apply / Revert            */
/* -------------------------------------------------------------------------- */

export interface PolymorphSpellcastingRestrictions {
  readonly canSpeak: boolean;
  readonly canPerformSomatic: boolean;
  readonly canAccessMaterialComponents: boolean;
  readonly canBypassInexpensiveMaterials: boolean;
  readonly verbalRestricted: boolean;
  readonly somaticRestricted: boolean;
  readonly materialRestricted: boolean;
  readonly exemptionsApplied: readonly ("natural-spell" | "eschew-materials")[];
  readonly summary: string;
}

/**
 * Evaluates CRB pp. 123, 131, 212 spellcasting component restrictions while polymorphed:
 * - Animals, Magical Beasts, Plants, Oozes, Vermin lack speech and somatic hands (unless Natural Spell in Wild Shape).
 * - Dragons and Elementals can speak and perform somatic gestures, though melded gear blocks material/focus components.
 * - Humanoid/Giant forms (`resize-keep-worn`) keep speech, hands, and gear access.
 * - `Natural Spell` waives verbal, somatic, and material/focus restrictions strictly during Wild Shape (CRB p. 131).
 * - `Eschew Materials` waives inexpensive (`<= 1 gp`) material components even when gear is melded (CRB p. 123).
 */
export function evaluatePolymorphSpellcastingRestrictions(
  formOrEntry: PolymorphCatalogEntry | PolymorphFormRule | null,
  options: {
    readonly isWildShape?: boolean;
    readonly hasNaturalSpell?: boolean;
    readonly hasEschewMaterials?: boolean;
  } = {},
): PolymorphSpellcastingRestrictions {
  if (!formOrEntry) {
    return {
      canSpeak: true,
      canPerformSomatic: true,
      canAccessMaterialComponents: true,
      canBypassInexpensiveMaterials: Boolean(options.hasEschewMaterials),
      verbalRestricted: false,
      somaticRestricted: false,
      materialRestricted: false,
      exemptionsApplied: options.hasEschewMaterials ? ["eschew-materials"] : [],
      summary: "Normal spellcasting",
    };
  }

  const isEntry = "rule" in formOrEntry;
  const rule: PolymorphFormRule = isEntry ? formOrEntry.rule : formOrEntry;
  const normSubschool = String(rule.subschoolTag ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  const isHumanoidSubschool =
    normSubschool === "alter-self"
    || normSubschool.startsWith("fey-form")
    || normSubschool.startsWith("undead-anatomy");
  const category: WildShapeCreatureCategory | "humanoid" = isEntry
    ? formOrEntry.creatureCategory
    : (normSubschool === "giant-form"
      ? "giant"
      : (normSubschool === "form-of-the-dragon"
        ? "dragon"
        : (normSubschool === "elemental-body"
          ? "elemental"
          : (normSubschool === "plant-shape"
            ? "plant"
            : (isHumanoidSubschool ? "humanoid" : "animal")))));

  const keepsGear = rule.meldGearPolicy === "resize-keep-worn" || rule.meldGearPolicy === "keep-all";
  let canSpeak = keepsGear || category === "giant" || category === "humanoid" || category === "dragon" || category === "elemental";
  let canPerformSomatic = keepsGear || category === "giant" || category === "humanoid" || category === "dragon" || category === "elemental";
  let canAccessMaterialComponents = keepsGear;

  const exemptionsApplied: Array<"natural-spell" | "eschew-materials"> = [];
  const naturalSpellApplies = Boolean(options.isWildShape && options.hasNaturalSpell);
  if (naturalSpellApplies) {
    canSpeak = true;
    canPerformSomatic = true;
    canAccessMaterialComponents = true;
    exemptionsApplied.push("natural-spell");
  }

  const canBypassInexpensiveMaterials = Boolean(canAccessMaterialComponents || options.hasEschewMaterials);
  if (options.hasEschewMaterials) {
    exemptionsApplied.push("eschew-materials");
  }

  const verbalRestricted = !canSpeak;
  const somaticRestricted = !canPerformSomatic;
  const materialRestricted = !canAccessMaterialComponents;

  let summary: string;
  if (!verbalRestricted && !somaticRestricted && !materialRestricted) {
    summary = naturalSpellApplies
      ? "Unrestricted (Natural Spell active in Wild Shape)"
      : "Unrestricted (speech, somatic, and gear retained)";
  } else {
    const blocked: string[] = [];
    if (verbalRestricted) blocked.push("Verbal");
    if (somaticRestricted) blocked.push("Somatic");
    if (materialRestricted) {
      blocked.push(options.hasEschewMaterials ? "Costly Material/Focus" : "Material/Focus");
    }
    summary = `Restricted: ${blocked.join(", ")}`;
  }

  return {
    canSpeak,
    canPerformSomatic,
    canAccessMaterialComponents,
    canBypassInexpensiveMaterials,
    verbalRestricted,
    somaticRestricted,
    materialRestricted,
    exemptionsApplied,
    summary,
  };
}

export interface PolymorphActorBaseline {
  readonly actorId: string;
  readonly name: string;
  readonly baseSize: SizeKey;
  readonly bab: number;
  readonly abilities: Readonly<Record<AbilityKey, number>>;
  readonly naturalArmorBase?: number;
  readonly reachFt?: number;
  readonly speeds?: Readonly<Partial<Record<"land" | "fly" | "swim" | "climb" | "burrow", number>>>;
  /** Original-form biological senses (replaced during polymorph per CRB p. 212). */
  readonly senses?: Readonly<Record<string, number | boolean>>;
  /** Class/magic senses (e.g. See Invisibility, True Seeing) retained across polymorph forms. */
  readonly retainedSenses?: Readonly<Record<string, number | boolean>>;
  readonly hasNaturalSpell?: boolean;
  readonly hasEschewMaterials?: boolean;
  /** True when the actor is inside an Antimagic Field (CRB p. 241: suppresses Polymorph & Wild Shape). */
  readonly inAntimagicField?: boolean;
  readonly gear: readonly EquippedGearItem[];
  readonly bonusEntries?: readonly BonusLedgerEntry[];
  readonly sizeEffects?: readonly ActiveSizeEffect[];
}

export interface SynthesizedNaturalAttack {
  readonly name: string;
  readonly count: number;
  readonly primary: boolean;
  readonly limbId: string;
  readonly attackBonus: number;
  readonly dice: string;
  readonly strDamageBonus: number;
  readonly damageFormula: string;
  readonly damageTypes: readonly string[];
  readonly traits: readonly string[];
}

export interface ManagedPolymorphState {
  /** Immutable baseline snapshot captured before the first polymorph (never overwritten on form swap). */
  readonly originalSnapshot: PolymorphActorBaseline;
  readonly polymorphActive: boolean;
  readonly inAntimagicField: boolean;
  readonly suppressedByAntimagicField: boolean;
  readonly suspendedForm: PolymorphFormRule | null;
  readonly suspendedFormId: string | null;
  readonly suspendedActivationSource: "wild-shape" | "spell" | null;
  readonly activationSource: "wild-shape" | "spell" | null;
  readonly activeForm: PolymorphFormRule | null;
  readonly activeFormId: string | null;
  readonly suppressedForms: readonly PolymorphFormRule[];
  readonly effectiveSize: SizeKey;
  readonly sizeModifiers: SizeModifiers;
  readonly reachFt: number;
  readonly speeds: Readonly<Partial<Record<"land" | "fly" | "swim" | "climb" | "burrow", number>>>;
  readonly senses: Readonly<Record<string, number | boolean>>;
  readonly abilities: Readonly<Record<AbilityKey, number>>;
  readonly abilityMods: Readonly<Record<AbilityKey, number>>;
  readonly acBonusTotal: number;
  readonly saveBonuses: Readonly<{ fort: number; ref: number; will: number }>;
  readonly naturalAttacks: readonly SynthesizedNaturalAttack[];
  readonly spellcastingRestrictions: PolymorphSpellcastingRestrictions;
  readonly evaluation: PolymorphEvaluationResult;
  readonly activeBonusEntries: readonly BonusLedgerEntry[];
  readonly suppressedBonusEntries: readonly {
    readonly entry: BonusLedgerEntry;
    readonly reason: "melded-physical-armor" | "replaced-racial-natural-armor" | "suppressed-item" | "suppressed-size-spell";
  }[];
}

function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

function cloneBaseline(baseline: PolymorphActorBaseline): PolymorphActorBaseline {
  return {
    actorId: baseline.actorId,
    name: baseline.name,
    baseSize: baseline.baseSize,
    bab: baseline.bab,
    abilities: { ...baseline.abilities },
    ...(baseline.naturalArmorBase !== undefined ? { naturalArmorBase: baseline.naturalArmorBase } : {}),
    ...(baseline.reachFt !== undefined ? { reachFt: baseline.reachFt } : {}),
    ...(baseline.speeds !== undefined ? { speeds: { ...baseline.speeds } } : {}),
    ...(baseline.senses !== undefined ? { senses: { ...baseline.senses } } : {}),
    ...(baseline.retainedSenses !== undefined ? { retainedSenses: { ...baseline.retainedSenses } } : {}),
    ...(baseline.hasNaturalSpell !== undefined ? { hasNaturalSpell: baseline.hasNaturalSpell } : {}),
    ...(baseline.hasEschewMaterials !== undefined ? { hasEschewMaterials: baseline.hasEschewMaterials } : {}),
    ...(baseline.inAntimagicField !== undefined ? { inAntimagicField: baseline.inAntimagicField } : {}),
    gear: baseline.gear.map((g) => ({
      ...g,
      ...(g.specialAbilities ? { specialAbilities: [...g.specialAbilities] } : {}),
    })),
    ...(baseline.bonusEntries !== undefined ? { bonusEntries: baseline.bonusEntries.map((e) => ({ ...e })) } : {}),
    ...(baseline.sizeEffects !== undefined ? { sizeEffects: baseline.sizeEffects.map((e) => ({ ...e })) } : {}),
  };
}

function synthesizeNaturalAttacks(
  form: PolymorphFormRule,
  bab: number,
  strMod: number,
  sizeAttackMod: number,
  effectiveSize: SizeKey = form.targetSize,
  effectiveWeaponSizeSteps = 0,
  isStrongJaw = false,
): readonly SynthesizedNaturalAttack[] {
  const defs = form.naturalAttacks ?? [];
  if (defs.length === 0) return [];

  let totalAttackCount = 0;
  for (const def of defs) {
    totalAttackCount += def.count;
  }
  const hasSingleNaturalAttackOnly = totalAttackCount === 1;
  const hasSingleNaturalType = defs.length === 1;

  return defs.map((def) => {
    // Master Spec v2.5 L3.2 (Bestiary UMR): sole natural attack OR single natural attack type with
    // multiple attacks (e.g. "2 Wings") is treated as primary (+0 attack); 1.5x Str applies strictly
    // when totalAttackCount === 1.
    const effectivePrimary = def.primary || hasSingleNaturalAttackOnly || hasSingleNaturalType;
    const attackBonus = bab + strMod + sizeAttackMod + (effectivePrimary ? 0 : -5);
    let strDamageBonus: number;
    if (hasSingleNaturalAttackOnly) {
      strDamageBonus = strMod > 0 ? Math.floor(strMod * 1.5) : strMod;
    } else if (effectivePrimary) {
      strDamageBonus = strMod;
    } else {
      strDamageBonus = strMod > 0 ? Math.floor(strMod * 0.5) : strMod;
    }

    const scaledDice = effectiveWeaponSizeSteps !== 0
      ? scaleDamageDieBySize(def.dice, effectiveSize, effectiveWeaponSizeSteps, { isStrongJaw })
      : def.dice;

    const damageFormula = strDamageBonus === 0
      ? scaledDice
      : (strDamageBonus > 0 ? `${scaledDice}+${strDamageBonus}` : `${scaledDice}${strDamageBonus}`);

    return {
      name: def.name,
      count: def.count,
      primary: effectivePrimary,
      limbId: def.limbId,
      attackBonus,
      dice: scaledDice,
      strDamageBonus,
      damageFormula,
      damageTypes: [...def.damageTypes],
      traits: [...(def.traits ?? [])],
    };
  });
}

function evaluateManagedState(
  baseline: PolymorphActorBaseline,
  forms: readonly PolymorphFormRule[],
  activeFormId: string | null,
  activationSource: "wild-shape" | "spell" | null = null,
  inAntimagicFieldOverride?: boolean,
): ManagedPolymorphState {
  const inAntimagicField = Boolean(inAntimagicFieldOverride ?? baseline.inAntimagicField);
  const effectiveSource: "wild-shape" | "spell" | undefined = activationSource ?? undefined;

  // CRB p. 241: Antimagic Field suppresses Polymorph spells, Wild Shape (Su), and magical size spells
  // while the creature remains inside the field, restoring baseline form/stats/gear cleanly.
  const suspendedCandidate = forms.length > 0 ? forms[forms.length - 1]! : null;
  const suppressedByAntimagicField = inAntimagicField && suspendedCandidate !== null;
  const effectiveForms: readonly PolymorphFormRule[] = inAntimagicField ? [] : forms;
  const effectiveSizeEffects: readonly ActiveSizeEffect[] = inAntimagicField ? [] : (baseline.sizeEffects ?? []);

  const evaluation = evaluatePolymorphState({
    baseSize: baseline.baseSize,
    forms: effectiveForms,
    gear: baseline.gear,
    sizeEffects: effectiveSizeEffects,
    ...(effectiveSource ? { activationSource: effectiveSource } : {}),
  });

  const activeForm = evaluation.activeForm;
  const suppressedSizeIds = inAntimagicField
    ? new Set((baseline.sizeEffects ?? []).map((e) => e.id).filter((id): id is string => Boolean(id)))
    : new Set<string>();
  const combinedEntries: BonusLedgerEntry[] = (baseline.bonusEntries ?? []).filter(
    (entry) => !(inAntimagicField && entry.id && suppressedSizeIds.has(entry.id)),
  );

  // Auto-inject physical armor/shield AC entries from gear if not already explicitly provided
  const existingEntryIds = new Set(combinedEntries.map((e) => e.id).filter((id): id is string => Boolean(id)));
  for (const item of baseline.gear) {
    if ((item.slot === "armor" || item.slot === "shield") && !existingEntryIds.has(item.id)) {
      if (item.armorBonus && item.armorBonus > 0) {
        combinedEntries.push({
          id: item.id,
          target: "ac",
          value: item.armorBonus,
          bonusType: item.slot === "shield" ? "shield" : "armor",
          sourceTag: `item:${item.id}`,
          sourceLabel: item.name,
        });
      }
      if (item.enhancementBonus && item.enhancementBonus > 0) {
        combinedEntries.push({
          id: item.id,
          target: "ac",
          value: item.enhancementBonus,
          bonusType: item.slot === "shield" ? "shieldEnhancement" : "armorEnhancement",
          sourceTag: `item:${item.id}:enh`,
          sourceLabel: `${item.name} (Enhancement)`,
        });
      }
    }
  }

  // CRB p. 212: Polymorph natural armor REPLACES base/racial natural armor (does not stack).
  // When NOT polymorphed, include baseline.naturalArmorBase cleanly.
  if (!activeForm && baseline.naturalArmorBase && baseline.naturalArmorBase > 0) {
    combinedEntries.push({
      target: "ac",
      value: baseline.naturalArmorBase,
      bonusType: "naturalArmor",
      sourceTag: "base:natural-armor",
      sourceLabel: "Base Natural Armor",
    });
  }

  // Add polymorph form ability bonuses (combined with CRB p. 212 pre-polymorph base-size shift) & natural armor bonus
  const preSizeAdj = activeForm
    ? getPrePolymorphSizeAdjustment(baseline.baseSize)
    : PRE_POLYMORPH_SIZE_ADJUSTMENTS.med;
  if (activeForm) {
    const polyTag = activeForm.sourceTag ?? `polymorph:${activeForm.formName}`;
    for (const abl of ABILITY_KEYS) {
      const formBonus = activeForm.abilityBonuses[abl]?.value ?? 0;
      const preAdj = abl === "str" ? preSizeAdj.str : (abl === "dex" ? preSizeAdj.dex : (abl === "con" ? preSizeAdj.con : 0));
      const netDelta = preAdj + formBonus;
      if (netDelta === 0) continue;
      combinedEntries.push({
        target: abl,
        value: netDelta,
        bonusType: "size",
        sourceTag: polyTag,
        sourceLabel: activeForm.formName,
      });
    }
    if (activeForm.naturalArmorBonus && activeForm.naturalArmorBonus !== 0) {
      combinedEntries.push({
        target: "ac",
        value: activeForm.naturalArmorBonus,
        bonusType: "naturalArmor",
        sourceTag: polyTag,
        sourceLabel: `${activeForm.formName} Natural Armor`,
      });
    }
  }

  const filtered = filterBonusEntriesForPolymorph(combinedEntries, evaluation);
  const ledger = new BonusLedger(filtered.activeEntries);

  const abilities = {} as Record<AbilityKey, number>;
  const abilityMods = {} as Record<AbilityKey, number>;
  for (const abl of ABILITY_KEYS) {
    const total = Math.max(1, baseline.abilities[abl] + ledger.total(abl));
    abilities[abl] = total;
    abilityMods[abl] = abilityMod(total);
  }

  const sizeModifiers = PF1_SIZE_MODIFIERS[evaluation.effectiveSize];
  const reachFt = activeForm?.reachFt !== undefined
    ? activeForm.reachFt
    : (evaluation.effectiveSize !== baseline.baseSize
      ? sizeModifiers.defaultReachFt
      : (baseline.reachFt ?? sizeModifiers.defaultReachFt));

  const speeds = activeForm?.speeds
    ? { ...activeForm.speeds }
    : { ...(baseline.speeds ?? { land: 30 }) };

  // CRB p. 212: Lose base-form biological senses (e.g. Dwarf darkvision) while polymorphed;
  // retain class/magic senses (`baseline.retainedSenses`) and add the new form's senses.
  const senses: Record<string, number | boolean> = activeForm
    ? {
        ...(baseline.retainedSenses ?? {}),
        ...(activeForm.senses ?? {}),
      }
    : {
        ...(baseline.senses ?? {}),
        ...(baseline.retainedSenses ?? {}),
      };

  const hasActiveStrongJaw = effectiveSizeEffects.some(
    (e) =>
      e.kind === "effective"
      && (
        e.id === "spell:strong-jaw"
        || e.sourceTag === "spell:strong_jaw"
        || /strong[\s_-]?jaw/i.test(e.name ?? "")
      ),
  );

  const naturalAttacks = activeForm
    ? synthesizeNaturalAttacks(
        activeForm,
        baseline.bab,
        abilityMods.str,
        sizeModifiers.acAndAttack,
        evaluation.effectiveSize,
        evaluation.effectiveWeaponSizeSteps,
        hasActiveStrongJaw,
      )
    : [];

  const catalogEntryForRestrictions = activeFormId ? POLYMORPH_FORM_CATALOG[activeFormId] ?? activeForm : activeForm;
  const isWildShapeActive = evaluation.polymorphActive
    && (activationSource === "wild-shape" || activeForm?.subschoolTag === "wild-shape");
  const spellcastingRestrictions = evaluatePolymorphSpellcastingRestrictions(
    evaluation.polymorphActive ? catalogEntryForRestrictions : null,
    {
      isWildShape: isWildShapeActive,
      hasNaturalSpell: baseline.hasNaturalSpell,
      hasEschewMaterials: baseline.hasEschewMaterials,
    },
  );

  return {
    originalSnapshot: baseline,
    polymorphActive: evaluation.polymorphActive,
    inAntimagicField,
    suppressedByAntimagicField,
    suspendedForm: suppressedByAntimagicField ? suspendedCandidate : null,
    suspendedFormId: suppressedByAntimagicField ? activeFormId : null,
    suspendedActivationSource: suppressedByAntimagicField ? activationSource : null,
    activationSource: evaluation.polymorphActive ? (activationSource ?? (isWildShapeActive ? "wild-shape" : "spell")) : null,
    activeForm,
    activeFormId: evaluation.polymorphActive ? activeFormId : null,
    suppressedForms: suppressedByAntimagicField ? forms : evaluation.suppressedForms,
    effectiveSize: evaluation.effectiveSize,
    sizeModifiers,
    reachFt,
    speeds,
    senses,
    abilities,
    abilityMods,
    acBonusTotal: ledger.total("ac") + sizeModifiers.acAndAttack,
    saveBonuses: {
      fort: ledger.total("fort"),
      ref: ledger.total("ref"),
      will: ledger.total("will"),
    },
    naturalAttacks,
    spellcastingRestrictions,
    evaluation,
    activeBonusEntries: filtered.activeEntries,
    suppressedBonusEntries: filtered.suppressedEntries,
  };
}

/**
 * Creates a clean baseline (un-polymorphed) `ManagedPolymorphState` from an actor snapshot.
 */
export function createPolymorphState(baseline: PolymorphActorBaseline): ManagedPolymorphState {
  const snapshot = cloneBaseline(baseline);
  return evaluateManagedState(snapshot, [], null);
}

/**
 * Applies a non-polymorph size spell (`enlarge-person`, `reduce-person`, `strong-jaw`).
 * If a polymorph form is currently active, non-polymorph actual size spells are cleanly
 * tracked and suppressed (zero double-stacking) and automatically activate if the actor
 * later reverts form while the spell remains active.
 */
export function applySizeSpell(
  state: ManagedPolymorphState,
  spellId: SizeSpellPreset["id"],
): ManagedPolymorphState {
  const preset = NON_POLYMORPH_SIZE_SPELLS[spellId];
  const prevSizeEffects = (state.originalSnapshot.sizeEffects ?? []).filter(
    (e) => e.id !== preset.sizeEffect.id,
  );
  const prevBonuses = (state.originalSnapshot.bonusEntries ?? []).filter(
    (b) => b.id !== preset.sizeEffect.id,
  );

  const nextBaseline: PolymorphActorBaseline = {
    ...state.originalSnapshot,
    sizeEffects: [...prevSizeEffects, preset.sizeEffect],
    bonusEntries: [...prevBonuses, ...preset.bonusEntries],
  };

  const forms = state.activeForm
    ? [state.activeForm]
    : (state.suspendedForm ? [state.suspendedForm] : []);
  const formId = state.activeFormId ?? state.suspendedFormId;
  const actSource = state.activationSource ?? state.suspendedActivationSource;
  return evaluateManagedState(nextBaseline, forms, formId, actSource, state.inAntimagicField);
}

/**
 * Toggles Antimagic Field suppression (CRB p. 241): suppresses active Polymorph / Wild Shape
 * and magical size spells while inside an AMF, and seamlessly resumes them when exiting.
 */
export function setAntimagicField(
  state: ManagedPolymorphState,
  inAntimagicField: boolean,
): ManagedPolymorphState {
  const nextBaseline: PolymorphActorBaseline = {
    ...state.originalSnapshot,
    inAntimagicField,
  };
  const forms = state.activeForm
    ? [state.activeForm]
    : (state.suspendedForm ? [state.suspendedForm] : []);
  const formId = state.activeFormId ?? state.suspendedFormId;
  const actSource = state.activationSource ?? state.suspendedActivationSource;
  return evaluateManagedState(nextBaseline, forms, formId, actSource, inAntimagicField);
}

export interface ApplyPolymorphOptions {
  /** Optional Wild Shape eligibility check (standard Druid or Cave Druid archetype). */
  readonly wildShape?: {
    readonly druidLevel: number;
    readonly archetype?: "standard" | "cave-druid" | string;
  };
  /** Explicit activation mode (`"wild-shape"` vs `"spell"`). Wild armor & Natural Spell apply strictly in Wild Shape. */
  readonly activationSource?: "wild-shape" | "spell";
  /** True when the actor is currently inside an Antimagic Field (blocks activation per CRB p. 241). */
  readonly inAntimagicField?: boolean;
}

export interface ApplyPolymorphResult {
  readonly applied: boolean;
  readonly state: ManagedPolymorphState;
  readonly eligibility?: WildShapeEligibilityResult;
  readonly error?: string;
}

/**
 * 1-click Polymorph application: enforces Wild Shape eligibility (when provided),
 * Single-Polymorph Law, gear melding / Wild armor retention, size-spell suppression,
 * and natural-attack synthesis while keeping the original snapshot intact for lossless revert.
 */
export function applyPolymorphForm(
  currentState: ManagedPolymorphState,
  formIdOrRule: string | PolymorphFormRule,
  options: ApplyPolymorphOptions = {},
): ApplyPolymorphResult {
  if (options.inAntimagicField || currentState.inAntimagicField) {
    return {
      applied: false,
      state: currentState,
      error: "Polymorph suppressed inside an Antimagic Field (CRB p. 241)",
    };
  }

  let formRule: PolymorphFormRule | undefined;
  let catalogEntry: PolymorphCatalogEntry | undefined;
  let formId: string;

  if (typeof formIdOrRule === "string") {
    catalogEntry = POLYMORPH_FORM_CATALOG[formIdOrRule];
    if (!catalogEntry) {
      return {
        applied: false,
        state: currentState,
        error: `Unknown polymorph form "${formIdOrRule}"`,
      };
    }
    formRule = catalogEntry.rule;
    formId = catalogEntry.id;
  } else {
    formRule = formIdOrRule;
    formId = formIdOrRule.id ?? formIdOrRule.formName;
  }

  let eligibility: WildShapeEligibilityResult | undefined;
  if (options.wildShape) {
    if (!catalogEntry) {
      return {
        applied: false,
        state: currentState,
        error: "Wild Shape eligibility requires a catalog form entry",
      };
    }
    eligibility = checkWildShapeEligibility({
      druidLevel: options.wildShape.druidLevel,
      archetype: options.wildShape.archetype,
      form: catalogEntry,
    });
    if (!eligibility.eligible) {
      return {
        applied: false,
        state: currentState,
        eligibility,
        error: `Wild Shape ineligible (${eligibility.reason})`,
      };
    }
  }

  const activationSource: "wild-shape" | "spell" = options.activationSource
    ?? (options.wildShape || formRule.subschoolTag === "wild-shape" ? "wild-shape" : "spell");

  const effectiveFormRule: PolymorphFormRule = activationSource === "wild-shape"
    ? { ...formRule, respectsWildArmorEnchant: true }
    : { ...formRule, respectsWildArmorEnchant: false };

  // Single-Polymorph Law: pass prior form + incoming form (later index wins; prior is recorded as suppressed)
  const forms: PolymorphFormRule[] = currentState.activeForm
    ? [currentState.activeForm, effectiveFormRule]
    : [effectiveFormRule];

  const nextState = evaluateManagedState(currentState.originalSnapshot, forms, formId, activationSource);
  return {
    applied: true,
    state: nextState,
    ...(eligibility ? { eligibility } : {}),
  };
}

/**
 * 1-click lossless `Revert Form` restoring exact pre-polymorph size, abilities, gear,
 * speeds, senses, reach, and un-suppressed non-polymorph size spells.
 */
export function revertPolymorphForm(currentState: ManagedPolymorphState): ManagedPolymorphState {
  return evaluateManagedState(cloneBaseline(currentState.originalSnapshot), [], null);
}

/* -------------------------------------------------------------------------- */
/*  Stateful Facade: PolymorphManager                                         */
/* -------------------------------------------------------------------------- */

export class PolymorphManager {
  private current: ManagedPolymorphState;

  constructor(baseline: PolymorphActorBaseline) {
    this.current = createPolymorphState(baseline);
  }

  static readonly catalog = POLYMORPH_FORM_CATALOG;
  static readonly sizeSpells = NON_POLYMORPH_SIZE_SPELLS;
  static checkWildShapeEligibility = checkWildShapeEligibility;

  get state(): ManagedPolymorphState {
    return this.current;
  }

  get isPolymorphed(): boolean {
    return this.current.polymorphActive;
  }

  applyForm(formIdOrRule: string | PolymorphFormRule, options?: ApplyPolymorphOptions): ApplyPolymorphResult {
    const res = applyPolymorphForm(this.current, formIdOrRule, options);
    if (res.applied) {
      this.current = res.state;
    }
    return res;
  }

  applySizeSpell(spellId: SizeSpellPreset["id"]): ManagedPolymorphState {
    this.current = applySizeSpell(this.current, spellId);
    return this.current;
  }

  setAntimagicField(inAntimagicField: boolean): ManagedPolymorphState {
    this.current = setAntimagicField(this.current, inAntimagicField);
    return this.current;
  }

  revertForm(): ManagedPolymorphState {
    this.current = revertPolymorphForm(this.current);
    return this.current;
  }
}
