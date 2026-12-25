/**
 * Pure-TypeScript PF1e Tactical AI Controller v2 (`V2TacticalController`).
 *
 * Exact port of `engine/tactical_ai.py` from `pf1e-algebraic-engine`:
 * 1. Learned CMA-Minimax 6x16 archetype weights (`W_V21_WEIGHTS`) blended by creature simplex
 * 2. Strict Zero-Leak `BeliefBoardV2` shadow units (never peeks at hidden PC stats)
 * 3. Combined-Threat 2-Ply Lookahead (deadliest responder + 0.55x focus-fire sum)
 * 4. Gated, bounded Squad-HTN coordination (exact Hungarian assignment) + Delay-for-Flank
 * 5. Selective AoO policy with Combat Reflexes & hold-for-caster logic
 * 6. Unified HP-swing valuation across all 20 PF1e tactical action kinds + VoI probing
 * 7. Morale / Retreat thresholds + Objective tile weights
 * 8. GM Override modes (`normal`, `reckless`, `cautious`, `retreat`, `focus:<uid>`) + `TacticalDecisionReceipt`
 *
 * Pure TypeScript only — zero Foundry globals, zero DOM dependencies.
 */

import type { BeliefBoardV2 } from "./belief-board";
import {
  IncrementalThreatGrid,
  TacticalBattleMap,
  aoeAffectedTiles,
  canMeleeReach,
  dijkstraMoveMap,
  findBestAoEV2,
  findBestTerrainV2,
  footprintDist2d,
  hasCover,
  hasLos,
  hasOpenOppositeLane,
  isFlankingV2,
  reconstructMovePath,
  tileKey,
  totalConcealment,
  unitDist2d,
  unitDist3d,
  type DijkstraMoveEntry,
} from "./spatial-planner";
import {
  ARCH_NAMES,
  MANEUVER_ACTION_ORDER,
  W_V21_WEIGHTS,
  cloneTacticalUnit,
  isPersonalRangeBuff,
  isUnitAlive,
  unitBuffAcBonus,
  unitBuffAtkBonus,
  unitBuffTouchBonus,
  unitCanFullAttack,
  unitCanTakeAoo,
  unitFootprintTiles,
  unitHasHaste,
  unitMaxMoveSq,
  unitSpeedMultiplier,
  type TacticalAction,
  type TacticalAoESpec,
  type TacticalAttackSpec,
  type TacticalCandidateSummary,
  type TacticalCanvasPreview,
  type TacticalDecisionReceipt,
  type TacticalOverrideMode,
  type TacticalUnit,
} from "./types";

function clip(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function hitProb(atk: number, ac: number): number {
  return clip((21.0 - (ac - atk)) / 20.0, 0.05, 0.95);
}

/* -------------------------------------------------------------------------- */
/*  Exact Rectangular Hungarian Assignment (`linear_sum_assignment` parity)   */
/* -------------------------------------------------------------------------- */

export function linearSumAssignment(costMatrix: readonly (readonly number[])[]): [number, number][] {
  const nRows = costMatrix.length;
  if (nRows === 0) return [];
  const nCols = costMatrix[0]!.length;
  if (nCols === 0) return [];

  const transposed = nRows > nCols;
  const rows = transposed ? nCols : nRows;
  const cols = transposed ? nRows : nCols;

  const getCost = (r: number, c: number): number =>
    transposed ? costMatrix[c]![r]! : costMatrix[r]![c]!;

  // Standard O(rows^2 * cols) Jonker-Volgenant / Hungarian potential algorithm (1-indexed)
  const u = new Float64Array(rows + 1);
  const v = new Float64Array(cols + 1);
  const p = new Int32Array(cols + 1);
  const way = new Int32Array(cols + 1);

  for (let i = 1; i <= rows; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(cols + 1).fill(Infinity);
    const used = new Uint8Array(cols + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0]!;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= cols; j += 1) {
        if (used[j]) continue;
        const cur = getCost(i0 - 1, j - 1) - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= cols; j += 1) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }

  const pairs: [number, number][] = [];
  for (let j = 1; j <= cols; j += 1) {
    if (p[j]! > 0) {
      const r = p[j]! - 1;
      const c = j - 1;
      pairs.push(transposed ? [c, r] : [r, c]);
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs;
}

/* -------------------------------------------------------------------------- */
/*  Damage & Feat Helpers                                                     */
/* -------------------------------------------------------------------------- */

function aiVitalStrikeMult(unit: TacticalUnit, actionKind: string): number {
  const featsL = unit.spec.feats.map((f) => f.toLowerCase());
  const hasVs = unit.spec.hasVitalStrike || featsL.some((f) => f.includes("vital strike"));
  if (!hasVs) return 1;
  const eitr = unit.spec.useElephantInTheRoom;
  let legal = false;
  if (actionKind === "move_melee") legal = true;
  else if (actionKind === "spring_attack") legal = eitr;
  else if (actionKind === "charge") legal = eitr && unit.spec.hasSavageCharge;
  if (!legal) return 1;
  if (featsL.some((f) => f.includes("greater vital strike"))) return 4;
  if (featsL.some((f) => f.includes("improved vital strike"))) return 3;
  return 2;
}

function hasSpringAttack(unit: TacticalUnit): boolean {
  const featsL = unit.spec.feats.map((f) => f.toLowerCase());
  const tagsL = new Set(unit.spec.tags.map((t) => t.toLowerCase()));
  return tagsL.has("spring_attack") || featsL.some((f) => f.includes("spring attack") || f.includes("spring-heeled"));
}

function hasSpringHeeledReaping(unit: TacticalUnit): boolean {
  const featsL = unit.spec.feats.map((f) => f.toLowerCase());
  const tagsL = new Set(unit.spec.tags.map((t) => t.toLowerCase()));
  return tagsL.has("spring_heeled_reaping") || featsL.some((f) => f.includes("spring-heeled reaping"));
}

function attackerHasImprovedManeuver(unit: TacticalUnit, maneuverName: string, useEitr: boolean): boolean {
  const featsL = unit.spec.feats.map((f) => f.toLowerCase());
  const m = maneuverName.toLowerCase().replaceAll("_", " ");
  if (featsL.some((f) => f.includes(`improved ${m}`) || f.includes(`greater ${m}`))) return true;
  if (useEitr && (m === "trip" || m === "disarm" || m === "dirty trick" || m === "bull rush" || m === "hamstring")) {
    if (featsL.some((f) => f.includes("deft maneuvers") || f.includes("powerful maneuvers"))) return true;
  }
  return false;
}

export function expectedAttackDmgBelief(
  attacker: TacticalUnit,
  atkSpec: TacticalAttackSpec,
  targetShadow: TacticalUnit,
  board: BeliefBoardV2,
  bmap: TacticalBattleMap,
  flanking = false,
  charge = false,
  cover = false,
  vitalStrikeMult = 1,
): number {
  let baseAc: number;
  let bMult: number;
  let flatRed: number;
  let precImm: boolean;

  if (board.beliefs.has(targetShadow.uid)) {
    baseAc = board.expectedAc(targetShadow.uid, atkSpec.isTouch);
    [bMult, flatRed] = board.expectedDamageMultiplier(
      targetShadow.uid,
      atkSpec.dmgType,
      atkSpec.materials,
      atkSpec.isSpell,
      atkSpec.isSpell,
      Math.max(1, Math.round(attacker.spec.cr)),
    );
    precImm = board.beliefs.get(targetShadow.uid)!.precisionImmune === true;
  } else {
    baseAc = atkSpec.isTouch ? targetShadow.spec.touchAc : targetShadow.spec.ac;
    bMult = 1.0;
    flatRed = ["bludgeoning", "piercing", "slashing"].includes(atkSpec.dmgType) ? targetShadow.spec.drAmount : 0;
    precImm = targetShadow.spec.precisionImmune;
  }

  if (bMult <= 0.0) return 0.0;

  const isRangedAtk = atkSpec.isSpell || unitDist3d(attacker, targetShadow) > Math.max(1, attacker.spec.reachSq);
  const proneAcMod = targetShadow.prone ? (isRangedAtk ? 4.0 : -4.0) : 0.0;
  let effAc = baseAc - targetShadow.chargeAcPen + targetShadow.totalDef + (cover ? 4.0 : 0.0) + proneAcMod;
  if (!board.beliefs.has(targetShadow.uid)) {
    effAc += atkSpec.isTouch ? unitBuffTouchBonus(targetShadow) : unitBuffAcBonus(targetShadow);
  }

  const proneAtkPen = attacker.prone && !isRangedAtk ? -4 : 0;
  const grapAtkPen = attacker.grappledTurns > 0 ? -2 : 0;
  const disarmAtkPen = attacker.disarmedTurns > 0 && atkSpec.attackKind === "manufactured" ? -4 : 0;
  const atkBonus = atkSpec.atk + unitBuffAtkBonus(attacker) + (flanking ? 2 : 0) + (charge ? 2 : 0) + proneAtkPen + grapAtkPen + disarmAtkPen;
  let pHit = hitProb(atkBonus, effAc);

  let conc = totalConcealment(bmap, attacker, targetShadow);
  if (targetShadow.hidden) {
    conc = Math.max(conc, 0.5);
    const rad = board.beliefs.get(targetShadow.uid)?.posUncertaintyRadius ?? 2;
    pHit *= 1.0 / (1.0 + 0.5 * rad);
  }
  if (attacker.activeConditions.has("blinded")) conc = Math.max(conc, 0.5);
  pHit *= 1.0 - conc;

  const vsScale = vitalStrikeMult > 1 ? 1.0 + 0.6 * Math.max(0, vitalStrikeMult - 1) : 1.0;
  const rawBase = atkSpec.dmg * vsScale * (attacker.disarmedTurns > 0 && atkSpec.attackKind === "manufactured" ? 0.45 : 1.0);
  const baseDmg = Math.max(0.0, rawBase - flatRed);

  let sneakDmg = 0.0;
  if (!precImm) {
    sneakDmg += atkSpec.precisionDmg;
    if (flanking && attacker.spec.hasSneak && attacker.spec.sneakDice > 0) {
      sneakDmg += attacker.spec.sneakDice * 3.5;
    }
  }
  const tripBonus = atkSpec.hasTrip && !targetShadow.prone && targetShadow.z === 0 ? 3.5 : 0.0;
  const grabBonus = atkSpec.hasGrab && targetShadow.grappledTurns === 0 ? 3.0 + 0.55 * attacker.spec.constrictDmg : 0.0;
  const drainBonus = atkSpec.energyDrainLevels > 0 ? 7.0 * atkSpec.energyDrainLevels : 0.0;

  const threatW = Math.max(1, 21 - Math.max(15, Math.min(20, Math.trunc(atkSpec.critRangeMin)))) / 20.0;
  const critUp = 1.0 + threatW * pHit * Math.max(0.0, atkSpec.critMult - 1.0);
  return pHit * bMult * (baseDmg * critUp + atkSpec.bonusDiceDmg + sneakDmg + tripBonus + grabBonus + drainBonus);
}

function expectedRoutineDmgBelief(
  attacker: TacticalUnit,
  routine: readonly TacticalAttackSpec[],
  targetShadow: TacticalUnit,
  board: BeliefBoardV2,
  bmap: TacticalBattleMap,
  flanking = false,
  charge = false,
  cover = false,
): number {
  let total = 0.0;
  for (const a of routine) {
    total += expectedAttackDmgBelief(attacker, a, targetShadow, board, bmap, flanking, charge, cover);
  }
  if (unitHasHaste(attacker) && routine.length >= 1 && !charge) {
    total += expectedAttackDmgBelief(attacker, routine[0]!, targetShadow, board, bmap, flanking, false, cover);
  }
  return total;
}

function expectedAoeUnitDmg(
  caster: TacticalUnit,
  spec: TacticalAoESpec,
  targetShadow: TacticalUnit,
  board: BeliefBoardV2,
): number {
  let bMult: number;
  let flatRed: number;
  let pPass: number;

  if (board.beliefs.has(targetShadow.uid)) {
    [bMult, flatRed] = board.expectedDamageMultiplier(
      targetShadow.uid,
      spec.dmgType,
      [],
      spec.isSpell,
      spec.subjectToSr,
      Math.max(1, Math.round(caster.spec.cr)),
    );
    pPass = board.savePassProb(targetShadow.uid, spec.saveType, spec.dc);
  } else {
    bMult = 1.0;
    flatRed = 0.0;
    const sv = spec.saveType === "ref" ? targetShadow.spec.ref : spec.saveType === "fort" ? targetShadow.spec.fort : targetShadow.spec.will;
    pPass = clip((21.0 - (spec.dc - sv)) / 20.0, 0.05, 0.95);
  }
  if (bMult <= 0.0) return 0.0;
  const saveMult = spec.halfOnSave ? 0.5 * pPass + 1.0 * (1.0 - pPass) : 1.0 - pPass;
  return Math.max(0.0, spec.dmg * saveMult - flatRed) * bMult;
}

export function unitDprProxy(u: TacticalUnit): number {
  let best = 0.0;
  if (u.spec.meleeFull.length > 0) {
    best = Math.max(best, u.spec.meleeFull.reduce((s, a) => s + a.dmg * 0.55, 0));
  }
  if (u.spec.rangedFull.length > 0) {
    best = Math.max(best, u.spec.rangedFull.reduce((s, a) => s + a.dmg * 0.5, 0));
  }
  if (u.spec.aoes.length > 0) {
    best = Math.max(best, Math.max(...u.spec.aoes.map((a) => a.dmg * 0.9)));
  }
  if (u.spec.hasSneak) best += u.spec.sneakDice * 3.0;
  return Math.max(4.0, best);
}

export function describeTacticalAction(
  unit: TacticalUnit,
  act: TacticalAction,
  unitsById: ReadonlyMap<number, TacticalUnit>,
): string {
  const tgtName = unitsById.get(act.targetUid)?.spec.name ?? "";
  const zTag = act.destZ > 0 ? ` z=${act.destZ}` : "";
  const destStr = `(${act.dest[0]}, ${act.dest[1]})`;
  const centerStr = `(${act.aoeCenter[0]}, ${act.aoeCenter[1]})`;

  switch (act.kind) {
    case "full_melee":
      return `Full Melee -> ${tgtName} @ ${destStr}${zTag}`;
    case "move_melee":
      return `Move+Melee -> ${tgtName} @ ${destStr}${zTag} (aoos=${act.pathAoos})`;
    case "charge":
      return `Charge -> ${tgtName} @ ${destStr}${zTag}`;
    case "ranged":
      return `Ranged -> ${tgtName} @ ${destStr}${zTag}`;
    case "probe": {
      const an = unit.spec.rangedFull[act.abilityIdx]?.name ?? "Probe";
      return `VoI Probe (${an}) -> ${tgtName} @ ${destStr}`;
    }
    case "aoe": {
      const an = unit.spec.aoes[act.abilityIdx]?.name ?? "AoE";
      const tgtS = tgtName ? ` -> ${tgtName}` : "";
      return `AoE ${an}${tgtS} @ center=${centerStr} from ${destStr}${zTag}`;
    }
    case "control": {
      const cn = unit.spec.controls[act.abilityIdx]?.name ?? "Control";
      return `Control ${cn} -> ${tgtName} @ ${destStr}`;
    }
    case "heal": {
      const hn = unit.spec.heals[act.abilityIdx]?.name ?? "Heal";
      return `Heal ${hn} -> ${tgtName || "Allies"} @ ${destStr}`;
    }
    case "buff": {
      const bn = unit.spec.buffs[act.abilityIdx]?.name ?? "Buff";
      return `Buff ${bn} @ ${destStr}`;
    }
    case "terrain": {
      const tn = unit.spec.terrains[act.abilityIdx]?.name ?? "Terrain";
      return `Terrain ${tn} @ ${centerStr}`;
    }
    case "summon": {
      const s = unit.spec.summons[act.abilityIdx];
      return `Summon ${s?.name ?? "Summon"} (${s?.creatureName ?? ""}) @ ${centerStr}`;
    }
    case "polymorph": {
      const pn = unit.spec.polymorphs[act.abilityIdx]?.formName ?? "Form";
      return `Polymorph -> ${pn} @ ${destStr}`;
    }
    case "stand_up":
      return `Stand Up${tgtName ? ` + Strike -> ${tgtName}` : ""} @ ${destStr}`;
    case "ready_interrupt":
      return `Ready Spell Interrupt -> ${tgtName} @ ${destStr}`;
    case "delay":
      return `Delay for Flank @ ${destStr}`;
    case "retreat":
      return `Morale Retreat -> ${destStr}${zTag}`;
    case "disengage":
      return `Disengage -> ${destStr}${zTag}`;
    case "maneuver": {
      const mn = MANEUVER_ACTION_ORDER[act.abilityIdx] ?? "maneuver";
      return `Maneuver (${mn}) -> ${tgtName || "self"} @ ${destStr}`;
    }
    case "spring_attack": {
      const t2Name = act.abilityIdx > 0 ? unitsById.get(act.abilityIdx - 1)?.spec.name : undefined;
      return `Spring Attack -> ${tgtName}${t2Name ? ` + ${t2Name}` : ""} via ${centerStr} -> ${destStr}`;
    }
    case "consumable": {
      const cn = unit.combatConsumables[act.abilityIdx]?.name ?? "Potion";
      return `Consumable (${cn}) @ ${destStr}`;
    }
    default:
      return `Total Defense @ ${destStr}`;
  }
}

function actionDedupKey(a: TacticalAction): string {
  return `${a.kind}|${a.dest[0]},${a.dest[1]}|${a.destZ}|${a.targetUid}|${a.abilityIdx}|${a.aoeCenter[0]},${a.aoeCenter[1]}|${a.pathAoos}|${a.moveCost}`;
}

/* -------------------------------------------------------------------------- */
/*  V2TacticalController                                                      */
/* -------------------------------------------------------------------------- */

export interface V2TacticalControllerOptions {
  readonly weights?: readonly (readonly number[])[];
  readonly combinedThreat?: boolean;
  readonly enableVoi?: boolean;
  readonly enableHtn?: boolean;
  readonly enableDelayFlank?: boolean;
  readonly enableMorale?: boolean;
  readonly overrideMode?: TacticalOverrideMode;
}

export interface ChooseActionResult {
  readonly action: TacticalAction;
  readonly receipt: TacticalDecisionReceipt;
  readonly previews: readonly TacticalCanvasPreview[];
}

export class V2TacticalController {
  readonly W: readonly (readonly number[])[];
  readonly combinedThreat: boolean;
  readonly enableVoi: boolean;
  readonly enableHtn: boolean;
  readonly enableDelayFlank: boolean;
  readonly enableMorale: boolean;
  overrideMode: TacticalOverrideMode;

  constructor(options: V2TacticalControllerOptions = {}) {
    this.W = options.weights ?? W_V21_WEIGHTS;
    this.combinedThreat = options.combinedThreat ?? true;
    this.enableVoi = options.enableVoi ?? true;
    this.enableHtn = options.enableHtn ?? true;
    this.enableDelayFlank = options.enableDelayFlank ?? true;
    this.enableMorale = options.enableMorale ?? true;
    this.overrideMode = options.overrideMode ?? "normal";
  }

  private dialsFor(unit: TacticalUnit): number[] {
    let aw = [...unit.spec.archW];
    const sum = aw.reduce((s, v) => s + v, 0);
    if (aw.length !== 6 || sum <= 1e-6) {
      aw = [0, 1, 0, 0, 0, 0];
    } else {
      aw = aw.map((v) => v / sum);
    }

    const nCols = this.W[0]?.length ?? 16;
    const dials = new Array<number>(nCols).fill(0);
    for (let r = 0; r < 6; r += 1) {
      const wRow = this.W[r]!;
      const weight = aw[r]!;
      for (let c = 0; c < nCols; c += 1) {
        dials[c] = dials[c]! + weight * wRow[c]!;
      }
    }

    const mode = this.overrideMode.toLowerCase();
    if (mode === "reckless") {
      dials[0] = dials[0]! * 1.35;
      dials[1] = dials[1]! * 1.3;
      dials[8] = dials[8]! * 0.25;
      dials[9] = dials[9]! * 0.2;
      dials[11] = dials[11]! + 1.5;
    } else if (mode === "cautious") {
      dials[6] = dials[6]! + 1.2;
      dials[8] = dials[8]! * 1.6;
      dials[9] = dials[9]! + 1.8;
      dials[11] = dials[11]! - 1.2;
    }
    return dials;
  }

  doctrineAndRole(unit: TacticalUnit, allies: readonly TacticalUnit[]): readonly [string, string] {
    const archLabel = ARCH_NAMES[Math.abs(unit.spec.domArch) % 6] ?? "Reach / Bruiser";
    const intTier = unit.spec.intTier;
    let doc: string;
    if (intTier <= 0) {
      doc = `Mindless Reflex (${archLabel})`;
    } else if (intTier <= 2) {
      doc = `Instinctive Pack (${archLabel})`;
    } else if (allies.filter((a) => isUnitAlive(a) && a.spec.intTier >= 3).length >= 2 && this.enableHtn) {
      doc = `Squad-HTN + Combined-Threat 2-Ply (${archLabel})`;
    } else {
      doc = this.combinedThreat ? `Solo Combined-Threat 2-Ply (${archLabel})` : `Solo 2-Ply (${archLabel})`;
    }

    let role: string;
    if (unit.spec.heals.length > 0 && unit.healUses.some((u) => u > 0)) {
      role = "Healer / Support";
    } else if (unit.spec.hasSneak || (unit.spec.tags.includes("pack_flanker") && allies.length >= 2)) {
      role = "Flank Striker";
    } else if (unit.spec.aoes.length > 0 || unit.spec.controls.length > 0 || unit.spec.terrains.length > 0) {
      role = "Blaster / Controller";
    } else if (unit.spec.flySq > 0) {
      role = "Aerial Striker";
    } else if (unit.spec.rangedSingle && unit.spec.rangedRangeSq >= 8 && unit.spec.domArch === 3) {
      role = "Ranged Skirmisher";
    } else {
      role = "Frontline Bruiser";
    }
    return [doc, role];
  }

  /* ------------------------------------------------------------------------ */
  /*  Selective AoO Policy (Combat Reflexes + Hold for Caster)                */
  /* ------------------------------------------------------------------------ */

  shouldTakeAoo(
    reactor: TacticalUnit,
    provoker: TacticalUnit,
    units: readonly TacticalUnit[],
    bmap: TacticalBattleMap,
    board: BeliefBoardV2,
  ): boolean {
    if (!isUnitAlive(reactor) || reactor.aooLeft <= 0 || !reactor.spec.meleeSingle) return false;
    const hasCombatReflexes = reactor.spec.tags.includes("combat_reflexes")
      || reactor.spec.feats.some((f) => f.toLowerCase().includes("combat reflexes"));
    const hasUncanny = reactor.spec.tags.includes("uncanny_dodge")
      || reactor.spec.feats.some((f) => f.toLowerCase().includes("uncanny"));
    if (!unitCanTakeAoo(reactor, hasCombatReflexes, hasUncanny)) return false;
    if (reactor.grappledTurns > 0 || reactor.debuffTurns > 0) return false;
    if (reactor.aooLeft >= 2 || reactor.spec.intTier <= 2 || this.overrideMode === "reckless") return true;

    const pShadow = board.buildBeliefShadowUnit(provoker);
    const pDmg = expectedAttackDmgBelief(reactor, reactor.spec.meleeSingle, pShadow, board, bmap);
    if (pDmg >= pShadow.hp * 0.75) return true;

    for (const other of units) {
      if (!isUnitAlive(other) || other.team === reactor.team || other.uid === provoker.uid) continue;
      if (!canMeleeReach(reactor, other, bmap)) continue;
      const oShadow = board.buildBeliefShadowUnit(other);
      const oDmg = expectedAttackDmgBelief(reactor, reactor.spec.meleeSingle, oShadow, board, bmap);
      const oIsCaster = Boolean(board.beliefs.get(other.uid)?.inferredCaster);
      if (oIsCaster && oDmg > pDmg * 1.35 && pShadow.spec.appearance.armorClassVisual === "heavy_armor") {
        return false;
      }
    }
    return true;
  }

  /* ------------------------------------------------------------------------ */
  /*  Gated Squad-HTN Target Assignment                                       */
  /* ------------------------------------------------------------------------ */

  htnPrimaryTargets(
    actor: TacticalUnit,
    allies: readonly TacticalUnit[],
    shadowEnemies: readonly TacticalUnit[],
  ): Map<number, number> {
    const assigned = new Map<number, number>();
    if (!this.enableHtn || actor.spec.intTier < 3) return assigned;
    const tacticalAllies = allies.filter((a) => isUnitAlive(a) && a.spec.intTier >= 3 && a.debuffTurns === 0);
    if (tacticalAllies.length < 2 || shadowEnemies.length === 0) return assigned;

    if (shadowEnemies.length === 1) {
      for (const a of tacticalAllies) assigned.set(a.uid, shadowEnemies[0]!.uid);
      return assigned;
    }

    const cost: number[][] = tacticalAllies.map((a) =>
      shadowEnemies.map((e) => {
        const dist = unitDist3d(a, e);
        const hpFrac = e.hp / Math.max(1.0, e.spec.hp);
        const threat = unitDprProxy(e);
        const distPen = dist * (a.spec.rangedSingle || a.spec.aoes.length > 0 ? 0.25 : 0.75);
        const killBonus = e.hp <= unitDprProxy(a) * 1.2 ? 2.5 : (1.0 - hpFrac) * 1.5;
        return distPen - killBonus - 0.08 * threat;
      }),
    );

    for (const [r, c] of linearSumAssignment(cost)) {
      assigned.set(tacticalAllies[r]!.uid, shadowEnemies[c]!.uid);
    }
    return assigned;
  }

  /* ------------------------------------------------------------------------ */
  /*  Candidate Generation                                                    */
  /* ------------------------------------------------------------------------ */

  private generateCandidates(
    unit: TacticalUnit,
    allies: readonly TacticalUnit[],
    shadowEnemies: readonly TacticalUnit[],
    shadowUnits: readonly TacticalUnit[],
    bmap: TacticalBattleMap,
    threatGrid: IncrementalThreatGrid,
    board: BeliefBoardV2,
    canDelay: boolean,
    pendingAllyUids?: ReadonlySet<number>,
  ): {
    readonly candidates: TacticalAction[];
    readonly dmapGround: Map<string, DijkstraMoveEntry>;
    readonly dmapAir: Map<string, DijkstraMoveEntry>;
    readonly dmapCharge: Map<string, DijkstraMoveEntry> | null;
  } {
    const cands: TacticalAction[] = [];
    const enemyTeam: 0 | 1 = unit.team === 0 ? 1 : 0;
    const activeConds = unit.activeConditions;
    const isNauseated = activeConds.has("nauseated");
    const isStaggered = activeConds.has("staggered");
    const isPanicked = activeConds.has("panicked");
    const isParalyzedPsychic = activeConds.has("paralyzed") && unit.isPsychicCaster;
    const hasStd = unit.canSpendStandard;

    const speedMult = unitSpeedMultiplier(unit);
    let dmapGround: Map<string, DijkstraMoveEntry>;
    let dmapAir: Map<string, DijkstraMoveEntry> = new Map();
    let dmapCharge: Map<string, DijkstraMoveEntry> | null = null;

    if (isParalyzedPsychic || speedMult <= 0 || unit.grappledTurns > 0) {
      dmapGround = new Map([[tileKey(unit.x, unit.y), { x: unit.x, y: unit.y, moveCost: 0, pathAoos: 0, parent: null }]]);
    } else {
      const gSpd = unit.spec.landSq > 0 ? unit.spec.landSq : unit.spec.flySq;
      const gBudget = speedMult >= 1.0
        ? Math.min(gSpd, 14)
        : gSpd > 0 ? Math.max(1, Math.trunc(Math.min(gSpd, 14) * speedMult)) : 0;
      dmapGround = gBudget > 0
        ? dijkstraMoveMap(unit, shadowUnits, bmap, threatGrid, gBudget, 0)
        : new Map([[tileKey(unit.x, unit.y), { x: unit.x, y: unit.y, moveCost: 0, pathAoos: 0, parent: null }]]);
      if (unit.spec.flySq > 0) {
        const aBudget = speedMult >= 1.0
          ? Math.min(unit.spec.flySq, 12)
          : Math.max(1, Math.trunc(Math.min(unit.spec.flySq, 12) * speedMult));
        if (aBudget > 0) dmapAir = dijkstraMoveMap(unit, shadowUnits, bmap, threatGrid, aBudget, 3);
      }
    }

    const pushCand = (a: TacticalAction): void => {
      cands.push(a);
    };

    pushCand({ kind: "defend", dest: [unit.x, unit.y], destZ: unit.z, targetUid: -1, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0 });

    const bestRetreatFrom = (pool: Map<string, DijkstraMoveEntry>): DijkstraMoveEntry | null => {
      let best: DijkstraMoveEntry | null = null;
      let bestSc = -Infinity;
      for (const entry of pool.values()) {
        const minDist = Math.min(...shadowEnemies.map((e) => unitDist2d(unit, e, entry.x, entry.y)));
        const onEdge = entry.x === 0 || entry.x === bmap.width - unit.spec.footprint || entry.y === 0 || entry.y === bmap.height - unit.spec.footprint;
        const sc = minDist - 2.0 * entry.pathAoos + (onEdge ? 2.0 : 0.0);
        if (sc > bestSc) {
          bestSc = sc;
          best = entry;
        }
      }
      return best;
    };

    if (isPanicked) {
      const useAir = unit.spec.flySq > 0 && dmapAir.size > 0;
      const pool = useAir ? dmapAir : dmapGround;
      const ret = shadowEnemies.length > 0 ? bestRetreatFrom(pool) : null;
      if (ret) {
        pushCand({ kind: "retreat", dest: [ret.x, ret.y], destZ: useAir ? 3 : 0, targetUid: -1, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: ret.pathAoos, moveCost: ret.moveCost });
      }
      return { candidates: cands, dmapGround, dmapAir, dmapCharge };
    }

    if (!isParalyzedPsychic && unit.prone) {
      const standAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
      pushCand({ kind: "stand_up", dest: [unit.x, unit.y], destZ: unit.z, targetUid: -1, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: standAoo, moveCost: 0 });
      if (!isNauseated && hasStd) {
        if (unit.spec.meleeSingle) {
          for (const e of shadowEnemies) {
            if (canMeleeReach(unit, e, bmap)) {
              if (!isStaggered) {
                pushCand({ kind: "stand_up", dest: [unit.x, unit.y], destZ: unit.z, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: standAoo, moveCost: 0 });
              }
              const mkind = unitCanFullAttack(unit) ? "full_melee" : "move_melee";
              pushCand({ kind: mkind, dest: [unit.x, unit.y], destZ: unit.z, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0 });
            }
          }
        }
        if (unit.spec.rangedSingle && unit.spec.rangedRangeSq > 0) {
          if (unit.spec.rangedSingle.isSpell || unit.spec.rangedSingle.name.toLowerCase().includes("crossbow")) {
            for (const e of shadowEnemies) {
              if (unitDist3d(unit, e) <= unit.spec.rangedRangeSq && hasLos(bmap, unit.x, unit.y, unit.spec.footprint, e.x, e.y, e.spec.footprint)) {
                pushCand({ kind: "ranged", dest: [unit.x, unit.y], destZ: unit.z, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0 });
              }
            }
          }
        }
      }
      return { candidates: cands, dmapGround, dmapAir, dmapCharge };
    }

    // 1. Morale Retreat
    const hpFrac = unit.hp / Math.max(1.0, unit.spec.hp);
    const allyHp = allies.filter((a) => isUnitAlive(a)).reduce((s, a) => s + a.hp, 0);
    const enemyHpEst = shadowEnemies.filter((e) => isUnitAlive(e)).reduce((s, e) => s + e.hp, 0);
    const wantsRetreat = this.overrideMode === "retreat" || (
      this.enableMorale
      && unit.spec.moraleRetreatHp > 0
      && hpFrac <= unit.spec.moraleRetreatHp
      && (enemyHpEst > allyHp * 1.15 || allies.filter((a) => isUnitAlive(a)).length === 1)
    );
    if (wantsRetreat) {
      const useAir = unit.spec.flySq > 0 && dmapAir.size > 0;
      const ret = bestRetreatFrom(useAir ? dmapAir : dmapGround);
      if (ret) {
        pushCand({ kind: "retreat", dest: [ret.x, ret.y], destZ: useAir ? 3 : 0, targetUid: -1, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: ret.pathAoos, moveCost: ret.moveCost });
      }
    }

    // Nauseated / no standard action
    if (isNauseated || !hasStd) {
      if (dmapGround.size > 0 && shadowEnemies.length > 0) {
        const nearestE = shadowEnemies.reduce((best, cur) => (unitDist3d(unit, cur) < unitDist3d(unit, best) ? cur : best));
        let chosen: DijkstraMoveEntry | null = null;
        if (isNauseated) {
          let bestSc = -Infinity;
          for (const entry of dmapGround.values()) {
            const sc = Math.min(...shadowEnemies.map((e) => unitDist2d(unit, e, entry.x, entry.y))) - 3.0 * entry.pathAoos;
            if (sc > bestSc) { bestSc = sc; chosen = entry; }
          }
        } else {
          let bestSc = Infinity;
          for (const entry of dmapGround.values()) {
            const sc = footprintDist2d(entry.x, entry.y, unit.spec.footprint, nearestE.x, nearestE.y, nearestE.spec.footprint) + 1.5 * entry.pathAoos;
            if (sc < bestSc) { bestSc = sc; chosen = entry; }
          }
        }
        if (chosen) {
          pushCand({ kind: "disengage", dest: [chosen.x, chosen.y], destZ: 0, targetUid: nearestE.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: chosen.pathAoos, moveCost: chosen.moveCost });
        }
      }
      return { candidates: cands, dmapGround, dmapAir, dmapCharge };
    }

    // 2. Universal Delay-for-Flank
    if (
      !isParalyzedPsychic
      && canDelay
      && this.enableDelayFlank
      && unit.spec.meleeSingle
      && unit.debuffTurns === 0
      && unit.grappledTurns === 0
      && (unit.spec.hasSneak || unit.spec.tags.includes("pack_flanker"))
    ) {
      const unactedFrontline = allies.filter(
        (a) =>
          isUnitAlive(a)
          && a.uid !== unit.uid
          && (pendingAllyUids === undefined || pendingAllyUids.has(a.uid))
          && a.spec.meleeSingle !== null
          && a.debuffTurns === 0
          && a.grappledTurns === 0
          && a.spec.heals.length === 0
          && a.spec.aoes.length === 0
          && !shadowEnemies.some((e) => canMeleeReach(a, e, bmap)),
      );
      if (unactedFrontline.length > 0) {
        const rU = Math.max(1, unit.spec.reachSq);
        const ufp = unit.spec.footprint;
        let alreadyCanFlank = false;
        for (const e of shadowEnemies) {
          if (e.z > rU) continue;
          const x0 = Math.max(0, e.x - rU - ufp + 1);
          const x1 = Math.min(bmap.width - ufp, e.x + e.spec.footprint - 1 + rU);
          const y0 = Math.max(0, e.y - rU - ufp + 1);
          const y1 = Math.min(bmap.height - ufp, e.y + e.spec.footprint - 1 + rU);
          for (let px = x0; px <= x1 && !alreadyCanFlank; px += 1) {
            for (let py = y0; py <= y1 && !alreadyCanFlank; py += 1) {
              if (dmapGround.has(tileKey(px, py)) && isFlankingV2(unit, e, shadowUnits, bmap, px, py, 0)) {
                alreadyCanFlank = true;
              }
            }
          }
          if (alreadyCanFlank) break;
        }
        if (!alreadyCanFlank) {
          const spdG = unit.spec.landSq > 0 ? unit.spec.landSq : unit.spec.flySq;
          const flankChargeAvail = shadowEnemies.some(
            (e) =>
              allies.some((a) => isUnitAlive(a) && a.uid !== unit.uid && a.spec.meleeSingle && canMeleeReach(a, e, bmap))
              && unitDist2d(unit, e) <= Math.min(spdG * 2, 18) + rU,
          );
          if (flankChargeAvail) alreadyCanFlank = true;
        }
        if (!alreadyCanFlank) {
          pushCand({ kind: "delay", dest: [unit.x, unit.y], destZ: unit.z, targetUid: -1, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0 });
        }
      }
    }

    // 3. Full Melee, Move+Melee & Charge
    const chargeBlocked = ["entangled", "fatigued", "exhausted", "grappled", "pinned", "paralyzed", "panicked", "frightened"].some((c) => activeConds.has(c))
      || unit.grappledTurns > 0
      || isStaggered;

    if (unit.spec.meleeSingle && !isParalyzedPsychic) {
      const rU = Math.max(1, unit.spec.reachSq);
      const ufp = unit.spec.footprint;
      const fiveFtTiles: [number, number][] = [];
      for (const entry of dmapGround.values()) {
        const isCurrent = entry.x === unit.x && entry.y === unit.y && unit.z === 0;
        const isFiveFt = Math.max(Math.abs(entry.x - unit.x), Math.abs(entry.y - unit.y)) <= 1
          && entry.moveCost <= 1 && entry.pathAoos === 0 && unit.z === 0;
        if (isCurrent || isFiveFt) fiveFtTiles.push([entry.x, entry.y]);
      }
      if (unit.z > 0 && dmapAir.has(tileKey(unit.x, unit.y))) {
        fiveFtTiles.push([unit.x, unit.y]);
      }

      for (const e of shadowEnemies) {
        if (unitCanFullAttack(unit)) {
          let bestFullPos: readonly [[number, number], number] | null = null;
          let bestFullRank: readonly [number, number, number] = [-1, -1, -1];
          for (const [px, py] of fiveFtTiles) {
            const zHere = dmapGround.has(tileKey(px, py)) && unit.z === 0 ? 0 : unit.z;
            if (!canMeleeReach(unit, e, bmap, px, py, zHere)) continue;
            const flk = isFlankingV2(unit, e, shadowUnits, bmap, px, py, zHere) ? 1 : 0;
            const lane = hasOpenOppositeLane(unit, e, shadowUnits, bmap, px, py) ? 1 : 0;
            const stay = px === unit.x && py === unit.y ? 1 : 0;
            if (
              flk > bestFullRank[0]
              || (flk === bestFullRank[0] && lane > bestFullRank[1])
              || (flk === bestFullRank[0] && lane === bestFullRank[1] && stay > bestFullRank[2])
            ) {
              bestFullRank = [flk, lane, stay];
              bestFullPos = [[px, py], zHere];
            }
          }
          if (bestFullPos) {
            const [pos, zHere] = bestFullPos;
            const mc = pos[0] === unit.x && pos[1] === unit.y ? 0 : 1;
            pushCand({ kind: "full_melee", dest: pos, destZ: zHere, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: mc });
          }
        }

        if (e.z > rU) continue;
        const x0 = Math.max(0, e.x - rU - ufp + 1);
        const x1 = Math.min(bmap.width - ufp, e.x + e.spec.footprint - 1 + rU);
        const y0 = Math.max(0, e.y - rU - ufp + 1);
        const y1 = Math.min(bmap.height - ufp, e.y + e.spec.footprint - 1 + rU);

        type ReachTile = { pos: [number, number]; mc: number; aoos: number; flk: number; lane: number };
        const reachTiles: ReachTile[] = [];
        for (let px = x0; px <= x1; px += 1) {
          for (let py = y0; py <= y1; py += 1) {
            const dm = dmapGround.get(tileKey(px, py));
            if (!dm) continue;
            if (isStaggered && (dm.moveCost > 1 || (dm.moveCost === 1 && dm.pathAoos > 0) || Math.max(Math.abs(px - unit.x), Math.abs(py - unit.y)) > 1)) {
              continue;
            }
            if (!canMeleeReach(unit, e, bmap, px, py, 0)) continue;
            const flk = isFlankingV2(unit, e, shadowUnits, bmap, px, py, 0) ? 1 : 0;
            const lane = hasOpenOppositeLane(unit, e, shadowUnits, bmap, px, py) ? 1 : 0;
            reachTiles.push({ pos: [px, py], mc: dm.moveCost, aoos: dm.pathAoos, flk, lane });
          }
        }

        if (reachTiles.length > 0) {
          let bestMv = reachTiles[0]!;
          let bestMvSc = bestMv.flk * 3 - bestMv.aoos * 2 + bestMv.lane * 1.2 - 0.1 * bestMv.mc;
          let minAooMv = reachTiles[0]!;
          for (const t of reachTiles) {
            const sc = t.flk * 3 - t.aoos * 2 + t.lane * 1.2 - 0.1 * t.mc;
            if (sc > bestMvSc) { bestMvSc = sc; bestMv = t; }
            if (
              t.aoos < minAooMv.aoos
              || (t.aoos === minAooMv.aoos && t.mc < minAooMv.mc)
              || (t.aoos === minAooMv.aoos && t.mc === minAooMv.mc && t.flk > minAooMv.flk)
              || (t.aoos === minAooMv.aoos && t.mc === minAooMv.mc && t.flk === minAooMv.flk && t.lane > minAooMv.lane)
            ) {
              minAooMv = t;
            }
          }
          pushCand({ kind: "move_melee", dest: bestMv.pos, destZ: 0, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: bestMv.aoos, moveCost: bestMv.mc });
          if (minAooMv.pos[0] !== bestMv.pos[0] || minAooMv.pos[1] !== bestMv.pos[1]) {
            pushCand({ kind: "move_melee", dest: minAooMv.pos, destZ: 0, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: minAooMv.aoos, moveCost: minAooMv.mc });
          }
        } else if (!chargeBlocked) {
          const spdG = unit.spec.landSq > 0 ? unit.spec.landSq : unit.spec.flySq;
          const chgLim = Math.min(spdG * 2, 18);
          if (unitDist2d(unit, e) <= chgLim + rU) {
            if (!dmapCharge) {
              dmapCharge = dijkstraMoveMap(unit, shadowUnits, bmap, threatGrid, chgLim, 0);
            }
            let bestChg: ReachTile | null = null;
            let bestChgSc = -Infinity;
            for (let px = x0; px <= x1; px += 1) {
              for (let py = y0; py <= y1; py += 1) {
                const dm = dmapCharge.get(tileKey(px, py));
                if (!dm || dm.moveCost <= spdG) continue;
                if (!canMeleeReach(unit, e, bmap, px, py, 0)) continue;
                const flk = isFlankingV2(unit, e, shadowUnits, bmap, px, py, 0) ? 1 : 0;
                const lane = hasOpenOppositeLane(unit, e, shadowUnits, bmap, px, py) ? 1 : 0;
                const sc = flk * 3 + lane * 1.2 - dm.pathAoos * 2 - 0.1 * dm.moveCost;
                if (sc > bestChgSc) {
                  bestChgSc = sc;
                  bestChg = { pos: [px, py], mc: dm.moveCost, aoos: dm.pathAoos, flk, lane };
                }
              }
            }
            if (bestChg) {
              pushCand({ kind: "charge", dest: bestChg.pos, destZ: 0, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: bestChg.aoos, moveCost: bestChg.mc });
            }
          }
        }
      }
    }

    // 4. Ranged Attacks & Cheap VoI Probes
    const rangedPool = unit.spec.rangedFull.length > 0
      ? unit.spec.rangedFull
      : unit.spec.rangedSingle ? [unit.spec.rangedSingle] : [];
    const onlyBombsEmpty = unit.bombChargesLeft === 0
      && rangedPool.length > 0
      && rangedPool.every((r) => !r.isSpell && r.name.toLowerCase().includes("bomb"));
    const hasSpellRanged = rangedPool.some((r) => r.isSpell);

    if (unit.spec.rangedSingle && unit.spec.rangedRangeSq > 0 && !onlyBombsEmpty && (!isParalyzedPsychic || hasSpellRanged)) {
      const safeSpots: { pos: [number, number]; pz: number; mc: number; aoos: number }[] = [];
      if (!threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z)) {
        safeSpots.push({ pos: [unit.x, unit.y], pz: unit.z, mc: 0, aoos: 0 });
      } else {
        for (const entry of dmapGround.values()) {
          if (entry.moveCost <= 1 && entry.pathAoos === 0 && !threatGrid.isThreatened(enemyTeam, entry.x, entry.y, unit.spec.footprint, 0)) {
            safeSpots.push({ pos: [entry.x, entry.y], pz: 0, mc: entry.moveCost, aoos: entry.pathAoos });
            break;
          }
        }
      }
      const isMeleeStriker = (unit.spec.hasSneak || unit.spec.domArch === 1 || unit.spec.domArch === 4) && unit.spec.meleeSingle !== null;
      if (dmapGround.size > 0) {
        if (isMeleeStriker) {
          let bestStage: DijkstraMoveEntry | null = null;
          let bestSc = Infinity;
          for (const entry of dmapGround.values()) {
            const minDist = Math.min(...shadowEnemies.map((e) => unitDist2d(unit, e, entry.x, entry.y)));
            const sc = entry.pathAoos * 8.0
              + (threatGrid.isThreatened(enemyTeam, entry.x, entry.y, unit.spec.footprint, 0) ? 6.0 : 0.0)
              + Math.abs(minDist - 3.0);
            if (sc < bestSc) { bestSc = sc; bestStage = entry; }
          }
          if (bestStage && safeSpots.every((s) => s.pos[0] !== bestStage!.x || s.pos[1] !== bestStage!.y || s.pz !== 0)) {
            safeSpots.push({ pos: [bestStage.x, bestStage.y], pz: 0, mc: bestStage.moveCost, aoos: bestStage.pathAoos });
          }
        } else {
          let bestKite: DijkstraMoveEntry | null = null;
          let bestSc = -Infinity;
          for (const entry of dmapGround.values()) {
            const minDist = Math.min(...shadowEnemies.map((e) => unitDist2d(unit, e, entry.x, entry.y)));
            const sc = minDist - 3.0 * entry.pathAoos - (threatGrid.isThreatened(enemyTeam, entry.x, entry.y, unit.spec.footprint, 0) ? 2.0 : 0.0);
            if (sc > bestSc) { bestSc = sc; bestKite = entry; }
          }
          if (bestKite && safeSpots.every((s) => s.pos[0] !== bestKite!.x || s.pos[1] !== bestKite!.y || s.pz !== 0)) {
            safeSpots.push({ pos: [bestKite.x, bestKite.y], pz: 0, mc: bestKite.moveCost, aoos: bestKite.pathAoos });
          }
        }
      }
      if (dmapAir.size > 0) {
        let bestAir: DijkstraMoveEntry | null = null;
        let bestSc = -Infinity;
        for (const entry of dmapAir.values()) {
          const minDist = Math.min(...shadowEnemies.map((e) => unitDist2d(unit, e, entry.x, entry.y)));
          const sc = minDist - 2.0 * entry.pathAoos;
          if (sc > bestSc) { bestSc = sc; bestAir = entry; }
        }
        if (bestAir) safeSpots.push({ pos: [bestAir.x, bestAir.y], pz: 3, mc: bestAir.moveCost, aoos: bestAir.pathAoos });
      }
      if (safeSpots.length === 0) safeSpots.push({ pos: [unit.x, unit.y], pz: unit.z, mc: 0, aoos: 0 });

      for (const e of shadowEnemies) {
        for (const spot of safeSpots.slice(0, 2)) {
          if (isStaggered && (spot.mc > 1 || (spot.mc === 1 && spot.aoos > 0) || spot.pz !== unit.z || Math.max(Math.abs(spot.pos[0] - unit.x), Math.abs(spot.pos[1] - unit.y)) > 1)) {
            continue;
          }
          if (unitDist3d(unit, e, spot.pos[0], spot.pos[1], spot.pz) > unit.spec.rangedRangeSq) continue;
          if (!hasLos(bmap, spot.pos[0], spot.pos[1], unit.spec.footprint, e.x, e.y, e.spec.footprint)) continue;
          const castAoo = threatGrid.isThreatened(enemyTeam, spot.pos[0], spot.pos[1], unit.spec.footprint, spot.pz, true) ? 1 : 0;
          if (this.enableVoi && unit.spec.rangedFull.some((r) => r.isSpell)) {
            for (let ridx = 0; ridx < unit.spec.rangedFull.length; ridx += 1) {
              pushCand({ kind: "probe", dest: spot.pos, destZ: spot.pz, targetUid: e.uid, abilityIdx: ridx, aoeCenter: [-1, -1], pathAoos: spot.aoos + castAoo, moveCost: spot.mc });
            }
          } else {
            pushCand({ kind: "ranged", dest: spot.pos, destZ: spot.pz, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: spot.aoos + castAoo, moveCost: spot.mc });
          }
        }
      }
    }

    // 5. Full-Grid Zero-FF AoEs
    const focusUid = this.parseFocusUid();
    for (let aidx = 0; aidx < unit.spec.aoes.length; aidx += 1) {
      const aspec = unit.spec.aoes[aidx]!;
      const usesLeft = unit.aoeUses[aidx] ?? aspec.uses;
      const cdLeft = unit.aoeCds[aidx] ?? 0;
      if (usesLeft === 0 || cdLeft > 0) continue;

      const eWeights = new Map<number, number>();
      let maxW = 0;
      for (const e of shadowEnemies) {
        const w = expectedAoeUnitDmg(unit, aspec, e, board);
        eWeights.set(e.uid, w);
        if (w > maxW) maxW = w;
      }
      if (maxW <= 0.5) continue;

      const castSpots: { pos: [number, number]; pz: number; mc: number; aoos: number }[] = [
        { pos: [unit.x, unit.y], pz: unit.z, mc: 0, aoos: 0 },
      ];
      if (dmapAir.size > 0 && unit.z === 0) {
        let bestAir: DijkstraMoveEntry | null = null;
        for (const entry of dmapAir.values()) {
          if (
            !bestAir
            || entry.pathAoos < bestAir.pathAoos
            || (entry.pathAoos === bestAir.pathAoos && Math.abs(entry.x - unit.x) + Math.abs(entry.y - unit.y) < Math.abs(bestAir.x - unit.x) + Math.abs(bestAir.y - unit.y))
          ) {
            bestAir = entry;
          }
        }
        if (bestAir) castSpots.push({ pos: [bestAir.x, bestAir.y], pz: 3, mc: bestAir.moveCost, aoos: bestAir.pathAoos });
      } else if ((aspec.shape === "line" || aspec.shape === "cone") && dmapGround.size > 0) {
        const ecx = Math.round(shadowEnemies.reduce((s, e) => s + e.x, 0) / shadowEnemies.length);
        const ecy = Math.round(shadowEnemies.reduce((s, e) => s + e.y, 0) / shadowEnemies.length);
        const sortedG = [...dmapGround.values()].sort(
          (a, b) => a.pathAoos !== b.pathAoos
            ? a.pathAoos - b.pathAoos
            : (Math.abs(a.x - ecx) + Math.abs(a.y - ecy)) - (Math.abs(b.x - ecx) + Math.abs(b.y - ecy)),
        );
        for (const entry of sortedG.slice(0, 2)) {
          if (entry.x !== unit.x || entry.y !== unit.y) {
            castSpots.push({ pos: [entry.x, entry.y], pz: 0, mc: entry.moveCost, aoos: entry.pathAoos });
          }
        }
      }

      const allowFf = unit.spec.intTier <= 1 || this.overrideMode === "reckless";
      for (const spot of castSpots) {
        if (isStaggered && (spot.mc > 1 || (spot.mc === 1 && spot.aoos > 0) || spot.pz !== unit.z || Math.max(Math.abs(spot.pos[0] - unit.x), Math.abs(spot.pos[1] - unit.y)) > 1)) {
          continue;
        }
        const tmpCaster = cloneTacticalUnit(unit);
        tmpCaster.x = spot.pos[0];
        tmpCaster.y = spot.pos[1];
        tmpCaster.z = spot.pz;
        const res = findBestAoEV2(tmpCaster, aspec, shadowUnits, bmap, eWeights, allowFf);
        if (res) {
          const castAoo = aspec.isSpell && threatGrid.isThreatened(enemyTeam, spot.pos[0], spot.pos[1], unit.spec.footprint, spot.pz, true) ? 1 : 0;
          const primTgt = res.hitEnemies.includes(focusUid) ? focusUid : res.hitEnemies[0]!;
          pushCand({ kind: "aoe", dest: spot.pos, destZ: spot.pz, targetUid: primTgt, abilityIdx: aidx, aoeCenter: res.center, pathAoos: spot.aoos + castAoo, moveCost: spot.mc });
        }
      }
    }

    // 6. Control Spells
    for (let cidx = 0; cidx < unit.spec.controls.length; cidx += 1) {
      const cspec = unit.spec.controls[cidx]!;
      if ((unit.ctrlUses[cidx] ?? 0) <= 0) continue;
      const castAoo = cspec.isSpell && threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
      for (const e of shadowEnemies) {
        if (e.debuffTurns > 0) continue;
        if (unitDist3d(unit, e) > cspec.rangeSq) continue;
        if (!hasLos(bmap, unit.x, unit.y, unit.spec.footprint, e.x, e.y, e.spec.footprint)) continue;
        pushCand({ kind: "control", dest: [unit.x, unit.y], destZ: unit.z, targetUid: e.uid, abilityIdx: cidx, aoeCenter: [-1, -1], pathAoos: castAoo, moveCost: 0 });
      }
    }

    // 7. Healing
    for (let hidx = 0; hidx < unit.spec.heals.length; hidx += 1) {
      const hspec = unit.spec.heals[hidx]!;
      if ((unit.healUses[hidx] ?? 0) <= 0) continue;
      const isPosHeal = !["negative", "inflict", "harm", "unholy"].some((k) => hspec.name.toLowerCase().includes(k));
      const wounded = allies.filter(
        (a) => isUnitAlive(a) && a.hp < a.spec.hp * 0.72 && !(isPosHeal && a.spec.ctype.trim().toLowerCase() === "undead"),
      );
      if (wounded.length === 0) continue;

      if (hspec.isAoeAllies) {
        const inRng = wounded.filter((a) => unitDist3d(unit, a) <= hspec.radiusSq);
        if (inRng.length > 0) {
          const castAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
          pushCand({ kind: "heal", dest: [unit.x, unit.y], destZ: unit.z, targetUid: inRng[0]!.uid, abilityIdx: hidx, aoeCenter: [unit.x, unit.y], pathAoos: castAoo, moveCost: 0 });
        }
      } else {
        const mostHurt = wounded.reduce((best, cur) => (cur.hp / Math.max(1, cur.spec.hp) < best.hp / Math.max(1, best.spec.hp) ? cur : best));
        if (mostHurt.uid === unit.uid) {
          const castAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
          pushCand({ kind: "heal", dest: [unit.x, unit.y], destZ: unit.z, targetUid: unit.uid, abilityIdx: hidx, aoeCenter: [-1, -1], pathAoos: castAoo, moveCost: 0 });
        } else if (!isStaggered) {
          let bestH: DijkstraMoveEntry | null = null;
          for (const entry of dmapGround.values()) {
            if (footprintDist2d(entry.x, entry.y, unit.spec.footprint, mostHurt.x, mostHurt.y, mostHurt.spec.footprint) <= Math.max(1, hspec.rangeSq)) {
              if (!bestH || entry.pathAoos < bestH.pathAoos || (entry.pathAoos === bestH.pathAoos && entry.moveCost < bestH.moveCost)) {
                bestH = entry;
              }
            }
          }
          if (bestH) {
            const castAoo = threatGrid.isThreatened(enemyTeam, bestH.x, bestH.y, unit.spec.footprint, 0, true) ? 1 : 0;
            pushCand({ kind: "heal", dest: [bestH.x, bestH.y], destZ: 0, targetUid: mostHurt.uid, abilityIdx: hidx, aoeCenter: [-1, -1], pathAoos: bestH.pathAoos + castAoo, moveCost: bestH.moveCost });
          }
        }
      }
    }

    // 8. Buffs
    for (let bidx = 0; bidx < unit.spec.buffs.length; bidx += 1) {
      const bspec = unit.spec.buffs[bidx]!;
      if ((unit.buffUses[bidx] ?? 0) <= 0) continue;
      if (unit.activeBuffs.some((ab) => ab.name === bspec.name)) continue;
      let castAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
      let bpos: [number, number] = [unit.x, unit.y];
      let bmc = 0;
      if (castAoo > 0) {
        for (const entry of dmapGround.values()) {
          if (entry.moveCost <= 1 && entry.pathAoos === 0 && !threatGrid.isThreatened(enemyTeam, entry.x, entry.y, unit.spec.footprint, 0, true)) {
            bpos = [entry.x, entry.y];
            bmc = entry.moveCost;
            castAoo = 0;
            break;
          }
        }
      }
      pushCand({ kind: "buff", dest: bpos, destZ: bpos[0] === unit.x && bpos[1] === unit.y ? unit.z : 0, targetUid: unit.uid, abilityIdx: bidx, aoeCenter: [-1, -1], pathAoos: castAoo, moveCost: bmc });
    }

    // 9. Terrain Control
    for (let tidx = 0; tidx < unit.spec.terrains.length; tidx += 1) {
      const tspec = unit.spec.terrains[tidx]!;
      if ((unit.terrainUses[tidx] ?? 0) <= 0) continue;
      const tres = findBestTerrainV2(unit, tspec, shadowUnits, bmap);
      if (tres) {
        const castAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
        pushCand({ kind: "terrain", dest: [unit.x, unit.y], destZ: unit.z, targetUid: -1, abilityIdx: tidx, aoeCenter: tres.center, pathAoos: castAoo, moveCost: 0 });
      }
    }

    // 9a. Summons
    const activeOwnSummons = allies.filter((a) => isUnitAlive(a) && a.isSummon).length;
    if (activeOwnSummons < 2 && shadowEnemies.length > 0) {
      const nearestE = shadowEnemies.reduce((best, cur) => (unitDist3d(unit, cur) < unitDist3d(unit, best) ? cur : best));
      for (let sidx = 0; sidx < unit.spec.summons.length; sidx += 1) {
        const sspec = unit.spec.summons[sidx]!;
        if ((unit.summonUses[sidx] ?? 0) <= 0) continue;
        if (sspec.isSummonerSla && !unit.spec.tags.includes("master_summoner") && allies.some((a) => isUnitAlive(a) && a.spec.isEidolon)) {
          continue;
        }
        let bestSp: [number, number] = [Math.max(0, Math.min(bmap.width - 2, nearestE.x - 1)), Math.max(0, Math.min(bmap.height - 2, nearestE.y))];
        let bestSc = -Infinity;
        for (let dx = -2; dx <= 2; dx += 1) {
          for (let dy = -2; dy <= 2; dy += 1) {
            const sx = nearestE.x + dx;
            const sy = nearestE.y + dy;
            if (!bmap.inBounds(sx, sy, 1) || bmap.isBlocked(sx, sy)) continue;
            if (Math.max(Math.abs(sx - unit.x), Math.abs(sy - unit.y)) > sspec.rangeSq) continue;
            const dE = Math.max(Math.abs(sx - nearestE.x), Math.abs(sy - nearestE.y));
            if (dE < 1 || dE > 2) continue;
            let sc = 3.0 - dE;
            for (const al of allies) {
              if (isUnitAlive(al) && al.uid !== unit.uid && al.spec.meleeSingle) {
                if ((sx - nearestE.x) * (al.x - nearestE.x) + (sy - nearestE.y) * (al.y - nearestE.y) < 0) sc += 4.0;
              }
            }
            if (sc > bestSc) { bestSc = sc; bestSp = [sx, sy]; }
          }
        }
        const castAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
        pushCand({ kind: "summon", dest: [unit.x, unit.y], destZ: unit.z, targetUid: nearestE.uid, abilityIdx: sidx, aoeCenter: bestSp, pathAoos: castAoo, moveCost: 0 });
      }
    }

    // 9a2. Polymorph
    if (unit.polymorphedTurns === 0) {
      for (let pidx = 0; pidx < unit.spec.polymorphs.length; pidx += 1) {
        if ((unit.polyUses[pidx] ?? 0) <= 0) continue;
        let castAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
        let ppos: [number, number] = [unit.x, unit.y];
        let pmc = 0;
        if (castAoo > 0) {
          for (const entry of dmapGround.values()) {
            if (entry.moveCost <= 1 && entry.pathAoos === 0 && !threatGrid.isThreatened(enemyTeam, entry.x, entry.y, unit.spec.footprint, 0, true)) {
              ppos = [entry.x, entry.y]; pmc = entry.moveCost; castAoo = 0; break;
            }
          }
        }
        pushCand({ kind: "polymorph", dest: ppos, destZ: ppos[0] === unit.x && ppos[1] === unit.y ? unit.z : 0, targetUid: unit.uid, abilityIdx: pidx, aoeCenter: [-1, -1], pathAoos: castAoo, moveCost: pmc });
      }
    }

    // 9b. Ready Action Spell Interrupt
    if (
      !isParalyzedPsychic
      && unit.spec.rangedSingle
      && !unit.spec.rangedSingle.isSpell
      && unit.spec.rangedRangeSq >= 8
      && unit.spec.intTier >= 3
      && !threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z)
    ) {
      for (const e of shadowEnemies) {
        if (e.hidden || e.debuffTurns > 0) continue;
        const b = board.beliefs.get(e.uid);
        if (b?.inferredCaster && unitDist3d(unit, e) <= unit.spec.rangedRangeSq) {
          if (hasLos(bmap, unit.x, unit.y, unit.spec.footprint, e.x, e.y, e.spec.footprint)) {
            pushCand({ kind: "ready_interrupt", dest: [unit.x, unit.y], destZ: unit.z, targetUid: e.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0 });
          }
        }
      }
    }

    // 9c. Grapple Escape & Active Maneuvers
    const isGrappledNow = unit.grappledTurns > 0 || activeConds.has("grappled");
    if (isGrappledNow && !isParalyzedPsychic) {
      pushCand({ kind: "maneuver", dest: [unit.x, unit.y], destZ: unit.z, targetUid: unit.grapplerUid, abilityIdx: 5, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0 });
    }

    if (!isParalyzedPsychic && !isGrappledNow && unit.spec.meleeSingle && unit.spec.intTier >= 2) {
      const eitrU = unit.spec.useElephantInTheRoom;
      const featsL = unit.spec.feats.map((f) => f.toLowerCase());
      const trained: [number, string][] = [];
      for (let mIdx = 0; mIdx < MANEUVER_ACTION_ORDER.length; mIdx += 1) {
        const mName = MANEUVER_ACTION_ORDER[mIdx]!;
        if (mName === "escape_grapple" || (mName === "hamstring" && !eitrU)) continue;
        const isImp = attackerHasImprovedManeuver(unit, mName, eitrU);
        if (
          isImp
          || (mName === "grapple" && (unit.spec.hasGrab || unit.spec.constrictDmg > 0))
          || (mName === "trip" && unit.spec.hasTrip)
          || (mName === "dirty_trick" && featsL.some((f) => f.includes("dirty trick")))
        ) {
          trained.push([mIdx, mName]);
        }
      }
      if (trained.length > 0) {
        const rU = Math.max(1, unit.spec.reachSq);
        const ufp = unit.spec.footprint;
        for (const e of shadowEnemies) {
          if (e.z > rU) continue;
          let mPos: [number, number] | null = null;
          let mMc = 0;
          let mAoo = 0;
          if (canMeleeReach(unit, e, bmap)) {
            mPos = [unit.x, unit.y];
          } else if (!isStaggered) {
            let bestT: DijkstraMoveEntry | null = null;
            for (let px = Math.max(0, e.x - rU - ufp + 1); px <= Math.min(bmap.width - ufp, e.x + e.spec.footprint - 1 + rU); px += 1) {
              for (let py = Math.max(0, e.y - rU - ufp + 1); py <= Math.min(bmap.height - ufp, e.y + e.spec.footprint - 1 + rU); py += 1) {
                const dm = dmapGround.get(tileKey(px, py));
                if (dm && canMeleeReach(unit, e, bmap, px, py, 0)) {
                  if (!bestT || dm.pathAoos < bestT.pathAoos || (dm.pathAoos === bestT.pathAoos && dm.moveCost < bestT.moveCost)) {
                    bestT = dm;
                  }
                }
              }
            }
            if (bestT) { mAoo = bestT.pathAoos; mMc = bestT.moveCost; mPos = [bestT.x, bestT.y]; }
          }
          if (!mPos) continue;
          for (const [mIdx, mName] of trained) {
            if (mName === "trip" && (e.prone || e.z > 0 || e.spec.appearance.ctypeSilhouette === "ooze")) continue;
            if (mName === "grapple" && e.grappledTurns > 0) continue;
            if (mName === "disarm" && (e.disarmedTurns > 0 || !["two_handed_melee", "shield_melee", "dual_light", "bow_ranged"].includes(e.spec.appearance.weaponVisual))) continue;
            const provAoo = attackerHasImprovedManeuver(unit, mName, eitrU) ? 0 : 1;
            pushCand({ kind: "maneuver", dest: mPos, destZ: 0, targetUid: e.uid, abilityIdx: mIdx, aoeCenter: [-1, -1], pathAoos: mAoo + provAoo, moveCost: mMc });
          }
        }
      }
    }

    // 9d. Spring Attack
    if (!isParalyzedPsychic && !isGrappledNow && !isStaggered && unit.z === 0 && unit.spec.meleeSingle && hasSpringAttack(unit) && dmapGround.size > 0) {
      const spdG = Math.min(unit.spec.landSq > 0 ? unit.spec.landSq : unit.spec.flySq, 14);
      const rU = Math.max(1, unit.spec.reachSq);
      const ufp = unit.spec.footprint;
      const canReap2 = hasSpringHeeledReaping(unit);
      for (const e of shadowEnemies) {
        if (e.z > rU) continue;
        let bestIn: DijkstraMoveEntry | null = null;
        for (let px = Math.max(0, e.x - rU - ufp + 1); px <= Math.min(bmap.width - ufp, e.x + e.spec.footprint - 1 + rU); px += 1) {
          for (let py = Math.max(0, e.y - rU - ufp + 1); py <= Math.min(bmap.height - ufp, e.y + e.spec.footprint - 1 + rU); py += 1) {
            const dm = dmapGround.get(tileKey(px, py));
            if (dm && dm.moveCost < spdG && canMeleeReach(unit, e, bmap, px, py, 0)) {
              if (!bestIn || dm.moveCost < bestIn.moveCost) bestIn = dm;
            }
          }
        }
        if (!bestIn) continue;
        const spos: [number, number] = [bestIn.x, bestIn.y];
        const remMv = spdG - bestIn.moveCost;
        if (remMv < 1) continue;
        let secondUidTag = 0;
        if (canReap2) {
          for (const e2 of shadowEnemies) {
            if (e2.uid !== e.uid && e2.z <= rU && canMeleeReach(unit, e2, bmap, spos[0], spos[1], 0)) {
              secondUidTag = e2.uid + 1;
              break;
            }
          }
        }
        const occ = new Set<string>();
        for (const o of shadowUnits) {
          if (isUnitAlive(o) && o.uid !== unit.uid && o.z === 0) {
            for (const [ox, oy] of unitFootprintTiles(o)) occ.add(tileKey(ox, oy));
          }
        }
        let bestEnd: { pos: [number, number]; dOut: number } | null = null;
        let bestEndSc = -Infinity;
        for (let ex = Math.max(0, spos[0] - remMv); ex <= Math.min(bmap.width - ufp, spos[0] + remMv); ex += 1) {
          for (let ey = Math.max(0, spos[1] - remMv); ey <= Math.min(bmap.height - ufp, spos[1] + remMv); ey += 1) {
            if ((ex === spos[0] && ey === spos[1]) || bmap.footprintBlocked(ex, ey, ufp)) continue;
            if (unitFootprintTiles(unit, ex, ey).some(([tx, ty]) => occ.has(tileKey(tx, ty)))) continue;
            const dOut = Math.max(Math.abs(ex - spos[0]), Math.abs(ey - spos[1]));
            if (bestIn.moveCost + dOut > spdG) continue;
            const minD = Math.min(...shadowEnemies.map((oe) => unitDist2d(unit, oe, ex, ey)));
            const thr = threatGrid.isThreatened(enemyTeam, ex, ey, ufp, 0) ? 1 : 0;
            const sc = minD * 2.0 - thr * 6.0;
            if (sc > bestEndSc) { bestEndSc = sc; bestEnd = { pos: [ex, ey], dOut }; }
          }
        }
        if (bestEnd) {
          pushCand({ kind: "spring_attack", dest: bestEnd.pos, destZ: 0, targetUid: e.uid, abilityIdx: secondUidTag, aoeCenter: spos, pathAoos: 0, moveCost: bestIn.moveCost + bestEnd.dOut });
        }
      }
    }

    // 9e. Combat Consumables
    if (unit.combatConsumables.length > 0 && !isParalyzedPsychic) {
      for (let cidx = 0; cidx < unit.combatConsumables.length; cidx += 1) {
        const citem = unit.combatConsumables[cidx]!;
        if (citem.qty <= 0) continue;
        if (citem.kind === "heal" && unit.hp >= unit.spec.hp * 0.65) continue;
        if (citem.kind === "buff" && unit.activeBuffs.some((ab) => ab.name.toLowerCase() === citem.name.toLowerCase())) continue;
        if (citem.kind === "restore" && !activeConds.has("fatigued") && !activeConds.has("exhausted") && unit.negativeLevels <= 0) continue;
        let cAoo = threatGrid.isThreatened(enemyTeam, unit.x, unit.y, unit.spec.footprint, unit.z, true) ? 1 : 0;
        let cpos: [number, number] = [unit.x, unit.y];
        let cmc = 0;
        if (cAoo > 0 && !isGrappledNow) {
          for (const entry of dmapGround.values()) {
            if (entry.moveCost <= 1 && entry.pathAoos === 0 && !threatGrid.isThreatened(enemyTeam, entry.x, entry.y, unit.spec.footprint, 0, true)) {
              cpos = [entry.x, entry.y]; cmc = entry.moveCost; cAoo = 0; break;
            }
          }
        }
        pushCand({ kind: "consumable", dest: cpos, destZ: cpos[0] === unit.x && cpos[1] === unit.y ? unit.z : 0, targetUid: unit.uid, abilityIdx: cidx, aoeCenter: [-1, -1], pathAoos: cAoo, moveCost: cmc });
      }
    }

    // 10. Advance / Disengage fallback
    if (!isParalyzedPsychic && !cands.some((c) => ["full_melee", "move_melee", "charge", "ranged", "aoe"].includes(c.kind))) {
      if (dmapGround.size > 0 && shadowEnemies.length > 0) {
        const nearestE = shadowEnemies.reduce((best, cur) => (unitDist3d(unit, cur) < unitDist3d(unit, best) ? cur : best));
        let bestAdv: DijkstraMoveEntry | null = null;
        let bestSc = Infinity;
        for (const entry of dmapGround.values()) {
          const sc = footprintDist2d(entry.x, entry.y, unit.spec.footprint, nearestE.x, nearestE.y, nearestE.spec.footprint) + 1.5 * entry.pathAoos;
          if (sc < bestSc) { bestSc = sc; bestAdv = entry; }
        }
        if (bestAdv) {
          pushCand({ kind: "disengage", dest: [bestAdv.x, bestAdv.y], destZ: 0, targetUid: nearestE.uid, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: bestAdv.pathAoos, moveCost: bestAdv.moveCost });
        }
      }
    }

    const seen = new Set<string>();
    const uniq: TacticalAction[] = [];
    for (const c of cands) {
      const k = actionDedupKey(c);
      if (!seen.has(k)) {
        seen.add(k);
        uniq.push(c);
      }
    }
    return { candidates: uniq, dmapGround, dmapAir, dmapCharge };
  }

  private parseFocusUid(): number {
    if (this.overrideMode.startsWith("focus:")) {
      const n = Number.parseInt(this.overrideMode.slice(6), 10);
      return Number.isFinite(n) ? n : -1;
    }
    return -1;
  }

  /* ------------------------------------------------------------------------ */
  /*  Unified HP-Swing Scoring                                                */
  /* ------------------------------------------------------------------------ */

  private immediateHpSwing(
    unit: TacticalUnit,
    act: TacticalAction,
    allies: readonly TacticalUnit[],
    shadowEnemies: readonly TacticalUnit[],
    shadowUnits: readonly TacticalUnit[],
    shadowById: ReadonlyMap<number, TacticalUnit>,
    bmap: TacticalBattleMap,
    board: BeliefBoardV2,
    dials: readonly number[],
    roundNum: number,
  ): readonly [number, number, number] {
    const dmgW = Math.max(0.5, dials[0]! / 3.6);
    const killW = Math.max(0.5, dials[1]! / 1.4);
    const aoeW = Math.max(0.5, dials[3]! / 4.5);
    const ctrlW = Math.max(0.3, dials[4]! / 1.8);
    const flankW = Math.max(0.3, dials[5]! / 2.0);
    const healW = dials.length >= 16 ? clip(dials[12]!, 0.4, 2.2) : 1.0;
    const buffW = dials.length >= 16 ? clip(dials[13]!, 0.4, 2.2) : 1.0;
    const terrW = dials.length >= 16 ? clip(dials[14]!, 0.4, 2.2) : 1.0;
    const voiW = dials.length >= 16 ? clip(dials[15]!, 0.3, 2.2) : 1.0;

    let hpSwing = 0.0;
    let coordBonus = 0.0;
    let voiBonus = 0.0;

    const focusUid = this.parseFocusUid();
    const expRoundsLeft = Math.max(1.5, 4.5 - 0.5 * Math.max(0, roundNum - 1));

    const obsThreatBonus = new Map<number, number>();
    if (unit.spec.intTier >= 3 && shadowEnemies.length > 0) {
      const totObsDmg = shadowEnemies.reduce((s, e) => s + (board.beliefs.get(e.uid)?.observedDamageDealt ?? 0), 0);
      if (totObsDmg >= 25.0) {
        for (const e of shadowEnemies) {
          const bE = board.beliefs.get(e.uid);
          if (!bE) continue;
          const share = bE.observedDamageDealt / totObsDmg;
          if (share >= 0.45) obsThreatBonus.set(e.uid, Math.min(14.0, 6.0 + 10.0 * (share - 0.4)));
        }
      }
    }

    if (act.kind === "full_melee" || act.kind === "move_melee" || act.kind === "charge") {
      const tgt = shadowById.get(act.targetUid);
      if (!tgt) return [-10.0, 0.0, 0.0];
      const flk = isFlankingV2(unit, tgt, shadowUnits, bmap, act.dest[0], act.dest[1], act.destZ);
      let edmg: number;
      if (act.kind === "full_melee" || (act.kind === "charge" && unit.spec.hasPounce)) {
        edmg = expectedRoutineDmgBelief(unit, unit.spec.meleeFull, tgt, board, bmap, flk, act.kind === "charge");
      } else {
        const vsM = aiVitalStrikeMult(unit, act.kind);
        edmg = expectedAttackDmgBelief(unit, unit.spec.meleeSingle!, tgt, board, bmap, flk, act.kind === "charge", false, vsM);
      }
      const killProb = Math.min(1.0, edmg / Math.max(1.0, tgt.hp));
      hpSwing = edmg * dmgW + (edmg >= tgt.hp * 0.7 ? 12.0 * killProb * killW : 0.0);
      coordBonus += obsThreatBonus.get(tgt.uid) ?? 0.0;
      if (flk) {
        coordBonus += 2.2 * flankW;
      } else if (hasOpenOppositeLane(unit, tgt, shadowUnits, bmap, act.dest[0], act.dest[1])) {
        const hasFlankerAlly = allies.some((a) => isUnitAlive(a) && a.uid !== unit.uid && (a.spec.hasSneak || a.spec.tags.includes("pack_flanker")));
        if (hasFlankerAlly) coordBonus += 3.2;
      }
      if (act.targetUid === focusUid) coordBonus += 85.0;
      if (this.enableVoi) voiBonus = board.computeVoiBonus(unit, act, act.targetUid, roundNum);
    } else if (act.kind === "ranged" || act.kind === "probe") {
      const tgt = shadowById.get(act.targetUid);
      if (!tgt) return [-10.0, 0.0, 0.0];
      const cov = hasCover(bmap, act.dest[0], act.dest[1], unit.spec.footprint, tgt.x, tgt.y, tgt.spec.footprint, shadowUnits, new Set([unit.uid, tgt.uid]));
      let edmg: number;
      if (act.kind === "probe" && act.abilityIdx < unit.spec.rangedFull.length) {
        edmg = expectedAttackDmgBelief(unit, unit.spec.rangedFull[act.abilityIdx]!, tgt, board, bmap, false, false, cov);
      } else if (unitCanFullAttack(unit) && act.moveCost === 0 && unit.spec.rangedFull.length > 1 && !unit.spec.rangedFull[0]!.isSpell) {
        edmg = expectedRoutineDmgBelief(unit, unit.spec.rangedFull, tgt, board, bmap, false, false, cov);
      } else {
        const rspec = unit.spec.rangedFull[0] ?? unit.spec.rangedSingle!;
        edmg = expectedAttackDmgBelief(unit, rspec, tgt, board, bmap, false, false, cov);
      }
      const killProb = Math.min(1.0, edmg / Math.max(1.0, tgt.hp));
      hpSwing = edmg * dmgW + (edmg >= tgt.hp * 0.7 ? 11.0 * killProb * killW : 0.0);
      if ((unit.spec.hasSneak || unit.spec.domArch === 1 || unit.spec.domArch === 4) && unit.spec.meleeSingle && act.moveCost > 0) {
        const dBefore = Math.min(...shadowEnemies.map((e) => unitDist2d(unit, e)));
        const dAfter = Math.min(...shadowEnemies.map((e) => unitDist2d(unit, e, act.dest[0], act.dest[1])));
        if (dBefore > 4 && dAfter < dBefore) coordBonus += Math.min(5.0, (dBefore - dAfter) * 1.1);
      }
      const tb = board.beliefs.get(tgt.uid);
      if (tb && tb.knownRegenSuppress.size > 0) {
        const atkUsed = act.kind === "probe" ? unit.spec.rangedFull[act.abilityIdx] : (unit.spec.rangedFull[0] ?? unit.spec.rangedSingle);
        if (atkUsed && tb.knownRegenSuppress.has(atkUsed.dmgType)) {
          hpSwing += tgt.hp <= tgt.spec.hp * 0.65 ? 12.0 : 5.0;
        }
      }
      if (act.targetUid === focusUid) coordBonus += 85.0;
      if (this.enableVoi) voiBonus = board.computeVoiBonus(unit, act, act.targetUid, roundNum);
    } else if (act.kind === "aoe") {
      const aspec = unit.spec.aoes[act.abilityIdx]!;
      const ox = act.dest[0] + Math.floor(unit.spec.footprint / 2);
      const oy = act.dest[1] + Math.floor(unit.spec.footprint / 2);
      const tiles = aoeAffectedTiles(bmap, [ox, oy], act.aoeCenter, aspec);
      let totalEdmg = 0.0;
      let killBonus = 0.0;
      let ffPen = 0.0;
      let hits = 0;
      for (const u of shadowUnits) {
        if (!isUnitAlive(u) || (u.uid === unit.uid && (aspec.shape === "line" || aspec.shape === "cone"))) continue;
        if (unitFootprintTiles(u).some(([tx, ty]) => tiles.has(tileKey(tx, ty)))) {
          if (u.team !== unit.team) {
            const d = expectedAoeUnitDmg(unit, aspec, u, board);
            totalEdmg += d;
            hits += 1;
            if (d >= u.hp * 0.75) killBonus += 10.0 * killW;
            if (u.uid === focusUid) coordBonus += 65.0;
          } else {
            ffPen += aspec.dmg * 2.5;
          }
        }
      }
      const slotCost = aspec.uses > 0 && hits === 1 ? 2.0 * aspec.spellLevel : 0.0;
      hpSwing = totalEdmg * aoeW + killBonus - ffPen - slotCost;
      if (this.enableVoi && act.targetUid >= 0) voiBonus = board.computeVoiBonus(unit, act, act.targetUid, roundNum);
    } else if (act.kind === "control") {
      const cspec = unit.spec.controls[act.abilityIdx]!;
      const tgt = shadowById.get(act.targetUid);
      if (!tgt) return [-10.0, 0.0, 0.0];
      const b = board.beliefs.get(tgt.uid);
      if (cspec.effect === "dispel") {
        const obsB = b ? b.observedBuffs.size : tgt.activeBuffs.length;
        const obsConc = b ? b.observedConcealment : 0;
        if (obsB <= 0 && obsConc <= 0) return [-12.0, 0.0, 0.0];
        const stripVal = (14.0 * Math.min(3, obsB) + (obsConc >= 0.4 ? 14.0 : 0.0)) * (cspec.name.toLowerCase().includes("greater") ? 1.25 : 1.0);
        hpSwing = stripVal * ctrlW;
        coordBonus += (obsThreatBonus.get(tgt.uid) ?? 0.0) * 1.2;
      } else {
        if (cspec.name.toLowerCase().includes("person") && tgt.spec.appearance.ctypeSilhouette !== "humanoid") {
          return [-15.0, 0.0, 0.0];
        }
        let bMult = 1.0;
        let pFail = 0.55;
        if (b) {
          if ((cspec.isSpell && b.spellImmune === true) || (cspec.isMindAffecting && b.mindImmune === true)) {
            return [-8.0, 0.0, 0.0];
          }
          [bMult] = board.expectedDamageMultiplier(tgt.uid, "force", [], cspec.isSpell, cspec.subjectToSr, Math.max(1, Math.round(unit.spec.cr)));
          pFail = 1.0 - board.savePassProb(tgt.uid, cspec.saveType, cspec.dc);
        }
        const sev = cspec.effect === "paralyzed" ? 1.0 : (cspec.effect === "blinded" || cspec.effect === "frightened" ? 0.75 : 0.55);
        hpSwing = unitDprProxy(tgt) * cspec.duration * sev * pFail * bMult * ctrlW;
        coordBonus += obsThreatBonus.get(tgt.uid) ?? 0.0;
      }
      if (act.targetUid === focusUid) coordBonus += 10.0;
    } else if (act.kind === "heal") {
      const hspec = unit.spec.heals[act.abilityIdx]!;
      const isPosHeal = !["negative", "inflict", "harm", "unholy"].some((k) => hspec.name.toLowerCase().includes(k));
      if (hspec.isAoeAllies) {
        let totalH = 0.0;
        for (const a of allies) {
          if (isUnitAlive(a) && unitDist3d(unit, a, act.dest[0], act.dest[1]) <= hspec.radiusSq) {
            if (isPosHeal && a.spec.ctype.trim().toLowerCase() === "undead") continue;
            const eff = Math.min(Math.max(0, a.spec.hp - a.hp), hspec.healAvg);
            const koSave = a.hp <= a.spec.hp * 0.35 && eff >= 8.0 ? 14.0 : 0.0;
            totalH += eff * 1.15 + koSave;
          }
        }
        hpSwing = totalH * healW;
      } else {
        const allyT = allies.find((a) => a.uid === act.targetUid);
        if (!allyT || (isPosHeal && allyT.spec.ctype.trim().toLowerCase() === "undead")) return [-5.0, 0.0, 0.0];
        const eff = Math.min(Math.max(0, allyT.spec.hp - allyT.hp), hspec.healAvg);
        const koSave = allyT.hp <= allyT.spec.hp * 0.38 ? 18.0 : (allyT.hp <= allyT.spec.hp * 0.55 ? 6.0 : 0.0);
        hpSwing = (eff * 1.1 + koSave) * healW;
      }
    } else if (act.kind === "buff") {
      const bspec = unit.spec.buffs[act.abilityIdx]!;
      const affected = bspec.targetScope === "allies" && !isPersonalRangeBuff(bspec)
        ? allies.filter((a) => isUnitAlive(a))
        : [unit];
      let deltaDpr = 0.0;
      let deltaDef = 0.0;
      for (const a of affected) {
        const baseDpr = unitDprProxy(a);
        if (bspec.extraAttack && (a.spec.meleeFull.length > 0 || a.spec.rangedFull.length > 0)) deltaDpr += baseDpr * 0.28;
        if (bspec.atkBonus > 0) deltaDpr += baseDpr * (0.07 * bspec.atkBonus);
        const incThreat = a.uid === unit.uid ? 15.0 : 9.0;
        if (bspec.acBonus > 0) deltaDef += incThreat * (0.05 * bspec.acBonus);
        if (bspec.concealment > 0) deltaDef += incThreat * bspec.concealment;
        if (bspec.mirrorImages > 0) deltaDef += incThreat * (bspec.mirrorImages / (bspec.mirrorImages + 1.0)) * 0.72;
      }
      const urgency = roundNum <= 2 ? 1.0 : 0.65;
      hpSwing = (deltaDpr + deltaDef) * Math.min(expRoundsLeft, bspec.duration) * urgency * buffW;
    } else if (act.kind === "summon") {
      const sspec = unit.spec.summons[act.abilityIdx]!;
      const nCr = sspec.count + (sspec.superiorSummoning ? 1 : 0);
      const augMult = sspec.augmentSummoning ? 1.38 : 1.0;
      const tierDpr = (5.0 + 3.2 * sspec.spellLevel) * augMult * nCr;
      const meatshieldVal = (10.0 + 5.5 * sspec.spellLevel) * augMult * nCr * 0.45;
      const flankUnlock = allies.some((a) => isUnitAlive(a) && a.spec.hasSneak) ? 11.0 : 4.0;
      const urgency = roundNum <= 2 ? 1.15 : 0.55;
      hpSwing = (tierDpr * Math.min(2.6, expRoundsLeft) * 0.65 + meatshieldVal + flankUnlock) * urgency * buffW;
      coordBonus = 3.5;
    } else if (act.kind === "polymorph") {
      const pspec = unit.spec.polymorphs[act.abilityIdx]!;
      const dStr = pspec.strBonus / 2.0;
      const natDpr = pspec.naturalAttacks.length > 0
        ? pspec.naturalAttacks.reduce((s, a) => s + a.dmg + dStr + 3.0, 0) * 0.6
        : unitDprProxy(unit) * 1.25;
      const dprGain = Math.max(4.0, natDpr - unitDprProxy(unit) * 0.65);
      const defGain = pspec.nacBonus * 1.8 + (pspec.flySq > 0 ? 8.0 : 0.0) + (pspec.grantPounce ? 7.5 : 0.0);
      const breathGain = pspec.breathWeapon ? pspec.breathWeapon.dmg * 0.55 : 0.0;
      const urgency = roundNum <= 2 ? 1.25 : 0.45;
      hpSwing = (dprGain * Math.min(2.8, expRoundsLeft) + defGain + breathGain) * urgency * buffW;
      coordBonus = 2.5;
    } else if (act.kind === "terrain") {
      const tspec = unit.spec.terrains[act.abilityIdx]!;
      if (tspec.blocksMove) {
        hpSwing = 15.0 * (roundNum <= 2 ? 1.2 : 0.6) * terrW;
      } else if (tspec.concealment > 0 && !tspec.difficult) {
        const rangedE = shadowEnemies.filter((e) => e.spec.rangedSingle !== null || e.spec.aoes.length > 0).length;
        hpSwing = (9.0 + 7.5 * rangedE) * (roundNum <= 2 ? 1.1 : 0.5) * terrW;
      } else {
        const dummy: TacticalAoESpec = {
          name: tspec.name, shape: "burst", radiusSq: tspec.radiusSq, rangeSq: tspec.rangeSq,
          dmg: 0, dmgType: "force", dc: tspec.dc, saveType: tspec.saveType, halfOnSave: false,
          isSpell: true, subjectToSr: false, uses: 1, cooldown: 0, spellLevel: tspec.spellLevel,
        };
        const tiles = aoeAffectedTiles(bmap, [unit.x, unit.y], act.aoeCenter, dummy);
        const caught = shadowEnemies.filter((e) => unitFootprintTiles(e).some(([tx, ty]) => tiles.has(tileKey(tx, ty))));
        hpSwing = caught.reduce((s, e) => s + unitDprProxy(e) * 0.65, 0) * (roundNum <= 2 ? 1.15 : 0.6) * terrW;
      }
    } else if (act.kind === "stand_up") {
      let baseRec = 12.0;
      if (act.targetUid >= 0 && unit.spec.meleeSingle) {
        const tgt = shadowById.get(act.targetUid);
        if (tgt) {
          const uStand = cloneTacticalUnit(unit);
          uStand.prone = false;
          const flk = isFlankingV2(uStand, tgt, shadowUnits, bmap);
          baseRec += expectedAttackDmgBelief(uStand, unit.spec.meleeSingle, tgt, board, bmap, flk) * dmgW;
        }
      }
      hpSwing = baseRec;
    } else if (act.kind === "ready_interrupt") {
      const tgt = shadowById.get(act.targetUid);
      if (!tgt || !unit.spec.rangedSingle) return [-10.0, 0.0, 0.0];
      const edmg = expectedAttackDmgBelief(unit, unit.spec.rangedSingle, tgt, board, bmap);
      const pHit = hitProb(unit.spec.rangedSingle.atk + unitBuffAtkBonus(unit), board.beliefs.has(tgt.uid) ? board.expectedAc(tgt.uid) : tgt.spec.ac);
      hpSwing = edmg * dmgW + pHit * 9.5;
      coordBonus = 2.0;
    } else if (act.kind === "delay") {
      const meleeAllies = allies.filter(
        (a) => isUnitAlive(a) && a.uid !== unit.uid && a.spec.meleeSingle && a.debuffTurns === 0 && a.spec.heals.length === 0 && a.spec.aoes.length === 0,
      );
      const allyCanEngage = meleeAllies.some((a) =>
        shadowEnemies.some(
          (e) =>
            unitDist2d(a, e) <= unitMaxMoveSq(a) * 2 + Math.max(1, a.spec.reachSq)
            && unitDist2d(unit, e) <= unitMaxMoveSq(unit) * 2 + Math.max(1, unit.spec.reachSq),
        ),
      );
      if (allyCanEngage) {
        const sneakExp = unit.spec.hasSneak ? unit.spec.sneakDice * 3.5 * 0.75 : 4.5;
        hpSwing = 7.5 + sneakExp;
        coordBonus = 2.0;
      } else {
        hpSwing = -10.0;
      }
    } else if (act.kind === "retreat") {
      hpSwing = this.overrideMode === "retreat" ? 120.0 : 22.0;
    } else if (act.kind === "disengage") {
      const nearestE = shadowEnemies.reduce((best, cur) => (unitDist3d(unit, cur) < unitDist3d(unit, best) ? cur : best));
      const dBefore = unitDist3d(unit, nearestE);
      const dAfter = unitDist3d(unit, nearestE, act.dest[0], act.dest[1], act.destZ);
      hpSwing = (dBefore - dAfter) * 2.5;
    } else if (act.kind === "spring_attack") {
      const tgt = shadowById.get(act.targetUid);
      if (!tgt || !unit.spec.meleeSingle) return [-10.0, 0.0, 0.0];
      const spos = act.aoeCenter[0] >= 0 ? act.aoeCenter : [unit.x, unit.y] as const;
      const vsM = aiVitalStrikeMult(unit, "spring_attack");
      const flk1 = isFlankingV2(unit, tgt, shadowUnits, bmap, spos[0], spos[1], 0);
      let edmg = expectedAttackDmgBelief(unit, unit.spec.meleeSingle, tgt, board, bmap, flk1, false, false, vsM);
      if (act.abilityIdx > 0) {
        const t2 = shadowById.get(act.abilityIdx - 1);
        if (t2 && t2.uid !== tgt.uid) {
          const flk2 = isFlankingV2(unit, t2, shadowUnits, bmap, spos[0], spos[1], 0);
          edmg += expectedAttackDmgBelief(unit, unit.spec.meleeSingle, t2, board, bmap, flk2, false, false, vsM);
        }
      }
      const killProb = Math.min(1.0, edmg / Math.max(1.0, tgt.hp));
      hpSwing = edmg * dmgW + (edmg >= tgt.hp * 0.7 ? 12.0 * killProb * killW : 0.0);
      coordBonus += (obsThreatBonus.get(tgt.uid) ?? 0.0) + 3.5;
    } else if (act.kind === "maneuver") {
      const mName = MANEUVER_ACTION_ORDER[act.abilityIdx] ?? "trip";
      if (mName === "escape_grapple") {
        const isCasterOrRanged = unit.spec.aoes.length > 0 || unit.spec.controls.length > 0 || unit.spec.heals.length > 0 || unit.spec.rangedSingle !== null;
        const lowHp = unit.hp < unit.spec.hp * 0.65;
        hpSwing = (isCasterOrRanged || lowHp ? 26.0 : 14.0) + 0.35 * unitDprProxy(unit);
      } else {
        const tgt = shadowById.get(act.targetUid);
        if (!tgt) return [-10.0, 0.0, 0.0];
        const myCmb = (unit.spec.meleeSingle?.atk ?? Math.round(unit.spec.cr)) + unitBuffAtkBonus(unit) + 2;
        const pOk = hitProb(myCmb, tgt.spec.cmd);
        const tDpr = unitDprProxy(tgt);
        const bT = board.beliefs.get(tgt.uid);
        const isCasterT = bT ? bT.inferredCaster : (tgt.spec.aoes.length > 0 || tgt.spec.controls.length > 0);
        let val: number;
        if (mName === "grapple") val = tDpr * (isCasterT ? 1.35 : 0.85) + unit.spec.constrictDmg * 1.1;
        else if (mName === "trip") val = tDpr * 0.75 + 6.0 * Math.min(3, allies.filter((a) => isUnitAlive(a) && a.spec.meleeSingle).length);
        else if (mName === "disarm") val = tDpr * 1.1;
        else if (mName === "dirty_trick") val = tDpr * 0.95 + 6.0;
        else if (mName === "hamstring") val = tDpr * 0.7 + 5.0;
        else val = tDpr * 0.55 + 4.0;
        const maneuverW = Math.max(0.85, ctrlW, 0.85 * dmgW);
        hpSwing = pOk * val * maneuverW;
        coordBonus += obsThreatBonus.get(tgt.uid) ?? 0.0;
      }
    } else if (act.kind === "consumable") {
      const citem = unit.combatConsumables[act.abilityIdx];
      if (citem) {
        if (citem.kind === "heal") {
          const eff = Math.min(Math.max(0, unit.spec.hp - unit.hp), citem.healAvg ?? 10.0);
          const koSave = unit.hp <= unit.spec.hp * 0.35 ? 20.0 : (unit.hp <= unit.spec.hp * 0.55 ? 7.0 : 0.0);
          hpSwing = (eff * 1.1 + koSave) * healW;
        } else if (citem.kind === "buff") {
          const baseDpr = unitDprProxy(unit);
          const dDpr = (citem.extraAttack ? baseDpr * 0.28 : 0.0) + baseDpr * 0.07 * (citem.atkBonus ?? 0);
          const dDef = 15.0 * (0.05 * (citem.acBonus ?? 0) + (citem.concealment ?? 0));
          hpSwing = (dDpr + dDef) * Math.min(expRoundsLeft, citem.duration ?? 6) * buffW;
        } else {
          hpSwing = 18.0 * healW;
        }
      }
    } else if (act.kind === "defend") {
      hpSwing = 2.0;
    }

    if (bmap.objectives.size > 0) {
      for (const [tx, ty] of unitFootprintTiles(unit, act.dest[0], act.dest[1])) {
        const ow = bmap.objectives.get(tileKey(tx, ty));
        if (ow !== undefined) coordBonus += ow;
      }
    }

    if (act.destZ > 0 && unit.spec.flySq > 0) {
      coordBonus += Math.max(0.0, dials[7]! * 1.8);
    }

    voiBonus *= voiW;
    return [hpSwing, coordBonus, voiBonus];
  }

  /* ------------------------------------------------------------------------ */
  /*  Combined-Threat 2-Ply Counter-Response                                  */
  /* ------------------------------------------------------------------------ */

  private combinedThreatCost(
    unit: TacticalUnit,
    act: TacticalAction,
    shadowEnemies: readonly TacticalUnit[],
    dials: readonly number[],
  ): number {
    const aooW = Math.max(0.2, dials[8]! / 2.2);
    const survW = Math.max(0.25, 0.65 + 0.35 * dials[9]!);

    const acPen = act.kind === "charge" ? 2 : 0;
    let acBon = act.kind === "defend" ? 4 : 0;
    if (act.kind === "buff") acBon += unit.spec.buffs[act.abilityIdx]?.acBonus ?? 0;
    const myAc = unit.spec.ac + unitBuffAcBonus(unit) - acPen + acBon;
    const myTac = unit.spec.touchAc + unitBuffTouchBonus(unit) - acPen + acBon;

    let tumbleFailProb = 1.0;
    if (act.moveCost > 0 && ["move_melee", "charge", "disengage", "retreat"].includes(act.kind) && unit.spec.acrobaticsMod >= 4) {
      const pTumble = clip((21.0 - (19.0 - unit.spec.acrobaticsMod)) / 20.0, 0.05, 0.9);
      tumbleFailProb = 1.0 - pTumble;
    }
    const aooDmgEst = act.pathAoos * 10.5 * aooW * tumbleFailProb;

    if (unit.spec.intTier <= 1) return aooDmgEst;

    const responderThreats: number[] = [];
    for (const e of shadowEnemies) {
      if (!isUnitAlive(e) || e.debuffTurns > 0) continue;
      const d3 = unitDist3d(unit, e, act.dest[0], act.dest[1], act.destZ);
      const eReach = Math.max(1, e.spec.reachSq);
      const eMove = unitMaxMoveSq(e);
      let threat = 0.0;

      if (d3 <= eReach && e.spec.meleeFull.length > 0) {
        for (const a of e.spec.meleeFull) {
          threat += hitProb(a.atk, a.isTouch ? myTac : myAc) * a.dmg;
        }
      } else if (d3 <= eMove + eReach && e.spec.meleeSingle) {
        if (act.destZ === 0 || e.spec.flySq > 0) {
          const a = e.spec.meleeSingle;
          threat += hitProb(a.atk, a.isTouch ? myTac : myAc) * a.dmg * 0.9;
        }
      }
      if (e.spec.rangedSingle && d3 <= Math.max(8, e.spec.rangedRangeSq)) {
        const a = e.spec.rangedSingle;
        threat = Math.max(threat, hitProb(a.atk, a.isTouch ? myTac : myAc) * a.dmg * 0.85);
      }
      if (e.spec.aoes.length > 0 && d3 <= 12) {
        threat = Math.max(threat, e.spec.aoes[0]!.dmg * 0.65);
      }
      if (e.uid === act.targetUid && ["full_melee", "move_melee", "charge", "ranged"].includes(act.kind)) {
        threat *= 0.65;
      }
      if (threat > 0) responderThreats.push(threat);
    }

    if (responderThreats.length === 0) return aooDmgEst;
    responderThreats.sort((a, b) => b - a);
    const incoming = this.combinedThreat
      ? responderThreats[0]! + 0.55 * responderThreats.slice(1).reduce((s, v) => s + v, 0)
      : responderThreats[0]!;
    const lethalMult = incoming >= unit.hp * 0.85 ? 1.65 : (incoming >= unit.hp * 0.55 ? 1.25 : 1.0);
    return aooDmgEst + incoming * 0.62 * survW * lethalMult;
  }

  /* ------------------------------------------------------------------------ */
  /*  Public Decision Entry Point                                             */
  /* ------------------------------------------------------------------------ */

  chooseAction(
    unit: TacticalUnit,
    units: readonly TacticalUnit[],
    bmap: TacticalBattleMap,
    board: BeliefBoardV2,
    threatGrid: IncrementalThreatGrid,
    roundNum: number,
    canDelay = true,
    pendingAllyUids?: ReadonlySet<number>,
  ): ChooseActionResult {
    const t0 = performance.now();
    const allies = units.filter((u) => isUnitAlive(u) && u.team === unit.team);
    const liveEnemies = units.filter((u) => isUnitAlive(u) && u.team !== unit.team);
    const shadowEnemies = liveEnemies.map((e) => board.buildBeliefShadowUnit(e));
    const shadowUnits = [...allies.map((a) => cloneTacticalUnit(a)), ...shadowEnemies];
    const shadowById = new Map<number, TacticalUnit>(shadowUnits.map((u) => [u.uid, u]));

    const dials = this.dialsFor(unit);
    const [doctrine, role] = this.doctrineAndRole(unit, allies);

    if (shadowEnemies.length === 0) {
      const act: TacticalAction = {
        kind: "defend", dest: [unit.x, unit.y], destZ: unit.z,
        targetUid: -1, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0,
      };
      const ms = Math.round((performance.now() - t0) * 1000) / 1000;
      return {
        action: act,
        receipt: {
          roundNum,
          actorUid: unit.uid,
          actorTokenId: unit.tokenId,
          actorName: unit.spec.name,
          team: unit.team,
          overrideMode: this.overrideMode,
          beliefMode: board.mode,
          doctrine,
          role,
          chosenAction: "Total Defense (no enemies)",
          latencyMs: ms,
          topCandidates: [],
          beliefSummary: board.summaryDict(),
          recentTmsEvents: board.recentTmsEvents(4),
          unmodeledAbilities: [...(unit.spec.unmodeledAbilities ?? [])],
          original_book_verified: false,
        },
        previews: [],
      };
    }

    const htnAssign = this.htnPrimaryTargets(unit, allies, shadowEnemies);
    const myHtnTarget = htnAssign.get(unit.uid) ?? -1;

    const { candidates, dmapGround, dmapAir, dmapCharge } = this.generateCandidates(
      unit, allies, shadowEnemies, shadowUnits, bmap, threatGrid, board, canDelay, pendingAllyUids,
    );

    const scored: { total: number; act: TacticalAction; summary: TacticalCandidateSummary }[] = [];
    for (const act of candidates) {
      const [hpSwing, rawCoord, voiB] = this.immediateHpSwing(
        unit, act, allies, shadowEnemies, shadowUnits, shadowById, bmap, board, dials, roundNum,
      );
      let coordB = rawCoord;
      if (myHtnTarget >= 0 && act.targetUid === myHtnTarget && ["full_melee", "move_melee", "charge", "ranged", "control"].includes(act.kind)) {
        coordB += 2.6;
      }
      const threatCost = this.combinedThreatCost(unit, act, shadowEnemies, dials);
      const totalSc = hpSwing + coordB + voiB - threatCost;
      const targetUnit = shadowById.get(act.targetUid);
      scored.push({
        total: totalSc,
        act,
        summary: {
          action: act,
          actionDesc: describeTacticalAction(unit, act, shadowById),
          totalScore: round2(totalSc),
          hpSwing: round2(hpSwing),
          threatCost: round2(threatCost),
          coordBonus: round2(coordB),
          voiBonus: round2(voiB),
          targetTokenId: targetUnit?.tokenId,
          targetName: targetUnit?.spec.name,
        },
      });
    }

    scored.sort((a, b) => b.total - a.total);
    const best = scored[0]!;
    const top3 = scored.slice(0, 3);

    const previews: TacticalCanvasPreview[] = top3.map(({ act }) => {
      const mapForDest = act.destZ > 0
        ? dmapAir
        : (act.kind === "charge" && dmapCharge ? dmapCharge : dmapGround);
      const movePath = reconstructMovePath(mapForDest, act.dest);
      let aoeTiles: [number, number][] = [];
      let aoeCenter: readonly [number, number] | null = null;
      if (act.kind === "aoe" && unit.spec.aoes[act.abilityIdx]) {
        aoeCenter = act.aoeCenter;
        const ox = act.dest[0] + Math.floor(unit.spec.footprint / 2);
        const oy = act.dest[1] + Math.floor(unit.spec.footprint / 2);
        const tiles = aoeAffectedTiles(bmap, [ox, oy], act.aoeCenter, unit.spec.aoes[act.abilityIdx]!);
        aoeTiles = [...tiles].map((k) => {
          const i = k.indexOf(",");
          return [Number(k.slice(0, i)), Number(k.slice(i + 1))] as [number, number];
        });
      }
      const tgt = shadowById.get(act.targetUid);
      return {
        actorUid: unit.uid,
        actorTokenId: unit.tokenId,
        dest: act.dest,
        destZ: act.destZ,
        movePath,
        targetUid: act.targetUid,
        targetTokenId: tgt?.tokenId,
        aoeCenter,
        aoeTiles,
        pathAoos: act.pathAoos,
      };
    });

    const ms = Math.round((performance.now() - t0) * 1000) / 1000;
    const receipt: TacticalDecisionReceipt = {
      roundNum,
      actorUid: unit.uid,
      actorTokenId: unit.tokenId,
      actorName: unit.spec.name,
      team: unit.team,
      overrideMode: this.overrideMode,
      beliefMode: board.mode,
      doctrine,
      role,
      chosenAction: best.summary.actionDesc,
      latencyMs: ms,
      topCandidates: top3.map((s) => s.summary),
      beliefSummary: board.summaryDict(),
      recentTmsEvents: board.recentTmsEvents(4),
      unmodeledAbilities: [...(unit.spec.unmodeledAbilities ?? [])],
      original_book_verified: false,
    };

    return { action: best.act, receipt, previews };
  }
}
