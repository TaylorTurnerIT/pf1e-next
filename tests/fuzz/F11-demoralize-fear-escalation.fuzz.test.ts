import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  TokenSpatialRegistry,
  measurePF1eDistanceFt,
  type LineOfEffectBlocker,
  type SpatialToken,
  type TokenDisposition,
} from "../../module/combat-next/aura-manager";
import {
  escalateCondition,
  hasImmunityToCondition,
  resolveEffectiveTrackedConditions,
  type ConditionSourceInstance,
  type PF1ConditionId,
} from "../../module/combat-next/conditions-next";
import {
  DEMORALIZE_ACTION_SPECS,
  buildDemoralizeChatCardViewModel,
  computeIntimidateSizeModifier,
  detectActorDemoralizeModifiers,
  evaluateAreaDemoralize,
  evaluateDemoralizeTarget,
  getDemoralizeActionsForActorItems,
  type DemoralizeActionMode,
  type DemoralizeTargetInput,
  type PF1SizeCategory,
} from "../../module/combat-next/demoralize-and-area-effects";
import {
  evaluateActorClassAction,
  getAvailableBasicActionsForActor,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";
import {
  executeLiveDemoralize,
  placePresetCanvasZone,
  syncCanvasAuras,
  togglePlacedAuraRegion,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import { assertAsyncFuzz, assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F11-demoralize-fear-escalation.fuzz.test.ts";

const CANONICAL_SIZES: readonly PF1SizeCategory[] = [
  "fine",
  "dim",
  "tiny",
  "sm",
  "med",
  "lg",
  "huge",
  "grg",
  "col",
];

const SIZE_ALIASES_BY_RANK: readonly (readonly string[])[] = [
  ["fine", "FINE", " fine "],
  ["dim", "diminutive", "Diminutive"],
  ["tiny", "TINY"],
  ["sm", "small", "Small"],
  ["med", "medium", "MEDIUM"],
  ["lg", "large", "Large"],
  ["huge", "HUGE"],
  ["grg", "gargantuan", "Gargantuan"],
  ["col", "colossal", "Colossal"],
];

const STANDARD_NON_ESCALATING_MODES: readonly DemoralizeActionMode[] = [
  "demoralize",
  "dazzling-display",
  "dreadful-carnage",
  "gory-finish",
  "violent-display",
  "blistering-invective",
  "cornugon-smash",
  "menacing-swordplay",
  "intimidating-glare",
];

const SINGLE_TARGET_MODES: readonly DemoralizeActionMode[] = [
  "demoralize",
  "cornugon-smash",
  "enforcer",
  "menacing-swordplay",
  "intimidating-glare",
];

const FEAR_CONDITIONS: readonly PF1ConditionId[] = [
  "shaken",
  "frightened",
  "panicked",
  "cowering",
];

const FEAR_RANK_MAP: Readonly<Record<string, number>> = {
  shaken: 1,
  frightened: 2,
  panicked: 3,
  cowering: 4,
};

const MIND_AFFECTING_SPELLING_ARB = fc.constantFrom(
  "mind-affecting",
  "mindaffecting",
  "mind affecting",
  "Mind-Affecting",
);

const hexCanaryArb = fc
  .integer({ min: 0x10_0000, max: 0xff_ffff })
  .map((n) => n.toString(16).toUpperCase());

function refPF1eDistanceFt(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  gridFt = 5,
): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  const diag = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diag;
  return (straight + diag + Math.floor(diag / 2)) * gridFt;
}

function makeCanvasToken(
  id: string,
  name: string,
  opts: {
    gridX?: number;
    gridY?: number;
    elevation?: number;
    level?: string | null;
    disposition?: number;
    hidden?: boolean;
    hd?: number;
    wisMod?: number;
    size?: string;
    items?: Array<Record<string, unknown>>;
    flags?: Record<string, unknown>;
    statuses?: string[];
    baseImmunities?: string[];
    hasPlayerOwner?: boolean;
  } = {},
) {
  const gridX = opts.gridX ?? 0;
  const gridY = opts.gridY ?? 0;
  const docFlags: Record<string, unknown> = {};
  const actorFlags: Record<string, unknown> = opts.flags ? structuredClone(opts.flags) : {};
  const doc: Record<string, unknown> = {
    id,
    name,
    x: gridX * 100,
    y: gridY * 100,
    width: 1,
    height: 1,
    elevation: opts.elevation ?? 0,
    level: opts.level ?? null,
    disposition: opts.disposition ?? 1,
    hidden: Boolean(opts.hidden),
    rotation: 0,
    flags: docFlags,
    update: vi.fn(async (patch: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(patch)) {
        if (k === "flags.pf1-next.tokenSpatialProjection") {
          const next = (docFlags["pf1-next"] as Record<string, unknown> | undefined) ?? {};
          next.tokenSpatialProjection = v;
          docFlags["pf1-next"] = next;
        } else if (k === "flags.pf1-next.-=tokenSpatialProjection") {
          const next = docFlags["pf1-next"] as Record<string, unknown> | undefined;
          if (next) delete next.tokenSpatialProjection;
        }
      }
      return doc;
    }),
  };

  const actor = {
    id: `actor-${id}`,
    uuid: `Actor.actor-${id}`,
    name,
    hasPlayerOwner: opts.hasPlayerOwner ?? (opts.disposition === 1),
    statuses: new Set(opts.statuses ?? []),
    flags: actorFlags,
    system: {
      attributes: {
        hp: { value: 30, max: 30 },
        hd: { total: opts.hd ?? 4 },
      },
      abilities: {
        wis: { mod: opts.wisMod ?? 0 },
        cha: { mod: 2 },
      },
      traits: {
        size: opts.size ?? "med",
      },
      details: {
        level: { value: opts.hd ?? 4 },
      },
    },
    items: opts.items ?? [],
    pf1eNext: {
      stage4: {
        derived: {
          defenses: {
            conditionImmunities: opts.baseImmunities ?? [],
          },
          auras: [],
        },
      },
    },
    setCondition: vi.fn(async () => true),
    toggleStatusEffect: vi.fn(async () => true),
    update: vi.fn(async () => actor),
  };

  doc.actor = actor;
  return {
    id,
    name,
    document: doc,
    actor,
    center: { x: gridX * 100 + 50, y: gridY * 100 + 50 },
  };
}

describe("F11 — Demoralize, Area Demoralize, Intimidate Variants & Fear Escalation Algebra Fuzzing", () => {
  describe("F11.1 — Exact CRB p. 99 DC, 9-Step Size Modifier & Duration Arithmetic", () => {
    it("satisfies exact 9-step size ordering, alias equivalence, reflexivity, antisymmetry, and transitivity", () => {
      const rankAndAliasArb = fc
        .integer({ min: 0, max: CANONICAL_SIZES.length - 1 })
        .chain((rank) =>
          fc.constantFrom(...SIZE_ALIASES_BY_RANK[rank]!).map((raw) => ({
            rank,
            canonical: CANONICAL_SIZES[rank]!,
            raw,
          })),
        );

      assertFuzz(
        fc.property(rankAndAliasArb, rankAndAliasArb, rankAndAliasArb, (a, b, c) => {
          const modAB = computeIntimidateSizeModifier(a.raw, b.raw);
          const expectedAB = a.rank > b.rank ? 4 : a.rank < b.rank ? -4 : 0;

          expect(modAB).toBe(expectedAB);
          expect(computeIntimidateSizeModifier(a.canonical, b.canonical)).toBe(expectedAB);
          expect(computeIntimidateSizeModifier(a.raw, a.raw)).toBe(0);
          expect(computeIntimidateSizeModifier(b.raw, a.raw)).toBe(modAB === 0 ? 0 : -modAB);

          if (modAB === 4 && computeIntimidateSizeModifier(b.raw, c.raw) === 4) {
            expect(computeIntimidateSizeModifier(a.raw, c.raw)).toBe(4);
          }
          if (modAB === -4 && computeIntimidateSizeModifier(b.raw, c.raw) === -4) {
            expect(computeIntimidateSizeModifier(a.raw, c.raw)).toBe(-4);
          }
        }),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("computes exact CRB p. 99 DC, sizeModifierAlreadyApplied suppression, duration formula, and monotonicity", () => {
      const actorToken: SpatialToken = { id: "tok-a", name: "Intimidator", x: 0, y: 0, disposition: "friendly" };
      const targetToken: SpatialToken = { id: "tok-t", name: "Target", x: 2, y: 1, disposition: "hostile" };

      assertFuzz(
        fc.property(
          fc.constantFrom(...CANONICAL_SIZES),
          fc.constantFrom(...CANONICAL_SIZES),
          fc.integer({ min: 0, max: 40 }),
          fc.integer({ min: -5, max: 20 }),
          fc.integer({ min: -10, max: 20 }),
          fc.integer({ min: -15, max: 100 }),
          fc.integer({ min: 0, max: 10 }),
          fc.boolean(),
          fc.integer({ min: 1, max: 15 }),
          (
            actorSize,
            targetSize,
            hitDice,
            wisMod,
            extraDcBonus,
            checkTotal,
            bonusDurationRounds,
            sizeModifierAlreadyApplied,
            checkDelta,
          ) => {
            const out = evaluateDemoralizeTarget(
              {
                token: actorToken,
                size: actorSize,
                checkTotal,
                sizeModifierAlreadyApplied,
                bonusDurationRounds,
                mode: "demoralize",
              },
              {
                token: targetToken,
                hitDice,
                wisMod,
                size: targetSize,
                extraDcBonus,
              },
            );

            const expectedDc = 10 + hitDice + wisMod + extraDcBonus;
            const expectedSizeMod = sizeModifierAlreadyApplied
              ? 0
              : computeIntimidateSizeModifier(actorSize, targetSize);
            const expectedEffective = checkTotal + expectedSizeMod;
            const expectedMargin = expectedEffective - expectedDc;

            expect(out.dc).toBe(expectedDc);
            expect(out.sizeModifier).toBe(expectedSizeMod);
            expect(out.baseCheckTotal).toBe(checkTotal);
            expect(out.effectiveCheckTotal).toBe(expectedEffective);
            expect(out.margin).toBe(expectedMargin);
            expect(out.skippedReason).toBeNull();
            expect(out.allowFearEscalation).toBe(false);

            if (expectedMargin < 0) {
              expect(out.applied).toBe(false);
              expect(out.resisted).toBe(true);
              expect(out.conditionId).toBeNull();
              expect(out.durationRounds).toBe(0);
            } else {
              const expectedDuration = 1 + Math.floor(expectedMargin / 5) + bonusDurationRounds;
              expect(out.applied).toBe(true);
              expect(out.resisted).toBe(false);
              expect(out.conditionId).toBe("shaken");
              expect(out.durationRounds).toBe(expectedDuration);
            }

            // Monotonicity: raising checkTotal never loses success or lowers duration
            const higherOut = evaluateDemoralizeTarget(
              {
                token: actorToken,
                size: actorSize,
                checkTotal: checkTotal + checkDelta,
                sizeModifierAlreadyApplied,
                bonusDurationRounds,
                mode: "demoralize",
              },
              {
                token: targetToken,
                hitDice,
                wisMod,
                size: targetSize,
                extraDcBonus,
              },
            );
            if (out.applied) {
              expect(higherOut.applied).toBe(true);
              expect(higherOut.durationRounds).toBeGreaterThanOrEqual(out.durationRounds);
            }
          },
        ),
        { baseRuns: 350, fileHint: FILE_HINT },
      );
    });
  });

  describe("F11.2 — Fear Non-Escalation, Explicit Escalators, Variants & Fear Stage Lattice", () => {
    it("keeps allowFearEscalation false and never escalates shaken -> frightened across all 9 standard/feat/spell modes", () => {
      const actorToken: SpatialToken = { id: "tok-a", name: "PC", x: 0, y: 0, disposition: "friendly" };
      const targetToken: SpatialToken = { id: "tok-b", name: "Foe", x: 1, y: 0, disposition: "hostile" };

      assertFuzz(
        fc.property(
          fc.constantFrom(...STANDARD_NON_ESCALATING_MODES),
          fc.integer({ min: 0, max: 20 }),
          fc.integer({ min: -3, max: 10 }),
          fc.integer({ min: 0, max: 30 }),
          fc.constantFrom<PF1ConditionId>("shaken", "frightened", "panicked"),
          (mode, hitDice, wisMod, marginAboveDc, existingFear) => {
            const dc = 10 + hitDice + wisMod;
            const checkTotal = dc + marginAboveDc;
            const actor = {
              id: "pc-1",
              name: "Intimidator",
              items: [{ name: DEMORALIZE_ACTION_SPECS[mode].label, type: "feat" }],
              system: { traits: { size: "med" } },
              flags: {},
            };
            const isSingle = SINGLE_TARGET_MODES.includes(mode);
            const rawRes = evaluateActorClassAction(
              actor,
              mode,
              isSingle
                ? {
                    actorToken,
                    checkTotal,
                    target: { token: targetToken, hitDice, wisMod, size: "med" },
                  }
                : {
                    actorToken,
                    checkTotal,
                    candidates: [{ token: targetToken, hitDice, wisMod, size: "med" }],
                  },
            ) as {
              applied?: boolean;
              conditionId?: PF1ConditionId | null;
              allowFearEscalation?: boolean;
              affectedTargets?: Array<{
                applied: boolean;
                conditionId: PF1ConditionId | null;
                allowFearEscalation: boolean;
              }>;
            };

            const outcome = isSingle ? rawRes : rawRes.affectedTargets?.[0];
            expect(outcome).toBeDefined();
            expect(outcome!.applied).toBe(true);
            expect(outcome!.conditionId).toBe("shaken");
            expect(outcome!.allowFearEscalation).toBe(false);

            const esc = escalateCondition([existingFear], outcome!.conditionId!, {
              allowFearEscalation: outcome!.allowFearEscalation,
              sourceId: `action:${mode}:pc-1`,
              existingSourceIds: ["other-fear-source"],
            });
            expect(esc.applied).toBe(existingFear);
            expect(esc.escalatedTo).toBeNull();
            expect(esc.conditions.filter((c) => FEAR_CONDITIONS.includes(c))).toEqual([existingFear]);
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("enables Soulless Gaze escalation ONLY with 2+ distinct Damnation feats (ignoring duplicates & disabled feats)", () => {
      const damnationPool = [
        "Soulless Gaze",
        "Fiend Skin",
        "Maleficium",
        "Mask of Virtue",
      ] as const;

      const itemEntryArb = fc.record({
        name: fc.constantFrom(
          ...damnationPool,
          "Power Attack",
          "Weapon Focus",
          "Dazzling Display",
          "Shatter Defenses",
        ),
        disabled: fc.boolean(),
      });

      assertFuzz(
        fc.property(
          fc.array(itemEntryArb, { minLength: 0, maxLength: 10 }),
          fc.boolean(),
          (entries, explicitFlag) => {
            const items = entries.map((e) => ({
              name: e.name,
              type: "feat",
              system: { disabled: e.disabled },
            }));
            const flags = explicitFlag ? { "pf1-next": { soullessGazeEscalates: true } } : {};
            const mods = detectActorDemoralizeModifiers(items, flags);

            const activeDistinctDamnation = new Set<string>();
            for (const e of entries) {
              if (!e.disabled && (damnationPool as readonly string[]).includes(e.name)) {
                activeDistinctDamnation.add(e.name);
              }
            }
            const expectedEscalation = explicitFlag
              || (activeDistinctDamnation.has("Soulless Gaze") && activeDistinctDamnation.size >= 2);

            expect(mods.allowFearEscalation).toBe(expectedEscalation);

            // Verify downstream escalation behavior matches detected allowFearEscalation
            const esc = escalateCondition(["shaken"], "shaken", {
              allowFearEscalation: mods.allowFearEscalation,
              sourceId: "demoralize-new",
              existingSourceIds: ["demoralize-prior"],
            });
            if (expectedEscalation) {
              expect(esc.applied).toBe("frightened");
              expect(esc.reason).toBe("escalated");
            } else {
              expect(esc.applied).toBe("shaken");
              expect(esc.escalatedTo).toBeNull();
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("enforces Enforcer nonlethal duration & crit frightened, and Thug Frightening +1 rd / >= 4 rd frighten", () => {
      const actorToken: SpatialToken = { id: "tok-a", name: "PC", x: 0, y: 0, disposition: "friendly" };
      const targetToken: SpatialToken = { id: "tok-t", name: "Foe", x: 1, y: 0, disposition: "hostile" };

      // Enforcer property
      assertFuzz(
        fc.property(
          fc.integer({ min: 1, max: 120 }),
          fc.boolean(),
          fc.integer({ min: 0, max: 3 }),
          fc.integer({ min: 1, max: 20 }),
          fc.integer({ min: -3, max: 10 }),
          fc.integer({ min: -10, max: 35 }),
          (nonlethalDamageDealt, isCriticalHit, bonusDurationRounds, hitDice, wisMod, margin) => {
            const dc = 10 + hitDice + wisMod;
            const out = evaluateDemoralizeTarget(
              {
                token: actorToken,
                size: "med",
                checkTotal: dc + margin,
                mode: "enforcer",
                nonlethalDamageDealt,
                isCriticalHit,
                bonusDurationRounds,
              },
              {
                token: targetToken,
                hitDice,
                wisMod,
                size: "med",
              },
            );

            if (margin < 0) {
              expect(out.applied).toBe(false);
              expect(out.resisted).toBe(true);
              expect(out.durationRounds).toBe(0);
              expect(out.conditionId).toBeNull();
            } else if (isCriticalHit) {
              expect(out.applied).toBe(true);
              expect(out.conditionId).toBe("frightened");
              expect(out.durationRounds).toBe(1);
            } else {
              expect(out.applied).toBe(true);
              expect(out.conditionId).toBe("shaken");
              expect(out.durationRounds).toBe(nonlethalDamageDealt + bonusDurationRounds);
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );

      // Thug Frightening property via evaluateActorClassAction
      assertFuzz(
        fc.property(
          fc.constantFrom("Frightening (Thug)", "Thug Frightening", "Frightening"),
          fc.boolean(),
          fc.integer({ min: 1, max: 20 }),
          fc.integer({ min: -3, max: 10 }),
          fc.integer({ min: -5, max: 35 }),
          (featName, disabled, hitDice, wisMod, margin) => {
            const thugActor = {
              id: "thug-1",
              name: "Thug Rogue",
              items: [{ name: featName, type: "feat", system: { disabled } }],
              system: { traits: { size: "med" } },
              flags: {},
            };
            const mods = detectActorDemoralizeModifiers(thugActor.items, thugActor.flags);
            expect(mods.bonusDurationRounds).toBe(disabled ? 0 : 1);
            expect(mods.frightenThresholdRounds).toBe(disabled ? null : 4);
            expect(mods.allowFearEscalation).toBe(false);

            const dc = 10 + hitDice + wisMod;
            const res = evaluateActorClassAction(thugActor, "demoralize", {
              actorToken,
              checkTotal: dc + margin,
              target: { token: targetToken, hitDice, wisMod, size: "med" },
            }) as {
              applied: boolean;
              resisted: boolean;
              conditionId: PF1ConditionId | null;
              durationRounds: number;
              allowFearEscalation: boolean;
            };

            if (margin < 0) {
              expect(res.applied).toBe(false);
              expect(res.resisted).toBe(true);
              expect(res.durationRounds).toBe(0);
            } else if (disabled) {
              expect(res.applied).toBe(true);
              expect(res.conditionId).toBe("shaken");
              expect(res.durationRounds).toBe(1 + Math.floor(margin / 5));
            } else {
              const rawWithThug = 1 + Math.floor(margin / 5) + 1;
              expect(res.applied).toBe(true);
              expect(res.allowFearEscalation).toBe(false);
              if (rawWithThug >= 4) {
                expect(res.conditionId).toBe("frightened");
                expect(res.durationRounds).toBe(1);
              } else {
                expect(res.conditionId).toBe("shaken");
                expect(res.durationRounds).toBe(rawWithThug);
              }
            }
          },
        ),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });

    it("gates getDemoralizeActionsForActorItems & getAvailableBasicActionsForActor strictly by non-disabled ownership with no duplicates", () => {
      const unlockableNames = [
        "Dazzling Display",
        "Dreadful Carnage",
        "Gory Finish",
        "Violent Display",
        "Blistering Invective",
        "Cornugon Smash",
        "Enforcer",
        "Menacing Swordplay",
        "Intimidating Glare",
      ] as const;

      const invEntryArb = fc.record({
        name: fc.constantFrom(...unlockableNames, "Power Attack", "Toughness", "Weapon Focus"),
        type: fc.constantFrom("feat", "spell"),
        disabled: fc.boolean(),
      });

      assertFuzz(
        fc.property(fc.array(invEntryArb, { minLength: 0, maxLength: 14 }), (entries) => {
          const items = entries.map((e) => ({
            name: e.name,
            type: e.type,
            system: { disabled: e.disabled },
          }));
          const specs = getDemoralizeActionsForActorItems(items);
          const basicActions = getAvailableBasicActionsForActor({ id: "a1", name: "PC", items });

          // Always includes basic demoralize first and has zero duplicate modes
          expect(specs[0]?.mode).toBe("demoralize");
          const modes = specs.map((s) => s.mode);
          expect(new Set(modes).size).toBe(modes.length);

          // Exact parity with getAvailableBasicActionsForActor
          expect(basicActions.map((a: { kind: string }) => a.kind)).toEqual(modes);
          for (let i = 0; i < specs.length; i += 1) {
            expect(basicActions[i]?.actionCost).toBe(specs[i]!.actionCost);
            expect(basicActions[i]?.rangeFt).toBe(specs[i]!.radiusFt);
            expect(basicActions[i]?.area).toBe(specs[i]!.area);
          }

          // Exact membership check against non-disabled items
          const enabledNames = entries.filter((e) => !e.disabled).map((e) => e.name);
          for (const spec of Object.values(DEMORALIZE_ACTION_SPECS)) {
            if (!spec.matchPattern) continue;
            const shouldHave = enabledNames.some((n) => spec.matchPattern!.test(n));
            expect(modes.includes(spec.mode)).toBe(shouldHave);
          }
        }),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });

    it("satisfies fear stage lattice algebra in escalateCondition and source-tracked overlap/expiry", () => {
      const fearCondArb = fc.constantFrom<PF1ConditionId>(...FEAR_CONDITIONS);
      const sourceArb = fc.constantFrom("src-1", "src-2", "src-3", "src-4");

      assertFuzz(
        fc.property(
          fc.subarray([...FEAR_CONDITIONS], { minLength: 0, maxLength: 2 }),
          fc.subarray(["prone", "sickened", "dazzled"] as PF1ConditionId[], { minLength: 0, maxLength: 2 }),
          fearCondArb,
          fc.boolean(),
          fc.boolean(),
          fc.option(fc.integer({ min: 1, max: 20 }), { nil: undefined }),
          fc.option(fc.integer({ min: 1, max: 20 }), { nil: undefined }),
          (initialFear, bystanders, incoming, allowFearEscalation, sameSource, existingDur, incomingDur) => {
            const initial = [...initialFear, ...bystanders];
            const res = escalateCondition(initial, incoming, {
              allowFearEscalation,
              sourceId: "src-incoming",
              existingSourceIds: sameSource ? ["src-incoming"] : ["src-other"],
              ...(existingDur !== undefined ? { existingDurationRounds: existingDur } : {}),
              ...(incomingDur !== undefined ? { incomingDurationRounds: incomingDur } : {}),
            });

            expect(res.blockedByImmunity).toBe(false);
            expect(res.applied).not.toBeNull();

            // Non-fear bystander conditions are preserved untouched
            for (const b of bystanders) {
              expect(res.conditions).toContain(b);
            }

            // Fear exclusivity: strictly one fear condition in the output state
            const outFear = res.conditions.filter((c) => FEAR_CONDITIONS.includes(c));
            expect(outFear).toHaveLength(1);
            expect(outFear[0]).toBe(res.applied);

            // Exact lattice rank transition
            const highestInitialRank = initialFear.reduce(
              (mx, c) => Math.max(mx, FEAR_RANK_MAP[c] ?? 0),
              0,
            );
            const incomingRank = FEAR_RANK_MAP[incoming]!;
            const outRank = FEAR_RANK_MAP[res.applied!]!;

            // Never downgrades
            expect(outRank).toBeGreaterThanOrEqual(highestInitialRank);

            if (highestInitialRank === 4 || incomingRank === 4) {
              expect(res.applied).toBe("cowering");
            } else if (highestInitialRank === 0) {
              expect(outRank).toBe(incomingRank);
            } else if (sameSource || !allowFearEscalation) {
              expect(outRank).toBe(Math.max(highestInitialRank, incomingRank));
            } else {
              expect(outRank).toBe(Math.min(3, highestInitialRank + incomingRank));
              expect(res.applied).not.toBe("cowering");
            }

            // Duration preservation
            if (existingDur !== undefined || incomingDur !== undefined) {
              const expectedDur = existingDur !== undefined && incomingDur !== undefined
                ? Math.max(existingDur, incomingDur)
                : (existingDur ?? incomingDur);
              expect(res.preservedDurationRounds).toBe(expectedDur);
            }
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );

      // Source-tracked overlap & clean downgrade on expiry
      const trackedFearArb: fc.Arbitrary<ConditionSourceInstance> = fc.record({
        sourceId: sourceArb,
        conditionId: fc.constantFrom<PF1ConditionId>("shaken", "frightened", "panicked"),
        remainingTurns: fc.integer({ min: 1, max: 15 }),
        allowEscalation: fc.boolean(),
      });

      assertFuzz(
        fc.property(
          fc.array(trackedFearArb, { minLength: 1, maxLength: 6 }),
          (instances) => {
            const resolved = resolveEffectiveTrackedConditions(instances);
            const outFear = resolved.effectiveConditions.filter((c) => FEAR_CONDITIONS.includes(c));
            expect(outFear).toHaveLength(1);

            const maxRemaining = Math.max(...instances.map((i) => i.remainingTurns ?? 0));
            expect(resolved.effectiveDurations[outFear[0]!]).toBe(maxRemaining);

            // If EVERY source is non-escalating, effective rank cannot exceed max individual rank
            if (instances.every((i) => !i.allowEscalation)) {
              const maxInputRank = Math.max(...instances.map((i) => FEAR_RANK_MAP[i.conditionId]!));
              expect(FEAR_RANK_MAP[outFear[0]!]).toBe(maxInputRank);
            }

            // All-same-source instances never escalate beyond highest individual rank
            const distinctSourceIds = new Set(instances.map((i) => i.sourceId.trim().toLowerCase()));
            if (distinctSourceIds.size === 1) {
              const maxInputRank = Math.max(...instances.map((i) => FEAR_RANK_MAP[i.conditionId]!));
              expect(FEAR_RANK_MAP[outFear[0]!]).toBe(maxInputRank);
            }

            // Adding a non-escalating shaken source NEVER escalates an already-present fear state
            const withExtraNonEsc = resolveEffectiveTrackedConditions([
              ...instances,
              {
                sourceId: "src-demoralize-non-esc",
                conditionId: "shaken",
                remainingTurns: 2,
                allowEscalation: false,
              },
            ]);
            const extraFear = withExtraNonEsc.effectiveConditions.filter((c) => FEAR_CONDITIONS.includes(c));
            expect(extraFear).toEqual(outFear);
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );

      // Multi-step stateful fear escalation folding (1..12 steps)
      const stepArb = fc.record({
        incoming: fc.constantFrom<PF1ConditionId>("shaken", "frightened", "panicked"),
        allowEscalation: fc.boolean(),
        sourceId: sourceArb,
      });

      assertFuzz(
        fc.property(fc.array(stepArb, { minLength: 1, maxLength: 12 }), (steps) => {
          let active: readonly PF1ConditionId[] = [];
          const seenSources = new Set<string>();
          let prevRank = 0;

          for (const step of steps) {
            const res = escalateCondition(active, step.incoming, {
              allowFearEscalation: step.allowEscalation,
              sourceId: step.sourceId,
              existingSourceIds: seenSources,
            });
            const fears = res.conditions.filter((c) => FEAR_CONDITIONS.includes(c));
            expect(fears).toHaveLength(1);
            const nextRank = FEAR_RANK_MAP[fears[0]!]!;
            expect(nextRank).toBeGreaterThanOrEqual(prevRank);
            expect(nextRank).toBeLessThanOrEqual(3); // Non-cowering steps never jump to cowering
            prevRank = nextRank;
            active = res.conditions;
            seenSources.add(step.sourceId);
          }

          // If every step was non-escalating, final rank equals max individual incoming rank
          if (steps.every((s) => !s.allowEscalation)) {
            const maxStepRank = Math.max(...steps.map((s) => FEAR_RANK_MAP[s.incoming]!));
            expect(prevRank).toBe(maxStepRank);
          }
        }),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });
  });

  describe("F11.3 — Immunity, Sensory (including Silence Zone) & Spatial Precedence", () => {
    it("enforces mind-affecting immunity above Aura of Cowardice / Draconic Malice across both engines", () => {
      const actorToken: SpatialToken = { id: "tok-a", name: "Antipaladin", x: 0, y: 0, disposition: "friendly" };
      const targetToken: SpatialToken = { id: "tok-t", name: "Target", x: 1, y: 0, disposition: "hostile" };

      assertFuzz(
        fc.property(
          fc.boolean(),
          MIND_AFFECTING_SPELLING_ARB,
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.constantFrom<PF1ConditionId>("shaken", "frightened", "panicked"),
          fc.constantFrom("undead", "construct", "ooze", "plant", "humanoid"),
          (
            hasExplicitMindAffecting,
            maSpelling,
            hasFearImmunity,
            fearSuppressed,
            hasPaladinCourage,
            fearCond,
            creatureType,
          ) => {
            const baseImmunities: string[] = [];
            if (hasExplicitMindAffecting) baseImmunities.push(maSpelling);
            if (hasFearImmunity) baseImmunities.push("fear");

            // 1. evaluateDemoralizeTarget precedence
            const demOut = evaluateDemoralizeTarget(
              { token: actorToken, size: "med", checkTotal: 60 },
              {
                token: { ...targetToken, baseImmunities },
                hitDice: 1,
                wisMod: 0,
                size: "med",
                fearImmunitySuppressed: fearSuppressed,
              },
            );

            if (hasExplicitMindAffecting) {
              expect(demOut.applied).toBe(false);
              expect(demOut.skippedReason).toBe("immune-mind-affecting");
            } else if (hasFearImmunity && !fearSuppressed) {
              expect(demOut.applied).toBe(false);
              expect(demOut.skippedReason).toBe("immune-fear");
            } else {
              expect(demOut.applied).toBe(true);
              expect(demOut.skippedReason).toBeNull();
              expect(demOut.fearImmunityBypassedByCowardice).toBe(hasFearImmunity && fearSuppressed);
            }

            // 2. conditions-next hasImmunityToCondition / escalateCondition precedence
            const isCreatureTypeMindImmune = creatureType !== "humanoid";
            const expectedBlocked = hasExplicitMindAffecting
              || isCreatureTypeMindImmune
              || (!fearSuppressed && (hasFearImmunity || hasPaladinCourage));

            expect(
              hasImmunityToCondition(fearCond, {
                immunities: baseImmunities,
                creatureTypes: [creatureType],
                hasPaladinAuraOfCourage: hasPaladinCourage,
                fearImmunitySuppressed: fearSuppressed,
              }),
            ).toBe(expectedBlocked);

            const esc = escalateCondition([], fearCond, {
              immunities: baseImmunities,
              creatureTypes: [creatureType],
              hasPaladinAuraOfCourage: hasPaladinCourage,
              fearImmunitySuppressed: fearSuppressed,
            });
            expect(esc.blockedByImmunity).toBe(expectedBlocked);
            expect(esc.applied).toBe(expectedBlocked ? null : fearCond);
          },
        ),
        { baseRuns: 350, fileHint: FILE_HINT },
      );
    });

    it("enforces visual/audible sensory gates, PF1e 1-2-1-2 30-ft range, level isolation, and wall LoE", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: -10, max: 10 }),
          fc.integer({ min: -10, max: 10 }),
          fc.constantFrom<string | null>(null, "floor-1", "floor-2"),
          fc.constantFrom<string | null>(null, "floor-1", "floor-2"),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          (
            tx,
            ty,
            actorLevel,
            targetLevel,
            isBlinded,
            isDeafened,
            requiresVisual,
            requiresAudible,
            hasWallBetween,
          ) => {
            const actorTok: SpatialToken = {
              id: "tok-actor",
              name: "Intimidator",
              x: 0,
              y: 0,
              levelId: actorLevel,
              disposition: "friendly",
            };
            const targetTok: SpatialToken = {
              id: "tok-target",
              name: "Target",
              x: tx,
              y: ty,
              levelId: targetLevel,
              disposition: "hostile",
              isBlinded,
              isDeafened,
            };

            const expectedDistFt = refPF1eDistanceFt(0, 0, tx, ty, 5);
            expect(measurePF1eDistanceFt(actorTok, targetTok, 5)).toBe(expectedDistFt);

            const blockers: LineOfEffectBlocker[] = hasWallBetween && (tx !== 0 || ty !== 0)
              ? [
                  {
                    id: "wall-mid",
                    x1: (0.5 + (tx + 0.5)) / 2 - ty,
                    y1: (0.5 + (ty + 0.5)) / 2 + tx,
                    x2: (0.5 + (tx + 0.5)) / 2 + ty,
                    y2: (0.5 + (ty + 0.5)) / 2 - tx,
                  },
                ]
              : [];

            const out = evaluateDemoralizeTarget(
              { token: actorTok, size: "med", checkTotal: 60 },
              { token: targetTok, hitDice: 1, wisMod: 0, size: "med" },
              {
                maxRangeFt: 30,
                requiresVisual,
                requiresAudible,
                blockers,
              },
            );

            if (actorLevel !== targetLevel) {
              expect(out.applied).toBe(false);
              expect(out.skippedReason).toBe("different-level");
            } else if (expectedDistFt > 30) {
              expect(out.applied).toBe(false);
              expect(out.skippedReason).toBe("out-of-range");
            } else if (hasWallBetween && (tx !== 0 || ty !== 0)) {
              expect(out.applied).toBe(false);
              expect(out.skippedReason).toBe("blocked-line-of-effect");
            } else if (requiresVisual && isBlinded) {
              expect(out.applied).toBe(false);
              expect(out.skippedReason).toBe("cannot-see");
            } else if (requiresAudible && isDeafened) {
              expect(out.applied).toBe(false);
              expect(out.skippedReason).toBe("cannot-hear");
            } else {
              expect(out.applied).toBe(true);
              expect(out.skippedReason).toBeNull();
            }

            // Area Demoralize consistency: out-of-range and different-level are omitted;
            // in-range same-level wall/sensory skips are never applied.
            const areaRes = evaluateAreaDemoralize(
              { token: actorTok, size: "med", checkTotal: 60, mode: "dazzling-display" },
              [{ token: targetTok, hitDice: 1, wisMod: 0, size: "med" }],
              {
                radiusFt: 30,
                requiresVisual,
                requiresAudible,
                blockers,
              },
            );
            if (actorLevel !== targetLevel || expectedDistFt > 30) {
              expect(areaRes.targets).toHaveLength(0);
              expect(areaRes.affectedTargets).toHaveLength(0);
            } else {
              expect(areaRes.targets).toHaveLength(1);
              expect(areaRes.targets[0]!.applied).toBe(out.applied);
              expect(areaRes.targets[0]!.skippedReason).toBe(out.skippedReason);
            }
          },
        ),
        { baseRuns: 350, fileHint: FILE_HINT },
      );
    });

    it("blocks live Demoralize inside an active Silence placed zone (target or intimidator) and restores eligibility when toggled off or outside", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          fc.integer({ min: 0, max: 5 }),
          fc.integer({ min: 0, max: 6 }),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          async (actorX, enemyDistSq, silenceActive, requiresAudible, hasCowardice, hasMindAffectingImm, hasFearImm) => {
            const intimidator = makeCanvasToken("t-int", "Intimidator", {
              gridX: actorX,
              gridY: 0,
              disposition: 1,
              size: "med",
            });
            const antipaladin = makeCanvasToken("t-anti", "Antipaladin", {
              gridX: enemyDistSq,
              gridY: 1,
              disposition: 1,
              items: hasCowardice ? [{ type: "feat", name: "Aura of Cowardice", system: {} }] : [],
            });
            const baseImmunities: string[] = [];
            if (hasMindAffectingImm) baseImmunities.push("mind-affecting");
            if (hasFearImm) baseImmunities.push("fear");

            const enemy = makeCanvasToken("t-foe", "Bandit", {
              gridX: enemyDistSq,
              gridY: 0,
              disposition: -1,
              hd: 3,
              wisMod: 0,
              size: "med",
              baseImmunities,
            });

            const sceneRegions: Array<Record<string, unknown>> = [];
            const scene = {
              id: "scene-silence-fuzz",
              grid: { size: 100, distance: 5 },
              regions: sceneRegions,
              createEmbeddedDocuments: vi.fn(async (_docType: string, payloads: Array<Record<string, unknown>>) => {
                return payloads.map((p, idx) => {
                  const reg: Record<string, unknown> = {
                    id: `reg-sil-${sceneRegions.length + idx + 1}`,
                    ...structuredClone(p),
                    update: vi.fn(async (patch: Record<string, unknown>) => {
                      if ("flags.pf1-next.placedAura.active" in patch) {
                        const pf1Next = (reg.flags as Record<string, Record<string, Record<string, unknown>>>)["pf1-next"]!;
                        pf1Next.placedAura!.active = patch["flags.pf1-next.placedAura.active"];
                      }
                      return reg;
                    }),
                  };
                  sceneRegions.push(reg);
                  return reg;
                });
              }),
            };

            const registry = new TokenSpatialRegistry();
            const gmRuntime = {
              sceneId: "scene-silence-fuzz",
              registry,
              game: { user: { isGM: true, isActiveGM: true } },
              canvas: {
                tokens: { placeables: [intimidator, antipaladin, enemy] },
                scene,
              },
            };

            // Place a 10-ft Silence zone centered at (4, 0) -> covers x in [2..6]
            const placed = await placePresetCanvasZone(
              "silence",
              {
                scene,
                originPx: { x: 450, y: 50 },
                radiusFt: 10,
                active: true,
              },
              gmRuntime,
            );
            if (!silenceActive) {
              await togglePlacedAuraRegion(placed.region, false, gmRuntime);
            } else {
              await syncCanvasAuras(gmRuntime);
            }

            const enemyInSilence = silenceActive && Math.abs(enemyDistSq - 4) * 5 <= 10;
            const actorInSilence = silenceActive && Math.abs(actorX - 4) * 5 <= 10;
            const enemyState = registry.getTokenState({ sceneId: "scene-silence-fuzz", tokenId: "t-foe" });
            expect(enemyState?.appliedConditions.includes("deafened") ?? false).toBe(enemyInSilence);

            const exec = await executeLiveDemoralize(
              {
                actorToken: intimidator,
                mode: "dazzling-display",
                checkTotal: 40,
                radiusFt: 30,
                requiresAudible,
              },
              gmRuntime,
            );

            expect(exec.result.targets).toHaveLength(1);
            const outcome = exec.result.targets[0]!;

            if (requiresAudible && (enemyInSilence || actorInSilence)) {
              expect(outcome.applied).toBe(false);
              expect(outcome.skippedReason).toBe("cannot-hear");
              expect(exec.appliedTokenIds).toEqual([]);
            } else if (hasMindAffectingImm) {
              expect(outcome.applied).toBe(false);
              expect(outcome.skippedReason).toBe("immune-mind-affecting");
              expect(exec.appliedTokenIds).toEqual([]);
            } else if (hasFearImm && !hasCowardice) {
              expect(outcome.applied).toBe(false);
              expect(outcome.skippedReason).toBe("immune-fear");
              expect(exec.appliedTokenIds).toEqual([]);
            } else {
              expect(outcome.applied).toBe(true);
              expect(outcome.skippedReason).toBeNull();
              expect(exec.appliedTokenIds).toEqual(["t-foe"]);
            }
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("honors Draconic Malice active buff (and never overrides mind-affecting immunity) and single-target modes in executeLiveDemoralize & evaluateActorClassAction", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          fc.constantFrom(...SINGLE_TARGET_MODES),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.integer({ min: 1, max: 9 }),
          fc.integer({ min: 1, max: 25 }),
          fc.boolean(),
          async (mode, draconicMaliceActive, hasFearImm, hasMindAffectingImm, targetX, nonlethalDmg, isCrit) => {
            const intimidator = makeCanvasToken("t-int", "Intimidator", {
              gridX: 0,
              gridY: 0,
              disposition: 1,
              size: "med",
              items: [
                {
                  type: "buff",
                  name: "Draconic Malice",
                  system: { active: draconicMaliceActive },
                },
              ],
            });
            const baseImmunities: string[] = [];
            if (hasFearImm) baseImmunities.push("fear");
            if (hasMindAffectingImm) baseImmunities.push("mind-affecting");

            const foe = makeCanvasToken("t-foe", "Foe", {
              gridX: targetX,
              gridY: 0,
              disposition: -1,
              hd: 3,
              wisMod: 0,
              size: "med",
              baseImmunities,
            });

            const registry = new TokenSpatialRegistry();
            const gmRuntime = {
              sceneId: "scene-single-mode",
              registry,
              game: { user: { isGM: true, isActiveGM: true } },
              canvas: {
                tokens: { placeables: [intimidator, foe] },
                scene: { id: "scene-single-mode", grid: { size: 100, distance: 5 }, regions: [] },
              },
            };

            const exec = await executeLiveDemoralize(
              {
                actorToken: intimidator,
                mode,
                targets: [foe],
                checkTotal: 35,
                radiusFt: 30,
                ...(mode === "enforcer" ? { nonlethalDamageDealt: nonlethalDmg, isCriticalHit: isCrit } : {}),
              },
              gmRuntime,
            );

            // Explicit single-target mode MUST preserve exact mode & never drop out-of-range targets from result.targets
            expect(exec.result.mode).toBe(mode);
            expect(exec.result.sourceId).toBe(`action:${mode}:t-int`);
            expect(exec.result.targets).toHaveLength(1);
            const outcome = exec.result.targets[0]!;

            if (targetX * 5 > 30) {
              expect(outcome.applied).toBe(false);
              expect(outcome.skippedReason).toBe("out-of-range");
            } else if (hasMindAffectingImm) {
              expect(outcome.applied).toBe(false);
              expect(outcome.skippedReason).toBe("immune-mind-affecting");
            } else if (hasFearImm && !draconicMaliceActive) {
              expect(outcome.applied).toBe(false);
              expect(outcome.skippedReason).toBe("immune-fear");
            } else {
              expect(outcome.applied).toBe(true);
              if (mode === "enforcer") {
                expect(outcome.conditionId).toBe(isCrit ? "frightened" : "shaken");
                expect(outcome.durationRounds).toBe(isCrit ? 1 : nonlethalDmg);
              } else {
                expect(outcome.conditionId).toBe("shaken");
              }
            }

            // Parity check: evaluateActorClassAction with active Draconic Malice buff
            const classRes = evaluateActorClassAction(intimidator.actor, mode, {
              actorToken: { id: "t-int", name: "Intimidator", x: 0, y: 0, disposition: "friendly" },
              checkTotal: 35,
              ...(mode === "enforcer" ? { nonlethalDamageDealt: nonlethalDmg, isCriticalHit: isCrit } : {}),
              target: {
                token: { id: "t-foe", name: "Foe", x: targetX, y: 0, disposition: "hostile", baseImmunities },
                hitDice: 3,
                wisMod: 0,
                size: "med",
              },
            }) as { applied: boolean; skippedReason: string | null };
            expect(classRes.applied).toBe(outcome.applied);
            expect(classRes.skippedReason).toBe(outcome.skippedReason);
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("gates Draconic Malice by item type/active state, normalizes numeric/object sizes, and respects Foundry wall LoE with placedOriginPx", async () => {
      assertFuzz(
        fc.property(
          fc.constantFrom("buff", "spell", "feat"),
          fc.boolean(),
          fc.boolean(),
          (itemType, active, disabled) => {
            const mods = detectActorDemoralizeModifiers([
              { name: "Draconic Malice", type: itemType, system: { active, disabled } },
            ]);
            const expected = !disabled && (itemType === "feat" || active);
            expect(mods.hasDraconicMalice).toBe(expected);
          },
        ),
        { baseRuns: 100, fileHint: FILE_HINT },
      );

      await assertAsyncFuzz(
        fc.asyncProperty(
          fc.integer({ min: 0, max: 8 }),
          fc.integer({ min: 0, max: 8 }),
          fc.boolean(),
          fc.boolean(),
          async (actorSizeIdx, targetSizeIdx, wallBlocked, useObjectSize) => {
            const actorSizeVal = useObjectSize
              ? { value: CANONICAL_SIZES[actorSizeIdx] }
              : actorSizeIdx;
            const targetSizeVal = useObjectSize
              ? { base: CANONICAL_SIZES[targetSizeIdx] }
              : targetSizeIdx;

            const hero = makeCanvasToken("t-hero", "Hero", { gridX: 0, gridY: 0, disposition: 1 });
            (hero.actor.system.traits as Record<string, unknown>).size = actorSizeVal;

            const foe = makeCanvasToken("t-foe", "Foe", {
              gridX: 8,
              gridY: 0,
              disposition: -1,
              hd: 2,
              wisMod: 0,
            });
            (foe.actor.system.traits as Record<string, unknown>).size = targetSizeVal;

            const registry = new TokenSpatialRegistry();
            const exec = await executeLiveDemoralize(
              {
                actorToken: hero,
                mode: "area-demoralize",
                checkTotal: 15,
                radiusFt: 20,
                placedOriginPx: { x: 750, y: 50 },
              },
              {
                sceneId: "scene-loe-size",
                registry,
                game: { user: { isGM: true, isActiveGM: true } },
                CONFIG: {
                  Canvas: {
                    polygonBackends: {
                      move: {
                        testCollision: () => wallBlocked,
                      },
                    },
                  },
                },
                canvas: {
                  tokens: { placeables: [hero, foe] },
                  scene: { id: "scene-loe-size", grid: { size: 100, distance: 5 }, regions: [] },
                },
              },
            );

            expect(exec.result.isPlacedOrigin).toBe(true);
            expect(exec.result.targets).toHaveLength(1);
            const outcome = exec.result.targets[0]!;
            const expectedSizeMod = actorSizeIdx > targetSizeIdx ? 4 : actorSizeIdx < targetSizeIdx ? -4 : 0;
            expect(outcome.sizeModifier).toBe(expectedSizeMod);

            if (wallBlocked) {
              expect(outcome.applied).toBe(false);
              expect(outcome.skippedReason).toBe("blocked-line-of-effect");
              expect(exec.appliedTokenIds).toEqual([]);
            } else {
              // DC = 10 + 2 + 0 = 12; effective check = 15 + expectedSizeMod >= 11
              if (15 + expectedSizeMod >= 12) {
                expect(outcome.applied).toBe(true);
                expect(exec.appliedTokenIds).toEqual(["t-foe"]);
              } else {
                expect(outcome.applied).toBe(false);
                expect(outcome.resisted).toBe(true);
                expect(exec.appliedTokenIds).toEqual([]);
              }
            }
          },
        ),
        { baseRuns: 100, fileHint: FILE_HINT },
      );
    });
  });

  describe("F11.4 — Player Chat-Card Privacy & Non-GM Execution Safety", () => {
    it("strictly strips hidden/SECRET targets, canary names/IDs, gmDetail, and gmApplyActions for non-GM viewers", () => {
      const targetSpecArb = fc.record({
        canaryHex: hexCanaryArb,
        x: fc.integer({ min: 1, max: 5 }),
        y: fc.integer({ min: -3, max: 3 }),
        hitDice: fc.integer({ min: 1, max: 25 }),
        wisMod: fc.integer({ min: -3, max: 12 }),
        size: fc.constantFrom(...CANONICAL_SIZES),
        disposition: fc.constantFrom<TokenDisposition>("hostile", "secret", "friendly", "neutral"),
        hidden: fc.boolean(),
        isBlinded: fc.boolean(),
        isDeafened: fc.boolean(),
        immuneFear: fc.boolean(),
        immuneMindAffecting: fc.boolean(),
        fearSuppressed: fc.boolean(),
      });

      assertFuzz(
        fc.property(
          fc.constantFrom<DemoralizeActionMode>(...STANDARD_NON_ESCALATING_MODES, "area-demoralize"),
          fc.integer({ min: 5, max: 50 }),
          fc.array(targetSpecArb, { minLength: 1, maxLength: 8 }),
          (mode, checkTotal, specs) => {
            const actorToken: SpatialToken = {
              id: "tok-pc",
              name: "Hero",
              x: 0,
              y: 0,
              disposition: "friendly",
            };

            const hiddenIds = new Set<string>();
            const hiddenNames = new Set<string>();

            const candidates: DemoralizeTargetInput[] = specs.map((s, idx) => {
              const id = `tok-${idx}-${s.canaryHex}`;
              const isHiddenOrSecret = s.hidden || s.disposition === "secret";
              const name = isHiddenOrSecret
                ? `PF1SECRET_FOE_${idx}_${s.canaryHex}`
                : `VisibleFoe_${idx}_${s.canaryHex}`;
              if (isHiddenOrSecret) {
                hiddenIds.add(id);
                hiddenNames.add(name);
              }
              const baseImmunities: string[] = [];
              if (s.immuneFear) baseImmunities.push("fear");
              if (s.immuneMindAffecting) baseImmunities.push("mind-affecting");

              return {
                token: {
                  id,
                  name,
                  x: s.x,
                  y: s.y,
                  disposition: s.disposition,
                  hidden: s.hidden,
                  isBlinded: s.isBlinded,
                  isDeafened: s.isDeafened,
                  baseImmunities,
                },
                hitDice: s.hitDice,
                wisMod: s.wisMod,
                size: s.size,
                fearImmunitySuppressed: s.fearSuppressed,
              };
            });

            const areaRes = evaluateAreaDemoralize(
              { token: actorToken, size: "med", checkTotal, mode },
              candidates,
              { radiusFt: 30, affects: "enemies" },
            );

            const playerCard = buildDemoralizeChatCardViewModel(areaRes, { viewer: "player" });
            const gmCard = buildDemoralizeChatCardViewModel(areaRes, { viewer: "gm" });

            // Player card privacy invariants
            expect(playerCard.viewer).toBe("player");
            expect(playerCard.gmApplyActions).toEqual([]);
            for (const row of playerCard.rows) {
              expect(row.gmDetail).toBeNull();
              expect(hiddenIds.has(row.targetTokenId)).toBe(false);
              expect(hiddenNames.has(row.targetName)).toBe(false);
              expect(row.badgeText).not.toContain("DC ");
            }
            expect(playerCard.appliedCount).toBe(
              playerCard.rows.filter((r) => r.status === "applied").length,
            );
            expect(playerCard.resistedCount).toBe(
              playerCard.rows.filter((r) => r.status === "resisted").length,
            );

            const serializedPlayer = JSON.stringify(playerCard);
            for (const hid of hiddenIds) {
              expect(serializedPlayer).not.toContain(hid);
            }
            for (const hname of hiddenNames) {
              expect(serializedPlayer).not.toContain(hname);
            }

            // GM card completeness invariants
            expect(gmCard.viewer).toBe("gm");
            expect(gmCard.rows).toHaveLength(areaRes.targets.length);
            for (const row of gmCard.rows) {
              expect(typeof row.gmDetail).toBe("string");
              expect(row.gmDetail).toContain("DC ");
            }
            expect(gmCard.gmApplyActions.map((a) => a.targetTokenId)).toEqual(
              areaRes.affectedTargets.map((t) => t.targetTokenId),
            );
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("prevents non-GM executeLiveDemoralize callers from mutating conditions while keeping playerCard redacted", async () => {
      await assertAsyncFuzz(
        fc.asyncProperty(
          hexCanaryArb,
          hexCanaryArb,
          fc.integer({ min: 15, max: 45 }),
          fc.boolean(),
          async (visHex, hidHex, checkTotal, isActiveGM) => {
            const hero = makeCanvasToken("t-hero", "Valeros", { gridX: 0, gridY: 0, disposition: 1 });
            const visibleFoe = makeCanvasToken(`t-vis-${visHex}`, `Goblin_${visHex}`, {
              gridX: 2,
              gridY: 0,
              disposition: -1,
              hd: 2,
              wisMod: 0,
            });
            const secretFoe = makeCanvasToken(`t-sec-${hidHex}`, `PF1SECRET_STALKER_${hidHex}`, {
              gridX: 1,
              gridY: 1,
              disposition: -2,
              hidden: true,
              hd: 2,
              wisMod: 0,
            });

            const registry = new TokenSpatialRegistry();
            const runtime = {
              sceneId: "scene-priv-live",
              registry,
              game: { user: { isGM: isActiveGM, isActiveGM } },
              canvas: {
                tokens: { placeables: [hero, visibleFoe, secretFoe] },
                scene: { id: "scene-priv-live", grid: { size: 100, distance: 5 }, regions: [] },
              },
            };

            const exec = await executeLiveDemoralize(
              { actorToken: hero, mode: "dazzling-display", checkTotal, radiusFt: 30 },
              runtime,
            );

            // Player card is ALWAYS privacy-redacted regardless of who executed
            expect(exec.playerCard.gmApplyActions).toEqual([]);
            expect(exec.playerCard.rows.every((r) => r.gmDetail === null)).toBe(true);
            const playerJson = JSON.stringify(exec.playerCard);
            expect(playerJson).not.toContain(`t-sec-${hidHex}`);
            expect(playerJson).not.toContain(`PF1SECRET_STALKER_${hidHex}`);

            if (!isActiveGM) {
              expect(exec.appliedTokenIds).toEqual([]);
              expect(visibleFoe.actor.setCondition).not.toHaveBeenCalled();
              expect(secretFoe.actor.setCondition).not.toHaveBeenCalled();
            } else {
              expect(exec.appliedTokenIds).toEqual(
                exec.gmCard.gmApplyActions.map((a) => a.targetTokenId),
              );
            }
          },
        ),
        { baseRuns: 100, fileHint: FILE_HINT },
      );
    });
  });
});
