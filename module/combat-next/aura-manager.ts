/**
 * Pure-TypeScript PF1e-Next Spatial Canvas Aura Engine (Phase 2-3).
 *
 * Zero Foundry VTT globals. Implements exact PF1e RAW spatial aura propagation:
 * - Exact 2D and 3D PF1e `1-2-1-2` alternating 5 ft / 10 ft diagonal grid math (CRB p. 193),
 *   supporting multi-square footprints (e.g. Large 2x2 tokens) and vertical elevation.
 * - Wall / obstacle Line-of-Effect (LoE) occlusion (fixing upstream `RE-021`, `RE-022`).
 * - Built-in canonical PF1e auras (all valid `AuraRule` Rule Elements):
 *   - `Paladin Aura of Courage` (10 ft, self fear immunity, allies +4 morale vs fear)
 *   - `Paladin Aura of Resolve` (10 ft, self charm immunity, allies +4 morale vs charm)
 *   - `Paladin Aura of Justice` (10 ft, allies share Smite Evil bonuses)
 *   - `Antipaladin Aura of Cowardice` (10 ft, -4 vs fear & strips fear immunity!)
 *   - `Bardic Performance: Inspire Courage` (+N morale vs charm/fear, +N competence atk/dmg)
 *   - `Bardic Performance: Dirge of Doom` (30 ft, enemies shaken, non-escalating)
 *   - `Magic Circle against Evil` (10 ft, +2 deflection AC & +2 resistance saves vs evil)
 *   - `Antimagic Field` (10 ft, suppresses `Su`, `Sp`, `spell`, and `magic-item` bonuses
 *     and auras while preserving `Ex` abilities and `mundane` bonuses intact!)
 * - Guaranteed 100% enter/exit symmetry via pure evaluation + diff engine (`AuraManager`).
 *
 * Provenance: original_book_verified: false.
 */

import {
  SpecificityTier,
  createRuleCitation,
  type AuraRule,
  type PF1RuleElementSource,
  type RuleCitation,
} from "../engine/types";
import type { PF1ConditionId } from "./conditions-next";

/* -------------------------------------------------------------------------- */
/*  Spatial Token, Wall Blocker & Aura Types                                  */
/* -------------------------------------------------------------------------- */

export type TokenDisposition = "friendly" | "neutral" | "hostile" | "secret";

/**
 * PF1e ability/effect source category governing Antimagic Field suppression (CRB p. 241):
 * - Suppressed by AMF: `"Su"`, `"Sp"`, `"spell"`, `"magic-item"`.
 * - Unaffected by AMF: `"Ex"`, `"mundane"`.
 */
export type AuraPowerType = "Ex" | "Su" | "Sp" | "spell" | "magic-item" | "mundane";

const ANTIMAGIC_SUPPRESSED_TYPES: ReadonlySet<AuraPowerType> = new Set<AuraPowerType>([
  "Su",
  "Sp",
  "spell",
  "magic-item",
]);

export interface SpatialToken {
  readonly id: string;
  readonly name: string;
  /** Grid X coordinate (in squares, top-left square for multi-square tokens). */
  readonly x: number;
  /** Grid Y coordinate (in squares, top-left square for multi-square tokens). */
  readonly y: number;
  /** Vertical elevation in feet (defaults to `0`). */
  readonly elevationFt?: number;
  /** Foundry v14 scene level ID (tokens on distinct levels never exchange spatial auras). */
  readonly levelId?: string | null;
  /** Token footprint width in grid squares (default `1` for Medium/Small, `2` for Large). */
  readonly footprintSquares?: number;
  /** Optional non-square token footprint height in grid squares (defaults to `footprintSquares ?? 1`). */
  readonly footprintHeightSquares?: number;
  readonly disposition: TokenDisposition;
  /** Optional explicit faction/team identifier (tokens with same team are allies). */
  readonly faction?: string;
  /** True when the token is hidden/invisible to players (mechanical aura runs GM-side; UI ring hidden). */
  readonly hidden?: boolean;
  /**
   * When `disposition === "secret"`, indicates whether this hidden emitter is hostile to friendly PCs
   * (defaults to `true` for SECRET emitters unless explicitly `false`).
   */
  readonly secretHostile?: boolean;
  /** Facing angle in degrees for directional cone auras (`0` = East/+X, `90` = South/+Y). */
  readonly facingDeg?: number;
  /** Optional base immunities carried by this token before aura resolution (e.g. `["fear"]`). */
  readonly baseImmunities?: readonly string[];
  /** Optional Hit Dice for strict HD-capped auras such as Frightful Presence (`target.hitDice < maxTargetHdExclusive`). */
  readonly hitDice?: number;
  /** True when the target is deafened (blocks audible-only components). */
  readonly isDeafened?: boolean;
  /** True when the target is blinded (blocks visual-only components). */
  readonly isBlinded?: boolean;
}

export interface LineOfEffectBlocker {
  readonly id: string;
  /** Segment endpoints in grid square coordinates (token center is `x + footprint/2, y + footprint/2`). */
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** Defaults to `true`. */
  readonly blocksLineOfEffect?: boolean;
  /** Optional vertical wall bounds in feet (defaults to `-Infinity`..`+Infinity`). */
  readonly minElevationFt?: number;
  readonly maxElevationFt?: number;
}

export interface PlacedAuraOrigin {
  /** Grid X coordinate (in squares) of the placed area effect origin. */
  readonly x: number;
  /** Grid Y coordinate (in squares) of the placed area effect origin. */
  readonly y: number;
  /** Vertical elevation in feet (defaults to `0`). */
  readonly elevationFt?: number;
  /** Foundry v14 scene level ID (placed zones on distinct levels never affect tokens on other levels). */
  readonly levelId?: string | null;
  /** Disposition of the placed zone's owner (`"friendly"`, `"hostile"`, `"neutral"`, `"secret"`). */
  readonly disposition?: TokenDisposition;
  /** Optional explicit faction/team identifier for ally/enemy filtering. */
  readonly faction?: string;
  /** Facing angle in degrees for placed directional cones (`0` = East/+X, `90` = South/+Y). */
  readonly facingDeg?: number;
  /** Optional footprint width in grid squares (defaults to `1`). */
  readonly footprintSquares?: number;
  /** Optional footprint height in grid squares (defaults to `footprintSquares ?? 1`). */
  readonly footprintHeightSquares?: number;
  /** True when the placed zone is hidden/secret to players. */
  readonly hidden?: boolean;
  /** When `disposition === "secret"`, whether this hidden zone is hostile to friendly PCs. */
  readonly secretHostile?: boolean;
  /** Optional human-readable label for the placed zone origin. */
  readonly name?: string;
  /** Optional exact canvas pixel origin for Foundry wall Line-of-Effect collision checks. */
  readonly originPx?: { readonly x: number; readonly y: number };
}

export interface SpatialAuraSource {
  /** Unique instance ID for this active aura on the canvas. */
  readonly id: string;
  /** Emitter token ID (or synthetic `region:<id>` ID for stationary placed canvas zones). */
  readonly emitterTokenId: string;
  /** Optional stationary origin coordinates for a placed canvas zone/Region not attached to a token. */
  readonly originOverride?: PlacedAuraOrigin;
  /** Declarative `Aura` Rule Element backing this spatial emanation. */
  readonly rule: AuraRule;
  /** Ability/effect category (`"Su"`, `"Sp"`, `"spell"`, `"Ex"`, `"magic-item"`, `"mundane"`). */
  readonly powerType: AuraPowerType;
  /** Optional explicit numeric radius override in feet (used when `rule.radiusFt` is a formula). */
  readonly resolvedRadiusFt?: number;
  /** Optional condition IDs applied to affected tokens (e.g. `["shaken"]` for Dirge of Doom). */
  readonly appliedConditions?: readonly PF1ConditionId[];
  /** Optional condition immunities stripped from affected tokens (e.g. `["fear"]` for Aura of Cowardice). */
  readonly stripsImmunities?: readonly string[];
  /** Optional condition immunities granted ONLY to the emitter (`self`). */
  readonly selfImmunities?: readonly string[];
  /** Optional condition immunities granted to all affected targets. */
  readonly grantedImmunities?: readonly string[];
  /** When false (e.g. Dirge of Doom), fear conditions from this aura cannot escalate existing fear. */
  readonly allowFearEscalation?: boolean;
  /** Cone opening angle in degrees when `rule.shape === "cone"` (defaults to `90` per PF1e CRB). */
  readonly coneAngleDeg?: number;
  /** Optional player-visibility override for canvas hover aura rings. */
  readonly showToPlayers?: boolean;
  /** Optional strict exclusive Hit Dice ceiling (Bestiary p. 300 Frightful Presence: affects ONLY targets with `HD < maxTargetHdExclusive`). */
  readonly maxTargetHdExclusive?: number;
  /** True when the aura is mind-affecting (blocked by mind-affecting immunity). */
  readonly mindAffecting?: boolean;
  /** True when target must be able to hear the emitter (CRB p. 38 Dirge of Doom requires audible + visual). */
  readonly requiresAudible?: boolean;
  /** True when target must be able to see the emitter (CRB p. 38 Dirge of Doom requires audible + visual). */
  readonly requiresVisual?: boolean;
  /** Optional duration formula string for save-gated effects (e.g. `"5d6"` rounds for Frightful Presence). */
  readonly durationFormula?: string;
  /** Optional persistence duration in rounds once granted (e.g. `10` rounds / 1 minute for Paladin Aura of Justice). */
  readonly persistDurationRounds?: number;
  readonly active?: boolean;
}

export interface PendingAuraSave {
  readonly auraId: string;
  readonly slug: string;
  readonly label: string;
  readonly emitterTokenId: string;
  readonly saveType: "fort" | "ref" | "will";
  readonly dc: number;
  readonly immuneOnSuccessHours: number;
  readonly appliedConditions: readonly PF1ConditionId[];
  readonly durationFormula: string | null;
}

export interface SpatialAuraEvaluationOptions {
  readonly blockers?: readonly LineOfEffectBlocker[];
  /** Optional external LoE predicate (e.g. Foundry wall collision adapter). */
  readonly checkLineOfEffect?: (
    emitter: SpatialToken,
    target: SpatialToken,
    aura: SpatialAuraSource,
  ) => boolean;
  /** Optional GM-authoritative 24h per-emitter save-immunity predicate. */
  readonly isImmuneToAuraSave?: (
    targetTokenId: string,
    emitterTokenId: string,
    auraSlug: string,
  ) => boolean;
}

export interface ActiveAuraApplication {
  readonly auraId: string;
  readonly slug: string;
  readonly label: string;
  readonly emitterTokenId: string;
  readonly distanceFt: number;
  readonly powerType: AuraPowerType;
  readonly suppressesMagic: boolean;
  readonly isOrigin: boolean;
  readonly rules: readonly PF1RuleElementSource[];
  readonly appliedConditions: readonly PF1ConditionId[];
  readonly allowFearEscalation: boolean;
  readonly grantedImmunities: readonly string[];
  readonly strippedImmunities: readonly string[];
  readonly pendingSaves: readonly PendingAuraSave[];
}

export interface SuppressedAuraRecord {
  readonly auraId: string;
  readonly slug: string;
  readonly emitterTokenId: string;
  readonly reason: "emitter-in-antimagic-field" | "target-in-antimagic-field";
}

export interface BlockedAuraRecord {
  readonly auraId: string;
  readonly slug: string;
  readonly emitterTokenId: string;
  readonly blockerId: string | null;
}

export interface TokenAuraState {
  readonly tokenId: string;
  readonly activeAuras: readonly ActiveAuraApplication[];
  readonly suppressedAuras: readonly SuppressedAuraRecord[];
  readonly blockedByLineOfEffect: readonly BlockedAuraRecord[];
  readonly activeRules: readonly PF1RuleElementSource[];
  readonly appliedConditions: readonly PF1ConditionId[];
  /** Conditions applied by active auras that explicitly disallow fear escalation (e.g. Dirge of Doom). */
  readonly nonEscalatingConditions: readonly PF1ConditionId[];
  readonly grantedImmunities: readonly string[];
  readonly strippedImmunities: readonly string[];
  /** Net active immunities after combining base + aura grants minus stripped immunities (e.g. Cowardice). */
  readonly effectiveImmunities: readonly string[];
  /** Save-gated aura prompts (e.g. Fear Aura, Frightful Presence) excluding targets with active 24h immunity receipts. */
  readonly pendingSaves?: readonly PendingAuraSave[];
  readonly inAntimagicField: boolean;
  /** True when a multi-square creature partially overlaps an AMF but is NOT fully encompassed (CRB p. 241: unaffected!). */
  readonly partiallyOverlapsAntimagicField?: boolean;
}

export interface SpatialAuraEvaluation {
  readonly gridFeetPerSquare: number;
  readonly byTokenId: Readonly<Record<string, TokenAuraState>>;
  readonly antimagicTokenIds: ReadonlySet<string>;
}

export interface TokenAuraDiff {
  readonly tokenId: string;
  readonly enteredAuraIds: readonly string[];
  readonly exitedAuraIds: readonly string[];
  readonly persistedAuraIds: readonly string[];
}

/* -------------------------------------------------------------------------- */
/*  PF1e 2D/3D 1-2-1-2 Diagonal Distance Math (CRB p. 193)                    */
/* -------------------------------------------------------------------------- */

function axisSquareGap(aPos: number, aSize: number, bPos: number, bSize: number): number {
  const aEnd = aPos + aSize - 1;
  const bEnd = bPos + bSize - 1;
  if (bPos > aEnd) return bPos - aEnd;
  if (aPos > bEnd) return aPos - bEnd;
  return 0;
}

/**
 * Computes exact PF1e 2D/3D grid distance in feet using alternating `1-2-1-2`
 * (5 ft / 10 ft / 5 ft / 10 ft) diagonal movement math (CRB p. 193):
 *
 * - 2D: `max(dx, dy) + floor(min(dx, dy) / 2)` squares * `gridFeetPerSquare`
 *   - 1 diagonal square = 5 ft
 *   - 2 diagonal squares = 15 ft (outside a 10 ft aura!)
 *   - 3 diagonal squares = 20 ft
 *   - 4 diagonal squares = 30 ft
 * - 3D: sort `[dx, dy, dz]` descending into `[a, b, c]`, then
 *   `a + floor((b + c) / 2)` squares * `gridFeetPerSquare`.
 *   Reduces identically to 2D when `dz = 0`.
 */
export function measurePF1eDistanceFt(
  a: Pick<SpatialToken, "x" | "y" | "elevationFt" | "footprintSquares" | "footprintHeightSquares">,
  b: Pick<SpatialToken, "x" | "y" | "elevationFt" | "footprintSquares" | "footprintHeightSquares">,
  gridFeetPerSquare = 5,
): number {
  const stepFt = gridFeetPerSquare > 0 ? gridFeetPerSquare : 5;
  const aW = Math.max(1, Math.floor(a.footprintSquares ?? 1));
  const aH = Math.max(1, Math.floor(a.footprintHeightSquares ?? aW));
  const bW = Math.max(1, Math.floor(b.footprintSquares ?? 1));
  const bH = Math.max(1, Math.floor(b.footprintHeightSquares ?? bW));

  const dx = axisSquareGap(a.x, aW, b.x, bW);
  const dy = axisSquareGap(a.y, aH, b.y, bH);
  const dz = Math.abs((b.elevationFt ?? 0) - (a.elevationFt ?? 0)) / stepFt;

  const deltas = [dx, dy, dz].sort((u, v) => v - u);
  const aMax = deltas[0]!;
  const bMid = deltas[1]!;
  const cMin = deltas[2]!;

  const squares = aMax + Math.floor((bMid + cMin) / 2);
  return squares * stepFt;
}

/**
 * Checks whether an emanation centered on `emitter` with radius `radiusFt` fully encompasses
 * EVERY square occupied by `target` (CRB p. 241: a multi-square creature partially outside an
 * Antimagic Field is unaffected by the field).
 */
export function doesAuraFullyEncompassTarget(
  emitter: Pick<SpatialToken, "x" | "y" | "elevationFt" | "footprintSquares" | "footprintHeightSquares">,
  target: Pick<SpatialToken, "x" | "y" | "elevationFt" | "footprintSquares" | "footprintHeightSquares">,
  radiusFt: number,
  gridFeetPerSquare = 5,
): boolean {
  const tW = Math.max(1, Math.floor(target.footprintSquares ?? 1));
  const tH = Math.max(1, Math.floor(target.footprintHeightSquares ?? tW));
  if (tW === 1 && tH === 1) {
    return measurePF1eDistanceFt(emitter, target, gridFeetPerSquare) <= radiusFt;
  }
  for (let dx = 0; dx < tW; dx += 1) {
    for (let dy = 0; dy < tH; dy += 1) {
      const squareDist = measurePF1eDistanceFt(
        emitter,
        {
          x: target.x + dx,
          y: target.y + dy,
          elevationFt: target.elevationFt,
          footprintSquares: 1,
          footprintHeightSquares: 1,
        },
        gridFeetPerSquare,
      );
      if (squareDist > radiusFt) {
        return false;
      }
    }
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Line-of-Effect (LoE) Segment Occlusion                                    */
/* -------------------------------------------------------------------------- */

function tokenCenter(token: SpatialToken): { readonly x: number; readonly y: number; readonly z: number } {
  const w = Math.max(1, Math.floor(token.footprintSquares ?? 1));
  const h = Math.max(1, Math.floor(token.footprintHeightSquares ?? w));
  return {
    x: token.x + w / 2,
    y: token.y + h / 2,
    z: token.elevationFt ?? 0,
  };
}

/**
 * Tests 2D line segment intersection between `(ax, ay)-(bx, by)` and `(cx, cy)-(dx, dy)`.
 * Returns intersection parameter `t in [0, 1]` along segment AB if they intersect, or `null`.
 */
function segmentIntersectionT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;

  const denom = rX * sY - rY * sX;
  const eps = 1e-9;

  if (Math.abs(denom) < eps) {
    return null;
  }

  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;

  if (t >= -eps && t <= 1 + eps && u >= -eps && u <= 1 + eps) {
    return Math.max(0, Math.min(1, t));
  }
  return null;
}

/**
 * Returns the first blocking `LineOfEffectBlocker` intersecting the ray between
 * `emitter` and `target`, or `null` when Line of Effect is clear.
 */
export function findLineOfEffectBlocker(
  emitter: SpatialToken,
  target: SpatialToken,
  blockers: readonly LineOfEffectBlocker[],
): LineOfEffectBlocker | null {
  if (emitter.id === target.id || blockers.length === 0) {
    return null;
  }

  const p1 = tokenCenter(emitter);
  const p2 = tokenCenter(target);

  for (const wall of blockers) {
    if (wall.blocksLineOfEffect === false) continue;
    const t = segmentIntersectionT(p1.x, p1.y, p2.x, p2.y, wall.x1, wall.y1, wall.x2, wall.y2);
    if (t === null) continue;

    const zAtIntersection = p1.z + t * (p2.z - p1.z);
    const minZ = wall.minElevationFt ?? -Infinity;
    const maxZ = wall.maxElevationFt ?? Infinity;
    if (zAtIntersection >= minZ && zAtIntersection <= maxZ) {
      return wall;
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Antimagic Field Effect Suppression Filter                                 */
/* -------------------------------------------------------------------------- */

/**
 * Returns true if an ability/effect of `powerType` is suppressed inside an Antimagic Field (CRB p. 241).
 * `Su`, `Sp`, `spell`, and `magic-item` are suppressed; `Ex` and `mundane` remain 100% active.
 */
export function isSuppressedByAntimagic(powerType: AuraPowerType): boolean {
  return ANTIMAGIC_SUPPRESSED_TYPES.has(powerType);
}

/**
 * Filters a list of tagged actor effects/bonuses against Antimagic Field suppression.
 * Leaves `Ex` abilities and `mundane` bonuses intact while suppressing `Su`, `Sp`, `spell`,
 * and `magic-item` entries when `inAntimagicField` is true.
 */
export function filterEffectsForAntimagic<T extends { readonly powerType: AuraPowerType }>(
  effects: readonly T[],
  inAntimagicField: boolean,
): { readonly active: readonly T[]; readonly suppressed: readonly T[] } {
  if (!inAntimagicField) {
    return { active: [...effects], suppressed: [] };
  }
  const active: T[] = [];
  const suppressed: T[] = [];
  for (const eff of effects) {
    if (isSuppressedByAntimagic(eff.powerType)) {
      suppressed.push(eff);
    } else {
      active.push(eff);
    }
  }
  return { active, suppressed };
}

/* -------------------------------------------------------------------------- */
/*  Built-In Canonical PF1e Spatial Auras                                     */
/* -------------------------------------------------------------------------- */

const CRB = (page: number): RuleCitation => createRuleCitation("Core Rulebook", { page });
const APG = (page: number): RuleCitation => createRuleCitation("Advanced Player's Guide", { page });

export function createPaladinAuraOfCourage(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:paladin-courage:${emitterTokenId}`,
    label: "Paladin Aura of Courage",
    sourceTag: "class:paladin:aura-of-courage",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "paladin-aura-of-courage",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    citation: CRB(61),
    effects: [
      {
        predicate: ["self:is-aura-origin"],
        inlineRules: [
          {
            key: "ResistanceDR",
            id: "aura:paladin-courage:self-fear-immunity",
            label: "Aura of Courage (Immune to Fear)",
            sourceTag: "class:paladin:aura-of-courage",
            kind: "immunity",
            conditionOrTraitImmunities: ["fear"],
            citation: CRB(61),
          },
        ],
      },
      {
        predicate: [{ not: "self:is-aura-origin" }],
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:paladin-courage:ally-save",
            label: "Aura of Courage (+4 Morale vs Fear)",
            sourceTag: "class:paladin:aura-of-courage",
            selector: "all-saves",
            value: 4,
            bonusType: "morale",
            predicate: ["save:against:fear"],
            deferred: true,
            citation: CRB(61),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    selfImmunities: ["fear"],
  };
}

export function createPaladinAuraOfResolve(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:paladin-resolve:${emitterTokenId}`,
    label: "Paladin Aura of Resolve",
    sourceTag: "class:paladin:aura-of-resolve",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "paladin-aura-of-resolve",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    citation: CRB(62),
    effects: [
      {
        predicate: ["self:is-aura-origin"],
        inlineRules: [
          {
            key: "ResistanceDR",
            id: "aura:paladin-resolve:self-charm-immunity",
            label: "Aura of Resolve (Immune to Charm)",
            sourceTag: "class:paladin:aura-of-resolve",
            kind: "immunity",
            conditionOrTraitImmunities: ["charm"],
            citation: CRB(62),
          },
        ],
      },
      {
        predicate: [{ not: "self:is-aura-origin" }],
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:paladin-resolve:ally-save",
            label: "Aura of Resolve (+4 Morale vs Charm)",
            sourceTag: "class:paladin:aura-of-resolve",
            selector: "all-saves",
            value: 4,
            bonusType: "morale",
            predicate: ["save:against:charm"],
            deferred: true,
            citation: CRB(62),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    selfImmunities: ["charm"],
  };
}

export function createPaladinAuraOfJustice(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number; readonly paladinChaMod?: number; readonly paladinLevel?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const chaBonus = Math.max(0, Math.floor(options.paladinChaMod ?? 3));
  const dmgBonus = Math.max(1, Math.floor(options.paladinLevel ?? 11));
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:paladin-justice:${emitterTokenId}`,
    label: "Paladin Aura of Justice",
    sourceTag: "class:paladin:aura-of-justice",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "paladin-aura-of-justice",
    radiusFt,
    shape: "emanation",
    affects: "allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    citation: CRB(62),
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: "aura:paladin-justice:opt",
            label: "Aura of Justice (Shared Smite Evil)",
            sourceTag: "class:paladin:aura-of-justice",
            domain: "aura",
            option: "self:aura:paladin-justice:smite-evil",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(62),
          },
          ...(chaBonus > 0
            ? [
              {
                key: "FlatModifier" as const,
                id: "aura:paladin-justice:smite-atk",
                label: "Aura of Justice (Smite Attack vs Evil)",
                sourceTag: "class:paladin:aura-of-justice",
                selector: "attack",
                value: chaBonus,
                bonusType: "untyped" as const,
                predicate: ["target:smite-evil-target"],
                deferred: true,
                citation: CRB(62),
              },
              {
                key: "FlatModifier" as const,
                id: "aura:paladin-justice:smite-ac",
                label: "Aura of Justice (Smite Deflection AC vs Evil)",
                sourceTag: "class:paladin:aura-of-justice",
                selector: "ac",
                value: chaBonus,
                bonusType: "deflection" as const,
                predicate: ["target:smite-evil-target"],
                deferred: true,
                citation: CRB(62),
              },
            ]
            : []),
          {
            key: "FlatModifier",
            id: "aura:paladin-justice:smite-dmg",
            label: "Aura of Justice (Smite Damage vs Evil)",
            sourceTag: "class:paladin:aura-of-justice",
            selector: "damage",
            value: dmgBonus,
            bonusType: "untyped",
            predicate: ["target:smite-evil-target"],
            deferred: true,
            citation: CRB(62),
          },
          {
            key: "RollOption",
            id: "aura:paladin-justice:dr-bypass",
            label: "Aura of Justice (Smite Bypasses DR)",
            sourceTag: "class:paladin:aura-of-justice",
            domain: "aura",
            option: "self:aura:paladin-justice:dr-bypass",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(62),
          },
          {
            key: "RollOption",
            id: "aura:paladin-justice:double-first-hit",
            label: "Aura of Justice (2x First Hit vs Evil Outsider/Dragon/Undead)",
            sourceTag: "class:paladin:aura-of-justice",
            domain: "aura",
            option: "self:aura:paladin-justice:double-first-hit",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(62),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    persistDurationRounds: 10,
  };
}

export function createAntipaladinAuraOfCowardice(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:antipaladin-cowardice:${emitterTokenId}`,
    label: "Antipaladin Aura of Cowardice",
    sourceTag: "class:antipaladin:aura-of-cowardice",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "antipaladin-aura-of-cowardice",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    citation: APG(119),
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: "aura:antipaladin-cowardice:strip-fear-immunity",
            label: "Aura of Cowardice (Fear Immunity Stripped)",
            sourceTag: "class:antipaladin:aura-of-cowardice",
            domain: "aura",
            option: "self:aura:cowardice:fear-immunity-stripped",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: APG(119),
          },
          {
            key: "FlatModifier",
            id: "aura:antipaladin-cowardice:fear-save-penalty",
            label: "Aura of Cowardice (-4 vs Fear)",
            sourceTag: "class:antipaladin:aura-of-cowardice",
            selector: "all-saves",
            value: -4,
            bonusType: "penalty",
            predicate: ["save:against:fear"],
            deferred: true,
            citation: APG(119),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    stripsImmunities: ["fear"],
  };
}

export function createBardicInspireCourage(
  emitterTokenId: string,
  bonus = 1,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  // No max-4 clamp: Master Performer / Grand Master Performer / Banner of Ancient Kings scale to +5/+6.
  const scaledBonus = Math.max(1, Math.floor(Number.isFinite(bonus) ? bonus : 1));
  // CRB p. 37: Inspire Courage affects allies able to perceive the performance (default 60 ft perception envelope when unspecified).
  const radiusFt = options.radiusFt ?? 60;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:bard-inspire-courage:${emitterTokenId}`,
    label: `Inspire Courage (+${scaledBonus})`,
    sourceTag: "class:bard:inspire-courage",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "bard-inspire-courage",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(37),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:bard-inspire-courage:charm-fear",
            label: `Inspire Courage (+${scaledBonus} Morale vs Charm/Fear)`,
            sourceTag: "class:bard:inspire-courage",
            selector: "all-saves",
            value: scaledBonus,
            bonusType: "morale",
            predicate: [{ or: ["save:against:charm", "save:against:fear"] }],
            deferred: true,
            citation: CRB(37),
          },
          {
            key: "FlatModifier",
            id: "aura:bard-inspire-courage:atk-dmg",
            label: `Inspire Courage (+${scaledBonus} Competence Attack & Weapon Damage)`,
            sourceTag: "class:bard:inspire-courage",
            selector: ["attack", "weapon-damage"],
            value: scaledBonus,
            bonusType: "competence",
            citation: CRB(37),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
  };
}

export function createBardicDirgeOfDoom(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:bard-dirge-of-doom:${emitterTokenId}`,
    label: "Bardic Performance: Dirge of Doom",
    sourceTag: "class:bard:dirge-of-doom",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "bard-dirge-of-doom",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(38),
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: "aura:bard-dirge-of-doom:shaken",
            label: "Dirge of Doom (Shaken, Non-Escalating)",
            sourceTag: "class:bard:dirge-of-doom",
            domain: "aura",
            option: "self:aura:dirge-of-doom:shaken",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(38),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    appliedConditions: ["shaken"],
    allowFearEscalation: false,
    mindAffecting: true,
    requiresAudible: true,
    requiresVisual: true,
  };
}

export type MagicCircleAlignment = "evil" | "good" | "law" | "chaos";

const MAGIC_CIRCLE_LABELS: Readonly<Record<MagicCircleAlignment, string>> = Object.freeze({
  evil: "Magic Circle against Evil",
  good: "Magic Circle against Good",
  law: "Magic Circle against Law",
  chaos: "Magic Circle against Chaos",
});

export function createMagicCircleAgainstAlignment(
  emitterTokenId: string,
  alignment: MagicCircleAlignment,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const title = MAGIC_CIRCLE_LABELS[alignment];
  const slug = `magic-circle-against-${alignment}`;
  const sourceTag = `spell:${slug}`;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:magic-circle-${alignment}:${emitterTokenId}`,
    label: title,
    sourceTag,
    specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
    slug,
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "spell",
    citation: CRB(308),
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:magic-circle-${alignment}:opt`,
            label: title,
            sourceTag,
            domain: "aura",
            option: `self:aura:${slug}`,
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(308),
          },
          {
            key: "RollOption",
            id: `aura:magic-circle-${alignment}:suppress-mental-control`,
            label: `${title} (Suppresses Ongoing Mental Control / Possession)`,
            sourceTag,
            domain: "aura",
            option: `self:aura:${slug}:suppress-mental-control`,
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(308),
          },
          {
            key: "RollOption",
            id: `aura:magic-circle-${alignment}:hedge-summoned`,
            label: `${title} (Hedges Out Bodily Contact by Summoned ${alignment.charAt(0).toUpperCase() + alignment.slice(1)} Creatures)`,
            sourceTag,
            domain: "aura",
            option: `self:aura:${slug}:hedge-summoned-${alignment}`,
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(308),
          },
          {
            key: "FlatModifier",
            id: `aura:magic-circle-${alignment}:ac`,
            label: `${title} (+2 Deflection AC vs ${alignment.charAt(0).toUpperCase() + alignment.slice(1)})`,
            sourceTag,
            selector: "ac",
            value: 2,
            bonusType: "deflection",
            predicate: [`source:alignment:${alignment}`],
            deferred: true,
            citation: CRB(308),
          },
          {
            key: "FlatModifier",
            id: `aura:magic-circle-${alignment}:saves`,
            label: `${title} (+2 Resistance Saves vs ${alignment.charAt(0).toUpperCase() + alignment.slice(1)})`,
            sourceTag,
            selector: "all-saves",
            value: 2,
            bonusType: "resistance",
            predicate: [`source:alignment:${alignment}`],
            deferred: true,
            citation: CRB(308),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "spell",
  };
}

export function createMagicCircleAgainstEvil(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  return createMagicCircleAgainstAlignment(emitterTokenId, "evil", options);
}

export function createMagicCircleAgainstGood(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  return createMagicCircleAgainstAlignment(emitterTokenId, "good", options);
}

export function createMagicCircleAgainstLaw(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  return createMagicCircleAgainstAlignment(emitterTokenId, "law", options);
}

export function createMagicCircleAgainstChaos(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  return createMagicCircleAgainstAlignment(emitterTokenId, "chaos", options);
}

/**
 * Supernatural Fear Aura (Bestiary p. 300): Will save or become shaken/frightened/panicked;
 * targets who succeed are immune to this emitter's Fear Aura for 24 hours.
 */
export function createFearAura(
  emitterTokenId: string,
  options: {
    readonly id?: string;
    readonly radiusFt?: number;
    readonly saveDc?: number;
    readonly monsterHd?: number;
    readonly chaMod?: number;
    readonly immuneOnSuccessHours?: number;
    readonly conditionId?: PF1ConditionId;
    readonly durationFormula?: string;
    readonly label?: string;
  } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 20;
  const dc = options.saveDc !== undefined && Number.isFinite(options.saveDc)
    ? Math.floor(options.saveDc)
    : 10 + Math.floor(Math.max(1, options.monsterHd ?? 1) / 2) + Math.floor(options.chaMod ?? 0);
  const immuneHours = options.immuneOnSuccessHours ?? 24;
  const conditionId: PF1ConditionId = options.conditionId ?? "shaken";
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:fear-aura:${emitterTokenId}`,
    label: options.label ?? "Fear Aura",
    sourceTag: "umr:fear-aura",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "fear-aura",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: createRuleCitation("Bestiary", { page: 300 }),
    effects: [
      {
        save: {
          type: "will",
          dc: String(dc),
          immuneOnSuccessHours: immuneHours,
        },
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:fear-aura:opt:${emitterTokenId}`,
            label: "Inside Fear Aura",
            sourceTag: "umr:fear-aura",
            domain: "aura",
            option: "self:aura:fear-aura",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: createRuleCitation("Bestiary", { page: 300 }),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    appliedConditions: [conditionId],
    mindAffecting: true,
    durationFormula: options.durationFormula ?? "1d6",
  };
}

/**
 * Extraordinary Frightful Presence (Bestiary p. 300):
 * - `(Ex)` ability (ignores Antimagic Field!).
 * - Strict `<` Hit Dice cap: affects ONLY opponents with fewer Hit Dice than the creature.
 * - Default duration `5d6` rounds; successful Will save grants 24-hour immunity against this emitter.
 */
export function createFrightfulPresenceAura(
  emitterTokenId: string,
  options: {
    readonly id?: string;
    readonly radiusFt?: number;
    readonly monsterHd: number;
    readonly chaMod?: number;
    readonly saveDc?: number;
    readonly immuneOnSuccessHours?: number;
    readonly durationFormula?: string;
    readonly label?: string;
  },
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const monsterHd = Math.max(1, Math.floor(options.monsterHd));
  const dc = options.saveDc !== undefined && Number.isFinite(options.saveDc)
    ? Math.floor(options.saveDc)
    : 10 + Math.floor(monsterHd / 2) + Math.floor(options.chaMod ?? 0);
  const immuneHours = options.immuneOnSuccessHours ?? 24;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:frightful-presence:${emitterTokenId}`,
    label: options.label ?? "Frightful Presence",
    sourceTag: "umr:frightful-presence",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "frightful-presence",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Ex",
    citation: createRuleCitation("Bestiary", { page: 300 }),
    effects: [
      {
        save: {
          type: "will",
          dc: String(dc),
          immuneOnSuccessHours: immuneHours,
        },
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:frightful-presence:opt:${emitterTokenId}`,
            label: "Frightful Presence (Ex)",
            sourceTag: "umr:frightful-presence",
            domain: "aura",
            option: "self:aura:frightful-presence",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: createRuleCitation("Bestiary", { page: 300 }),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Ex",
    appliedConditions: ["shaken"],
    maxTargetHdExclusive: monsterHd,
    mindAffecting: true,
    durationFormula: options.durationFormula ?? "5d6",
  };
}

export function createAntimagicField(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:antimagic-field:${emitterTokenId}`,
    label: "Antimagic Field",
    sourceTag: "spell:antimagic-field",
    specificityTier: SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA,
    slug: "antimagic-field",
    radiusFt,
    shape: "emanation",
    affects: "all",
    requiresLineOfEffect: true,
    suppressesMagic: true,
    citation: CRB(241),
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: "aura:antimagic-field:active",
            label: "Inside Antimagic Field (Su/Sp/Spells/Magic Items Suppressed; Ex Intact)",
            sourceTag: "spell:antimagic-field",
            domain: "aura",
            option: "self:in-antimagic-field",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(241),
          },
        ],
      },
    ],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "spell",
  };
}

/* -------------------------------------------------------------------------- */
/*  Expanded Keyword-Audited Canonical Toggleable Auras & Placed Zones        */
/* -------------------------------------------------------------------------- */

const ACG = (page: number): RuleCitation => createRuleCitation("Advanced Class Guide", { page });
const ISWG = (page: number): RuleCitation => createRuleCitation("Inner Sea World Guide", { page });

export function createBardicInspireGreatness(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:bard-inspire-greatness:${emitterTokenId}`,
    label: "Bardic Performance: Inspire Greatness",
    sourceTag: "class:bard:inspire-greatness",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "bard-inspire-greatness",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(38),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:bard-inspire-greatness:atk",
            label: "Inspire Greatness (+2 Competence Attack)",
            sourceTag: "class:bard:inspire-greatness",
            selector: "attack",
            value: 2,
            bonusType: "competence",
            citation: CRB(38),
          },
          {
            key: "FlatModifier",
            id: "aura:bard-inspire-greatness:fort",
            label: "Inspire Greatness (+1 Competence Fortitude)",
            sourceTag: "class:bard:inspire-greatness",
            selector: "fort",
            value: 1,
            bonusType: "competence",
            citation: CRB(38),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    mindAffecting: true,
    requiresAudible: true,
    requiresVisual: true,
  };
}

export function createBardicInspireHeroics(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:bard-inspire-heroics:${emitterTokenId}`,
    label: "Bardic Performance: Inspire Heroics",
    sourceTag: "class:bard:inspire-heroics",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "bard-inspire-heroics",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(38),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:bard-inspire-heroics:saves",
            label: "Inspire Heroics (+4 Morale Saves)",
            sourceTag: "class:bard:inspire-heroics",
            selector: "all-saves",
            value: 4,
            bonusType: "morale",
            citation: CRB(38),
          },
          {
            key: "FlatModifier",
            id: "aura:bard-inspire-heroics:ac",
            label: "Inspire Heroics (+4 Dodge AC)",
            sourceTag: "class:bard:inspire-heroics",
            selector: "ac",
            value: 4,
            bonusType: "dodge",
            citation: CRB(38),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    mindAffecting: true,
    requiresAudible: true,
    requiresVisual: true,
  };
}

export function createSkaldInspiredRage(
  emitterTokenId: string,
  skaldLevel = 1,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const lvl = Math.max(1, Math.floor(Number.isFinite(skaldLevel) ? skaldLevel : 1));
  const strConBonus = lvl >= 16 ? 6 : lvl >= 8 ? 4 : 2;
  const willBonus = lvl >= 16 ? 3 : lvl >= 8 ? 2 : 1;
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:skald-inspired-rage:${emitterTokenId}`,
    label: `Inspired Rage (+${strConBonus} Str/Con, +${willBonus} Will, -1 AC)`,
    sourceTag: "class:skald:inspired-rage",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "skald-inspired-rage",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: ACG(50),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:skald-inspired-rage:str-con",
            label: `Inspired Rage (+${strConBonus} Morale Str & Con)`,
            sourceTag: "class:skald:inspired-rage",
            selector: ["str", "con"],
            value: strConBonus,
            bonusType: "morale",
            citation: ACG(50),
          },
          {
            key: "FlatModifier",
            id: "aura:skald-inspired-rage:will",
            label: `Inspired Rage (+${willBonus} Morale Will)`,
            sourceTag: "class:skald:inspired-rage",
            selector: "will",
            value: willBonus,
            bonusType: "morale",
            citation: ACG(50),
          },
          {
            key: "FlatModifier",
            id: "aura:skald-inspired-rage:ac",
            label: "Inspired Rage (-1 AC)",
            sourceTag: "class:skald:inspired-rage",
            selector: "ac",
            value: -1,
            bonusType: "penalty",
            citation: ACG(50),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    mindAffecting: true,
    requiresAudible: true,
  };
}

export function createCavalierBanner(
  emitterTokenId: string,
  classLevel = 5,
  options: { readonly id?: string; readonly radiusFt?: number; readonly greaterBanner?: boolean } = {},
): SpatialAuraSource {
  const lvl = Math.max(1, Math.floor(Number.isFinite(classLevel) ? classLevel : 5));
  const step = Math.max(0, Math.floor((lvl - 5) / 5));
  const fearBonus = 2 + step;
  const chargeAtkBonus = 1 + step;
  const radiusFt = options.radiusFt ?? 60;
  const charmBonus = options.greaterBanner ? fearBonus : 0;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:cavalier-banner:${emitterTokenId}`,
    label: `Banner (+${fearBonus} vs Fear, +${chargeAtkBonus} Charge)`,
    sourceTag: "class:cavalier:banner",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "cavalier-banner",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Ex",
    citation: APG(33),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:cavalier-banner:fear",
            label: `Banner (+${fearBonus} Morale vs Fear${charmBonus > 0 ? "/Charm" : ""})`,
            sourceTag: "class:cavalier:banner",
            selector: "all-saves",
            value: fearBonus,
            bonusType: "morale",
            predicate: charmBonus > 0
              ? [{ or: ["save:against:fear", "save:against:charm", "save:against:compulsion"] }]
              : ["save:against:fear"],
            deferred: true,
            citation: APG(33),
          },
          {
            key: "FlatModifier",
            id: "aura:cavalier-banner:charge-atk",
            label: `Banner (+${chargeAtkBonus} Morale Charge Attack)`,
            sourceTag: "class:cavalier:banner",
            selector: "attack",
            value: chargeAtkBonus,
            bonusType: "morale",
            predicate: ["action:charge"],
            deferred: true,
            citation: APG(33),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Ex",
    requiresVisual: true,
  };
}

export function createFlagbearerAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number; readonly bonus?: number } = {},
): SpatialAuraSource {
  // ISWG p. 285: +1 morale (+2 with Banner of the Ancient Kings) on attack, weapon damage, and saves vs fear/charm.
  const bonus = Math.max(1, Math.floor(Number.isFinite(options.bonus) ? Number(options.bonus) : 1));
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:feat-flagbearer:${emitterTokenId}`,
    label: `Flagbearer (+${bonus} Morale)`,
    sourceTag: "feat:flagbearer",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "flagbearer",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Ex",
    citation: ISWG(285),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:feat-flagbearer:atk-dmg",
            label: `Flagbearer (+${bonus} Morale Attack & Weapon Damage)`,
            sourceTag: "feat:flagbearer",
            selector: ["attack", "weapon-damage"],
            value: bonus,
            bonusType: "morale",
            citation: ISWG(285),
          },
          {
            key: "FlatModifier",
            id: "aura:feat-flagbearer:saves",
            label: `Flagbearer (+${bonus} Morale vs Charm/Fear)`,
            sourceTag: "feat:flagbearer",
            selector: "all-saves",
            value: bonus,
            bonusType: "morale",
            predicate: [{ or: ["save:against:charm", "save:against:fear"] }],
            deferred: true,
            citation: ISWG(285),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Ex",
    requiresVisual: true,
  };
}

export function createAntipaladinAuraOfDespair(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:antipaladin-despair:${emitterTokenId}`,
    label: "Aura of Despair (-2 Saves)",
    sourceTag: "class:antipaladin:aura-of-despair",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "antipaladin-aura-of-despair",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: APG(119),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:antipaladin-despair:saves",
            label: "Aura of Despair (-2 Saves)",
            sourceTag: "class:antipaladin:aura-of-despair",
            selector: "all-saves",
            value: -2,
            bonusType: "penalty",
            citation: APG(119),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
  };
}

export function createDestructiveAura(
  emitterTokenId: string,
  classLevel = 8,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const dmgBonus = Math.max(1, Math.floor((Number.isFinite(classLevel) ? classLevel : 8) / 2));
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:domain-destructive:${emitterTokenId}`,
    label: `Destructive Aura (+${dmgBonus} Melee Damage)`,
    sourceTag: "domain:destruction:destructive-aura",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "destructive-aura",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(43),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:domain-destructive:melee-dmg",
            label: `Destructive Aura (+${dmgBonus} Morale Melee Damage)`,
            sourceTag: "domain:destruction:destructive-aura",
            selector: "melee-damage",
            value: dmgBonus,
            bonusType: "morale",
            citation: CRB(43),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createDeflectionAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 20;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:subdomain-deflection:${emitterTokenId}`,
    label: "Deflection Aura (+2 Deflection AC/CMD)",
    sourceTag: "subdomain:defense:deflection-aura",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "deflection-aura",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: APG(89),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:subdomain-deflection:ac",
            label: "Deflection Aura (+2 Deflection AC)",
            sourceTag: "subdomain:defense:deflection-aura",
            selector: "ac",
            value: 2,
            bonusType: "deflection",
            citation: APG(89),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createAuraOfProtection(
  emitterTokenId: string,
  classLevel = 8,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const lvl = Math.max(1, Math.floor(Number.isFinite(classLevel) ? classLevel : 8));
  const deflection = 1 + Math.floor(Math.max(0, lvl - 8) / 4);
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:domain-protection:${emitterTokenId}`,
    label: `Aura of Protection (+${deflection} Deflection AC)`,
    sourceTag: "domain:protection:aura-of-protection",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "aura-of-protection",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(46),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:domain-protection:ac",
            label: `Aura of Protection (+${deflection} Deflection AC)`,
            sourceTag: "domain:protection:aura-of-protection",
            selector: "ac",
            value: deflection,
            bonusType: "deflection",
            citation: CRB(46),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createAuraOfHeroism(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:subdomain-heroism:${emitterTokenId}`,
    label: "Aura of Heroism (+2 Morale Attack/Saves/Skills)",
    sourceTag: "subdomain:heroism:aura-of-heroism",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "aura-of-heroism",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: APG(91),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:subdomain-heroism:bonuses",
            label: "Aura of Heroism (+2 Morale Attack/Saves/Skills)",
            sourceTag: "subdomain:heroism:aura-of-heroism",
            selector: ["attack", "all-saves", "all-skills"],
            value: 2,
            bonusType: "morale",
            citation: APG(91),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createAuraOfMenace(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number; readonly saveDc?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 20;
  const dc = Math.max(10, Math.floor(Number.isFinite(options.saveDc) ? Number(options.saveDc) : 15));
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:menace:${emitterTokenId}`,
    label: `Aura of Menace (Will DC ${dc})`,
    sourceTag: "aura:menace",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "aura-of-menace",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: APG(87),
    effects: [
      {
        save: { type: "will", dc: String(dc), immuneOnSuccessHours: 24 },
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:menace:penalty",
            label: "Aura of Menace (-2 Attack/AC/Saves)",
            sourceTag: "aura:menace",
            selector: ["attack", "ac", "all-saves"],
            value: -2,
            bonusType: "penalty",
            citation: APG(87),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createProtectiveWardAura(
  emitterTokenId: string,
  wizardLevel = 1,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const lvl = Math.max(1, Math.floor(Number.isFinite(wizardLevel) ? wizardLevel : 1));
  const deflection = 1 + Math.floor(lvl / 5);
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:wizard-protective-ward:${emitterTokenId}`,
    label: `Protective Ward (+${deflection} Deflection AC)`,
    sourceTag: "class:wizard:protective-ward",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "protective-ward",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(80),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:wizard-protective-ward:ac",
            label: `Protective Ward (+${deflection} Deflection AC)`,
            sourceTag: "class:wizard:protective-ward",
            selector: "ac",
            value: deflection,
            bonusType: "deflection",
            citation: CRB(80),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createDraconicMaliceAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:spell-draconic-malice:${emitterTokenId}`,
    label: "Draconic Malice (Strips Fear Immunity)",
    sourceTag: "spell:draconic-malice",
    specificityTier: SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA,
    slug: "draconic-malice",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "spell",
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: "aura:spell-draconic-malice:strip-fear-immunity",
            label: "Draconic Malice (Fear Immunity Stripped)",
            sourceTag: "spell:draconic-malice",
            domain: "aura",
            option: "self:aura:draconic-malice:fear-immunity-stripped",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "spell",
    stripsImmunities: ["fear"],
  };
}

export function createPaladinAuraOfFaith(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:paladin-faith:${emitterTokenId}`,
    label: "Paladin Aura of Faith (Good-Aligned Weapons)",
    sourceTag: "class:paladin:aura-of-faith",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "paladin-aura-of-faith",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(63),
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: "aura:paladin-faith:good-weapons",
            label: "Aura of Faith (Weapons Treated as Good-Aligned for DR)",
            sourceTag: "class:paladin:aura-of-faith",
            domain: "attack",
            option: "attack:aligned:good",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(63),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createPaladinAuraOfRighteousness(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 10;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:paladin-righteousness:${emitterTokenId}`,
    label: "Paladin Aura of Righteousness",
    sourceTag: "class:paladin:aura-of-righteousness",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "paladin-aura-of-righteousness",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    citation: CRB(63),
    effects: [
      {
        predicate: ["self:is-aura-origin"],
        inlineRules: [
          {
            key: "ResistanceDR",
            id: "aura:paladin-righteousness:self-compulsion-immunity",
            label: "Aura of Righteousness (Immune to Compulsion)",
            sourceTag: "class:paladin:aura-of-righteousness",
            kind: "immunity",
            conditionOrTraitImmunities: ["compulsion"],
            citation: CRB(63),
          },
        ],
      },
      {
        predicate: [{ not: "self:is-aura-origin" }],
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:paladin-righteousness:ally-save",
            label: "Aura of Righteousness (+4 Morale vs Compulsion)",
            sourceTag: "class:paladin:aura-of-righteousness",
            selector: "all-saves",
            value: 4,
            bonusType: "morale",
            predicate: ["save:against:compulsion"],
            deferred: true,
            citation: CRB(63),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    selfImmunities: ["compulsion"],
  };
}

export function createStenchAura(
  emitterTokenId: string,
  options: {
    readonly id?: string;
    readonly radiusFt?: number;
    readonly monsterHd?: number;
    readonly conMod?: number;
    readonly saveDc?: number;
    readonly immuneOnSuccessHours?: number;
    readonly durationFormula?: string;
  } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const dc = options.saveDc !== undefined && Number.isFinite(options.saveDc)
    ? Math.floor(options.saveDc)
    : 10 + Math.floor(Math.max(1, options.monsterHd ?? 1) / 2) + Math.floor(options.conMod ?? 0);
  const immuneHours = options.immuneOnSuccessHours ?? 24;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:umr-stench:${emitterTokenId}`,
    label: `Stench (Fort DC ${dc})`,
    sourceTag: "umr:stench",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "stench",
    radiusFt,
    shape: "emanation",
    affects: "all",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Ex",
    citation: createRuleCitation("Bestiary", { page: 304 }),
    effects: [
      {
        save: { type: "fort", dc: String(dc), immuneOnSuccessHours: immuneHours },
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:umr-stench:opt:${emitterTokenId}`,
            label: "Inside Stench Aura",
            sourceTag: "umr:stench",
            domain: "aura",
            option: "self:aura:stench",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: createRuleCitation("Bestiary", { page: 304 }),
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Ex",
    appliedConditions: ["sickened"],
    durationFormula: options.durationFormula ?? "10",
  };
}

export function createMentalStaticAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number; readonly monsterHd?: number; readonly chaMod?: number; readonly saveDc?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const dc = options.saveDc !== undefined && Number.isFinite(options.saveDc)
    ? Math.floor(options.saveDc)
    : 10 + Math.floor(Math.max(1, options.monsterHd ?? 1) / 2) + Math.floor(options.chaMod ?? 0);
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:umr-mental-static:${emitterTokenId}`,
    label: `Mental Static Aura (Concentration DC ${dc})`,
    sourceTag: "umr:mental-static-aura",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "mental-static-aura",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:umr-mental-static:opt:${emitterTokenId}`,
            label: `Mental Static Aura (Concentration DC ${dc})`,
            sourceTag: "umr:mental-static-aura",
            domain: "aura",
            option: "self:aura:mental-static",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createGreatDespairAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number; readonly monsterHd?: number; readonly chaMod?: number; readonly saveDc?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const dc = options.saveDc !== undefined && Number.isFinite(options.saveDc)
    ? Math.floor(options.saveDc)
    : 10 + Math.floor(Math.max(1, options.monsterHd ?? 1) / 2) + Math.floor(options.chaMod ?? 0);
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:ta-great-despair:${emitterTokenId}`,
    label: `Great Despair Aura (Will DC ${dc})`,
    sourceTag: "ta:great-despair-aura",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "great-despair-aura",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    effects: [
      {
        save: { type: "will", dc: String(dc), immuneOnSuccessHours: 24 },
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:ta-great-despair:opt:${emitterTokenId}`,
            label: "Inside Great Despair Aura",
            sourceTag: "ta:great-despair-aura",
            domain: "aura",
            option: "self:aura:great-despair-aura",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Su",
    appliedConditions: ["paralyzed", "shaken"],
    mindAffecting: true,
    requiresVisual: true,
    durationFormula: "1d4",
  };
}

export function createSacrilegiousAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 30;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:ta-sacrilegious:${emitterTokenId}`,
    label: "Sacrilegious Aura (Doubled Desecrate)",
    sourceTag: "ta:sacrilegious-aura",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "sacrilegious-aura",
    radiusFt,
    shape: "emanation",
    affects: "all",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Su",
    effects: [
      {
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:ta-sacrilegious:opt:${emitterTokenId}`,
            label: "Inside Sacrilegious Aura",
            sourceTag: "ta:sacrilegious-aura",
            domain: "aura",
            option: "self:aura:sacrilegious-aura",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
          },
          {
            key: "FlatModifier",
            id: `aura:ta-sacrilegious:undead:${emitterTokenId}`,
            label: "Sacrilegious Aura (+2 Profane Undead Attack/Damage/Saves)",
            sourceTag: "ta:sacrilegious-aura",
            selector: ["attack", "weapon-damage", "all-saves"],
            value: 2,
            bonusType: "profane",
            predicate: ["self:type:undead"],
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "Su" };
}

export function createPoisonSporeCloudAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number; readonly monsterHd?: number; readonly conMod?: number; readonly saveDc?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 15;
  const dc = options.saveDc !== undefined && Number.isFinite(options.saveDc)
    ? Math.floor(options.saveDc)
    : 10 + Math.floor(Math.max(1, options.monsterHd ?? 1) / 2) + Math.floor(options.conMod ?? 0);
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:ta-poison-spore-cloud:${emitterTokenId}`,
    label: `Poison Spore Cloud (Fort DC ${dc})`,
    sourceTag: "ta:poison-spore-cloud",
    specificityTier: SpecificityTier.CLASS_FEATURE,
    slug: "poison-spore-cloud",
    radiusFt,
    shape: "emanation",
    affects: "all",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "Ex",
    effects: [
      {
        save: { type: "fort", dc: String(dc), immuneOnSuccessHours: 0 },
        inlineRules: [
          {
            key: "RollOption",
            id: `aura:ta-poison-spore-cloud:opt:${emitterTokenId}`,
            label: "Inside Poison Spore Cloud",
            sourceTag: "ta:poison-spore-cloud",
            domain: "aura",
            option: "self:aura:poison-spore-cloud",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
          },
        ],
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "Ex",
    durationFormula: "10",
  };
}

export function createHolyOrUnholyAura(
  emitterTokenId: string,
  alignment: "holy" | "unholy",
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 20;
  const label = alignment === "holy" ? "Holy Aura" : "Unholy Aura";
  const slug = alignment === "holy" ? "holy-aura" : "unholy-aura";
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:spell-${slug}:${emitterTokenId}`,
    label: `${label} (+4 Deflection AC, +4 Resistance Saves)`,
    sourceTag: `spell:${slug}`,
    specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
    slug,
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "spell",
    citation: CRB(296),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: `aura:spell-${slug}:ac`,
            label: `${label} (+4 Deflection AC)`,
            sourceTag: `spell:${slug}`,
            selector: "ac",
            value: 4,
            bonusType: "deflection",
            citation: CRB(296),
          },
          {
            key: "FlatModifier",
            id: `aura:spell-${slug}:saves`,
            label: `${label} (+4 Resistance Saves)`,
            sourceTag: `spell:${slug}`,
            selector: "all-saves",
            value: 4,
            bonusType: "resistance",
            citation: CRB(296),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "spell" };
}

export function createBlessAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 50;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:spell-bless:${emitterTokenId}`,
    label: "Bless (+1 Morale Attack & Saves vs Fear)",
    sourceTag: "spell:bless",
    specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
    slug: "bless",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "spell",
    citation: CRB(249),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:spell-bless:atk",
            label: "Bless (+1 Morale Attack)",
            sourceTag: "spell:bless",
            selector: "attack",
            value: 1,
            bonusType: "morale",
            citation: CRB(249),
          },
          {
            key: "FlatModifier",
            id: "aura:spell-bless:fear",
            label: "Bless (+1 Morale Saves vs Fear)",
            sourceTag: "spell:bless",
            selector: "all-saves",
            value: 1,
            bonusType: "morale",
            predicate: ["save:against:fear"],
            deferred: true,
            citation: CRB(249),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "spell" };
}

export function createPrayerAura(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 40;
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:spell-prayer:${emitterTokenId}`,
    label: "Prayer (+1 Luck Attack/Damage/Saves/Skills)",
    sourceTag: "spell:prayer",
    specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
    slug: "prayer",
    radiusFt,
    shape: "emanation",
    affects: "self-and-allies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "spell",
    citation: CRB(325),
    effects: [
      {
        inlineRules: [
          {
            key: "FlatModifier",
            id: "aura:spell-prayer:allies",
            label: "Prayer (+1 Luck)",
            sourceTag: "spell:prayer",
            selector: ["attack", "weapon-damage", "all-saves", "all-skills"],
            value: 1,
            bonusType: "luck",
            citation: CRB(325),
          },
        ],
      },
    ],
  };
  return { id: rule.id!, emitterTokenId, rule, powerType: "spell" };
}

export function createAuraOfDoom(
  emitterTokenId: string,
  options: { readonly id?: string; readonly radiusFt?: number; readonly saveDc?: number } = {},
): SpatialAuraSource {
  const radiusFt = options.radiusFt ?? 20;
  const dc = Math.max(10, Math.floor(Number.isFinite(options.saveDc) ? Number(options.saveDc) : 16));
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:spell-aura-of-doom:${emitterTokenId}`,
    label: `Aura of Doom (Will DC ${dc})`,
    sourceTag: "spell:aura-of-doom",
    specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
    slug: "aura-of-doom",
    radiusFt,
    shape: "emanation",
    affects: "enemies",
    requiresLineOfEffect: true,
    suppressesMagic: false,
    powerType: "spell",
    effects: [
      {
        save: { type: "will", dc: String(dc), immuneOnSuccessHours: 0 },
      },
    ],
  };
  return {
    id: rule.id!,
    emitterTokenId,
    rule,
    powerType: "spell",
    appliedConditions: ["shaken"],
    allowFearEscalation: false,
    mindAffecting: true,
  };
}

export type PlacedZonePresetId =
  | "guarded-hearth"
  | "consecrate"
  | "desecrate"
  | "silence"
  | "fog-cloud"
  | "obscuring-mist"
  | "stinking-cloud"
  | "deeper-darkness"
  | "web"
  | "black-tentacles"
  | "entangle"
  | "cloudkill"
  | "demoralize-zone";

export const PLACED_ZONE_PRESET_IDS: readonly PlacedZonePresetId[] = Object.freeze([
  "guarded-hearth",
  "consecrate",
  "desecrate",
  "silence",
  "fog-cloud",
  "obscuring-mist",
  "stinking-cloud",
  "deeper-darkness",
  "web",
  "black-tentacles",
  "entangle",
  "cloudkill",
  "demoralize-zone",
]);

/**
 * Builds a canonical stationary placed canvas zone from a preset ID discovered by keyword audit
 * (`guarded-hearth`, `consecrate`, `desecrate`, `silence`, `fog-cloud`, `obscuring-mist`,
 * `stinking-cloud`, `deeper-darkness`, `demoralize-zone`).
 */
export function createPlacedZoneAuraFromPreset(
  presetId: PlacedZonePresetId,
  options: {
    readonly regionId: string;
    readonly origin: PlacedAuraOrigin;
    readonly radiusFt?: number;
    readonly wisMod?: number;
    readonly saveDc?: number;
    readonly active?: boolean;
  },
): SpatialAuraSource {
  switch (presetId) {
    case "guarded-hearth": {
      const bonus = Math.max(1, Math.floor(Number.isFinite(options.wisMod) ? Number(options.wisMod) : 3));
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "guarded-hearth",
        label: `Guarded Hearth (+${bonus} Competence Attack/Saves)`,
        origin: { disposition: "friendly", ...options.origin },
        radiusFt: options.radiusFt ?? 20,
        affects: "self-and-allies",
        powerType: "Su",
        active: options.active,
        inlineRules: [
          {
            key: "FlatModifier",
            id: `placed:guarded-hearth:${options.regionId}`,
            label: `Guarded Hearth (+${bonus} Competence Attack & Saves)`,
            sourceTag: "domain:community:guarded-hearth",
            selector: ["attack", "all-saves"],
            value: bonus,
            bonusType: "competence",
            citation: CRB(42),
          },
        ],
      });
    }
    case "consecrate":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "consecrate",
        label: "Consecrate (20-ft. Sacred Zone)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        inlineRules: [
          {
            key: "FlatModifier",
            id: `placed:consecrate:undead:${options.regionId}`,
            label: "Consecrate (-1 Undead Attack/Damage/Saves)",
            sourceTag: "spell:consecrate",
            selector: ["attack", "weapon-damage", "all-saves"],
            value: -1,
            bonusType: "penalty",
            predicate: ["self:type:undead"],
            citation: CRB(258),
          },
        ],
      });
    case "desecrate":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "desecrate",
        label: "Desecrate (20-ft. Profane Zone)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        inlineRules: [
          {
            key: "FlatModifier",
            id: `placed:desecrate:undead:${options.regionId}`,
            label: "Desecrate (+1 Profane Undead Attack/Damage/Saves)",
            sourceTag: "spell:desecrate",
            selector: ["attack", "weapon-damage", "all-saves"],
            value: 1,
            bonusType: "profane",
            predicate: ["self:type:undead"],
            citation: CRB(266),
          },
        ],
      });
    case "silence":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "silence",
        label: "Silence (20-ft. Sound-Suppressing Zone)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        appliedConditions: ["deafened"],
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:silence:opt:${options.regionId}`,
            label: "Inside Silence Zone",
            sourceTag: "spell:silence",
            domain: "aura",
            option: "self:zone:silenced",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(343),
          },
        ],
      });
    case "fog-cloud":
    case "obscuring-mist":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: presetId,
        label: presetId === "fog-cloud" ? "Fog Cloud (20-ft. Concealment)" : "Obscuring Mist (20-ft. Concealment)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:${presetId}:opt:${options.regionId}`,
            label: "Inside Fog Concealment",
            sourceTag: `spell:${presetId}`,
            domain: "aura",
            option: "self:zone:fog-concealment",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(285),
          },
        ],
      });
    case "stinking-cloud":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "stinking-cloud",
        label: "Stinking Cloud (20-ft. Nauseating Fog)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        appliedConditions: ["nauseated"],
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:stinking-cloud:opt:${options.regionId}`,
            label: "Inside Stinking Cloud",
            sourceTag: "spell:stinking-cloud",
            domain: "aura",
            option: "self:zone:fog-concealment",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(349),
          },
        ],
      });
    case "deeper-darkness":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "deeper-darkness",
        label: "Deeper Darkness (60-ft. Supernatural Darkness)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 60,
        affects: "all",
        powerType: "spell",
        active: options.active,
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:deeper-darkness:opt:${options.regionId}`,
            label: "Inside Deeper Darkness",
            sourceTag: "spell:deeper-darkness",
            domain: "aura",
            option: "self:zone:deeper-darkness",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(265),
          },
        ],
      });
    case "web":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "web",
        label: "Web (20-ft. Entangling Spread)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        appliedConditions: ["entangled"],
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:web:opt:${options.regionId}`,
            label: "Inside Web Zone",
            sourceTag: "spell:web",
            domain: "aura",
            option: "self:zone:web-entangled",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(368),
          },
        ],
      });
    case "black-tentacles":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "black-tentacles",
        label: "Black Tentacles (20-ft. Grappling Spread)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        appliedConditions: ["grappled"],
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:black-tentacles:opt:${options.regionId}`,
            label: "Inside Black Tentacles Zone",
            sourceTag: "spell:black-tentacles",
            domain: "aura",
            option: "self:zone:black-tentacles-grapple",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(248),
          },
        ],
      });
    case "entangle":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "entangle",
        label: "Entangle (40-ft. Entangling Spread)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 40,
        affects: "all",
        powerType: "spell",
        active: options.active,
        appliedConditions: ["entangled"],
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:entangle:opt:${options.regionId}`,
            label: "Inside Entangle Zone",
            sourceTag: "spell:entangle",
            domain: "aura",
            option: "self:zone:entangled",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(278),
          },
        ],
      });
    case "cloudkill":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "cloudkill",
        label: "Cloudkill (20-ft. Poisonous Fog)",
        origin: options.origin,
        radiusFt: options.radiusFt ?? 20,
        affects: "all",
        powerType: "spell",
        active: options.active,
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:cloudkill:poison:${options.regionId}`,
            label: "Inside Cloudkill Zone",
            sourceTag: "spell:cloudkill",
            domain: "aura",
            option: "self:zone:cloudkill-poison",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(256),
          },
          {
            key: "RollOption",
            id: `placed:cloudkill:concealment:${options.regionId}`,
            label: "Inside Cloudkill Fog Concealment",
            sourceTag: "spell:cloudkill",
            domain: "aura",
            option: "self:zone:fog-concealment",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
            citation: CRB(256),
          },
        ],
      });
    case "demoralize-zone":
      return createPlacedCanvasAura({
        regionId: options.regionId,
        slug: "demoralize-zone",
        label: "Demoralize Zone (Shaken, Non-Escalating)",
        origin: { disposition: "friendly", ...options.origin },
        radiusFt: options.radiusFt ?? 30,
        affects: "enemies",
        powerType: "Ex",
        active: options.active,
        appliedConditions: ["shaken"],
        allowFearEscalation: false,
        mindAffecting: true,
        requiresAudible: true,
        requiresVisual: true,
        inlineRules: [
          {
            key: "RollOption",
            id: `placed:demoralize-zone:opt:${options.regionId}`,
            label: "Inside Demoralize Zone",
            sourceTag: "placed-aura:demoralize-zone",
            domain: "aura",
            option: "self:zone:demoralize",
            toggleable: false,
            defaultValue: true,
            placement: "hidden",
          },
        ],
      });
  }
}

/**
 * Creates a stationary placed canvas aura/effect zone (e.g., placed area demoralize/fear zone,
 * consecrated ground, fog/debuff zone, or custom `AuraRule` placed at grid coordinates without
 * requiring an emitter token).
 */
export function createPlacedCanvasAura(options: {
  readonly id?: string;
  readonly regionId: string;
  readonly slug: string;
  readonly label: string;
  readonly origin: PlacedAuraOrigin;
  readonly radiusFt: number;
  readonly shape?: "emanation" | "cone";
  readonly affects?: AuraRule["affects"];
  readonly requiresLineOfEffect?: boolean;
  readonly suppressesMagic?: boolean;
  readonly powerType?: AuraPowerType;
  readonly inlineRules?: readonly PF1RuleElementSource[];
  readonly appliedConditions?: readonly PF1ConditionId[];
  readonly stripsImmunities?: readonly string[];
  readonly grantedImmunities?: readonly string[];
  readonly allowFearEscalation?: boolean;
  readonly mindAffecting?: boolean;
  readonly requiresAudible?: boolean;
  readonly requiresVisual?: boolean;
  readonly maxTargetHdExclusive?: number;
  readonly coneAngleDeg?: number;
  readonly showToPlayers?: boolean;
  readonly visual?: AuraRule["visual"];
  readonly active?: boolean;
  readonly sourceTag?: string;
}): SpatialAuraSource {
  const emitterTokenId = `region:${options.regionId}`;
  const slug = options.slug.trim().toLowerCase();
  const radiusFt = Math.max(5, Math.floor(Number.isFinite(options.radiusFt) ? options.radiusFt : 10));
  const powerType: AuraPowerType = options.powerType ?? (options.suppressesMagic ? "spell" : "Su");
  const rule: AuraRule = {
    key: "Aura",
    id: options.id ?? `aura:placed:${slug}:${options.regionId}`,
    label: options.label,
    sourceTag: options.sourceTag ?? `placed-aura:${slug}`,
    specificityTier: options.suppressesMagic
      ? SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA
      : SpecificityTier.CLASS_FEATURE,
    slug,
    radiusFt,
    shape: options.shape ?? "emanation",
    affects: options.affects ?? "all",
    requiresLineOfEffect: options.requiresLineOfEffect ?? true,
    suppressesMagic: options.suppressesMagic ?? false,
    powerType,
    ...(options.visual !== undefined ? { visual: options.visual } : {}),
    effects: options.inlineRules && options.inlineRules.length > 0
      ? [{ inlineRules: [...options.inlineRules] }]
      : [],
  };

  return {
    id: rule.id!,
    emitterTokenId,
    originOverride: {
      ...options.origin,
      disposition: options.origin.disposition ?? "neutral",
      name: options.origin.name ?? options.label,
    },
    rule,
    powerType,
    resolvedRadiusFt: radiusFt,
    ...(options.appliedConditions !== undefined ? { appliedConditions: options.appliedConditions } : {}),
    ...(options.stripsImmunities !== undefined ? { stripsImmunities: options.stripsImmunities } : {}),
    ...(options.grantedImmunities !== undefined ? { grantedImmunities: options.grantedImmunities } : {}),
    ...(options.allowFearEscalation !== undefined ? { allowFearEscalation: options.allowFearEscalation } : {}),
    ...(options.mindAffecting !== undefined ? { mindAffecting: options.mindAffecting } : {}),
    ...(options.requiresAudible !== undefined ? { requiresAudible: options.requiresAudible } : {}),
    ...(options.requiresVisual !== undefined ? { requiresVisual: options.requiresVisual } : {}),
    ...(options.maxTargetHdExclusive !== undefined ? { maxTargetHdExclusive: options.maxTargetHdExclusive } : {}),
    ...(options.coneAngleDeg !== undefined ? { coneAngleDeg: options.coneAngleDeg } : {}),
    ...(options.showToPlayers !== undefined ? { showToPlayers: options.showToPlayers } : {}),
    ...(options.active !== undefined ? { active: options.active } : {}),
  };
}

/**
 * Reference templates of all 8 canonical PF1e spatial auras (useful for schema validation & UI catalogs).
 */
export const CANONICAL_AURA_TEMPLATES: readonly AuraRule[] = Object.freeze([
  createPaladinAuraOfCourage("template").rule,
  createPaladinAuraOfResolve("template").rule,
  createPaladinAuraOfJustice("template").rule,
  createAntipaladinAuraOfCowardice("template").rule,
  createBardicInspireCourage("template", 1).rule,
  createBardicDirgeOfDoom("template").rule,
  createMagicCircleAgainstEvil("template").rule,
  createAntimagicField("template").rule,
]);

/* -------------------------------------------------------------------------- */
/*  Core Spatial Aura Evaluator                                               */
/* -------------------------------------------------------------------------- */

function areAllies(emitter: SpatialToken, target: SpatialToken): boolean {
  if (emitter.id === target.id) return true;
  if (emitter.faction && target.faction) {
    return emitter.faction === target.faction;
  }
  if (emitter.disposition === "secret" || target.disposition === "secret") return false;
  if (emitter.disposition === "neutral" || target.disposition === "neutral") return false;
  return emitter.disposition === target.disposition;
}

function areEnemies(emitter: SpatialToken, target: SpatialToken): boolean {
  if (emitter.id === target.id) return false;
  if (emitter.faction && target.faction) {
    return emitter.faction !== target.faction;
  }
  // Hidden / SECRET (-2) targets (e.g. secret traps) are excluded from friendly emitters' auras,
  // but SECRET (-2) hostile emitters (e.g. GM-hidden Antipaladin or Pit Fiend) still project hostile auras onto friendly PCs!
  if (target.disposition === "secret" || target.disposition === "neutral") return false;
  if (emitter.disposition === "secret") {
    return emitter.secretHostile !== false && target.disposition === "friendly";
  }
  if (emitter.disposition === "neutral") return false;
  return emitter.disposition !== target.disposition;
}

function auraAffectsTarget(
  affects: AuraRule["affects"],
  emitter: SpatialToken,
  target: SpatialToken,
): boolean {
  const isSelf = emitter.id === target.id;
  switch (affects) {
    case "all":
      return true;
    case "self-and-allies":
      return isSelf || areAllies(emitter, target);
    case "allies":
      return !isSelf && areAllies(emitter, target);
    case "enemies":
      return !isSelf && areEnemies(emitter, target);
  }
}

function normalizeLevelId(levelId: string | null | undefined): string | null {
  if (typeof levelId !== "string") return null;
  const trimmed = levelId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function areTokensOnSameLevel(a: Pick<SpatialToken, "levelId">, b: Pick<SpatialToken, "levelId">): boolean {
  return normalizeLevelId(a.levelId) === normalizeLevelId(b.levelId);
}

export function isTargetInsideAuraCone(
  emitter: SpatialToken,
  target: SpatialToken,
  coneAngleDeg = 90,
): boolean {
  if (emitter.id === target.id) return true;
  const p1 = tokenCenter(emitter);
  const p2 = tokenCenter(target);
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return true;
  const targetAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const facingDeg = Number.isFinite(emitter.facingDeg) ? Number(emitter.facingDeg) : 0;
  const delta = Math.abs((((targetAngleDeg - facingDeg) % 360) + 540) % 360 - 180);
  const halfAngle = Math.max(1, Number.isFinite(coneAngleDeg) ? coneAngleDeg : 90) / 2;
  return delta <= halfAngle + 1e-6;
}

function resolveAuraRadiusFt(aura: SpatialAuraSource): number {
  if (aura.resolvedRadiusFt !== undefined && Number.isFinite(aura.resolvedRadiusFt)) {
    return Math.max(0, aura.resolvedRadiusFt);
  }
  if (typeof aura.rule.radiusFt === "number" && Number.isFinite(aura.rule.radiusFt)) {
    return Math.max(0, aura.rule.radiusFt);
  }
  const parsed = Number(aura.rule.radiusFt);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function collectRulesForTarget(aura: SpatialAuraSource, isOrigin: boolean): readonly PF1RuleElementSource[] {
  const rules: PF1RuleElementSource[] = [];
  for (const eff of aura.rule.effects) {
    if (!eff.inlineRules || eff.inlineRules.length === 0) continue;

    // Evaluate simple origin-scoped predicates cleanly so self-only vs ally-only aura clauses never leak
    let predicateMatches = true;
    if (eff.predicate && eff.predicate.length > 0) {
      for (const stmt of eff.predicate) {
        if (stmt === "self:is-aura-origin") {
          if (!isOrigin) predicateMatches = false;
        } else if (typeof stmt === "object" && "not" in stmt && stmt.not === "self:is-aura-origin") {
          if (isOrigin) predicateMatches = false;
        }
      }
    }

    if (predicateMatches) {
      for (const r of eff.inlineRules) {
        rules.push(r);
      }
    }
  }
  return rules;
}

function collectPendingSavesForTarget(
  aura: SpatialAuraSource,
  isOrigin: boolean,
): readonly PendingAuraSave[] {
  const saves: PendingAuraSave[] = [];
  for (const eff of aura.rule.effects) {
    if (!eff.save) continue;
    let predicateMatches = true;
    if (eff.predicate && eff.predicate.length > 0) {
      for (const stmt of eff.predicate) {
        if (stmt === "self:is-aura-origin") {
          if (!isOrigin) predicateMatches = false;
        } else if (typeof stmt === "object" && "not" in stmt && stmt.not === "self:is-aura-origin") {
          if (isOrigin) predicateMatches = false;
        }
      }
    }
    if (!predicateMatches) continue;
    const numericDc = typeof eff.save.dc === "number"
      ? Math.floor(eff.save.dc)
      : Math.floor(Number(eff.save.dc));
    if (!Number.isFinite(numericDc)) continue;
    saves.push(Object.freeze({
      auraId: aura.id,
      slug: aura.rule.slug,
      label: aura.rule.label ?? aura.rule.slug,
      emitterTokenId: aura.emitterTokenId,
      saveType: eff.save.type,
      dc: numericDc,
      immuneOnSuccessHours: eff.save.immuneOnSuccessHours ?? 24,
      appliedConditions: Object.freeze(aura.appliedConditions ? [...aura.appliedConditions] : []),
      durationFormula: aura.durationFormula ?? null,
    }));
  }
  return Object.freeze(saves);
}

/**
 * Evaluates all active spatial auras across all canvas tokens with exact PF1e 1-2-1-2
 * 2D/3D diagonal distance, Line-of-Effect blocker occlusion, disposition filtering, and
 * two-pass Antimagic Field suppression (`Su`/`Sp`/`spell`/`magic-item` suppressed, `Ex`/`mundane` kept).
 */
export function evaluateSpatialAuras(
  tokens: readonly SpatialToken[],
  auras: readonly SpatialAuraSource[],
  gridFeetPerSquare = 5,
  options: SpatialAuraEvaluationOptions = {},
): SpatialAuraEvaluation {
  const tokenById = new Map<string, SpatialToken>();
  for (const token of tokens) {
    tokenById.set(token.id, token);
  }

  const blockers = options.blockers ?? [];
  const activeSources = auras.filter((a) => a.active !== false && !a.rule.ignored);

  const resolveEmitterToken = (aura: SpatialAuraSource): SpatialToken | null => {
    const direct = tokenById.get(aura.emitterTokenId);
    if (direct) return direct;
    const ov = aura.originOverride;
    if (!ov) return null;
    return {
      id: aura.emitterTokenId,
      name: ov.name ?? aura.rule.label ?? aura.rule.slug,
      x: ov.x,
      y: ov.y,
      elevationFt: ov.elevationFt ?? 0,
      levelId: ov.levelId ?? null,
      footprintSquares: ov.footprintSquares ?? 1,
      footprintHeightSquares: ov.footprintHeightSquares ?? ov.footprintSquares ?? 1,
      disposition: ov.disposition ?? "neutral",
      ...(ov.faction !== undefined ? { faction: ov.faction } : {}),
      ...(ov.hidden !== undefined ? { hidden: ov.hidden } : {}),
      ...(ov.secretHostile !== undefined ? { secretHostile: ov.secretHostile } : {}),
      ...(ov.facingDeg !== undefined ? { facingDeg: ov.facingDeg } : {}),
    };
  };

  const hasClearLoE = (
    emitter: SpatialToken,
    target: SpatialToken,
    aura: SpatialAuraSource,
  ): { readonly clear: boolean; readonly blockerId: string | null } => {
    if (aura.rule.requiresLineOfEffect === false || emitter.id === target.id) {
      return { clear: true, blockerId: null };
    }
    if (options.checkLineOfEffect && !options.checkLineOfEffect(emitter, target, aura)) {
      return { clear: false, blockerId: "custom-loe-check" };
    }
    const wall = findLineOfEffectBlocker(emitter, target, blockers);
    if (wall) {
      return { clear: false, blockerId: wall.id };
    }
    return { clear: true, blockerId: null };
  };

  // Pass 1: Identify all tokens covered by an active Antimagic Field (`suppressesMagic === true`)
  const compareAuraSources = (a: SpatialAuraSource, b: SpatialAuraSource): number =>
    a.id.localeCompare(b.id)
    || a.emitterTokenId.localeCompare(b.emitterTokenId)
    || a.rule.slug.localeCompare(b.rule.slug);

  const antimagicTokenIds = new Set<string>();
  const partialAmfTokenIds = new Set<string>();
  const activeAmfFields: Array<{ readonly emitter: SpatialToken; readonly radiusFt: number; readonly amf: SpatialAuraSource }> = [];
  const amfSources = activeSources.filter((a) => a.rule.suppressesMagic === true).sort(compareAuraSources);
  const nonAmfSources = activeSources.filter((a) => a.rule.suppressesMagic !== true).sort(compareAuraSources);

  interface MutableTokenBucket {
    readonly activeAuras: ActiveAuraApplication[];
    readonly suppressedAuras: SuppressedAuraRecord[];
    readonly blockedByLineOfEffect: BlockedAuraRecord[];
  }
  const buckets = new Map<string, MutableTokenBucket>();
  for (const token of tokens) {
    buckets.set(token.id, {
      activeAuras: [],
      suppressedAuras: [],
      blockedByLineOfEffect: [],
    });
  }

  for (const amf of amfSources) {
    const emitter = resolveEmitterToken(amf);
    if (!emitter) continue;
    const radiusFt = resolveAuraRadiusFt(amf);
    if (radiusFt <= 0) continue;
    activeAmfFields.push({ emitter, radiusFt, amf });

    for (const target of tokens) {
      if (!areTokensOnSameLevel(emitter, target)) continue;
      if (!auraAffectsTarget(amf.rule.affects, emitter, target)) continue;
      const distanceFt = measurePF1eDistanceFt(emitter, target, gridFeetPerSquare);
      if (distanceFt > radiusFt) continue;
      if (amf.rule.shape === "cone" && !isTargetInsideAuraCone(emitter, target, amf.coneAngleDeg ?? 90)) continue;

      const loe = hasClearLoE(emitter, target, amf);
      const bucket = buckets.get(target.id)!;
      if (!loe.clear) {
        bucket.blockedByLineOfEffect.push({
          auraId: amf.id,
          slug: amf.rule.slug,
          emitterTokenId: emitter.id,
          blockerId: loe.blockerId,
        });
        continue;
      }

      const isOrigin = emitter.id === target.id;
      // CRB p. 241: If a multi-square creature is larger than or extends outside the AMF barrier, it is unaffected.
      if (!isOrigin && !doesAuraFullyEncompassTarget(emitter, target, radiusFt, gridFeetPerSquare)) {
        partialAmfTokenIds.add(target.id);
        continue;
      }

      antimagicTokenIds.add(target.id);
      bucket.activeAuras.push({
        auraId: amf.id,
        slug: amf.rule.slug,
        label: amf.rule.label ?? amf.rule.slug,
        emitterTokenId: emitter.id,
        distanceFt,
        powerType: amf.powerType,
        suppressesMagic: true,
        isOrigin,
        rules: collectRulesForTarget(amf, isOrigin),
        appliedConditions: amf.appliedConditions ? [...amf.appliedConditions] : [],
        allowFearEscalation: amf.allowFearEscalation !== false,
        grantedImmunities: [
          ...(isOrigin ? (amf.selfImmunities ?? []) : []),
          ...(amf.grantedImmunities ?? []),
        ],
        strippedImmunities: amf.stripsImmunities ? [...amf.stripsImmunities] : [],
        pendingSaves: collectPendingSavesForTarget(amf, isOrigin),
      });
    }
  }

  // Pass 2: Evaluate all non-AMF auras (suppressing magical auras inside AMF while leaving Ex/mundane intact)
  for (const aura of nonAmfSources) {
    const emitter = resolveEmitterToken(aura);
    if (!emitter) continue;
    const radiusFt = resolveAuraRadiusFt(aura);
    if (radiusFt <= 0) continue;

    const magical = isSuppressedByAntimagic(aura.powerType);
    const emitterInAmf = antimagicTokenIds.has(emitter.id)
      || (!tokenById.has(emitter.id) && activeAmfFields.some(({ emitter: amfEmitter, radiusFt: amfRadius, amf }) => (
        areTokensOnSameLevel(amfEmitter, emitter)
        && auraAffectsTarget(amf.rule.affects, amfEmitter, emitter)
        && measurePF1eDistanceFt(amfEmitter, emitter, gridFeetPerSquare) <= amfRadius
        && (amf.rule.shape !== "cone" || isTargetInsideAuraCone(amfEmitter, emitter, amf.coneAngleDeg ?? 90))
        && doesAuraFullyEncompassTarget(amfEmitter, emitter, amfRadius, gridFeetPerSquare)
        && hasClearLoE(amfEmitter, emitter, amf).clear
      )));

    for (const target of tokens) {
      if (!areTokensOnSameLevel(emitter, target)) continue;
      if (!auraAffectsTarget(aura.rule.affects, emitter, target)) continue;
      const distanceFt = measurePF1eDistanceFt(emitter, target, gridFeetPerSquare);
      if (distanceFt > radiusFt) continue;
      if (aura.rule.shape === "cone" && !isTargetInsideAuraCone(emitter, target, aura.coneAngleDeg ?? 90)) continue;

      // Strict exclusive HD cap (e.g. Frightful Presence: affects ONLY targets with fewer HD than monster)
      if (
        aura.maxTargetHdExclusive !== undefined
        && target.hitDice !== undefined
        && Number.isFinite(target.hitDice)
        && target.hitDice >= aura.maxTargetHdExclusive
      ) {
        continue;
      }

      // Sensory gates (e.g. Dirge of Doom requires audible + visual perception per CRB p. 38)
      if (aura.requiresAudible && target.isDeafened) {
        continue;
      }
      if (aura.requiresVisual && target.isBlinded) {
        continue;
      }

      // GM-authoritative 24h per-emitter save immunity receipt check
      const isSaveImmune = options.isImmuneToAuraSave?.(target.id, emitter.id, aura.rule.slug) ?? false;
      const hasSaveEffects = aura.rule.effects.some((eff) => Boolean(eff.save));
      if (isSaveImmune && hasSaveEffects) {
        continue;
      }

      const loe = hasClearLoE(emitter, target, aura);
      const bucket = buckets.get(target.id)!;
      if (!loe.clear) {
        bucket.blockedByLineOfEffect.push({
          auraId: aura.id,
          slug: aura.rule.slug,
          emitterTokenId: emitter.id,
          blockerId: loe.blockerId,
        });
        continue;
      }

      if (magical && emitterInAmf) {
        bucket.suppressedAuras.push({
          auraId: aura.id,
          slug: aura.rule.slug,
          emitterTokenId: emitter.id,
          reason: "emitter-in-antimagic-field",
        });
        continue;
      }

      if (magical && antimagicTokenIds.has(target.id)) {
        bucket.suppressedAuras.push({
          auraId: aura.id,
          slug: aura.rule.slug,
          emitterTokenId: emitter.id,
          reason: "target-in-antimagic-field",
        });
        continue;
      }

      const isOrigin = emitter.id === target.id;
      const pendingSaves = collectPendingSavesForTarget(aura, isOrigin);
      // Save-gated auras prompt a save first rather than auto-applying conditions unconditionally
      const immediateConditions = pendingSaves.length > 0
        ? []
        : (aura.appliedConditions ? [...aura.appliedConditions] : []);

      bucket.activeAuras.push({
        auraId: aura.id,
        slug: aura.rule.slug,
        label: aura.rule.label ?? aura.rule.slug,
        emitterTokenId: emitter.id,
        distanceFt,
        powerType: aura.powerType,
        suppressesMagic: false,
        isOrigin,
        rules: collectRulesForTarget(aura, isOrigin),
        appliedConditions: immediateConditions,
        allowFearEscalation: aura.allowFearEscalation !== false,
        grantedImmunities: [
          ...(isOrigin ? (aura.selfImmunities ?? []) : []),
          ...(aura.grantedImmunities ?? []),
        ],
        strippedImmunities: aura.stripsImmunities ? [...aura.stripsImmunities] : [],
        pendingSaves,
      });
    }
  }

  // Finalize immutable per-token states
  const byTokenId: Record<string, TokenAuraState> = {};
  for (const token of tokens) {
    const bucket = buckets.get(token.id)!;
    const activeRules: PF1RuleElementSource[] = [];
    const conditionSet = new Set<PF1ConditionId>();
    const escalatingConditionSet = new Set<PF1ConditionId>();
    const nonEscalatingCandidateSet = new Set<PF1ConditionId>();
    const grantedImmunitySet = new Set<string>();
    const strippedImmunitySet = new Set<string>();
    const allPendingSaves: PendingAuraSave[] = [];

    for (const app of bucket.activeAuras) {
      for (const r of app.rules) activeRules.push(r);
      for (const c of app.appliedConditions) {
        conditionSet.add(c);
        if (app.allowFearEscalation === false) nonEscalatingCandidateSet.add(c);
        else escalatingConditionSet.add(c);
      }
      for (const imm of app.grantedImmunities) grantedImmunitySet.add(imm.trim().toLowerCase());
      for (const strip of app.strippedImmunities) strippedImmunitySet.add(strip.trim().toLowerCase());
      for (const ps of app.pendingSaves) allPendingSaves.push(ps);
    }

    const nonEscalatingConditions = [...nonEscalatingCandidateSet].filter((c) => !escalatingConditionSet.has(c));

    const effectiveImmunitySet = new Set<string>();
    for (const baseImm of token.baseImmunities ?? []) {
      effectiveImmunitySet.add(baseImm.trim().toLowerCase());
    }
    for (const granted of grantedImmunitySet) {
      effectiveImmunitySet.add(granted);
    }
    for (const stripped of strippedImmunitySet) {
      effectiveImmunitySet.delete(stripped);
    }

    const isMindAffectingImmune =
      effectiveImmunitySet.has("mind-affecting")
      || effectiveImmunitySet.has("mindaffecting")
      || effectiveImmunitySet.has("mind affecting");
    const isFearImmune = effectiveImmunitySet.has("fear") || isMindAffectingImmune;
    const filteredConditions = [...conditionSet].filter((c) => {
      const lower = String(c).toLowerCase();
      if (effectiveImmunitySet.has(lower)) return false;
      if (isFearImmune && (lower === "shaken" || lower === "frightened" || lower === "panicked" || lower === "cowering")) {
        return false;
      }
      return true;
    });
    const filteredNonEscalating = nonEscalatingConditions.filter((c) => filteredConditions.includes(c));
    const filteredPendingSaves = allPendingSaves.filter((ps) => {
      if (
        isFearImmune
        && (ps.slug === "fear-aura"
          || ps.slug === "frightful-presence"
          || ps.appliedConditions.some((c) => c === "shaken" || c === "frightened" || c === "panicked" || c === "cowering"))
      ) {
        return false;
      }
      return true;
    });
    const filteredRules = isFearImmune
      ? activeRules.filter((r) => {
          const idLower = String(r.id ?? "").toLowerCase();
          const optLower = r.key === "RollOption" ? String(r.option ?? "").toLowerCase() : "";
          return !idLower.includes("dirge-of-doom")
            && !optLower.includes("dirge-of-doom")
            && !idLower.includes("fear-aura")
            && !idLower.includes("frightful-presence");
        })
      : activeRules;

    byTokenId[token.id] = Object.freeze({
      tokenId: token.id,
      activeAuras: Object.freeze(bucket.activeAuras),
      suppressedAuras: Object.freeze(bucket.suppressedAuras),
      blockedByLineOfEffect: Object.freeze(bucket.blockedByLineOfEffect),
      activeRules: Object.freeze(filteredRules),
      appliedConditions: Object.freeze([...filteredConditions].sort((a, b) => a.localeCompare(b))),
      nonEscalatingConditions: Object.freeze([...filteredNonEscalating].sort((a, b) => a.localeCompare(b))),
      grantedImmunities: Object.freeze([...grantedImmunitySet].sort((a, b) => a.localeCompare(b))),
      strippedImmunities: Object.freeze([...strippedImmunitySet].sort((a, b) => a.localeCompare(b))),
      effectiveImmunities: Object.freeze([...effectiveImmunitySet].sort((a, b) => a.localeCompare(b))),
      pendingSaves: Object.freeze(filteredPendingSaves),
      inAntimagicField: antimagicTokenIds.has(token.id),
      partiallyOverlapsAntimagicField: !antimagicTokenIds.has(token.id) && partialAmfTokenIds.has(token.id),
    });
  }

  return Object.freeze({
    gridFeetPerSquare,
    byTokenId: Object.freeze(byTokenId),
    antimagicTokenIds,
  });
}

/* -------------------------------------------------------------------------- */
/*  Enter / Exit Symmetry Diff & Stateful AuraManager                         */
/* -------------------------------------------------------------------------- */

/**
 * Computes exact per-token aura enter/exit/persist diffs between two evaluations.
 */
export function diffSpatialAuraEvaluations(
  previous: SpatialAuraEvaluation | null,
  next: SpatialAuraEvaluation,
): Readonly<Record<string, TokenAuraDiff>> {
  const tokenIds = new Set<string>(Object.keys(next.byTokenId));
  if (previous) {
    for (const id of Object.keys(previous.byTokenId)) {
      tokenIds.add(id);
    }
  }

  const diffs: Record<string, TokenAuraDiff> = {};
  for (const tokenId of tokenIds) {
    const prevIds = new Set(previous?.byTokenId[tokenId]?.activeAuras.map((a) => a.auraId) ?? []);
    const nextIds = new Set(next.byTokenId[tokenId]?.activeAuras.map((a) => a.auraId) ?? []);

    const enteredAuraIds: string[] = [];
    const exitedAuraIds: string[] = [];
    const persistedAuraIds: string[] = [];

    for (const id of nextIds) {
      if (prevIds.has(id)) {
        persistedAuraIds.push(id);
      } else {
        enteredAuraIds.push(id);
      }
    }
    for (const id of prevIds) {
      if (!nextIds.has(id)) {
        exitedAuraIds.push(id);
      }
    }

    diffs[tokenId] = Object.freeze({
      tokenId,
      enteredAuraIds: Object.freeze(enteredAuraIds),
      exitedAuraIds: Object.freeze(exitedAuraIds),
      persistedAuraIds: Object.freeze(persistedAuraIds),
    });
  }

  return Object.freeze(diffs);
}

export class AuraManager {
  private lastEvaluation: SpatialAuraEvaluation | null = null;

  static measureDistanceFt = measurePF1eDistanceFt;
  static evaluate = evaluateSpatialAuras;
  static filterEffectsForAntimagic = filterEffectsForAntimagic;

  get state(): SpatialAuraEvaluation | null {
    return this.lastEvaluation;
  }

  /**
   * Synchronizes spatial aura coverage for the current canvas token positions and
   * returns both the new evaluation and exact enter/exit/persist diffs per token.
   */
  sync(
    tokens: readonly SpatialToken[],
    auras: readonly SpatialAuraSource[],
    gridFeetPerSquare = 5,
    options?: SpatialAuraEvaluationOptions,
  ): {
    readonly evaluation: SpatialAuraEvaluation;
    readonly diffs: Readonly<Record<string, TokenAuraDiff>>;
  } {
    const next = evaluateSpatialAuras(tokens, auras, gridFeetPerSquare, options);
    const diffs = diffSpatialAuraEvaluations(this.lastEvaluation, next);
    this.lastEvaluation = next;
    return { evaluation: next, diffs };
  }

  reset(): void {
    this.lastEvaluation = null;
  }
}

/* -------------------------------------------------------------------------- */
/*  Strict Token-Scoped Spatial State Registry (Master Spec v2.5 L2.6)        */
/* -------------------------------------------------------------------------- */

export interface SpatialTokenRef {
  readonly sceneId: string;
  readonly tokenId: string;
}

export function formatSpatialTokenKey(ref: SpatialTokenRef): string {
  return `${ref.sceneId}:${ref.tokenId}`;
}

export interface PublicTokenSpatialProjection {
  readonly sceneId: string;
  readonly tokenId: string;
  readonly activeAuraIds: readonly string[];
  readonly activeRules: readonly PF1RuleElementSource[];
  readonly appliedConditions: readonly PF1ConditionId[];
  readonly nonEscalatingConditions: readonly PF1ConditionId[];
  readonly grantedImmunities: readonly string[];
  readonly strippedImmunities: readonly string[];
  readonly inAntimagicField: boolean;
}

export interface TokenSpatialRecord {
  readonly sceneId: string;
  readonly tokenId: string;
  readonly actorKey: string;
  readonly hidden: boolean;
  readonly state: TokenAuraState;
  /** Allowlisted public projection for visible tokens ONLY (`null` for hidden / SECRET tokens). */
  readonly publicProjection: PublicTokenSpatialProjection | null;
}

export type SpatialResolutionFailureReason =
  | "authoritative-writer-unavailable"
  | "ambiguous-linked-tokens"
  | "token-not-found";

export type SpatialStateLookupResult =
  | {
    readonly ok: true;
    readonly state: TokenAuraState;
    readonly tokenRef: SpatialTokenRef;
  }
  | {
    readonly ok: false;
    readonly reason: SpatialResolutionFailureReason;
    readonly candidateTokenRefs?: readonly SpatialTokenRef[];
  };

/**
 * Compares two token spatial states for exact functional equivalence (AMF, auras, rules,
 * conditions, and immunities). Used to detect linked actors whose tokens occupy distinct
 * spatial states so callers without an explicit `{sceneId, tokenId}` fail closed.
 */
export function areTokenSpatialStatesEquivalent(a: TokenAuraState, b: TokenAuraState): boolean {
  if (Boolean(a.inAntimagicField) !== Boolean(b.inAntimagicField)) return false;

  const sortCopy = (arr: readonly string[] | undefined): string[] =>
    [...(arr ?? [])].map(String).sort((x, y) => x.localeCompare(y));

  const eqLists = (x: readonly string[], y: readonly string[]): boolean => {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) {
      if (x[i] !== y[i]) return false;
    }
    return true;
  };

  if (!eqLists(sortCopy(a.activeAuras.map((x) => x.auraId)), sortCopy(b.activeAuras.map((x) => x.auraId)))) {
    return false;
  }
  if (!eqLists(sortCopy(a.appliedConditions), sortCopy(b.appliedConditions))) return false;
  if (!eqLists(sortCopy(a.nonEscalatingConditions), sortCopy(b.nonEscalatingConditions))) return false;
  if (!eqLists(sortCopy(a.grantedImmunities), sortCopy(b.grantedImmunities))) return false;
  if (!eqLists(sortCopy(a.strippedImmunities), sortCopy(b.strippedImmunities))) return false;
  if (!eqLists(sortCopy(a.effectiveImmunities), sortCopy(b.effectiveImmunities))) return false;

  const serializeRules = (rules: readonly PF1RuleElementSource[]): string[] =>
    rules.map((r) => JSON.stringify(r)).sort((x, y) => x.localeCompare(y));
  return eqLists(serializeRules(a.activeRules), serializeRules(b.activeRules));
}

let authoritativeSpatialWriterReady = false;

/**
 * Wave 2 -> Wave 3A rollout gate (Master Spec v2.5 L2.6):
 * Authoritative player-initiated spatial actions stay disabled until Wave 3A's designated
 * single-tab GM writer is active.
 */
export function isAuthoritativeSpatialWriterReady(): boolean {
  return authoritativeSpatialWriterReady;
}

export function setAuthoritativeSpatialWriterReady(ready: boolean): void {
  authoritativeSpatialWriterReady = Boolean(ready);
}

export interface AuraSaveImmunityReceipt {
  readonly targetKey: string;
  readonly emitterId: string;
  readonly auraSlug: string;
  readonly grantedAtMs: number;
  readonly expiresAtMs: number;
}

/**
 * GM-private token-scoped spatial state store keyed strictly by `${sceneId}:${tokenId}`.
 * Replaces all legacy actor-wide `auraRules`/`auraState`/`auraManaged` flags and effects,
 * and stores GM-authoritative per-emitter 24h aura save-immunity receipts (e.g. Fear Aura, Frightful Presence).
 */
export class TokenSpatialRegistry {
  private readonly byTokenKey = new Map<string, TokenSpatialRecord>();
  private readonly tokenKeysByScene = new Map<string, Set<string>>();
  private readonly tokenKeysByActor = new Map<string, Set<string>>();
  private readonly saveImmunities = new Map<string, AuraSaveImmunityReceipt>();

  private static formatImmunityKey(targetKey: string, emitterId: string, auraSlug: string): string {
    return `${String(targetKey).trim()}::${String(emitterId).trim()}::${String(auraSlug).trim().toLowerCase()}`;
  }

  recordAuraSaveImmunity(
    targetKey: string,
    emitterId: string,
    auraSlug: string,
    hours = 24,
    nowMs = Date.now(),
  ): AuraSaveImmunityReceipt {
    const cleanHours = Number.isFinite(hours) && hours > 0 ? hours : 24;
    const receipt: AuraSaveImmunityReceipt = Object.freeze({
      targetKey: String(targetKey).trim(),
      emitterId: String(emitterId).trim(),
      auraSlug: String(auraSlug).trim().toLowerCase(),
      grantedAtMs: nowMs,
      expiresAtMs: nowMs + Math.round(cleanHours * 3_600_000),
    });
    const key = TokenSpatialRegistry.formatImmunityKey(receipt.targetKey, receipt.emitterId, receipt.auraSlug);
    this.saveImmunities.set(key, receipt);
    return receipt;
  }

  hasAuraSaveImmunity(
    targetKey: string,
    emitterId: string,
    auraSlug: string,
    nowMs = Date.now(),
  ): boolean {
    const key = TokenSpatialRegistry.formatImmunityKey(targetKey, emitterId, auraSlug);
    const receipt = this.saveImmunities.get(key);
    if (!receipt) return false;
    if (nowMs >= receipt.expiresAtMs) {
      this.saveImmunities.delete(key);
      return false;
    }
    return true;
  }

  listAuraSaveImmunities(targetKey: string, nowMs = Date.now()): readonly AuraSaveImmunityReceipt[] {
    const cleanTarget = String(targetKey).trim();
    const out: AuraSaveImmunityReceipt[] = [];
    for (const [k, rec] of this.saveImmunities.entries()) {
      if (nowMs >= rec.expiresAtMs) {
        this.saveImmunities.delete(k);
        continue;
      }
      if (rec.targetKey === cleanTarget) out.push(rec);
    }
    return Object.freeze(out);
  }

  clearAuraSaveImmunities(targetKey?: string): void {
    if (!targetKey) {
      this.saveImmunities.clear();
      return;
    }
    const cleanTarget = String(targetKey).trim();
    for (const [k, rec] of this.saveImmunities.entries()) {
      if (rec.targetKey === cleanTarget) this.saveImmunities.delete(k);
    }
  }

  setSceneStates(sceneId: string, records: readonly TokenSpatialRecord[]): void {
    const cleanSceneId = String(sceneId ?? "").trim() || "default-scene";
    this.clearScene(cleanSceneId);

    const sceneKeySet = new Set<string>();
    for (const rec of records) {
      const tokId = String(rec.tokenId ?? "").trim();
      if (!tokId) continue;
      const key = formatSpatialTokenKey({ sceneId: cleanSceneId, tokenId: tokId });
      const normalized: TokenSpatialRecord = Object.freeze({
        ...rec,
        sceneId: cleanSceneId,
        tokenId: tokId,
        actorKey: String(rec.actorKey ?? ""),
        publicProjection: rec.hidden ? null : rec.publicProjection,
      });
      this.byTokenKey.set(key, normalized);
      sceneKeySet.add(key);

      if (normalized.actorKey) {
        let actorSet = this.tokenKeysByActor.get(normalized.actorKey);
        if (!actorSet) {
          actorSet = new Set<string>();
          this.tokenKeysByActor.set(normalized.actorKey, actorSet);
        }
        actorSet.add(key);
      }
    }
    this.tokenKeysByScene.set(cleanSceneId, sceneKeySet);
  }

  clearScene(sceneId: string): void {
    const cleanSceneId = String(sceneId ?? "").trim() || "default-scene";
    const existing = this.tokenKeysByScene.get(cleanSceneId);
    if (!existing) return;
    for (const key of existing) {
      const rec = this.byTokenKey.get(key);
      if (rec?.actorKey) {
        const actorSet = this.tokenKeysByActor.get(rec.actorKey);
        if (actorSet) {
          actorSet.delete(key);
          if (actorSet.size === 0) this.tokenKeysByActor.delete(rec.actorKey);
        }
      }
      this.byTokenKey.delete(key);
    }
    this.tokenKeysByScene.delete(cleanSceneId);
  }

  clear(): void {
    this.byTokenKey.clear();
    this.tokenKeysByScene.clear();
    this.tokenKeysByActor.clear();
    this.saveImmunities.clear();
  }

  getTokenRecord(ref: SpatialTokenRef): TokenSpatialRecord | null {
    if (!ref?.sceneId || !ref?.tokenId) return null;
    return this.byTokenKey.get(formatSpatialTokenKey(ref)) ?? null;
  }

  getTokenState(ref: SpatialTokenRef): TokenAuraState | null {
    return this.getTokenRecord(ref)?.state ?? null;
  }

  getPublicProjection(ref: SpatialTokenRef): PublicTokenSpatialProjection | null {
    const rec = this.getTokenRecord(ref);
    if (!rec || rec.hidden) return null;
    return rec.publicProjection;
  }

  getActorTokenRecords(actorKey: string): readonly TokenSpatialRecord[] {
    const keys = this.tokenKeysByActor.get(String(actorKey ?? ""));
    if (!keys || keys.size === 0) return [];
    const out: TokenSpatialRecord[] = [];
    for (const key of keys) {
      const rec = this.byTokenKey.get(key);
      if (rec) out.push(rec);
    }
    return out;
  }

  resolveSpatialStateForActor(params: {
    readonly actorKey: string;
    readonly tokenRef?: SpatialTokenRef | null;
    readonly isPlayerAction?: boolean;
    readonly requireAuthoritativeWriter?: boolean;
  }): SpatialStateLookupResult {
    if ((params.isPlayerAction || params.requireAuthoritativeWriter) && !isAuthoritativeSpatialWriterReady()) {
      return { ok: false, reason: "authoritative-writer-unavailable" };
    }

    if (params.tokenRef?.sceneId && params.tokenRef?.tokenId) {
      const rec = this.getTokenRecord(params.tokenRef);
      if (!rec) {
        return { ok: false, reason: "token-not-found" };
      }
      return {
        ok: true,
        state: rec.state,
        tokenRef: { sceneId: rec.sceneId, tokenId: rec.tokenId },
      };
    }

    const records = this.getActorTokenRecords(params.actorKey);
    if (records.length === 0) {
      return { ok: false, reason: "token-not-found" };
    }
    if (records.length === 1) {
      const only = records[0]!;
      return {
        ok: true,
        state: only.state,
        tokenRef: { sceneId: only.sceneId, tokenId: only.tokenId },
      };
    }

    const first = records[0]!;
    for (let i = 1; i < records.length; i += 1) {
      if (!areTokenSpatialStatesEquivalent(first.state, records[i]!.state)) {
        return {
          ok: false,
          reason: "ambiguous-linked-tokens",
          candidateTokenRefs: records.map((r) => ({ sceneId: r.sceneId, tokenId: r.tokenId })),
        };
      }
    }

    return {
      ok: true,
      state: first.state,
      tokenRef: { sceneId: first.sceneId, tokenId: first.tokenId },
    };
  }
}

export const DEFAULT_TOKEN_SPATIAL_REGISTRY = new TokenSpatialRegistry();
