import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  computeEffectiveApl,
  applyEncounterTweak,
  evaluateEncounterBalance,
  type EncounterMonsterProfile,
  type EncounterTweakSpec,
  type PartyMemberProfile,
} from "../../module/combat-next/encounter-tuner";
import {
  evaluateCharacterBenchpressing,
} from "../../module/engine/benchpressing-advisor";
import {
  canEidolonOrSummonAttackWardedTarget,
  computeAnimalCompanionProfile,
  computeFamiliarProfile,
  evaluateEidolonProfile,
  evaluateSynthesistFusedState,
  FAMILIAR_SPECIES_STATS,
} from "../../module/rules/multibody-companion-engine";
import {
  computeCybertechImplantationLoad,
  computeMythicPipelineModifiers,
  createLiveLootSeed,
  evaluateAmazingInitiative,
  evaluateHardToKill,
  evaluateTechChargeUsage,
  getDeathThresholdHp,
  normalizeUltimateEquipmentTable,
  parseRollFormula,
  rollUltimateEquipmentTable,
  rollUltimateEquipmentTableSeeded,
  type RollTableEntry,
} from "../../module/rules/mythic-and-tech-engine";
import {
  createSubsystemsHubState,
  detectRecommendedSubsystemTabs,
  dispatchSubsystemsHubAction,
  prepareSubsystemsHubContext,
  type SubsystemsHubActorSnapshot,
} from "../../module/ux-next/apps/subsystems-hub";
// @ts-expect-error .mjs live bridge has no sibling .d.mts
import * as partyMonitorLiveRaw from "../../module/applications/ux-next/alt-party-monitor-app.mjs";
// @ts-expect-error .mjs live bridge has no sibling .d.mts
import * as subsystemsHubAppRaw from "../../module/applications/ux-next/alt-subsystems-hub-app.mjs";

const {
  actorToPartyMemberInput,
  tokenToEncounterMonsterProfile,
} = partyMonitorLiveRaw as {
  actorToPartyMemberInput: (actor: Record<string, unknown>) => PartyMemberProfile;
  tokenToEncounterMonsterProfile: (
    token: Record<string, unknown>,
    actor: Record<string, unknown>,
  ) => EncounterMonsterProfile;
};

const {
  AltSubsystemsHubAppPF,
  extractSubsystemsHubActorSnapshot,
} = subsystemsHubAppRaw as {
  AltSubsystemsHubAppPF: {
    new (options?: Record<string, unknown>): {
      dispatchAction: (
        action: string | Record<string, unknown>,
        event?: unknown,
        target?: Record<string, unknown>,
      ) => Promise<{ ok: boolean; error: string | null; result?: unknown; state: unknown } | null>;
      _prepareContext: () => Promise<Record<string, unknown>>;
    };
    DEFAULT_OPTIONS: { actions: Record<string, unknown> };
  };
  extractSubsystemsHubActorSnapshot: (
    actor: Record<string, unknown>,
    runtime?: Record<string, unknown>,
  ) => SubsystemsHubActorSnapshot;
};

const REPO_ROOT = path.resolve(__dirname, "../..");
const UE_CATALOG = JSON.parse(
  fs.readFileSync(
    path.join(REPO_ROOT, "packs/next-overrides/compiled_companions_rhd_ue.json"),
    "utf8",
  ),
) as { ultimateEquipmentTables: RollTableEntry[] };

const UE_BY_ID = new Map<string, RollTableEntry>(
  UE_CATALOG.ultimateEquipmentTables.map((t) => [t.id, t]),
);
const UE_BY_UUID = new Map<string, RollTableEntry>(
  UE_CATALOG.ultimateEquipmentTables
    .filter((t) => Boolean(t.uuid))
    .map((t) => [t.uuid!, t]),
);
const UE_LOOKUP = (idOrUuid: string) => UE_BY_UUID.get(idOrUuid) ?? UE_BY_ID.get(idOrUuid);

function makeBaseSnapshot(
  overrides: Partial<SubsystemsHubActorSnapshot> = {},
): SubsystemsHubActorSnapshot {
  return {
    actorId: "actor-w13",
    actorName: "Wave13 Tester",
    actorType: "character",
    totalCharacterLevel: 10,
    currentHp: 80,
    maxHp: 80,
    bab: 7,
    abilities: { str: 14, dex: 14, con: 14, int: 14, wis: 12, cha: 16 },
    saves: { fort: 10, ref: 8, will: 11 },
    baseSaves: { fort: 3, ref: 3, will: 7 },
    skillRanksBySkill: { per: 10, ste: 4 },
    classes: [{ slug: "fighter", name: "Fighter", level: 10 }],
    feats: [],
    items: [],
    activeConditions: [],
    ...overrides,
  };
}

describe("Wave 13.1 — Ultimate Equipment Loot Roller (.filter, 12 formula fixes, live random seeds)", () => {
  it("resolves shadowed companion rows on Armor or Shield & Greater Major Ring without masking specific items", () => {
    const armorTable = UE_BY_ID.get("i25Wu61kmajuCMk4")!;
    // Roll 7 matches Breastplate [5, 11] AND companion Special Materials [1, 100]
    const armorHit = rollUltimateEquipmentTable(armorTable, 7, { tableLookup: UE_LOOKUP });
    expect(armorHit.ok).toBe(true);
    if (!armorHit.ok) return;
    expect(armorHit.result.name).toBe("Breastplate");
    expect(armorHit.matchedResults.length).toBeGreaterThanOrEqual(2);
    expect(armorHit.companionResults.some((c) => c.name === "Special Materials")).toBe(true);
    expect(armorHit.companionOutcomes).toHaveLength(1);
    expect(armorHit.companionOutcomes[0]?.tableName).toBe("Special Materials");
    expect(armorHit.chain).toContain(armorTable.id);
    expect(armorHit.chain).toContain("U98fydVBEWj3CRFC");

    // Greater Major Ring roll 12 -> Ring of Protection +5 [7, 18] (NOT shadowed by Row 2 Special Qualities [1, 100])
    const ringTable = UE_BY_ID.get("O6XO8AWN9qww0v0M")!;
    const ringHit = rollUltimateEquipmentTable(ringTable, 12, { tableLookup: UE_LOOKUP });
    expect(ringHit.ok).toBe(true);
    if (!ringHit.ok) return;
    expect(ringHit.result.name).toBe("Ring of Protection +5");
    expect(ringHit.companionOutcomes).toHaveLength(1);
    expect(ringHit.companionOutcomes[0]?.tableName).toBe("Special Qualities Ring and Rod");
  });

  it("normalizes all 12 broken/non-1d100 UE tables so 269/269 tables achieve 100% hit rate with zero gaps", () => {
    const brokenIds = [
      "oQJAp9ehquwTQoEG", // Common Level 0 Divine Scrolls (1d201 -> 1d100)
      "Eo22ZRkZ7filHo8R", // Common Level 2 Potions and Oils (1d201 -> 1d100)
      "PsQiiIpx8B3PHcOf", // Common Level 3 Potions and Oils (1d203 -> 1d100)
      "zoLdpdkFQbmOIAkO", // Uncommon Level 1 Potions and Oils ([102,201] -> [1,100])
      "Ko7Qy2TzaofOunkI", // Uncommon Level 2 Potions and Oils ([102,201] -> [1,100])
      "syOK3i5SVcAKvYuC", // Uncommon Level 3 Potions and Oils ([102,203] -> [1,102])
      "uNK9aTGcjG4Zra2i", // Cursed Intermittent Functioning (1d3 collapsed [1,1] -> 1..3)
    ];

    for (const id of brokenIds) {
      const raw = UE_BY_ID.get(id)!;
      const norm = normalizeUltimateEquipmentTable(raw);
      const parsed = parseRollFormula(norm.formula);
      expect(parsed, `normalized formula for ${raw.name}`).not.toBeNull();
      const minRoll = parsed!.count + parsed!.modifier;
      const maxRoll = parsed!.count * parsed!.sides + parsed!.modifier;
      for (let v = minRoll; v <= maxRoll; v += 1) {
        const res = rollUltimateEquipmentTable(raw, v, { tableLookup: UE_LOOKUP });
        expect(res.ok, `${raw.name} roll ${v} failed`).toBe(true);
      }
    }

    // Verify all 269 tables match 100% on seeded rolls
    for (const table of UE_CATALOG.ultimateEquipmentTables) {
      const seeded = rollUltimateEquipmentTableSeeded(table, 98765, { tableLookup: UE_LOOKUP });
      expect(seeded.ok, `Table ${table.name} (${table.id}) failed seeded roll`).toBe(true);
    }

    // Explicit rolledValue without rng STILL resolves nested sub-tables deterministically
    const ammoTable = UE_BY_ID.get("y7aKImUJ8DQV1UaB")!;
    const explicitA = rollUltimateEquipmentTable(ammoTable, 8, { tableLookup: UE_LOOKUP });
    const explicitB = rollUltimateEquipmentTable(ammoTable, 8, { tableLookup: UE_LOOKUP });
    expect(explicitA.ok).toBe(true);
    expect(explicitA).toEqual(explicitB);
    if (explicitA.ok) {
      expect(explicitA.subTableOutcome).not.toBeNull();
      expect(explicitA.chain).toEqual(["y7aKImUJ8DQV1UaB", "9KbFFApRPfwhlQjF"]);
    }

    // Live random seed helper avoids sequential 1, 2, 3 and avoids repeating previous seed
    const s1 = createLiveLootSeed(null, () => 0.5);
    const s2 = createLiveLootSeed(s1, () => 0.5);
    expect(s1).toBeGreaterThan(100);
    expect(s2).not.toBe(s1);
  });
});

describe("Wave 13.2 — Encounter Tuner Templates, Integer APL & Live Party Monitor", () => {
  it("delegates Celestial/Fiendish to HD (5 HD CR 4 Brown Bear), Advanced (+4 AC), Young (+1 AC/+2 Ref/0 Will), and Giant (Str/Con DC & -2 ranged)", () => {
    const brownBear: EncounterMonsterProfile = {
      id: "m-bear",
      name: "Brown Bear",
      cr: 4,
      hd: 5,
      size: "lg",
      creatureType: "animal",
      hp: 42,
      ac: 15,
      touchAc: 10,
      flatFootedAc: 14,
      saves: { fort: 8, ref: 5, will: 2 },
      attackBonus: 8,
      damagePerHit: 10,
      attacksPerRound: 3,
      initiative: 1,
    };

    // Bestiary p. 294: 5 HD CR 4 Brown Bear gets +1 CR (5), DR 5/good, ER 10, SR 10
    const [fiendishBear] = applyEncounterTweak([brownBear], {
      id: "tpl-fiendish",
      kind: "apply-advanced-template",
      label: "Fiendish",
      direction: "escalate",
      complexityCost: 1,
      description: "Fiendish",
      templateName: "Fiendish",
    });
    expect(fiendishBear?.cr).toBe(5);
    expect(fiendishBear?.dr).toEqual([{ value: 5, bypass: "good" }]);
    expect(fiendishBear?.energyResistances).toEqual({ cold: 10, fire: 10 });
    expect(fiendishBear?.sr).toBe(10);

    // Bestiary p. 294 Advanced: +4 AC, +2 Touch, +2 FF, +2 saves, +2 atk/dmg, +1 CR
    const [advBear] = applyEncounterTweak([brownBear], {
      id: "tpl-adv",
      kind: "apply-advanced-template",
      label: "Advanced",
      direction: "escalate",
      complexityCost: 1,
      description: "Advanced",
      templateName: "Advanced",
    });
    expect(advBear?.ac).toBe(19);
    expect(advBear?.touchAc).toBe(12);
    expect(advBear?.flatFootedAc).toBe(16);
    expect(advBear?.saves).toEqual({ fort: 10, ref: 7, will: 4 });
    expect(advBear?.cr).toBe(5);

    // Bestiary p. 295 Young: +1 AC, +3 Touch, -1 FF, -2 Fort, +2 Ref, 0 Will, -1 melee / +3 ranged
    const youngTweak: EncounterTweakSpec = {
      id: "tpl-young",
      kind: "apply-young-template",
      label: "Young",
      direction: "dial_back",
      complexityCost: 1,
      description: "Young",
      templateName: "Young",
    };
    const [youngBear] = applyEncounterTweak([brownBear], youngTweak);
    expect(youngBear?.ac).toBe(16);
    expect(youngBear?.touchAc).toBe(13);
    expect(youngBear?.flatFootedAc).toBe(13);
    expect(youngBear?.saves).toEqual({ fort: 6, ref: 7, will: 2 });
    expect(youngBear?.attackBonus).toBe(7);

    const archer: EncounterMonsterProfile = { ...brownBear, id: "m-archer", name: "Archer", isRanged: true };
    const [youngArcher] = applyEncounterTweak([archer], youngTweak);
    expect(youngArcher?.attackBonus).toBe(11); // +2 Dex + 1 size = +3 ranged!

    const [giantArcher] = applyEncounterTweak([archer], {
      ...youngTweak,
      id: "tpl-giant",
      templateName: "Giant",
    });
    expect(giantArcher?.attackBonus).toBe(6); // -1 Dex - 1 size = -2 ranged!
  });

  it("rounds computeEffectiveApl to the nearest integer per CRB p. 397 while preserving float averageLevel", () => {
    const mkPc = (id: string, level: number): PartyMemberProfile => ({
      id,
      name: id,
      level,
      hp: level * 10,
      ac: 15 + level,
      touchAc: 11,
      flatFootedAc: 14 + level,
      saves: { fort: 5, ref: 5, will: 5 },
      dpr: 15,
      perception: 5,
      initiative: 2,
    });
    // 4 PCs at levels 5, 5, 6, 6 -> avg 5.5 -> CRB rounds to nearest integer (6)
    const apl = computeEffectiveApl([mkPc("a", 5), mkPc("b", 5), mkPc("c", 6), mkPc("d", 6)]);
    expect(apl.averageLevel).toBe(5.5);
    expect(apl.effectiveApl).toBe(6);

    // 3 PCs at levels 5, 5, 6 -> avg 5.33 -> nearest int 5, -1 for <=3 PCs -> 4
    const small = computeEffectiveApl([mkPc("a", 5), mkPc("b", 5), mkPc("c", 6)]);
    expect(small.averageLevel).toBe(5.3);
    expect(small.effectiveApl).toBe(4);
  });

  it("extracts real PC DPR (Wizard 12 << Fighter 12), v14 itemTypes.spellcasting, and monster specialAbilities/UMRs in Party Monitor", () => {
    const wizard12 = {
      id: "pc-wiz",
      name: "Ezren",
      type: "character",
      system: {
        details: { level: { value: 12 } },
        attributes: {
          hp: { value: 66, max: 66 },
          ac: { normal: { total: 18 }, touch: { total: 13 }, flatFooted: { total: 16 } },
          savingThrows: { fort: { total: 6 }, ref: { total: 6 }, will: { total: 12 } },
          bab: { total: 6 },
          init: { total: 4 },
        },
        abilities: { str: { mod: -1 }, dex: { mod: 2 }, int: { mod: 6 } },
        skills: { per: { mod: 10 }, sen: { mod: 6 }, ste: { mod: 2 } },
      },
      itemTypes: {
        spellcasting: [
          {
            id: "sc-wiz",
            type: "spellcasting",
            system: {
              identifier: "primary",
              ability: "int",
              cl: { total: 12 },
              levels: { 6: { max: 2 } },
            },
          },
        ],
        weapon: [],
        attack: [],
        spell: [],
      },
      items: [],
    };
    const fighter12 = {
      id: "pc-ftr",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 12 } },
        attributes: {
          hp: { value: 132, max: 132 },
          ac: { normal: { total: 29 }, touch: { total: 14 }, flatFooted: { total: 27 } },
          savingThrows: { fort: { total: 13 }, ref: { total: 8 }, will: { total: 7 } },
          bab: { total: 12 },
          init: { total: 5 },
        },
        abilities: { str: { mod: 6 }, dex: { mod: 2 } },
        skills: { per: { mod: 12 }, sen: { mod: 4 }, ste: { mod: 0 } },
      },
      items: [
        {
          id: "w-gs",
          name: "+3 Greatsword",
          type: "weapon",
          system: {
            enh: 3,
            held: "2h",
            attackBonus: 21,
            actions: [{ damage: { parts: [["2d6 + 15", "slashing"]] }, ability: { critRange: 19, critMult: 2 } }],
          },
        },
      ],
    };

    const wizProfile = actorToPartyMemberInput(wizard12);
    const ftrProfile = actorToPartyMemberInput(fighter12);
    expect(wizProfile.primarySpellDc).toBe(22); // 10 + 6 + 6 via v14 itemTypes.spellcasting!
    expect(wizProfile.casterLevel).toBe(12);
    expect(ftrProfile.dpr).toBeGreaterThan(wizProfile.dpr * 5);
    expect(wizProfile.dpr).toBeLessThan(10);

    // Monster UMR & specialAbilities extraction
    const dreadTroll = {
      id: "npc-dread",
      name: "Dread Troll",
      type: "npc",
      system: {
        details: { cr: { total: 10 } },
        attributes: {
          hd: { total: 12 },
          hp: { value: 140, max: 140 },
          ac: { normal: { total: 24 }, touch: { total: 12 }, flatFooted: { total: 22 } },
          savingThrows: { fort: { total: 13 }, ref: { total: 7 }, will: { total: 8 } },
          bab: { total: 12 },
          init: { total: 3 },
        },
        abilities: { str: { mod: 7 }, dex: { mod: 2 }, cha: { mod: 4 } },
        traits: { regen: "5 (fire or acid)" },
      },
      items: [
        {
          id: "f-fp",
          name: "Frightful Presence",
          type: "feat",
          system: { actions: [{ save: { type: "will", dc: 21 } }] },
        },
        {
          id: "f-ed",
          name: "Energy Drain",
          type: "feat",
          system: {},
        },
      ],
    };
    const mon = tokenToEncounterMonsterProfile({ id: "tok-dread" }, dreadTroll);
    expect(mon.hd).toBe(12);
    expect(mon.hasRegeneration).toEqual({ amount: 5, suppressedBy: ["acid", "fire"] });
    expect(mon.hasFrightfulPresence).toBe(true);
    expect(mon.hasEnergyDrain).toBe(true);
    expect(mon.specialAbilities?.some((ab) => ab.name === "Frightful Presence" && ab.dc === 21 && ab.save === "will")).toBe(true);

    // Live encounter report surfaces both weak-save & UMR warnings
    const report = evaluateEncounterBalance([ftrProfile, wizProfile], [mon], { trials: 40, seed: 11, includeTweakSuggestions: false });
    expect(report.weakSaveVulnerabilities.length).toBeGreaterThan(0);
    expect(report.threatWarnings.some((w) => w.vector === "regeneration")).toBe(true);
    expect(report.threatWarnings.some((w) => w.vector === "energy-drain")).toBe(true);
  });
});

describe("Wave 13.3 — Companions, Familiars, Eidolons & Leadership RAW", () => {
  it("enforces Sylvan Sorcerer lvl-3 (min 1), archetype companion detection, and Boon Companion feat gate", () => {
    const sylvan1 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "sylvan_sorcerer", level: 1 }],
      totalCharacterLevel: 1,
    });
    expect(sylvan1.effectiveDruidLevel).toBe(1);

    const sylvan8 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "sylvan_sorcerer", level: 8 }],
      totalCharacterLevel: 8,
    });
    expect(sylvan8.effectiveDruidLevel).toBe(5);

    // Live Foundry archetype detection (Sacred Huntsmaster Inquisitor 6)
    const shSnap = makeBaseSnapshot({
      totalCharacterLevel: 6,
      classes: [{ slug: "inquisitor", name: "Inquisitor", level: 6 }],
      feats: ["Sacred Huntsmaster"],
    });
    expect(detectRecommendedSubsystemTabs(shSnap)).toContain("companions");
    const shCtx = prepareSubsystemsHubContext(shSnap, createSubsystemsHubState(shSnap), { authorized: true });
    expect(shCtx.companions?.animalCompanion.effectiveDruidLevel).toBe(6);

    // Cleric Animal Domain L6 -> EDL 3; without Boon Companion feat cannot toggle +4
    const clericSnap = makeBaseSnapshot({
      totalCharacterLevel: 6,
      classes: [{ slug: "cleric", name: "Cleric", level: 6 }],
      feats: ["Animal Domain"],
    });
    const clericState = createSubsystemsHubState(clericSnap);
    const clericCtx = prepareSubsystemsHubContext(clericSnap, clericState, { authorized: true });
    expect(clericCtx.companions?.animalCompanion.effectiveDruidLevel).toBe(3);
    const denied = dispatchSubsystemsHubAction(
      clericState,
      { type: "updateCompanionConfig", hasBoonCompanionOverride: true },
      clericSnap,
    );
    expect(denied.ok).toBe(false);
    expect(denied.error).toBe("boon_companion_requires_feat");
  });

  it("enforces Familiar base saves, per-skill ranks, species stats, and feature-gated FAMILIAR_CLASSES", () => {
    // Plain Sorcerer / Magus / Bloodrager / Arcanist without bloodline/arcana/exploit gets NO familiar!
    for (const cls of ["sorcerer", "magus", "bloodrager", "arcanist"]) {
      const noFeat = computeFamiliarProfile({
        masterClassLevels: [{ classSlug: cls, level: 8 }],
        masterMaxHp: 60,
        masterBab: 4,
        masterSaves: { fort: 2, ref: 2, will: 6 },
      });
      expect(noFeat.hasFamiliar, `${cls} without feature must not gain familiar`).toBe(false);
      expect(noFeat.warnings).toContain(`familiar_class_requires_feature:${cls}`);
    }

    // Magus with Familiar Arcana + Greensting Scorpion species: uses BASE saves & per-skill ranks!
    const magusFam = computeFamiliarProfile({
      masterClassLevels: [{ classSlug: "magus", level: 8 }],
      masterMaxHp: 68,
      masterBab: 6,
      masterBaseSaves: { fort: 6, ref: 2, will: 6 },
      masterSaves: { fort: 14, ref: 10, will: 14 }, // Cloak + stats ignored!
      species: "greensting_scorpion",
      masterSkillRanksBySkill: { per: 8, arc: 5 },
      grantedFeatureTokens: ["Familiar Arcana"],
    });
    expect(magusFam.hasFamiliar).toBe(true);
    expect(magusFam.species).toBe("greensting_scorpion");
    expect(magusFam.masterBonusLabel).toBe(FAMILIAR_SPECIES_STATS.greensting_scorpion.masterBonusLabel);
    // Greensting Scorpion base saves (2/0/0) vs Master base saves (6/2/6) => 6/2/6 (NOT 14/10/14!)
    expect(magusFam.saves).toEqual({ fort: 6, ref: 2, will: 6 });
    expect(magusFam.effectiveSkillRanksBySkill).toEqual({ clm: 1, per: 8, ste: 1, arc: 5 });

    // Live Foundry snapshot extracts baseSaves & skillRanksBySkill instead of total saves / combined ranks
    const foundryWiz = {
      id: "wiz-live",
      name: "Live Wiz",
      type: "character",
      system: {
        details: { level: { value: 6 }, skillRanks: { value: 42 } },
        attributes: {
          hp: { value: 36, max: 36 },
          bab: { total: 3 },
          savingThrows: {
            fort: { base: 2, total: 9 },
            ref: { base: 2, total: 8 },
            will: { base: 5, total: 12 },
          },
        },
        abilities: { str: { total: 10 }, dex: { total: 14 }, con: { total: 14 }, int: { total: 18 }, wis: { total: 12 }, cha: { total: 10 } },
        skills: { per: { rank: 6 }, ste: { rank: 2 } },
      },
      items: [{ id: "c1", type: "class", name: "Wizard", system: { tag: "wizard", level: 6 } }],
      effects: [],
    };
    const snap = extractSubsystemsHubActorSnapshot(foundryWiz);
    expect(snap.baseSaves).toEqual({ fort: 2, ref: 2, will: 5 });
    expect(snap.skillRanksBySkill).toEqual({ per: 6, ste: 2 });
  });

  it("evaluates Eidolon, Master Summoner, shared slots, KO banishment, size gates, Protection from Evil, and Synthesist BAB/saves", () => {
    // Master Summoner L10 -> Lesser Eidolon effLvl 5, max 4 natural attacks, 1 SLA allowed (2 rejected)
    const msOk = evaluateEidolonProfile({
      summonerLevel: 10,
      isMasterSummoner: true,
      baseForm: "quadruped",
      activeSlaSummons: 1,
      naturalAttackCount: 4,
      evolutionPointsSpent: 8,
    });
    expect(msOk.effectiveEidolonLevel).toBe(5);
    expect(msOk.legal).toBe(true);

    const msTooManySla = evaluateEidolonProfile({
      summonerLevel: 10,
      isMasterSummoner: true,
      activeSlaSummons: 2,
    });
    expect(msTooManySla.legal).toBe(false);
    expect(msTooManySla.violations).toContain("master_summoner_sla_cap_exceeded:2>1");

    // Standard Summoner cannot run Eidolon + SLA, cannot share belt slot, and KO banishes Eidolon
    const stdIllegal = evaluateEidolonProfile({
      summonerLevel: 8,
      activeSlaSummons: 1,
      summonerCurrentHp: 0,
      summonerEquippedSlots: ["belt"],
      eidolonEquippedSlots: ["belt"],
      hasHugeEvolution: true,
    });
    expect(stdIllegal.legal).toBe(false);
    expect(stdIllegal.banishedBySummonerKo).toBe(true);
    expect(stdIllegal.eidolonActive).toBe(false);
    expect(stdIllegal.sharedSlotConflicts).toEqual(["belt"]);
    expect(stdIllegal.violations).toContain("eidolon_huge_requires_large_evolution");

    // Protection from Evil bypass for Eidolon vs evil summon
    expect(canEidolonOrSummonAttackWardedTarget({ isEidolon: true, targetHasProtectionFromEvil: true })).toBe(true);
    expect(canEidolonOrSummonAttackWardedTarget({ isEidolon: false, targetHasProtectionFromEvil: true, isEvilSummon: true, beatSpellResistance: false })).toBe(false);

    // Synthesist UM p. 80 BAB & save override
    const synth = evaluateSynthesistFusedState({
      summonerAbilities: { str: 8, dex: 10, con: 10, int: 14, wis: 12, cha: 18 },
      eidolonAbilities: { str: 20, dex: 14, con: 16, int: 7, wis: 10, cha: 11 },
      summonerMaxHp: 50,
      eidolonMaxHp: 60,
      summonerBab: 6,
      eidolonBab: 8,
      summonerBaseSaves: { fort: 2, ref: 2, will: 6 },
      wearsPhysicalArmorWhileFused: false,
    });
    expect(synth.fusedBab).toBe(8);
    expect(synth.fusedSaves).toEqual({ fort: 5, ref: 4, will: 7 });
  });
});

describe("Wave 13.4 — Mythic Surge/Hard to Kill/Amazing Initiative & Timeworn/Cybertech/Writeback", () => {
  it("computes Hard to Kill (-2*Con), Amazing Initiative (no spells), and Mythic pipeline modifiers", () => {
    expect(getDeathThresholdHp(14, 0)).toBe(-14);
    expect(getDeathThresholdHp(14, 1)).toBe(-28);

    const htk = evaluateHardToKill({ conScore: 14, currentHp: -20, mythicTier: 1 });
    expect(htk.active).toBe(true);
    expect(htk.autoStabilizes).toBe(true);
    expect(htk.isDead).toBe(false);
    expect(htk.deathThresholdHp).toBe(-28);

    const aiSpellBlocked = evaluateAmazingInitiative({
      mythicTier: 2,
      mythicPowerRemaining: 5,
      spendForExtraStandardAction: true,
      intendedActionIsSpell: true,
    });
    expect(aiSpellBlocked.extraStandardActionGranted).toBe(false);
    expect(aiSpellBlocked.blockedReason).toBe("amazing_initiative_forbids_spellcasting");

    const aiOk = evaluateAmazingInitiative({
      mythicTier: 4,
      mythicPowerRemaining: 5,
      spendForExtraStandardAction: true,
      intendedActionIsSpell: false,
    });
    expect(aiOk.extraStandardActionGranted).toBe(true);
    expect(aiOk.initiativeBonus).toBe(4);
    expect(aiOk.mythicPowerRemainingAfter).toBe(4);

    const mods = computeMythicPipelineModifiers({
      path: "champion",
      tier: 4,
      abilityPicks: ["str", "str"],
    });
    expect(mods.ok).toBe(true);
    if (mods.ok) {
      expect(mods.bonusHp).toBe(20);
      expect(mods.initiativeBonus).toBe(4);
      expect(mods.abilityIncreaseCount).toBe(2);
      expect(mods.abilityBonuses.str).toBe(4);
      expect(mods.deathThresholdMultiplier).toBe(2);
    }
    expect(
      computeMythicPipelineModifiers({ path: "champion", tier: 2, abilityPicks: ["str", "con"] }).ok,
    ).toBe(false);
  });

  it("enforces Timeworn live glitch roll, persistent jam/destroy lockout, Cybertech max(Con, Int) + slot conflicts, and multi-device Foundry writeback", async () => {
    // Cybertech: max(Con 16, Int 10) = 16; duplicate body-slot rejected!
    const okLoad = computeCybertechImplantationLoad(
      10,
      [
        { name: "Dermal Plating", implantPoints: 8, slot: "body" },
        { name: "Cyberarm", implantPoints: 8, slot: "arm" },
      ],
      16,
    );
    expect(okLoad.ok).toBe(true);
    expect(okLoad.maxImplantationPoints).toBe(16);

    const slotConflict = computeCybertechImplantationLoad(
      16,
      [
        { name: "Cyberarm L", implantPoints: 4, slot: "arm" },
        { name: "Cyberarm R", implantPoints: 4, slot: "Arm" },
      ],
      16,
    );
    expect(slotConflict.ok).toBe(false);
    expect(slotConflict.slotConflicts).toEqual(["arm"]);

    // Persistent jammed & destroyed lockout in evaluateTechChargeUsage
    expect(
      evaluateTechChargeUsage({ capacity: 10, chargesRemaining: 5, cost: 1, isTimeworn: true, jammed: true }).ok,
    ).toBe(false);
    expect(
      evaluateTechChargeUsage({ capacity: 10, chargesRemaining: 5, cost: 1, isTimeworn: true, destroyed: true }).ok,
    ).toBe(false);

    // Live Foundry multi-device tracking + timeworn auto-roll jam + item.update writeback
    const itemUpdates: Array<{ id: string; payload: Record<string, unknown> }> = [];
    const deviceA = {
      id: "dev-laser",
      name: "Timeworn Laser Pistol",
      type: "weapon",
      system: { isTech: true, isTimeworn: true, uses: { max: 10, value: 10 } },
      async update(payload: Record<string, unknown>) {
        itemUpdates.push({ id: "dev-laser", payload });
        this.system.uses.value = Number(payload["system.uses.value"] ?? this.system.uses.value);
      },
    };
    const deviceB = {
      id: "dev-stun",
      name: "Stun Baton",
      type: "weapon",
      system: { isTech: true, isTimeworn: false, uses: { max: 20, value: 20 } },
      async update(payload: Record<string, unknown>) {
        itemUpdates.push({ id: "dev-stun", payload });
        this.system.uses.value = Number(payload["system.uses.value"] ?? this.system.uses.value);
      },
    };
    const flags: Record<string, Record<string, unknown>> = {};
    const mockActor = {
      id: "pc-tech",
      uuid: "Actor.pc-tech",
      name: "Numerian",
      type: "character",
      isOwner: true,
      flags,
      system: {
        details: { level: { value: 6 } },
        attributes: {
          hp: { value: 50, max: 50 },
          bab: { total: 4 },
          savingThrows: { fort: { base: 5, total: 7 }, ref: { base: 5, total: 7 }, will: { base: 2, total: 3 } },
        },
        abilities: { str: { total: 12 }, dex: { total: 14 }, con: { total: 16 }, int: { total: 12 }, wis: { total: 10 }, cha: { total: 10 } },
      },
      items: [deviceA, deviceB],
      effects: [],
      getFlag(s: string, k: string) {
        return flags[s]?.[k];
      },
      async setFlag(s: string, k: string, v: unknown) {
        flags[s] ??= {};
        flags[s][k] = structuredClone(v);
      },
    };
    const runtime = {
      game: { user: { id: "u1", isGM: false }, users: [], actors: [] },
      ChatMessage: { create: vi.fn(async (p: unknown) => p) },
      ui: { notifications: { warn: vi.fn() } },
    };

    const app = new AltSubsystemsHubAppPF({ actor: mockActor, runtime });
    // Fire deviceB (Stun Baton) -> writes back 19 to deviceB without touching deviceA!
    const fireB = await app.dispatchAction("techUseCharge", {}, { dataset: { deviceId: "dev-stun", cost: "1" } });
    expect(fireB?.ok).toBe(true);
    expect(deviceB.system.uses.value).toBe(19);
    expect(deviceA.system.uses.value).toBe(10);

    // Fire deviceA (Timeworn) with forced jam glitch (roll 1, outcome 50) -> persists jammed & blocks next shot!
    const jamA = await app.dispatchAction({
      type: "techUseCharge",
      deviceId: "dev-laser",
      cost: 1,
      glitchRoll: 1,
      glitchOutcomeRoll: 50,
    });
    expect(jamA?.ok).toBe(true);
    expect(deviceA.system.uses.value).toBe(9);
    const blockedA = await app.dispatchAction({ type: "techUseCharge", deviceId: "dev-laser", cost: 1 });
    expect(blockedA?.ok).toBe(false);
    expect(blockedA?.error).toMatch(/jammed/i);

    // Live Mythic configure + Surge chat card wired in DEFAULT_OPTIONS.actions
    expect(AltSubsystemsHubAppPF.DEFAULT_OPTIONS.actions).toHaveProperty("mythicConfigure");
    expect(AltSubsystemsHubAppPF.DEFAULT_OPTIONS.actions).toHaveProperty("mythicRollSurge");
    expect(AltSubsystemsHubAppPF.DEFAULT_OPTIONS.actions).toHaveProperty("mythicAmazingInitiative");
    const cfg = await app.dispatchAction({ type: "mythicConfigure", path: "champion", tier: 2 });
    expect(cfg?.ok).toBe(true);
    const surge = await app.dispatchAction({ type: "mythicRollSurge", rolledValue: 5 });
    expect(surge?.ok).toBe(true);
    expect(runtime.ChatMessage.create).toHaveBeenCalledTimes(1);
  });
});

describe("Wave 13.5 — Bench-Pressing Fort/Ref/Will Spell DC Bands", () => {
  it("grades spell_dc against Fort, Ref, and Will empirical Bestiary bands separately", () => {
    // CR 10 targets: spell_dc_vs_will [20, 24, 28], spell_dc_vs_ref [20, 24, 28], spell_dc_vs_fort [22, 26, 30]
    const dc24Will = evaluateCharacterBenchpressing({
      name: "Controller 10",
      level: 10,
      role: "controller",
      spellDcTargetSave: "will",
      stats: { spell_dc: 24 },
    });
    expect(dc24Will.grades.spell_dc?.grade).toBe("GREEN");
    expect(dc24Will.grades.spell_dc?.targets.green).toBe(24);

    // Same DC 24 against Fortitude (Green = 26) drops to ORANGE!
    const dc24Fort = evaluateCharacterBenchpressing({
      name: "Controller 10",
      level: 10,
      role: "controller",
      spellDcTargetSave: "fort",
      stats: { spell_dc: 24 },
    });
    expect(dc24Fort.grades.spell_dc?.grade).toBe("ORANGE");
    expect(dc24Fort.grades.spell_dc?.targets.green).toBe(26);
    expect(dc24Fort.grades.spell_dc?.note).toContain("Fortitude");

    // CR 15 Reflex vs Will: Will Green=29, Ref Green=28, Fort Green=32 -> DC 28 is GREEN vs Ref, ORANGE vs Will, ORANGE vs Fort
    const dc28Ref = evaluateCharacterBenchpressing({
      name: "Evoker 15",
      level: 15,
      role: "controller",
      spellDcTargetSave: "ref",
      stats: { spell_dc: 28 },
    });
    expect(dc28Ref.grades.spell_dc?.grade).toBe("GREEN");
    expect(dc28Ref.grades.spell_dc?.targets.green).toBe(28);
    expect(dc28Ref.grades.spell_dc?.note).toContain("Reflex");
  });

  it("wires live edv, missChancePct, sustainablePeakRoundsPerDay, and fixes Alchemist isTouchAttacker in AltInspectorAppPF", async () => {
    const prevFoundry = (globalThis as Record<string, unknown>).foundry;
    const prevGame = (globalThis as Record<string, unknown>).game;
    try {
      class FakeAppV2 {
        options: Record<string, unknown>;
        constructor(options: Record<string, unknown> = {}) {
          this.options = options;
        }
        render() {
          return this;
        }
        close() {
          return this;
        }
      }
      (globalThis as Record<string, unknown>).foundry = {
        applications: {
          api: {
            ApplicationV2: FakeAppV2,
            HandlebarsApplicationMixin: (Base: typeof FakeAppV2) => class extends Base {},
          },
        },
        utils: {
          getProperty: (obj: Record<string, unknown>, key: string) =>
            key.split(".").reduce<unknown>((acc, p) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[p] : undefined), obj),
        },
      };
      (globalThis as Record<string, unknown>).game = {
        user: { isGM: true, targets: new Set() },
        settings: { get: () => "paizo_1pp" },
      };

      // @ts-expect-error .mjs live bridge has no sibling .d.mts
      const mod = await import("../../module/applications/actor/alt-next-apps.mjs");
      const AltInspectorAppPF = mod.AltInspectorAppPF as {
        new (actor: Record<string, unknown>, options?: Record<string, unknown>): {
          _prepareContext: () => Promise<Record<string, unknown>>;
        };
      };

      // 1. Vivisectionist melee Alchemist -> NOT a touch attacker, EDV graded!
      const viviActor = {
        id: "vivi-1",
        name: "Hyde",
        type: "character",
        system: {
          details: { level: { value: 10 }, alignment: "cn" },
          attributes: {
            bab: { total: 7 },
            hp: { value: 90, max: 90 },
            ac: { normal: { total: 26 }, touch: { total: 13 }, flatFooted: { total: 24 } },
            savingThrows: { fort: { total: 11 }, ref: { total: 10 }, will: { total: 6 } },
            init: { total: 4 },
          },
          abilities: {
            str: { total: 22, mod: 6 },
            dex: { total: 14, mod: 2 },
            con: { total: 16, mod: 3 },
            int: { total: 14, mod: 2 },
            wis: { total: 10, mod: 0 },
            cha: { total: 8, mod: -1 },
          },
        },
        items: [
          { id: "c1", type: "class", name: "Alchemist", system: { tag: "alchemist", level: 10 } },
          { id: "f1", type: "feat", name: "Vivisectionist", system: {} },
          {
            id: "w1",
            type: "weapon",
            name: "+2 Greatsword",
            system: {
              equipped: true,
              enh: 2,
              held: "2h",
              actions: [{ name: "Attack", damage: { parts: [["2d6", "slashing"]] }, ability: { attack: "str", damage: "str", damageMult: 1.5 } }],
            },
          },
        ],
        effects: [],
        getFlag: () => undefined,
      };

      const viviCtx = await new AltInspectorAppPF(viviActor, { role: "melee-martial" })._prepareContext();
      const viviRows = viviCtx.metricRows as Array<{ metric: string; rawValue: number; note: string | null }>;
      const viviAtk = viviRows.find((r) => r.metric === "attack_bonus");
      const viviEdv = viviRows.find((r) => r.metric === "edv");
      expect(viviEdv).toBeDefined();
      expect(viviEdv!.rawValue).toBeGreaterThan(10);
      expect(viviAtk?.note ?? "").not.toContain("Monster Touch AC");

      // 2. Bomber Alchemist with 4 Bombs/day + Displacement buff -> touch attacker, attrition warning, concealment AC credit
      const bomberActor = {
        ...viviActor,
        id: "bomber-1",
        name: "Spark",
        items: [
          { id: "c1", type: "class", name: "Alchemist", system: { tag: "alchemist", level: 10 } },
          { id: "f-bomb", type: "feat", name: "Bombs", system: { uses: { max: 4, value: 4 } } },
          { id: "b-disp", type: "buff", name: "Displacement", system: { active: true } },
        ],
      };
      const bomberCtx = await new AltInspectorAppPF(bomberActor, { role: "ranged-martial" })._prepareContext();
      const bomberRows = bomberCtx.metricRows as Array<{ metric: string; rawValue: number; effectiveValue: number; note: string | null }>;
      const bomberAtk = bomberRows.find((r) => r.metric === "attack_bonus");
      const bomberAc = bomberRows.find((r) => r.metric === "ac");
      expect(bomberAtk?.note ?? "").toContain("Monster Touch AC");
      expect(bomberAc!.effectiveValue).toBe(bomberAc!.rawValue + 7);
      expect(String(bomberCtx.attritionWarning ?? "")).toContain("FIFTEEN_MINUTE_NOVA");
    }
    finally {
      (globalThis as Record<string, unknown>).foundry = prevFoundry;
      (globalThis as Record<string, unknown>).game = prevGame;
    }
  });
});
