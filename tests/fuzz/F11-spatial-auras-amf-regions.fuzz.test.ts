import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AuraManager,
  PLACED_ZONE_PRESET_IDS,
  TokenSpatialRegistry,
  areTokenSpatialStatesEquivalent,
  areTokensOnSameLevel,
  createAntimagicField,
  createAntipaladinAuraOfCowardice,
  createAntipaladinAuraOfDespair,
  createAuraOfDoom,
  createAuraOfHeroism,
  createAuraOfMenace,
  createAuraOfProtection,
  createBardicDirgeOfDoom,
  createBardicInspireCourage,
  createBardicInspireGreatness,
  createBardicInspireHeroics,
  createBlessAura,
  createCavalierBanner,
  createDeflectionAura,
  createDestructiveAura,
  createDraconicMaliceAura,
  createFearAura,
  createFlagbearerAura,
  createFrightfulPresenceAura,
  createHolyOrUnholyAura,
  createMagicCircleAgainstEvil,
  createPaladinAuraOfCourage,
  createPaladinAuraOfJustice,
  createPaladinAuraOfResolve,
  createPlacedCanvasAura,
  createPlacedZoneAuraFromPreset,
  createPrayerAura,
  createProtectiveWardAura,
  createSkaldInspiredRage,
  doesAuraFullyEncompassTarget,
  evaluateSpatialAuras,
  filterEffectsForAntimagic,
  findLineOfEffectBlocker,
  isSuppressedByAntimagic,
  isTargetInsideAuraCone,
  measurePF1eDistanceFt,
  type AuraPowerType,
  type LineOfEffectBlocker,
  type PlacedZonePresetId,
  type SpatialAuraSource,
  type SpatialToken,
  type TokenAuraState,
  type TokenDisposition,
} from "../../module/combat-next/aura-manager";
import { createRollContext } from "../../module/engine/predicate-evaluator";
import { SpecificityTier, type AuraRule, type PF1RuleElementSource } from "../../module/engine/types";
import { DEFAULT_ACTOR_PREPARATION_PIPELINE } from "../../module/rules/index";
import {
  collectSceneRegionAuraSources,
  collectTokenAuraSources,
  getVisibleHoverAurasForToken,
  placePresetCanvasZone,
  syncCanvasAuras,
  togglePlacedAuraRegion,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import { installFoundryModuleShims } from "../invariants/_foundry-stub";
import { assertAsyncFuzz, assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F11-spatial-auras-amf-regions.fuzz.test.ts";

/* -------------------------------------------------------------------------- */
/*  Shared Arbitraries & Deterministic Test Helpers                           */
/* -------------------------------------------------------------------------- */

const ALL_POWER_TYPES: readonly AuraPowerType[] = [
  "Ex",
  "Su",
  "Sp",
  "spell",
  "magic-item",
  "mundane",
];
const MAGICAL_POWER_TYPES: readonly AuraPowerType[] = ["Su", "Sp", "spell", "magic-item"];
const NON_MAGICAL_POWER_TYPES: readonly AuraPowerType[] = ["Ex", "mundane"];
const ALL_DISPOSITIONS: readonly TokenDisposition[] = ["friendly", "neutral", "hostile", "secret"];
const ALL_AFFECTS: readonly AuraRule["affects"][] = ["all", "self-and-allies", "allies", "enemies"];
const LEVEL_IDS: readonly (string | null)[] = [null, "floor-1", "floor-2", "basement"];

const hexCanaryArb = fc
  .integer({ min: 0x10_0000, max: 0xff_ffff })
  .map((n) => n.toString(16).toUpperCase());

function shuffleWithOrder<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, idx) => ({ item, key: keys[idx] ?? idx, idx }))
    .sort((a, b) => (a.key - b.key) || (a.idx - b.idx))
    .map((x) => x.item);
}

function canonicalizeRule(rule: PF1RuleElementSource): string {
  return JSON.stringify(rule);
}

function canonicalizeTokenAuraState(state: TokenAuraState): Record<string, unknown> {
  return {
    tokenId: state.tokenId,
    activeAuras: [...state.activeAuras]
      .map((a) => ({
        auraId: a.auraId,
        slug: a.slug,
        emitterTokenId: a.emitterTokenId,
        distanceFt: a.distanceFt,
        powerType: a.powerType,
        suppressesMagic: a.suppressesMagic,
        isOrigin: a.isOrigin,
        rules: [...a.rules].map(canonicalizeRule).sort(),
        appliedConditions: [...a.appliedConditions].sort(),
        allowFearEscalation: a.allowFearEscalation,
        grantedImmunities: [...a.grantedImmunities].sort(),
        strippedImmunities: [...a.strippedImmunities].sort(),
        pendingSaves: [...a.pendingSaves].map((s) => JSON.stringify(s)).sort(),
      }))
      .sort((a, b) => a.auraId.localeCompare(b.auraId)),
    suppressedAuras: [...state.suppressedAuras]
      .map((s) => `${s.auraId}|${s.slug}|${s.emitterTokenId}|${s.reason}`)
      .sort(),
    blockedByLineOfEffect: [...state.blockedByLineOfEffect]
      .map((b) => `${b.auraId}|${b.slug}|${b.emitterTokenId}`)
      .sort(),
    activeRules: [...state.activeRules].map(canonicalizeRule).sort(),
    appliedConditions: [...state.appliedConditions].sort(),
    nonEscalatingConditions: [...state.nonEscalatingConditions].sort(),
    grantedImmunities: [...state.grantedImmunities].sort(),
    strippedImmunities: [...state.strippedImmunities].sort(),
    effectiveImmunities: [...state.effectiveImmunities].sort(),
    pendingSaves: [...(state.pendingSaves ?? [])].map((s) => JSON.stringify(s)).sort(),
    inAntimagicField: state.inAntimagicField,
    partiallyOverlapsAntimagicField: Boolean(state.partiallyOverlapsAntimagicField),
  };
}

function dispositionToFoundryNumber(disp: TokenDisposition): number {
  switch (disp) {
    case "friendly":
      return 1;
    case "hostile":
      return -1;
    case "secret":
      return -2;
    case "neutral":
      return 0;
  }
}

interface MockCanvasToken {
  id: string;
  name: string;
  document: Record<string, any>;
  actor: Record<string, any>;
  center: { x: number; y: number };
}

function makeMockCanvasToken(
  id: string,
  name: string,
  opts: {
    gridX?: number;
    gridY?: number;
    width?: number;
    height?: number;
    elevation?: number;
    level?: string | null;
    disposition?: number;
    hidden?: boolean;
    secretHostile?: boolean;
    rotation?: number;
    hp?: number;
    hd?: number;
    chaMod?: number;
    wisMod?: number;
    classes?: Record<string, { level: number }>;
    items?: any[];
    flags?: Record<string, any>;
    docFlags?: Record<string, any>;
    statuses?: string[];
    baseImmunities?: string[];
    stage4Auras?: any[];
  } = {},
): MockCanvasToken {
  const gridX = opts.gridX ?? 0;
  const gridY = opts.gridY ?? 0;
  const width = opts.width ?? 1;
  const height = opts.height ?? width;
  const docFlags: Record<string, any> = opts.docFlags ? structuredClone(opts.docFlags) : {};
  if (opts.secretHostile !== undefined) {
    docFlags["pf1-next"] ??= {};
    docFlags["pf1-next"].secretHostile = opts.secretHostile;
  }
  const actorFlags: Record<string, any> = opts.flags ? structuredClone(opts.flags) : {};

  const doc: Record<string, any> = {
    id,
    name,
    x: gridX * 100,
    y: gridY * 100,
    width,
    height,
    elevation: opts.elevation ?? 0,
    level: opts.level ?? null,
    disposition: opts.disposition ?? 1,
    hidden: Boolean(opts.hidden),
    rotation: opts.rotation ?? 0,
    flags: docFlags,
    update: vi.fn(async (patch: Record<string, any>) => {
      for (const [k, v] of Object.entries(patch)) {
        if (k === "flags.pf1-next.tokenSpatialProjection") {
          doc.flags["pf1-next"] ??= {};
          doc.flags["pf1-next"].tokenSpatialProjection = v;
        } else if (k === "flags.pf1-next.-=tokenSpatialProjection") {
          if (doc.flags["pf1-next"]) delete doc.flags["pf1-next"].tokenSpatialProjection;
        }
      }
      return doc;
    }),
  };

  const actor: Record<string, any> = {
    id: `actor-${id}`,
    uuid: `Actor.actor-${id}`,
    name,
    classes: opts.classes ?? {},
    statuses: new Set(opts.statuses ?? []),
    flags: actorFlags,
    hasPlayerOwner: (opts.disposition ?? 1) === 1,
    system: {
      attributes: {
        hp: { value: opts.hp ?? 30, max: 30 },
        hd: { total: opts.hd ?? 6 },
      },
      abilities: {
        str: { value: 14, total: 14, mod: 2 },
        dex: { value: 14, total: 14, mod: 2 },
        con: { value: 14, total: 14, mod: 2 },
        int: { value: 10, total: 10, mod: 0 },
        wis: { value: 12, total: 12, mod: opts.wisMod ?? 1 },
        cha: { value: 14, total: 14, mod: opts.chaMod ?? 2 },
      },
      traits: { size: "med" },
      details: { level: { value: opts.hd ?? 6 } },
    },
    items: opts.items ?? [],
    pf1eNext: {
      stage4: {
        derived: {
          defenses: {
            conditionImmunities: opts.baseImmunities ?? [],
          },
          auras: opts.stage4Auras ?? [],
        },
      },
    },
    update: vi.fn(async () => actor),
    createEmbeddedDocuments: vi.fn(async () => []),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };

  doc.actor = actor;
  return {
    id,
    name,
    document: doc,
    actor,
    center: {
      x: gridX * 100 + (width * 100) / 2,
      y: gridY * 100 + (height * 100) / 2,
    },
  };
}

function makeMockScene(sceneId: string) {
  const regions: any[] = [];
  const scene: Record<string, any> = {
    id: sceneId,
    grid: { size: 100, distance: 5 },
    regions,
    createEmbeddedDocuments: vi.fn(async (_docType: string, payloads: any[]) => {
      const created = payloads.map((p, idx) => {
        const reg: Record<string, any> = {
          id: `reg-${regions.length + idx + 1}`,
          ...structuredClone(p),
          update: vi.fn(async (patch: Record<string, any>) => {
            if ("flags.pf1-next.placedAura.active" in patch) {
              reg.flags["pf1-next"].placedAura.active = patch["flags.pf1-next.placedAura.active"];
            }
            return reg;
          }),
        };
        regions.push(reg);
        return reg;
      });
      return created;
    }),
  };
  return { scene, regions };
}

const spatialTokenArb = (id: string): fc.Arbitrary<SpatialToken> =>
  fc.record({
    id: fc.constant(id),
    name: fc.constant(`Token_${id}`),
    x: fc.integer({ min: 0, max: 10 }),
    y: fc.integer({ min: 0, max: 10 }),
    elevationFt: fc.constantFrom(0, 5, 10, 20),
    levelId: fc.constantFrom(...LEVEL_IDS),
    footprintSquares: fc.constantFrom(1, 1, 1, 2, 3),
    footprintHeightSquares: fc.constantFrom(1, 1, 2),
    disposition: fc.constantFrom(...ALL_DISPOSITIONS),
    hidden: fc.boolean(),
    secretHostile: fc.boolean(),
    facingDeg: fc.integer({ min: -360, max: 720 }),
    hitDice: fc.integer({ min: 1, max: 18 }),
    isDeafened: fc.boolean(),
    isBlinded: fc.boolean(),
    baseImmunities: fc.subarray(["fear", "charm", "mind-affecting"] as const),
  });

function buildTokenAuraFromKind(
  emitterId: string,
  kind: number,
  auraIdx: number,
  radiusFt: number,
  powerType: AuraPowerType,
): SpatialAuraSource {
  const id = `aura:tok:${emitterId}:${auraIdx}`;
  switch (kind % 12) {
    case 0:
      return createPaladinAuraOfCourage(emitterId, { id, radiusFt });
    case 1:
      return createPaladinAuraOfResolve(emitterId, { id, radiusFt });
    case 2:
      return createAntipaladinAuraOfCowardice(emitterId, { id, radiusFt });
    case 3:
      return createBardicInspireCourage(emitterId, 2, { id, radiusFt });
    case 4:
      return createBardicDirgeOfDoom(emitterId, { id, radiusFt });
    case 5:
      return createMagicCircleAgainstEvil(emitterId, { id, radiusFt });
    case 6:
      return createAntimagicField(emitterId, { id, radiusFt });
    case 7:
      return createCavalierBanner(emitterId, 10, { id, radiusFt });
    case 8:
      return createFlagbearerAura(emitterId, { id, radiusFt, bonus: 1 });
    case 9:
      return createFrightfulPresenceAura(emitterId, { id, radiusFt, monsterHd: 10, chaMod: 3 });
    case 10:
      return createFearAura(emitterId, { id, radiusFt, monsterHd: 8, chaMod: 2 });
    default:
      return {
        id,
        emitterTokenId: emitterId,
        powerType,
        coneAngleDeg: 90,
        rule: {
          key: "Aura",
          id,
          label: `Custom Aura ${auraIdx}`,
          sourceTag: `custom:aura:${auraIdx}`,
          specificityTier: SpecificityTier.CLASS_FEATURE,
          slug: `custom-aura-${auraIdx}`,
          radiusFt,
          shape: auraIdx % 2 === 0 ? "cone" : "emanation",
          affects: ALL_AFFECTS[auraIdx % ALL_AFFECTS.length]!,
          requiresLineOfEffect: true,
          suppressesMagic: false,
          powerType,
          effects: [
            {
              inlineRules: [
                {
                  key: "FlatModifier",
                  id: `${id}:mod`,
                  label: `Custom Mod ${auraIdx}`,
                  sourceTag: `custom:aura:${auraIdx}`,
                  selector: "attack",
                  value: 1,
                  bonusType: "morale",
                },
              ],
            },
          ],
        },
      };
  }
}

/* -------------------------------------------------------------------------- */
/*  F11 — Spatial Auras, Placed Regions, Stance Dock & Two-Pass AMF Fuzzing   */
/* -------------------------------------------------------------------------- */

describe("F11 — Spatial Auras, Placed Regions, Stance Dock & Two-Pass AMF Fuzzing", () => {
  /* ------------------------------------------------------------------------ */
  /*  Invariant 1: Permutation Invariance & Enter/Exit Symmetry               */
  /* ------------------------------------------------------------------------ */
  describe("F11.1 — Permutation Invariance, 1-2-1-2 Metric Axioms & Enter/Exit Symmetry", () => {
    it("satisfies PF1e 1-2-1-2 distance metric axioms across 2D/3D coordinates and multi-square footprints", () => {
      const pointArb = fc.record({
        x: fc.integer({ min: -20, max: 20 }),
        y: fc.integer({ min: -20, max: 20 }),
        elevationFt: fc.integer({ min: -6, max: 12 }).map((n) => n * 5),
        footprintSquares: fc.constantFrom(1, 2, 3, 4),
        footprintHeightSquares: fc.constantFrom(1, 2, 3, 4),
      });

      assertFuzz(
        fc.property(pointArb, pointArb, fc.constantFrom(5, 10), (a, b, gridFt) => {
          const dab = measurePF1eDistanceFt(a, b, gridFt);
          const dba = measurePF1eDistanceFt(b, a, gridFt);

          expect(dab).toBeGreaterThanOrEqual(0);
          expect(dab).toBe(dba);
          expect(measurePF1eDistanceFt(a, a, gridFt)).toBe(0);
          if (a.elevationFt % gridFt === 0 && b.elevationFt % gridFt === 0) {
            expect(dab % gridFt).toBe(0);
          }

          // Enlarging footprint never increases distance
          const largerA = {
            ...a,
            footprintSquares: a.footprintSquares + 1,
            footprintHeightSquares: a.footprintHeightSquares + 1,
          };
          expect(measurePF1eDistanceFt(largerA, b, gridFt)).toBeLessThanOrEqual(dab);

          // Exact 2D 1-2-1-2 check for 1x1 tokens at identical elevation
          const a1 = { x: a.x, y: a.y, elevationFt: 0, footprintSquares: 1, footprintHeightSquares: 1 };
          const b1 = { x: b.x, y: b.y, elevationFt: 0, footprintSquares: 1, footprintHeightSquares: 1 };
          const dx = Math.abs(a1.x - b1.x);
          const dy = Math.abs(a1.y - b1.y);
          const expected2d = (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)) * gridFt;
          expect(measurePF1eDistanceFt(a1, b1, gridFt)).toBe(expected2d);
        }),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("is strictly permutation-invariant across shuffled tokens, token auras, placed Regions, and blockers (including areTokenSpatialStatesEquivalent)", () => {
      const scenarioArb = fc
        .integer({ min: 2, max: 6 })
        .chain((numTokens) =>
          fc.record({
            tokens: fc.tuple(...Array.from({ length: numTokens }, (_, i) => spatialTokenArb(`tok-${i}`))),
            tokenAuraSpecs: fc.array(
              fc.record({
                emitterIdx: fc.integer({ min: 0, max: numTokens - 1 }),
                kind: fc.integer({ min: 0, max: 11 }),
                radiusFt: fc.constantFrom(5, 10, 15, 20, 30),
                powerType: fc.constantFrom(...ALL_POWER_TYPES),
              }),
              { minLength: 1, maxLength: 8 },
            ),
            placedSpecs: fc.array(
              fc.record({
                preset: fc.constantFrom<PlacedZonePresetId>(...PLACED_ZONE_PRESET_IDS),
                x: fc.integer({ min: 0, max: 10 }),
                y: fc.integer({ min: 0, max: 10 }),
                elevationFt: fc.constantFrom(0, 5, 10),
                levelId: fc.constantFrom(...LEVEL_IDS),
                disposition: fc.constantFrom(...ALL_DISPOSITIONS),
                radiusFt: fc.constantFrom(10, 15, 20, 30),
              }),
              { minLength: 0, maxLength: 4 },
            ),
            blockers: fc.array(
              fc.record({
                x1: fc.integer({ min: 0, max: 10 }),
                y1: fc.integer({ min: 0, max: 10 }),
                x2: fc.integer({ min: 0, max: 10 }),
                y2: fc.integer({ min: 0, max: 10 }),
              }),
              { minLength: 0, maxLength: 4 },
            ),
            tokenOrder: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: numTokens, maxLength: numTokens }),
            auraOrder: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 12, maxLength: 12 }),
            blockerOrder: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 4, maxLength: 4 }),
          }),
        );

      assertFuzz(
        fc.property(scenarioArb, (s) => {
          const tokens: SpatialToken[] = [...s.tokens];
          const auras: SpatialAuraSource[] = [
            ...s.tokenAuraSpecs.map((spec, idx) =>
              buildTokenAuraFromKind(tokens[spec.emitterIdx]!.id, spec.kind, idx, spec.radiusFt, spec.powerType),
            ),
            ...s.placedSpecs.map((p, idx) =>
              createPlacedZoneAuraFromPreset(p.preset, {
                regionId: `placed-${idx}`,
                origin: {
                  x: p.x,
                  y: p.y,
                  elevationFt: p.elevationFt,
                  levelId: p.levelId,
                  disposition: p.disposition,
                },
                radiusFt: p.radiusFt,
              }),
            ),
          ];
          const blockers: LineOfEffectBlocker[] = s.blockers.map((b, idx) => ({
            id: `wall-${idx}`,
            x1: b.x1,
            y1: b.y1,
            x2: b.x2,
            y2: b.y2,
          }));

          const baseEval = evaluateSpatialAuras(tokens, auras, 5, { blockers });
          const permTokens = shuffleWithOrder(tokens, s.tokenOrder);
          const permAuras = shuffleWithOrder(auras, s.auraOrder);
          const permBlockers = shuffleWithOrder(blockers, s.blockerOrder);
          const permEval = evaluateSpatialAuras(permTokens, permAuras, 5, { blockers: permBlockers });

          expect([...permEval.antimagicTokenIds].sort()).toEqual([...baseEval.antimagicTokenIds].sort());

          for (const tok of tokens) {
            const baseState = baseEval.byTokenId[tok.id]!;
            const permState = permEval.byTokenId[tok.id]!;
            expect(canonicalizeTokenAuraState(permState)).toEqual(canonicalizeTokenAuraState(baseState));
            // Also require `areTokenSpatialStatesEquivalent` to treat permuted evaluations as equivalent!
            expect(areTokenSpatialStatesEquivalent(baseState, permState)).toBe(true);
          }
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("enforces AuraManager enter/exit symmetry and exact diff partitioning across multi-step moves and toggles", () => {
      const stepArb = fc.oneof(
        fc.record({
          op: fc.constant("move" as const),
          dx: fc.integer({ min: -8, max: 8 }),
          dy: fc.integer({ min: -8, max: 8 }),
        }),
        fc.record({
          op: fc.constant("toggleAura" as const),
          auraIdx: fc.integer({ min: 0, max: 3 }),
          active: fc.boolean(),
        }),
      );

      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 4 }),
          fc.integer({ min: 0, max: 4 }),
          fc.constantFrom<PlacedZonePresetId>(...PLACED_ZONE_PRESET_IDS),
          fc.array(stepArb, { minLength: 2, maxLength: 10 }),
          (startX, startY, presetId, steps) => {
            const initialTokens: SpatialToken[] = [
              { id: "emitter", name: "Emitter", x: 2, y: 2, disposition: "friendly" },
              { id: "mover", name: "Mover", x: startX, y: startY, disposition: "friendly" },
              { id: "foe", name: "Foe", x: 3, y: 2, disposition: "hostile" },
            ];
            const initialAuras: SpatialAuraSource[] = [
              createPaladinAuraOfCourage("emitter", { radiusFt: 10 }),
              createBardicInspireCourage("emitter", 2, { radiusFt: 15 }),
              createBardicDirgeOfDoom("emitter", { radiusFt: 20 }),
              createPlacedZoneAuraFromPreset(presetId, {
                regionId: "zone-1",
                origin: { x: 2, y: 2, disposition: "friendly" },
                radiusFt: 15,
              }),
            ];

            const manager = new AuraManager();
            const first = manager.sync(initialTokens, initialAuras, 5);
            const baselineEval = first.evaluation;

            let curTokens = initialTokens.map((t) => ({ ...t }));
            let curAuras = initialAuras.map((a) => ({ ...a }));
            let prevEval = baselineEval;

            for (const step of steps) {
              if (step.op === "move") {
                curTokens = curTokens.map((t) =>
                  t.id === "mover" ? { ...t, x: startX + step.dx, y: startY + step.dy } : t,
                );
              } else {
                curAuras = curAuras.map((a, idx) =>
                  idx === step.auraIdx ? { ...a, active: step.active } : a,
                );
              }

              const { evaluation, diffs } = manager.sync(curTokens, curAuras, 5);
              const fresh = evaluateSpatialAuras(curTokens, curAuras, 5);

              for (const tok of curTokens) {
                const state = evaluation.byTokenId[tok.id]!;
                const freshState = fresh.byTokenId[tok.id]!;
                expect(canonicalizeTokenAuraState(state)).toEqual(canonicalizeTokenAuraState(freshState));

                const diff = diffs[tok.id]!;
                const prevIds = new Set(prevEval.byTokenId[tok.id]!.activeAuras.map((a) => a.auraId));
                const nextIds = new Set(state.activeAuras.map((a) => a.auraId));
                const entered = new Set(diff.enteredAuraIds);
                const exited = new Set(diff.exitedAuraIds);
                const persisted = new Set(diff.persistedAuraIds);

                // Pairwise disjointness & exact reconstruction of prev/next sets
                for (const id of entered) {
                  expect(exited.has(id)).toBe(false);
                  expect(persisted.has(id)).toBe(false);
                }
                for (const id of exited) {
                  expect(persisted.has(id)).toBe(false);
                }
                expect([...new Set([...entered, ...persisted])].sort()).toEqual([...nextIds].sort());
                expect([...new Set([...exited, ...persisted])].sort()).toEqual([...prevIds].sort());
              }
              prevEval = evaluation;
            }

            // Return to initial positions & active flags -> exact baseline state with zero stale effects
            const restored = manager.sync(initialTokens, initialAuras, 5);
            for (const tok of initialTokens) {
              expect(canonicalizeTokenAuraState(restored.evaluation.byTokenId[tok.id]!)).toEqual(
                canonicalizeTokenAuraState(baselineEval.byTokenId[tok.id]!),
              );
            }

            // Move mover completely out of range (far away) & deactivate all auras -> zero residual rules/conditions
            const farTokens = initialTokens.map((t) =>
              t.id === "mover" ? { ...t, x: 100, y: 100 } : t,
            );
            const inactiveAuras = initialAuras.map((a) => ({ ...a, active: false }));
            const cleared = manager.sync(farTokens, inactiveAuras, 5);
            for (const tok of farTokens) {
              const st = cleared.evaluation.byTokenId[tok.id]!;
              expect(st.activeAuras).toHaveLength(0);
              expect(st.activeRules).toHaveLength(0);
              expect(st.appliedConditions).toHaveLength(0);
              expect(st.nonEscalatingConditions).toHaveLength(0);
              expect(st.grantedImmunities).toHaveLength(0);
              expect(st.strippedImmunities).toHaveLength(0);
            }
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("preserves enter/exit symmetry and permutation invariance across syncCanvasAuras, placePresetCanvasZone, and togglePlacedAuraRegion", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          fc.constantFrom<PlacedZonePresetId>(...PLACED_ZONE_PRESET_IDS),
          fc.constantFrom("self:mode:inspire-courage", "self:mode:dirge-of-doom", "self:mode:banner", "self:mode:flagbearer"),
          fc.integer({ min: 0, max: 3 }),
          fc.integer({ min: 0, max: 3 }),
          fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 3, maxLength: 3 }),
          async (presetId, stanceMode, rx, ry, shuffleKeys) => {
            const bard = makeMockCanvasToken("t-bard", "Bard", {
              gridX: 2,
              gridY: 2,
              disposition: 1,
              classes: { bard: { level: 8 }, cavalier: { level: 8 } },
              flags: { "pf1-next": { activeStances: [] } },
            });
            const ally = makeMockCanvasToken("t-ally", "Ally", { gridX: 2 + rx, gridY: 2 + ry, disposition: 1 });
            const enemy = makeMockCanvasToken("t-foe", "Foe", { gridX: 2 + rx, gridY: 2, disposition: -1 });
            const { scene } = makeMockScene("scene-sym");
            const registry = new TokenSpatialRegistry();

            const runtime = {
              sceneId: "scene-sym",
              registry,
              game: { user: { isGM: true, isActiveGM: true }, combat: { round: 1 }, time: { worldTime: 60 } },
              canvas: { tokens: { placeables: [bard, ally, enemy] }, scene },
            };

            // 1. Clean baseline
            await syncCanvasAuras(runtime);
            for (const tok of [bard, ally, enemy]) {
              const st = registry.getTokenState({ sceneId: "scene-sym", tokenId: tok.id })!;
              expect(st.activeAuras).toHaveLength(0);
              expect(st.activeRules).toHaveLength(0);
              expect(st.appliedConditions).toHaveLength(0);
            }

            // 2. Enable stance + place preset region
            bard.actor.flags["pf1-next"].activeStances = [stanceMode];
            const placed = await placePresetCanvasZone(
              presetId,
              { scene, originPx: { x: 250, y: 250 }, disposition: "friendly", wisMod: 4 },
              runtime,
            );
            expect(placed.created).toBe(true);
            const activeSnapshot = Object.fromEntries(
              [bard, ally, enemy].map((tok) => [
                tok.id,
                structuredClone(tok.document.flags["pf1-next"]?.tokenSpatialProjection ?? null),
              ]),
            );

            // 3. Re-sync with shuffled placeables -> identical public projections & zero spurious doc.update writes!
            const updateCountsBefore = [bard, ally, enemy].map((t) => (t.document.update as ReturnType<typeof vi.fn>).mock.calls.length);
            const shuffledRuntime = {
              ...runtime,
              canvas: { tokens: { placeables: shuffleWithOrder([bard, ally, enemy], shuffleKeys) }, scene },
            };
            await syncCanvasAuras(shuffledRuntime);
            const updateCountsAfter = [bard, ally, enemy].map((t) => (t.document.update as ReturnType<typeof vi.fn>).mock.calls.length);
            for (let i = 0; i < 3; i += 1) {
              const tok = [bard, ally, enemy][i]!;
              expect(tok.document.flags["pf1-next"]?.tokenSpatialProjection ?? null).toEqual(activeSnapshot[tok.id]);
              expect(updateCountsAfter[i]).toBe(updateCountsBefore[i]);
            }

            // 4. Toggle region OFF & stance OFF -> clean zero-residual state
            const offRes = await togglePlacedAuraRegion(placed.region, false, runtime);
            expect(offRes.toggled).toBe(true);
            expect(offRes.active).toBe(false);
            bard.actor.flags["pf1-next"].activeStances = [];
            await syncCanvasAuras(runtime);

            for (const tok of [bard, ally, enemy]) {
              const st = registry.getTokenState({ sceneId: "scene-sym", tokenId: tok.id })!;
              expect(st.activeAuras).toHaveLength(0);
              expect(st.activeRules).toHaveLength(0);
              expect(st.appliedConditions).toHaveLength(0);
              const proj = tok.document.flags["pf1-next"]?.tokenSpatialProjection;
              expect(proj.activeAuraIds).toEqual([]);
              expect(proj.activeRules).toEqual([]);
              expect(proj.appliedConditions).toEqual([]);
              // Zero legacy actor-wide mutations
              expect(tok.actor.update).not.toHaveBeenCalled();
            }

            // 5. Toggle region back ON & stance back ON -> exact active snapshot restored
            bard.actor.flags["pf1-next"].activeStances = [stanceMode];
            await togglePlacedAuraRegion(placed.region, true, runtime);
            for (const tok of [bard, ally, enemy]) {
              expect(tok.document.flags["pf1-next"]?.tokenSpatialProjection ?? null).toEqual(activeSnapshot[tok.id]);
            }
          },
        ),
        { baseRuns: 80, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  Invariant 2: Two-Pass AMF Conservation (CRB p. 241)                     */
  /* ------------------------------------------------------------------------ */
  describe("F11.2 — Two-Pass Antimagic Field Conservation & Multi-Square Immunity (CRB p. 241)", () => {
    it("suppresses all magical (Su/Sp/spell/magic-item) token auras & placed Regions whenever AMF covers emitter or target, while Ex & mundane survive", () => {
      const scenarioArb = fc.record({
        amfHost: fc.constantFrom<"token" | "placed">("token", "placed"),
        amfCovers: fc.constantFrom<"emitter" | "target" | "both">("emitter", "target", "both"),
        amfRadiusFt: fc.constantFrom(10, 15),
        magicalPowerType: fc.constantFrom(...MAGICAL_POWER_TYPES),
        nonMagicalPowerType: fc.constantFrom(...NON_MAGICAL_POWER_TYPES),
        magicalPlacedPreset: fc.constantFrom<PlacedZonePresetId>(
          "guarded-hearth",
          "consecrate",
          "desecrate",
          "silence",
          "fog-cloud",
          "obscuring-mist",
          "stinking-cloud",
          "deeper-darkness",
        ),
        emitterIsPlaced: fc.boolean(),
      });

      assertFuzz(
        fc.property(scenarioArb, (s) => {
          // Place emitter at (0, 0) and target at (6, 0) = 30 ft apart so AMF (10-15 ft) can selectively cover emitter, target, or both!
          const emitterTok: SpatialToken = { id: "tok-emit", name: "Emitter", x: 0, y: 0, disposition: "friendly" };
          const targetTok: SpatialToken = { id: "tok-tgt", name: "Target", x: 6, y: 0, disposition: "friendly" };
          const foeTok: SpatialToken = { id: "tok-foe", name: "Foe", x: 6, y: 0, disposition: "hostile" };
          const amfCarrierE: SpatialToken = { id: "tok-amf-e", name: "AMF-E", x: 0, y: 0, disposition: "neutral" };
          const amfCarrierT: SpatialToken = { id: "tok-amf-t", name: "AMF-T", x: 6, y: 0, disposition: "neutral" };

          const tokens: SpatialToken[] = [emitterTok, targetTok, foeTok];
          const amfAuras: SpatialAuraSource[] = [];

          const addAmfAt = (label: string, gx: number, gy: number, carrier: SpatialToken) => {
            if (s.amfHost === "token") {
              tokens.push(carrier);
              amfAuras.push(createAntimagicField(carrier.id, { id: `amf:${label}`, radiusFt: s.amfRadiusFt }));
            } else {
              amfAuras.push(
                createPlacedCanvasAura({
                  id: `amf:placed:${label}`,
                  regionId: `amf-reg-${label}`,
                  slug: "antimagic-field",
                  label: "Placed Antimagic Field",
                  origin: { x: gx, y: gy, disposition: "neutral" },
                  radiusFt: s.amfRadiusFt,
                  affects: "all",
                  suppressesMagic: true,
                  powerType: "spell",
                }),
              );
            }
          };

          if (s.amfCovers === "emitter" || s.amfCovers === "both") {
            addAmfAt("emit", 0, 0, amfCarrierE);
          }
          if (s.amfCovers === "target" || s.amfCovers === "both") {
            addAmfAt("tgt", 6, 0, amfCarrierT);
          }

          // Magical aura (radius 40 ft covers target at 30 ft)
          const magicalAura: SpatialAuraSource = s.emitterIsPlaced
            ? createPlacedZoneAuraFromPreset(s.magicalPlacedPreset, {
                regionId: "reg-mag",
                origin: { x: 0, y: 0, disposition: "friendly" },
                radiusFt: 40,
              })
            : {
                id: "aura:mag-custom",
                emitterTokenId: emitterTok.id,
                powerType: s.magicalPowerType,
                rule: {
                  key: "Aura",
                  id: "aura:mag-custom",
                  label: "Magical Test Aura",
                  sourceTag: "test:magical",
                  specificityTier: SpecificityTier.CLASS_FEATURE,
                  slug: "magical-test-aura",
                  radiusFt: 40,
                  shape: "emanation",
                  affects: "self-and-allies",
                  requiresLineOfEffect: true,
                  suppressesMagic: false,
                  powerType: s.magicalPowerType,
                  effects: [
                    {
                      inlineRules: [
                        {
                          key: "FlatModifier",
                          id: "mod:mag",
                          label: "Mag +2",
                          sourceTag: "test:magical",
                          selector: "attack",
                          value: 2,
                          bonusType: "morale",
                        },
                      ],
                    },
                  ],
                },
              };

          // Non-magical Ex / mundane auras (Banner, Flagbearer, Demoralize Zone, and custom mundane)
          const bannerAura = createCavalierBanner(emitterTok.id, 10, { radiusFt: 60 });
          const flagbearerAura = createFlagbearerAura(emitterTok.id, { radiusFt: 40 });
          const demoralizeZone = createPlacedZoneAuraFromPreset("demoralize-zone", {
            regionId: "reg-demoralize",
            origin: { x: 0, y: 0, disposition: "friendly" },
            radiusFt: 40,
          });
          const customMundaneAura = createPlacedCanvasAura({
            regionId: "reg-mundane",
            slug: "mundane-zone",
            label: "Mundane Zone",
            origin: { x: 0, y: 0, disposition: "friendly" },
            radiusFt: 40,
            affects: "self-and-allies",
            powerType: s.nonMagicalPowerType,
            inlineRules: [
              {
                key: "FlatModifier",
                id: "mod:mundane",
                label: "Mundane +1",
                sourceTag: "test:mundane",
                selector: "attack",
                value: 1,
                bonusType: "circumstance",
              },
            ],
          });

          const evaluation = evaluateSpatialAuras(
            tokens,
            [...amfAuras, magicalAura, bannerAura, flagbearerAura, demoralizeZone, customMundaneAura],
            5,
          );

          const targetState = evaluation.byTokenId[targetTok.id]!;
          const foeState = evaluation.byTokenId[foeTok.id]!;

          // Magical aura MUST be suppressed on target with exact expected reason!
          expect(isSuppressedByAntimagic(magicalAura.powerType)).toBe(true);
          expect(targetState.activeAuras.some((a) => a.auraId === magicalAura.id)).toBe(false);
          const expectedReason = s.amfCovers === "target"
            ? "target-in-antimagic-field"
            : "emitter-in-antimagic-field";
          expect(
            targetState.suppressedAuras.some(
              (sup) => sup.auraId === magicalAura.id && sup.reason === expectedReason,
            ),
          ).toBe(true);

          // All Ex / mundane auras MUST survive completely unaffected!
          expect(targetState.activeAuras.some((a) => a.slug === "cavalier-banner")).toBe(true);
          expect(targetState.activeAuras.some((a) => a.slug === "flagbearer")).toBe(true);
          expect(targetState.activeAuras.some((a) => a.slug === "mundane-zone")).toBe(true);
          expect(foeState.activeAuras.some((a) => a.slug === "demoralize-zone")).toBe(true);
          expect(foeState.appliedConditions).toContain("shaken");
          expect(targetState.suppressedAuras.some((sup) => sup.slug === "cavalier-banner")).toBe(false);
          expect(targetState.suppressedAuras.some((sup) => sup.slug === "flagbearer")).toBe(false);
          expect(targetState.suppressedAuras.some((sup) => sup.slug === "mundane-zone")).toBe(false);
          expect(foeState.suppressedAuras.some((sup) => sup.slug === "demoralize-zone")).toBe(false);

          // Helper filterEffectsForAntimagic agrees with powerType classification
          const mixed = ALL_POWER_TYPES.map((pt) => ({ powerType: pt }));
          const filtered = filterEffectsForAntimagic(mixed, true);
          expect(filtered.active.map((x) => x.powerType).sort()).toEqual(["Ex", "mundane"]);
          expect(filtered.suppressed.map((x) => x.powerType).sort()).toEqual(["Sp", "Su", "magic-item", "spell"]);
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("enforces directional cone AMF geometry against placed magical Regions (never suppressing regions outside the AMF cone)", () => {
      assertFuzz(
        fc.property(
          fc.constantFrom(0, 90, 180, 270),
          fc.constantFrom(60, 90),
          fc.integer({ min: 1, max: 2 }),
          (facingDeg, coneAngleDeg, distSq) => {
            const rad = (facingDeg * Math.PI) / 180;
            const oppRad = ((facingDeg + 180) * Math.PI) / 180;
            const inX = Math.round(5 + Math.cos(rad) * distSq);
            const inY = Math.round(5 + Math.sin(rad) * distSq);
            const outX = Math.round(5 + Math.cos(oppRad) * distSq);
            const outY = Math.round(5 + Math.sin(oppRad) * distSq);

            const amfEmitter: SpatialToken = {
              id: "t-amf",
              name: "Cone AMF Emitter",
              x: 5,
              y: 5,
              disposition: "neutral",
              facingDeg,
            };
            // Target far outside AMF radius (at x=10, y=5 -> 25 ft away), inside both placed regions' 40 ft radius
            const target: SpatialToken = { id: "t-pc", name: "PC", x: 10, y: 5, disposition: "friendly" };

            const coneAmf: SpatialAuraSource = {
              id: "aura:cone-amf",
              emitterTokenId: amfEmitter.id,
              powerType: "spell",
              coneAngleDeg,
              rule: {
                key: "Aura",
                id: "aura:cone-amf",
                label: "Antimagic Cone",
                sourceTag: "spell:antimagic-cone",
                specificityTier: SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA,
                slug: "antimagic-cone",
                radiusFt: 15,
                shape: "cone",
                affects: "all",
                requiresLineOfEffect: true,
                suppressesMagic: true,
                powerType: "spell",
                effects: [],
              },
            };

            const regionInCone = createPlacedZoneAuraFromPreset("guarded-hearth", {
              regionId: "reg-in-cone",
              origin: { x: inX, y: inY, disposition: "friendly" },
              radiusFt: 45,
            });
            const regionBehindCone = createPlacedZoneAuraFromPreset("guarded-hearth", {
              regionId: "reg-behind-cone",
              origin: { x: outX, y: outY, disposition: "friendly" },
              radiusFt: 45,
            });

            const res = evaluateSpatialAuras([amfEmitter, target], [coneAmf, regionInCone, regionBehindCone], 5);
            const pcState = res.byTokenId[target.id]!;

            // Region inside the AMF cone is suppressed; region BEHIND the cone MUST stay active!
            expect(pcState.suppressedAuras.some((s) => s.auraId === regionInCone.id)).toBe(true);
            expect(pcState.activeAuras.some((a) => a.auraId === regionInCone.id)).toBe(false);
            expect(pcState.activeAuras.some((a) => a.auraId === regionBehindCone.id)).toBe(true);
            expect(pcState.suppressedAuras.some((s) => s.auraId === regionBehindCone.id)).toBe(false);
          },
        ),
        { baseRuns: 100, fileHint: FILE_HINT },
      );
    });

    it("keeps multi-square creatures extending outside AMF unaffected while suppressing fully encompassed multi-square creatures (CRB p. 241)", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 2, max: 4 }),
          fc.integer({ min: 1, max: 4 }),
          fc.integer({ min: -4, max: 4 }),
          fc.integer({ min: -4, max: 4 }),
          fc.constantFrom(5, 10, 15),
          (tW, tH, tx, ty, amfRadiusFt) => {
            const amfEmitter: SpatialToken = { id: "t-amf", name: "Wizard", x: 0, y: 0, disposition: "neutral" };
            const buffEmitter: SpatialToken = { id: "t-bard", name: "Bard", x: 12, y: 0, disposition: "friendly" };
            const bigTarget: SpatialToken = {
              id: "t-big",
              name: "Giant",
              x: tx,
              y: ty,
              footprintSquares: tW,
              footprintHeightSquares: tH,
              disposition: "friendly",
            };

            const amf = createAntimagicField(amfEmitter.id, { radiusFt: amfRadiusFt });
            const magicBuff = createBardicInspireCourage(buffEmitter.id, 2, { radiusFt: 100 });
            const exBuff = createFlagbearerAura(buffEmitter.id, { radiusFt: 100 });

            const res = evaluateSpatialAuras([amfEmitter, buffEmitter, bigTarget], [amf, magicBuff, exBuff], 5);
            const state = res.byTokenId[bigTarget.id]!;

            const minDist = measurePF1eDistanceFt(amfEmitter, bigTarget, 5);
            const fullyCovered = doesAuraFullyEncompassTarget(amfEmitter, bigTarget, amfRadiusFt, 5);

            // Independently verify full-encompassment across every occupied square
            let allSquaresInside = true;
            for (let dx = 0; dx < tW; dx += 1) {
              for (let dy = 0; dy < tH; dy += 1) {
                const sqDist = measurePF1eDistanceFt(amfEmitter, { x: tx + dx, y: ty + dy, elevationFt: 0 }, 5);
                if (sqDist > amfRadiusFt) allSquaresInside = false;
              }
            }
            expect(fullyCovered).toBe(allSquaresInside);

            if (fullyCovered) {
              expect(state.inAntimagicField).toBe(true);
              expect(state.partiallyOverlapsAntimagicField).toBe(false);
              expect(state.activeAuras.some((a) => a.auraId === magicBuff.id)).toBe(false);
              expect(state.suppressedAuras.some((s) => s.auraId === magicBuff.id)).toBe(true);
            } else if (minDist <= amfRadiusFt) {
              // CRB p. 241: partially outside AMF -> completely unaffected!
              expect(state.inAntimagicField).toBe(false);
              expect(state.partiallyOverlapsAntimagicField).toBe(true);
              expect(state.activeAuras.some((a) => a.auraId === magicBuff.id)).toBe(true);
              expect(state.suppressedAuras.some((s) => s.auraId === magicBuff.id)).toBe(false);
            } else {
              expect(state.inAntimagicField).toBe(false);
              expect(state.partiallyOverlapsAntimagicField).toBe(false);
              expect(state.activeAuras.some((a) => a.auraId === magicBuff.id)).toBe(true);
            }

            // Ex aura always survives regardless of AMF coverage
            expect(state.activeAuras.some((a) => a.auraId === exBuff.id)).toBe(true);
          },
        ),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  Invariant 3: Canonical Slug Deduplication & _preparePf1eNext Merge      */
  /* ------------------------------------------------------------------------ */
  describe("F11.3 — Canonical Slug Deduplication & _preparePf1eNext Stance/RollOption Merge", () => {
    const savedRestore: { fn: (() => void) | null } = { fn: null };
    let ActorPFProto: { _preparePf1eNext: (this: any, spatialOptions?: Record<string, unknown>) => void } | null = null;

    beforeAll(async () => {
      savedRestore.fn = installFoundryModuleShims();
      const g = globalThis as Record<string, any>;
      g.pf1 = {
        const: { SYSTEM_ID: "pf1-next" },
        settings: { fractional: false },
        utils: { Size: { getKey: () => "med" } },
        config: {},
      };
      // @ts-expect-error -- PF1 core .mjs runtime module without standalone .d.mts
      const mod = await import("../../module/documents/actor.mjs");
      ActorPFProto = mod.ActorPF.prototype;
    });

    afterAll(() => {
      savedRestore.fn?.();
    });

    interface StanceDedupeCase {
      readonly mode: string;
      readonly canonicalSlug: string;
      readonly stage4Slugs: readonly string[];
      readonly buffName: string;
      readonly featName: string;
      readonly classes: Record<string, { level: number }>;
    }

    const STANCE_DEDUPE_CASES: readonly StanceDedupeCase[] = [
      {
        mode: "self:mode:inspire-courage",
        canonicalSlug: "bard-inspire-courage",
        stage4Slugs: ["inspire-courage", "bard-inspire-courage"],
        buffName: "Inspire Courage",
        featName: "Inspire Courage",
        classes: { bard: { level: 11 } },
      },
      {
        mode: "self:mode:inspire-greatness",
        canonicalSlug: "bard-inspire-greatness",
        stage4Slugs: ["inspire-greatness", "bard-inspire-greatness"],
        buffName: "Inspire Greatness",
        featName: "Inspire Greatness",
        classes: { bard: { level: 10 } },
      },
      {
        mode: "self:mode:inspire-heroics",
        canonicalSlug: "bard-inspire-heroics",
        stage4Slugs: ["inspire-heroics", "bard-inspire-heroics"],
        buffName: "Inspire Heroics",
        featName: "Inspire Heroics",
        classes: { bard: { level: 15 } },
      },
      {
        mode: "self:mode:dirge-of-doom",
        canonicalSlug: "bard-dirge-of-doom",
        stage4Slugs: ["dirge-of-doom", "bard-dirge-of-doom"],
        buffName: "Dirge of Doom",
        featName: "Dirge of Doom",
        classes: { bard: { level: 8 } },
      },
      {
        mode: "self:mode:inspired-rage",
        canonicalSlug: "skald-inspired-rage",
        stage4Slugs: ["inspired-rage", "skald-inspired-rage"],
        buffName: "Inspired Rage",
        featName: "Inspired Rage",
        classes: { skald: { level: 8 } },
      },
      {
        mode: "self:mode:banner",
        canonicalSlug: "cavalier-banner",
        stage4Slugs: ["banner", "cavalier-banner", "samurai-banner"],
        buffName: "Banner",
        featName: "Banner",
        classes: { cavalier: { level: 10 } },
      },
      {
        mode: "self:mode:flagbearer",
        canonicalSlug: "flagbearer",
        stage4Slugs: ["flagbearer", "feat-flagbearer"],
        buffName: "Flagbearer",
        featName: "Flagbearer",
        classes: { fighter: { level: 6 } },
      },
      {
        mode: "self:mode:aura-of-justice",
        canonicalSlug: "paladin-aura-of-justice",
        stage4Slugs: ["aura-of-justice", "paladin-aura-of-justice"],
        buffName: "Aura of Justice",
        featName: "Aura of Justice",
        classes: { paladin: { level: 11 } },
      },
      {
        mode: "self:ability:destructive-aura",
        canonicalSlug: "destructive-aura",
        stage4Slugs: ["destructive-aura"],
        buffName: "Destructive Aura",
        featName: "Destructive Aura",
        classes: { cleric: { level: 8 } },
      },
      {
        mode: "self:ability:deflection-aura",
        canonicalSlug: "deflection-aura",
        stage4Slugs: ["deflection-aura"],
        buffName: "Deflection Aura",
        featName: "Deflection Aura",
        classes: { cleric: { level: 8 } },
      },
      {
        mode: "self:ability:aura-of-protection-domain-power",
        canonicalSlug: "aura-of-protection",
        stage4Slugs: ["aura-of-protection", "aura-of-protection-domain-power", "aura-of-protection-blessing"],
        buffName: "Aura of Protection",
        featName: "Aura of Protection",
        classes: { cleric: { level: 8 } },
      },
      {
        mode: "self:ability:aura-of-heroism",
        canonicalSlug: "aura-of-heroism",
        stage4Slugs: ["aura-of-heroism"],
        buffName: "Aura of Heroism",
        featName: "Aura of Heroism",
        classes: { cleric: { level: 8 } },
      },
      {
        mode: "self:ability:aura-of-menace",
        canonicalSlug: "aura-of-menace",
        stage4Slugs: ["aura-of-menace"],
        buffName: "Aura of Menace",
        featName: "Aura of Menace",
        classes: { cleric: { level: 8 } },
      },
      {
        mode: "self:ability:protective-ward",
        canonicalSlug: "protective-ward",
        stage4Slugs: ["protective-ward"],
        buffName: "Protective Ward",
        featName: "Protective Ward",
        classes: { wizard: { level: 10 } },
      },
    ];

    it("deduplicates Stance Dock auras against Stage 4 derived.auras, flag emittedAuras, and active Buff/Feat items with zero double-stacking", () => {
      assertFuzz(
        fc.property(
          fc.constantFrom(...STANCE_DEDUPE_CASES),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.integer({ min: 0, max: 10 }),
          (spec, includeBuff, includeFeat, includeFlagAura, slugIdx) => {
            const stage4Slug = spec.stage4Slugs[slugIdx % spec.stage4Slugs.length]!;
            const items: any[] = [];
            if (includeBuff) {
              items.push({ type: "buff", name: spec.buffName, system: { active: true } });
            }
            if (includeFeat) {
              items.push({
                type: "feat",
                name: spec.featName,
                system: { disabled: false },
                flags: { "pf1-next": { auraActive: true } },
              });
            }

            const stage4AuraRule: AuraRule = {
              key: "Aura",
              id: `stage4:${stage4Slug}`,
              label: `Stage 4 ${spec.buffName}`,
              sourceTag: `stage4:${stage4Slug}`,
              slug: stage4Slug,
              radiusFt: 30,
              shape: "emanation",
              affects: "self-and-allies",
              requiresLineOfEffect: true,
              effects: [
                {
                  inlineRules: [
                    {
                      key: "FlatModifier",
                      id: `stage4:mod:${stage4Slug}`,
                      label: "Duplicate Stage4 Bonus",
                      sourceTag: `stage4:${stage4Slug}`,
                      selector: "attack",
                      value: 1,
                      bonusType: "untyped",
                    },
                  ],
                },
              ],
            };

            const emitter = makeMockCanvasToken("t-emit", "Emitter", {
              gridX: 0,
              gridY: 0,
              disposition: 1,
              classes: spec.classes,
              items,
              flags: {
                "pf1-next": {
                  activeStances: [spec.mode],
                  ...(includeFlagAura
                    ? {
                        emittedAuras: [
                          {
                            id: `flag:${stage4Slug}`,
                            rule: stage4AuraRule,
                            powerType: "Su",
                          },
                        ],
                      }
                    : {}),
                },
              },
              stage4Auras: [stage4AuraRule],
            });

            const sources = collectTokenAuraSources(emitter, emitter.actor);
            // Must emit EXACTLY ONE canonical aura (never duplicated by Stage 4, emittedAuras, Buff, or Feat!)
            expect(sources).toHaveLength(1);
            expect(sources[0]!.rule.slug).toBe(spec.canonicalSlug);

            // Compare emitted rules alone vs duplicated baseline through Stage-4 pipeline -> zero double-stacking!
            const baselineEmitter = makeMockCanvasToken("t-emit", "Emitter", {
              gridX: 0,
              gridY: 0,
              disposition: 1,
              classes: spec.classes,
              flags: { "pf1-next": { activeStances: [spec.mode] } },
            });
            const baselineSources = collectTokenAuraSources(baselineEmitter, baselineEmitter.actor);
            expect(baselineSources).toHaveLength(1);

            const allyTok: SpatialToken = { id: "t-ally", name: "Ally", x: 1, y: 0, disposition: "friendly" };
            const emitTok: SpatialToken = { id: "t-emit", name: "Emitter", x: 0, y: 0, disposition: "friendly" };
            const foeTok: SpatialToken = { id: "t-foe", name: "Foe", x: 1, y: 0, disposition: "hostile" };

            const evalDup = evaluateSpatialAuras([emitTok, allyTok, foeTok], sources, 5);
            const evalBase = evaluateSpatialAuras([emitTok, allyTok, foeTok], baselineSources, 5);

            const prepDup = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
              actorId: "ally",
              rulesetVariant: "paizo_1pp",
              rules: [...evalDup.byTokenId["t-ally"]!.activeRules],
              baseRollContext: createRollContext(),
              baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 12, cha: 12 },
              bab: 5,
            });
            const prepBase = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
              actorId: "ally",
              rulesetVariant: "paizo_1pp",
              rules: [...evalBase.byTokenId["t-ally"]!.activeRules],
              baseRollContext: createRollContext(),
              baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 12, cha: 12 },
              bab: 5,
            });

            expect(prepDup.stage4.derived.ac.normal).toBe(prepBase.stage4.derived.ac.normal);
            expect(prepDup.stage4.derived.saves).toEqual(prepBase.stage4.derived.saves);
            expect(prepDup.stage4.derived.attack.melee).toBe(prepBase.stage4.derived.attack.melee);
            expect(prepDup.stage4.derived.damage.melee).toBe(prepBase.stage4.derived.damage.melee);
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("keeps ActorPF._preparePf1eNext activeStances/rollOptions merge in strict parity with collectTokenAuraSources", () => {
      const MODE_KEYS = [
        "self:mode:inspire-courage",
        "self:mode:dirge-of-doom",
        "self:mode:banner",
        "self:mode:flagbearer",
      ] as const;

      const toggleValArb = fc.constantFrom<boolean | undefined>(true, false, undefined);
      const padArb = fc.constantFrom("", " ", "  ");

      assertFuzz(
        fc.property(
          fc.subarray([...MODE_KEYS]),
          fc.record({
            ic: toggleValArb,
            dod: toggleValArb,
            ban: toggleValArb,
            flag: toggleValArb,
          }),
          fc.boolean(),
          padArb,
          padArb,
          (activeStancesRaw, overrides, useLegacyNamespace, stancePad, optPad) => {
            const activeStances = activeStancesRaw.map((k) => `${stancePad}${k}${stancePad}`);
            const rollOptionsObj: Record<string, unknown> = {};
            const mapEntries: Array<[string, boolean | undefined]> = [
              ["self:mode:inspire-courage", overrides.ic],
              ["self:mode:dirge-of-doom", overrides.dod],
              ["self:mode:banner", overrides.ban],
              ["self:mode:flagbearer", overrides.flag],
            ];
            for (const [k, v] of mapEntries) {
              if (v !== undefined) {
                rollOptionsObj[`${optPad}${k}${optPad}`] = v;
              } else {
                // Explicitly include an `undefined` property to fuzz stale/unset flag keys!
                rollOptionsObj[k] = undefined;
              }
            }

            const flags: Record<string, any> = useLegacyNamespace
              ? {
                  "pf1-next": { activeStances },
                  pf1: { rollOptions: rollOptionsObj },
                }
              : {
                  "pf1-next": { activeStances, rollOptions: rollOptionsObj },
                };

            const rollOptionRules: PF1RuleElementSource[] = MODE_KEYS.map((mode) => ({
              key: "RollOption",
              id: `ro:${mode}`,
              label: mode,
              sourceTag: `test:${mode}`,
              domain: "all",
              option: mode,
              toggleable: true,
              defaultValue: false,
            }));

            const mockActor: Record<string, any> = {
              id: "actor-merge",
              uuid: "Actor.actor-merge",
              name: "MergeTester",
              classes: { bard: { level: 8 }, cavalier: { level: 8 } },
              statuses: new Set<string>(),
              flags: structuredClone(flags),
              system: {
                attributes: {
                  hp: { value: 30, max: 30 },
                  bab: { total: 6 },
                  savingThrows: { fort: { base: 2 }, ref: { base: 6 }, will: { base: 6 } },
                },
                abilities: {
                  str: { value: 12, total: 12, damage: 0, penalty: 0, mod: 1 },
                  dex: { value: 14, total: 14, damage: 0, penalty: 0, mod: 2 },
                  con: { value: 12, total: 12, damage: 0, penalty: 0, mod: 1 },
                  int: { value: 10, total: 10, damage: 0, penalty: 0, mod: 0 },
                  wis: { value: 10, total: 10, damage: 0, penalty: 0, mod: 0 },
                  cha: { value: 16, total: 16, damage: 0, penalty: 0, mod: 3 },
                },
                traits: { size: "med" },
                details: { level: { value: 8 } },
              },
              items: [
                {
                  id: "feat-stances",
                  name: "Stance Pack",
                  type: "feat",
                  system: { disabled: false, rules: rollOptionRules },
                },
              ],
            };

            // Execute real ActorPF.prototype._preparePf1eNext
            ActorPFProto!._preparePf1eNext.call(mockActor);
            const activeInPipeline: ReadonlySet<string> = mockActor.pf1eNext.stage1.activeOptions;

            // Execute real collectTokenAuraSources on the exact same flags
            const tok = {
              id: "tok-merge",
              name: "MergeTester",
              document: { id: "tok-merge", x: 0, y: 0, width: 1, height: 1, disposition: 1, hidden: false, flags: {} },
              actor: mockActor,
            };
            const emittedSlugs = new Set(collectTokenAuraSources(tok, mockActor).map((s) => s.rule.slug));

            const modeToSlug: Record<(typeof MODE_KEYS)[number], string> = {
              "self:mode:inspire-courage": "bard-inspire-courage",
              "self:mode:dirge-of-doom": "bard-dirge-of-doom",
              "self:mode:banner": "cavalier-banner",
              "self:mode:flagbearer": "flagbearer",
            };

            for (const mode of MODE_KEYS) {
              const expected =
                (mode === "self:mode:inspire-courage" ? overrides.ic
                  : mode === "self:mode:dirge-of-doom" ? overrides.dod
                    : mode === "self:mode:banner" ? overrides.ban
                      : overrides.flag) ?? activeStancesRaw.includes(mode);

              expect(activeInPipeline.has(mode)).toBe(expected);
              expect(emittedSlugs.has(modeToSlug[mode])).toBe(expected);
            }
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  Invariant 4: Spatial Isolation, Wall LoE & Directional Cones            */
  /* ------------------------------------------------------------------------ */
  describe("F11.4 — v14 Level Isolation, Wall Line-of-Effect & Directional Cone Geometry", () => {
    it("strictly isolates tokens and placed Regions across distinct v14 levelIds even at identical (x, y, elevation)", () => {
      assertFuzz(
        fc.property(
          fc.constantFrom<string | null>(null, "", "  ", "floor-1", " floor-1 ", "floor-2", "roof"),
          fc.constantFrom<string | null>(null, "", "  ", "floor-1", " floor-1 ", "floor-2", "roof"),
          fc.integer({ min: 0, max: 6 }),
          fc.integer({ min: 0, max: 6 }),
          (emitterLevel, targetLevel, x, y) => {
            const norm = (lv: string | null) => {
              if (typeof lv !== "string") return null;
              const t = lv.trim();
              return t.length > 0 ? t : null;
            };
            const sameLevel = norm(emitterLevel) === norm(targetLevel);

            const emitter: SpatialToken = {
              id: "t-emit",
              name: "Emitter",
              x,
              y,
              elevationFt: 0,
              levelId: emitterLevel,
              disposition: "friendly",
            };
            const target: SpatialToken = {
              id: "t-tgt",
              name: "Target",
              x,
              y,
              elevationFt: 0,
              levelId: targetLevel,
              disposition: "friendly",
            };

            expect(areTokensOnSameLevel(emitter, target)).toBe(sameLevel);

            const tokenAura = createPaladinAuraOfCourage(emitter.id, { radiusFt: 30 });
            const amfAura = createAntimagicField(emitter.id, { radiusFt: 30 });
            const placedZone = createPlacedZoneAuraFromPreset("guarded-hearth", {
              regionId: "reg-lv",
              origin: { x, y, elevationFt: 0, levelId: emitterLevel, disposition: "friendly" },
              radiusFt: 30,
            });
            const exAura = createFlagbearerAura(emitter.id, { radiusFt: 30 });

            const res = evaluateSpatialAuras([emitter, target], [tokenAura, amfAura, placedZone, exAura], 5);
            const targetState = res.byTokenId[target.id]!;

            if (!sameLevel) {
              expect(targetState.activeAuras).toHaveLength(0);
              expect(targetState.suppressedAuras).toHaveLength(0);
              expect(targetState.inAntimagicField).toBe(false);
            } else {
              expect(targetState.inAntimagicField).toBe(true);
              expect(targetState.activeAuras.some((a) => a.slug === "flagbearer")).toBe(true);
            }
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("blocks LoE-requiring token auras and placed Regions behind movement-occluding walls while allowing LoE-exempt auras and vertical bypasses", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 5 }),
          fc.integer({ min: 0, max: 5 }),
          fc.integer({ min: 2, max: 4 }),
          fc.boolean(),
          fc.boolean(),
          (x, y, gapSq, emitterIsPlaced, wallCoversElevation) => {
            const emitter: SpatialToken = {
              id: "t-emit",
              name: "Emitter",
              x,
              y,
              elevationFt: 10,
              disposition: "friendly",
            };
            const target: SpatialToken = {
              id: "t-tgt",
              name: "Target",
              x: x + gapSq,
              y,
              elevationFt: 10,
              disposition: "friendly",
            };

            const midX = x + 0.5 + gapSq / 2;
            const wall: LineOfEffectBlocker = {
              id: "wall-mid",
              x1: midX,
              y1: y - 2,
              x2: midX,
              y2: y + 3,
              blocksLineOfEffect: true,
              minElevationFt: wallCoversElevation ? 0 : 20,
              maxElevationFt: wallCoversElevation ? 20 : 40,
            };

            expect(findLineOfEffectBlocker(emitter, target, [wall]) !== null).toBe(wallCoversElevation);

            const loeRequiredAura: SpatialAuraSource = emitterIsPlaced
              ? createPlacedCanvasAura({
                  regionId: "reg-loe",
                  slug: "placed-loe",
                  label: "Placed LoE Zone",
                  origin: { x, y, elevationFt: 10, disposition: "friendly" },
                  radiusFt: 30,
                  affects: "self-and-allies",
                  requiresLineOfEffect: true,
                  powerType: "Ex",
                })
              : createFlagbearerAura(emitter.id, { radiusFt: 30 });

            const loeExemptAura: SpatialAuraSource = createPlacedCanvasAura({
              regionId: "reg-noloe",
              slug: "placed-no-loe",
              label: "Placed No-LoE Zone",
              origin: { x, y, elevationFt: 10, disposition: "friendly" },
              radiusFt: 30,
              affects: "self-and-allies",
              requiresLineOfEffect: false,
              powerType: "Ex",
            });

            const res = evaluateSpatialAuras([emitter, target], [loeRequiredAura, loeExemptAura], 5, {
              blockers: [wall],
            });
            const tgtState = res.byTokenId[target.id]!;

            // LoE-exempt aura ALWAYS penetrates walls
            expect(tgtState.activeAuras.some((a) => a.auraId === loeExemptAura.id)).toBe(true);

            if (wallCoversElevation) {
              expect(tgtState.activeAuras.some((a) => a.auraId === loeRequiredAura.id)).toBe(false);
              expect(tgtState.blockedByLineOfEffect.some((b) => b.auraId === loeRequiredAura.id)).toBe(true);
            } else {
              expect(tgtState.activeAuras.some((a) => a.auraId === loeRequiredAura.id)).toBe(true);
              expect(tgtState.blockedByLineOfEffect).toHaveLength(0);
            }
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("enforces exact directional cone geometry for arbitrary facingDeg and coneAngleDeg on both tokens and placed Regions", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: -720, max: 720 }),
          fc.constantFrom(30, 60, 90, 120, 180),
          fc.integer({ min: -4, max: 4 }),
          fc.integer({ min: -4, max: 4 }),
          fc.boolean(),
          (facingDeg, coneAngleDeg, dx, dy, isPlaced) => {
            fc.pre(dx !== 0 || dy !== 0);

            const emitter: SpatialToken = {
              id: "t-emit",
              name: "ConeEmitter",
              x: 5,
              y: 5,
              disposition: "friendly",
              facingDeg,
            };
            const target: SpatialToken = {
              id: "t-foe",
              name: "Target",
              x: 5 + dx,
              y: 5 + dy,
              disposition: "hostile",
            };

            const targetAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
            const normDelta = Math.abs((((targetAngleDeg - facingDeg) % 360) + 540) % 360 - 180);
            const expectedInside = normDelta <= coneAngleDeg / 2 + 1e-6;

            expect(isTargetInsideAuraCone(emitter, target, coneAngleDeg)).toBe(expectedInside);

            const coneAura: SpatialAuraSource = isPlaced
              ? createPlacedCanvasAura({
                  regionId: "reg-cone",
                  slug: "placed-cone",
                  label: "Placed Cone",
                  origin: { x: 5, y: 5, disposition: "friendly", facingDeg },
                  radiusFt: 40,
                  shape: "cone",
                  coneAngleDeg,
                  affects: "enemies",
                  powerType: "Ex",
                })
              : {
                  id: "aura:tok-cone",
                  emitterTokenId: emitter.id,
                  powerType: "Ex",
                  coneAngleDeg,
                  rule: {
                    key: "Aura",
                    id: "aura:tok-cone",
                    label: "Token Cone",
                    sourceTag: "test:cone",
                    slug: "tok-cone",
                    radiusFt: 40,
                    shape: "cone",
                    affects: "enemies",
                    requiresLineOfEffect: true,
                    suppressesMagic: false,
                    powerType: "Ex",
                    effects: [],
                  },
                };

            const res = evaluateSpatialAuras([emitter, target], [coneAura], 5);
            const hit = res.byTokenId[target.id]!.activeAuras.some((a) => a.auraId === coneAura.id);
            expect(hit).toBe(expectedInside);
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("enforces Foundry move-polygon wall LoE occlusion across both token emitters and placed Regions in syncCanvasAuras", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          fc.integer({ min: 0, max: 4 }),
          fc.integer({ min: 2, max: 5 }),
          fc.boolean(),
          fc.boolean(),
          async (baseX, gapSq, wallBlocksRay, requireLoE) => {
            const emitter = makeMockCanvasToken("t-emit", "Paladin", {
              gridX: baseX,
              gridY: 2,
              disposition: 1,
              items: [{ type: "feat", name: "Aura of Courage", system: {} }],
            });
            const ally = makeMockCanvasToken("t-ally", "Ally", {
              gridX: baseX + gapSq,
              gridY: 2,
              disposition: 1,
            });
            const wallX = (baseX + gapSq / 2) * 100 + 50;
            const { scene } = makeMockScene("scene-loe-bridge");
            const registry = new TokenSpatialRegistry();

            // Placed zone at emitter's square with configurable requiresLineOfEffect
            const regionDoc = {
              id: "reg-loe-1",
              name: "Placed Ward",
              visibility: 2,
              elevation: { bottom: 0, top: 20 },
              levels: [],
              shapes: [{ type: "circle", x: baseX * 100 + 50, y: 250, radius: 600 }],
              flags: {
                "pf1-next": {
                  placedAura: {
                    active: true,
                    slug: "placed-ward",
                    label: "Placed Ward",
                    originPx: { x: baseX * 100 + 50, y: 250 },
                    gridX: baseX,
                    gridY: 2,
                    radiusFt: 30,
                    disposition: "friendly",
                    affects: "self-and-allies",
                    requiresLineOfEffect: requireLoE,
                    powerType: "Ex",
                  },
                },
              },
            };
            scene.regions.push(regionDoc);

            const testCollision = (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
              if (!wallBlocksRay) return false;
              const minX = Math.min(p1.x, p2.x);
              const maxX = Math.max(p1.x, p2.x);
              return minX < wallX && maxX > wallX;
            };

            await syncCanvasAuras({
              sceneId: "scene-loe-bridge",
              registry,
              game: { user: { isGM: true, isActiveGM: true } },
              CONFIG: { Canvas: { polygonBackends: { move: { testCollision } } } },
              canvas: { tokens: { placeables: [emitter, ally] }, scene },
            });

            const allyState = registry.getTokenState({ sceneId: "scene-loe-bridge", tokenId: "t-ally" })!;
            const hasPlaced = allyState.activeAuras.some((a) => a.slug === "placed-ward");
            const hasPaladin = allyState.activeAuras.some((a) => a.slug === "paladin-aura-of-courage");

            if (wallBlocksRay) {
              expect(hasPaladin).toBe(false);
              expect(hasPlaced).toBe(!requireLoE);
            } else {
              expect(hasPlaced).toBe(true);
              // Paladin Aura of Courage has 10 ft radius (2 squares)
              expect(hasPaladin).toBe(gapSq * 5 <= 10);
            }
          },
        ),
        { baseRuns: 100, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  Invariant 5: Privacy Redaction (Hidden / SECRET Tokens & Regions)       */
  /* ------------------------------------------------------------------------ */
  describe("F11.5 — Privacy Redaction for Hidden / SECRET (-2) Token Emitters & Hidden Placed Regions", () => {
    it("redacts hidden / SECRET (-2) token emitters (including ID-less inline rules and mixed visible+hidden emitters) and blocks non-GM hover rings", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          hexCanaryArb,
          hexCanaryArb,
          fc.constantFrom<"hidden" | "secret" | "both">("hidden", "secret", "both"),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          async (hexTok, hexRule, stealthMode, omitRuleId, staleShowToPlayers, includeVisiblePeer) => {
            const secretTokenId = `tok-sec-${hexTok}`;
            const secretName = `PF1CANARY_EMITTER_${hexTok}`;
            const secretSlug = `pf1canary-slug-${hexRule.toLowerCase()}`;
            const secretLabel = `PF1CANARY_LABEL_${hexRule}`;
            const secretSourceTag = `pf1canary:src:${hexRule.toLowerCase()}`;

            const inlineRule: Record<string, unknown> = {
              key: "FlatModifier",
              ...(omitRuleId ? {} : { id: `pf1canary-rule-id-${hexRule}` }),
              label: secretLabel,
              sourceTag: secretSourceTag,
              selector: "all-saves",
              value: -2,
              bonusType: "penalty",
            };

            const customSecretAura = {
              id: `aura:${secretSlug}:${secretTokenId}`,
              emitterTokenId: secretTokenId,
              powerType: "Su",
              ...(staleShowToPlayers ? { showToPlayers: true } : {}),
              rule: {
                key: "Aura",
                id: `aura:${secretSlug}:${secretTokenId}`,
                label: secretLabel,
                sourceTag: secretSourceTag,
                slug: secretSlug,
                radiusFt: 20,
                shape: "emanation",
                affects: "enemies",
                requiresLineOfEffect: true,
                suppressesMagic: false,
                visual: { color: "#b85c6a", opacity: 0.2, showToPlayers: true },
                effects: [{ inlineRules: [inlineRule] }],
              },
            };

            const hiddenEmitter = makeMockCanvasToken(secretTokenId, secretName, {
              gridX: 0,
              gridY: 0,
              disposition: stealthMode === "hidden" ? -1 : -2,
              hidden: stealthMode === "hidden" || stealthMode === "both",
              secretHostile: true,
              docFlags: {
                // Seed a stale projection to verify hidden/SECRET tokens clear it!
                "pf1-next": { tokenSpatialProjection: { stale: true } },
              },
              flags: {
                "pf1-next": { emittedAuras: [customSecretAura] },
              },
            });

            const pc = makeMockCanvasToken("t-pc", "Valeros", { gridX: 1, gridY: 0, disposition: 1 });
            const placeables: MockCanvasToken[] = [hiddenEmitter, pc];

            // Optional visible peer emitter to verify visible auras are NOT erroneously redacted
            if (includeVisiblePeer) {
              const paladin = makeMockCanvasToken("t-pal", "Seelah", {
                gridX: 1,
                gridY: 1,
                disposition: 1,
                items: [{ type: "feat", name: "Aura of Courage", system: {} }],
              });
              placeables.push(paladin);
            }

            // 1. Hover rings: non-GM MUST see ZERO rings; GM positive control sees the ring
            const playerRings = getVisibleHoverAurasForToken(hiddenEmitter, { game: { user: { isGM: false } } });
            const gmRings = getVisibleHoverAurasForToken(hiddenEmitter, { game: { user: { isGM: true } } });
            expect(playerRings).toHaveLength(0);
            expect(gmRings.length).toBeGreaterThanOrEqual(1);

            // 2. Non-GM syncCanvasAuras fails closed with zero writes
            const registry = new TokenSpatialRegistry();
            const nonGmSync = await syncCanvasAuras({
              sceneId: "scene-priv",
              registry,
              game: { user: { isGM: false, isActiveGM: false } },
              canvas: { tokens: { placeables }, scene: { id: "scene-priv", grid: { size: 100, distance: 5 }, regions: [] } },
            });
            expect(nonGmSync.synced).toBe(false);

            // 3. Active GM sync
            const gmSync = await syncCanvasAuras({
              sceneId: "scene-priv",
              registry,
              game: { user: { isGM: true, isActiveGM: true } },
              canvas: { tokens: { placeables }, scene: { id: "scene-priv", grid: { size: 100, distance: 5 }, regions: [] } },
            });
            expect(gmSync.synced).toBe(true);

            // Hidden/SECRET emitter token has NO public projection (and stale projection was cleared!)
            expect(registry.getPublicProjection({ sceneId: "scene-priv", tokenId: secretTokenId })).toBeNull();
            expect(hiddenEmitter.document.flags["pf1-next"]?.tokenSpatialProjection).toBeUndefined();

            // GM-private state on PC DOES have the mechanical aura
            const pcGmState = registry.getTokenState({ sceneId: "scene-priv", tokenId: "t-pc" })!;
            expect(pcGmState.activeAuras.some((a) => a.emitterTokenId === secretTokenId)).toBe(true);

            // Public projection on PC MUST NOT leak any canary (tokenId, name, slug, label, sourceTag, ruleId)
            const pcProj = pc.document.flags["pf1-next"]?.tokenSpatialProjection;
            expect(pcProj).toBeTruthy();
            expect(pcProj.activeAuraIds).toContain("aura:hidden");
            const projJson = JSON.stringify(pcProj);
            expect(projJson).not.toContain(secretTokenId);
            expect(projJson).not.toContain(secretName);
            expect(projJson).not.toContain(secretSlug);
            expect(projJson).not.toContain(secretLabel);
            expect(projJson).not.toContain(secretSourceTag);
            expect(projJson).not.toContain(hexTok);
            expect(projJson).not.toContain(hexRule);

            // Positive control: visible Paladin peer's aura remains unredacted when present
            if (includeVisiblePeer) {
              expect(pcProj.activeAuraIds).toContain("aura:paladin-courage:t-pal");
            }
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("redacts hidden / visibility-0 / SECRET placed Regions from non-GM projections and showToPlayers metadata", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          hexCanaryArb,
          hexCanaryArb,
          fc.constantFrom<"flag-hidden" | "visibility-0" | "secret-disposition">("flag-hidden", "visibility-0", "secret-disposition"),
          fc.boolean(),
          fc.boolean(),
          async (hexReg, hexRule, hideKind, omitRuleId, staleShowToPlayers) => {
            const regionId = `reg-sec-${hexReg}`;
            const secretName = `PF1CANARY_REGION_${hexReg}`;
            const secretSlug = `pf1canary-zone-${hexRule.toLowerCase()}`;
            const secretLabel = `PF1CANARY_ZONE_LABEL_${hexRule}`;
            const secretSourceTag = `pf1canary:zone:${hexRule.toLowerCase()}`;

            const inlineRule: Record<string, unknown> = {
              key: "FlatModifier",
              ...(omitRuleId ? {} : { id: `pf1canary-reg-rule-${hexRule}` }),
              label: secretLabel,
              sourceTag: secretSourceTag,
              selector: "attack",
              value: -2,
              bonusType: "penalty",
            };

            const regionDoc = {
              id: regionId,
              name: secretName,
              visibility: hideKind === "visibility-0" ? 0 : 2,
              elevation: { bottom: 0, top: 20 },
              levels: [],
              shapes: [{ type: "circle", x: 50, y: 50, radius: 400 }],
              flags: {
                "pf1-next": {
                  placedAura: {
                    active: true,
                    slug: secretSlug,
                    label: secretLabel,
                    sourceTag: secretSourceTag,
                    gridX: 0,
                    gridY: 0,
                    radiusFt: 20,
                    disposition: hideKind === "secret-disposition" ? "secret" : "hostile",
                    secretHostile: true,
                    affects: "enemies",
                    powerType: "Su",
                    hidden: hideKind === "flag-hidden",
                    ...(staleShowToPlayers ? { showToPlayers: true } : {}),
                    inlineRules: [inlineRule],
                  },
                },
              },
            };

            const scene = {
              id: "scene-priv-reg",
              grid: { size: 100, distance: 5 },
              regions: [regionDoc],
            };

            // 1. Collected region source MUST never advertise `showToPlayers: true` when hidden
            const regionSources = collectSceneRegionAuraSources(scene, 100, 5);
            expect(regionSources).toHaveLength(1);
            expect(regionSources[0]!.showToPlayers).toBe(false);

            // 2. Sync onto visible PC -> mechanical effect applies, zero region canary strings leak
            const pc = makeMockCanvasToken("t-pc", "Valeros", { gridX: 1, gridY: 0, disposition: 1 });
            const registry = new TokenSpatialRegistry();
            await syncCanvasAuras({
              sceneId: "scene-priv-reg",
              registry,
              game: { user: { isGM: true, isActiveGM: true } },
              canvas: { tokens: { placeables: [pc] }, scene },
            });

            const pcGmState = registry.getTokenState({ sceneId: "scene-priv-reg", tokenId: "t-pc" })!;
            expect(pcGmState.activeAuras.some((a) => a.emitterTokenId === `region:${regionId}`)).toBe(true);

            const pcProj = pc.document.flags["pf1-next"]?.tokenSpatialProjection;
            expect(pcProj).toBeTruthy();
            expect(pcProj.activeAuraIds).toContain("aura:hidden");
            const projJson = JSON.stringify(pcProj);
            expect(projJson).not.toContain(regionId);
            expect(projJson).not.toContain(`region:${regionId}`);
            expect(projJson).not.toContain(secretName);
            expect(projJson).not.toContain(secretSlug);
            expect(projJson).not.toContain(secretLabel);
            expect(projJson).not.toContain(secretSourceTag);
            expect(projJson).not.toContain(hexReg);
            expect(projJson).not.toContain(hexRule);
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("never leaks hidden emitter RollOption option strings (such as cowardice/fear-aura/dirge slugs) in non-GM projections", async () => {
      const hiddenPresets = [
        { name: "Aura of Cowardice", type: "feat", canary: "cowardice" },
        { name: "Dirge of Doom", type: "buff", system: { active: true }, canary: "dirge" },
        { name: "Fear Aura", type: "buff", system: { active: true }, canary: "fear-aura" },
      ] as const;

      await assertAsyncFuzz(
        fc.asyncProperty(
          fc.constantFrom(...hiddenPresets),
          hexCanaryArb,
          fc.constantFrom(-1, -2),
          async (preset, hexId, disp) => {
            const secretId = `tok-hid-${hexId}`;
            const hiddenEmitter = makeMockCanvasToken(secretId, `PF1CANARY_${hexId}`, {
              gridX: 0,
              gridY: 0,
              disposition: disp,
              hidden: true,
              secretHostile: true,
              items: [{ ...preset, system: "system" in preset ? preset.system : {} }],
            });
            const pc = makeMockCanvasToken("t-pc", "Valeros", { gridX: 1, gridY: 0, disposition: 1 });
            const registry = new TokenSpatialRegistry();

            await syncCanvasAuras({
              sceneId: "scene-priv-canon",
              registry,
              game: { user: { isGM: true, isActiveGM: true } },
              canvas: {
                tokens: { placeables: [hiddenEmitter, pc] },
                scene: { id: "scene-priv-canon", grid: { size: 100, distance: 5 }, regions: [] },
              },
            });

            const pcProj = pc.document.flags["pf1-next"]?.tokenSpatialProjection;
            expect(pcProj).toBeTruthy();
            const projJson = JSON.stringify(pcProj);
            expect(projJson).not.toContain(secretId);
            expect(projJson).not.toContain(hexId);
            expect(projJson.toLowerCase()).not.toContain(preset.canary);
          },
        ),
        { baseRuns: 60, fileHint: FILE_HINT },
      );
    });

    it("isolates shared static rule IDs between visible and hidden peers and redacts explicit cfg.rule hidden regions permutation-invariantly", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          hexCanaryArb,
          hexCanaryArb,
          fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 3, maxLength: 3 }),
          async (hexHid, hexReg, shuffleKeys) => {
            const visPal = makeMockCanvasToken("t-vis-pal", "Visible Seelah", {
              gridX: 0,
              gridY: 0,
              disposition: 1,
              items: [{ type: "feat", name: "Aura of Courage", system: {} }],
            });
            const hidPal = makeMockCanvasToken(`t-hid-${hexHid}`, `PF1CANARY_PAL_${hexHid}`, {
              gridX: 0,
              gridY: 1,
              disposition: 1,
              hidden: true,
              items: [{ type: "feat", name: "Aura of Courage", system: {} }],
            });
            const pc = makeMockCanvasToken("t-pc", "Valeros", { gridX: 1, gridY: 0, disposition: 1 });

            const secretRegSlug = `pf1canary-explicit-${hexReg.toLowerCase()}`;
            const explicitHiddenRegion = {
              id: `reg-exp-${hexReg}`,
              name: `PF1CANARY_EXP_REG_${hexReg}`,
              visibility: 0,
              elevation: { bottom: 0, top: 20 },
              levels: [],
              shapes: [{ type: "circle", x: 50, y: 50, radius: 400 }],
              flags: {
                "pf1-next": {
                  placedAura: {
                    active: true,
                    showToPlayers: true,
                    gridX: 0,
                    gridY: 0,
                    radiusFt: 20,
                    disposition: "hostile",
                    rule: {
                      key: "Aura",
                      id: `aura:${secretRegSlug}`,
                      label: `PF1CANARY_EXP_LABEL_${hexReg}`,
                      sourceTag: `pf1canary:exp:${hexReg}`,
                      slug: secretRegSlug,
                      radiusFt: 20,
                      shape: "emanation",
                      affects: "enemies",
                      requiresLineOfEffect: true,
                      suppressesMagic: false,
                      visual: { color: "#b85c6a", opacity: 0.2, showToPlayers: true },
                      effects: [
                        {
                          inlineRules: [
                            {
                              key: "FlatModifier",
                              label: `PF1CANARY_EXP_MOD_${hexReg}`,
                              sourceTag: `pf1canary:exp:${hexReg}`,
                              selector: "ac",
                              value: -1,
                              bonusType: "penalty",
                            },
                          ],
                        },
                      ],
                    },
                  },
                },
              },
            };

            const scene = {
              id: "scene-mix-priv",
              grid: { size: 100, distance: 5 },
              regions: [explicitHiddenRegion],
            };

            const regSources = collectSceneRegionAuraSources(scene, 100, 5);
            expect(regSources).toHaveLength(1);
            expect(regSources[0]!.showToPlayers).toBe(false);

            const reg1 = new TokenSpatialRegistry();
            await syncCanvasAuras({
              sceneId: "scene-mix-priv",
              registry: reg1,
              game: { user: { isGM: true, isActiveGM: true } },
              canvas: { tokens: { placeables: [visPal, hidPal, pc] }, scene },
            });
            const proj1 = structuredClone(pc.document.flags["pf1-next"]?.tokenSpatialProjection);

            // Re-run with shuffled placeables -> identical public projection
            const reg2 = new TokenSpatialRegistry();
            await syncCanvasAuras({
              sceneId: "scene-mix-priv",
              registry: reg2,
              game: { user: { isGM: true, isActiveGM: true } },
              canvas: { tokens: { placeables: shuffleWithOrder([visPal, hidPal, pc], shuffleKeys) }, scene },
            });
            const proj2 = pc.document.flags["pf1-next"]?.tokenSpatialProjection;
            expect(proj2).toEqual(proj1);

            // Visible Paladin's rule MUST remain unredacted while hidden Paladin & hidden Region are redacted
            // (and deduplicated to a single "aura:hidden" marker so hidden emitter count never leaks to players).
            expect(proj1.activeAuraIds).toContain("aura:paladin-courage:t-vis-pal");
            expect(proj1.activeAuraIds.filter((id: string) => id === "aura:hidden")).toEqual(["aura:hidden"]);
            expect(reg1.getTokenState({ sceneId: "scene-mix-priv", tokenId: "t-pc" })?.activeAuras).toHaveLength(3);
            expect(proj1.activeRules.some((r: any) => r.id === "aura:paladin-courage:ally-save")).toBe(true);
            expect(proj1.activeRules.some((r: any) => String(r.id).startsWith("aura:hidden:"))).toBe(true);

            const json = JSON.stringify(proj1);
            expect(json).not.toContain(hexHid);
            expect(json).not.toContain(hexReg);
            expect(json).not.toContain(secretRegSlug);
          },
        ),
        { baseRuns: 100, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  Bonus Sanity: Disposition Matrix & Registry Ambiguity                   */
  /* ------------------------------------------------------------------------ */
  describe("F11.6 — TokenSpatialRegistry Linked-Token Ambiguity & Save Immunity Receipts", () => {
    it("fails closed when an actor's linked tokens occupy inequivalent spatial states and succeeds when equivalent", () => {
      assertFuzz(
        fc.property(
          fc.boolean(),
          fc.integer({ min: 1, max: 48 }),
          (samePosition, hours) => {
            const tok1: SpatialToken = { id: "t1", name: "Clone 1", x: 0, y: 0, disposition: "friendly" };
            const tok2: SpatialToken = {
              id: "t2",
              name: "Clone 2",
              x: samePosition ? 0 : 10,
              y: 0,
              disposition: "friendly",
            };
            const paladin: SpatialToken = { id: "t-pal", name: "Paladin", x: 1, y: 0, disposition: "friendly" };
            const evaluation = evaluateSpatialAuras(
              [paladin, tok1, tok2],
              [createPaladinAuraOfCourage("t-pal", { radiusFt: 10 })],
              5,
            );

            const registry = new TokenSpatialRegistry();
            registry.setSceneStates("s1", [
              { sceneId: "s1", tokenId: "t1", actorKey: "Actor.linked", hidden: false, state: evaluation.byTokenId["t1"]!, publicProjection: null },
              { sceneId: "s1", tokenId: "t2", actorKey: "Actor.linked", hidden: false, state: evaluation.byTokenId["t2"]!, publicProjection: null },
            ]);

            const lookup = registry.resolveSpatialStateForActor({ actorKey: "Actor.linked" });
            if (samePosition) {
              expect(lookup.ok).toBe(true);
            } else {
              expect(lookup.ok).toBe(false);
              if (!lookup.ok) expect(lookup.reason).toBe("ambiguous-linked-tokens");
            }

            // Explicit tokenRef always resolves cleanly
            const explicit = registry.resolveSpatialStateForActor({
              actorKey: "Actor.linked",
              tokenRef: { sceneId: "s1", tokenId: "t1" },
            });
            expect(explicit.ok).toBe(true);

            // 24h save immunity receipt respects expiry boundary
            const t0 = 1_000_000;
            registry.recordAuraSaveImmunity("s1:t1", "dragon-1", "frightful-presence", hours, t0);
            expect(registry.hasAuraSaveImmunity("s1:t1", "dragon-1", "frightful-presence", t0 + hours * 3_600_000 - 1)).toBe(true);
            expect(registry.hasAuraSaveImmunity("s1:t1", "dragon-1", "frightful-presence", t0 + hours * 3_600_000)).toBe(false);
          },
        ),
        { baseRuns: 100, fileHint: FILE_HINT },
      );
    });
  });

  // Reference check to ensure all imported canonical factories stay exercised
  it("constructs valid canonical spatial aura sources across all built-in factories", () => {
    const factories = [
      createPaladinAuraOfCourage("e1"),
      createPaladinAuraOfResolve("e1"),
      createPaladinAuraOfJustice("e1"),
      createAntipaladinAuraOfCowardice("e1"),
      createAntipaladinAuraOfDespair("e1"),
      createBardicInspireCourage("e1", 2),
      createBardicInspireGreatness("e1"),
      createBardicInspireHeroics("e1"),
      createBardicDirgeOfDoom("e1"),
      createSkaldInspiredRage("e1", 8),
      createCavalierBanner("e1", 10),
      createFlagbearerAura("e1"),
      createDestructiveAura("e1", 8),
      createDeflectionAura("e1"),
      createAuraOfProtection("e1", 8),
      createAuraOfHeroism("e1"),
      createAuraOfMenace("e1"),
      createProtectiveWardAura("e1", 5),
      createDraconicMaliceAura("e1"),
      createHolyOrUnholyAura("e1", "holy"),
      createHolyOrUnholyAura("e1", "unholy"),
      createBlessAura("e1"),
      createPrayerAura("e1"),
      createAuraOfDoom("e1"),
      createMagicCircleAgainstEvil("e1"),
      createFearAura("e1"),
      createFrightfulPresenceAura("e1", { monsterHd: 10 }),
      createAntimagicField("e1"),
    ];
    for (const src of factories) {
      expect(src.id).toBeTruthy();
      expect(src.rule.key).toBe("Aura");
      expect(src.rule.slug).toBeTruthy();
    }
    expect(dispositionToFoundryNumber("secret")).toBe(-2);
  });
});
