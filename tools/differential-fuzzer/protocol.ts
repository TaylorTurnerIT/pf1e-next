/**
 * Shared NDJSON wire protocol for the PF1e-Next multi-family differential
 * fuzzer (`tools/differential-fuzzer/protocol.ts`).
 *
 * Producer: Track B companion oracle (`pf1_sys/differential_fuzz_oracle.py`).
 * Consumers: Track 2B differential runner and harness verifiers in `pf1e-next`.
 *
 * Provenance rule: Every emitted record carries `original_book_verified: false`
 * unless verified directly against physical or official Paizo sourcebooks.
 */

export const ORACLE_SCHEMA_VERSION = "1.0.0" as const;

export const CAPABILITY_PROFILES = [
  "core_stats",
  "feats_dag",
  "archetypes",
  "amf_stacking",
  "combat_dr_er",
  "spells_metamagic",
  "swarms_regen",
  "arts_traits",
  "eitr_2021",
  "illusions_senses",
  "stateful_mutations",
  "wave_c7_unimplemented",
] as const;

export type CapabilityProfile = (typeof CAPABILITY_PROFILES)[number];

export const ORACLE_FAMILIES = [
  "legality",
  "derived_sheet",
  "combat_spell",
  "stateful_mutation",
] as const;

export type OracleFamily = (typeof ORACLE_FAMILIES)[number];

/**
 * Wave-18 opt-in extended RAW oracle families (kept separate from `ORACLE_FAMILIES`
 * so default 4-family streaming and Track B parity constants stay 100% backward-compatible).
 */
export const EXTENDED_ORACLE_FAMILIES = [
  "concentration_psychic",
  "crit_and_immune",
  "polymorph_size_ladder",
  "kineticist_burn_overflow",
] as const;

export type ExtendedOracleFamily = (typeof EXTENDED_ORACLE_FAMILIES)[number];

export const SUPPORTED_ORACLE_FAMILIES = [
  ...ORACLE_FAMILIES,
  ...EXTENDED_ORACLE_FAMILIES,
] as const;

export type SupportedOracleFamily = (typeof SUPPORTED_ORACLE_FAMILIES)[number];

export type RulesetId = "paizo_1pp" | "eitr_2021";

export type AbilityKey = "str" | "dex" | "con" | "int" | "wis" | "cha";

export type SaveKey = "fort" | "ref" | "will";

export type AbilityKindWire =
  | "spell_arcane"
  | "spell_divine"
  | "spell_psychic"
  | "sp"
  | "su"
  | "ex"
  | "na";

export type AbilityScoreMap = Record<AbilityKey, number>;

export type SaveMap = Record<SaveKey, number>;

export interface OracleRecordBase {
  readonly schemaVersion: typeof ORACLE_SCHEMA_VERSION;
  readonly seed: number;
  readonly caseId: string;
  readonly family: SupportedOracleFamily;
  readonly subfamily: string;
  readonly profiles: readonly CapabilityProfile[];
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Family 1: legality (Z3 formal build & mutation verification)              */
/* -------------------------------------------------------------------------- */

export interface LegalityItemInput {
  readonly name: string;
  readonly slot: string;
  readonly costGp: number;
  readonly material?: string | null;
  readonly baseEnhancement?: number;
}

export interface MetamagicClaimInput {
  readonly classId: string;
  readonly spellName: string;
  readonly originalLevel: number;
  readonly metamagicFeats: readonly string[];
  readonly metamagicAdjustments: readonly number[];
  readonly reducerTotal: number;
  readonly claimedEffectiveSlot: number;
  readonly rodUsed?: string | null;
}

export interface LegalityInput {
  readonly name: string;
  readonly level: number;
  readonly ruleset: RulesetId;
  readonly useElephantInTheRoom: boolean;
  readonly useFractionalBonuses: boolean;
  readonly classLevels: Readonly<Record<string, number>>;
  readonly classProgression: readonly string[];
  readonly race: string;
  readonly alignment: string;
  readonly baseAbilities: AbilityScoreMap;
  readonly archetypes: readonly string[];
  readonly traits: readonly string[];
  readonly alternateRacialTraits: readonly string[];
  readonly feats: readonly string[];
  readonly pinnedFeatLevels: Readonly<Record<string, number>>;
  readonly items: readonly LegalityItemInput[];
  readonly metamagicClaims: readonly MetamagicClaimInput[];
  readonly mutationKind: string | null;
  readonly mutationDescription: string | null;
}

export interface UnsatCoreEntry {
  readonly axiom_id: string;
  readonly detail: string;
  readonly source_book: string | null;
  readonly page_ref: string | null;
  readonly lean_theorem: string | null;
  readonly original_book_verified: false;
}

export interface EitrContrastResult {
  readonly eitrStatus: "PROVEN_LEGAL" | "PROVEN_ILLEGAL_UNSAT";
  readonly paizo1ppStatus: "PROVEN_LEGAL" | "PROVEN_ILLEGAL_UNSAT";
  readonly differs: boolean;
}

export interface LegalityExpected {
  readonly z3Status: "PROVEN_LEGAL" | "PROVEN_ILLEGAL_UNSAT";
  readonly solver: string;
  readonly unsatCore: readonly UnsatCoreEntry[];
  readonly unsatAxiomIds: readonly string[];
  readonly computedBab: number | null;
  readonly computedSaves: SaveMap | null;
  readonly eitrDelta: EitrContrastResult | null;
  readonly original_book_verified: false;
}

export interface LegalityOracleRecord extends OracleRecordBase {
  readonly family: "legality";
  readonly input: LegalityInput;
  readonly expected: LegalityExpected;
}

/* -------------------------------------------------------------------------- */
/*  Family 2: derived_sheet (abilities, BAB/saves, AC, CMB/CMD, AMF, Ledger)  */
/* -------------------------------------------------------------------------- */

export interface SheetItemInput {
  readonly name: string;
  readonly slot: string;
  readonly enhancementBonus?: number;
  readonly armorBonus?: number;
  readonly shieldBonus?: number;
  readonly maxDex?: number | null;
}

export interface BonusLedgerEntryInput {
  readonly target: "ac" | "fort" | "ref" | "will" | "str" | "dex" | "con" | "int" | "wis" | "cha" | "attack" | "damage" | "cmb" | "cmd";
  readonly source: string;
  readonly bonusType: string;
  readonly value: number;
  readonly abilitySource?: AbilityKey | null;
  readonly abilityDerivation?: "untypedAbilityMod" | "statReplacement" | null;
  readonly abilityKind?: AbilityKindWire;
}

export interface ActiveBuffInput {
  readonly name: string;
  readonly abilityKind: AbilityKindWire;
  readonly target: BonusLedgerEntryInput["target"];
  readonly bonusType: string;
  readonly value: number;
  readonly abilitySource?: AbilityKey | null;
}

export interface DerivedSheetInput {
  readonly name: string;
  readonly level: number;
  readonly classLevels: Readonly<Record<string, number>>;
  readonly useFractionalBonuses: boolean;
  readonly race: string;
  readonly size: string;
  readonly sizeAcMod: number;
  readonly sizeCmbMod: number;
  readonly baseAbilities: AbilityScoreMap;
  readonly racialAbilityBonuses: Readonly<Partial<AbilityScoreMap>>;
  readonly levelUpBumps: Readonly<Record<string, AbilityKey>>;
  readonly gearAbilityBonuses: Readonly<Partial<AbilityScoreMap>>;
  readonly inherentBonuses: Readonly<Partial<AbilityScoreMap>>;
  readonly items: readonly SheetItemInput[];
  readonly armorBonus: number;
  readonly shieldBonus: number;
  readonly armorMaxDex: number | null;
  readonly bonuses: readonly BonusLedgerEntryInput[];
  readonly activeBuffs: readonly ActiveBuffInput[];
  readonly inAmf: boolean;
  readonly traits: readonly string[];
  readonly alternateRacialTraits: readonly string[];
}

export interface BuffResolutionOutput {
  readonly name: string;
  readonly abilityKind: AbilityKindWire;
  readonly suppressedByAmf: boolean;
  readonly active: boolean;
}

export interface DerivedSheetExpected {
  readonly preGearAbilities: AbilityScoreMap;
  readonly finalAbilities: AbilityScoreMap;
  readonly abilityMods: AbilityScoreMap;
  readonly bab: number;
  readonly baseSaves: SaveMap;
  readonly totalSaves: SaveMap;
  readonly cloakResistance: number;
  readonly ringDeflection: number;
  readonly amuletNaturalArmor: number;
  readonly divineGrace: number;
  readonly indomitableFaith: number;
  readonly luckSaves: number;
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly effectiveDexToAc: number;
  readonly cmb: number;
  readonly cmd: number;
  readonly resolvedBonuses: Readonly<Record<string, number>>;
  readonly activeBuffStatuses: readonly BuffResolutionOutput[];
  readonly amfSuppressedCount: number;
  readonly amfSurvivedCount: number;
  readonly original_book_verified: false;
}

export interface DerivedSheetOracleRecord extends OracleRecordBase {
  readonly family: "derived_sheet";
  readonly input: DerivedSheetInput;
  readonly expected: DerivedSheetExpected;
}

/* -------------------------------------------------------------------------- */
/*  Family 3: combat_spell (DR, ER, swarms, regen, miss, metamagic, shadows)  */
/* -------------------------------------------------------------------------- */

export interface DrEntryWire {
  readonly amount: number;
  readonly bypass: readonly string[];
  readonly bypassAll: boolean;
}

export interface CombatDrHardnessInput {
  readonly kind: "dr_hardness_material";
  readonly rawDamage: number;
  readonly damageType: string;
  readonly weaponEnhancement: number;
  readonly weaponMaterials: readonly string[];
  readonly weaponEnchantments: readonly string[];
  readonly isSpell: boolean;
  readonly isAoe: boolean;
  readonly precisionExtra: number;
  readonly targetPrecisionImmune: boolean;
  readonly drEntries: readonly DrEntryWire[];
  readonly objectHardness: number;
}

export interface CombatDrHardnessExpected {
  readonly kind: "dr_hardness_material";
  readonly effectiveMaterials: readonly string[];
  readonly damageDealt: number;
  readonly damageBlocked: number;
  readonly drBypassedCount: number;
  readonly hardnessApplied: number;
  readonly hardnessDamageDealt: number;
  readonly adamantineBypassedHardness: boolean;
  readonly original_book_verified: false;
}

export interface CombatEnergyInput {
  readonly kind: "energy_resist_vuln";
  readonly rawDamage: number;
  readonly damageType: "fire" | "cold" | "acid" | "electricity" | "sonic" | "force" | "negative" | "positive";
  readonly energyResist: readonly (readonly [string, number])[];
  readonly energyImmune: readonly string[];
  readonly energyVulnerable: readonly string[];
  readonly targetType: string;
  readonly targetMaxHp: number;
  readonly targetStartHp: number;
}

export interface CombatEnergyExpected {
  readonly kind: "energy_resist_vuln";
  readonly damageDealt: number;
  readonly targetEndHp: number;
  readonly healedUndead: boolean;
  readonly effectiveResistance: number;
  readonly original_book_verified: false;
}

export interface CombatSwarmIncorporealInput {
  readonly kind: "swarm_incorporeal";
  readonly rawDamage: number;
  readonly damageType: string;
  readonly weaponMaterials: readonly string[];
  readonly isSpell: boolean;
  readonly isAoe: boolean;
  readonly targetIsSwarm: boolean;
  readonly swarmSize: "Fine" | "Diminutive" | null;
  readonly targetIsIncorporeal: boolean;
}

export interface CombatSwarmIncorporealExpected {
  readonly kind: "swarm_incorporeal";
  readonly damageDealt: number;
  readonly targetEndHp: number;
  readonly swarmWeaponImmune: boolean;
  readonly incorporealMultiplier: 0 | 0.5 | 1;
  readonly original_book_verified: false;
}

export interface CombatRegenInput {
  readonly kind: "regeneration_suppression";
  readonly rawDamage: number;
  readonly damageType: string;
  readonly weaponMaterials: readonly string[];
  readonly targetStartHp: number;
  readonly regenAmount: number;
  readonly regenSuppress: readonly string[];
  readonly isSpell: boolean;
}

export interface CombatRegenExpected {
  readonly kind: "regeneration_suppression";
  readonly damageDealt: number;
  readonly targetEndHp: number;
  readonly regenSuppressedTurns: number;
  readonly regenSuppressed: boolean;
  readonly survivedAtOneHp: boolean;
  readonly original_book_verified: false;
}

export interface CombatMissMirrorInput {
  readonly kind: "miss_chance_mirror_image";
  readonly concealmentSources: readonly { readonly name: string; readonly missPct: number }[];
  readonly mirrorImages: number;
  readonly attackRollTotal: number;
  readonly targetAc: number;
  readonly attackerTrueSeeing: boolean;
  readonly attackerBlindsight: boolean;
  readonly targetHidden: boolean;
  readonly targetInvisible?: boolean;
  readonly attackerSeeInvisibility: boolean;
}

export interface CombatMissMirrorExpected {
  readonly kind: "miss_chance_mirror_image";
  readonly effectiveMissChancePct: number;
  readonly activeMirrorImages: number;
  readonly probHitRealTarget: number;
  readonly probHitMirrorImage: number;
  readonly nearMissPopsImage: boolean;
  readonly original_book_verified: false;
}

export interface CombatMetamagicRodInput {
  readonly kind: "metamagic_slot_rod";
  readonly spellKey: string;
  readonly originalSpellLevel: number;
  readonly solidShadows: boolean;
  readonly metamagicReducer: number;
  readonly metamagicRod: boolean;
  readonly metamagicRodTier: "lesser" | "normal" | "greater" | null;
  readonly metamagicRodCharges: number;
  readonly rodsAttemptedCount: number;
  readonly claimedEffectiveSlot: number;
  readonly metamagicFeats: readonly string[];
  readonly metamagicAdjustments: readonly number[];
}

export interface CombatMetamagicRodExpected {
  readonly kind: "metamagic_slot_rod";
  readonly effectiveSlotLevel: number;
  readonly rodApplies: boolean;
  readonly multipleRodsBlocked: boolean;
  readonly z3Status: "PROVEN_LEGAL" | "PROVEN_ILLEGAL_UNSAT";
  readonly unsatAxiomIds: readonly string[];
  readonly original_book_verified: false;
}

export interface CombatShadowMagicInput {
  readonly kind: "shadow_magic_reality";
  readonly spellKey:
    | "shadow_conjuration"
    | "shadow_evocation"
    | "greater_shadow_conjuration"
    | "greater_shadow_evocation"
    | "shades";
  readonly targetWillMod: number;
  readonly baseValue: number;
  readonly casterStatMod: number;
  readonly spellFocusBonus: number;
  readonly solidShadows: boolean;
  readonly mimickedSpellLevel: number | null;
  readonly metamagicReducer: number;
  readonly metamagicRod: boolean;
  readonly metamagicRodTier: "lesser" | "normal" | "greater";
  readonly metamagicRodCharges: number;
}

export interface CombatShadowMagicExpected {
  readonly kind: "shadow_magic_reality";
  readonly legal: boolean;
  readonly blockedReason: string | null;
  readonly baseReality: number;
  readonly effectiveReality: number;
  readonly effectiveSlotLevel: number;
  readonly dc: number;
  readonly pDisbelieve: number;
  readonly expectedValue: number;
  readonly disbelievedFloorValue: number;
  readonly original_book_verified: false;
}

export interface CombatIllusionSensesInput {
  readonly kind: "illusion_senses_belief";
  readonly spellName: string;
  readonly dc: number;
  readonly observerWillMod: number;
  readonly observerDistanceSq: number;
  readonly trueSeeing: boolean;
  readonly seeInvisibility: boolean;
  readonly blindsightSq: number;
  readonly blindsenseSq: number;
  readonly tremorsenseSq: number;
  readonly scent: boolean;
  readonly isMindless: boolean;
  readonly communicatedProof: boolean;
  readonly rollSeed: number;
}

export interface CombatIllusionSensesExpected {
  readonly kind: "illusion_senses_belief";
  readonly senseBypassed: boolean;
  readonly pinpointedOnly: boolean;
  readonly senseTriggered: string;
  readonly senseReason: string;
  readonly communicatedDisbelieved: boolean | null;
  readonly communicatedProofBonus: number | null;
  readonly communicatedRolled: boolean | null;
  readonly original_book_verified: false;
}

export interface CombatManeuverInput {
  readonly kind: "combat_maneuver";
  readonly maneuver: "trip" | "bull_rush" | "disarm" | "grapple" | "sunder" | "dirty_trick" | "feint" | "overrun" | "steal";
  readonly useElephantInTheRoom: boolean;
  readonly attackerBab: number;
  readonly attackerStrMod: number;
  readonly attackerDexMod: number;
  readonly attackerSize: string;
  readonly attackerBluffMod: number | null;
  readonly attackerFeats: readonly string[];
  readonly targetCmd: number;
  readonly targetAc: number;
  readonly targetSize: string;
  readonly targetBab: number | null;
  readonly targetWisMod: number | null;
  readonly targetSenseMotiveMod: number | null;
  readonly targetIsFlying: boolean;
  readonly targetIsIncorporeal: boolean;
  readonly rollSeed: number;
}

export interface CombatManeuverExpected {
  readonly kind: "combat_maneuver";
  readonly success: boolean;
  readonly provokedAoo: boolean;
  readonly rollTotal: number;
  readonly targetDc: number;
  readonly note: string;
  readonly original_book_verified: false;
}

export type CombatSpellInput =
  | CombatDrHardnessInput
  | CombatEnergyInput
  | CombatSwarmIncorporealInput
  | CombatRegenInput
  | CombatMissMirrorInput
  | CombatMetamagicRodInput
  | CombatShadowMagicInput
  | CombatIllusionSensesInput
  | CombatManeuverInput;

export type CombatSpellExpected =
  | CombatDrHardnessExpected
  | CombatEnergyExpected
  | CombatSwarmIncorporealExpected
  | CombatRegenExpected
  | CombatMissMirrorExpected
  | CombatMetamagicRodExpected
  | CombatShadowMagicExpected
  | CombatIllusionSensesExpected
  | CombatManeuverExpected;

export interface CombatSpellOracleRecord extends OracleRecordBase {
  readonly family: "combat_spell";
  readonly input: CombatSpellInput;
  readonly expected: CombatSpellExpected;
}

/* -------------------------------------------------------------------------- */
/*  Family 4: stateful_mutation (multi-step transitions + undo verification)  */
/* -------------------------------------------------------------------------- */

export interface StatefulItemInput {
  readonly id: string;
  readonly name: string;
  readonly slot: "shoulders" | "ring" | "neck" | "belt" | "headband" | "armor" | "shield";
  readonly bonusType: string;
  readonly target: "fort" | "ref" | "will" | "all-saves" | "ac" | "str" | "dex" | "con" | "int" | "wis" | "cha";
  readonly value: number;
}

export interface StatefulBuffInput {
  readonly id: string;
  readonly name: string;
  readonly abilityKind: AbilityKindWire;
  readonly target: "ac" | "fort" | "ref" | "will" | "all-saves" | "attack" | "damage";
  readonly bonusType: string;
  readonly value: number;
}

export type StatefulMutationStep =
  | { readonly op: "equip_item"; readonly item: StatefulItemInput }
  | { readonly op: "unequip_item"; readonly itemId: string }
  | { readonly op: "apply_buff"; readonly buff: StatefulBuffInput }
  | { readonly op: "expire_buff"; readonly buffId: string }
  | { readonly op: "deal_lethal_damage"; readonly amount: number; readonly damageType?: string }
  | { readonly op: "deal_nonlethal_damage"; readonly amount: number }
  | { readonly op: "apply_bleed"; readonly amount: number }
  | { readonly op: "tick_bleed" }
  | { readonly op: "magical_heal"; readonly amount: number }
  | { readonly op: "toggle_amf"; readonly inAmf: boolean }
  | { readonly op: "escalate_fear"; readonly incoming: "shaken" | "frightened" | "panicked" }
  | { readonly op: "escalate_fatigue"; readonly incoming: "fatigued" | "exhausted" }
  | { readonly op: "undo_last" };

export interface StatefulMutationSnapshot {
  readonly stepIndex: number;
  readonly op: StatefulMutationStep["op"];
  readonly currentHp: number;
  readonly maxHp: number;
  readonly nonlethal: number;
  readonly tempHp: number;
  readonly bleed: number;
  readonly staggered: boolean;
  readonly unconscious: boolean;
  readonly disabled: boolean;
  readonly dying: boolean;
  readonly dead: boolean;
  readonly inAmf: boolean;
  readonly fearState: "none" | "shaken" | "frightened" | "panicked";
  readonly fatigueState: "none" | "fatigued" | "exhausted";
  readonly abilities: AbilityScoreMap;
  readonly ac: number;
  readonly totalSaves: SaveMap;
  readonly activeBuffIds: readonly string[];
  readonly amfSuppressedBuffIds: readonly string[];
  readonly amfSuppressedItemIds: readonly string[];
  readonly equippedItemIds: readonly string[];
}

export interface StatefulMutationInput {
  readonly maxHp: number;
  readonly baseAbilities: AbilityScoreMap;
  readonly baseSaves: SaveMap;
  readonly baseAc: number;
  readonly armorBonus: number;
  readonly shieldBonus: number;
  readonly isUndead: boolean;
  readonly initialItems: readonly StatefulItemInput[];
  readonly initialBuffs: readonly StatefulBuffInput[];
  readonly steps: readonly StatefulMutationStep[];
}

export interface StatefulMutationExpected {
  readonly stepSnapshots: readonly StatefulMutationSnapshot[];
  readonly finalState: StatefulMutationSnapshot;
  readonly undoStepsCount: number;
  readonly undoRestoredExact: boolean;
  readonly original_book_verified: false;
}

export interface StatefulMutationOracleRecord extends OracleRecordBase {
  readonly family: "stateful_mutation";
  readonly input: StatefulMutationInput;
  readonly expected: StatefulMutationExpected;
}

/* -------------------------------------------------------------------------- */
/*  Wave-18 Extended Family 5: concentration_psychic                          */
/* -------------------------------------------------------------------------- */

export type ConcentrationTriggerWire =
  | "cast_defensively"
  | "injury"
  | "continuous_damage"
  | "grappled"
  | "violent_motion"
  | "distracting_spell";

export interface ConcentrationPsychicInput {
  readonly tradition: "psychic" | "arcane";
  readonly trigger: ConcentrationTriggerWire;
  readonly spellLevel: number;
  readonly casterLevel: number;
  readonly castingStatMod: number;
  readonly extraConcentrationBonus: number;
  readonly damageTaken: number;
  readonly grapplerCmb: number;
  readonly distractingSpellSaveDc: number;
  readonly hasThoughtComponent: boolean;
  readonly hasEmotionComponent: boolean;
  readonly centered: boolean;
  readonly hasLogicalSpell: boolean;
  readonly hasIntuitiveSpell: boolean;
  readonly hasEmotionImmunity: boolean;
  readonly inSilence: boolean;
  readonly armorAsfPct: number;
  readonly activeConditions: readonly string[];
  readonly d20Roll: number;
}

export interface ConcentrationPsychicExpected {
  readonly canCast: boolean;
  readonly blockedReason: string | null;
  readonly ignoresAsf: boolean;
  readonly ignoresSilence: boolean;
  readonly effectiveAsfPct: number;
  readonly baseConcentrationDc: number;
  readonly thoughtDcPenalty: number;
  readonly concentrationCheckNeeded: boolean;
  readonly concentrationDc: number;
  readonly concentrationBonus: number;
  readonly concentrationPassed: boolean;
  readonly concentrationPassProb: number;
  readonly overallCastSuccessProb: number;
  readonly original_book_verified: false;
}

export interface ConcentrationPsychicOracleRecord extends OracleRecordBase {
  readonly family: "concentration_psychic";
  readonly input: ConcentrationPsychicInput;
  readonly expected: ConcentrationPsychicExpected;
}

/* -------------------------------------------------------------------------- */
/*  Wave-18 Extended Family 6: crit_and_immune                                */
/* -------------------------------------------------------------------------- */

export interface CritAndImmuneInput {
  readonly targetKind:
    | "humanoid"
    | "elemental"
    | "ooze"
    | "swarm"
    | "incorporeal_no_gt"
    | "incorporeal_gt";
  readonly targetType: "humanoid" | "elemental" | "ooze";
  readonly targetIsSwarm: boolean;
  readonly targetIsIncorporeal: boolean;
  readonly weaponMaterials: readonly string[];
  readonly attackBonus: number;
  readonly targetAc: number;
  readonly critRangeMin: number;
  readonly critMult: number;
  readonly hasCriticalFocus: boolean;
  readonly confirmMiscBonus: number;
  readonly attackD20: number;
  readonly confirmD20: number;
  readonly weaponDiceRoll: number;
  readonly staticBonus: number;
  readonly bonusDiceDamage: number;
  readonly precisionDamage: number;
  readonly vitalStrikeMult: number;
}

export interface CritAndImmuneExpected {
  readonly hits: boolean;
  readonly isNat1AutoMiss: boolean;
  readonly isNat20AutoHit: boolean;
  readonly threatensCrit: boolean;
  readonly targetCritImmune: boolean;
  readonly confirmBonus: number;
  readonly confirmedCrit: boolean;
  readonly vitalStrikeExtraDamage: number;
  readonly nonPrecisionDamage: number;
  readonly precisionDamage: number;
  readonly totalDamage: number;
  readonly original_book_verified: false;
}

export interface CritAndImmuneOracleRecord extends OracleRecordBase {
  readonly family: "crit_and_immune";
  readonly input: CritAndImmuneInput;
  readonly expected: CritAndImmuneExpected;
}

/* -------------------------------------------------------------------------- */
/*  Wave-18 Extended Family 7: polymorph_size_ladder                          */
/* -------------------------------------------------------------------------- */

export interface PolymorphSizeLadderInput {
  readonly baseDie: string;
  readonly baseSize: string;
  readonly formId: string;
  readonly polymorphActive: boolean;
  readonly formTargetSize: string;
  readonly formNaturalArmor: number;
  readonly enlargePersonActive: boolean;
  readonly strongJawActive: boolean;
  readonly leadBladesActive: boolean;
  readonly racialNaturalArmor: number;
  readonly amuletNaturalArmorEnhancement: number;
  readonly armorBonus: number;
  readonly shieldBonus: number;
  readonly ringDeflection: number;
}

export interface PolymorphSizeLadderExpected {
  readonly enlargePersonSuppressedByPolymorph: boolean;
  readonly actualSizeSteps: number;
  readonly effectiveSizeSteps: number;
  readonly totalSizeSteps: number;
  readonly effectiveSize: string;
  readonly scaledDieFromBase: string;
  readonly strongJawOnlyDie: string;
  readonly prePolymorphAdjustment: Readonly<{ str: number; dex: number; con: number }>;
  readonly isCaveDruidOozeZeroNa: boolean;
  readonly baseNaturalArmorNonStacking: number;
  readonly activeNaturalArmor: number;
  readonly activeArmorBonus: number;
  readonly activeShieldBonus: number;
  readonly effectiveAc: number;
  readonly touchAc: number;
  readonly original_book_verified: false;
}

export interface PolymorphSizeLadderOracleRecord extends OracleRecordBase {
  readonly family: "polymorph_size_ladder";
  readonly input: PolymorphSizeLadderInput;
  readonly expected: PolymorphSizeLadderExpected;
}

/* -------------------------------------------------------------------------- */
/*  Wave-18 Extended Family 8: kineticist_burn_overflow                       */
/* -------------------------------------------------------------------------- */

export interface KineticistBurnOverflowInput {
  readonly kineticistLevel: number;
  readonly characterLevel: number;
  readonly conMod: number;
  readonly dexMod: number;
  readonly currentBurn: number;
  readonly isComposite: boolean;
  readonly blastKind: "physical" | "energy";
  readonly rawInfusionBurn: number;
  readonly rawMetakinesisBurn: number;
  readonly gatherMode: "none" | "move" | "full_round" | "full_plus_move";
  readonly freeHands: number;
  readonly usedMoveActionThisTurn: boolean;
  readonly internalBufferSpent: number;
  readonly immuneNonlethal: boolean;
}

export interface KineticistBurnOverflowExpected {
  readonly canUseBlast: boolean;
  readonly blockedReason: string | null;
  readonly maxBurnPerRound: number;
  readonly dailyBurnCap: number;
  readonly infusionSpecialization: number;
  readonly internalBufferCap: number;
  readonly gatherPowerReduction: number;
  readonly netBurn: number;
  readonly totalBurnAfter: number;
  readonly unhealableNonlethalDamage: number;
  readonly overflowAttackBonus: number;
  readonly overflowDamageBonus: number;
  readonly overflowStatBonusesBefore: readonly number[];
  readonly overflowStatBonusesAfter: readonly number[];
  readonly overflowFortificationChancePct: number;
  readonly original_book_verified: false;
}

export interface KineticistBurnOverflowOracleRecord extends OracleRecordBase {
  readonly family: "kineticist_burn_overflow";
  readonly input: KineticistBurnOverflowInput;
  readonly expected: KineticistBurnOverflowExpected;
}

export type OracleRecord =
  | LegalityOracleRecord
  | DerivedSheetOracleRecord
  | CombatSpellOracleRecord
  | StatefulMutationOracleRecord
  | ConcentrationPsychicOracleRecord
  | CritAndImmuneOracleRecord
  | PolymorphSizeLadderOracleRecord
  | KineticistBurnOverflowOracleRecord;

export function isLegalityRecord(record: OracleRecord): record is LegalityOracleRecord {
  return record.family === "legality";
}

export function isDerivedSheetRecord(record: OracleRecord): record is DerivedSheetOracleRecord {
  return record.family === "derived_sheet";
}

export function isCombatSpellRecord(record: OracleRecord): record is CombatSpellOracleRecord {
  return record.family === "combat_spell";
}

export function isStatefulMutationRecord(record: OracleRecord): record is StatefulMutationOracleRecord {
  return record.family === "stateful_mutation";
}

export function isConcentrationPsychicRecord(
  record: OracleRecord,
): record is ConcentrationPsychicOracleRecord {
  return record.family === "concentration_psychic";
}

export function isCritAndImmuneRecord(record: OracleRecord): record is CritAndImmuneOracleRecord {
  return record.family === "crit_and_immune";
}

export function isPolymorphSizeLadderRecord(
  record: OracleRecord,
): record is PolymorphSizeLadderOracleRecord {
  return record.family === "polymorph_size_ladder";
}

export function isKineticistBurnOverflowRecord(
  record: OracleRecord,
): record is KineticistBurnOverflowOracleRecord {
  return record.family === "kineticist_burn_overflow";
}
