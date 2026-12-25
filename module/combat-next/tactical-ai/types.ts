/**
 * Pure-TypeScript Types & Trained CMA-ES Archetype Weights for PF1e Tactical AI v2.
 *
 * Mirrors `engine/types.py` and `out/v21_cma_retrain.json` from `pf1e-algebraic-engine`.
 * Zero Foundry VTT globals, zero DOM dependencies.
 * Provenance: `original_book_verified: false`.
 */

import type { WallSegment } from "../../ux-next/canvas/tactical-overlays";

export const TACTICAL_AI_VERSION = "2.1.0" as const;

export const ENERGY_TYPES: ReadonlySet<string> = new Set([
  "fire",
  "cold",
  "acid",
  "electricity",
  "sonic",
  "force",
  "positive",
  "negative",
]);

export const PHYSICAL_TYPES: ReadonlySet<string> = new Set([
  "bludgeoning",
  "piercing",
  "slashing",
]);

export const TYPE_KNOWLEDGE_SKILL: Readonly<Record<string, string>> = Object.freeze({
  aberration: "dungeoneering",
  animal: "nature",
  construct: "arcana",
  dragon: "arcana",
  fey: "nature",
  humanoid: "local",
  "magical beast": "arcana",
  "monstrous humanoid": "nature",
  ooze: "dungeoneering",
  outsider: "planes",
  plant: "nature",
  undead: "religion",
  vermin: "nature",
});

export const MANEUVER_ACTION_ORDER = [
  "grapple",
  "trip",
  "disarm",
  "dirty_trick",
  "bull_rush",
  "escape_grapple",
  "hamstring",
] as const;

export type TacticalManeuverKind = (typeof MANEUVER_ACTION_ORDER)[number];

export const ARCH_NAMES = [
  "Control / SLA",
  "Reach / Bruiser",
  "Apex Flyer",
  "Ranged Skirmisher",
  "Agile Ambusher",
  "Mindless Tank",
] as const;

export const DIAL_NAMES = [
  "dmg",
  "kill",
  "focus",
  "aoe",
  "ctrl",
  "flank",
  "standoff",
  "aloft",
  "aoo_avoid",
  "survive",
  "engage",
  "charge_bold",
  "heal_w",
  "buff_w",
  "terrain_w",
  "voi_w",
] as const;

/**
 * Native 6x16 v2.1 CMA-ES minimax weights exported from `out/v21_cma_retrain.json`.
 */
export const W_V21_WEIGHTS: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([3.6085, 1.2273, 2.0748, 5.1298, 2.2865, 1.7826, 3.1311, 2.4438, 2.4866, 1.0987, -1.8169, -0.3071, 0.4725, 1.175, 1.5316, 0.78]),
  Object.freeze([4.1812, 1.2273, 2.2748, 5.7506, 0.3865, 3.5341, -2.1692, -0.0636, 1.2866, 0.1829, 1.4529, 1.1506, 0.4725, 1.175, 1.5316, 0.78]),
  Object.freeze([4.2853, 1.2273, 2.2748, 5.0664, 1.6865, 0.9367, 0.2659, 1.7374, 2.0866, -0.0537, -1.9473, 1.3868, 0.4725, 1.175, 1.5316, 0.78]),
  Object.freeze([3.9434, 1.2273, 2.4748, 5.7443, 1.961, 0.9455, 3.4311, 0.9198, 2.6866, 0.9976, -2.7105, -0.4161, 0.4725, 1.175, 1.5316, 0.78]),
  Object.freeze([5.3108, 1.2273, 2.6748, 4.9669, 1.5837, 3.6255, -0.5824, 0.5485, 2.2866, 0.279, -1.3422, 0.657, 0.4725, 1.175, 1.5316, 0.78]),
  Object.freeze([5.0758, 1.2273, 1.8748, 3.6981, 0.2, 0.5451, -3.207, -0.5863, 0.5866, -0.3574, 1.8259, 1.2202, 0.4725, 1.175, 1.5316, 0.78]),
]);

export type BeliefBoardMode = "blind" | "realistic" | "omniscient";

export type TacticalOverrideMode =
  | "normal"
  | "reckless"
  | "cautious"
  | "retreat"
  | `focus:${number}`;

export type TacticalActionKind =
  | "full_melee"
  | "move_melee"
  | "charge"
  | "ranged"
  | "probe"
  | "aoe"
  | "control"
  | "heal"
  | "buff"
  | "terrain"
  | "summon"
  | "polymorph"
  | "stand_up"
  | "ready_interrupt"
  | "delay"
  | "retreat"
  | "disengage"
  | "maneuver"
  | "spring_attack"
  | "consumable"
  | "defend";

export interface TacticalAttackSpec {
  readonly name: string;
  readonly atk: number;
  readonly dmg: number;
  readonly dmgType: string;
  readonly materials: readonly string[];
  readonly isTouch: boolean;
  readonly isSpell: boolean;
  readonly hasGrab: boolean;
  readonly hasTrip: boolean;
  readonly critMult: number;
  readonly attackKind: "manufactured" | "natural" | "spell";
  readonly bonusDiceDmg: number;
  readonly precisionDmg: number;
  readonly critRangeMin: number;
  readonly energyDrainLevels: number;
}

export interface TacticalAoESpec {
  readonly name: string;
  readonly shape: "burst" | "line" | "cone";
  readonly radiusSq: number;
  readonly rangeSq: number;
  readonly dmg: number;
  readonly dmgType: string;
  readonly dc: number;
  readonly saveType: "ref" | "fort" | "will";
  readonly halfOnSave: boolean;
  readonly isSpell: boolean;
  readonly subjectToSr: boolean;
  readonly uses: number;
  readonly cooldown: number;
  readonly spellLevel: number;
}

export interface TacticalControlSpec {
  readonly name: string;
  readonly rangeSq: number;
  readonly dc: number;
  readonly saveType: "will" | "fort" | "ref" | "none";
  readonly effect: string;
  readonly duration: number;
  readonly isSpell: boolean;
  readonly subjectToSr: boolean;
  readonly isMindAffecting: boolean;
  readonly uses: number;
  readonly spellLevel: number;
}

export interface TacticalHealSpec {
  readonly name: string;
  readonly rangeSq: number;
  readonly healAvg: number;
  readonly isAoeAllies: boolean;
  readonly radiusSq: number;
  readonly uses: number;
}

export interface TacticalBuffSpec {
  readonly name: string;
  readonly targetScope: "self" | "allies";
  readonly acBonus: number;
  readonly touchAcBonus: number;
  readonly atkBonus: number;
  readonly extraAttack: boolean;
  readonly concealment: number;
  readonly mirrorImages: number;
  readonly duration: number;
  readonly uses: number;
  readonly spellLevel: number;
  readonly bonusType?: string;
}

export interface TacticalTerrainSpec {
  readonly name: string;
  readonly shape: "burst" | "wall";
  readonly radiusSq: number;
  readonly rangeSq: number;
  readonly difficult: boolean;
  readonly concealment: number;
  readonly blocksMove: boolean;
  readonly blocksLos: boolean;
  readonly dc: number;
  readonly saveType: "ref" | "fort" | "will";
  readonly duration: number;
  readonly uses: number;
  readonly spellLevel: number;
}

export interface TacticalSummonSpec {
  readonly name: string;
  readonly spellLevel: number;
  readonly creatureName: string;
  readonly count: number;
  readonly rangeSq: number;
  readonly duration: number;
  readonly uses: number;
  readonly augmentSummoning: boolean;
  readonly superiorSummoning: boolean;
  readonly isSummonerSla: boolean;
}

export interface TacticalPolymorphSpec {
  readonly name: string;
  readonly formName: string;
  readonly spellLevel: number;
  readonly targetSize: string;
  readonly strBonus: number;
  readonly dexBonus: number;
  readonly conBonus: number;
  readonly nacBonus: number;
  readonly flySq: number;
  readonly reachSq: number;
  readonly grantPounce: boolean;
  readonly grantGrab: boolean;
  readonly naturalAttacks: readonly TacticalAttackSpec[];
  readonly breathWeapon: TacticalAoESpec | null;
  readonly duration: number;
  readonly uses: number;
}

export interface TacticalVisibleAppearance {
  readonly size: string;
  readonly footprint: number;
  readonly ctypeSilhouette: string;
  readonly armorClassVisual: string;
  readonly weaponVisual: string;
  readonly hasVisibleWings: boolean;
}

export interface TacticalActiveBuff {
  readonly name: string;
  readonly acBonus: number;
  readonly touchAcBonus: number;
  readonly atkBonus: number;
  readonly extraAttack: boolean;
  readonly concealment: number;
  readonly mirrorImages: number;
  readonly turnsLeft: number;
}

export interface TacticalConsumable {
  readonly name: string;
  readonly kind: "heal" | "buff" | "restore";
  readonly qty: number;
  readonly healAvg?: number;
  readonly acBonus?: number;
  readonly atkBonus?: number;
  readonly extraAttack?: boolean;
  readonly concealment?: number;
  readonly duration?: number;
}

export interface TacticalCreatureSpec {
  readonly name: string;
  readonly cr: number;
  readonly ctype: string;
  readonly size: string;
  readonly footprint: number;
  readonly hp: number;
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc?: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly cmd: number;
  readonly initMod: number;
  readonly landSq: number;
  readonly flySq: number;
  readonly reachSq: number;
  readonly minReachSq: number | null;
  readonly meleeFull: readonly TacticalAttackSpec[];
  readonly meleeSingle: TacticalAttackSpec | null;
  readonly rangedFull: readonly TacticalAttackSpec[];
  readonly rangedSingle: TacticalAttackSpec | null;
  readonly rangedRangeSq: number;
  readonly aoes: readonly TacticalAoESpec[];
  readonly controls: readonly TacticalControlSpec[];
  readonly heals: readonly TacticalHealSpec[];
  readonly buffs: readonly TacticalBuffSpec[];
  readonly terrains: readonly TacticalTerrainSpec[];
  readonly summons: readonly TacticalSummonSpec[];
  readonly polymorphs: readonly TacticalPolymorphSpec[];
  readonly drAmount: number;
  readonly drBypass: readonly string[];
  readonly energyResist: readonly (readonly [string, number])[];
  readonly energyImmune: readonly string[];
  readonly sr: number;
  readonly spellImmune: boolean;
  readonly precisionImmune: boolean;
  readonly mindImmune: boolean;
  readonly isIncorporeal: boolean;
  readonly fastHeal: number;
  readonly regenAmount: number;
  readonly regenSuppress: readonly string[];
  readonly hasPounce: boolean;
  readonly hasGrab: boolean;
  readonly hasTrip: boolean;
  readonly hasSneak: boolean;
  readonly sneakDice: number;
  readonly aoosPerRound: number;
  readonly acrobaticsMod: number;
  readonly intVal: number | null;
  readonly intTier: number;
  readonly isMindless: boolean;
  readonly knowledgeBonuses?: readonly (readonly [string, number])[];
  readonly moraleRetreatHp: number;
  readonly domArch: number;
  readonly archW: readonly [number, number, number, number, number, number];
  readonly appearance: TacticalVisibleAppearance;
  readonly feats: readonly string[];
  readonly tags: readonly string[];
  readonly constrictDmg: number;
  readonly hasVitalStrike: boolean;
  readonly useElephantInTheRoom: boolean;
  readonly hasSavageCharge: boolean;
  readonly isEidolon?: boolean;
  readonly unmodeledAbilities?: readonly string[];
}

export interface TacticalUnit {
  readonly uid: number;
  readonly tokenId?: string;
  readonly actorId?: string;
  readonly team: 0 | 1;
  readonly spec: TacticalCreatureSpec;
  x: number;
  y: number;
  z: number;
  hp: number;
  readonly aoeUses: number[];
  readonly aoeCds: number[];
  readonly ctrlUses: number[];
  readonly healUses: number[];
  readonly buffUses: number[];
  readonly terrainUses: number[];
  readonly summonUses: number[];
  readonly polyUses: number[];
  readonly activeBuffs: TacticalActiveBuff[];
  debuffTurns: number;
  grappledTurns: number;
  grapplerUid: number;
  prone: boolean;
  hidden: boolean;
  readyInterrupt: boolean;
  chargeAcPen: number;
  totalDef: number;
  aooLeft: number;
  fled: boolean;
  isSummon: boolean;
  polymorphedTurns: number;
  disarmedTurns: number;
  bombChargesLeft: number;
  readonly activeConditions: Set<string>;
  readonly combatConsumables: TacticalConsumable[];
  readonly canSpendStandard: boolean;
  readonly isPsychicCaster: boolean;
  readonly inAntimagicField: boolean;
  readonly negativeLevels: number;
}

export interface TacticalTileModifier {
  readonly kind: string;
  readonly difficult: boolean;
  readonly concealment: number;
  readonly blocksMove: boolean;
  readonly blocksLos: boolean;
  turnsLeft: number;
  readonly ownerTeam: number;
}

export interface TacticalBattleMapInput {
  readonly width: number;
  readonly height: number;
  readonly walls?: readonly (readonly [number, number])[];
  /** Optional Foundry continuous vector wall segments (in 5-ft grid coordinates). */
  readonly wallSegments?: readonly WallSegment[];
  readonly objectives?: readonly { readonly x: number; readonly y: number; readonly weight: number }[];
  readonly modifiers?: readonly {
    readonly x: number;
    readonly y: number;
    readonly kind: string;
    readonly difficult: boolean;
    readonly concealment: number;
    readonly blocksMove: boolean;
    readonly blocksLos: boolean;
    readonly turnsLeft: number;
    readonly ownerTeam: number;
  }[];
}

export interface TacticalAction {
  readonly kind: TacticalActionKind;
  readonly dest: readonly [number, number];
  readonly destZ: number;
  readonly targetUid: number;
  readonly abilityIdx: number;
  readonly aoeCenter: readonly [number, number];
  readonly pathAoos: number;
  readonly moveCost: number;
}

export interface TacticalCombatEvent {
  readonly roundNum: number;
  readonly kind:
    | "attack"
    | "save"
    | "damage"
    | "cast_buff"
    | "cast_spell"
    | "dispel"
    | "immune_resist"
    | "sr_block"
    | "sr_pass"
    | "sr_check"
    | "precision_immune"
    | "regen"
    | "fly"
    | "stealth_hide"
    | "stealth_drift"
    | "stealth_reveal";
  readonly actorUid: number;
  readonly targetUid: number;
  readonly rollTotal?: number;
  readonly isNat1?: boolean;
  readonly isNat20?: boolean;
  readonly hit?: boolean;
  readonly isTouch?: boolean;
  readonly dmgDealt?: number;
  readonly dmgBlocked?: number;
  readonly dmgType?: string;
  readonly materials?: readonly string[];
  readonly saveType?: string;
  readonly dc?: number;
  readonly passed?: boolean;
  readonly detail?: string;
}

export interface TacticalCandidateSummary {
  readonly action: TacticalAction;
  readonly actionDesc: string;
  readonly totalScore: number;
  readonly hpSwing: number;
  readonly threatCost: number;
  readonly coordBonus: number;
  readonly voiBonus: number;
  readonly targetTokenId?: string;
  readonly targetName?: string;
}

export interface TacticalCanvasPreview {
  readonly actorUid: number;
  readonly actorTokenId?: string;
  readonly dest: readonly [number, number];
  readonly destZ: number;
  readonly movePath: readonly (readonly [number, number])[];
  readonly targetUid: number;
  readonly targetTokenId?: string;
  readonly aoeCenter: readonly [number, number] | null;
  readonly aoeTiles: readonly (readonly [number, number])[];
  readonly pathAoos: number;
}

export interface TacticalDecisionReceipt {
  readonly roundNum: number;
  readonly actorUid: number;
  readonly actorTokenId?: string;
  readonly actorName: string;
  readonly team: 0 | 1;
  readonly overrideMode: TacticalOverrideMode;
  readonly beliefMode: BeliefBoardMode;
  readonly doctrine: string;
  readonly role: string;
  readonly chosenAction: string;
  readonly latencyMs: number;
  readonly topCandidates: readonly TacticalCandidateSummary[];
  readonly beliefSummary: Readonly<Record<string, string>>;
  readonly recentTmsEvents: readonly string[];
  readonly unmodeledAbilities: readonly string[];
  readonly original_book_verified: false;
}

const PERSONAL_RANGE_BUFF_TOKENS = [
  "shield",
  "mirror image",
  "divine favor",
  "divine power",
  "righteous might",
  "blink",
  "expeditious retreat",
  "true strike",
  "see invisibility",
  "arcane sight",
  "ironskin",
  "lead blades",
  "gravity bow",
  "long arm",
  "monstrous physique",
  "beast shape",
  "elemental body",
  "form of the dragon",
  "giant form",
  "transformation",
  "tenser",
  "angelic aspect",
] as const;

export function isPersonalRangeBuff(buff: TacticalBuffSpec): boolean {
  const name = buff.name.toLowerCase();
  if (name.includes("shield of faith") || name.includes("shield other")) {
    return false;
  }
  return PERSONAL_RANGE_BUFF_TOKENS.some((tok) => name.includes(tok));
}

export function isUnitAlive(unit: TacticalUnit): boolean {
  return unit.hp > 0 && !unit.fled;
}

export function unitFootprintTiles(unit: TacticalUnit, x = unit.x, y = unit.y): [number, number][] {
  const fp = Math.max(1, unit.spec.footprint);
  const out: [number, number][] = [];
  for (let dx = 0; dx < fp; dx += 1) {
    for (let dy = 0; dy < fp; dy += 1) {
      out.push([x + dx, y + dy]);
    }
  }
  return out;
}

export function unitMaxMoveSq(unit: TacticalUnit): number {
  return Math.max(unit.spec.landSq, unit.spec.flySq);
}

export function unitBuffAcBonus(unit: TacticalUnit): number {
  if (unit.inAntimagicField) return 0;
  let total = 0;
  for (const b of unit.activeBuffs) {
    total += b.acBonus;
  }
  return total;
}

export function unitBuffTouchBonus(unit: TacticalUnit): number {
  if (unit.inAntimagicField) return 0;
  let total = 0;
  for (const b of unit.activeBuffs) {
    total += b.touchAcBonus;
  }
  return total;
}

export function unitBuffAtkBonus(unit: TacticalUnit): number {
  if (unit.inAntimagicField) return 0;
  let total = 0;
  for (const b of unit.activeBuffs) {
    total += b.atkBonus;
  }
  return total;
}

export function unitHasHaste(unit: TacticalUnit): boolean {
  if (unit.inAntimagicField) return false;
  return unit.activeBuffs.some((b) => b.extraAttack);
}

export function unitBuffConcealment(unit: TacticalUnit): number {
  if (unit.inAntimagicField) return 0;
  let best = 0;
  for (const b of unit.activeBuffs) {
    if (b.concealment > best) best = b.concealment;
  }
  return best;
}

export function unitCanAct(unit: TacticalUnit): boolean {
  for (const c of ["dazed", "stunned", "paralyzed", "unconscious", "helpless", "cowering", "petrified", "dead"]) {
    if (unit.activeConditions.has(c)) return false;
  }
  return true;
}

export function unitCanFullAttack(unit: TacticalUnit): boolean {
  if (!unitCanAct(unit)) return false;
  if (unit.activeConditions.has("staggered") || unit.activeConditions.has("nauseated")) {
    return false;
  }
  return unit.canSpendStandard;
}

export function unitCanTakeAoo(
  unit: TacticalUnit,
  hasCombatReflexes: boolean,
  hasUncannyDodge: boolean,
): boolean {
  if (!unitCanAct(unit)) return false;
  if (unit.activeConditions.has("nauseated") || unit.activeConditions.has("panicked") || unit.activeConditions.has("frightened")) {
    return false;
  }
  if (unit.activeConditions.has("flat-footed") && !hasCombatReflexes && !hasUncannyDodge) {
    return false;
  }
  return true;
}

export function unitSpeedMultiplier(unit: TacticalUnit): number {
  if (unit.activeConditions.has("paralyzed") || unit.activeConditions.has("pinned") || unit.activeConditions.has("grappled")) {
    return 0;
  }
  let mult = 1;
  if (unit.activeConditions.has("entangled") || unit.activeConditions.has("exhausted")) {
    mult *= 0.5;
  }
  return mult;
}

export function cloneTacticalUnit(unit: TacticalUnit): TacticalUnit {
  return {
    ...unit,
    aoeUses: [...unit.aoeUses],
    aoeCds: [...unit.aoeCds],
    ctrlUses: [...unit.ctrlUses],
    healUses: [...unit.healUses],
    buffUses: [...unit.buffUses],
    terrainUses: [...unit.terrainUses],
    summonUses: [...unit.summonUses],
    polyUses: [...unit.polyUses],
    activeBuffs: unit.activeBuffs.map((b) => ({ ...b })),
    activeConditions: new Set(unit.activeConditions),
    combatConsumables: unit.combatConsumables.map((c) => ({ ...c })),
  };
}
