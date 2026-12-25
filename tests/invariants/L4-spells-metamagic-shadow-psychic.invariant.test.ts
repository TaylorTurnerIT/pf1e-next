import { describe, expect, it, vi } from "vitest";
import {
  classifyMetamagicRodItem,
  matchesMetamagicRodName,
  resolveMetamagic,
} from "../../module/engine/metamagic-resolver";
import { evaluateShadowCast } from "../../module/engine/shadow-disbelief";
import {
  computeConcentrationDC,
  evaluatePsychicEmotionRestriction,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";
import {
  createFigmentManagerState,
  placeFigmentMarker,
} from "../../module/combat-next/figment-manager";
import {
  classifySpellProfile,
  executeSpellCast,
  extractSpellActionProfile,
  validateSpellCastResources,
} from "../../module/applications/actor/alt-spell-bridge.mjs";
import {
  buildCombatAnchor,
  evaluateNextEffectTurnExpiry,
  matchAnchorIdentity,
} from "../../module/combat-next/foundry-clock-bridge.mjs";

/**
 * Domain L4 — Spells, Provenance-First SLAs, Metamagic, Shadow Cast Gate,
 * Psychic Emotion/Thought, ASF, BuffModel & Pre-Update Departing-Snapshot Clocks.
 * Grounded in formal/PF1e/AbilityTypes.lean, FeatSchedule.lean, InheritedRules.lean,
 * RuleOverride.lean, Tier3Systems.lean, Tier4Systems.lean, Tier5Unified.lean
 * and Master Spec v2.5 (§4 L4.1–L4.6).
 */
describe("L4 — Spells, Metamagic, Shadow, Psychic, ASF & Clocks Invariants", () => {
  describe("L4.1 — Provenance-First PF1 v12 SLA Classification (All 8 Required Witnesses) & Live Casting Stat", () => {
    function makeClassItem(id: string, tag: string, castingTradition: string, prepType: string) {
      return {
        id,
        type: "class",
        system: {
          tag,
          casting: { type: prepType, spells: castingTradition },
        },
      };
    }

    function makeProfileSpell(profileItem: Record<string, unknown>, actorItems: Record<string, unknown>[], spellFlags?: Record<string, unknown>, abilities?: Record<string, { total: number }>) {
      const profileId = String(profileItem.id ?? "primary");
      const spell = {
        id: "sp-1",
        name: "Test Spell",
        type: "spell",
        flags: spellFlags ?? {},
        system: {
          level: 3,
          profile: profileId,
          getProfile: () => profileItem,
        },
      };
      const actor = {
        id: "act-1",
        items: actorItems,
        system: {
          abilities: abilities ?? { int: { total: 16 }, cha: { total: 16 }, wis: { total: 16 } },
        },
      };
      return { spell, actor };
    }

    it("satisfies all 8 provenance-first SLA classification witnesses (a)–(h) using real profile IDs & owned spellcasting Items", () => {
      // (a) Manager-created `_hd`/`sl` SLA with slots.auto: false (stamped isSpellLike: true) -> true
      {
        const prof = {
          id: "sl",
          type: "spellcasting",
          flags: { "pf1-next": { isSpellLike: true } },
          system: { class: "_hd", kind: "arcane", ability: "cha", slots: { auto: false } },
        };
        const { spell, actor } = makeProfileSpell(prof, [prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.isSpellLike).toBe(true);
        expect(res.isStatExempt).toBe(true);
        expect(res.requiresExplicitClassification).toBe(false);
      }

      // (b) Migrated legacy `_hd`/`sl` SLA with slots.auto: true and no owning untagged class -> true, isStatExempt: true
      {
        const prof = {
          id: "sl",
          type: "spellcasting",
          flags: {},
          system: { class: "_hd", kind: "arcane", ability: "cha", slots: { auto: true } },
        };
        const { spell, actor } = makeProfileSpell(prof, [prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.isSpellLike).toBe(true);
        expect(res.isStatExempt).toBe(true);
        expect(res.requiresExplicitClassification).toBe(false);
      }

      // (c) Blank-ability normal book (`noAbilityLimit: true`) -> isSpellLike: false, isStatExempt: true
      {
        const cls = makeClassItem("cls-wiz", "wizard", "arcane", "prepared");
        const prof = {
          id: "primary",
          type: "spellcasting",
          flags: { "pf1-next": { isSpellLike: false, sourceClassId: "cls-wiz" } },
          system: { class: "wizard", kind: "arcane", ability: "", noAbilityLimit: true, slots: { auto: true } },
        };
        const { spell, actor } = makeProfileSpell(prof, [cls, prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.isSpellLike).toBe(false);
        expect(res.isStatExempt).toBe(true);
      }

      // (d) Untagged prepared arcane class book with stamped sourceClassId -> false
      {
        const cls = makeClassItem("cls-custom-prep", "", "arcane", "prepared");
        const prof = {
          id: "book-1",
          type: "spellcasting",
          flags: { "pf1-next": { sourceClassId: "cls-custom-prep" } },
          system: { class: "_hd", kind: "arcane", spellPreparationMode: "prepared", ability: "int" },
        };
        const { spell, actor } = makeProfileSpell(prof, [cls, prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.isSpellLike).toBe(false);
        expect(res.requiresExplicitClassification).toBe(false);
      }

      // (e) Untagged spontaneous arcane class book with stamped sourceClassId -> false
      {
        const cls = makeClassItem("cls-custom-spont", "", "arcane", "spontaneous");
        const prof = {
          id: "book-2",
          type: "spellcasting",
          flags: { "pf1-next": { sourceClassId: "cls-custom-spont" } },
          system: { class: "_hd", kind: "arcane", spellPreparationMode: "spontaneous", ability: "cha" },
        };
        const { spell, actor } = makeProfileSpell(prof, [cls, prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.isSpellLike).toBe(false);
        expect(res.requiresExplicitClassification).toBe(false);
      }

      // (f) Untagged divine prepared class book with stamped sourceClassId -> false
      {
        const cls = makeClassItem("cls-custom-div", "", "divine", "prepared");
        const prof = {
          id: "book-3",
          type: "spellcasting",
          flags: { "pf1-next": { sourceClassId: "cls-custom-div" } },
          system: { class: "_hd", kind: "divine", spellPreparationMode: "prepared", ability: "wis" },
        };
        const { spell, actor } = makeProfileSpell(prof, [cls, prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.isSpellLike).toBe(false);
        expect(res.requiresExplicitClassification).toBe(false);
      }

      // (g) Unmarked `_hd`/`sl` SLA profile beside ONE matching untagged spontaneous arcane class -> requires explicit classification!
      {
        const cls = makeClassItem("cls-untagged-spont", "", "arcane", "spontaneous");
        const prof = {
          id: "sl",
          type: "spellcasting",
          flags: {},
          system: { class: "_hd", kind: "arcane", spellPreparationMode: "spontaneous", ability: "cha" },
        };
        const { spell, actor } = makeProfileSpell(prof, [cls, prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.requiresExplicitClassification).toBe(true);
        expect(res.isSpellLike).toBeNull();
      }

      // (h) Stamped manager SLA (`isSpellLike: true`) beside one matching untagged spontaneous arcane class -> true!
      {
        const cls = makeClassItem("cls-untagged-spont", "", "arcane", "spontaneous");
        const prof = {
          id: "sl",
          type: "spellcasting",
          flags: { "pf1-next": { isSpellLike: true } },
          system: { class: "_hd", kind: "arcane", spellPreparationMode: "spontaneous", ability: "cha" },
        };
        const { spell, actor } = makeProfileSpell(prof, [cls, prof]);
        const res = classifySpellProfile(spell, actor);
        expect(res.isSpellLike).toBe(true);
        expect(res.requiresExplicitClassification).toBe(false);
      }
    });

    it("enforces live casting ability total >= 10 + base/effectiveLevel on plain and metamagic casts", () => {
      const cls = makeClassItem("cls-wiz", "wizard", "arcane", "prepared");
      const prof = {
        id: "primary",
        type: "spellcasting",
        flags: { "pf1-next": { isSpellLike: false, sourceClassId: "cls-wiz" } },
        system: { class: "wizard", kind: "arcane", ability: "int", cl: { total: 10 }, spellPreparationMode: "prepared" },
      };
      // Int 14 permits base level 3 (10+3=13) but NOT Empowered effective slot 5 (10+5=15)!
      const { spell, actor } = makeProfileSpell(prof, [cls, prof], {}, { int: { total: 14 } });
      const plainProfile = extractSpellActionProfile(spell, actor);
      expect(validateSpellCastResources(actor, spell, plainProfile).ok).toBe(true);

      const metaProfile = extractSpellActionProfile(spell, actor, {
        pf1NextMetamagic: {
          appliedMetamagic: ["Empower Spell"],
          appliedMetamagicKeys: ["empower"],
          effectiveSlotLevel: 5,
        },
      });
      const metaCheck = validateSpellCastResources(actor, spell, metaProfile);
      expect(metaCheck.ok).toBe(false);
      expect(metaCheck.reason).toMatch(/INT 14.*requires 15/i);
    });
  });

  describe("L4.2–L4.3 — Metamagic Rod Discipline, Shared Matcher, Quicken & SLA/Extract Restrictions", () => {
    it("enforces single rod per spell and slot floor at base spell level (holding boundaries)", () => {
      const multiRod = resolveMetamagic({
        spellName: "Fireball",
        baseSpellLevel: 3,
        maxCastableSpellLevel: 5,
        appliedMetamagic: ["empower", "maximize"],
        ownedMetamagicFeats: [],
        ownedRods: [
          { id: "r1", name: "Lesser Empower Rod", metamagic: "empower", tier: "lesser", chargesRemaining: 3 },
          { id: "r2", name: "Lesser Maximize Rod", metamagic: "maximize", tier: "lesser", chargesRemaining: 3 },
        ],
      });
      expect(multiRod.legal).toBe(false);

      const floored = resolveMetamagic({
        spellName: "Shocking Grasp",
        baseSpellLevel: 1,
        maxCastableSpellLevel: 3,
        appliedMetamagic: ["intensified"],
        ownedMetamagicFeats: ["intensified"],
        hasMagicalLineage: true,
        hasWayangSpellhunter: true,
      });
      expect(floored.legal).toBe(true);
      expect(floored.effectiveSlotLevel).toBe(1);
    });

    it("[L4.3-A] requesting a rod whose metamagic is NOT applied does NOT mark rodUsed and returns illegal", () => {
      const res = resolveMetamagic({
        spellName: "Magic Missile",
        baseSpellLevel: 1,
        maxCastableSpellLevel: 3,
        appliedMetamagic: [],
        ownedMetamagicFeats: [],
        ownedRods: [
          { id: "rod-max", name: "Lesser Rod of Maximize", metamagic: "maximize", tier: "lesser", chargesRemaining: 1 },
        ],
        requestedRod: "maximize",
      });
      expect({ legal: res.legal, rodUsedId: res.rodUsed?.id ?? null }).toEqual({
        legal: false,
        rodUsedId: null,
      });
      expect(res.violations.some((v) => v.code === "UNUSED_METAMAGIC_ROD")).toBe(true);
    });

    it("[L4.3-B] enforces PF1e CRB p. 128 Quicken Special (RuleOverride.lean:151-154): forbids >1 full-round casts while allowing spontaneous standard Quicken", () => {
      // 1. Base casting time longer than 1 full-round action CANNOT be Quickened (even prepared!)
      const longCast = resolveMetamagic({
        spellName: "Planar Binding",
        baseSpellLevel: 5,
        baseCastingTime: "longer",
        isSpontaneousCaster: false,
        maxCastableSpellLevel: 9,
        appliedMetamagic: ["quicken"],
        ownedMetamagicFeats: ["quicken"],
      });
      expect(longCast.legal).toBe(false);
      expect(longCast.violations.some((v) => v.code === "LONG_CAST_QUICKEN_FORBIDDEN")).toBe(true);

      // 2. Spontaneous full-round spell + non-Quicken feat metamagic + Quicken exceeds 1 full-round -> forbidden!
      const spontFullStack = resolveMetamagic({
        spellName: "Summon Monster III",
        baseSpellLevel: 3,
        baseCastingTime: "full-round",
        isSpontaneousCaster: true,
        maxCastableSpellLevel: 9,
        appliedMetamagic: ["empower", "quicken"],
        ownedMetamagicFeats: ["empower", "quicken"],
      });
      expect(spontFullStack.legal).toBe(false);
      expect(spontFullStack.violations.some((v) => v.code === "LONG_CAST_QUICKEN_FORBIDDEN")).toBe(true);

      // 3. PF1e CRB p. 128 Special & Lean RuleOverride.lean:151-154: spontaneous <= 1 full-round + Quicken -> legal & swift!
      const spontStd = resolveMetamagic({
        spellName: "Fireball",
        baseSpellLevel: 3,
        baseCastingTime: "standard",
        isSpontaneousCaster: true,
        maxCastableSpellLevel: 7,
        appliedMetamagic: ["quicken"],
        ownedMetamagicFeats: ["quicken"],
      });
      expect(spontStd.legal).toBe(true);
      expect(spontStd.effectiveCastingTime).toBe("swift");
    });

    it("bars SLAs and Alchemist Extracts from standard metamagic feats and rods (AbilityTypes.lean:163, InheritedRules.lean:210)", () => {
      const slaRes = resolveMetamagic({
        spellName: "Fireball (SLA)",
        baseSpellLevel: 3,
        maxCastableSpellLevel: 9,
        appliedMetamagic: ["empower"],
        ownedMetamagicFeats: ["empower"],
        isSpellLike: true,
      });
      expect(slaRes.legal).toBe(false);
      expect(slaRes.violations.some((v) => v.code === "SLA_METAMAGIC_FORBIDDEN")).toBe(true);

      const extractRes = resolveMetamagic({
        spellName: "Barkskin (Extract)",
        baseSpellLevel: 2,
        maxCastableSpellLevel: 6,
        appliedMetamagic: ["extend"],
        ownedMetamagicFeats: ["extend"],
        isAlchemyExtract: true,
      });
      expect(extractRes.legal).toBe(false);
      expect(extractRes.violations.some((v) => v.code === "EXTRACT_METAMAGIC_FORBIDDEN")).toBe(true);
    });

    it("uses one canonical rod matcher supporting compendium 'Rod of <Metamagic>' + silent-e stems while rejecting 'Primeval'", () => {
      expect(matchesMetamagicRodName("Lesser Rod of Maximize", "maximize")).toBe(true);
      expect(matchesMetamagicRodName("Greater Maximized Metamagic Rod", "maximize")).toBe(true);
      expect(matchesMetamagicRodName("Lesser Rimed Metamagic Rod", "rime")).toBe(true);
      expect(matchesMetamagicRodName("Rod of Primeval Power", "rime")).toBe(false);

      const parsed = classifyMetamagicRodItem("Lesser Rod of Empower");
      expect(parsed).toEqual({ isRod: true, metamagicKey: "empower spell", tier: "lesser" });
    });
  });

  describe("L4.4 — Shadow Magic Cast-Time Legality Gate & Golden Oracle Preservation (Tier3Systems.lean:281)", () => {
    it("zeroes expectedValue and disbelievedFloorValue for illegal slot > 9 shadow casts (Round-10 RAW parity with engine/shadow_magic.py)", () => {
      const golden = evaluateShadowCast({
        spellKey: "shades",
        casterStatMod: 6,
        spellFocusBonus: 2,
        targetWillMod: 11,
        solidShadows: true,
        metamagicRod: false,
        metamagicReducer: 0,
        secondarySaveFailProb: 1.0,
        baseValue: 45.0,
      });
      expect(golden.legal).toBe(false);
      expect(golden.effectiveSlotLevel).toBe(10);
      expect(golden.expectedValue).toBe(0);
      expect(golden.disbelievedFloorValue).toBe(0);
    });

    it("[L4.4-A] resolveSpellCast and placeFigmentMarker block illegal shadow casts (including F4 stacked metamagic) before emitting damage or markers", () => {
      const cast = resolveSpellCast({
        spellName: "Shades",
        spellLevel: 9,
        caster: {
          id: "wiz-1",
          name: "Shadowcaster",
          casterLevel: 17,
          spellPenetrationBonus: 0,
          isNpc: false,
        },
        sr: false,
        save: { type: "will", dc: 25, effect: "half" },
        damageParts: [{ amount: 50, damageType: "force" }],
        shadowMagic: {
          spellKey: "shades",
          solidShadows: true,
          casterStatMod: 6,
        },
        targets: [
          {
            id: "tok-target",
            name: "Target",
            disposition: "hostile",
            isNpc: true,
            saves: { fort: 8, ref: 8, will: 10 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      expect(cast.shadowAnalytics?.legal).toBe(false);
      expect(cast.blocked).toBe(true);
      expect(cast.outcomes).toHaveLength(0);

      // F4: Greater Shadow Evocation (8) + Solid Shadows (+1) + Empower (+2) = slot 11 > 9 -> illegal!
      const f4 = evaluateShadowCast({
        spellKey: "greater_shadow_evocation",
        casterStatMod: 7,
        spellFocusBonus: 0,
        targetWillMod: 10,
        solidShadows: true,
        extraMetamagicAdjustment: 2,
        metamagicRod: false,
        metamagicReducer: 0,
        secondarySaveFailProb: 1,
        baseValue: 40,
      });
      expect(f4.legal).toBe(false);
      expect(f4.effectiveSlotLevel).toBe(11);

      // placeFigmentMarker enforces shadow cast legality gate and keeps state.markers unmodified!
      const figState = createFigmentManagerState(1);
      const placed = placeFigmentMarker(figState, {
        id: "fig-illegal",
        spellName: "Shades",
        caster: {
          id: "wiz-1",
          name: "Shadowcaster",
          casterLevel: 17,
          castingAbilityMod: 6,
        },
        shadowMagic: {
          spellKey: "shades",
          solidShadows: true,
        },
      });
      expect(placed.blocked).toBe(true);
      expect(Object.keys(placed.state.markers)).toHaveLength(0);
    });
  });

  describe("L4.5 — Psychic Emotion Fear-Block & Thought +10 Concentration DC (Tier4Systems.lean:33,46)", () => {
    it("[L4.5-A] computeConcentrationDC adds +10 for uncentered Thought component and +0 when centered", () => {
      const base = computeConcentrationDC({ situation: "defensive", spellLevel: 3 });
      expect(base.dc).toBe(21); // 15 + 2*3

      const uncentered = computeConcentrationDC({
        situation: "defensive",
        spellLevel: 3,
        hasThoughtComponent: true,
        centeredSelf: false,
      });
      expect(uncentered.dc).toBe(31);

      const centered = computeConcentrationDC({
        situation: "defensive",
        spellLevel: 3,
        hasThoughtComponent: true,
        centeredSelf: true,
      });
      expect(centered.dc).toBe(21);
    });

    it("blocks Psychic Emotion component spells when caster has any fear condition (shaken/frightened/panicked/cowering)", () => {
      expect(evaluatePsychicEmotionRestriction(["shaken"], true).allowed).toBe(false);
      expect(evaluatePsychicEmotionRestriction(["frightened"], true).allowed).toBe(false);
      expect(evaluatePsychicEmotionRestriction(["panicked"], true).allowed).toBe(false);
      expect(evaluatePsychicEmotionRestriction(["cowering"], true).allowed).toBe(false);
      expect(evaluatePsychicEmotionRestriction(["shaken"], false).allowed).toBe(true);
      expect(evaluatePsychicEmotionRestriction(["sickened"], true).allowed).toBe(true);
    });
  });

  describe("L4.6 — Arcane Spell Failure (ASF) & Pre-Update Departing-Snapshot Anchor Clocks", () => {
    it("rolls 1d100 ASF on arcane somatic spells, spending the slot without applying damage on failure (CRB p. 83)", async () => {
      let prepValue = 2;
      const spell = {
        id: "sp-fb",
        name: "Fireball",
        type: "spell",
        system: {
          level: 3,
          profile: "primary",
          components: { verbal: true, somatic: true, material: true },
          preparation: { value: prepValue, max: 2 },
          actions: {
            a1: {
              save: { type: "ref", description: "Reflex half" },
              damage: { parts: [{ formula: "6d6", types: ["fire"] }] },
            },
          },
          getProfile: () => ({
            id: "primary",
            type: "spellcasting",
            flags: { "pf1-next": { isSpellLike: false } },
            system: {
              class: "wizard",
              kind: "arcane",
              ability: "int",
              cl: { total: 6 },
              asf: { total: 35 },
              spellPreparationMode: "prepared",
            },
          }),
        },
        update: vi.fn(async (patch: Record<string, number>) => {
          if (typeof patch["system.preparation.value"] === "number") {
            prepValue = patch["system.preparation.value"];
            spell.system.preparation.value = prepValue;
          }
        }),
      };
      const actor = {
        id: "wiz-armored",
        name: "Armored Wizard",
        isOwner: true,
        items: [],
        statuses: new Set(),
        system: { abilities: { int: { total: 18 } } },
      };
      const createdChats: Record<string, unknown>[] = [];
      const res = await executeSpellCast({
        actor,
        spell,
        skipTemplate: true,
        targets: [],
        // rng 0.1 -> 1d100 = 11 <= 35% ASF -> Spell Failure!
        rng: () => 0.1,
        runtime: {
          ChatMessage: {
            create: vi.fn(async (data: Record<string, unknown>) => {
              createdChats.push(data);
              return { id: "msg-asf-1", ...data };
            }),
          },
          game: { user: { id: "u-1", isGM: true } },
          ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
        },
      });
      expect(res.cast).toBe(false);
      expect(res.spellFailure).toBe(true);
      expect(res.asfRoll).toBe(11);
      expect(res.asfTotal).toBe(35);
      // Slot MUST be expended per CRB p. 83!
      expect(prepValue).toBe(1);
      expect(createdChats).toHaveLength(1);
      expect((createdChats[0]?.flags as Record<string, Record<string, unknown>>)?.["pf1-next"]?.type).toBe("spell-failure");
    });

    it("distinguishes two linked tokens of the same actor by combatantId/tokenId and requires an explicit departing snapshot on turn-end expiry", () => {
      const anchorA = buildCombatAnchor({ combatantId: "comb-A", tokenId: "tok-A", actorUuid: "Actor.goblin" });
      const anchorB = buildCombatAnchor({ combatantId: "comb-B", tokenId: "tok-B", actorUuid: "Actor.goblin" });

      expect(matchAnchorIdentity(anchorA, null, { combatantId: "comb-A", tokenId: "tok-A", actorUuid: "Actor.goblin" })).toBe(true);
      expect(matchAnchorIdentity(anchorA, null, { combatantId: "comb-B", tokenId: "tok-B", actorUuid: "Actor.goblin" })).toBe(false);
      // Legacy actor-only anchor requires two equal non-null actor UUIDs
      expect(matchAnchorIdentity(null, "Actor.goblin", { actorUuid: "Actor.goblin" })).toBe(true);
      expect(matchAnchorIdentity(null, null, { actorUuid: null })).toBe(false);

      const effect = {
        flags: {
          "pf1-next": {
            originCombatId: "combat-1",
            targetAnchor: anchorA,
            expiresOnRound: 2,
            expiryTiming: "target-turn-end",
          },
        },
        duration: { combat: "combat-1", startRound: 1, rounds: 1 },
      };

      const combatRef = { id: "combat-1", round: 2, started: true };

      // Turn-end without an explicit departing snapshot MUST NOT expire an anchored effect!
      expect(
        evaluateNextEffectTurnExpiry(effect, {
          combat: combatRef,
          round: 2,
          event: "turnEnd",
        }),
      ).toBe(false);

      // Departing combatant B (same linked actor UUID!) MUST NOT expire combatant A's effect!
      expect(
        evaluateNextEffectTurnExpiry(effect, {
          combat: combatRef,
          departingRound: 2,
          event: "turnEnd",
          activeCombatantId: anchorB.combatantId,
          activeTokenId: anchorB.tokenId,
          activeActorUuid: anchorB.actorUuid,
        }),
      ).toBe(false);

      // Round wrap visiting combatant A in Round 1 -> not expired yet; Round 2 -> expires cleanly!
      expect(
        evaluateNextEffectTurnExpiry(effect, {
          combat: { id: "combat-1", round: 1, started: true },
          departingRound: 1,
          event: "turnEnd",
          activeCombatantId: anchorA.combatantId,
          activeTokenId: anchorA.tokenId,
          activeActorUuid: anchorA.actorUuid,
        }),
      ).toBe(false);

      expect(
        evaluateNextEffectTurnExpiry(effect, {
          combat: combatRef,
          departingRound: 2,
          event: "turnEnd",
          activeCombatantId: anchorA.combatantId,
          activeTokenId: anchorA.tokenId,
          activeActorUuid: anchorA.actorUuid,
        }),
      ).toBe(true);
    });
  });
});
