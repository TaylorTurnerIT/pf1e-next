/**
 * Track 4: Systematic Pairwise (T=2) Covering Array Generator +
 * 5 PF1e Combinatorial Interaction Test Harnesses +
 * Zero-Wire GM Privacy Property Fuzzer.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero mocked formulas.
 * Every matrix executes directly against the live `pf1e-next` engines.
 *
 * Provenance: original_book_verified: false.
 */

import fc from "fast-check";
import {
  DEFAULT_FUZZ_SEED,
  formatFuzzReplayHint,
  getFuzzPath,
  getFuzzRuns,
  getFuzzSeed,
} from "../../tests/fuzz/_fuzz-config";
import { isElevationWithinRegionBounds } from "../../module/combat-next/aoe-geometry";
import {
  buildAttackChatCardContext,
  createSequenceRng as createActionSequenceRng,
  resolveAction,
} from "../../module/combat-next/action-resolver";
import { measurePF1eDistanceFt } from "../../module/combat-next/aura-manager";
import {
  buildSpellChatCardViewModel,
  createSequenceRng as createSpellSequenceRng,
  resolveSpellCast,
  sanitizePublicSpellResolution,
} from "../../module/combat-next/spell-resolver";
import { evaluateSwarmDefenses } from "../../module/combat-next/universal-monster-rules";
import {
  resolveBonusLedger,
  type BonusLedgerEntry,
} from "../../module/engine/bonus-ledger";
import {
  resolveMetamagic,
  type MetamagicRodTier,
  type OwnedMetamagicRod,
} from "../../module/engine/metamagic-resolver";
import {
  evaluatePolymorphState,
  resolveSizeIncreaseSteps,
  shiftSize,
  sizeStepsBetween,
} from "../../module/engine/polymorph-engine";
import {
  computeEffectiveBypassTraits,
  isDRBypassed,
  resolveDamage,
  type DamagePart,
  type IncomingDamageAttack,
  type TargetDefenseProfile,
} from "../../module/engine/resistance-dr";
import type {
  DamageDiceRule,
  PF1BonusType,
  PolymorphFormRule,
  RollContext,
  SizeKey,
} from "../../module/engine/types";
import {
  isSuppressedByAntimagicField,
  normalizeAbilityType,
} from "../../module/rules/ability-type-amf";
import {
  PF1_DAMAGE_DIE_LADDER,
  evaluateDamageDice,
  stepDamageDie,
} from "../../module/rules/elements/damage-dice";
import {
  WEAPON_ENCHANTMENTS,
  evaluateWeaponMaterialProfile,
  type CanonicalMaterialId,
  type WeaponEnchantmentId,
} from "../../module/rules/materials-and-enchantments";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import { RulesBonusLedger } from "../../module/rules/stacking";
import { computeReachRing } from "../../module/ux-next/canvas/tactical-overlays";
import {
  captureGmAttackSnapshotOnCreate,
  clearGmSnapshotCache,
  findPersistedGmSnapshot,
  hydrateAttackCardForViewer,
  isWorldGmPrivacyEnabled,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/public-privacy-serializer";

/* -------------------------------------------------------------------------- */
/*  1. Deterministic Greedy IPOG-Style Pairwise (T=2) Covering Array          */
/* -------------------------------------------------------------------------- */

export type AxisValue = string | number | boolean | null;

export interface AxisSpec<T extends AxisValue = AxisValue> {
  readonly name: string;
  readonly values: readonly T[];
}

export type MatrixRow = Readonly<Record<string, AxisValue>>;

export interface PairCoverageReport {
  readonly totalPairs: number;
  readonly coveredPairs: number;
  readonly coveragePct: number;
  readonly missingPairs: readonly string[];
  readonly rowCount: number;
  readonly cartesianSize: number;
}

export interface MatrixAnomaly {
  readonly matrix: string;
  readonly rowIndex: number;
  readonly invariant: string;
  readonly detail: string;
  readonly row: MatrixRow;
}

export interface MatrixRunResult {
  readonly name: string;
  readonly axes: readonly AxisSpec[];
  readonly rowCount: number;
  readonly cartesianSize: number;
  readonly coverage: PairCoverageReport;
  readonly checksRun: number;
  readonly checksPassed: number;
  readonly anomalies: readonly MatrixAnomaly[];
  readonly durationMs: number;
}

function encodeAxisValue(v: AxisValue): string {
  if (v === null) return "null";
  return `${typeof v}:${String(v)}`;
}

function pairKey(axisA: number, valA: number, axisB: number, valB: number): string {
  if (axisA < axisB) return `${axisA}=${valA}|${axisB}=${valB}`;
  return `${axisB}=${valB}|${axisA}=${valA}`;
}

/**
 * Generates a deterministic greedy IPOG-style pairwise (T=2) covering array
 * over the supplied axes. Guarantees 100% coverage of all axis-value pairs.
 */
export function generatePairwiseMatrix(axes: readonly AxisSpec[]): MatrixRow[] {
  if (axes.length === 0) return [];
  for (const axis of axes) {
    if (axis.values.length === 0) {
      throw new Error(`Pairwise axis "${axis.name}" must contain at least one value.`);
    }
  }

  if (axes.length === 1) {
    const only = axes[0]!;
    return only.values.map((v) => ({ [only.name]: v }));
  }

  // Order axes by descending domain size (stable on ties) for compact covering arrays.
  const order = axes
    .map((axis, idx) => ({ idx, size: axis.values.length }))
    .sort((a, b) => b.size - a.size || a.idx - b.idx)
    .map((x) => x.idx);

  // Maintain rows as integer value-index arrays in `order` space (-1 = unassigned).
  const numAxes = order.length;
  const rows: number[][] = [];

  const d0 = axes[order[0]!]!.values.length;
  const d1 = axes[order[1]!]!.values.length;
  for (let v0 = 0; v0 < d0; v0 += 1) {
    for (let v1 = 0; v1 < d1; v1 += 1) {
      const row = new Array<number>(numAxes).fill(-1);
      row[0] = v0;
      row[1] = v1;
      rows.push(row);
    }
  }

  // Expand one axis at a time using horizontal then vertical extension.
  for (let k = 2; k < numAxes; k += 1) {
    const kOrigIdx = order[k]!;
    const dk = axes[kOrigIdx]!.values.length;

    // Collect all uncovered pairs (i, vi, k, vk) for i < k.
    const uncovered = new Set<string>();
    for (let i = 0; i < k; i += 1) {
      const di = axes[order[i]!]!.values.length;
      for (let vi = 0; vi < di; vi += 1) {
        for (let vk = 0; vk < dk; vk += 1) {
          uncovered.add(pairKey(i, vi, k, vk));
        }
      }
    }

    // Horizontal extension: assign best vk to each existing row.
    for (let r = 0; r < rows.length; r += 1) {
      const row = rows[r]!;
      let bestVk = 0;
      let bestGain = -1;
      for (let vk = 0; vk < dk; vk += 1) {
        let gain = 0;
        for (let i = 0; i < k; i += 1) {
          const vi = row[i]!;
          if (vi >= 0 && uncovered.has(pairKey(i, vi, k, vk))) {
            gain += 1;
          }
        }
        if (gain > bestGain) {
          bestGain = gain;
          bestVk = vk;
        }
      }
      row[k] = bestVk;
      for (let i = 0; i < k; i += 1) {
        const vi = row[i]!;
        if (vi >= 0) {
          uncovered.delete(pairKey(i, vi, k, bestVk));
        }
      }
    }

    // Vertical extension: cover any remaining uncovered pairs with new rows.
    while (uncovered.size > 0) {
      // Pick the first remaining uncovered pair in deterministic order.
      let seedI = -1;
      let seedVi = -1;
      let seedVk = -1;
      const firstKey = uncovered.values().next().value;
      if (firstKey === undefined) break;
      const [left, right] = firstKey.split("|");
      const [iStr, viStr] = left!.split("=");
      const [, vkStr] = right!.split("=");
      seedI = Number(iStr);
      seedVi = Number(viStr);
      seedVk = Number(vkStr);

      const newRow = new Array<number>(numAxes).fill(-1);
      newRow[seedI] = seedVi;
      newRow[k] = seedVk;
      uncovered.delete(pairKey(seedI, seedVi, k, seedVk));

      // Fill remaining unassigned axes j < k greedily to maximize covered pairs with vk.
      for (let j = 0; j < k; j += 1) {
        if (newRow[j] !== -1) continue;
        const dj = axes[order[j]!]!.values.length;
        let bestVj = 0;
        let bestGain = -1;
        for (let vj = 0; vj < dj; vj += 1) {
          const gain = uncovered.has(pairKey(j, vj, k, seedVk)) ? 1 : 0;
          if (gain > bestGain) {
            bestGain = gain;
            bestVj = vj;
          }
        }
        newRow[j] = bestVj;
        if (bestGain > 0) {
          uncovered.delete(pairKey(j, bestVj, k, seedVk));
        }
      }

      // If any previously uncovered pairs with this seedVk match existing don't-care rows,
      // our greedy loop already cleared them above; add the completed row.
      rows.push(newRow);
    }
  }

  // Materialize rows using original axis names and order.
  return rows.map((row) => {
    const out: Record<string, AxisValue> = {};
    for (let origIdx = 0; origIdx < axes.length; origIdx += 1) {
      const axis = axes[origIdx]!;
      const ordPos = order.indexOf(origIdx);
      const valIdx = row[ordPos]!;
      out[axis.name] = axis.values[valIdx >= 0 ? valIdx : 0]!;
    }
    return out;
  });
}

/**
 * Mathematically verifies T=2 pair coverage of `rows` across every pair of `axes`.
 */
export function verifyPairwiseCoverage(
  axes: readonly AxisSpec[],
  rows: readonly MatrixRow[],
): PairCoverageReport {
  let cartesianSize = axes.length > 0 ? 1 : 0;
  for (const axis of axes) {
    cartesianSize *= axis.values.length;
  }

  let totalPairs = 0;
  let coveredPairs = 0;
  const missingPairs: string[] = [];

  for (let i = 0; i < axes.length; i += 1) {
    const axisA = axes[i]!;
    for (let j = i + 1; j < axes.length; j += 1) {
      const axisB = axes[j]!;
      const seen = new Set<string>();
      for (const row of rows) {
        const a = row[axisA.name];
        const b = row[axisB.name];
        if (a !== undefined && b !== undefined) {
          seen.add(`${encodeAxisValue(a)}||${encodeAxisValue(b)}`);
        }
      }
      for (const va of axisA.values) {
        for (const vb of axisB.values) {
          totalPairs += 1;
          const k = `${encodeAxisValue(va)}||${encodeAxisValue(vb)}`;
          if (seen.has(k)) {
            coveredPairs += 1;
          } else {
            missingPairs.push(`${axisA.name}=${String(va)} & ${axisB.name}=${String(vb)}`);
          }
        }
      }
    }
  }

  const coveragePct = totalPairs === 0 ? 100 : (coveredPairs / totalPairs) * 100;
  return {
    totalPairs,
    coveredPairs,
    coveragePct,
    missingPairs,
    rowCount: rows.length,
    cartesianSize,
  };
}

function recordCheck(
  state: { checksRun: number; checksPassed: number; anomalies: MatrixAnomaly[] },
  matrix: string,
  rowIndex: number,
  row: MatrixRow,
  invariant: string,
  ok: boolean,
  detail: string,
): void {
  state.checksRun += 1;
  if (ok) {
    state.checksPassed += 1;
  } else {
    state.anomalies.push({ matrix, rowIndex, invariant, detail, row });
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Matrix A — Bonus Stacking, FAQ 2015 & AMF/AbilityType                  */
/* -------------------------------------------------------------------------- */

export const MATRIX_A_AXES: readonly AxisSpec[] = Object.freeze([
  {
    name: "bonusType",
    values: [
      "dodge",
      "untyped",
      "circumstance",
      "enhancement",
      "morale",
      "sacred",
      "luck",
      "insight",
      "deflection",
      "natural",
      "alchemical",
      "competence",
      "resistance",
      "size",
    ],
  },
  { name: "sourceIdentity", values: ["same", "distinct"] },
  { name: "sameAbilityTag", values: ["none", "cha-untyped", "cha-typed"] },
  { name: "sign", values: ["positive", "penalty"] },
  { name: "amfActive", values: [false, true] },
  { name: "abilityType", values: ["ex", "su", "sp", null] },
]);

const STACKING_MATRIX_A_TYPES = new Set<string>(["dodge", "untyped", "circumstance"]);

export function runMatrixABonusStackingAndAmf(): MatrixRunResult {
  const start = performance.now();
  const rows = generatePairwiseMatrix(MATRIX_A_AXES);
  const coverage = verifyPairwiseCoverage(MATRIX_A_AXES, rows);
  const pipeline = createActorPreparationPipeline();
  const state = { checksRun: 0, checksPassed: 0, anomalies: [] as MatrixAnomaly[] };

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx]!;
    const bonusType = String(row.bonusType) as PF1BonusType | "natural";
    const sourceIdentity = row.sourceIdentity as "same" | "distinct";
    const sameAbilityTag = row.sameAbilityTag as "none" | "cha-untyped" | "cha-typed";
    const sign = row.sign as "positive" | "penalty";
    const amfActive = Boolean(row.amfActive);
    const abilityType = row.abilityType as "ex" | "su" | "sp" | null;

    const v1 = sign === "positive" ? 2 : -2;
    const v2 = sign === "positive" ? 3 : -3;
    const src1 = "src:alpha";
    const src2 = sourceIdentity === "same" ? "src:alpha#2" : "src:beta";

    const abilityProps =
      sameAbilityTag === "cha-untyped"
        ? { abilitySource: "cha" as const, abilityDerivation: "untypedAbilityMod" as const }
        : sameAbilityTag === "cha-typed"
          ? { abilitySource: "cha" as const, abilityDerivation: "typedFromAbility" as const }
          : {};

    const entryA: BonusLedgerEntry = {
      target: "ac",
      bonusType,
      value: v1,
      sourceTag: src1,
      sourceLabel: "Alpha Source",
      ...abilityProps,
    };
    const entryB: BonusLedgerEntry = {
      target: "ac",
      bonusType,
      value: v2,
      sourceTag: src2,
      sourceLabel: "Beta Source",
      ...abilityProps,
    };

    const fwd = resolveBonusLedger("ac", [entryA, entryB]);
    const rev = resolveBonusLedger("ac", [entryB, entryA]);

    // Law A1: Permutation invariance (commutativity of join-semilattice).
    recordCheck(
      state,
      "MatrixA",
      idx,
      row,
      "commutativity",
      fwd.total === rev.total && fwd.shadowedModifiers.length === rev.shadowedModifiers.length,
      `fwd=${fwd.total} rev=${rev.total} shadowedFwd=${fwd.shadowedModifiers.length} shadowedRev=${rev.shadowedModifiers.length}`,
    );

    // Law A2: Exact stacking / non-stacking / FAQ 2015 / penalty value.
    const isStacking = STACKING_MATRIX_A_TYPES.has(bonusType);
    let expectedTotal: number;
    if (sign === "penalty") {
      expectedTotal = sourceIdentity === "same" ? Math.min(v1, v2) : v1 + v2;
    } else if (!isStacking) {
      expectedTotal = Math.max(v1, v2);
    } else if (sourceIdentity === "same") {
      expectedTotal = Math.max(v1, v2);
    } else if (sameAbilityTag === "cha-untyped") {
      // Paizo FAQ 2015 / June 2013: two untyped Cha-to-AC sources collapse via max.
      expectedTotal = Math.max(v1, v2);
    } else {
      expectedTotal = v1 + v2;
    }

    recordCheck(
      state,
      "MatrixA",
      idx,
      row,
      "exact-stacking-law",
      fwd.total === expectedTotal,
      `expected=${expectedTotal} actual=${fwd.total} type=${bonusType} src=${sourceIdentity} abTag=${sameAbilityTag} sign=${sign}`,
    );

    // Law A3: RulesBonusLedger adapter parity on `ac-normal`.
    const adapter = new RulesBonusLedger({ denyDexToAC: false });
    adapter.add({
      target: "ac",
      bonusType: bonusType === "natural" ? "naturalArmor" : bonusType,
      value: v1,
      sourceTag: src1,
      sourceLabel: "Alpha Source",
      ...abilityProps,
    });
    adapter.add({
      target: "ac",
      bonusType: bonusType === "natural" ? "naturalArmor" : bonusType,
      value: v2,
      sourceTag: src2,
      sourceLabel: "Beta Source",
      ...abilityProps,
    });
    const adapterAc = adapter.resolve().totals.get("ac-normal") ?? 0;
    recordCheck(
      state,
      "MatrixA",
      idx,
      row,
      "adapter-parity",
      adapterAc === expectedTotal,
      `adapter ac-normal=${adapterAc} expected=${expectedTotal}`,
    );

    // Law A4: AMF & ability-type suppression (both helper and full ActorPreparationPipeline).
    const normType = normalizeAbilityType(abilityType);
    const shouldSuppress = amfActive && (normType === "su" || normType === "sp");
    const helperSuppressed = isSuppressedByAntimagicField(abilityType, { inAntimagicField: amfActive });
    recordCheck(
      state,
      "MatrixA",
      idx,
      row,
      "amf-helper-law",
      helperSuppressed === shouldSuppress,
      `helperSuppressed=${helperSuppressed} expected=${shouldSuppress} abilityType=${String(abilityType)} amf=${amfActive}`,
    );

    // Full pipeline check: verify an item with this bonusType & abilityType suppresses iff (amfActive && (su|sp)).
    const emptyRollContext: RollContext = { options: new Set(), values: new Map() };
    const basePrep = pipeline.prepare({
      actorId: "matrix-a-actor",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext,
      level: 10,
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 16 },
      inAntimagicField: amfActive,
      items: [],
    });
    const withRulePrep = pipeline.prepare({
      actorId: "matrix-a-actor",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext,
      level: 10,
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 16 },
      inAntimagicField: amfActive,
      items: [
        {
          id: "matrix-a-item",
          name: "Matrix A Feature",
          type: "feat",
          ...(abilityType !== null ? { abilityType } : {}),
          rules: [
            {
              key: "FlatModifier",
              selector: "ac",
              bonusType: bonusType === "natural" ? "naturalArmor" : bonusType,
              value: v2,
              sourceTag: "matrix-a:feat",
            },
          ],
        },
      ],
    });
    const acDelta = withRulePrep.stage4.derived.ac.normal - basePrep.stage4.derived.ac.normal;
    const expectedDelta = shouldSuppress ? 0 : v2;
    recordCheck(
      state,
      "MatrixA",
      idx,
      row,
      "pipeline-amf-delta",
      acDelta === expectedDelta,
      `acDelta=${acDelta} expected=${expectedDelta} abilityType=${String(abilityType)} amf=${amfActive} bonusType=${bonusType}`,
    );
  }

  return {
    name: "Matrix A — Bonus Stacking, FAQ 2015 & AMF",
    axes: MATRIX_A_AXES,
    rowCount: rows.length,
    cartesianSize: coverage.cartesianSize,
    coverage,
    checksRun: state.checksRun,
    checksPassed: state.checksPassed,
    anomalies: state.anomalies,
    durationMs: performance.now() - start,
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Matrix B — Combat Defenses, Materials, Enchantments & Monster Rules    */
/* -------------------------------------------------------------------------- */

export const MATRIX_B_AXES: readonly AxisSpec[] = Object.freeze([
  { name: "weaponMaterial", values: ["none", "adamantine", "coldIron", "alchemicalSilver", "mithral"] },
  { name: "enhancementBonus", values: [0, 1, 2, 3, 4, 5] },
  { name: "enchantment", values: ["none", "flaming", "bane", "brilliantEnergy", "vicious", "ghostTouch", "holy"] },
  {
    name: "targetDefense",
    values: [
      "dr_and",
      "dr_or",
      "hardness_10",
      "hardness_25",
      "swarm_fine",
      "swarm_diminutive",
      "swarm_tiny",
      "incorporeal",
      "regen_match",
      "regen_nomatch",
      "energy_vuln",
      "energy_resist",
      "energy_immune",
    ],
  },
  { name: "damageKind", values: ["weapon", "aoe_spell", "force"] },
]);

export function runMatrixBCombatDefenses(): MatrixRunResult {
  const start = performance.now();
  const rows = generatePairwiseMatrix(MATRIX_B_AXES);
  const coverage = verifyPairwiseCoverage(MATRIX_B_AXES, rows);
  const state = { checksRun: 0, checksPassed: 0, anomalies: [] as MatrixAnomaly[] };

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx]!;
    const material = row.weaponMaterial as "none" | "adamantine" | "coldIron" | "alchemicalSilver" | "mithral";
    const enh = Number(row.enhancementBonus);
    const enchantment = row.enchantment as "none" | WeaponEnchantmentId;
    const targetDefense = String(row.targetDefense);
    const damageKind = row.damageKind as "weapon" | "aoe_spell" | "force";

    const matProfile = evaluateWeaponMaterialProfile({
      materialId: material === "none" ? null : (material as CanonicalMaterialId),
      damageTypes: ["slashing"],
    });

    // Law B1: Material profile exact invariants.
    if (material === "mithral") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "mithral-silver-no-penalty",
        matProfile.drBypassTraits.includes("alchemicalSilver") && matProfile.damagePenalty === 0,
        `traits=${matProfile.drBypassTraits.join(",")} penalty=${matProfile.damagePenalty}`,
      );
    } else if (material === "alchemicalSilver") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "silver-sp-penalty",
        matProfile.drBypassTraits.includes("alchemicalSilver") && matProfile.damagePenalty === -1,
        `traits=${matProfile.drBypassTraits.join(",")} penalty=${matProfile.damagePenalty}`,
      );
    } else if (material === "adamantine") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "adamantine-hardness-threshold",
        matProfile.drBypassTraits.includes("adamantine") && matProfile.ignoresHardnessBelow === 20,
        `traits=${matProfile.drBypassTraits.join(",")} ignoresHardnessBelow=${String(matProfile.ignoresHardnessBelow)}`,
      );
    } else if (material === "coldIron") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "coldiron-surcharge",
        matProfile.drBypassTraits.includes("coldIron") && matProfile.enchantmentSurchargeGp === 2000,
        `traits=${matProfile.drBypassTraits.join(",")} surcharge=${matProfile.enchantmentSurchargeGp}`,
      );
    }

    // Enchantment metadata check (real catalog entry).
    if (enchantment !== "none") {
      const def = WEAPON_ENCHANTMENTS[enchantment];
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "enchantment-catalog-provenance",
        Boolean(def) && def.original_book_verified === false,
        `enchantment=${enchantment} missing or verified flag wrong`,
      );
    }

    const attackTraits: string[] = [...matProfile.drBypassTraits];
    if (enchantment === "ghostTouch") attackTraits.push("ghostTouch");
    if (enchantment === "holy") attackTraits.push("good");

    const baseParts: DamagePart[] = [];
    if (damageKind === "force") {
      baseParts.push({ amount: 24, damageType: "force", label: "Force Bolt" });
    } else if (damageKind === "aoe_spell") {
      baseParts.push({ amount: 24, damageType: "fire", label: "Fireball" });
    } else {
      baseParts.push({ amount: 20, damageType: "slashing", label: "Weapon Base" });
      baseParts.push({ amount: 8, damageType: "piercing", isPrecision: true, label: "Sneak Attack" });
      baseParts.push({ amount: 6, damageType: "slashing", isCritBonus: true, label: "Crit Bonus" });
      if (enchantment === "flaming") {
        baseParts.push({ amount: 4, damageType: "fire", label: "Flaming" });
      }
      if (enchantment === "vicious") {
        baseParts.push({ amount: 7, damageType: "untyped", label: "Vicious" });
      }
      if (enchantment === "bane") {
        baseParts.push({ amount: 7, damageType: "slashing", label: "Bane" });
      }
    }

    const defense: TargetDefenseProfile = (() => {
      switch (targetDefense) {
        case "dr_and":
          return { dr: [{ value: 10, bypassLogic: "and", bypassTraits: ["coldIron", "good"], sourceLabel: "DR 10/cold iron and good" }] };
        case "dr_or":
          return { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["adamantine", "alchemicalSilver"], sourceLabel: "DR 10/adamantine or silver" }] };
        case "hardness_10":
          return { hardness: 10, isObject: true };
        case "hardness_25":
          return { hardness: 25, isObject: true };
        case "swarm_fine":
          return { swarmSize: "fine" };
        case "swarm_diminutive":
          return { swarmSize: "diminutive" };
        case "swarm_tiny":
          return { swarmSize: "tiny" };
        case "incorporeal":
          return { incorporeal: true };
        case "regen_match":
          return { regeneration: { amount: 5, suppressedBy: [damageKind === "force" ? "force" : "fire"] } };
        case "regen_nomatch":
          return { regeneration: { amount: 5, suppressedBy: ["acid"] } };
        case "energy_vuln":
          return { energyVulnerability: ["fire"] };
        case "energy_resist":
          return { energyResistance: [{ energyType: "fire", value: 10 }] };
        case "energy_immune":
          return { energyImmunity: ["fire"] };
        default:
          return {};
      }
    })();

    const attack: IncomingDamageAttack = {
      parts: baseParts,
      enhancementBonus: damageKind === "weapon" ? enh : 0,
      traits: damageKind === "weapon" ? attackTraits : [],
      isActualAdamantine: damageKind === "weapon" && material === "adamantine",
      isMagical: damageKind !== "weapon" || enh >= 1 || enchantment !== "none",
      isSpellOrSupernatural: damageKind !== "weapon",
      isAreaEffect: damageKind === "aoe_spell",
      isWeaponAttack: damageKind === "weapon",
    };

    const res = resolveDamage(attack, defense);
    const effTraits = computeEffectiveBypassTraits(attack);

    // Law B2: Non-negative finite final HP damage.
    recordCheck(
      state,
      "MatrixB",
      idx,
      row,
      "non-negative-finite-damage",
      Number.isFinite(res.finalHpDamage) && res.finalHpDamage >= 0,
      `finalHpDamage=${res.finalHpDamage}`,
    );

    // Law B3: Enhancement bypass ladder check (weapon attacks).
    if (damageKind === "weapon") {
      const enhChecks =
        (enh >= 1 ? effTraits.has("magic") : true)
        && (enh >= 3 ? effTraits.has("coldIron") && effTraits.has("alchemicalSilver") : true)
        && (enh >= 4 ? effTraits.has("adamantine") : true)
        && (enh >= 5 ? effTraits.has("good") && effTraits.has("evil") && effTraits.has("lawful") && effTraits.has("chaotic") : true);
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "enhancement-bypass-ladder",
        enhChecks,
        `enh=${enh} traits=${[...effTraits].sort().join(",")}`,
      );
    }

    // Law B4: Target-defense specific exact law.
    if (targetDefense === "dr_and" && damageKind === "weapon") {
      const expectBypass = effTraits.has("coldIron") && effTraits.has("good");
      const drSpec = defense.dr![0]!;
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "dr-and-conjunction",
        isDRBypassed(drSpec, effTraits) === expectBypass && res.drBypassed === expectBypass,
        `expectBypass=${expectBypass} isDRBypassed=${isDRBypassed(drSpec, effTraits)} res.drBypassed=${res.drBypassed}`,
      );
    } else if (targetDefense === "dr_or" && damageKind === "weapon") {
      const expectBypass = effTraits.has("adamantine") || effTraits.has("alchemicalSilver");
      const drSpec = defense.dr![0]!;
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "dr-or-disjunction",
        isDRBypassed(drSpec, effTraits) === expectBypass && res.drBypassed === expectBypass,
        `expectBypass=${expectBypass} isDRBypassed=${isDRBypassed(drSpec, effTraits)} res.drBypassed=${res.drBypassed}`,
      );
    } else if (targetDefense === "hardness_10") {
      const expectHardnessBypass = damageKind === "weapon" && material === "adamantine";
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "hardness-10-actual-adamantine-only",
        res.hardnessBypassedByAdamantine === expectHardnessBypass,
        `expect=${expectHardnessBypass} actual=${res.hardnessBypassedByAdamantine} enh=${enh} mat=${material}`,
      );
    } else if (targetDefense === "hardness_25") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "hardness-25-never-bypassed-by-adamantine",
        res.hardnessBypassedByAdamantine === false && res.hardnessApplied > 0,
        `bypassed=${res.hardnessBypassedByAdamantine} applied=${res.hardnessApplied}`,
      );
    } else if (targetDefense === "swarm_fine" || targetDefense === "swarm_diminutive") {
      const sz = targetDefense === "swarm_fine" ? "fine" : "diminutive";
      const umr = evaluateSwarmDefenses({ constituentSize: sz });
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "swarm-umr-consistency",
        umr !== null && umr.immuneToWeaponDamage === true && umr.aoeDamageMultiplier === 1.5,
        `umr=${JSON.stringify(umr)}`,
      );
      if (damageKind === "aoe_spell") {
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "swarm-aoe-150pct",
          res.finalHpDamage === Math.floor(24 * 1.5),
          `final=${res.finalHpDamage} expected=${Math.floor(24 * 1.5)}`,
        );
      } else if (damageKind === "weapon") {
        const expectedNonWeapon = enchantment === "flaming" ? 4 : 0;
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "swarm-fine-dim-weapon-immune",
          res.finalHpDamage === expectedNonWeapon,
          `final=${res.finalHpDamage} expected=${expectedNonWeapon} ench=${enchantment}`,
        );
      }
    } else if (targetDefense === "swarm_tiny") {
      if (damageKind === "aoe_spell") {
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "swarm-tiny-aoe-150pct",
          res.finalHpDamage === Math.floor(24 * 1.5),
          `final=${res.finalHpDamage} expected=${Math.floor(24 * 1.5)}`,
        );
      } else if (damageKind === "weapon") {
        // Slashing base 20 -> halved to 10; precision/crit stripped; flaming 4 unchanged; bane 7 -> 3; vicious 7 -> 3.
        const expectBase = Math.floor(20 * 0.5);
        const expectFlaming = enchantment === "flaming" ? 4 : 0;
        const expectBane = enchantment === "bane" ? Math.floor(7 * 0.5) : 0;
        const expectVicious = enchantment === "vicious" ? Math.floor(7 * 0.5) : 0;
        const expect = expectBase + expectFlaming + expectBane + expectVicious;
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "swarm-tiny-slashing-halved",
          res.finalHpDamage === expect,
          `final=${res.finalHpDamage} expected=${expect} ench=${enchantment}`,
        );
      }
    } else if (targetDefense === "incorporeal") {
      if (damageKind === "force") {
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "incorporeal-force-full",
          res.finalHpDamage === 24 && res.incorporealReducedTotal === 0,
          `final=${res.finalHpDamage} reduced=${res.incorporealReducedTotal}`,
        );
      } else if (damageKind === "weapon" && enchantment === "ghostTouch") {
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "incorporeal-ghost-touch-full-with-precision-crit",
          res.incorporealReducedTotal === 0 && res.precisionStripped === 0 && res.criticalStripped === 0,
          `reduced=${res.incorporealReducedTotal} prec=${res.precisionStripped} crit=${res.criticalStripped}`,
        );
      } else if (damageKind === "weapon" && !attack.isMagical) {
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "incorporeal-nonmagic-zero",
          res.finalHpDamage === 0,
          `final=${res.finalHpDamage}`,
        );
      } else if (damageKind === "weapon") {
        recordCheck(
          state,
          "MatrixB",
          idx,
          row,
          "incorporeal-magic-strips-precision-and-crit",
          res.precisionStripped === 8 && res.criticalStripped === 6,
          `prec=${res.precisionStripped} crit=${res.criticalStripped}`,
        );
      }
    } else if (targetDefense === "regen_match") {
      const expectSuppressed =
        damageKind === "force"
        || damageKind === "aoe_spell"
        || (damageKind === "weapon" && enchantment === "flaming");
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "regeneration-suppression-exact",
        res.regenerationSuppressed === expectSuppressed,
        `suppressed=${String(res.regenerationSuppressed)} expected=${expectSuppressed} kind=${damageKind} ench=${enchantment}`,
      );
    } else if (targetDefense === "regen_nomatch") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "regeneration-nonmatch-stays-active",
        res.regenerationSuppressed === false,
        `suppressed=${String(res.regenerationSuppressed)} by=${(res.regenerationSuppressedBy ?? []).join(",")}`,
      );
    } else if (targetDefense === "energy_vuln" && damageKind === "aoe_spell") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "energy-vulnerability-150pct",
        res.finalHpDamage === Math.floor(24 * 1.5),
        `final=${res.finalHpDamage} expected=${Math.floor(24 * 1.5)}`,
      );
    } else if (targetDefense === "energy_resist" && damageKind === "aoe_spell") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "energy-resistance-subtracted",
        res.finalHpDamage === 14 && res.energyResistedTotal === 10,
        `final=${res.finalHpDamage} resisted=${res.energyResistedTotal}`,
      );
    } else if (targetDefense === "energy_immune" && damageKind === "aoe_spell") {
      recordCheck(
        state,
        "MatrixB",
        idx,
        row,
        "energy-immunity-zero",
        res.finalHpDamage === 0,
        `final=${res.finalHpDamage}`,
      );
    }
  }

  return {
    name: "Matrix B — Defenses, Materials, Enchantments & UMRs",
    axes: MATRIX_B_AXES,
    rowCount: rows.length,
    cartesianSize: coverage.cartesianSize,
    coverage,
    checksRun: state.checksRun,
    checksPassed: state.checksPassed,
    anomalies: state.anomalies,
    durationMs: performance.now() - start,
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Matrix C — Size, Polymorph, Damage Die Stepping & Reach/Elevation      */
/* -------------------------------------------------------------------------- */

export const MATRIX_C_AXES: readonly AxisSpec[] = Object.freeze([
  { name: "baseSize", values: ["tiny", "sm", "med", "lg", "huge"] },
  { name: "targetPolymorphSize", values: ["none", "sm", "med", "lg", "huge", "grg"] },
  { name: "effectiveSizeStep", values: [0, 1, 2] },
  { name: "weaponBaseDie", values: ["1d4", "1d6", "1d8", "1d10", "2d6"] },
  { name: "weaponKind", values: ["standard", "reach", "short_haft", "ranged"] },
  { name: "elevationDiffFt", values: [0, 5, 15, 25] },
]);

export function runMatrixCSizePolymorphReach(): MatrixRunResult {
  const start = performance.now();
  const rows = generatePairwiseMatrix(MATRIX_C_AXES);
  const coverage = verifyPairwiseCoverage(MATRIX_C_AXES, rows);
  const state = { checksRun: 0, checksPassed: 0, anomalies: [] as MatrixAnomaly[] };

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx]!;
    const baseSize = row.baseSize as SizeKey;
    const polyTarget = row.targetPolymorphSize as "none" | SizeKey;
    const effStep = Number(row.effectiveSizeStep);
    const baseDie = String(row.weaponBaseDie);
    const weaponKind = row.weaponKind as "standard" | "reach" | "short_haft" | "ranged";
    const elevDiff = Number(row.elevationDiffFt);

    const forms: PolymorphFormRule[] =
      polyTarget === "none"
        ? []
        : [
            {
              key: "PolymorphForm",
              subschoolTag: "beast-shape",
              formName: `Test Form (${polyTarget})`,
              targetSize: polyTarget,
              abilityBonuses: {},
              meldGearPolicy: "meld-all-non-constant",
              suppressNonPolymorphSizeSpells: true,
            },
          ];

    const polyState = evaluatePolymorphState({
      baseSize,
      forms,
      gear: [],
      sizeEffects: [
        {
          id: "enlarge-spell",
          name: "Enlarge Person",
          sourceTag: "spell:enlarge-person",
          kind: "actual",
          sizeStepDelta: 1,
        },
        ...(effStep > 0
          ? [
              {
                id: "lead-blades",
                name: "Lead Blades",
                sourceTag: "spell:lead-blades",
                kind: "effective" as const,
                sizeStepDelta: effStep,
              },
            ]
          : []),
      ],
    });

    // Law C1: Polymorph suppresses Enlarge Person and keeps effective size increase.
    if (polyTarget !== "none") {
      const expectedSteps = Math.max(0, sizeStepsBetween(baseSize, polyTarget)) + effStep;
      const stepRes = resolveSizeIncreaseSteps({
        polymorphActive: true,
        polymorphSteps: sizeStepsBetween(baseSize, polyTarget),
        actualSizeSpells: [1],
        effectiveSizeEffects: effStep > 0 ? [effStep] : [],
      });
      recordCheck(
        state,
        "MatrixC",
        idx,
        row,
        "polymorph-replaces-actual-keeps-effective",
        polyState.effectiveSize === polyTarget
          && polyState.suppressedSizeEffectIds.has("enlarge-spell")
          && polyState.effectiveWeaponSizeSteps === effStep
          && stepRes.totalSteps === expectedSteps,
        `effSize=${polyState.effectiveSize} target=${polyTarget} stepTotal=${stepRes.totalSteps} expected=${expectedSteps}`,
      );
    } else {
      recordCheck(
        state,
        "MatrixC",
        idx,
        row,
        "non-polymorph-enlarge-active",
        polyState.effectiveSize === shiftSize(baseSize, 1)
          && !polyState.suppressedSizeEffectIds.has("enlarge-spell")
          && polyState.effectiveWeaponSizeSteps === effStep,
        `effSize=${polyState.effectiveSize} expected=${shiftSize(baseSize, 1)} effWep=${polyState.effectiveWeaponSizeSteps}`,
      );
    }

    // Law C2: Damage die ladder monotonicity & evaluateDamageDice parity.
    const ddRules: DamageDiceRule[] = [
      {
        key: "DamageDice",
        selector: "melee-damage",
        damageType: "slashing",
        category: "weapon-base",
        sizeStepDelta: { steps: 1, kind: "actual" },
      },
      ...(effStep > 0
        ? [
            {
              key: "DamageDice" as const,
              selector: "melee-damage",
              damageType: "slashing",
              category: "weapon-base" as const,
              sizeStepDelta: { steps: effStep, kind: "effective" as const },
            },
          ]
        : []),
    ];
    const rollCtx: RollContext = { options: new Set(), values: new Map() };
    const ddRes = evaluateDamageDice(ddRules, rollCtx, {}, { polymorphActive: polyTarget !== "none" });
    const expectedTotalDdSteps = (polyTarget !== "none" ? 0 : 1) + effStep;
    const baseIdx = PF1_DAMAGE_DIE_LADDER.indexOf(baseDie);
    const steppedDie = stepDamageDie(baseDie, ddRes.totalSizeSteps);
    const steppedIdx = PF1_DAMAGE_DIE_LADDER.indexOf(steppedDie);
    recordCheck(
      state,
      "MatrixC",
      idx,
      row,
      "damage-die-stepping-monotonic",
      ddRes.totalSizeSteps === expectedTotalDdSteps
        && baseIdx >= 0
        && steppedIdx >= baseIdx
        && (ddRes.totalSizeSteps === 0 ? steppedDie === baseDie : true),
      `steps=${ddRes.totalSizeSteps} expected=${expectedTotalDdSteps} ${baseDie}->${steppedDie}`,
    );

    // Law C3: Reach ring & Short Haft dead-zone elimination.
    const activeSize = polyState.effectiveSize;
    const reachRes = computeReachRing({
      id: "matrix-c-tok",
      x: 10,
      y: 10,
      size: activeSize,
      stature: "tall",
      isReachWeapon: weaponKind === "reach" || weaponKind === "short_haft",
      hasShortHaft: weaponKind === "short_haft",
      rangedOnly: weaponKind === "ranged",
    });

    if (weaponKind === "ranged") {
      recordCheck(
        state,
        "MatrixC",
        idx,
        row,
        "reach-ranged-cannot-threaten",
        reachRes.canThreaten === false && reachRes.threatenedSquares.length === 0,
        `canThreaten=${reachRes.canThreaten} squares=${reachRes.threatenedSquares.length}`,
      );
    } else if (weaponKind === "reach") {
      recordCheck(
        state,
        "MatrixC",
        idx,
        row,
        "reach-weapon-doubles-and-has-deadzone",
        reachRes.maxReachFt === reachRes.naturalReachFt * 2
          && reachRes.deadZoneMaxFt === reachRes.naturalReachFt
          && (reachRes.naturalReachFt > 0 ? reachRes.isDonut : true),
        `nat=${reachRes.naturalReachFt} max=${reachRes.maxReachFt} dead=${reachRes.deadZoneMaxFt} donut=${reachRes.isDonut}`,
      );
    } else if (weaponKind === "short_haft") {
      recordCheck(
        state,
        "MatrixC",
        idx,
        row,
        "short-haft-clears-deadzone",
        reachRes.deadZoneMaxFt === 0
          && reachRes.deadZoneSquares.length === 0
          && reachRes.adjacentThreatBypassSources.includes("short-haft"),
        `deadMax=${reachRes.deadZoneMaxFt} deadSq=${reachRes.deadZoneSquares.length} bypass=${reachRes.adjacentThreatBypassSources.join(",")}`,
      );
    } else {
      recordCheck(
        state,
        "MatrixC",
        idx,
        row,
        "standard-weapon-no-deadzone",
        reachRes.maxReachFt === reachRes.naturalReachFt && reachRes.deadZoneMaxFt === 0,
        `nat=${reachRes.naturalReachFt} max=${reachRes.maxReachFt} dead=${reachRes.deadZoneMaxFt}`,
      );
    }

    // Law C4: 3D PF1e 1-2-1-2 elevation distance symmetry & monotonicity + region bound check.
    const tokA = { x: 10, y: 10, elevationFt: 0, footprintSquares: 1 };
    const tokB = { x: 10, y: 10, elevationFt: elevDiff, footprintSquares: 1 };
    const tokC = { x: 12, y: 10, elevationFt: elevDiff, footprintSquares: 1 };
    const tokBase = { x: 12, y: 10, elevationFt: 0, footprintSquares: 1 };
    const dAB = measurePF1eDistanceFt(tokA, tokB, 5);
    const dBA = measurePF1eDistanceFt(tokB, tokA, 5);
    const dElev = measurePF1eDistanceFt(tokA, tokC, 5);
    const dFlat = measurePF1eDistanceFt(tokA, tokBase, 5);
    const boundInclusive = isElevationWithinRegionBounds(elevDiff, { bottom: 0, top: elevDiff, topInclusive: true });
    const boundExclusive = isElevationWithinRegionBounds(elevDiff, { bottom: 0, top: elevDiff, topInclusive: false });

    recordCheck(
      state,
      "MatrixC",
      idx,
      row,
      "elevation-distance-and-bounds",
      dAB === elevDiff
        && dAB === dBA
        && dElev >= dFlat
        && boundInclusive === true
        && boundExclusive === false,
      `dAB=${dAB} dBA=${dBA} dElev=${dElev} dFlat=${dFlat} elev=${elevDiff} inc=${boundInclusive} exc=${boundExclusive}`,
    );
  }

  return {
    name: "Matrix C — Size, Polymorph, Die Stepping & Reach/Elevation",
    axes: MATRIX_C_AXES,
    rowCount: rows.length,
    cartesianSize: coverage.cartesianSize,
    coverage,
    checksRun: state.checksRun,
    checksPassed: state.checksPassed,
    anomalies: state.anomalies,
    durationMs: performance.now() - start,
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Matrix D — Spells, Metamagic, Caster Type, SR & Selective AoE          */
/* -------------------------------------------------------------------------- */

export const MATRIX_D_AXES: readonly AxisSpec[] = Object.freeze([
  { name: "spellLevel", values: [1, 2, 3, 4, 5, 6, 7] },
  { name: "casterType", values: ["prepared", "spontaneous"] },
  { name: "metamagicFeats", values: ["empower", "maximize", "quicken", "selective", "persistent"] },
  { name: "metamagicRod", values: ["none", "lesser", "normal", "greater", "double_rod_illegal"] },
  { name: "casterMod", values: [2, 4, 6, 8] },
  { name: "targetSR", values: [0, 15, 22, 30] },
  { name: "saveResult", values: ["fail", "pass", "nat1", "nat20"] },
]);

const ROD_MAX_LEVEL: Readonly<Record<MetamagicRodTier, number>> = {
  lesser: 3,
  normal: 6,
  greater: 9,
};

export function runMatrixDSpellsAndMetamagic(): MatrixRunResult {
  const start = performance.now();
  const rows = generatePairwiseMatrix(MATRIX_D_AXES);
  const coverage = verifyPairwiseCoverage(MATRIX_D_AXES, rows);
  const state = { checksRun: 0, checksPassed: 0, anomalies: [] as MatrixAnomaly[] };

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx]!;
    const spellLevel = Number(row.spellLevel);
    const casterType = row.casterType as "prepared" | "spontaneous";
    const mmFeat = String(row.metamagicFeats);
    const mmRod = row.metamagicRod as "none" | "lesser" | "normal" | "greater" | "double_rod_illegal";
    const casterMod = Number(row.casterMod);
    const targetSR = Number(row.targetSR);
    const saveResult = row.saveResult as "fail" | "pass" | "nat1" | "nat20";

    const castingAbilityScore = 10 + casterMod * 2;
    const isDoubleRod = mmRod === "double_rod_illegal";
    const rodTier: MetamagicRodTier | null =
      mmRod === "lesser" || mmRod === "normal" || mmRod === "greater" ? mmRod : null;

    const appliedMetamagic = isDoubleRod
      ? [mmFeat, mmFeat === "extend" ? "silent" : "extend"]
      : [mmFeat];

    const ownedMetamagicFeats = mmRod === "none" ? [mmFeat] : [];
    const ownedRods: OwnedMetamagicRod[] = isDoubleRod
      ? [
          { name: `Greater Metamagic Rod (${mmFeat})`, metamagic: mmFeat, tier: "greater", chargesRemaining: 3 },
          {
            name: `Greater Metamagic Rod (${appliedMetamagic[1]})`,
            metamagic: appliedMetamagic[1]!,
            tier: "greater",
            chargesRemaining: 3,
          },
        ]
      : rodTier
        ? [{ name: `${rodTier} Metamagic Rod (${mmFeat})`, metamagic: mmFeat, tier: rodTier, chargesRemaining: 3 }]
        : [];

    const mmRes = resolveMetamagic({
      spellName: `Test Spell L${spellLevel}`,
      baseSpellLevel: spellLevel,
      appliedMetamagic,
      ownedMetamagicFeats,
      ownedRods,
      castingAbilityScore,
      isSpontaneousCaster: casterType === "spontaneous",
      baseCastingTime: "standard",
      maxCastableSpellLevel: 9,
    });

    // Law D1: Effective slot level >= baseSpellLevel and non-Heighten DC level === baseSpellLevel.
    recordCheck(
      state,
      "MatrixD",
      idx,
      row,
      "metamagic-floor-and-dc-level",
      mmRes.effectiveSlotLevel >= spellLevel && mmRes.effectiveDcSpellLevel === spellLevel,
      `effSlot=${mmRes.effectiveSlotLevel} base=${spellLevel} effDc=${mmRes.effectiveDcSpellLevel}`,
    );

    // Law D2: Double rod MUST be illegal with MULTIPLE_RODS_FORBIDDEN.
    if (isDoubleRod) {
      recordCheck(
        state,
        "MatrixD",
        idx,
        row,
        "double-rod-forbidden",
        !mmRes.legal && mmRes.violations.some((v) => v.code === "MULTIPLE_RODS_FORBIDDEN"),
        `legal=${mmRes.legal} violations=${mmRes.violations.map((v) => v.code).join(",")}`,
      );
    } else if (rodTier !== null) {
      const exceedsRodCap = spellLevel > ROD_MAX_LEVEL[rodTier];
      recordCheck(
        state,
        "MatrixD",
        idx,
        row,
        "rod-tier-cap",
        mmRes.violations.some((v) => v.code === "ROD_LEVEL_CAP_EXCEEDED") === exceedsRodCap,
        `tier=${rodTier} spellLevel=${spellLevel} violations=${mmRes.violations.map((v) => v.code).join(",")}`,
      );
    }

    // Law D3: Casting ability score requirement (10 + effectiveSlotLevel).
    const abilityTooLow = castingAbilityScore < 10 + mmRes.effectiveSlotLevel;
    recordCheck(
      state,
      "MatrixD",
      idx,
      row,
      "casting-ability-gate",
      mmRes.violations.some((v) => v.code === "CASTING_ABILITY_TOO_LOW") === abilityTooLow,
      `score=${castingAbilityScore} effSlot=${mmRes.effectiveSlotLevel} violations=${mmRes.violations.map((v) => v.code).join(",")}`,
    );

    // Law D4: Slot cap (<= 9).
    const exceedsMaxSlot = mmRes.effectiveSlotLevel > 9;
    recordCheck(
      state,
      "MatrixD",
      idx,
      row,
      "max-slot-level-cap",
      mmRes.violations.some((v) => v.code === "EXCEEDS_MAX_SLOT_LEVEL") === exceedsMaxSlot,
      `effSlot=${mmRes.effectiveSlotLevel} violations=${mmRes.violations.map((v) => v.code).join(",")}`,
    );

    // Law D5: Spontaneous casting time conversion vs Quicken.
    const expectedTime =
      mmFeat === "quicken"
        ? "swift"
        : casterType === "spontaneous"
          ? "full-round"
          : "standard";
    recordCheck(
      state,
      "MatrixD",
      idx,
      row,
      "spontaneous-casting-time",
      mmRes.effectiveCastingTime === expectedTime,
      `actual=${mmRes.effectiveCastingTime} expected=${expectedTime} caster=${casterType} feat=${mmFeat}`,
    );

    // Law D6: Spell resolution (SR no auto-fail/pass, Selective exclusion, nat1/nat20 saves, Persistent reroll).
    const saveDc = 10 + spellLevel + casterMod;
    const isPersistent = mmFeat === "persistent";
    const isSelective = mmFeat === "selective";
    const srDie = 12;
    const casterLevel = 10;
    // Choose save bonus & die so fail/pass/nat1/nat20 hit their exact RAW branches.
    const saveDie = saveResult === "nat1" ? 1 : saveResult === "nat20" ? 20 : saveResult === "pass" ? 18 : 2;
    const targetSaveBonus = saveResult === "nat1" ? 99 : saveResult === "nat20" ? -20 : 10;
    const rerollDie = 2; // Persistent reroll fails to confirm double-roll occurs on pass.

    const rngRolls: number[] = [];
    if (targetSR > 0) rngRolls.push(srDie);
    rngRolls.push(saveDie);
    if (isPersistent) rngRolls.push(rerollDie);

    const spellRes = resolveSpellCast({
      spellName: `Test AoE L${spellLevel}`,
      spellLevel,
      caster: { id: "c1", name: "Wizard", casterLevel, spellPenetrationBonus: 2, isNpc: false },
      sr: targetSR > 0,
      save: { type: "ref", dc: saveDc, effect: "half", persistent: isPersistent },
      damageParts: [{ amount: 20, damageType: "fire" }],
      excludedTargetIds: isSelective ? ["ally-1"] : [],
      targets: [
        {
          id: "foe-1",
          name: "Test Foe",
          disposition: "hostile",
          isNpc: true,
          sr: targetSR,
          saves: { fort: 0, ref: targetSaveBonus, will: 0 },
        },
        ...(isSelective
          ? [
              {
                id: "ally-1",
                name: "Excluded Ally",
                disposition: "friendly" as const,
                isNpc: false,
                sr: 0,
                saves: { fort: 0, ref: 0, will: 0 },
              },
            ]
          : []),
      ],
      rng: createSpellSequenceRng(rngRolls),
    });

    const foeOutcome = spellRes.outcomes.find((o) => o.targetId === "foe-1");
    recordCheck(
      state,
      "MatrixD",
      idx,
      row,
      "spell-foe-outcome-present",
      Boolean(foeOutcome),
      "foe-1 missing from spell outcomes",
    );
    if (foeOutcome) {
      const expectSrOvercome = targetSR === 0 || srDie + casterLevel + 2 >= targetSR;
      recordCheck(
        state,
        "MatrixD",
        idx,
        row,
        "sr-exact-threshold",
        foeOutcome.sr.overcome === expectSrOvercome,
        `overcome=${foeOutcome.sr.overcome} expected=${expectSrOvercome} roll=${srDie}+${casterLevel}+2 vs SR ${targetSR}`,
      );
      if (expectSrOvercome && foeOutcome.save) {
        if (saveResult === "nat1") {
          recordCheck(
            state,
            "MatrixD",
            idx,
            row,
            "save-nat1-always-fails",
            foeOutcome.save.status === "fail",
            `status=${foeOutcome.save.status} bonus=${targetSaveBonus} dc=${saveDc}`,
          );
        } else if (saveResult === "nat20") {
          const expectedStatus = isPersistent ? "fail" : "pass";
          recordCheck(
            state,
            "MatrixD",
            idx,
            row,
            "save-nat20-and-persistent",
            foeOutcome.save.status === expectedStatus
              && (isPersistent ? foeOutcome.save.persistentReroll !== undefined : true),
            `status=${foeOutcome.save.status} expected=${expectedStatus} persistent=${isPersistent} rerolled=${String(foeOutcome.save.persistentReroll !== undefined)}`,
          );
        }
      }
    }
    if (isSelective) {
      const allyInOutcomes = spellRes.outcomes.some((o) => o.targetId === "ally-1");
      const allySkipped = spellRes.skippedTargets.some((s) => s.targetId === "ally-1");
      recordCheck(
        state,
        "MatrixD",
        idx,
        row,
        "selective-spell-excludes-ally",
        !allyInOutcomes && allySkipped,
        `inOutcomes=${allyInOutcomes} inSkipped=${allySkipped}`,
      );
    }
  }

  return {
    name: "Matrix D — Spells, Metamagic, SR & Selective AoE",
    axes: MATRIX_D_AXES,
    rowCount: rows.length,
    cartesianSize: coverage.cartesianSize,
    coverage,
    checksRun: state.checksRun,
    checksPassed: state.checksPassed,
    anomalies: state.anomalies,
    durationMs: performance.now() - start,
  };
}

/* -------------------------------------------------------------------------- */
/*  6. Matrix E — Zero-Wire GM Privacy Leak Fuzzer (fast-check, 500+ trials)  */
/* -------------------------------------------------------------------------- */

export interface PrivacyFuzzConfig {
  readonly seed?: number;
  readonly numRuns?: number;
  readonly path?: string;
}

export interface PrivacyFuzzResult {
  readonly seed: number;
  readonly numRuns: number;
  readonly path?: string;
  readonly totalChecks: number;
  readonly leakedCanaries: readonly string[];
  readonly sanitizeCasterLeaks: readonly string[];
  readonly sanitizeTargetLeaks: readonly string[];
  readonly positiveControlPassed: boolean;
  readonly fuzzErrorMessage?: string;
  readonly replayCommand?: string;
  readonly durationMs: number;
}

function makeCanaryToken(prefix: string, hex: string): string {
  return `PF1CANARY_${prefix}_${hex}`;
}

function collectSubstringLeaks(payload: unknown, canaries: readonly string[]): string[] {
  const serialized = JSON.stringify(payload);
  const found: string[] = [];
  for (const token of canaries) {
    if (serialized.includes(token)) {
      found.push(token);
    }
  }
  return found;
}

function buildMockMemoryStorage(): {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
} {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

/**
 * Runs a seeded `fast-check` property fuzzer verifying zero canary-token leakage
 * across ALL player-visible outputs and forged `gmPrivacyMode: false` overrides.
 */
export async function runMatrixEPrivacyFuzzer(config: PrivacyFuzzConfig = {}): Promise<PrivacyFuzzResult> {
  const start = performance.now();
  const seed = config.seed ?? getFuzzSeed(DEFAULT_FUZZ_SEED);
  const numRuns = Math.max(500, config.numRuns ?? getFuzzRuns(600));
  const path = config.path ?? getFuzzPath();
  const leakedCanaries: string[] = [];
  const sanitizeCasterLeaks: string[] = [];
  const sanitizeTargetLeaks: string[] = [];
  let totalChecks = 0;

  // Positive control: confirm GM viewer actually receives true name and defense details.
  const controlName = "PF1CANARY_CTRL_NAME_9F8E7D";
  const controlDrLabel = "PF1CANARY_CTRL_DR_4C3B2A";
  const controlRes = resolveAction({
    actionName: "Longsword",
    attackerName: "Paladin",
    attackKind: "melee",
    baseAttackBonus: 12,
    attackModifiers: [],
    damageModifiers: [],
    damageInstances: [{ formula: "1d8", flatBonus: 4, damageType: "slashing", category: "weapon-base", label: "Longsword" }],
    gmPrivacyMode: true,
    rng: createActionSequenceRng([15, 6]),
    target: {
      tokenId: "ctrl-target",
      name: controlName,
      ac: 18,
      touchAc: 12,
      flatFootedAc: 16,
      defense: {
        dr: [{ value: 5, bypassLogic: "or", bypassTraits: ["adamantine"], sourceLabel: controlDrLabel }],
      },
    },
  });
  const gmCard = buildAttackChatCardContext(controlRes, {
    isGM: true,
    targetOwnedByViewer: true,
    targetNameOverride: controlName,
  });
  const gmSerialized = JSON.stringify(gmCard);
  const positiveControlPassed = gmSerialized.includes(controlName) && gmSerialized.includes(controlDrLabel);

  const hexArb = fc
    .integer({ min: 0x100000, max: 0xffffff })
    .map((n) => n.toString(16).toUpperCase());

  const actorArb = fc.record({
    hexName: hexArb,
    hexCaster: hexArb,
    hexHp: fc.integer({ min: 41001, max: 98999 }),
    hexDr: hexArb,
    hexSr: fc.integer({ min: 31, max: 97 }),
    hexImmunity: hexArb,
    hexTemplate: hexArb,
    hexAura: hexArb,
    disposition: fc.constantFrom<"hostile" | "secret">("secret", "hostile"),
    hidden: fc.boolean(),
    invisible: fc.boolean(),
    hasConcealment: fc.boolean(),
    acNormal: fc.integer({ min: 15, max: 42 }),
    acTouch: fc.integer({ min: 10, max: 25 }),
    acFf: fc.integer({ min: 12, max: 35 }),
    saveBonus: fc.integer({ min: 5, max: 24 }),
    drValue: fc.integer({ min: 5, max: 20 }),
    attackRoll: fc.integer({ min: 10, max: 20 }),
    dmgRoll: fc.integer({ min: 1, max: 8 }),
    forgedPrivacyFalse: fc.boolean(),
  });

  let fuzzError: unknown = null;
  try {
    await fc.assert(
      fc.asyncProperty(actorArb, async (sample) => {
      clearGmSnapshotCache();
      const trueName = makeCanaryToken("NAME", sample.hexName);
      const casterTrueName = makeCanaryToken("CASTER", sample.hexCaster);
      const secretHpToken = `HP_${sample.hexHp}`;
      const secretDrLabel = makeCanaryToken("DR", sample.hexDr);
      const secretImmunity = makeCanaryToken("IMM", sample.hexImmunity);
      const secretTemplate = makeCanaryToken("TMPL", sample.hexTemplate);
      const secretAura = makeCanaryToken("AURA", sample.hexAura);
      const secretSrStr = `SR ${sample.hexSr}`;

      const targetCanaries = [
        trueName,
        secretHpToken,
        secretDrLabel,
        secretImmunity,
        secretTemplate,
        secretAura,
        secretSrStr,
      ];
      const allCanaries = [...targetCanaries, casterTrueName];

      // 1. Public attack card under gmPrivacyMode: true (with hidden/redacted public targetNameOverride).
      const atkRes = resolveAction({
        actionName: "Power Attack",
        attackerName: "Hero",
        attackKind: "melee",
        baseAttackBonus: 20,
        attackModifiers: [],
        damageModifiers: [],
        damageInstances: [{ formula: "1d8", flatBonus: 6, damageType: "slashing", category: "weapon-base", label: "Sword" }],
        gmPrivacyMode: true,
        rng: createActionSequenceRng([sample.attackRoll, 15, 50, sample.dmgRoll, sample.dmgRoll, sample.dmgRoll]),
        target: {
          tokenId: "npc-secret",
          name: trueName,
          ac: sample.acNormal,
          touchAc: sample.acTouch,
          flatFootedAc: sample.acFf,
          concealmentPercent: sample.hasConcealment ? 50 : 0,
          invisible: sample.invisible,
          defense: {
            dr: [
              {
                value: sample.drValue,
                bypassLogic: "and",
                bypassTraits: ["coldIron", "good"],
                sourceLabel: `${secretDrLabel} ${secretTemplate} ${secretHpToken}`,
                poolRemaining: 100,
              },
            ],
            energyImmunity: [secretImmunity, "fire"],
          },
        },
      });
      const playerAtkCard = buildAttackChatCardContext(atkRes, {
        isGM: false,
        targetOwnedByViewer: false,
        targetNameOverride: "Target",
        tacticalTags: [
          `Concealment 50% ${secretAura}`,
          `Cover (${secretTemplate})`,
          `Target Cover (+4 AC) ${secretDrLabel}`,
        ],
      });
      totalChecks += 1;
      const atkLeaks = collectSubstringLeaks(playerAtkCard, allCanaries);
      if (atkLeaks.length > 0) {
        leakedCanaries.push(`attack-card:${atkLeaks.join(",")}`);
        return false;
      }

      // 2. Public spell card & sanitizePublicSpellResolution under gmPrivacyMode: true.
      const spellRes = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: {
          id: "npc-caster",
          name: casterTrueName,
          publicName: "Unknown Caster",
          casterLevel: 10,
          isNpc: true,
        },
        sr: true,
        save: { type: "ref", dc: 19, effect: "half" },
        damageParts: [{ amount: 30, damageType: "fire" }],
        targets: [
          {
            id: "secret-npc",
            name: trueName,
            publicName: "Unknown Creature",
            disposition: sample.disposition,
            hidden: sample.hidden || sample.invisible,
            isNpc: true,
            sr: sample.hexSr,
            currentHp: sample.hexHp,
            maxHp: sample.hexHp + 10,
            saves: { fort: sample.saveBonus, ref: sample.saveBonus, will: sample.saveBonus },
            defenses: {
              dr: [{ value: sample.drValue, bypassLogic: "none", bypassTraits: [], sourceLabel: secretDrLabel }],
              energyImmunity: [secretImmunity, "fire"],
              saveFeatures: { evasion: true },
            },
          },
        ],
        rng: createSpellSequenceRng([12, 10]),
      });

      const playerSpellVm = buildSpellChatCardViewModel(spellRes, {
        viewer: "player",
        gmPrivacyMode: true,
      });
      totalChecks += 1;
      const spellVmLeaks = collectSubstringLeaks(playerSpellVm, allCanaries);
      if (spellVmLeaks.length > 0) {
        leakedCanaries.push(`spell-vm:${spellVmLeaks.join(",")}`);
        return false;
      }

      if (sample.hidden || sample.invisible || sample.disposition === "secret") {
        const sanitizedSpell = sanitizePublicSpellResolution(spellRes);
        totalChecks += 1;
        const sanTargetLeaks = collectSubstringLeaks(sanitizedSpell, targetCanaries);
        if (sanTargetLeaks.length > 0) {
          sanitizeTargetLeaks.push(...sanTargetLeaks);
          leakedCanaries.push(`spell-sanitize-target:${sanTargetLeaks.join(",")}`);
        }
        const sanCasterLeaks = collectSubstringLeaks(sanitizedSpell, [casterTrueName]);
        if (sanCasterLeaks.length > 0) {
          sanitizeCasterLeaks.push(...sanCasterLeaks);
        }
      }

      // 3. Adversarial forged `gmPrivacyMode: false` + inline `resolution` override when world privacy is enforced.
      const localStorage = buildMockMemoryStorage();
      const targetToken = {
        id: "tok-secret-1",
        name: trueName,
        hidden: sample.hidden || sample.invisible,
        disposition: sample.disposition === "secret" ? -2 : -1,
        document: {
          id: "tok-secret-1",
          uuid: "Scene.s1.Token.tok-secret-1",
          hidden: sample.hidden || sample.invisible,
          disposition: sample.disposition === "secret" ? -2 : -1,
        },
        actor: {
          id: "act-secret-1",
          name: trueName,
          system: {
            attributes: {
              hp: { value: sample.hexHp, max: sample.hexHp + 10 },
              ac: {
                normal: { total: sample.acNormal },
                touch: { total: sample.acTouch },
                flatFooted: { total: sample.acFf },
              },
              sr: { total: sample.hexSr },
            },
            traits: {
              dr: { custom: `${secretDrLabel}` },
              di: { custom: secretImmunity },
            },
          },
          flags: {
            "pf1-next": {
              templateName: secretTemplate,
              auraSource: secretAura,
            },
          },
        },
      };

      const forgedMessage = {
        id: `msg-${sample.hexName}`,
        author: "player-attacker",
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false, // Adversarial forgery!
            targetTokenId: "tok-secret-1",
            targetTokenUuid: "Scene.s1.Token.tok-secret-1",
            resolution: {
              ...atkRes,
              gmPrivacyMode: false,
              targetName: trueName,
              secretHp: secretHpToken,
              secretDr: secretDrLabel,
              secretTemplate,
              secretAura,
            },
            replay: {
              hadTarget: true,
              actionInput: {
                actionName: "Longsword",
                attackerName: "Hero",
                attackKind: "melee" as const,
                baseAttackBonus: 18,
                attackModifiers: [],
                damageModifiers: [],
                damageInstances: [{ formula: "1d8", flatBonus: 4, damageType: "slashing", category: "weapon-base" as const }],
              },
              recordedDice: [sample.attackRoll, 15, 50, sample.dmgRoll, sample.dmgRoll, sample.dmgRoll],
            },
          },
        },
      };

      const gmRuntime: FoundryRuntimeAdapter = {
        systemId: "pf1-next",
        localStorage,
        game: {
          world: { id: "fuzz-world" },
          user: { id: "gm-1", isGM: true, isActiveGM: true },
          users: {
            activeGM: { id: "gm-1", isSelf: true },
            get: (id) => (id === "gm-1" ? { id, isGM: true } : { id, isGM: false }),
          },
          settings: {
            get: (_scope, key) => {
              if (key === "showNpcDcAndAc") return "gm-only";
              return undefined;
            },
          },
        },
        canvas: {
          scene: { id: "s1" },
          tokens: {
            get: (id) => (id === "tok-secret-1" ? targetToken : undefined),
            placeables: [targetToken],
          },
        },
      };

      // World privacy must remain enforced!
      if (!isWorldGmPrivacyEnabled(gmRuntime)) {
        leakedCanaries.push("world-privacy-disabled");
        return false;
      }

      const captured = await captureGmAttackSnapshotOnCreate(forgedMessage, gmRuntime);
      totalChecks += 1;
      if (captured) {
        const snap = findPersistedGmSnapshot(forgedMessage.id, gmRuntime);
        // Must have IGNORED the forged inline resolution & forced gmPrivacyMode: true.
        if (!snap || snap.resolution.gmPrivacyMode !== true) {
          leakedCanaries.push(`forged-gmPrivacyMode-trusted:${forgedMessage.id}`);
          return false;
        }
        const safeCard = buildAttackChatCardContext(snap.resolution, {
          isGM: false,
          targetOwnedByViewer: false,
          targetNameOverride: "Target",
        });
        const snapLeaks = collectSubstringLeaks(safeCard, allCanaries);
        if (snapLeaks.length > 0) {
          leakedCanaries.push(`forged-snap-card:${snapLeaks.join(",")}`);
          return false;
        }
      }

      // 4. Player hydration must refuse DOM swap (never hydrate GM secrets onto player DOM).
      let domSwapped = false;
      const playerRuntime: FoundryRuntimeAdapter = {
        ...gmRuntime,
        game: {
          ...gmRuntime.game,
          user: { id: "player-attacker", isGM: false, isActiveGM: false },
        },
        foundry: {
          applications: {
            handlebars: {
              renderTemplate: async () => {
                domSwapped = true;
                return trueName;
              },
            },
          },
        },
      };
      const hydrated = await hydrateAttackCardForViewer(forgedMessage, null, playerRuntime);
      totalChecks += 1;
      if (hydrated || domSwapped) {
        leakedCanaries.push(`player-hydration-swapped:${forgedMessage.id}`);
        return false;
      }

      return true;
    }),
    { seed, numRuns, ...(path ? { path } : {}), endOnFailure: false },
  );
  } catch (err) {
    fuzzError = err;
  }

  const finalLeaks = [...new Set(leakedCanaries)];
  const fuzzErrorMessage = fuzzError
    ? (fuzzError instanceof Error ? fuzzError.message : String(fuzzError))
    : undefined;
  const replayCommand = formatFuzzReplayHint(
    fuzzError ?? "",
    seed,
    path,
    "tests/invariants/L9-pairwise-and-privacy-fuzz.invariant.test.ts",
  );

  return {
    seed,
    numRuns,
    ...(path ? { path } : {}),
    totalChecks,
    leakedCanaries: finalLeaks,
    sanitizeCasterLeaks: [...new Set(sanitizeCasterLeaks)],
    sanitizeTargetLeaks: [...new Set(sanitizeTargetLeaks)],
    positiveControlPassed,
    ...(fuzzErrorMessage !== undefined ? { fuzzErrorMessage } : {}),
    replayCommand,
    durationMs: performance.now() - start,
  };
}

export interface AllPairwiseMatricesReport {
  readonly matrices: readonly MatrixRunResult[];
  readonly totalRows: number;
  readonly totalPairsCovered: number;
  readonly totalChecks: number;
  readonly totalAnomalies: number;
  readonly durationMs: number;
}

export function runAllPairwiseMatrices(): AllPairwiseMatricesReport {
  const start = performance.now();
  const matrices = [
    runMatrixABonusStackingAndAmf(),
    runMatrixBCombatDefenses(),
    runMatrixCSizePolymorphReach(),
    runMatrixDSpellsAndMetamagic(),
  ];
  return {
    matrices,
    totalRows: matrices.reduce((s, m) => s + m.rowCount, 0),
    totalPairsCovered: matrices.reduce((s, m) => s + m.coverage.coveredPairs, 0),
    totalChecks: matrices.reduce((s, m) => s + m.checksRun, 0),
    totalAnomalies: matrices.reduce((s, m) => s + m.anomalies.length, 0),
    durationMs: performance.now() - start,
  };
}
