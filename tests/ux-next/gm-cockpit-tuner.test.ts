import fs from "node:fs";
import path from "node:path";
import { transform as lightningTransform } from "lightningcss";
import { describe, expect, it, vi } from "vitest";

import type { RollContext } from "../../module/engine/types";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import {
  applyEncounterTweak,
  computeGini,
  d20SrBypassProb,
  evaluateEncounterBalance,
  type EncounterMonsterProfile,
  type PartyMemberProfile,
} from "../../module/combat-next/encounter-tuner";
import {
  NPC_COMPACT_SHEET_CONFIG,
  NPC_COMPACT_TEMPLATE,
  createNpcCompactActionHandlers,
  prepareNpcCompactContext,
  type NpcCompactActorInput,
} from "../../module/ux-next/sheets/npc-compact-sheet";
import {
  PARTY_MONITOR_APP_CONFIG,
  PARTY_MONITOR_TEMPLATE,
  createPartyMonitorActionHandlers,
  createPartySequenceRng,
  preparePartyMonitorContext,
  runSecretGroupRoll,
  type PartyMonitorMemberInput,
} from "../../module/ux-next/apps/party-monitor";

/* -------------------------------------------------------------------------- */
/*  Shared Fixtures                                                           */
/* -------------------------------------------------------------------------- */

function makeAdultRedDragonNpc(): NpcCompactActorInput {
  return {
    id: "npc-adult-red-dragon",
    name: "Adult Red Dragon",
    img: "icons/creatures/reptiles/dragon-horned-blue.webp",
    cr: 12,
    alignment: "CE",
    size: "huge",
    creatureType: "Dragon",
    subtypes: ["Fire"],
    hp: { current: 212, max: 212 },
    ac: { normal: 29, touch: 8, flatFooted: 29 },
    cmd: 40,
    cmb: 30,
    saves: { fort: 15, ref: 10, will: 14 },
    init: 4,
    perception: 24,
    senses: ["Blindsense 60 ft.", "Darkvision 120 ft.", "Smoke Vision"],
    speeds: { land: 40, fly: 200, flyManeuverability: "poor" },
    spaceFt: 15,
    reachFt: 10,
    bab: 17,
    abilities: { str: 31, dex: 10, con: 21, int: 16, wis: 17, cha: 16 },
    sr: 23,
    dr: [{ value: 5, bypass: "magic" }],
    immunities: ["fire", "paralysis", "sleep"],
    vulnerabilities: ["cold"],
    items: [
      {
        id: "atk-bite",
        name: "Bite",
        type: "attack",
        subType: "natural",
        enabled: true,
        damageDice: "2d8",
        damageTypes: ["bludgeoning", "piercing", "slashing"],
        naturalPrimary: true,
        naturalCount: 1,
      },
      {
        id: "atk-claws",
        name: "2 Claws",
        type: "attack",
        subType: "natural",
        enabled: true,
        damageDice: "2d6",
        damageTypes: ["slashing"],
        naturalPrimary: true,
        naturalCount: 2,
      },
      {
        id: "atk-wings",
        name: "2 Wings",
        type: "attack",
        subType: "natural",
        enabled: true,
        damageDice: "1d8",
        damageTypes: ["bludgeoning"],
        naturalPrimary: false,
        naturalCount: 2,
      },
      {
        id: "atk-tail",
        name: "Tail Slap",
        type: "attack",
        subType: "natural",
        enabled: true,
        damageDice: "2d6",
        damageTypes: ["bludgeoning"],
        naturalPrimary: false,
        naturalCount: 1,
      },
    ],
    casterLevel: 7,
    concentration: 10,
    spells: [
      {
        id: "sla-detect-magic",
        name: "Detect Magic",
        kind: "sla",
        frequency: "At Will",
      },
      {
        id: "sla-pyrotechnics",
        name: "Pyrotechnics",
        kind: "sla",
        usesRemaining: 1,
        usesMax: 1,
        saveDc: 15,
        saveType: "will",
      },
      {
        id: "sp-fireball",
        name: "Fireball",
        kind: "spell",
        level: 3,
        usesRemaining: 4,
        usesMax: 5,
        saveDc: 16,
        saveType: "ref",
      },
      {
        id: "sp-haste",
        name: "Haste",
        kind: "spell",
        level: 3,
        usesRemaining: 4,
        usesMax: 5,
      },
      {
        id: "sp-shield",
        name: "Shield",
        kind: "spell",
        level: 1,
        usesRemaining: 0,
        usesMax: 7,
      },
    ],
    specialAbilities: [
      {
        id: "ab-breath",
        name: "Breath Weapon",
        category: "su",
        summary: "50-ft. cone of fire, usable every 1d4 rounds.",
        damageFormula: "12d10 fire",
        saveType: "ref",
        saveDc: 23,
      },
      {
        id: "ab-frightful",
        name: "Frightful Presence",
        category: "ex",
        summary: "180-ft. aura; creatures with <=17 HD become shaken or panicked on a failed Will save.",
        saveType: "will",
        saveDc: 21,
      },
      {
        id: "ab-smoke-vision",
        name: "Smoke Vision",
        category: "ex",
        summary: "Sees cleanly through smoke and fog without concealment penalties.",
        actionable: false,
      },
    ],
    tactics: {
      beforeCombat: "Casts Shield and Haste before swooping into the cavern.",
      duringCombat: "Opens with Breath Weapon from altitude, then full-attacks isolated spellcasters.",
      morale: "Retreats to its volcanic shaft if reduced below 45 HP.",
    },
    skills: [
      { name: "Perception", bonus: 24 },
      { name: "Fly", bonus: 14 },
      { name: "Intimidate", bonus: 23 },
    ],
    feats: ["Improved Initiative", "Power Attack", "Vital Strike"],
    languages: ["Common", "Draconic", "Ignan"],
    bio: "Ancient tyrant of the cinder spire.",
  };
}

function makeOgreCr3Npc(): NpcCompactActorInput {
  return {
    id: "npc-ogre-cr3",
    name: "Ogre",
    cr: 3,
    alignment: "CE",
    size: "lg",
    creatureType: "Humanoid",
    subtypes: ["Giant"],
    hp: { current: 30, max: 30 },
    ac: { normal: 17, touch: 8, flatFooted: 17 },
    cmd: 18,
    cmb: 9,
    saves: { fort: 6, ref: 0, will: 3 },
    init: -1,
    perception: 5,
    senses: ["Darkvision 60 ft.", "Low-light vision"],
    speeds: { land: 40 },
    spaceFt: 10,
    reachFt: 10,
    bab: 3,
    abilities: { str: 21, dex: 8, con: 15, int: 6, wis: 10, cha: 7 },
    sr: 0,
    dr: [],
    energyResistance: {},
    immunities: [],
    vulnerabilities: [],
    items: [
      {
        id: "wep-greatclub",
        name: "Greatclub",
        type: "weapon",
        equipped: true,
        weaponSubtype: "2h",
        held: "2h",
        damageDice: "2d8",
        damageTypes: ["bludgeoning"],
        critRange: 20,
        critMultiplier: 2,
      },
      {
        id: "wep-javelin",
        name: "Javelin",
        type: "weapon",
        equipped: true,
        weaponSubtype: "ranged",
        held: "ranged",
        damageDice: "1d8",
        damageTypes: ["piercing"],
        rangeIncrementFt: 30,
      },
    ],
    spells: [],
    specialAbilities: [],
  };
}

function makeStandardFourPcPartyMembers(): PartyMonitorMemberInput[] {
  return [
    {
      id: "pc-valeros",
      name: "Valeros",
      level: 8,
      role: "frontliner",
      hp: { current: 76, max: 76 },
      ac: 24,
      touchAc: 13,
      flatFootedAc: 22,
      saves: { fort: 10, ref: 6, will: 5 },
      skills: { perception: 10, senseMotive: 4, stealth: 2 },
      conditions: [],
      initiative: 3,
      dpr: 38,
      attackBonus: 15,
      attacksPerRound: 2,
      weaponEnhancement: 2,
      damageTypes: ["slashing"],
    },
    {
      id: "pc-merisiel",
      name: "Merisiel",
      level: 8,
      role: "flanker",
      hp: { current: 44, max: 62 },
      ac: 22,
      touchAc: 16,
      flatFootedAc: 17,
      saves: { fort: 6, ref: 12, will: 6 },
      skills: { perception: 15, senseMotive: 9, stealth: 17 },
      conditions: [{ id: "shaken", label: "Shaken" }],
      initiative: 7,
      dpr: 35,
      attackBonus: 13,
      attacksPerRound: 3,
      weaponEnhancement: 2,
      damageTypes: ["piercing"],
      evasion: true,
    },
    {
      id: "pc-kyra",
      name: "Kyra",
      level: 8,
      role: "support",
      hp: { current: 64, max: 64, temp: 8 },
      ac: 22,
      touchAc: 12,
      flatFootedAc: 21,
      saves: { fort: 9, ref: 5, will: 12 },
      skills: { perception: 11, senseMotive: 14, stealth: 1 },
      conditions: [],
      initiative: 1,
      dpr: 14,
      primarySpellDc: 18,
      primarySpellSave: "will",
      healingPerRound: 22,
      casterLevel: 8,
    },
    {
      id: "pc-ezren",
      name: "Ezren",
      level: 8,
      role: "controller",
      hp: { current: 12, max: 52 },
      ac: 18,
      touchAc: 14,
      flatFootedAc: 16,
      saves: { fort: 5, ref: 7, will: 11 },
      skills: { perception: 9, senseMotive: 6, stealth: 3 },
      conditions: ["prone", "blinded"],
      initiative: 5,
      dpr: 16,
      primarySpellDc: 20,
      primarySpellSave: "will",
      casterLevel: 8,
      spellPenetrationBonus: 2,
      bypassesSr: true,
      missChancePct: 20,
    },
  ];
}

function makeLevel8PartyProfiles(): PartyMemberProfile[] {
  return [
    {
      id: "pc-fighter",
      name: "Valeros",
      level: 8,
      role: "frontliner",
      hp: 76,
      ac: 23,
      touchAc: 13,
      flatFootedAc: 21,
      saves: { fort: 10, ref: 6, will: 5 },
      dpr: 36,
      attackBonus: 15,
      attacksPerRound: 2,
      perception: 10,
      initiative: 3,
      weaponEnhancement: 2,
      damageTypes: ["slashing"],
    },
    {
      id: "pc-rogue",
      name: "Merisiel",
      level: 8,
      role: "flanker",
      hp: 62,
      ac: 21,
      touchAc: 16,
      flatFootedAc: 16,
      saves: { fort: 6, ref: 12, will: 6 },
      dpr: 34,
      attackBonus: 13,
      attacksPerRound: 3,
      perception: 15,
      initiative: 7,
      weaponEnhancement: 2,
      damageTypes: ["piercing"],
      evasion: true,
    },
    {
      id: "pc-cleric",
      name: "Kyra",
      level: 8,
      role: "support",
      hp: 64,
      ac: 22,
      touchAc: 12,
      flatFootedAc: 21,
      saves: { fort: 9, ref: 5, will: 12 },
      dpr: 15,
      primarySpellDc: 18,
      primarySpellSave: "will",
      healingPerRound: 22,
      casterLevel: 8,
      perception: 11,
      initiative: 1,
    },
    {
      id: "pc-wizard",
      name: "Ezren",
      level: 8,
      role: "controller",
      hp: 52,
      ac: 18,
      touchAc: 14,
      flatFootedAc: 16,
      saves: { fort: 5, ref: 7, will: 11 },
      dpr: 14,
      primarySpellDc: 20,
      primarySpellSave: "will",
      casterLevel: 8,
      spellPenetrationBonus: 2,
      bypassesSr: true,
      perception: 9,
      initiative: 5,
      missChancePct: 20,
    },
  ];
}

/* -------------------------------------------------------------------------- */
/*  1. Compact Single-Screen NPC Sheet Tests                                  */
/* -------------------------------------------------------------------------- */

describe("Phase 3-3: Compact Single-Screen NPC Sheet", () => {
  it("builds a complete 1-screen statblock for a CR 12 Adult Red Dragon with DR/SR/Strikes/Spells and collapsed disclosures", () => {
    const ctx = prepareNpcCompactContext({ actor: makeAdultRedDragonNpc() });

    expect(ctx.sheetWidthPx).toBe(620);
    expect(ctx.name).toBe("Adult Red Dragon");
    expect(ctx.crLabel).toBe("CR 12");
    expect(ctx.xpLabel).toBe("XP 19,200");
    expect(ctx.traitsSubtitle).toBe("CE Huge Dragon (Fire)");

    // Sticky Defense Bar totals
    expect(ctx.hp).toMatchObject({ current: 212, max: 212, pct: 100, status: "healthy", hasTemp: false });
    expect(ctx.defenses.ac).toBe(29);
    expect(ctx.defenses.touch).toBe(8);
    expect(ctx.defenses.flatFooted).toBe(29);
    expect(ctx.defenses.cmd).toBe(40);
    expect(ctx.defenses.saves.map((s) => `${s.label} ${s.formatted}`)).toEqual([
      "Fort +15",
      "Ref +10",
      "Will +14",
    ]);

    // Non-zero DR / SR / Immunities / Vulnerabilities pills present
    expect(ctx.hasDefensePills).toBe(true);
    expect(ctx.defensePills).toEqual([
      { kind: "dr", label: "DR", value: "5/magic" },
      { kind: "sr", label: "SR", value: "23" },
      { kind: "immune", label: "Immune", value: "Fire, Paralysis, Sleep" },
      { kind: "weak", label: "Weak", value: "Cold" },
    ]);

    // Unified Strikes synthesized via buildUnifiedStrikes (4 natural attacks, no empty ranged group)
    expect(ctx.hasStrikes).toBe(true);
    expect(ctx.hasMeleeStrikes).toBe(true);
    expect(ctx.hasRangedStrikes).toBe(false);
    expect(ctx.meleeStrikes.map((s) => s.label)).toEqual([
      "Bite",
      "2 Claws",
      "2 Wings",
      "Tail Slap",
    ]);
    // Primary Bite: BAB 17 + Str +10 - 2 Huge = +25
    expect(ctx.meleeStrikes[0]!.chips[0]!.label).toBe("+25");
    // Secondary Wings: BAB 17 + Str +10 - 2 Huge - 5 secondary = +20
    expect(ctx.meleeStrikes[2]!.chips[0]!.label).toBe("+20");

    // 1-click Spells & SLAs with remaining uses and DCs
    expect(ctx.hasSpellsSection).toBe(true);
    expect(ctx.spellsMetaLine).toBe("CL 7 · Conc +10");
    expect(ctx.hasSlas).toBe(true);
    expect(ctx.slas.map((s) => ({ name: s.name, uses: s.usesLabel, dc: s.dcLabel }))).toEqual([
      { name: "Detect Magic", uses: "At Will", dc: null },
      { name: "Pyrotechnics", uses: "1/1", dc: "DC 15 Will" },
    ]);
    expect(ctx.hasSpells).toBe(true);
    expect(ctx.spellGroups.map((g) => g.heading)).toEqual(["3rd", "1st"]);
    expect(ctx.spellGroups[0]!.entries[0]).toMatchObject({
      name: "Fireball",
      dcLabel: "DC 16 Ref",
      usesLabel: "4/5",
      depleted: false,
    });
    expect(ctx.spellGroups[1]!.entries[0]).toMatchObject({
      name: "Shield",
      usesLabel: "0/7",
      depleted: true,
    });

    // Progressive Disclosure: Universal Monster Rules, Tactics, and Bio default collapsed
    expect(ctx.hasSpecialAbilities).toBe(true);
    expect(ctx.specialAbilitiesDefaultOpen).toBe(false);
    expect(ctx.specialAbilities[0]).toMatchObject({
      name: "Breath Weapon",
      tagLabel: "Su",
      metaLabel: "12d10 fire · DC 23 Ref",
      actionable: true,
    });
    expect(ctx.specialAbilities[2]).toMatchObject({
      name: "Smoke Vision",
      actionable: false,
    });
    expect(ctx.hasTacticsOrStats).toBe(true);
    expect(ctx.tacticsDefaultOpen).toBe(false);
    expect(ctx.hasBio).toBe(true);
    expect(ctx.bioDefaultOpen).toBe(false);
  });

  it("omits empty Spells, DR, SR, ER, Special Abilities, and Bio sections cleanly for a CR 3 Ogre", () => {
    const ctx = prepareNpcCompactContext({ actor: makeOgreCr3Npc() });

    expect(ctx.name).toBe("Ogre");
    expect(ctx.crLabel).toBe("CR 3");
    expect(ctx.xpLabel).toBe("XP 800");
    expect(ctx.traitsSubtitle).toBe("CE Large Humanoid (Giant)");

    // Zero DR/SR/ER/Immunities -> pill bar completely omitted
    expect(ctx.hasDefensePills).toBe(false);
    expect(ctx.defensePills).toHaveLength(0);

    // Non-caster -> entire Spells & SLAs section omitted
    expect(ctx.hasSpellsSection).toBe(false);
    expect(ctx.hasSpells).toBe(false);
    expect(ctx.hasSlas).toBe(false);
    expect(ctx.spellsMetaLine).toBeNull();

    // Empty Special Abilities and Bio omitted cleanly
    expect(ctx.hasSpecialAbilities).toBe(false);
    expect(ctx.hasBio).toBe(false);

    // Both Melee (Greatclub) and Ranged (Javelin) synthesized cleanly via buildUnifiedStrikes
    expect(ctx.hasMeleeStrikes).toBe(true);
    expect(ctx.hasRangedStrikes).toBe(true);
    expect(ctx.meleeStrikes.map((s) => s.label)).toEqual(["Greatclub"]);
    expect(ctx.rangedStrikes.map((s) => s.label)).toEqual(["Javelin"]);
    // Greatclub: BAB 3 + Str +5 - 1 Large = +7
    expect(ctx.meleeStrikes[0]!.chips[0]!.label).toBe("+7");
    // Javelin: BAB 3 + Dex -1 - 1 Large = +1
    expect(ctx.rangedStrikes[0]!.chips[0]!.label).toBe("+1");
  });

  it("reads derived defenses directly from the 5-stage ActorPreparationPipeline and wires ApplicationV2 actions", () => {
    const pipeline = createActorPreparationPipeline();
    const emptyCtx: RollContext = { options: new Set(), values: new Map() };
    const prepared = pipeline.prepare({
      actorId: "npc-pipeline-fiend",
      rulesetVariant: "paizo_1pp",
      baseRollContext: emptyCtx,
      level: 8,
      bab: 8,
      baseSize: "lg",
      baseAbilities: { str: 20, dex: 14, con: 18, int: 12, wis: 14, cha: 16 },
      baseSaves: { fort: 6, ref: 6, will: 6 },
      rules: [
        {
          key: "ResistanceDR",
          kind: "dr",
          value: 10,
          bypass: { logic: "and", traits: ["coldIron", "good"] },
        },
        {
          key: "ResistanceDR",
          kind: "energy-resistance",
          value: 10,
          energyTypes: ["acid", "cold"],
        },
      ],
    });

    const ctx = prepareNpcCompactContext({
      actor: {
        id: "npc-pipeline-fiend",
        name: "Bearded Devil",
        cr: 5,
        hp: { current: 57, max: 57 },
        preparedState: prepared,
      },
    });

    expect(ctx.defenses.ac).toBe(prepared.stage4.derived.ac.normal);
    expect(ctx.defenses.cmd).toBe(prepared.stage4.derived.cmd.total);
    expect(ctx.hasDefensePills).toBe(true);
    expect(ctx.defensePills.some((p) => p.kind === "dr" && p.value === "10/cold iron and good")).toBe(true);
    expect(ctx.defensePills.some((p) => p.kind === "er" && p.value.includes("Acid 10"))).toBe(true);

    // ApplicationV2 action handler dispatch
    const onRollStrike = vi.fn();
    const onCastSpell = vi.fn();
    const onRollSave = vi.fn();
    const handlers = createNpcCompactActionHandlers({ onRollStrike, onCastSpell, onRollSave });
    handlers["roll-npc-strike"]!({ shiftKey: false }, { dataset: { strikeId: "atk-bite", attackIndex: "0" } });
    handlers["cast-npc-spell"]!({ shiftKey: true }, { dataset: { spellId: "sp-fireball", spellKind: "spell" } });
    handlers["roll-npc-save"]!({ shiftKey: false }, { dataset: { save: "will" } });

    expect(onRollStrike).toHaveBeenCalledWith({ strikeId: "atk-bite", attackIndex: 0, skipDialog: true });
    expect(onCastSpell).toHaveBeenCalledWith({ spellId: "sp-fireball", kind: "spell", skipDialog: false });
    expect(onRollSave).toHaveBeenCalledWith({ save: "will", skipDialog: true });
  });
});

/* -------------------------------------------------------------------------- */
/*  2. Party Monitor HUD & Secret Group Rolls Tests                           */
/* -------------------------------------------------------------------------- */

describe("Phase 3-3: GM Party Monitor HUD & Secret Group Rolls", () => {
  it("renders a scannable 4-PC HUD with condition chips ONLY where active and blocks non-GM viewers", () => {
    const members = makeStandardFourPcPartyMembers();
    const hud = preparePartyMonitorContext({ members, viewerIsGm: true });

    expect(hud.authorized).toBe(true);
    expect(hud.gmOnly).toBe(true);
    expect(hud.activeTab).toBe("party");
    expect(hud.isPartyTab).toBe(true);
    expect(hud.isTunerTab).toBe(false);
    expect(hud.hasEncounterTuner).toBe(false);
    expect(hud.partySize).toBe(4);
    expect(hud.original_book_verified).toBe(false);

    // Verify compact PC rows & conditional status chips
    const valeros = hud.rows[0]!;
    const merisiel = hud.rows[1]!;
    const kyra = hud.rows[2]!;
    const ezren = hud.rows[3]!;

    expect(valeros).toMatchObject({
      name: "Valeros",
      hpCurrent: 76,
      hpMax: 76,
      hpStatus: "healthy",
      ac: 24,
      touchAc: 13,
      flatFootedAc: 22,
      fortFormatted: "+10",
      refFormatted: "+6",
      willFormatted: "+5",
      perceptionFormatted: "+10",
      senseMotiveFormatted: "+4",
      hasConditions: false,
    });
    expect(merisiel.hasConditions).toBe(true);
    expect(merisiel.conditions.map((c) => c.label)).toEqual(["Shaken"]);
    expect(kyra.hasTempHp).toBe(true);
    expect(kyra.hpTemp).toBe(8);
    expect(ezren.hpStatus).toBe("critical");
    expect(ezren.conditions.map((c) => c.label)).toEqual(["Prone", "Blinded"]);

    // 4 primary 1-click Secret Group Roll triggers
    expect(hud.secretRollButtons.map((b) => b.key)).toEqual([
      "perception",
      "sense-motive",
      "stealth",
      "will",
    ]);

    // Non-GM viewers are strictly blocked from seeing GM HUD data
    const playerView = preparePartyMonitorContext({ members, viewerIsGm: false });
    expect(playerView.authorized).toBe(false);
    expect(playerView.rows).toHaveLength(0);
    expect(playerView.secretRollButtons).toHaveLength(0);
    expect(playerView.encounterTuner).toBeNull();
  });

  it("executes deterministic GM-only Secret Group Perception and Will rolls obeying PF1e RAW nat-1/nat-20 rules", () => {
    const members = makeStandardFourPcPartyMembers();

    // Skill check (Perception): nat 1 does NOT auto-fail if total >= DC; nat 20 does NOT auto-pass if total < DC
    const percRoll = runSecretGroupRoll(members, "perception", {
      dc: 20,
      rng: createPartySequenceRng([12, 1, 9, 10]),
    });

    expect(percRoll.gmOnly).toBe(true);
    expect(percRoll.blind).toBe(true);
    expect(percRoll.whisperTo).toBe("gm");
    expect(percRoll.visibleToPlayers).toBe(false);
    expect(percRoll.original_book_verified).toBe(false);
    expect(percRoll.entries.map((e) => ({ name: e.pcName, nat: e.natural, total: e.total, passed: e.passed }))).toEqual([
      { name: "Valeros", nat: 12, total: 22, passed: true },
      { name: "Merisiel", nat: 1, total: 16, passed: false },
      { name: "Kyra", nat: 9, total: 20, passed: true },
      { name: "Ezren", nat: 10, total: 19, passed: false },
    ]);
    expect(percRoll.entries[1]!.autoResult).toBeNull();
    expect(percRoll.passedCount).toBe(2);
    expect(percRoll.failedCount).toBe(2);
    expect(percRoll.highestTotal).toBe(22);
    expect(percRoll.lowestTotal).toBe(16);

    // Confirm skill check nat 1 STILL succeeds when 1 + mod >= DC
    const easyPerc = runSecretGroupRoll(members, "perception", {
      dc: 15,
      rng: createPartySequenceRng([1, 1, 1, 1]),
    });
    expect(easyPerc.entries[1]!.total).toBe(16); // Merisiel 1 + 15 = 16 >= 15
    expect(easyPerc.entries[1]!.passed).toBe(true);

    // Saving throw (Will): nat 1 ALWAYS fails even if 1 + mod >= DC; nat 20 ALWAYS passes even if 20 + mod < DC
    const willRoll = runSecretGroupRoll(members, "will", {
      dc: 30,
      rng: createPartySequenceRng([20, 10, 1, 15]),
    });
    expect(willRoll.gmOnly).toBe(true);
    expect(willRoll.blind).toBe(true);
    expect(willRoll.entries[0]!).toMatchObject({
      pcName: "Valeros",
      natural: 20,
      total: 25,
      passed: true,
      autoResult: "nat20-pass",
    });
    expect(willRoll.entries[2]!).toMatchObject({
      pcName: "Kyra",
      natural: 1,
      passed: false,
      autoResult: "nat1-fail",
    });

    // Sense Motive & Stealth secret rolls use exact member skill bonuses with GM privacy flags
    const smRoll = runSecretGroupRoll(members, "sense-motive", {
      rng: createPartySequenceRng([10, 10, 10, 10]),
    });
    expect(smRoll.gmOnly).toBe(true);
    expect(smRoll.entries.map((e) => e.total)).toEqual([14, 19, 24, 16]);

    const stealthRoll = runSecretGroupRoll(members, "stealth", {
      dc: 20,
      rng: createPartySequenceRng([15, 10, 12, 14]),
    });
    expect(stealthRoll.visibleToPlayers).toBe(false);
    expect(stealthRoll.passedCount).toBe(1); // Only Merisiel (10 + 17 = 27 >= 20)

    // Party Monitor HUD surfaces the last secret roll and opt-in Encounter Balance tab cleanly
    const onSwitchTab = vi.fn();
    const onSecretGroupRoll = vi.fn();
    const onApplyEncounterTweak = vi.fn();
    const handlers = createPartyMonitorActionHandlers({
      onSwitchTab,
      onSecretGroupRoll,
      onApplyEncounterTweak,
    });
    handlers["switch-party-tab"]!({}, { dataset: { tab: "tuner" } });
    handlers["secret-group-roll"]!({ shiftKey: false }, { dataset: { rollKey: "perception" } });
    handlers["apply-encounter-tweak"]!({}, { dataset: { tweakId: "lower-special-dc" } });

    expect(onSwitchTab).toHaveBeenCalledWith({ tab: "tuner" });
    expect(onSecretGroupRoll).toHaveBeenCalledWith({ rollKey: "perception", promptDc: false });
    expect(onApplyEncounterTweak).toHaveBeenCalledWith({ tweakId: "lower-special-dc" });
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Party-Aware Encounter Tuner Tests                                      */
/* -------------------------------------------------------------------------- */

describe("Phase 3-3: Party-Aware Encounter Balance Tuner", () => {
  it("detects a CAKEWALK encounter and suggests minimal escalation tweaks (+2 AC / +15% HP, add minions, Advanced)", () => {
    const party = makeLevel8PartyProfiles();
    const loneOgre: EncounterMonsterProfile[] = [
      {
        id: "ogre-1",
        name: "Ogre",
        cr: 3,
        hp: 30,
        ac: 17,
        saves: { fort: 6, ref: 0, will: 3 },
        attackBonus: 7,
        damagePerHit: 14,
        attacksPerRound: 1,
        initiative: -1,
      },
    ];

    const report = evaluateEncounterBalance(party, loneOgre, { trials: 200, seed: 42 });

    expect(report.original_book_verified).toBe(false);
    expect(report.originalBookVerified).toBe(false);
    expect(report.verdict).toBe("CAKEWALK");
    expect(report.winProbabilityPct).toBeGreaterThanOrEqual(98);
    expect(report.tpkRiskPct).toBeLessThanOrEqual(1);
    expect(report.expectedRounds).toBeLessThanOrEqual(1.6);
    expect(report.recommendedTweak).not.toBeNull();
    expect(report.tweakSuggestions.some((t) => t.label.includes("+2 AC / +15% HP"))).toBe(true);
    expect(report.tweakSuggestions.some((t) => t.label.includes("Add 2 minions"))).toBe(true);
    expect(report.tweakSuggestions.some((t) => t.label.includes("Advanced template"))).toBe(true);

    // Applying the recommended escalation tweak increases engagement/rounds vs the lone Ogre
    const upgraded = applyEncounterTweak(loneOgre, report.recommendedTweak!, report.effectiveApl);
    const afterReport = evaluateEncounterBalance(party, upgraded, {
      trials: 200,
      seed: 42,
      includeTweakSuggestions: false,
    });
    expect(afterReport.meanHpAttritionPct).toBeGreaterThan(report.meanHpAttritionPct);
    expect(afterReport.expectedRounds).toBeGreaterThan(report.expectedRounds);
  });

  it("recognizes a BALANCED Tense & Fair encounter with healthy win probability and low TPK risk", () => {
    const party = makeLevel8PartyProfiles();
    const balancedSquad: EncounterMonsterProfile[] = [
      {
        id: "troll-leader",
        name: "Troll Captain",
        cr: 7,
        hp: 95,
        ac: 21,
        saves: { fort: 11, ref: 5, will: 5 },
        attackBonus: 13,
        damagePerHit: 15,
        attacksPerRound: 3,
        initiative: 2,
      },
      {
        id: "troll-hound",
        name: "Dire Hound",
        cr: 5,
        count: 2,
        hp: 58,
        ac: 18,
        saves: { fort: 8, ref: 6, will: 3 },
        attackBonus: 10,
        damagePerHit: 12,
        attacksPerRound: 2,
        initiative: 4,
        isMinion: true,
      },
    ];

    const report = evaluateEncounterBalance(party, balancedSquad, { trials: 250, seed: 101 });

    expect(report.original_book_verified).toBe(false);
    expect(report.verdict).toBe("BALANCED");
    expect(report.inTargetBand).toBe(true);
    expect(report.winProbability).toBeGreaterThanOrEqual(0.80);
    expect(report.tpkRiskPct).toBeLessThan(15);
    expect(report.expectedRounds).toBeGreaterThanOrEqual(2.0);
    expect(report.spotlightImbalanced).toBe(false);
  });

  it("flags LETHAL_TPK_RISK with exact Will-save vulnerability (Will +5 vs DC 21 Fear = 75% fail) and reduces risk via minimal dial-back tweaks", () => {
    const party = makeLevel8PartyProfiles();
    const lethalBoss: EncounterMonsterProfile[] = [
      {
        id: "boss-dread-dragon",
        name: "Dread Wyrm",
        cr: 12,
        hp: 215,
        ac: 27,
        saves: { fort: 15, ref: 10, will: 14 },
        attackBonus: 21,
        damagePerHit: 22,
        attacksPerRound: 4,
        initiative: 5,
        sr: 23,
        dr: [{ value: 10, bypass: "magic" }],
        specialAbilities: [
          {
            name: "Fear",
            save: "will",
            dc: 21,
            kind: "fear",
            targetsCount: "all",
            usesPerEncounter: 2,
          },
          {
            name: "Breath Weapon",
            save: "ref",
            dc: 22,
            kind: "aoe-damage",
            avgDamage: 56,
            damageType: "fire",
            targetsCount: "all",
            usesPerEncounter: 1,
          },
        ],
        isBoss: true,
      },
    ];

    const report = evaluateEncounterBalance(party, lethalBoss, { trials: 250, seed: 2026 });

    expect(report.original_book_verified).toBe(false);
    expect(report.verdict).toBe("LETHAL_TPK_RISK");
    expect(report.tpkRiskPct).toBeGreaterThanOrEqual(25);

    // Exact PF1e d20 Will-save vulnerability check: Valeros Will +5 vs DC 21 Fear -> 75% fail!
    const valerosWill = report.weakSaveVulnerabilities.find(
      (v) => v.pcName === "Valeros" && v.save === "will" && v.abilityName === "Fear",
    );
    expect(valerosWill).toBeDefined();
    expect(valerosWill!.failPct).toBe(75);
    expect(valerosWill!.severity).toBe("CRITICAL");
    expect(valerosWill!.message).toContain("Will save +5 faces DC 21 Fear — 75% fail");

    // Minimal dial-back tweaks include DC swap (DC 21 -> 18) and Young template
    const dcSwapTweak = report.tweakSuggestions.find((t) => t.kind === "lower-special-dc");
    const youngTweak = report.tweakSuggestions.find((t) => t.kind === "apply-young-template");
    expect(dcSwapTweak).toBeDefined();
    expect(dcSwapTweak!.label).toBe("Swap Fear DC 21 -> 18");
    expect(youngTweak).toBeDefined();
    expect(report.recommendedTweak).not.toBeNull();
    expect(report.recommendedTweak!.projectedTpkRiskPct).toBeLessThan(report.tpkRiskPct);

    // Applying the recommended tweak measurably lowers TPK risk & Will-save fail rate
    const tweakedMonsters = applyEncounterTweak(lethalBoss, report.recommendedTweak!, report.effectiveApl);
    const reEval = evaluateEncounterBalance(party, tweakedMonsters, {
      trials: 250,
      seed: 2026,
      includeTweakSuggestions: false,
    });
    expect(reEval.tpkRiskPct).toBeLessThan(report.tpkRiskPct);
    expect(reEval.winProbability).toBeGreaterThan(report.winProbability);

    // Applying DC swap lowers Valeros's Will fail rate from 75% to 60% (need 13 on d20 -> 12/20 = 60%)
    const dcTweaked = applyEncounterTweak(lethalBoss, dcSwapTweak!, report.effectiveApl);
    const dcReEval = evaluateEncounterBalance(party, dcTweaked, {
      trials: 120,
      seed: 2026,
      includeTweakSuggestions: false,
    });
    const afterWill = dcReEval.weakSaveVulnerabilities.find(
      (v) => v.pcName === "Valeros" && v.abilityName === "Fear",
    );
    expect(afterWill?.dc).toBe(18);
    expect(afterWill?.failPct).toBe(60);

    // Opt-in Party Monitor Tuner tab exposes the exact report & tweak suggestions cleanly
    const monitorTuner = preparePartyMonitorContext({
      members: makeStandardFourPcPartyMembers(),
      viewerIsGm: true,
      activeTab: "tuner",
      encounterName: "Cinder Spire Lair",
      encounterMonsters: lethalBoss,
      encounterOptions: { trials: 150, seed: 2026 },
    });
    expect(monitorTuner.isTunerTab).toBe(true);
    expect(monitorTuner.hasEncounterTuner).toBe(true);
    expect(monitorTuner.encounterTuner!.verdict).toBe("LETHAL_TPK_RISK");
    expect(monitorTuner.encounterTuner!.hasWeakSaveVulnerabilities).toBe(true);
    expect(monitorTuner.encounterTuner!.hasTweakSuggestions).toBe(true);
    expect(monitorTuner.encounterTuner!.original_book_verified).toBe(false);
  });

  it("detects high-Gini Spotlight Imbalance when 1 hyper-optimized nova PC carries >50% of party output", () => {
    const imbalancedParty: PartyMemberProfile[] = [
      {
        id: "pc-nova-carry",
        name: "Kaelen (Nova Archer)",
        level: 10,
        role: "ranged",
        hp: 85,
        ac: 26,
        touchAc: 17,
        flatFootedAc: 20,
        saves: { fort: 10, ref: 14, will: 8 },
        dpr: 195,
        attackBonus: 21,
        attacksPerRound: 5,
        weaponEnhancement: 4,
        perception: 16,
        initiative: 10,
      },
      {
        id: "pc-std-1",
        name: "Borin",
        level: 10,
        role: "frontliner",
        hp: 94,
        ac: 24,
        touchAc: 12,
        flatFootedAc: 23,
        saves: { fort: 11, ref: 5, will: 6 },
        dpr: 36,
        attackBonus: 16,
        attacksPerRound: 2,
        weaponEnhancement: 2,
        perception: 10,
        initiative: 2,
      },
      {
        id: "pc-std-2",
        name: "Lira",
        level: 10,
        role: "flanker",
        hp: 72,
        ac: 23,
        touchAc: 16,
        flatFootedAc: 18,
        saves: { fort: 7, ref: 12, will: 7 },
        dpr: 34,
        attackBonus: 15,
        attacksPerRound: 3,
        weaponEnhancement: 2,
        perception: 14,
        initiative: 6,
      },
      {
        id: "pc-std-3",
        name: "Tovin",
        level: 10,
        role: "support",
        hp: 78,
        ac: 23,
        touchAc: 13,
        flatFootedAc: 22,
        saves: { fort: 9, ref: 6, will: 12 },
        dpr: 16,
        healingPerRound: 18,
        perception: 11,
        initiative: 1,
      },
    ];

    const standardEncounter: EncounterMonsterProfile[] = [
      {
        id: "giant-1",
        name: "Fire Giant",
        cr: 10,
        count: 2,
        hp: 142,
        ac: 24,
        saves: { fort: 14, ref: 4, will: 7 },
        attackBonus: 21,
        damagePerHit: 24,
        attacksPerRound: 2,
        initiative: 0,
      },
    ];

    const report = evaluateEncounterBalance(imbalancedParty, standardEncounter, {
      trials: 160,
      seed: 99,
      includeTweakSuggestions: false,
    });

    expect(report.spotlightImbalanced).toBe(true);
    expect(report.spotlightGini).toBeGreaterThan(0.35);
    expect(report.maxMemberOutputSharePct).toBeGreaterThan(50);
    expect(report.spotlightHogs).toContain("Kaelen (Nova Archer)");
    expect(report.spotlightTips.length).toBeGreaterThan(0);

    // Direct helper sanity checks & Fear-immunity exemption
    expect(computeGini([50, 50, 50, 50])).toBe(0);
    expect(computeGini([200, 20, 20, 20])).toBeGreaterThan(0.45);
    expect(d20SrBypassProb(10, 21)).toBe(0.5); // need 11..20 = 10/20
    expect(d20SrBypassProb(20, 21)).toBe(1); // CL check does NOT auto-fail on nat 1

    const fearImmuneParty: PartyMemberProfile[] = [
      {
        ...imbalancedParty[1]!,
        id: "pc-paladin",
        name: "Seelah",
        saves: { fort: 11, ref: 6, will: 5 },
        immunities: ["fear"],
      },
    ];
    const fearCheck = evaluateEncounterBalance(
      fearImmuneParty,
      [
        {
          id: "fear-specter",
          name: "Dread Specter",
          cr: 10,
          hp: 100,
          ac: 22,
          saves: { fort: 8, ref: 8, will: 10 },
          attackBonus: 14,
          damagePerHit: 16,
          specialAbilities: [{ name: "Fear", save: "will", dc: 21, kind: "fear" }],
        },
      ],
      { trials: 60, seed: 7, includeTweakSuggestions: false },
    );
    expect(fearCheck.weakSaveVulnerabilities.some((v) => v.pcName === "Seelah")).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  4. Zero-Clutter Template Hygiene & Scoped CSS Verification                */
/* -------------------------------------------------------------------------- */

describe("Phase 3-3: Zero-Clutter Templates & Scoped Dark/Light CSS", () => {
  it("ships clean Handlebars templates and zero-warning lightningcss dark/light @scope CSS", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const npcHbs = fs.readFileSync(path.join(root, "public/templates/actors/npc-compact-next.hbs"), "utf8");
    const pmHbs = fs.readFileSync(path.join(root, "public/templates/ux-next/party-monitor.hbs"), "utf8");
    const cssText = fs.readFileSync(path.join(root, "css/next/gm-cockpit.css"), "utf8");

    expect(NPC_COMPACT_TEMPLATE).toBe("systems/pf1-next/templates/actors/npc-compact-next.hbs");
    expect(NPC_COMPACT_SHEET_CONFIG.width).toBe(620);
    expect(PARTY_MONITOR_TEMPLATE).toBe("systems/pf1-next/templates/ux-next/party-monitor.hbs");
    expect(PARTY_MONITOR_APP_CONFIG.gmOnly).toBe(true);

    // Progressive Disclosure & Zero Clutter template hygiene
    for (const tpl of [npcHbs, pmHbs]) {
      expect(tpl).not.toContain("data-tooltip");
      expect(tpl).not.toMatch(/bench-?pressing/i);
      expect(tpl).not.toMatch(/rules loaded/i);
      expect(tpl).not.toMatch(/\d+\s+modifiers/i);
    }

    // Compact NPC Sheet structural invariants: sticky defense bar, conditional sections, collapsed <details>
    expect(npcHbs).toContain("pf1-npc-defense-bar");
    expect(npcHbs).toContain("{{#if hasDefensePills}}");
    expect(npcHbs).toContain("{{#if hasSpellsSection}}");
    expect(npcHbs).toContain('<details class="pf1-npc-disclosure" data-section="special-abilities">');
    expect(npcHbs).toContain('<details class="pf1-npc-disclosure" data-section="tactics-stats">');
    expect(npcHbs).not.toMatch(/<details[^>]*\bopen\b/);

    // Party Monitor HUD structural invariants: GM-only gate, app-shell, secret group rolls, opt-in Encounter Balance tab
    expect(pmHbs).toContain("{{#if authorized}}");
    expect(pmHbs).toContain("pf1n-app-shell");
    expect(pmHbs).toContain("pf1n-tabs");
    expect(pmHbs).toContain("pf1n-action-row");
    expect(pmHbs).toContain("pf1n-table");
    expect(pmHbs).not.toMatch(/\bstyle\s*=/i);
    expect(pmHbs).toContain('data-action="secret-group-roll"');
    expect(pmHbs).toContain('data-action="switch-party-tab"');
    expect(pmHbs).toContain('data-action="apply-encounter-tweak"');
    expect(pmHbs).toContain("{{#if hasConditions}}");

    // Token-pure @scope CSS, sticky defense bar, tabular numerals, zero lightningcss warnings
    const cssNoComments = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(cssNoComments.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(cssNoComments.match(/\brgba?\s*\(/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/\bhsla?\s*\(/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/--gm-/g) ?? []).toEqual([]);
    expect(cssNoComments.match(/999px/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/\bopacity\s*:\s*0?\.\d+/gi) ?? []).toEqual([]);
    expect(cssText).toContain("@scope (.pf1-next-npc-compact)");
    expect(cssText).toContain("@scope (.pf1-next-party-monitor)");
    expect(cssText).toContain("position: sticky");
    expect(cssText).toContain("font-variant-numeric: tabular-nums");

    const compiled = lightningTransform({
      filename: "css/next/gm-cockpit.css",
      code: Buffer.from(cssText),
      minify: true,
      targets: { chrome: 146 << 16, firefox: 150 << 16 },
    });
    expect(compiled.warnings).toHaveLength(0);
    expect(compiled.code.byteLength).toBeGreaterThan(0);
  });
});
