/**
 * Wave 9 + Wave 16B Comprehensive Regression Suite:
 * - All 15 Wave 9 Domain B Spellcasting, Metamagic, Multi-Ray/Missile, Dispel/Counterspell,
 *   Healing/Polarity, 3.5e Carryovers, SLA Frequency/Components, Concentration, Empower/Maximize/
 *   Intensified, Spell Penetration/Perfection, Shadow Magic, Spell Defense Mechanics, Mind-Affecting/
 *   Protective Buffs, and ASF Ordering fixes.
 * - All 5 Wave 16B Chat Privacy & Socket Security fixes (#56.W16.1, #56.W16.3, #56.W16.4,
 *   #56.W16.5, and #56.W16.9 ASF whispers).
 *
 * Provenance: original_book_verified: false.
 */

import { describe, expect, it, vi } from "vitest";
import {
  applyIntensifiedCapIncrease,
  classifySlaFrequency,
  commitSpellResources,
  executeSpellCast,
  extractSpellActionProfile,
  rollSpellDamageParts,
  validateSpellCastResources,
} from "../../module/applications/actor/alt-spell-bridge.mjs";
import { resolveAction } from "../../module/combat-next/action-resolver";
import { createSequenceRng as createCombatSequenceRng } from "../../module/combat-next/damage-pipeline";
import {
  evaluateConcealmentMissChance,
  evaluateMirrorImageHit,
  evaluateSpellDefenseProtections,
  evaluateSpellHazardZone,
  evaluateSpellTurning,
} from "../../module/combat-next/spell-defense-mechanics";
import {
  applyTargetShadowDisbeliefRoll,
  applyTargetSrRoll,
  buildSpellChatCardViewModel,
  computeConcentrationDC,
  createSequenceRng,
  resolveConcentrationCheck,
  resolveCounterspell,
  resolveDispelCheck,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";
import { buildSpellTargetInputFromToken } from "../../module/combat-next/target-defense-adapter";
import { getLocalGmSessionId } from "../../module/ux-next/gm-writer";
import {
  cacheGmAttackSnapshot,
  cacheGmSpellSnapshot,
  clearGmSnapshotCache,
  handlePF1NextChatAction,
  hydrateAttackCardForViewer,
  pruneUnauthorizedChatButtons,
} from "../../module/ux-next/public-privacy-serializer";
import {
  captureGmSpellSnapshotOnCreate,
  handlePF1NextSpellOrEnricherAction,
  handleSpellAoECaptureSocketMessage,
  handleSpellSrSocketMessage,
} from "../../module/ux-next/spell-card-controller";

/* -------------------------------------------------------------------------- */
/*  Shared Helpers                                                            */
/* -------------------------------------------------------------------------- */

function makeTestSpell(overrides: Record<string, any> = {}) {
  const sysOverrides = overrides.system ?? {};
  return {
    id: overrides.id ?? "sp-fireball",
    name: overrides.name ?? "Fireball",
    type: "spell",
    system: {
      level: 3,
      school: "evo",
      profile: "primary",
      sr: true,
      preparation: { value: 2, max: 2 },
      duration: { units: "inst", value: "" },
      components: { verbal: true, somatic: true },
      actions: {
        act1: {
          name: "Cast",
          activation: { type: "standard" },
          damage: { parts: [{ formula: "min(10, @cl)d6", types: ["fire"] }] },
          save: { type: "ref", description: "Reflex half" },
        },
      },
      ...sysOverrides,
    },
    flags: overrides.flags ?? {},
    update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
      if ("system.preparation.value" in patch) {
        this.system.preparation.value = patch["system.preparation.value"];
      }
      if ("system.uses.value" in patch) {
        this.system.uses.value = patch["system.uses.value"];
      }
      return this;
    }),
  };
}

function makeTestCaster(overrides: Record<string, any> = {}) {
  const sysOverrides = overrides.system ?? {};
  const actor: Record<string, any> = {
    id: overrides.id ?? "act-caster",
    uuid: overrides.uuid ?? "Actor.act-caster",
    name: overrides.name ?? "Ezren",
    type: overrides.type ?? "character",
    hasPlayerOwner: overrides.hasPlayerOwner ?? (overrides.type !== "npc"),
    isOwner: overrides.isOwner ?? true,
    statuses: overrides.statuses ?? new Set<string>(),
    items: overrides.items ?? [],
    system: {
      abilities: {
        str: { total: 10, mod: 0 },
        dex: { total: 14, mod: 2 },
        con: { total: 12, mod: 1 },
        int: { total: 20, mod: 5 },
        wis: { total: 14, mod: 2 },
        cha: { total: 18, mod: 4 },
      },
      attributes: {
        bab: { total: 5 },
        hd: { total: 10 },
        spells: {
          spellbooks: {
            primary: {
              cl: { total: 10 },
              ability: "int",
              spontaneous: false,
              spells: {
                spell1: { value: 4, max: 4 },
                spell2: { value: 4, max: 4 },
                spell3: { value: 3, max: 3 },
                spell4: { value: 2, max: 2 },
                spell5: { value: 2, max: 2 },
              },
            },
          },
        },
      },
      details: { level: { value: 10 } },
      skills: { spl: { rank: 10 } },
      ...sysOverrides,
    },
    update: vi.fn(async () => actor),
  };
  return actor;
}

/* -------------------------------------------------------------------------- */
/*  PART A — Wave 9 Domain B (All 15 Findings)                                */
/* -------------------------------------------------------------------------- */

describe("Wave 9.1 — Live validateSpellCastResources via resolveMetamagic(), spontaneous slots & casting time", () => {
  it("rejects unowned metamagic, forged low effectiveSlotLevel, and prepared ad-hoc metamagic exceeding maxCastableSpellLevel", () => {
    const wiz = makeTestCaster({
      items: [{ id: "f-emp", name: "Empower Spell", type: "feat", system: {} }],
    });
    const fireball = makeTestSpell();

    // Unowned metamagic (Maximize Spell) -> blocked
    const unownedProf = extractSpellActionProfile(fireball, wiz, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["maximize spell"], effectiveSlotLevel: 6 },
    });
    expect(validateSpellCastResources(wiz, fireball, unownedProf).ok).toBe(false);

    // Forged under-priced effectiveSlotLevel (Empower +2 on L3 requires L5, claimed L3) -> blocked
    const forgedProf = extractSpellActionProfile(fireball, wiz, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["empower spell"], effectiveSlotLevel: 3 },
    });
    expect(validateSpellCastResources(wiz, fireball, forgedProf).ok).toBe(false);

    // Prepared caster with max level 5 trying Quicken (+4 -> L7) -> blocked
    wiz.items.push({ id: "f-q", name: "Quicken Spell", type: "feat", system: {} });
    const overMaxProf = extractSpellActionProfile(fireball, wiz, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["quicken spell"], effectiveSlotLevel: 7 },
    });
    expect(validateSpellCastResources(wiz, fireball, overMaxProf).ok).toBe(false);

    // Owned Empower at L5 (within maxCastableSpellLevel 5) -> legal
    const legalProf = extractSpellActionProfile(fireball, wiz, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["empower spell"], effectiveSlotLevel: 5 },
    });
    expect(validateSpellCastResources(wiz, fireball, legalProf).ok).toBe(true);
  });

  it("fails closed when spontaneous caster lacks a slot entry for effectiveSlotLevel, and enforces spontaneous full-round vs Quicken swift casting time", () => {
    const sorc = makeTestCaster({
      statuses: new Set(["staggered"]),
      items: [
        { id: "f-emp", name: "Empower Spell", type: "feat", system: {} },
        { id: "f-q", name: "Quicken Spell", type: "feat", system: {} },
      ],
      system: {
        abilities: { cha: { total: 20, mod: 5 } },
        attributes: {
          spells: {
            spellbooks: {
              primary: {
                cl: { total: 10 },
                ability: "cha",
                spontaneous: true,
                spells: {
                  spell3: { value: 4, max: 4 },
                  spell5: { value: 2, max: 2 },
                  // spell7 intentionally absent!
                },
              },
            },
          },
        },
      },
    });
    const fireball = makeTestSpell();

    // Staggered Sorcerer casting Empowered Fireball (standard -> full-round, CRB p. 113) -> BLOCKED!
    const empProf = extractSpellActionProfile(fireball, sorc, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["empower spell"], effectiveSlotLevel: 5 },
    });
    const empCheck = validateSpellCastResources(sorc, fireball, empProf);
    expect(empCheck.ok).toBe(false);
    expect(empCheck.reason).toMatch(/staggered|full-round/i);

    // Non-staggered Sorcerer lacking L6 slot for Empowered L4 spell -> FAILS CLOSED!
    const healthySorc = makeTestCaster({
      items: [{ id: "f-emp", name: "Empower Spell", type: "feat", system: {} }],
      system: {
        abilities: { cha: { total: 20, mod: 5 } },
        attributes: {
          spells: {
            spellbooks: {
              primary: {
                cl: { total: 10 },
                ability: "cha",
                spontaneous: true,
                spells: {
                  spell4: { value: 3, max: 3 },
                  spell5: { value: 2, max: 2 },
                  // spell6 absent
                },
              },
            },
          },
        },
      },
    });
    const wallOfFire = makeTestSpell({ name: "Wall of Fire", system: { level: 4 } });
    const missingSlotProf = extractSpellActionProfile(wallOfFire, healthySorc, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["empower spell"], effectiveSlotLevel: 6 },
    });
    expect(validateSpellCastResources(healthySorc, wallOfFire, missingSlotProf).ok).toBe(false);

    // Staggered Wizard casting Quickened 1-round spell (full-round -> swift, CRB p. 128) -> ALLOWED!
    const stagWiz = makeTestCaster({
      statuses: new Set(["staggered"]),
      items: [{ id: "f-q", name: "Quicken Spell", type: "feat", system: {} }],
      system: {
        abilities: { int: { total: 20, mod: 5 } },
        attributes: {
          spells: {
            spellbooks: {
              primary: {
                cl: { total: 13 },
                ability: "int",
                spontaneous: false,
                spells: { spell1: { value: 4, max: 4 }, spell5: { value: 2, max: 2 } },
              },
            },
          },
        },
      },
    });
    const summon = makeTestSpell({
      name: "Summon Monster I",
      system: {
        level: 1,
        actions: { act1: { activation: { type: "round" } } },
      },
    });
    const quickenedProf = extractSpellActionProfile(summon, stagWiz, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["quicken spell"], effectiveSlotLevel: 5 },
    });
    expect(validateSpellCastResources(stagWiz, summon, quickenedProf).ok).toBe(true);
  });

  it("recomputes effectiveSlotLevel when stored overlay strips a Metamagic Rod and uses exact trait matching (Light != Lightning Bolt)", () => {
    const caster = makeTestCaster({
      items: [
        { id: "f-emp", name: "Empower Spell", type: "feat", system: {} },
        { id: "tr-ml", name: "Magical Lineage (Light)", type: "trait", system: {} },
      ],
    });
    const lightningBolt = makeTestSpell({
      name: "Lightning Bolt",
      flags: {
        "pf1-next": {
          metamagicOverlay: {
            appliedMetamagicKeys: ["empower spell"],
            activeRodId: "rod-emp",
            activeRodName: "Lesser Metamagic Rod of Empower",
            effectiveSlotLevel: 3, // was reduced by rod!
          },
        },
      },
    });

    // Stored overlay strips rod -> MUST recompute slot to L5 (NOT keep rod-reduced L3, and Magical Lineage (Light) must NOT discount Lightning Bolt!)
    const prof = extractSpellActionProfile(lightningBolt, caster, { useStoredOverlay: true });
    expect(prof.activeRodId).toBeNull();
    expect(prof.effectiveSlotLevel).toBe(5);
  });
});

describe("Wave 9.2 — Multi-ray / Multi-missile extraAttacks, Touch AC, Concealment, Mirror Image, Crits & Shield vs Magic Missile", () => {
  it("parses Scorching Ray extraAttacks (3 rays at CL 11), checks Touch AC, misses on nat 1, confirms 20/x2 crit, and pops Mirror Images", () => {
    const wiz = makeTestCaster({
      system: {
        abilities: { dex: { total: 14, mod: 2 }, int: { total: 20, mod: 5 } },
        attributes: {
          bab: { total: 5 },
          spells: { spellbooks: { primary: { cl: { total: 11 }, ability: "int", spontaneous: false } } },
        },
      },
    });
    const scorchingRay = makeTestSpell({
      name: "Scorching Ray",
      system: {
        level: 2,
        descriptors: ["fire"],
        actions: {
          act1: {
            actionType: "rsak",
            ability: { critRange: 20, critMult: 2 },
            damage: { parts: [{ formula: "4d6", types: ["fire"] }] },
            extraAttacks: { formula: { count: "clamp(floor((@cl - 3) / 4), 0, 2)" } },
          },
        },
      },
    });

    const prof = extractSpellActionProfile(scorchingRay, wiz);
    expect(prof.projectileCount).toBe(3);
    expect(prof.requiresTouchAttack).toBe(true);
    expect(prof.touchAttackBonus).toBe(7); // BAB 5 + Dex 2

    // Ray 1: nat 1 (auto-miss, 0 dmg)
    // Ray 2: nat 10 + 7 = 17 vs Touch AC 12 (hit), Mirror Image 1d2 -> roll 2 (pops image -> 0 dmg to real!)
    // Ray 3: nat 20 (auto-hit + crit threat), confirm nat 12 + 7 = 19 >= 12 (confirmed x2!), 14 * 2 = 28 fire!
    const res = resolveSpellCast({
      spellName: "Scorching Ray",
      spellLevel: 2,
      caster: { name: "Ezren", casterLevel: 11 },
      sr: false,
      touchAttack: {
        kind: "ranged-touch",
        bonus: 7,
        attackMode: "ranged",
        critThreatMin: 20,
        critMultiplier: 2,
        projectileCount: 3,
        projectileDamageParts: [
          [{ amount: 14, damageType: "fire" }],
          [{ amount: 14, damageType: "fire" }],
          [{ amount: 14, damageType: "fire" }],
        ],
      },
      targets: [
        {
          id: "t-1",
          name: "Mage",
          disposition: "hostile",
          saves: { fort: 3, ref: 4, will: 6 },
          touchAc: 15,
          mirrorImages: 1,
          preRolled: { attackRolls: [1, 10, 20, 12] },
        },
      ],
      // Mirror image roll for Ray 2: 2 (hits image, drops to 0 images -> Ray 3 bypasses with 0 images!)
      rng: createSequenceRng([2]),
    });

    const outcome = res.outcomes[0]!;
    expect(outcome.touchAttacks).toHaveLength(3);
    expect(outcome.touchAttacks![0]!.hitsAc).toBe(false);
    expect(outcome.touchAttacks![0]!.finalHpDamage).toBe(0);
    expect(outcome.touchAttacks![1]!.mirrorImageOutcome).toBe("hits-image");
    expect(outcome.touchAttacks![1]!.finalHpDamage).toBe(0);
    expect(outcome.touchAttacks![2]!.critConfirmed).toBe(true);
    expect(outcome.touchAttacks![2]!.finalHpDamage).toBe(28);
    expect(outcome.finalHpDamage).toBe(28);
    expect(outcome.mirrorImagesRemaining).toBe(0);
  });

  it("emits 5 missiles for CL 9 Magic Missile and blocks all damage against Shield spell (CRB p. 342)", () => {
    const wiz = makeTestCaster({
      system: {
        attributes: {
          spells: { spellbooks: { primary: { cl: { total: 9 }, ability: "int", spontaneous: false } } },
        },
      },
    });
    const mm = makeTestSpell({
      name: "Magic Missile",
      system: {
        level: 1,
        descriptors: ["force"],
        actions: {
          act1: {
            actionType: "rsak",
            damage: { parts: [{ formula: "1d4+1", types: ["force"] }] },
            extraAttacks: { formula: { count: "min(4, ceil(@cl / 2) - 1)" } },
          },
        },
      },
    });

    const prof = extractSpellActionProfile(mm, wiz);
    expect(prof.isMagicMissile).toBe(true);
    expect(prof.projectileCount).toBe(5);
    expect(prof.requiresTouchAttack).toBe(false);

    const shieldedToken = {
      id: "t-shield",
      name: "Abjurer",
      document: { id: "t-shield", uuid: "Scene.s1.Token.t-shield", disposition: -1 },
      actor: {
        id: "a-shield",
        name: "Abjurer",
        type: "npc",
        system: { attributes: { savingThrows: { fort: { total: 3 }, ref: { total: 3 }, will: { total: 6 } } } },
        items: [{ id: "b-sh", name: "Shield", type: "buff", system: { active: true } }],
      },
    };
    const shieldedInput = buildSpellTargetInputFromToken(shieldedToken)!;
    expect(shieldedInput.hasShieldSpell).toBe(true);

    const res = resolveSpellCast({
      spellName: "Magic Missile",
      spellLevel: 1,
      caster: { name: "Ezren", casterLevel: 9 },
      sr: false,
      isMagicMissile: true,
      projectileDamageParts: Array.from({ length: 5 }, () => [{ amount: 4, damageType: "force" }]),
      targets: [
        shieldedInput,
        { id: "t-open", name: "Goblin", disposition: "hostile", saves: { fort: 2, ref: 2, will: 0 } },
      ],
    });

    expect(res.outcomes[0]!.affected).toBe(false);
    expect(res.outcomes[0]!.finalHpDamage).toBe(0);
    expect(res.outcomes[1]!.affected).toBe(true);
    expect(res.outcomes[1]!.finalHpDamage).toBe(20); // 5 missiles * 4 force
  });
});

describe("Wave 9.3 — Pure-TS Dispel Magic / Greater Dispel Magic & Counterspell (CRB pp. 207, 221, 272)", () => {
  it("resolves targeted Dispel Magic (highest CL first, stop at 1, no nat 1/20 auto) and Greater Dispel Magic (CL/4 cap, Su immune)", () => {
    const effects = [
      { id: "e-low", name: "Shield", casterLevel: 5, abilityType: "spell" as const },
      { id: "e-su", name: "Frightful Presence", casterLevel: 12, abilityType: "supernatural" as const },
      { id: "e-high", name: "Haste", casterLevel: 10, abilityType: "spell" as const },
      { id: "e-mid", name: "Fly", casterLevel: 7, abilityType: "spell" as const },
    ];

    // Targeted Dispel Magic (CL 10): checks Haste (DC 21) first; nat 20 + 10 = 30 -> dispelled, stops!
    const targeted = resolveDispelCheck({
      mode: "targeted",
      casterLevel: 10,
      effects,
      preRolledD20s: [20, 20, 20],
    });
    expect(targeted.dispelledEffectIds).toEqual(["e-high"]);
    expect(targeted.attempts.find((a) => a.effectId === "e-su")?.skippedReason).toBe("not-dispellable");
    expect(targeted.attempts.find((a) => a.effectId === "e-mid")?.skippedReason).toBe("cap-reached");

    // No auto-fail on nat 1 (CL 20 + nat 1 = 21 >= DC 21 -> succeeds!) and no auto-pass on nat 20 (CL 1 + nat 20 = 21 < DC 22 -> fails!)
    const nat1Pass = resolveDispelCheck({
      mode: "targeted",
      casterLevel: 20,
      effects: [{ id: "e1", name: "Haste", casterLevel: 10 }],
      preRolledD20s: [1],
    });
    expect(nat1Pass.dispelledEffectIds).toEqual(["e1"]);

    const nat20Fail = resolveDispelCheck({
      mode: "targeted",
      casterLevel: 1,
      effects: [{ id: "e2", name: "Mind Blank", casterLevel: 11 }],
      preRolledD20s: [20],
    });
    expect(nat20Fail.dispelledEffectIds).toEqual([]);

    // Greater Dispel Magic at CL 12 -> cap = floor(12/4) = 3 effects
    const greater = resolveDispelCheck({
      mode: "targeted",
      isGreaterDispel: true,
      casterLevel: 12,
      effects,
      preRolledD20s: [15, 15, 15],
    });
    expect(greater.maxDispelled).toBe(3);
    expect(greater.dispelledEffectIds).toEqual(["e-high", "e-mid", "e-low"]);

    // Magic item suppression: 1d4 rounds
    const itemSup = resolveDispelCheck({
      mode: "magic-item",
      casterLevel: 10,
      effects: [{ id: "ring", name: "Ring of Protection +2", casterLevel: 6 }],
      preRolledD20s: [10],
      preRolledSuppressD4: 3,
    });
    expect(itemSup.suppressedRounds).toBe(3);
  });

  it("enforces SLA counterspell prohibition (ability_types.py), Spellcraft 15+SL, Improved Counterspell, and Greater Dispel +4 bonus", () => {
    // Cannot counterspell an SLA, and cannot use an SLA to counterspell
    expect(
      resolveCounterspell({
        incomingSpellName: "Fireball",
        incomingSpellLevel: 3,
        incomingCasterLevel: 10,
        incomingAbilityType: "spell-like",
        method: "exact",
        counterSpellName: "Fireball",
        alreadyIdentified: true,
      }).countered,
    ).toBe(false);

    expect(
      resolveCounterspell({
        incomingSpellName: "Fireball",
        incomingSpellLevel: 3,
        incomingCasterLevel: 10,
        counterAbilityType: "spell-like",
        method: "dispel",
        counterCasterLevel: 10,
        alreadyIdentified: true,
      }).countered,
    ).toBe(false);

    // Spellcraft DC 15 + 3 = 18 fails at 17
    const scFail = resolveCounterspell({
      incomingSpellName: "Fireball",
      incomingSpellLevel: 3,
      incomingCasterLevel: 10,
      method: "exact",
      counterSpellName: "Fireball",
      spellcraftBonus: 7,
      preRolledSpellcraftD20: 10,
    });
    expect(scFail.identified).toBe(false);
    expect(scFail.countered).toBe(false);

    // Improved Counterspell: same school, level >= SL + 1
    const impOk = resolveCounterspell({
      incomingSpellName: "Fireball",
      incomingSpellLevel: 3,
      incomingSpellSchool: "evocation",
      incomingCasterLevel: 10,
      method: "improved-counterspell",
      counterSpellName: "Ice Storm",
      counterSpellLevel: 4,
      counterSpellSchool: "evocation",
      hasImprovedCounterspell: true,
      alreadyIdentified: true,
    });
    expect(impOk.countered).toBe(true);

    // Greater Dispel Magic counterspell adds +4 bonus (d20 7 + CL 10 + 4 = 21 >= DC 21)
    const gdmOk = resolveCounterspell({
      incomingSpellName: "Fireball",
      incomingSpellLevel: 3,
      incomingCasterLevel: 10,
      method: "dispel",
      isGreaterDispel: true,
      counterCasterLevel: 10,
      alreadyIdentified: true,
      preRolledClCheckD20: 7,
    });
    expect(gdmOk.countered).toBe(true);
    expect(gdmOk.clCheckTotal).toBe(21);
  });
});

describe("Wave 9.4 — Healing Apply / Apply All buttons & Harm / Inflict / Disrupt Undead polarity", () => {
  it("shows Heal button, Apply All button, and Heals +X HP summary text for healing spells", () => {
    const res = resolveSpellCast({
      spellName: "Cure Serious Wounds",
      spellLevel: 3,
      caster: { name: "Kyra", casterLevel: 7 },
      sr: true,
      energyPolarity: "heal-living-harm-undead",
      damageParts: [{ amount: 22, damageType: "positive" }],
      targets: [
        { id: "pc-1", name: "Valeros", disposition: "friendly", isNpc: false, saves: { fort: 6, ref: 4, will: 3 }, currentHp: 20, maxHp: 50 },
      ],
    });
    const vm = buildSpellChatCardViewModel(res, { viewer: "gm", gmPrivacyMode: true });
    expect(vm.targets[0]!.summaryText).toContain("Heals +22 HP");
    expect(vm.targets[0]!.canApplyDamage).toBe(true);
    expect(vm.targets[0]!.applyDamageLabel).toBe("Heal");
    expect(vm.targets[0]!.hpHealAmount).toBe(22);
    expect(vm.actions.applyAll).not.toBeNull();
    expect(vm.actions.applyAll!.targetCount).toBe(1);
    expect(vm.actions.applyAll!.label).toContain("+22 HP");
  });

  it("extracts Harm (msak, minHpFloor: 1), Inflict (msak), and Disrupt Undead (rsak, damage-undead-only) polarity regardless of actionType", () => {
    const cleric = makeTestCaster();
    const harmSpell = makeTestSpell({
      name: "Harm",
      system: { level: 6, actions: { act1: { actionType: "msak", damage: { parts: [{ formula: "min(150, 10 * @cl)", types: ["negative"] }] } } } },
    });
    const disruptSpell = makeTestSpell({
      name: "Disrupt Undead",
      system: { level: 0, actions: { act1: { actionType: "rsak", damage: { parts: [{ formula: "1d6", types: ["positive"] }] } } } },
    });
    const harmProf = extractSpellActionProfile(harmSpell, cleric);
    expect(harmProf.energyPolarity).toBe("harm-living-heal-undead");
    expect(harmProf.minHpFloor).toBe(1);

    const disruptProf = extractSpellActionProfile(disruptSpell, cleric);
    expect(disruptProf.energyPolarity).toBe("damage-undead-only");

    // Harm stops at 1 HP on a living creature with 40 HP!
    const harmRes = resolveSpellCast({
      spellName: "Harm",
      spellLevel: 6,
      caster: { name: "Cleric", casterLevel: 10 },
      sr: false,
      energyPolarity: harmProf.energyPolarity,
      minHpFloor: harmProf.minHpFloor,
      damageParts: [{ amount: 100, damageType: "negative" }],
      targets: [
        { id: "t-live", name: "Fighter", disposition: "hostile", saves: { fort: 5, ref: 2, will: 2 }, currentHp: 40, maxHp: 60 },
        { id: "t-undead", name: "Lich", disposition: "hostile", saves: { fort: 5, ref: 2, will: 8 }, isUndead: true, currentHp: 20, maxHp: 90 },
      ],
    });
    expect(harmRes.outcomes[0]!.finalHpDamage).toBe(39); // leaves at 1 HP!
    expect(harmRes.outcomes[1]!.hpHealAmount).toBe(70); // heals undead clamped to max 90!
  });
});

describe("Wave 9.5 & 9.11 — 3.5e carryovers & spell-defense-mechanics edge cases", () => {
  it("enforces PF1e CRB RAW for Death Ward, Mind Blank, Cloudkill, Wall of Force, and Wall of Thorns", () => {
    const prots = evaluateSpellDefenseProtections({ deathWard: true, mindBlank: true });
    expect(prots.deathWard.blocksDeathEffects).toBe(false);
    expect(prots.deathWard.moraleBonusVsDeathEffects).toBe(4);
    expect(prots.deathWard.blocksNegativeEnergy).toBe(true);
    expect(prots.mindBlank.blocksMindAffecting).toBe(false);
    expect(prots.mindBlank.resistanceBonusVsMindAffecting).toBe(8);
    expect(prots.mindBlank.blocksInfoDivination).toBe(true);

    // Cloudkill: undead immune (living only); Death Ward does NOT block poison auto-slay
    expect(evaluateSpellHazardZone({ kind: "cloudkill", targetHd: 2, targetIsUndead: true }).immune).toBe(true);
    expect(evaluateSpellHazardZone({ kind: "cloudkill", targetHd: 2, targetDeathWard: true }).slain).toBe(true);

    // Wall of Force: Hardness 30, 20 HP/CL
    const wof = evaluateSpellHazardZone({ kind: "wall-of-force", casterLevel: 5, incomingDamage: 140 });
    expect(wof.hardness).toBe(30);
    expect(wof.wallHp).toBe(100);
    expect(wof.damageTotal).toBe(110); // 140 - 30 = 110 -> destroys 100 HP wall!
    expect(wof.wallDestroyed).toBe(true);

    // Wall of Thorns: AC excluding Dex and dodge bonuses (AC 22 with +4 Dex +1 dodge -> effective AC 17 -> 25 - 17 = 8 dmg)
    const wot = evaluateSpellHazardZone({ kind: "wall-of-thorns", targetAc: 22, targetDexAcBonus: 4, targetDodgeAcBonus: 1 });
    expect(wot.damageTotal).toBe(8);
  });

  it("enforces Blink + Displacement 60%, Blind-Fight with Blink+Displacement, Ghost Touch, Entropic Shield vs force rays, Mirror Image Stealth, Spell Turning Effect & proportional split, Web/Black Tentacles/Grease", () => {
    // Blink + Displacement = 60%, and melee Blind-Fight still applies to Displacement (1 - 0.75 * 0.8 = 0.40)
    const bd = evaluateConcealmentMissChance({
      sources: [{ kind: "blink" }, { kind: "displacement" }],
      attackMode: "melee",
      counters: { blindFight: true },
    });
    expect(bd.effectiveMissChance).toBe(60);
    expect(bd.blindFightEligible).toBe(true);
    expect(bd.effectiveProbabilityAfterBlindFight).toBeCloseTo(0.4, 6);

    // Ghost Touch pierces Blink's ethereal component (20% visual remains; 0% with seeEthereal)
    expect(evaluateConcealmentMissChance({ sources: [{ kind: "blink" }], attackMode: "melee", counters: { ghostTouch: true } }).effectiveMissChance).toBe(20);
    expect(evaluateConcealmentMissChance({ sources: [{ kind: "blink" }], attackMode: "melee", counters: { ghostTouch: true, seeEthereal: true } }).effectiveMissChance).toBe(0);

    // Entropic Shield applies to force rays when requiresAttackRoll: true (NOT auto-hit Magic Missile)
    expect(evaluateConcealmentMissChance({ sources: [{ kind: "entropicShield" }], attackMode: "force", requiresAttackRoll: true }).effectiveMissChance).toBe(20);
    expect(evaluateConcealmentMissChance({ sources: [{ kind: "entropicShield" }], attackMode: "force", requiresAttackRoll: false }).effectiveMissChance).toBe(0);

    // Mirror Image: attackerSeesInvisible does NOT defeat mundane Stealth (targetHidden)
    const hiddenRes = evaluateMirrorImageHit({
      currentImages: 4,
      attackHitsTargetAc: true,
      targetHidden: true,
      attackerSeesInvisible: true,
      rng: createCombatSequenceRng([2]),
    });
    expect(hiddenRes.outcome).toBe("bypassed-hits-real");

    // Spell Turning: rejects Effect spells and splits partially-turned damaging spells proportionally
    const effTurn = evaluateSpellTurning({ remainingLevels: 8, incomingSpellLevel: 2, isEffectSpell: true });
    expect(effTurn.outcome).toBe("not-turnable");
    expect(effTurn.notTurnableReason).toBe("effect-spell");

    const partialDmg = evaluateSpellTurning({
      remainingLevels: 3,
      incomingSpellLevel: 6,
      isDamagingSpell: true,
      incomingDamage: 60,
    });
    expect(partialDmg.outcome).toBe("partially-turned");
    expect(partialDmg.casterAffected).toBe(true);
    expect(partialDmg.targetAffected).toBe(true);
    expect(partialDmg.casterDamageAmount).toBe(30);
    expect(partialDmg.targetDamageAmount).toBe(30);
    expect(partialDmg.partialTurnRoll).toBeNull();

    // Black Tentacles: +5 maintain grapple & escape CMD = 10 + base CMB
    const bt = evaluateSpellHazardZone({ kind: "black-tentacles", casterLevel: 7, alreadyGrappled: true });
    expect(bt.cmb).toBe(17); // base 12 + 5 maintain
    expect(bt.maintainCmb).toBe(17);
    expect(bt.escapeCmd).toBe(22); // 10 + 12

    // Grease: DC 10 Acrobatics half-speed, NOT difficultTerrain
    const gr = evaluateSpellHazardZone({ kind: "grease", saveDc: 15, saveRollTotal: 10 });
    expect(gr.difficultTerrain).toBe(false);
    expect(gr.halfSpeedMovement).toBe(true);

    // Web: ["grappled"] only
    const wb = evaluateSpellHazardZone({ kind: "web", saveDc: 15, saveRollTotal: 10 });
    expect(wb.appliesConditions).toEqual(["grappled"]);
  });
});

describe("Wave 9.6 — SLA frequency buckets, uses debit, zero components, Cha/HD defaults & Silence/Deafened", () => {
  it("classifies SLA buckets, prevents limited 0-level SLA infinite casts, debits uses.value, defaults Cha/HD, and waives components/Silence", async () => {
    const demon = makeTestCaster({
      type: "npc",
      statuses: new Set(["frightened", "silenced"]),
      system: {
        abilities: { int: { total: 8, mod: -1 }, cha: { total: 22, mod: 6 } },
        attributes: { hd: { total: 12 }, spells: { spellbooks: {} } },
        details: { level: { value: 1 } },
        asf: { total: 50 },
      },
      items: [{ id: "sl", name: "Spell-Like", type: "spellcasting", flags: { "pf1-next": { isSpellLike: true } }, system: { identifier: "sl", class: "_hd" } }],
    });
    const sla = makeTestSpell({
      name: "Daze",
      system: {
        level: 0,
        profile: "sl",
        components: { verbal: true, somatic: true, emotion: true, thought: true },
        uses: { value: 1, max: 1, per: "week" },
      },
    });

    const freq = classifySlaFrequency(sla, true);
    expect(freq.bucket).toBe("per-week");
    expect(freq.unlimited).toBe(false);
    expect(freq.resetsOnDailyRest).toBe(false);

    const prof = extractSpellActionProfile(sla, demon);
    expect(prof.isSpellLike).toBe(true);
    expect(prof.isAtWill).toBe(false);
    expect(prof.abilityKey).toBe("cha");
    expect(prof.casterLevel).toBe(12); // monster HD, NOT details.level.value 1!
    expect(prof.asfTotal).toBe(0);
    expect(prof.components.verbal).toBe(false);
    expect(prof.components.emotion).toBe(false);

    // Fear + Silence do NOT block SLAs!
    expect(validateSpellCastResources(demon, sla, prof).ok).toBe(true);
    const tx = await commitSpellResources(demon, sla, prof);
    expect(sla.system.uses.value).toBe(0);
    expect(validateSpellCastResources(demon, sla, extractSpellActionProfile(sla, demon)).ok).toBe(false);
    await tx.rollback();
    expect(sla.system.uses.value).toBe(1);
  });

  it("blocks verbal arcane spells under Silence (waived by Silent Spell) and applies 20% Deafened failure", async () => {
    const wiz = makeTestCaster({ statuses: new Set(["silenced"]) });
    const fb = makeTestSpell();
    const prof = extractSpellActionProfile(fb, wiz);
    expect(validateSpellCastResources(wiz, fb, prof).ok).toBe(false);

    // Silent Spell waives Silence!
    wiz.items.push({ id: "f-sil", name: "Silent Spell", type: "feat", system: {} });
    const silentProf = extractSpellActionProfile(fb, wiz, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["silent spell"], effectiveSlotLevel: 4 },
    });
    expect(validateSpellCastResources(wiz, fb, silentProf).ok).toBe(true);

    // Deafened 20% verbal failure spends slot and fails when d100 <= 20
    const deafWiz = makeTestCaster({ statuses: new Set(["deafened"]) });
    const deafSpell = makeTestSpell();
    const deafRes = await executeSpellCast({
      actor: deafWiz,
      spell: deafSpell,
      skipTemplate: true,
      targets: [],
      rng: createSequenceRng([15]), // 15 <= 20 -> Deafened failure!
      runtime: { game: { user: { id: "u1", isGM: false } }, ui: { notifications: { warn: vi.fn(), info: vi.fn() } } },
    });
    expect(deafRes.spellFailure).toBe(true);
    expect(deafRes.deafenedFailure).toBe(true);
    expect(deafSpell.system.preparation.value).toBe(1);
  });
});

describe("Wave 9.7 — Concentration Table 9-1, NaN guards, and live pf1-next-concentration wiring", () => {
  it("computes distracting-spell, weather-wind-rain, weather-wind-hail, and guards NaN/Infinity", () => {
    expect(computeConcentrationDC({ situation: "distracting-spell", spellLevel: 3, distractingSpellDc: 18 }).dc).toBe(21);
    expect(computeConcentrationDC({ situation: "weather-wind-rain", spellLevel: 3 }).dc).toBe(8);
    expect(computeConcentrationDC({ situation: "weather-wind-hail", spellLevel: 3 }).dc).toBe(13);

    const nanDc = computeConcentrationDC({ situation: "injury", spellLevel: Number.NaN, damageTaken: Number.POSITIVE_INFINITY });
    expect(Number.isFinite(nanDc.dc)).toBe(true);
    expect(nanDc.dc).toBe(10);

    const nanCheck = resolveConcentrationCheck({
      situation: "defensive",
      spellLevel: 2,
      casterLevel: Number.NaN,
      castingAbilityMod: Number.NaN,
      bonus: Number.NaN,
      preRolled: 10,
    });
    expect(Number.isFinite(nanCheck.total)).toBe(true);
  });

  it("wires damageTaken, Psychic Thought +10, exact profileId (multiclass), CL+mod fallback, and feat-only Combat Casting in pf1-next-concentration", async () => {
    const infoSpy = vi.fn();
    const multiclassActor = {
      id: "act-mc",
      name: "Theurge",
      isOwner: true,
      items: [
        { id: "prof-wiz", type: "spellcasting", system: { identifier: "wizard", ability: "int", cl: { total: 10 }, concentration: { total: 15 } } },
        { id: "prof-clr", type: "spellcasting", system: { identifier: "cleric", ability: "wis", cl: { total: 1 } } }, // unset concentration.total -> fallback CL 1 + Wis 3 = 4!
        { id: "loot-cc", type: "loot", name: "Combat Casting", system: {} }, // wrong type -> must NOT grant +4!
      ],
      system: { abilities: { int: { mod: 5 }, wis: { mod: 3 }, cha: { mod: 1 } } },
    };
    const runtime: any = {
      systemId: "pf1-next",
      game: { user: { id: "u1", isGM: false, character: multiclassActor } },
      Roll: class {
        total = 10;
        async evaluate() { return this; }
      },
      ui: { notifications: { info: infoSpy, warn: vi.fn() } },
    };

    // Injury 20 damage on SL 3 + Psychic Thought (+10) -> DC = 10 + 20 + 3 + 10 = 43!
    // Uses exact profileId "cleric" (+4 fallback, NOT Wizard's +15 and NOT loot Combat Casting!)
    await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-concentration",
        situation: "injury",
        damageTaken: 20,
        hasThoughtComponent: true,
        profileId: "cleric",
        targetId: null,
        targetUuid: null,
        attackIndex: null,
        value: null,
        ratio: 1,
        conditionId: null,
        duration: null,
      },
      { id: "m1", flags: { "pf1-next": { type: "spell-cast", spellReplay: { spellLevel: 3, profileId: "cleric" } } } },
      runtime,
    );

    const msg = String(infoSpy.mock.calls[0]?.[0] ?? "");
    expect(msg).toContain("vs DC 43");
    expect(msg).toContain("+4)");
    expect(msg).not.toContain("+15");
    expect(msg).not.toContain("Combat Casting");
  });
});

describe("Wave 9.8 & 9.9 — Empower/Maximize dice-only, Intensified AST, Spell Penetration & Spell Perfection 2x", () => {
  it("never empowers/maximizes constant formulas or static flat bonuses, and Intensified scales dice-count ASTs only", async () => {
    const fixedRng = () => 0.4; // d8 -> 4
    // Constant formula (Heal/Harm 120) stays 120!
    const healEmp = await rollSpellDamageParts([{ formula: "120", damageType: "positive" }], { isEmpowered: true, isMaximized: true, rng: fixedRng });
    expect(healEmp.totalRaw).toBe(120);

    // Mixed formula (1d8+5): Empower = 4 + floor(4*0.5) + 5 = 11 (static +5 NOT multiplied!)
    const clwEmp = await rollSpellDamageParts([{ formula: "1d8+5", damageType: "positive" }], { isEmpowered: true, rng: fixedRng });
    expect(clwEmp.totalRaw).toBe(11);

    // Mixed Max + Emp (1d8+5): 8 + 5 + floor(4*0.5) = 15 (neither static +5 nor Maximize bonus empowered!)
    const clwMaxEmp = await rollSpellDamageParts([{ formula: "1d8+5", damageType: "positive" }], { isMaximized: true, isEmpowered: true, rng: fixedRng });
    expect(clwMaxEmp.totalRaw).toBe(15);

    // Intensified AST: bumps nested `(min(5, floor(@cl / 2)))d6` but NOT flat `1d8 + min(5, @cl)`!
    expect(applyIntensifiedCapIncrease("(min(5, floor(@cl / 2)))d6")).toBe("(min(10, floor(@cl / 2)))d6");
    expect(applyIntensifiedCapIncrease("1d8 + min(5, @cl)")).toBe("1d8 + min(5, @cl)");
    expect(applyIntensifiedCapIncrease("min(10, @cl)d6 + min(5, @cl)")).toBe("min(15, @cl)d6 + min(5, @cl)");
  });

  it("reads profileItem SP first, sums distinct sources without shadowing, ignores wrong item.type, and doubles FEAT bonuses only under Spell Perfection", () => {
    const elfWiz = makeTestCaster({
      system: {
        abilities: { int: { total: 20, mod: 5 } },
        skills: { spl: { rank: 15 } },
        attributes: { spells: { spellbooks: {} } },
      },
      items: [
        { id: "primary", type: "spellcasting", system: { identifier: "primary", ability: "int", cl: { total: 15, spellPenetration: 1 } } },
        { id: "f-sp", name: "Spell Penetration", type: "feat", system: {} },
        { id: "f-gsp", name: "Greater Spell Penetration", type: "feat", system: {} },
        { id: "r-em", name: "Elven Magic", type: "race", system: {} },
        { id: "loot-fake", name: "Spell Penetration", type: "loot", system: {} },
        { id: "f-sf", name: "Spell Focus (Evocation)", type: "feat", system: {} },
        { id: "f-m1", name: "Empower Spell", type: "feat", system: {} },
        { id: "f-m2", name: "Maximize Spell", type: "feat", system: {} },
        { id: "f-m3", name: "Quicken Spell", type: "feat", system: {} },
        { id: "f-perf", name: "Spell Perfection (Fireball)", type: "feat", system: {} },
      ],
    });
    const fireball = makeTestSpell();
    const prof = extractSpellActionProfile(fireball, elfWiz);
    // Base profileItem SP (1) + (SP 2 + GSP 2) * 2 (Spell Perfection = 8) + Elven Magic (2, NEVER doubled!) = 11
    expect(prof.spellPenetrationBonus).toBe(11);
    // Save DC: 10 + 3 + 5 (Int) + 1 (Spell Perfection doubled Spell Focus Evocation bonus) = 19
    expect(prof.saveSpec?.dc).toBe(19);
  });
});

describe("Wave 9.10 & 9.12 — Shadow Magic forwarding/deferral/nondamaging, Mind-Affecting/Protective Buffs & ASF ordering", () => {
  it("forwards extraMetamagicAdjustment into shadowMagic (blocking Shades L8 + Solid + Empower = L11), defers PC disbelief, and enforces 0% nondamaging Shadow Evocation + single d100 Shadow Conjuration", () => {
    const wiz = makeTestCaster({
      items: [
        { id: "f-ss", name: "Solid Shadows", type: "feat", system: {} },
        { id: "f-emp", name: "Empower Spell", type: "feat", system: {} },
      ],
    });
    const shades = makeTestSpell({
      name: "Shades",
      system: { level: 9 },
      flags: { "pf1-next": { shadowMagic: { spellKey: "shades", casterStatMod: 5 } } },
    });
    const shadesProf = extractSpellActionProfile(shades, wiz, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["solid shadows", "empower spell"], effectiveSlotLevel: 9 },
    });
    expect(shadesProf.shadowMagic?.extraMetamagicAdjustment).toBe(2);

    // Defer PC disbelief in auto-npc-prompt-pc mode!
    const deferred = resolveSpellCast({
      spellName: "Shadow Evocation",
      spellLevel: 5,
      caster: { name: "Illusionist", casterLevel: 10 },
      sr: false,
      saveResolutionMode: "auto-npc-prompt-pc",
      shadowMagic: { spellKey: "shadow_evocation", disbeliefDc: 20, rollNonDamagingRealityCheck: true },
      conditions: [
        { conditionId: "blinded", applyOn: "always" },
        { conditionId: "deafened", applyOn: "always" },
      ],
      targets: [
        { id: "pc-1", name: "Valeros", disposition: "friendly", isNpc: false, saves: { fort: 5, ref: 5, will: 10 } },
      ],
    });
    expect(deferred.outcomes[0]!.shadow?.status).toBe("pending");
    expect(deferred.outcomes[0]!.shadow?.checked).toBe(false);
    expect(deferred.outcomes[0]!.appliedConditions).toEqual([]);

    // Resolving PC disbelief success (nat 15 + 10 = 25 >= 20) on nondamaging Shadow Evocation -> 0% effect (no conditions, no d100!)
    const resolvedSe = applyTargetShadowDisbeliefRoll(deferred, "pc-1", 15);
    expect(resolvedSe.outcomes[0]!.shadow?.disbelieved).toBe(true);
    expect(resolvedSe.outcomes[0]!.appliedConditions).toEqual([]);

    // Disbelieved Shadow Conjuration with 2 conditions rolls ONE single d100 per target (15 <= 20 -> BOTH apply!)
    const conj = resolveSpellCast({
      spellName: "Shadow Conjuration",
      spellLevel: 4,
      caster: { name: "Illusionist", casterLevel: 10 },
      sr: false,
      shadowMagic: { spellKey: "shadow_conjuration", disbeliefDc: 18, rollNonDamagingRealityCheck: true },
      conditions: [
        { conditionId: "entangled", applyOn: "always" },
        { conditionId: "sickened", applyOn: "always" },
      ],
      targets: [
        { id: "npc-1", name: "Orc", disposition: "hostile", isNpc: true, saves: { fort: 5, ref: 2, will: 10 }, preRolled: { disbelief: 15 } },
      ],
      // Only ONE d100 roll in the sequence; if two were rolled, createSequenceRng would throw!
      rng: createSequenceRng([15]),
    });
    expect(conj.outcomes[0]!.appliedConditions).toHaveLength(2);
  });

  it("enforces Construct/Plant mind-affecting immunity, protective-buff wiring, immune SR status, and ASF roll BEFORE region creation", async () => {
    const res = resolveSpellCast({
      spellName: "Confusion",
      spellLevel: 4,
      caster: { name: "Bard", casterLevel: 10 },
      sr: true,
      spellContext: { descriptors: ["mind-affecting"] },
      targets: [
        { id: "t-con", name: "Iron Golem", disposition: "hostile", isConstruct: true, sr: 20, saves: { fort: 5, ref: 2, will: 2 } },
        { id: "t-plt", name: "Treant", disposition: "hostile", sr: 0, saves: { fort: 8, ref: 1, will: 6 }, defenses: { creatureTypes: ["plant"] } },
      ],
    });
    expect(res.outcomes[0]!.affected).toBe(false);
    expect(res.outcomes[0]!.sr.status).toBe("not-applicable"); // Fixed typo (was "no-sr" when targetSr > 0!)
    expect(res.outcomes[1]!.affected).toBe(false);
    expect(res.outcomes[1]!.sr.status).toBe("no-sr");

    // Protective buff wiring from buildSpellTargetInputFromToken: Death Ward blocks negative energy, Mind Blank adds +8 resistance
    const protectedTok = {
      id: "t-prot",
      name: "Paladin",
      document: { id: "t-prot", uuid: "Scene.s1.Token.t-prot", disposition: 1 },
      actor: {
        id: "a-prot",
        name: "Paladin",
        type: "character",
        system: { attributes: { savingThrows: { fort: { total: 6 }, ref: { total: 4 }, will: { total: 6 } } } },
        items: [
          { id: "b-dw", name: "Death Ward", type: "buff", system: { active: true } },
          { id: "b-mb", name: "Mind Blank", type: "buff", system: { active: true } },
        ],
      },
    };
    const protTarget = buildSpellTargetInputFromToken(protectedTok)!;
    const negRes = resolveSpellCast({
      spellName: "Enervation",
      spellLevel: 4,
      caster: { name: "Lich", casterLevel: 12 },
      sr: false,
      spellContext: { descriptors: ["negative"] },
      damageParts: [{ amount: 25, damageType: "negative" }],
      targets: [protTarget],
    });
    expect(negRes.outcomes[0]!.affected).toBe(false);

    // ASF failure happens BEFORE creating duration Regions!
    const armoredWiz = makeTestCaster({
      system: {
        asf: { total: 35 },
        attributes: { spells: { spellbooks: { primary: { cl: { total: 5 }, ability: "int", kind: "arcane", arcaneSpellFailure: true } } } },
      },
    });
    const webSpell = makeTestSpell({
      name: "Web",
      system: {
        level: 2,
        duration: { units: "min", value: "@cl" },
        actions: { act1: { measureTemplate: { type: "circle", size: "20" } } },
      },
    });
    const createRegionSpy = vi.fn(async () => [{ id: "reg-1" }]);
    const asfFail = await executeSpellCast({
      actor: armoredWiz,
      spell: webSpell,
      isGM: false,
      rng: createSequenceRng([10]), // 10 <= 35% ASF -> fails!
      runtime: {
        canvas: {
          dimensions: { distancePixels: 20 },
          regions: { placeRegion: vi.fn(async () => ({ shapes: [{ type: "circle", x: 0, y: 0, radius: 400 }], getTokensWithin: () => [] })) },
          scene: { createEmbeddedDocuments: createRegionSpy },
        },
        game: { user: { id: "u1", isGM: false } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    });
    expect(asfFail.spellFailure).toBe(true);
    expect(createRegionSpy).not.toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------- */
/*  PART B — Wave 16B Chat Privacy & Socket Security                          */
/* -------------------------------------------------------------------------- */

describe("Wave 16B — Chat Privacy & Socket Security (#56.W16.1, .3, .4, .5, .9)", () => {
  it("[#56.W16.1] ignores player-forged gmPrivacyMode:false on spell cards & validates AoE capture replay/range on GM", async () => {
    clearGmSnapshotCache();
    const npcToken = {
      id: "tok-drow",
      name: "Drow Priestess",
      x: 100,
      y: 100,
      center: { x: 150, y: 150 },
      document: { id: "tok-drow", uuid: "Scene.sc1.Token.tok-drow", x: 100, y: 100, width: 1, height: 1, disposition: -1, hidden: false },
      actor: {
        id: "a-drow",
        name: "Drow Priestess",
        type: "npc",
        system: {
          attributes: {
            sr: { total: 21 },
            savingThrows: { fort: { total: 8 }, ref: { total: 7 }, will: { total: 12 } },
          },
          traits: { di: { value: ["fire"] } },
        },
      },
    };
    const pcCasterTok = {
      id: "tok-wiz",
      name: "Ezren",
      x: 0,
      y: 0,
      center: { x: 50, y: 50 },
      document: { id: "tok-wiz", uuid: "Scene.sc1.Token.tok-wiz", x: 0, y: 0, width: 1, height: 1, disposition: 1 },
      actor: {
        id: "a-wiz",
        name: "Ezren",
        type: "character",
        testUserPermission: (u: { id?: string }) => u?.id === "u-p1",
        items: [
          {
            id: "sp-fb",
            name: "Fireball",
            type: "spell",
            casterLevel: 5,
            system: { actions: { a1: { range: { units: "close" }, areaTemplate: { size: 20 } } } },
          },
        ],
      },
    };

    const socketEmit = vi.fn();
    const msgUpdate = vi.fn(async (_patch?: Record<string, unknown>) => ({}));
    const gmRuntime: any = {
      systemId: "pf1-next",
      game: {
        world: { id: "w-sec1" },
        user: { id: "u-gm", isGM: true, isActiveGM: true },
        users: {
          activeGM: { id: "u-gm", isSelf: true },
          get: (id: string) => ({ id, isGM: id === "u-gm" }),
        },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_s: string, k: string) => (k === "showNpcDcAndAc" ? "gm-only" : {}),
          set: async () => undefined,
        },
        scenes: { get: (id: string) => (id === "sc1" ? { id: "sc1", tokens: [pcCasterTok, npcToken] } : null) },
        socket: { emit: socketEmit },
      },
      canvas: { tokens: { placeables: [pcCasterTok, npcToken] } },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: async (_t: string, data: Record<string, unknown>) => JSON.stringify(data),
          },
        },
      },
    };

    // 1. Player creates spell-cast message forging `gmPrivacyMode: false` -> GM MUST force privacy true & NEVER write flags.pf1-next.resolution!
    const forgedMsg: any = {
      id: "msg-forged-1",
      author: { id: "u-p1" },
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: false, // FORGED!
          spellReplay: {
            spellId: "sp-fb",
            spellName: "Fireball",
            spellLevel: 3,
            caster: { id: "a-wiz", name: "Ezren", casterLevel: 5, spellPenetrationBonus: 0, isNpc: false },
            sr: true,
            save: { type: "ref", dc: 18, effect: "half" },
            rawDamageParts: [{ amount: 25, damageType: "fire" }],
            visibleTargetRefs: [{ id: "tok-drow", uuid: "Scene.sc1.Token.tok-drow" }],
          },
        },
      },
      update: msgUpdate,
    };

    expect(await captureGmSpellSnapshotOnCreate(forgedMsg, gmRuntime)).toBe(true);
    const updatePayload = (msgUpdate.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
    expect(updatePayload["flags.pf1-next.resolution"]).toBeUndefined();
    expect(updatePayload["flags.pf1-next.gmPrivacyMode"]).toBe(true);
    expect(String(updatePayload.content)).not.toContain("SR 21");
    expect(String(updatePayload.content)).not.toContain("Immune");

    // 2. Forged map-wide AoE capture radius (500 ft on 20-ft Fireball) rejected on GM!
    const wideOk = await handleSpellAoECaptureSocketMessage(
      {
        eventType: "pf1NextSpellAoECapture",
        requestId: "req-wide",
        reservedMessageId: "msg-wide",
        originSceneId: "sc1",
        casterTokenId: "tok-wiz",
        gmPrivacyMode: false,
        spellReplay: { spellId: "sp-fb", spellName: "Fireball", spellLevel: 3, caster: { id: "a-wiz", name: "Ezren", casterLevel: 5 } },
        regionGeometry: { type: "circle", x: 100, y: 100, radius: 10000, distanceFt: 500, pxPerFt: 20, sceneId: "sc1" },
      },
      "u-p1",
      gmRuntime,
    );
    expect(wideOk).toBe(false);
    expect(socketEmit).toHaveBeenCalledWith(
      "system.pf1-next",
      expect.objectContaining({ eventType: "pf1NextSpellAoECaptureReply", requestId: "req-wide", ok: false, reason: "aoe-size-exceeds-spell" }),
      { recipients: ["u-p1"] },
    );
  });

  it("[#56.W16.3] hydrateAttackCardForViewer resolves persisted GM snapshot FIRST and refuses player-forged inline resolution", async () => {
    clearGmSnapshotCache();
    const gmRuntime: any = {
      systemId: "pf1-next",
      game: {
        world: { id: "w-sec3" },
        user: { id: "u-gm", isGM: true },
        users: { get: (id: string) => ({ id, isGM: id === "u-gm" }) },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_s: string, k: string) => (k === "showNpcDcAndAc" ? "gm-only" : {}),
          set: async () => undefined,
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: async (_t: string, data: Record<string, unknown>) => JSON.stringify(data),
          },
        },
      },
    };

    const realResolution = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 10,
      gmPrivacyMode: true,
      damageInstances: [{ fixedAmount: 12, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-gob", name: "Goblin", ac: 15, touchAc: 12, flatFootedAc: 13 },
      rng: createCombatSequenceRng([12]),
    });
    const forgedResolution = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 10,
      gmPrivacyMode: false,
      damageInstances: [{ fixedAmount: 9999, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-gob", name: "Goblin", ac: 15, touchAc: 12, flatFootedAc: 13 },
      rng: createCombatSequenceRng([20, 20]),
    });

    cacheGmAttackSnapshot("msg-atk-1", realResolution, [], gmRuntime);
    const cardEl = { outerHTML: "" };
    const htmlRoot = { querySelector: () => cardEl, querySelectorAll: () => [] };

    // Player message carries forged inline `resolution: 9999` -> GM MUST hydrate real snapshot (12)!
    const ok = await hydrateAttackCardForViewer(
      {
        id: "msg-atk-1",
        author: { id: "u-p1" },
        flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: false, resolution: forgedResolution } },
      },
      htmlRoot,
      gmRuntime,
    );
    expect(ok).toBe(true);
    expect(cardEl.outerHTML).toContain("12");
    expect(cardEl.outerHTML).not.toContain("9999");

    // Without a persisted snapshot, player-forged inline resolution is still REFUSED under world privacy!
    const cardEl2 = { outerHTML: "" };
    const refused = await hydrateAttackCardForViewer(
      {
        id: "msg-atk-forged-only",
        author: { id: "u-p1" },
        flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: false, resolution: forgedResolution } },
      },
      { querySelector: () => cardEl2, querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(refused).toBe(false);
    expect(cardEl2.outerHTML).toBe("");
  });

  it("[#56.W16.4 & Wave 9.4] handleSpellSrSocketMessage checks CASTER ownership (not target) and pending-SR triggers Shadow disbelief", async () => {
    clearGmSnapshotCache();
    const wizActor = {
      id: "a-wiz",
      uuid: "Actor.a-wiz",
      name: "Ezren",
      testUserPermission: (u: { id?: string }) => u?.id === "u-p1",
    };
    const drowActor = {
      id: "a-drow",
      uuid: "Actor.a-drow",
      name: "Drow",
      testUserPermission: (u: { id?: string; isGM?: boolean }) => Boolean(u?.isGM),
    };
    const pcTargetActor = {
      id: "a-pc-sr",
      uuid: "Actor.a-pc-sr",
      name: "Monk",
      testUserPermission: (u: { id?: string }) => u?.id === "u-p2",
    };

    const baseRes = resolveSpellCast({
      spellName: "Shadow Evocation",
      spellLevel: 5,
      caster: { id: "a-wiz", name: "Ezren", casterLevel: 12, spellPenetrationBonus: 2 },
      sr: true,
      shadowMagic: { spellKey: "shadow_evocation", disbeliefDc: 20 },
      damageParts: [{ amount: 30, damageType: "fire" }],
      targets: [
        { id: "tok-drow", targetUuid: "Scene.sc1.Token.tok-drow", name: "Drow", disposition: "hostile", isNpc: true, sr: 18, saves: { fort: 4, ref: 4, will: 15 }, preRolled: { sr: 1 } },
      ],
    });
    const pendingRes = {
      ...baseRes,
      outcomes: baseRes.outcomes.map((o) => ({
        ...o,
        sr: { ...o.sr, status: "pending" as const, overcome: false, natural: null, total: null },
        shadow: null,
      })),
    };

    // Pending SR overcome triggers Shadow disbelief evaluation!
    const afterSr = applyTargetSrRoll(pendingRes, "tok-drow", 10, { rng: createSequenceRng([10]) }); // 10 + 15 Will = 25 >= DC 20 -> disbelieved (20% = 6 dmg!)
    expect(afterSr.outcomes[0]!.sr.overcome).toBe(true);
    expect(afterSr.outcomes[0]!.shadow).not.toBeNull();
    expect(afterSr.outcomes[0]!.shadow!.disbelieved).toBe(true);
    expect(afterSr.outcomes[0]!.finalHpDamage).toBe(6);

    // Socket test: PC Wizard (`u-p1`) owns caster `a-wiz` (NOT target `a-drow`) -> ALLOWED!
    const gmRuntime: any = {
      systemId: "pf1-next",
      game: {
        world: { id: "w-sec4" },
        user: { id: "u-gm", isGM: true, isActiveGM: true },
        users: { activeGM: { id: "u-gm", isSelf: true }, get: (id: string) => ({ id, isGM: id === "u-gm" }) },
        actors: { get: (id: string) => (id === "a-wiz" ? wizActor : id === "a-drow" ? drowActor : id === "a-pc-sr" ? pcTargetActor : null) },
        messages: { get: () => srCard },
        settings: { settings: new Set(["pf1-next.gmAttackSnapshots"]), get: () => ({}), set: async () => undefined },
        socket: { emit: vi.fn() },
      },
      canvas: { tokens: { placeables: [] } },
      foundry: { applications: { handlebars: { renderTemplate: async () => "<div>ok</div>" } } },
    };
    const srCard = {
      id: "msg-sr-caster",
      author: { id: "u-p1" },
      flags: {
        "pf1-next": {
          type: "spell-cast",
          casterActorUuid: "Actor.a-wiz",
          authoringGmSessionId: getLocalGmSessionId(gmRuntime),
        },
      },
      update: vi.fn(async () => ({})),
    };
    await cacheGmSpellSnapshot("msg-sr-caster", pendingRes, gmRuntime);

    // Non-caster owner (`u-p2`) rejected, caster owner (`u-p1`) succeeds against unowned hostile `tok-drow`!
    expect(
      await handleSpellSrSocketMessage(
        { eventType: "pf1NextSpellSrRoll", requestId: "r-deny", messageId: "msg-sr-caster", targetId: "tok-drow" },
        "u-p2",
        gmRuntime,
      ),
    ).toBe(false);
    expect(
      await handleSpellSrSocketMessage(
        { eventType: "pf1NextSpellSrRoll", requestId: "r-allow", messageId: "msg-sr-caster", targetId: "tok-drow" },
        "u-p1",
        gmRuntime,
      ),
    ).toBe(true);
  });

  it("[#56.W16.5] keeps hidden/SECRET actor receipts off Actor docs for BOTH damage and condition actions, and fails closed in pruneUnauthorizedChatButtons", async () => {
    const hiddenUpdate = vi.fn(async (_patch?: Record<string, unknown>) => ({}));
    const hiddenSetCond = vi.fn(async (_id?: string, _enabled?: unknown, _ctx?: unknown) => true);
    const hiddenActor = {
      id: "act-hid",
      uuid: "Actor.act-hid",
      name: "Secret Stalker",
      isOwner: true,
      system: { attributes: { hp: { value: 30, max: 30 } } },
      update: hiddenUpdate,
      setCondition: hiddenSetCond,
    };
    const hiddenToken = {
      id: "tok-hid",
      document: { id: "tok-hid", uuid: "Scene.sc1.Token.tok-hid", hidden: true, disposition: -2 },
      actor: hiddenActor,
    };
    const gmRuntime: any = {
      systemId: "pf1-next",
      game: {
        world: { id: "w-sec5" },
        user: { id: "u-gm", isGM: true },
        settings: { settings: new Set(["pf1-next.gmAttackSnapshots"]), get: () => ({}), set: async () => undefined },
      },
      canvas: { tokens: { placeables: [hiddenToken], get: (id: string) => (id === "tok-hid" ? hiddenToken : null) } },
      ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
    };

    // Direct damage click on hidden token (without payload.isHiddenOrSecret) must NOT write appliedOps onto hiddenActor!
    await handlePF1NextChatAction(
      {
        action: "pf1-next-apply-target-damage",
        targetId: "tok-hid",
        targetUuid: null,
        attackIndex: null,
        value: 10,
        ratio: 1,
        conditionId: null,
        duration: null,
        opId: "op-hid-dmg",
        messageId: "msg-hid-1",
      },
      gmRuntime,
    );
    expect(hiddenUpdate).toHaveBeenCalled();
    const dmgPatch = (hiddenUpdate.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
    expect(dmgPatch["flags.pf1-next.appliedOps"]).toBeUndefined();

    // Condition click on hidden token must NOT pass appliedOpId/appliedOpsUpdate onto hiddenActor!
    await handlePF1NextChatAction(
      {
        action: "applyConditionNext",
        targetId: "tok-hid",
        targetUuid: null,
        attackIndex: null,
        value: null,
        ratio: 1,
        conditionId: "blinded",
        duration: null,
        opId: "op-hid-cond",
        messageId: "msg-hid-1",
      },
      gmRuntime,
    );
    const condCtx = (hiddenSetCond.mock.calls[0]?.[2] ?? {}) as { pf1?: Record<string, unknown> };
    expect(condCtx?.pf1?.appliedOpId).toBeUndefined();
    expect(condCtx?.pf1?.appliedOpsUpdate).toBeUndefined();

    // pruneUnauthorizedChatButtons FAILS CLOSED when an explicit target does not resolve on client!
    const btn = {
      dataset: { action: "pf1-next-apply-target-damage", targetId: "tok-other-scene" },
      disabled: false,
      hidden: false,
      setAttribute: vi.fn(),
    };
    const pruned = pruneUnauthorizedChatButtons(
      { querySelectorAll: () => [btn] },
      { flags: { "pf1-next": { type: "spell-cast" } } },
      { systemId: "pf1-next", game: { user: { isGM: false } }, canvas: { tokens: { placeables: [] } } },
    );
    expect(pruned).toBe(1);
    expect(btn.hidden).toBe(true);
    expect(btn.disabled).toBe(true);
  });

  it("[#56.W16.9] whispers NPC / hidden-caster ASF failure cards strictly to GM and fails closed when GM recipients are empty", async () => {
    const npcWiz = makeTestCaster({
      type: "npc",
      hasPlayerOwner: false,
      name: "Secret Lich",
      system: {
        asf: { total: 40 },
        attributes: { spells: { spellbooks: { primary: { cl: { total: 10 }, ability: "int", kind: "arcane", arcaneSpellFailure: true } } } },
      },
    });
    const fb = makeTestSpell();
    const createChat = vi.fn(async (d: any) => ({ id: "m-asf", ...d }));

    // With GM recipient -> whispered strictly to GM!
    const resWithGm = await executeSpellCast({
      actor: npcWiz,
      spell: fb,
      isGM: true,
      skipTemplate: true,
      targets: [],
      rng: createSequenceRng([10]), // 10 <= 40% ASF -> fails!
      runtime: {
        ChatMessage: { create: createChat, getWhisperRecipients: () => [{ id: "u-gm-1" }] },
        game: { user: { id: "u-gm-1", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    });
    expect(resWithGm.spellFailure).toBe(true);
    expect(createChat).toHaveBeenCalledTimes(1);
    expect(createChat.mock.calls[0]![0].whisper).toEqual(["u-gm-1"]);

    // With EMPTY GM recipients -> FAILS CLOSED (zero public ChatMessage created!)
    const createChatEmpty = vi.fn(async (d: any) => ({ id: "m-asf-2", ...d }));
    const fb2 = makeTestSpell();
    const resNoGm = await executeSpellCast({
      actor: npcWiz,
      spell: fb2,
      isGM: true,
      skipTemplate: true,
      targets: [],
      rng: createSequenceRng([10]),
      runtime: {
        ChatMessage: { create: createChatEmpty, getWhisperRecipients: () => [] },
        game: { user: { id: "u-gm-1", isGM: true }, users: [] },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    });
    expect(resNoGm.spellFailure).toBe(true);
    expect(createChatEmpty).not.toHaveBeenCalled();
  });
});
