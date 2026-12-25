import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { assertFuzz } from "./_fuzz-config";
import {
  getBaseClassForUnchained,
  normalizeClassTag,
} from "../../module/engine/class-tags";
import { isVitalStrikeLegal } from "../../module/engine/prerequisite-dag";
import type { AbilityKey, RulesetVariant, SizeKey } from "../../module/engine/types";
import {
  buildCombinedFullAttackRoutine,
  buildUnifiedStrikes,
  collectDrBypassTraits,
  computeFirearmEffectiveReloadAction,
  resolveRoutineLimbBudget,
  type StrikeActorState,
  type StrikeItemInput,
} from "../../module/combat-next/strike-factory";
import {
  buildFullAttackSequence,
  createSequenceRng,
  resolveAction,
} from "../../module/combat-next/action-resolver";
import {
  ALL_INQUISITOR_JUDGMENTS,
  ARCANE_POOL_WEAPON_PROPERTIES,
  evaluateAlchemistBomb,
  evaluateAlchemistMutagen,
  evaluateBardicPerformance,
  evaluateBrawlerMartialFlexibility,
  evaluateChallenge,
  evaluateChannelEnergy,
  evaluateFighterArmorTraining,
  evaluateFighterWeaponTraining,
  evaluateGunslingerGrit,
  evaluateInquisitorBane,
  evaluateInquisitorJudgments,
  evaluateInvestigatorInspiration,
  evaluateLayOnHands,
  evaluateMagusSpellRecall,
  evaluateMediumSpiritSurge,
  evaluateMonkKiPool,
  evaluateOpportuneParryAndRiposte,
  evaluatePanachePoolRegain,
  evaluatePrecisionRiderDice,
  evaluateRageEndEffects,
  evaluateResourcePoolTransaction,
  evaluateShifterClawsAndAspect,
  evaluateSmiteEvil,
  evaluateSmiteGood,
  evaluateSpellWeaponDelivery,
  evaluateSpontaneousConversion,
  evaluateStanceMutualExclusion,
  evaluateStunningFist,
  evaluateSynthesistEidolonTempHp,
  evaluateTargetedScalingStance,
  evaluateTouchOfCorruption,
  evaluateTurnStartModeTicks,
  evaluateWeaponClassDamageStat,
  evaluateWeaponEnhancementBudget,
  evaluateWizardOppositionSlotCost,
  isSwashbucklerWeaponEligible,
  normalizeResourcePoolTransaction,
  resolveRageProfile,
  type ChannelEnergyChoice,
  type InquisitorJudgmentKey,
} from "../../module/combat-next/class-actions-engine";
import {
  MEDIUM_SPIRITS,
  OCCULTIST_IMPLEMENT_SCHOOLS,
  allocateOccultistFocus,
  evaluateKineticistBlast,
  evaluateMediumSpirit,
  evaluateMesmeristStare,
  evaluatePsychicCast,
  kineticistDailyBurnCap,
  kineticistElementalOverflow,
  kineticistGatherPowerReduction,
  kineticistMaxBurnPerRound,
  occultistMaxImplementSchools,
  type GatherPowerMode,
} from "../../module/rules/occult-subsystems-engine";
import { BUILDER_CLASSES } from "../../module/ux-next/apps/character-builder";

const FILE_HINT = "tests/fuzz/F6-combat-strikes-classes-occult.fuzz.test.ts";

const ALL_54_CLASS_TAGS: readonly string[] = BUILDER_CLASSES.map((c) => c.tag);
const UNCHAINED_BASES = ["barbarian", "monk", "rogue", "summoner"] as const;
const SIZES: readonly SizeKey[] = ["fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"];
const RULESET_VARIANTS: readonly RulesetVariant[] = ["paizo_1pp", "eitr_2021"];
const ALIGNMENTS = ["LG", "NG", "CG", "LN", "N", "CN", "LE", "NE", "CE"] as const;

function assertFiniteNumbers(value: unknown, path = "root"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `Non-finite number at ${path}: ${String(value)}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertFiniteNumbers(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      assertFiniteNumbers(v, `${path}.${k}`);
    }
  }
}

function toCamelCase(snake: string): string {
  const parts = snake.split("_").filter(Boolean);
  return parts.map((p, idx) => (idx === 0 ? p : p[0]!.toUpperCase() + p.slice(1))).join("");
}

function toPascalCase(snake: string): string {
  const parts = snake.split("_").filter(Boolean);
  return parts.map((p) => p[0]!.toUpperCase() + p.slice(1)).join("");
}

function makeAbilities(str: number, dex: number, con = 1, int = 0, wis = 0, cha = 0): Record<AbilityKey, number> {
  return { str, dex, con, int, wis, cha };
}

describe("F6 — Combat Strikes, Class Actions, Class Tags & Occult Subsystems Fuzz", () => {
  /* ------------------------------------------------------------------------ */
  /*  1. Class Tag Normalization (`module/engine/class-tags.ts`)              */
  /* ------------------------------------------------------------------------ */
  describe("1. class-tags.ts — normalizeClassTag & getBaseClassForUnchained", () => {
    it("is idempotent and canonical across camelCase/kebab/snake/space/prefix variants of all 54 classes & Unchained aliases", () => {
      const styleArb = fc.constantFrom(
        "snake",
        "kebab",
        "camel",
        "pascal",
        "space",
        "upper-space",
        "class-prefix",
        "padded-class-prefix",
      );

      assertFuzz(
        fc.property(
          fc.constantFrom(...ALL_54_CLASS_TAGS),
          styleArb,
          (tag, style) => {
            const canonical = normalizeClassTag(tag);
            let variant: string;
            switch (style) {
              case "snake":
                variant = canonical;
                break;
              case "kebab":
                variant = canonical.replaceAll("_", "-");
                break;
              case "camel":
                variant = toCamelCase(canonical);
                break;
              case "pascal":
                variant = toPascalCase(canonical);
                break;
              case "space":
                variant = canonical.replaceAll("_", " ");
                break;
              case "upper-space":
                variant = canonical.replaceAll("_", " ").toUpperCase();
                break;
              case "class-prefix":
                variant = `class:${toCamelCase(canonical)}`;
                break;
              case "padded-class-prefix":
                variant = `  CLASS:${toPascalCase(canonical).replaceAll("_", " ")}  `;
                break;
            }
            const first = normalizeClassTag(variant);
            const second = normalizeClassTag(first);
            expect(first).toBe(canonical);
            expect(second).toBe(first);
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );

      const unchainedVariantArb = fc.constantFrom(
        "camel-suffix",
        "snake-suffix",
        "kebab-suffix",
        "paren-suffix",
        "concat-suffix",
        "camel-prefix",
        "uc-prefix",
        "u-prefix",
        "class-prefix-space",
      );

      assertFuzz(
        fc.property(
          fc.constantFrom(...UNCHAINED_BASES),
          unchainedVariantArb,
          (base, form) => {
            const cap = base[0]!.toUpperCase() + base.slice(1);
            let raw: string;
            switch (form) {
              case "camel-suffix":
                raw = `${base}Unchained`;
                break;
              case "snake-suffix":
                raw = `${base}_unchained`;
                break;
              case "kebab-suffix":
                raw = `${base}-unchained`;
                break;
              case "paren-suffix":
                raw = `${cap} (Unchained)`;
                break;
              case "concat-suffix":
                raw = `${base}unchained`;
                break;
              case "camel-prefix":
                raw = `unchained${cap}`;
                break;
              case "uc-prefix":
                raw = `uc_${base}`;
                break;
              case "u-prefix":
                raw = `u${base}`;
                break;
              case "class-prefix-space":
                raw = `class:Unchained ${cap}`;
                break;
            }
            const norm = normalizeClassTag(raw);
            expect(norm).toBe(`unchained_${base}`);
            expect(normalizeClassTag(norm)).toBe(`unchained_${base}`);
            expect(getBaseClassForUnchained(raw)).toBe(base);
            expect(getBaseClassForUnchained(getBaseClassForUnchained(raw))).toBe(base);
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("never throws and stays idempotent & snake_case-clean on arbitrary Unicode strings", () => {
      assertFuzz(
        fc.property(fc.string({ minLength: 0, maxLength: 64 }), (raw) => {
          const once = normalizeClassTag(raw);
          const twice = normalizeClassTag(once);
          expect(once).toMatch(/^[a-z0-9_]*$/);
          expect(twice).toBe(once);
          const baseOnce = getBaseClassForUnchained(raw);
          const baseTwice = getBaseClassForUnchained(baseOnce);
          expect(baseTwice).toBe(baseOnce);
        }),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  2. Strike Factory & Action Sequence (`strike-factory.ts`)               */
  /* ------------------------------------------------------------------------ */
  describe("2. strike-factory.ts — Attack Economy, Vital Strike, Haste+Speed, Limbs, Firearms & Grips", () => {
    it("prevents Rapid Shot and Manyshot from ever leaking onto single attacks, crossbows, firearms, or rays", () => {
      const weaponKindArb = fc.constantFrom("bow", "crossbow", "firearm", "ray", "melee");

      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 20 }),
          fc.integer({ min: -2, max: 10 }),
          weaponKindArb,
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          (bab, dexMod, wKind, fullAttack, rapidShot, manyshot, haste) => {
            const isRanged = wKind !== "melee";
            const isBow = wKind === "bow";
            const isFirearm = wKind === "firearm";
            const isRay = wKind === "ray";

            // 2A. buildFullAttackSequence single vs full attack law
            const seq = buildFullAttackSequence({
              bab,
              fullAttack,
              attackKind: isRay ? "ranged-touch" : (isRanged ? "ranged" : "melee"),
              toggles: { rapidShot, manyshot, haste },
              isBow,
              isRayOrSpellTouch: isRay,
              isFirearm,
            });

            if (!fullAttack) {
              expect(seq).toHaveLength(1);
              expect(seq[0]!.isManyshot).toBeFalsy();
              expect(seq[0]!.isRapidShot).toBeFalsy();
              expect(seq[0]!.isHaste).toBeFalsy();
            } else {
              expect(seq[0]!.isManyshot).toBe(Boolean(manyshot && isBow));
              const rapidCount = seq.filter((s) => s.isRapidShot).length;
              expect(rapidCount).toBe(rapidShot && isRanged && !isRay ? 1 : 0);
            }

            // 2B. resolveAction single attack: Rapid Shot -2 and Manyshot 2-arrow NEVER leak
            if (!fullAttack && isRanged) {
              const withToggles = resolveAction({
                actionName: wKind,
                attackKind: isRay ? "ranged-touch" : "ranged",
                fullAttack: false,
                bab,
                baseAttackBonus: bab + dexMod,
                isBow,
                isRayOrSpellTouch: isRay,
                rollOptions: isFirearm ? ["attack:firearm-touch"] : [],
                damageInstances: [{ formula: "1d8", damageType: "piercing", category: "weapon-base" }],
                toggles: { rapidShot, manyshot },
                target: { tokenId: "t1", name: "Target", ac: 15, touchAc: 10, flatFootedAc: 15 },
                rng: createSequenceRng([15, 5, 5]),
              });
              const withoutToggles = resolveAction({
                actionName: wKind,
                attackKind: isRay ? "ranged-touch" : "ranged",
                fullAttack: false,
                bab,
                baseAttackBonus: bab + dexMod,
                isBow,
                isRayOrSpellTouch: isRay,
                rollOptions: isFirearm ? ["attack:firearm-touch"] : [],
                damageInstances: [{ formula: "1d8", damageType: "piercing", category: "weapon-base" }],
                toggles: { rapidShot: false, manyshot: false },
                target: { tokenId: "t1", name: "Target", ac: 15, touchAc: 10, flatFootedAc: 15 },
                rng: createSequenceRng([15, 5, 5]),
              });
              expect(withToggles.attacks).toHaveLength(1);
              expect(withToggles.attacks[0]!.isManyshot).toBe(false);
              expect(withToggles.attacks[0]!.arrowCount).toBe(1);
              expect(withToggles.attacks[0]!.attackBonus).toBe(withoutToggles.attacks[0]!.attackBonus);
            }

            // 2C. buildUnifiedStrikes weapon eligibility gating
            const item: StrikeItemInput = {
              id: `wpn-${wKind}`,
              name: isBow ? "Composite Longbow" : (wKind === "crossbow" ? "Heavy Crossbow" : (isFirearm ? "Early Pistol" : (isRay ? "Ray of Frost" : "Longsword"))),
              type: "weapon",
              equipped: true,
              proficient: true,
              weaponSubtype: isRanged ? "ranged" : "1h",
              isCrossbow: wKind === "crossbow",
              isFirearm,
              isRayOrSpellTouch: isRay,
              isTouch: isRay || isFirearm,
              damageDice: "1d8",
              damageTypes: [isRay ? "cold" : "piercing"],
            };
            const actor: StrikeActorState = {
              bab,
              abilityMods: makeAbilities(2, dexMod),
            };
            const strike = buildUnifiedStrikes(actor, [item], {
              rapidShot,
              manyshot,
              includeUnarmed: false,
            })[0]!;

            expect(strike.manyshotFirstStrike).toBe(Boolean(manyshot && isBow));
            expect(strike.attacks[0]!.projectiles).toBe(manyshot && isBow ? 2 : 1);
            const rapidChips = strike.attacks.filter((c) => c.kind === "rapid-shot");
            expect(rapidChips).toHaveLength(rapidShot && isRanged && !isRay ? 1 : 0);
            assertFiniteNumbers(strike.breakdown.attackTotal);
            assertFiniteNumbers(strike.breakdown.damageTotal);
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("enforces Vital Strike action mutual exclusions, EitR Savage Charge gating, and max-tier non-stacking", () => {
      const actionArb = fc.constantFrom(
        "standardAttack",
        "fullAttack",
        "charge",
        "springAttack",
      );
      const dieArb = fc.constantFrom("1d4", "1d6", "1d8", "1d10", "1d12", "2d6");

      assertFuzz(
        fc.property(
          fc.constantFrom(...RULESET_VARIANTS),
          actionArb,
          dieArb,
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.integer({ min: 1, max: 20 }),
          (variant, action, die, vs, ivs, gvs, hasSavageCharge, bab) => {
            const actionOpt =
              action === "fullAttack"
                ? "action:full-attack"
                : action === "charge"
                  ? "action:charge"
                  : action === "springAttack"
                    ? "action:spring-attack"
                    : "action:standard-attack";
            const opts: string[] = [actionOpt];
            if (hasSavageCharge) opts.push("self:feat:savage-charge");

            const actor: StrikeActorState = {
              bab,
              rulesetVariant: variant,
              abilityMods: makeAbilities(4, 2),
            };
            const sword: StrikeItemInput = {
              id: "vs-sword",
              name: "Greatsword",
              type: "weapon",
              equipped: true,
              proficient: true,
              weaponSubtype: "2h",
              enh: 2,
              damageDice: die,
              damageTypes: ["slashing"],
            };

            const strike = buildUnifiedStrikes(actor, [sword], {
              options: opts,
              vitalStrike: vs,
              improvedVitalStrike: ivs,
              greaterVitalStrike: gvs,
              includeUnarmed: false,
            })[0]!;

            const vsParts = strike.damageParts.filter((p) => p.category === "vital-strike");
            const requestedTier = gvs ? 3 : (ivs ? 2 : (vs ? 1 : 0));
            const legalByOracle = isVitalStrikeLegal(variant, hasSavageCharge, action);

            if (!legalByOracle || requestedTier === 0) {
              expect(vsParts).toHaveLength(0);
            } else {
              // Exactly ONE Vital Strike part (MAX tier only, never stacking 1+2+3=6x)
              expect(vsParts).toHaveLength(1);
              expect(vsParts[0]!.multiplyOnCrit).toBe(false);
              expect(vsParts[0]!.flat).toBe(0);
              const match = /^(\d+)d(\d+)$/.exec(die)!;
              const expectedDice = `${Number(match[1]) * requestedTier}d${match[2]}`;
              expect(vsParts[0]!.formula).toBe(expectedDice);
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("enforces Haste + Speed non-stacking across manufactured, natural, and combined routines", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 20 }),
          fc.boolean(),
          fc.boolean(),
          fc.constantFrom("1h", "2h", "ranged"),
          (bab, haste, isSpeedWeapon, subtype) => {
            const actor: StrikeActorState = {
              bab,
              abilityMods: makeAbilities(4, 4),
            };
            const makeItem = (speed: boolean): StrikeItemInput => ({
              id: "spd-wpn",
              name: subtype === "ranged" ? "Longbow" : "Longsword",
              type: "weapon",
              equipped: true,
              proficient: true,
              weaponSubtype: subtype,
              isSpeedWeapon: speed,
              damageDice: "1d8",
              damageTypes: ["slashing"],
            });

            const strike = buildUnifiedStrikes(actor, [makeItem(isSpeedWeapon)], {
              haste,
              includeUnarmed: false,
            })[0]!;

            const hasteChips = strike.attacks.filter((c) => c.kind === "haste");
            const expectedExtra = haste || isSpeedWeapon ? 1 : 0;
            expect(hasteChips).toHaveLength(expectedExtra);

            if (haste && isSpeedWeapon) {
              const hasteOnly = buildUnifiedStrikes(actor, [makeItem(false)], {
                haste: true,
                includeUnarmed: false,
              })[0]!;
              expect(strike.attacks.length).toBe(hasteOnly.attacks.length);
            }

            // Combined pure-natural routine with primary + secondary naturals + Haste:
            // strictly <= 1 Haste slot total, and NEVER on secondary natural attacks!
            const natRoutine = buildCombinedFullAttackRoutine(
              actor,
              [
                {
                  id: "nat-bite",
                  name: "Bite",
                  type: "attack",
                  subType: "natural",
                  equipped: true,
                  naturalPrimary: true,
                  naturalCount: 1,
                  damageDice: "1d8",
                  damageTypes: ["piercing"],
                },
                {
                  id: "nat-wings",
                  name: "Wings",
                  type: "attack",
                  subType: "natural",
                  equipped: true,
                  naturalPrimary: false,
                  naturalCount: 2,
                  damageDice: "1d6",
                  damageTypes: ["bludgeoning"],
                },
              ],
              { haste },
              "natural",
            );
            expect(natRoutine).not.toBeNull();
            const routineHasteSlots = natRoutine!.routineSlots.filter((s) => s.kind === "haste");
            expect(routineHasteSlots).toHaveLength(haste ? 1 : 0);
            if (haste) {
              expect(routineHasteSlots[0]!.sourceItemId).toBe("nat-bite");
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("enforces mixed weapon + natural limb budgets, shield occupancy, and sole-vs-multi natural Str scaling", () => {
      assertFuzz(
        fc.property(
          fc.constantFrom("none", "1h", "2h"),
          fc.constantFrom("none", "buckler", "heavy-shield"),
          fc.integer({ min: 1, max: 4 }),
          fc.integer({ min: 0, max: 2 }),
          fc.integer({ min: 1, max: 10 }),
          fc.boolean(),
          (weaponMode, shieldMode, clawCount, wingCount, strMod, multiattack) => {
            const weapons =
              weaponMode === "none"
                ? []
                : [{ id: "w1", name: "Sword", grip: weaponMode, weaponSubtype: weaponMode }];
            const shields =
              shieldMode === "none"
                ? []
                : [{
                    id: "s1",
                    name: shieldMode === "buckler" ? "Buckler" : "Heavy Steel Shield",
                    equipped: true,
                    isBuckler: shieldMode === "buckler",
                  }];
            const naturals = [
              { id: "n-claws", name: "Claws", naturalCount: clawCount },
              ...(wingCount > 0 ? [{ id: "n-wings", name: "Wings", naturalCount: wingCount }] : []),
            ];

            const budget = resolveRoutineLimbBudget(weapons, shields, naturals);
            const expectedOccupiedHands =
              (weaponMode === "2h" ? 2 : (weaponMode === "1h" ? 1 : 0))
              + (shieldMode === "heavy-shield" ? 1 : 0);
            expect(budget.occupiedHands).toBe(expectedOccupiedHands);

            const freeClaws = budget.availableNaturals.find((n) => n.item.id === "n-claws")?.effectiveCount ?? 0;
            expect(freeClaws).toBe(Math.max(0, clawCount - expectedOccupiedHands));

            const freeWings = budget.availableNaturals.find((n) => n.item.id === "n-wings")?.effectiveCount ?? 0;
            expect(freeWings).toBe(wingCount);

            // Mixed routine demotes ALL surviving naturals to secondary (-5 / -2 Multiattack, 0.5x Str)
            const actor: StrikeActorState = {
              bab: 6,
              abilityMods: makeAbilities(strMod, 2),
            };
            const items: StrikeItemInput[] = [
              ...(weaponMode !== "none"
                ? [{
                    id: "w1",
                    name: weaponMode === "2h" ? "Greatsword" : "Longsword",
                    type: "weapon" as const,
                    equipped: true,
                    proficient: true,
                    weaponSubtype: weaponMode,
                    damageDice: "1d8",
                    damageTypes: ["slashing"],
                  }]
                : []),
              ...(shieldMode !== "none"
                ? [{
                    id: "s1",
                    name: shieldMode === "buckler" ? "Buckler" : "Heavy Steel Shield",
                    type: "equipment" as const,
                    subType: "shield",
                    equipped: true,
                  }]
                : []),
              {
                id: "n-claws",
                name: "Claws",
                type: "attack",
                subType: "natural",
                equipped: true,
                naturalPrimary: true,
                naturalCount: clawCount,
                damageDice: "1d6",
                damageTypes: ["slashing"],
              },
              {
                id: "n-bite",
                name: "Bite",
                type: "attack",
                subType: "natural",
                equipped: true,
                naturalPrimary: true,
                naturalCount: 1,
                damageDice: "1d8",
                damageTypes: ["piercing"],
              },
            ];

            if (weaponMode !== "none") {
              const mixedStrikes = buildUnifiedStrikes(actor, items, {
                mixedNaturalRoutine: true,
                multiattack,
                includeUnarmed: false,
              });
              const mixedNaturals = mixedStrikes.filter((s) => s.category === "natural");
              for (const ns of mixedNaturals) {
                expect(ns.isNaturalPrimary).toBe(false);
                expect(ns.breakdown.damageTotal).toBe(Math.floor(strMod * 0.5));
                expect(ns.attacks[0]!.bonus).toBe(6 + strMod + (multiattack ? -2 : -5));
              }
            }

            // Sole natural attack (1 count, 1 type) -> 1.5x Str; single type with >=2 count -> 1.0x Str
            const singleTypeOnly = buildUnifiedStrikes(
              actor,
              [{
                id: "n-solo",
                name: "Wing",
                type: "attack",
                subType: "natural",
                equipped: true,
                naturalPrimary: false,
                naturalCount: clawCount,
                damageDice: "1d6",
                damageTypes: ["bludgeoning"],
              }],
              { includeUnarmed: false },
            )[0]!;
            expect(singleTypeOnly.isNaturalPrimary).toBe(true);
            expect(singleTypeOnly.breakdown.damageTotal).toBe(
              clawCount === 1 ? Math.floor(strMod * 1.5) : strMod,
            );
          },
        ),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });

    it("prevents unloaded launcher material leakage and enforces firearm misfire/reload laws", () => {
      const materialArb = fc.constantFrom("adamantine", "coldIron", "alchemicalSilver", "steel");
      const launcherArb = fc.constantFrom("bow", "crossbow", "early-pistol", "advanced-rifle", "melee");

      assertFuzz(
        fc.property(
          launcherArb,
          materialArb,
          fc.integer({ min: 0, max: 5 }),
          fc.option(materialArb, { nil: null }),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          (kind, launcherMat, enh, ammoMat, broken, alchCart, rapidReload, hasFreeHand) => {
            const isMelee = kind === "melee";
            const isFirearm = kind === "early-pistol" || kind === "advanced-rifle";
            const firearmEra = kind === "advanced-rifle" ? "advanced" : (kind === "early-pistol" ? "early" : null);

            const effectiveAmmo = isMelee
              ? null
              : (ammoMat
                  ? { name: `${ammoMat} ammo`, remaining: 10, material: ammoMat === "steel" ? undefined : ammoMat }
                  : null);

            // 2E. Direct collectDrBypassTraits check
            const drRes = collectDrBypassTraits({
              damageTypes: ["piercing"],
              enh,
              materials: launcherMat === "steel" ? [] : [launcherMat],
              alignments: [],
              specialQualities: [],
              ammo: effectiveAmmo,
              isNaturalAttack: false,
              attackerDrTraits: [],
              isProjectileLauncher: !isMelee,
            });
            const expectedActualAdamantine = isMelee
              ? launcherMat === "adamantine"
              : ammoMat === "adamantine";
            expect(drRes.isActualAdamantine).toBe(expectedActualAdamantine);

            // 2F. End-to-end buildUnifiedStrikes check
            const item: StrikeItemInput = {
              id: `mat-${kind}`,
              name: isMelee ? "Longsword" : (kind === "bow" ? "Longbow" : (kind === "crossbow" ? "Heavy Crossbow" : (kind === "early-pistol" ? "Pistol" : "Rifle"))),
              type: "weapon",
              equipped: true,
              proficient: true,
              weaponSubtype: isMelee ? "1h" : (kind === "advanced-rifle" ? "2h" : "ranged"),
              held: isMelee ? "1h" : "ranged",
              enh,
              broken,
              material: launcherMat === "steel" ? undefined : launcherMat,
              isCrossbow: kind === "crossbow",
              isFirearm,
              firearmEra,
              alchemicalCartridge: alchCart,
              rangeIncrementFt: isMelee ? null : 20,
              damageDice: "1d8",
              damageTypes: ["piercing"],
              ammo: effectiveAmmo,
            };

            const strike = buildUnifiedStrikes(
              { bab: 6, abilityMods: makeAbilities(3, 4) },
              [item],
              { includeUnarmed: false },
            )[0]!;

            expect(strike.isActualAdamantine).toBe(expectedActualAdamantine);
            expect(strike.ignoresHardnessBelow).toBe(expectedActualAdamantine ? 20 : undefined);

            if (isFirearm && firearmEra) {
              expect(strike.isFirearm).toBe(true);
              expect(strike.isRayOrSpellTouch).toBe(false);
              expect(strike.firearmSpec).not.toBeNull();
              const spec = strike.firearmSpec!;
              expect(spec.effectiveMisfire).toBe(spec.baseMisfire + (broken ? 4 : 0) + (alchCart ? 1 : 0));

              const reload = computeFirearmEffectiveReloadAction({
                firearmEra,
                isTwoHanded: kind === "advanced-rifle",
                hasRapidReload: rapidReload,
                alchemicalCartridge: alchCart,
                hasFreeHand,
              });
              expect(["free", "swift", "move", "standard", "full-round"]).toContain(reload);
              if (!hasFreeHand) {
                expect(reload).not.toBe("free");
              }
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("enforces melee grip Str multipliers (2H 1.5x non-light, 1H/light 1.0x, offhand 0.5x/Double Slice, negative Str unscaled) with zero NaN", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: -5, max: 12 }),
          fc.integer({ min: 0, max: 20 }),
          fc.constantFrom("light", "1h", "2h"),
          fc.constantFrom("1h", "2h", "offhand"),
          fc.boolean(),
          (strMod, bab, subtype, requestedGrip, doubleSlice) => {
            const weapon: StrikeItemInput = {
              id: "grip-wpn",
              name: "Test Blade",
              type: "weapon",
              equipped: true,
              proficient: true,
              weaponSubtype: subtype,
              held: requestedGrip,
              damageDice: "1d8",
              damageTypes: ["slashing"],
            };
            const actor: StrikeActorState = {
              bab,
              abilityMods: makeAbilities(strMod, 2),
            };
            const strike = buildUnifiedStrikes(actor, [weapon], {
              doubleSlice,
              gripOverrides: { "grip-wpn": requestedGrip },
              includeUnarmed: false,
            })[0]!;

            let expectedStrDmg: number;
            if (strMod < 0) {
              expectedStrDmg = strMod;
            } else if (requestedGrip === "2h" && subtype !== "light") {
              expectedStrDmg = Math.floor(strMod * 1.5);
            } else if (requestedGrip === "offhand" && !doubleSlice) {
              expectedStrDmg = Math.floor(strMod * 0.5);
            } else {
              expectedStrDmg = strMod;
            }

            expect(strike.breakdown.damageTotal).toBe(expectedStrDmg);
            assertFiniteNumbers(strike.breakdown.attackTotal);
            assertFiniteNumbers(strike.breakdown.damageTotal);
            assertFiniteNumbers(strike.iterativeBonuses);
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  3. Class Actions Engine (`module/combat-next/class-actions-engine.ts`)  */
  /* ------------------------------------------------------------------------ */
  describe("3. class-actions-engine.ts — Sweeps Across All 6 Shapes & Turn-Loop Evaluators", () => {
    it("Shape 1: resource pools, Rage/Bloodrage/Unchained, Smite, Judgments, Bard, Mutagen, Fighter, Monk — zero throws/NaN + invariants", () => {
      const classTagArb = fc.constantFrom(
        "barbarian",
        "barbarianUnchained",
        "unchained_barbarian",
        "bloodrager",
        "monk",
        "monkUnchained",
        "unchained_monk",
        "fighter",
        "inquisitor",
      );

      assertFuzz(
        fc.property(
          fc.integer({ min: -2, max: 24 }),
          fc.integer({ min: -5, max: 14 }),
          fc.integer({ min: -2, max: 25 }),
          fc.integer({ min: 0, max: 20 }),
          classTagArb,
          fc.constantFrom(...ALIGNMENTS),
          fc.boolean(),
          fc.subarray([...ALL_INQUISITOR_JUDGMENTS], { minLength: 0, maxLength: 5 }),
          (level, statMod, poolAvail, cooldownOrRounds, classTag, alignment, flag, judgments) => {
            // ResourcePoolTransaction conservation
            const tx = normalizeResourcePoolTransaction({ poolTag: "rage", amount: 1, per: "round" });
            const act = evaluateResourcePoolTransaction({ transaction: tx, phase: "activate", available: poolAvail });
            expect(act.nextRemaining).toBeGreaterThanOrEqual(0);
            expect(act.allowed).toBe(Math.max(0, poolAvail) >= 1);
            assertFiniteNumbers(act);

            const tick = evaluateTurnStartModeTicks({
              activeModes: ["self:mode:rage", "self:mode:inspire-courage"],
              pools: { rage: Math.max(0, poolAvail), "bardic-performance": Math.max(0, poolAvail) },
            });
            assertFiniteNumbers(tick);

            // Mutual exclusion: Rage vs Bloodrage
            const excl = evaluateStanceMutualExclusion({
              activeModes: ["self:mode:rage"],
              requestedMode: "self:mode:bloodrage",
            });
            expect(excl.allowed).toBe(false);

            // Rage / Unchained Rage / Bloodrage
            const rage = resolveRageProfile({
              isUnchainedBarbarian: false,
              classTag,
              classLevel: level,
              totalHitDice: Math.max(1, level),
              roundsSinceLastRageEnd: cooldownOrRounds,
              activeModes: flag ? ["self:mode:bloodrage"] : [],
            });
            assertFiniteNumbers(rage);
            if (rage.variant === "unchained-barbarian" && cooldownOrRounds < 10) {
              expect(rage.tempHpGain).toBe(0);
              expect(rage.tempHpBlockedByCooldown).toBe(true);
            }

            const rageEnd = evaluateRageEndEffects({
              isUnchainedBarbarian: rage.variant === "unchained-barbarian",
              classLevel: level,
              roundsRaged: Math.max(1, cooldownOrRounds),
              currentHp: 50,
              currentTempHp: 25,
              tempHpSources: { rage: 15, false_life: 10 },
            });
            assertFiniteNumbers(rageEnd);
            if (rage.variant === "unchained-barbarian") {
              expect(rageEnd.projectedTempHp).toBe(10);
            }

            // Synthesist Eidolon Temp HP drain & banishment
            const synth = evaluateSynthesistEidolonTempHp({
              eidolonTempHpBefore: Math.max(0, poolAvail),
              damageApplied: cooldownOrRounds,
              otherTempHp: 5,
              summonerCurrentHp: 30,
              fusedLinkSacrificeHp: flag ? 2 : 0,
            });
            assertFiniteNumbers(synth);
            expect(synth.eidolonTempHpAfter).toBeGreaterThanOrEqual(0);
            expect(synth.otherTempHpAfter).toBeGreaterThanOrEqual(0);

            // Smite Evil (never negative Cha bonus)
            const smite = evaluateSmiteEvil({
              paladinLevel: level,
              chaMod: statMod,
              targetIsEvil: flag,
              targetCreatureTypes: ["outsider"],
              isFirstHit: true,
            });
            assertFiniteNumbers(smite);
            expect(smite.attackBonus).toBeGreaterThanOrEqual(0);
            expect(smite.deflectionAcBonus).toBeGreaterThanOrEqual(0);

            // Inquisitor Judgments (active count <= maxSimultaneous)
            const judg = evaluateInquisitorJudgments({
              inquisitorLevel: level,
              activeJudgments: judgments as InquisitorJudgmentKey[],
              alignment,
            });
            assertFiniteNumbers(judg);
            expect(judg.activeJudgments.length).toBeLessThanOrEqual(judg.maxSimultaneous);

            // Bardic Performance, Mutagen, Fighter Armor/Weapon Training, Monk Ki & Stunning Fist
            assertFiniteNumbers(evaluateBardicPerformance({ mode: flag ? "inspire-courage" : "dirge-of-doom", bardLevel: level }));
            assertFiniteNumbers(evaluateAlchemistMutagen({ variant: "str", tier: flag ? "grand" : "standard", isCognatogen: !flag }));
            assertFiniteNumbers(evaluateFighterArmorTraining({ fighterLevel: level, armorCategory: "heavy", baseAcp: -6, baseMaxDex: 1, baseSpeedFt: 30 }));
            assertFiniteNumbers(evaluateFighterWeaponTraining({ fighterLevel: level, weaponGroups: ["heavy-blades"], trainedGroups: ["heavy-blades", "bows"], hasGlovesOfDueling: flag }));
            const ki = evaluateMonkKiPool({ monkLevel: level, abilityMod: statMod, currentKi: poolAvail, classTag });
            assertFiniteNumbers(ki);
            expect(ki.maxPool).toBeGreaterThanOrEqual(0);
            assertFiniteNumbers(evaluateStunningFist({ monkLevel: level, totalCharacterLevel: Math.max(1, level), wisMod: statMod, usesRemaining: poolAvail, targetCreatureTypes: flag ? ["undead"] : ["humanoid"] }));
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("Shapes 2–6: Enhancement Budget, Bane, Spellstrike x2 cap, Channel Energy exclusivity, Parry/Riposte & Spell Recall", () => {
      const propKeys = Object.keys(ARCANE_POOL_WEAPON_PROPERTIES);
      const channelChoices: readonly ChannelEnergyChoice[] = [
        "positive-heal-living",
        "positive-harm-undead",
        "negative-harm-living",
        "negative-heal-undead",
      ];

      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 20 }),
          fc.integer({ min: 0, max: 6 }),
          fc.integer({ min: 0, max: 6 }),
          fc.integer({ min: -4, max: 10 }),
          fc.subarray(propKeys, { minLength: 0, maxLength: 3 }),
          fc.constantFrom(...channelChoices),
          fc.constantFrom(...SIZES),
          fc.constantFrom(...SIZES),
          fc.constantFrom("light", "1h", "2h", "natural"),
          fc.boolean(),
          (level, baseEnh, budget, statMod, props, chChoice, atkSize, defSize, handedness, flag) => {
            // Shape 2: WeaponEnhancementBudget
            const enhRes = evaluateWeaponEnhancementBudget({
              baseNumericEnh: baseEnh,
              pointBudget: budget,
              classLevel: Math.max(1, level),
              selectedProperties: props,
            });
            assertFiniteNumbers(enhRes);
            if (enhRes.valid) {
              expect(enhRes.finalNumericEnh).toBeLessThanOrEqual(5);
              expect(enhRes.totalEquivalentBonus).toBeLessThanOrEqual(10);
              expect(enhRes.spentPoints).toBeLessThanOrEqual(enhRes.pointBudget);
            }

            // Inquisitor Bane non-stacking
            const bane = evaluateInquisitorBane({
              inquisitorLevel: Math.max(1, level),
              baseWeaponEnh: baseEnh,
              selectedBaneType: "undead",
              targetCreatureTypes: ["undead"],
              weaponAlreadyHasMatchingBane: flag,
            });
            assertFiniteNumbers(bane);
            if (flag) {
              expect(bane.doubleStackPrevented).toBe(true);
              expect(bane.addedEnhancementBonus).toBe(0);
            }

            // Shape 3: Magus Spellstrike — spell crit multiplier ALWAYS strictly x2
            const spellstrike = evaluateSpellWeaponDelivery({
              spellName: "Shocking Grasp",
              isMeleeTouchSpell: flag,
              weaponCritThreatMin: 15,
              weaponCritMultiplier: Math.max(2, Math.min(4, baseEnh)),
              spellCombatActive: !flag,
              spellDamageFormula: "5d6",
              spellDamageType: "electricity",
              weaponDamageFormula: "1d6",
              weaponDamageType: "slashing",
            });
            assertFiniteNumbers(spellstrike);
            expect(spellstrike.spellCritMultiplier).toBe(2);
            if (spellstrike.allowed) {
              const spellInst = spellstrike.combinedInstances.find((i) => i.source === "spell");
              expect(spellInst?.critMultiplierCap).toBe(2);
            }

            // Shape 4: Channel Energy exclusive polarity (NEVER both heal and damage in the same burst!)
            const ch = evaluateChannelEnergy({
              clericLevel: Math.max(1, level),
              chaMod: statMod,
              choice: chChoice,
              rolledAmount: 14,
              hasSelectiveChanneling: flag,
              excludedTargetIds: ["ally-1"],
              targets: [
                { id: "ally-1", name: "Ally", isUndead: false, willSaveBonus: 4, willSaveRoll: 10 },
                { id: "ally-2", name: "Living", isUndead: false, willSaveBonus: 2, willSaveRoll: 8 },
                { id: "undead-1", name: "Skeleton", isUndead: true, channelResistance: 2, willSaveBonus: 3, willSaveRoll: 12 },
                { id: "construct-1", name: "Golem", isUndead: false, isConstruct: true },
              ],
            });
            assertFiniteNumbers(ch);
            const effects = new Set(ch.outcomes.map((o) => o.effect).filter((e) => e !== "none"));
            expect(effects.size).toBeLessThanOrEqual(1);
            expect(ch.outcomes.find((o) => o.targetId === "construct-1")?.affected).toBe(false);

            assertFiniteNumbers(evaluateLayOnHands({ paladinLevel: level, chaMod: statMod, targetIsSelf: flag, targetIsUndead: !flag }));
            assertFiniteNumbers(evaluateAlchemistBomb({ alchemistLevel: Math.max(1, level), intMod: statMod, hasPreciseBombs: flag, hasFastBombs: !flag }));

            // Shape 5: Swashbuckler Opportune Parry & Riposte
            const weaponSpec = {
              isMelee: flag,
              handedness,
              damageTypes: ["piercing"],
            };
            const eligible = isSwashbucklerWeaponEligible(weaponSpec);
            expect(eligible).toBe(flag && (handedness === "light" || handedness === "1h"));

            const parry = evaluateOpportuneParryAndRiposte({
              weapon: weaponSpec,
              panacheRemaining: baseEnh,
              aoosRemaining: budget,
              attackerSize: atkSize,
              defenderSize: defSize,
              parryAttackBonus: 10,
              parryD20Roll: 15,
              incomingAttackTotal: 20,
            });
            assertFiniteNumbers(parry);
            if (!eligible) {
              expect(parry.eligible).toBe(false);
              expect(parry.blockReason).toBe("ineligible-weapon");
            }
            if (parry.riposteEligible) {
              expect(parry.parrySucceeded).toBe(true);
              expect(parry.panacheRemainingAfter).toBeGreaterThanOrEqual(1);
            }
            assertFiniteNumbers(evaluatePanachePoolRegain({ chaMod: statMod, currentPanache: baseEnh, event: "confirmed-crit", characterLevel: Math.max(1, level), targetHitDice: level }));

            // Shape 6: Magus Spell Recall
            const recall = evaluateMagusSpellRecall({
              magusLevel: level,
              spellLevel: baseEnh,
              arcanePoolRemaining: budget,
              spellWasPreparedToday: flag,
            });
            assertFiniteNumbers(recall);
            expect(recall.remainingAfter).toBeGreaterThanOrEqual(0);
            if (recall.allowed) {
              expect(recall.remainingAfter).toBe(budget - recall.poolCost);
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("Turn-Loop Evaluators (7A–7N): randomized level/stat/tag sweeps produce zero throws and zero NaN", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: -1, max: 22 }),
          fc.integer({ min: -4, max: 12 }),
          fc.integer({ min: 0, max: 10 }),
          fc.constantFrom("cavalier", "samurai", "unchained_rogue", "rogueUnchained", "gunslinger", "cleric", "druid", "wizard"),
          fc.boolean(),
          (lvl, statMod, pool, classTag, flag) => {
            assertFiniteNumbers(evaluateSmiteGood({ antipaladinLevel: lvl, chaMod: statMod, targetIsGood: flag, isFirstHit: true }));
            assertFiniteNumbers(evaluateTouchOfCorruption({ antipaladinLevel: lvl, chaMod: statMod, targetIsUndead: flag }));
            assertFiniteNumbers(evaluateChallenge({ classTag, classLevel: lvl, isTargetChallenged: flag, resolveMode: "resolute", resolveUsesRemaining: pool }));
            assertFiniteNumbers(evaluateTargetedScalingStance({ kind: flag ? "studied-target" : "quarry", classLevel: lvl, classTag, intMod: statMod }));
            assertFiniteNumbers(evaluatePrecisionRiderDice({ kind: flag ? "sneak-attack" : "hidden-strike", classLevel: lvl, targetDeniedDexOrFlanked: true, targetUnaware: flag }));
            assertFiniteNumbers(evaluateWeaponClassDamageStat({ classTag, classLevel: lvl, dexMod: statMod, strMod: 2, weaponName: "rapier", trainedWeapons: ["rapier"], grip: flag ? "2h" : "offhand" }));
            assertFiniteNumbers(evaluateGunslingerGrit({ wisMod: statMod, currentGrit: pool, event: "killing-blow", isFirearm: flag, characterLevel: Math.max(1, lvl), targetHitDice: Math.max(1, lvl) }));
            assertFiniteNumbers(evaluateInvestigatorInspiration({ investigatorLevel: Math.max(1, lvl), intMod: statMod, currentInspiration: pool, checkKind: flag ? "skill" : "attack", skillKey: "knowledge-arcana", isTrained: true }));
            assertFiniteNumbers(evaluateBrawlerMartialFlexibility({ brawlerLevel: Math.max(1, lvl), usesRemaining: pool, requestedFeats: flag ? ["Power Attack"] : ["Power Attack", "Cleave", "Great Cleave"] }));
            assertFiniteNumbers(evaluateShifterClawsAndAspect({ shifterLevel: Math.max(1, lvl), wisMod: statMod, armorState: flag ? "unarmored" : "metal-armor" }));
            const surge = evaluateMediumSpiritSurge({ mediumLevel: Math.max(1, lvl), currentInfluence: pool, invokeSurge: flag });
            assertFiniteNumbers(surge);
            if (pool >= 5) {
              expect(surge.allowed).toBe(false);
              expect(surge.npcLocked).toBe(true);
            }
            assertFiniteNumbers(evaluateSpontaneousConversion({ classTag, preparedSlotLevel: pool, targetSpellLevel: Math.max(0, pool - 1), isDomainSlot: flag }));
            const wizOpp = evaluateWizardOppositionSlotCost({ spellSchool: "necromancy", oppositionSchools: ["necromancy", "enchantment"], isUniversalist: flag, availableSlotsAtLevel: pool });
            assertFiniteNumbers(wizOpp);
            expect(wizOpp.slotCost).toBe(flag ? 1 : 2);
          },
        ),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  4. Occult Subsystems (`module/rules/occult-subsystems-engine.ts`)       */
  /* ------------------------------------------------------------------------ */
  describe("4. occult-subsystems-engine.ts — Kineticist, Occultist, Psychic, Mesmerist & Medium", () => {
    it("enforces Kineticist burn caps, Gather Power hand/move/state lockouts, Internal Buffer <= 1/talent & Elemental Overflow", () => {
      const gatherModeArb = fc.constantFrom("none", "move", "full_round", "full_plus_move", "invalid_mode");

      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 21 }),
          fc.integer({ min: 0, max: 5 }),
          fc.integer({ min: -5, max: 12 }),
          fc.integer({ min: 0, max: 250 }),
          fc.integer({ min: 0, max: 12 }),
          fc.integer({ min: 0, max: 6 }),
          fc.integer({ min: 0, max: 4 }),
          gatherModeArb,
          fc.boolean(),
          fc.boolean(),
          fc.integer({ min: -1, max: 4 }),
          fc.boolean(),
          fc.constantFrom("none", "rage", "bloodrage", "inspiredRage", "amf", "polymorph"),
          (
            kinLvl,
            extraCharLvl,
            conMod,
            currentHp,
            currentBurn,
            rawInf,
            rawMeta,
            gatherMode,
            bothHandsFree,
            usedMove,
            bufSpent,
            immuneNonlethal,
            lockout,
          ) => {
            const charLvl = kinLvl + extraCharLvl;
            const res = evaluateKineticistBlast({
              kineticistLevel: kinLvl,
              characterLevel: charLvl,
              conMod,
              currentHp,
              currentBurn,
              rawInfusionBurn: rawInf,
              rawMetakinesisBurn: rawMeta,
              gatherMode,
              bothHandsFree,
              usedMoveActionThisTurn: usedMove,
              internalBufferSpent: bufSpent,
              immuneNonlethal,
              inRage: lockout === "rage",
              inBloodrage: lockout === "bloodrage",
              inInspiredRage: lockout === "inspiredRage",
              inAntimagicField: lockout === "amf",
              polymorphBlocksConcentration: lockout === "polymorph",
            });
            assertFiniteNumbers(res);
            expect(res.burnNonlethalHealable).toBe(false);

            // Hard lockouts MUST always fail closed
            if (kinLvl < 1 || kinLvl > 20 || gatherMode === "invalid_mode" || lockout !== "none") {
              expect(res.canUseBlast).toBe(false);
            }
            if (gatherMode !== "none" && gatherMode !== "invalid_mode" && (!bothHandsFree || usedMove)) {
              expect(res.canUseBlast).toBe(false);
              expect(res.gatherPowerReduction).toBe(0);
            }
            // Internal Buffer strictly <= 1 point per wild talent (OA p. 11)
            if (bufSpent < 0 || bufSpent > 1 || bufSpent > res.internalBufferCap) {
              expect(res.canUseBlast).toBe(false);
            }
            if (immuneNonlethal && res.netBurn > 0) {
              expect(res.canUseBlast).toBe(false);
            }

            if (res.canUseBlast) {
              expect(res.netBurn).toBeLessThanOrEqual(kineticistMaxBurnPerRound(kinLvl));
              expect(res.totalBurnAfter).toBe(currentBurn + res.netBurn);
              expect(res.totalBurnAfter).toBeLessThanOrEqual(kineticistDailyBurnCap(conMod));
              expect(res.nonlethalDamage).toBe(res.totalBurnAfter * charLvl);
              expect(res.isUnconscious).toBe(false);
              expect(res.nonlethalDamage).toBeLessThanOrEqual(currentHp);
              expect(res.isStaggered).toBe(currentHp > 0 && res.nonlethalDamage === currentHp);
            }

            // Elemental Overflow monotonicity & 2x damage law
            const ovA = kineticistElementalOverflow(kinLvl, currentBurn);
            const ovB = kineticistElementalOverflow(kinLvl, currentBurn + 1);
            expect(ovA.damageBonus).toBe(2 * ovA.attackBonus);
            expect(ovA.fortificationChancePct).toBeLessThanOrEqual(100);
            expect(ovB.attackBonus).toBeGreaterThanOrEqual(ovA.attackBonus);
            expect(ovB.fortificationChancePct).toBeGreaterThanOrEqual(ovA.fortificationChancePct);

            // Gather power reduction is strictly 0 when hands are not free
            if (gatherMode !== "invalid_mode") {
              expect(kineticistGatherPowerReduction(gatherMode as GatherPowerMode, kinLvl, false)).toBe(0);
            }
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });

    it("enforces Occultist Mental Focus conservation, implement school caps, 2x generic cost & 4*CL Necromantic Focus cap", () => {
      const allocArb = fc.array(
        fc.record({
          school: fc.constantFrom(...OCCULTIST_IMPLEMENT_SCHOOLS, "bogus_school"),
          points: fc.integer({ min: -2, max: 12 }),
        }),
        { minLength: 0, maxLength: 8 },
      );

      assertFuzz(
        fc.property(
          fc.integer({ min: -2, max: 20 }),
          fc.integer({ min: -4, max: 12 }),
          fc.integer({ min: 0, max: 6 }),
          allocArb,
          fc.integer({ min: 0, max: 10 }),
          (occLvl, intMod, bonusFocus, allocations, genericReq) => {
            const res = allocateOccultistFocus({
              occultistLevel: occLvl,
              intMod,
              bonusFocus,
              allocations,
              genericFocusSpendRequested: genericReq,
            });
            assertFiniteNumbers(res);

            const expectedPool = occLvl < 1 ? 0 : Math.max(0, occLvl + intMod + bonusFocus);
            expect(res.totalFocusPool).toBe(expectedPool);
            expect(res.maxImplementSchools).toBe(occultistMaxImplementSchools(occLvl));
            expect(res.genericFocusActualCost).toBe(genericReq * 2);

            if (res.legal) {
              expect(res.violations).toHaveLength(0);
              expect(res.allocatedTotal).toBeLessThanOrEqual(res.totalFocusPool);
              expect(res.investedSchoolCount).toBeLessThanOrEqual(res.maxImplementSchools);
              // Exact focus conservation: allocated + 2*genericSpend + remaining === totalFocusPool
              expect(res.allocatedTotal + res.genericFocusActualCost + res.remainingGenericFocus).toBe(
                res.totalFocusPool,
              );
            } else {
              expect(res.violations.length).toBeGreaterThan(0);
            }

            // Necromantic Focus controlled undead HD strictly <= 4 * max(0, occLvl) (and 0 at CL <= 0!)
            const necro = res.resonantPowers.find((p) => p.school === "necromancy");
            if (necro) {
              expect(necro.resonantBonus).toBeLessThanOrEqual(Math.max(0, occLvl) * 4);
              if (occLvl < 1) {
                expect(necro.resonantBonus).toBe(0);
              }
            }
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });

    it("enforces Psychic ASF/Silence immunity & Thought/Emotion gates, Mesmerist 30ft/precision cap, and Medium NPC lock", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 20 }),
          fc.integer({ min: 0, max: 9 }),
          fc.integer({ min: -3, max: 10 }),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.integer({ min: 0, max: 60 }),
          fc.constantFrom(...MEDIUM_SPIRITS),
          fc.integer({ min: 0, max: 7 }),
          fc.integer({ min: -2, max: 4 }),
          (lvl, spellLvl, statMod, centered, moveAvail, hasLogical, hasIntuitive, rangeFt, spirit, curInf, deltaInf) => {
            // Psychic casting
            const psy = evaluatePsychicCast({
              psychicLevel: lvl,
              spellLevel: spellLvl,
              casterLevel: lvl,
              castingStatMod: statMod,
              centered,
              moveActionAvailable: moveAvail,
              hasLogicalSpell: hasLogical,
              hasIntuitiveSpell: hasIntuitive,
              activeConditions: ["shaken"],
              castDefensively: true,
              inSilence: true,
              armorAsfPct: 40,
              disciplineAbility: "wis",
              wisMod: statMod,
              phrenicPointsToSpend: 1,
            });
            assertFiniteNumbers(psy);
            expect(psy.ignoresAsf).toBe(true);
            expect(psy.ignoresSilence).toBe(true);
            expect(psy.effectiveAsfPct).toBe(0);
            expect(psy.concentrationPassProb).toBeGreaterThanOrEqual(0);
            expect(psy.concentrationPassProb).toBeLessThanOrEqual(1);
            // Thought +10 DC waived ONLY by Intuitive Spell or (centered && moveActionAvailable)
            const expectedThoughtPen = !hasIntuitive && !(centered && moveAvail) ? 10 : 0;
            expect(psy.thoughtDcPenalty).toBe(expectedThoughtPen);
            if (!hasLogical) {
              expect(psy.canCast).toBe(false);
            }

            // Mesmerist Hypnotic & Painful Stare
            const mesm = evaluateMesmeristStare({
              mesmeristLevel: lvl,
              targetStaredAt: true,
              triggerSource: centered ? "mesmerist" : "ally",
              alreadyTriggeredThisRound: !moveAvail,
              rangeFt,
            });
            assertFiniteNumbers(mesm);
            expect(mesm.isPrecision).toBe(true);
            expect(mesm.multiplyOnCrit).toBe(false);
            if (rangeFt > 30 || lvl < 1 || !moveAvail) {
              expect(mesm.painfulStareAllowed).toBe(false);
            }

            // Medium Spirit Influence & NPC Takeover Lock
            const med = evaluateMediumSpirit({
              mediumLevel: lvl,
              spirit,
              currentInfluence: curInf,
              influenceDelta: deltaInf,
              isChanneled: true,
              afterTabooBanishment: hasLogical,
            });
            assertFiniteNumbers(med);
            expect(med.influenceAfter).toBeGreaterThanOrEqual(med.minInfluence);
            expect(med.influenceAfter).toBeLessThanOrEqual(5);
            expect(med.npcTakeoverLocked).toBe(med.influenceAfter >= 5);
            expect(med.playerHasControl).toBe(!med.npcTakeoverLocked);
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });
  });
});
