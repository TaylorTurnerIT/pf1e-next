/**
 * Golden Parity Suite: Pure-TS `V2TacticalController` + `BeliefBoardV2` + `TacticalBattleMap`
 * cross-checked directly against Python `engine/tactical_ai.py` + `engine/belief.py` outputs.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  BeliefBoardV2,
  IncrementalThreatGrid,
  TacticalBattleMap,
  V2TacticalController,
  W_V21_WEIGHTS,
  buildEncounterStrategyBrief,
  buildLiveTacticalUnit,
  dijkstraMoveMap,
  linearSumAssignment,
  translateFoundryRollToCombatEvents,
  type BeliefBoardMode,
  type TacticalAoESpec,
  type TacticalAttackSpec,
  type TacticalCombatEvent,
  type TacticalCreatureSpec,
  type TacticalOverrideMode,
  type TacticalUnit,
} from "../../module/combat-next/tactical-ai/index";
import { importEngineBuildToPF1NextActor } from "../../module/compat/roguelike-bridge";

const FIXTURE_PATH = path.resolve(
  __dirname,
  "../fixtures/tactical-ai-golden-vectors.json",
);
const GOLDEN = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8")) as Record<string, any>;

function parseAttack(raw: any): TacticalAttackSpec | null {
  if (!raw) return null;
  return {
    name: raw.name,
    atk: raw.atk,
    dmg: raw.dmg,
    dmgType: raw.dmg_type,
    materials: raw.materials ?? [],
    isTouch: Boolean(raw.is_touch),
    isSpell: Boolean(raw.is_spell),
    hasGrab: Boolean(raw.has_grab),
    hasTrip: Boolean(raw.has_trip),
    critMult: raw.crit_mult ?? 2.0,
    attackKind: raw.attack_kind ?? "manufactured",
    bonusDiceDmg: raw.bonus_dice_dmg ?? 0,
    precisionDmg: raw.precision_dmg ?? 0,
    critRangeMin: raw.crit_range_min ?? 20,
    energyDrainLevels: raw.energy_drain_levels ?? 0,
  };
}

function parseAoe(raw: any): TacticalAoESpec {
  return {
    name: raw.name,
    shape: raw.shape,
    radiusSq: raw.radius_sq,
    rangeSq: raw.range_sq,
    dmg: raw.dmg,
    dmgType: raw.dmg_type,
    dc: raw.dc,
    saveType: raw.save_type,
    halfOnSave: Boolean(raw.half_on_save),
    isSpell: Boolean(raw.is_spell),
    subjectToSr: Boolean(raw.subject_to_sr),
    uses: raw.uses,
    cooldown: raw.cooldown ?? 0,
    spellLevel: raw.spell_level ?? 3,
  };
}

function parseUnit(raw: any): TacticalUnit {
  const sp = raw.spec;
  const spec: TacticalCreatureSpec = {
    name: sp.name,
    cr: sp.cr,
    ctype: sp.ctype,
    size: sp.size,
    footprint: sp.footprint,
    hp: sp.hp,
    ac: sp.ac,
    touchAc: sp.touch_ac,
    flatFootedAc: sp.flat_footed_ac,
    fort: sp.fort,
    ref: sp.ref,
    will: sp.will,
    cmd: sp.cmd,
    initMod: sp.init_mod,
    landSq: sp.land_sq,
    flySq: sp.fly_sq,
    reachSq: sp.reach_sq,
    minReachSq: sp.min_reach_sq ?? null,
    meleeFull: (sp.melee_full ?? []).map(parseAttack).filter(Boolean) as TacticalAttackSpec[],
    meleeSingle: parseAttack(sp.melee_single),
    rangedFull: (sp.ranged_full ?? []).map(parseAttack).filter(Boolean) as TacticalAttackSpec[],
    rangedSingle: parseAttack(sp.ranged_single),
    rangedRangeSq: sp.ranged_range_sq ?? 0,
    aoes: (sp.aoes ?? []).map(parseAoe),
    controls: (sp.controls ?? []).map((c: any) => ({
      name: c.name,
      rangeSq: c.range_sq,
      dc: c.dc,
      saveType: c.save_type,
      effect: c.effect,
      duration: c.duration,
      isSpell: Boolean(c.is_spell),
      subjectToSr: Boolean(c.subject_to_sr),
      isMindAffecting: Boolean(c.is_mind_affecting),
      uses: c.uses,
      spellLevel: c.spell_level ?? 2,
    })),
    heals: (sp.heals ?? []).map((h: any) => ({
      name: h.name,
      rangeSq: h.range_sq,
      healAvg: h.heal_avg,
      isAoeAllies: Boolean(h.is_aoe_allies),
      radiusSq: h.radius_sq ?? 0,
      uses: h.uses,
    })),
    buffs: (sp.buffs ?? []).map((b: any) => ({
      name: b.name,
      targetScope: b.target_scope,
      acBonus: b.ac_bonus ?? 0,
      touchAcBonus: b.touch_ac_bonus ?? 0,
      atkBonus: b.atk_bonus ?? 0,
      extraAttack: Boolean(b.extra_attack),
      concealment: b.concealment ?? 0,
      mirrorImages: b.mirror_images ?? 0,
      duration: b.duration ?? 6,
      uses: b.uses ?? 1,
      spellLevel: b.spell_level ?? 2,
      bonusType: b.bonus_type,
    })),
    terrains: (sp.terrains ?? []).map((t: any) => ({
      name: t.name,
      shape: t.shape,
      radiusSq: t.radius_sq,
      rangeSq: t.range_sq,
      difficult: Boolean(t.difficult),
      concealment: t.concealment ?? 0,
      blocksMove: Boolean(t.blocks_move),
      blocksLos: Boolean(t.blocks_los),
      dc: t.dc ?? 15,
      saveType: t.save_type ?? "ref",
      duration: t.duration ?? 4,
      uses: t.uses ?? 1,
      spellLevel: t.spell_level ?? 2,
    })),
    summons: (sp.summons ?? []).map((s: any) => ({
      name: s.name,
      spellLevel: s.spell_level,
      creatureName: s.creature_name,
      count: s.count,
      rangeSq: s.range_sq,
      duration: s.duration,
      uses: s.uses,
      augmentSummoning: Boolean(s.augment_summoning),
      superiorSummoning: Boolean(s.superior_summoning),
      isSummonerSla: Boolean(s.is_summoner_sla),
    })),
    polymorphs: [],
    drAmount: sp.dr_amount ?? 0,
    drBypass: sp.dr_bypass ?? [],
    energyResist: sp.energy_resist ?? [],
    energyImmune: sp.energy_immune ?? [],
    sr: sp.sr ?? 0,
    spellImmune: Boolean(sp.spell_immune),
    precisionImmune: Boolean(sp.precision_immune),
    mindImmune: Boolean(sp.mind_immune),
    isIncorporeal: Boolean(sp.is_incorporeal),
    fastHeal: sp.fast_heal ?? 0,
    regenAmount: sp.regen_amount ?? 0,
    regenSuppress: sp.regen_suppress ?? [],
    hasPounce: Boolean(sp.has_pounce),
    hasGrab: Boolean(sp.has_grab),
    hasTrip: Boolean(sp.has_trip),
    hasSneak: Boolean(sp.has_sneak),
    sneakDice: sp.sneak_dice ?? 0,
    aoosPerRound: sp.aoos_per_round ?? 1,
    acrobaticsMod: sp.acrobatics_mod ?? 0,
    intVal: sp.int_val ?? null,
    intTier: sp.int_tier ?? 2,
    isMindless: Boolean(sp.is_mindless),
    moraleRetreatHp: sp.morale_retreat_hp ?? 0,
    domArch: sp.dom_arch ?? 1,
    archW: sp.arch_w ?? [0, 1, 0, 0, 0, 0],
    appearance: {
      size: sp.appearance.size,
      footprint: sp.appearance.footprint,
      ctypeSilhouette: sp.appearance.ctype_silhouette,
      armorClassVisual: sp.appearance.armor_class_visual,
      weaponVisual: sp.appearance.weapon_visual,
      hasVisibleWings: Boolean(sp.appearance.has_visible_wings),
    },
    feats: sp.feats ?? [],
    tags: sp.tags ?? [],
    constrictDmg: sp.constrict_dmg ?? 0,
    hasVitalStrike: Boolean(sp.has_vital_strike),
    useElephantInTheRoom: Boolean(sp.use_elephant_in_the_room),
    hasSavageCharge: Boolean(sp.has_savage_charge),
  };

  return {
    uid: raw.uid,
    team: raw.team,
    spec,
    x: raw.x,
    y: raw.y,
    z: raw.z,
    hp: raw.hp,
    aoeUses: [...(raw.aoe_uses ?? [])],
    aoeCds: [...(raw.aoe_cds ?? [])],
    ctrlUses: [...(raw.ctrl_uses ?? [])],
    healUses: [...(raw.heal_uses ?? [])],
    buffUses: [...(raw.buff_uses ?? [])],
    terrainUses: [...(raw.terrain_uses ?? [])],
    summonUses: [...(raw.summon_uses ?? [])],
    polyUses: [...(raw.poly_uses ?? [])],
    activeBuffs: (raw.active_buffs ?? []).map((b: any) => ({
      name: b.name,
      acBonus: b.ac_bonus ?? 0,
      touchAcBonus: b.touch_ac_bonus ?? 0,
      atkBonus: b.atk_bonus ?? 0,
      extraAttack: Boolean(b.extra_attack),
      concealment: b.concealment ?? 0,
      mirrorImages: b.mirror_images ?? 0,
      turnsLeft: b.turns_left ?? 5,
    })),
    debuffTurns: raw.debuff_turns ?? 0,
    grappledTurns: raw.grappled_turns ?? 0,
    grapplerUid: raw.grappler_uid ?? -1,
    prone: Boolean(raw.prone),
    hidden: Boolean(raw.hidden),
    readyInterrupt: false,
    chargeAcPen: raw.charge_ac_pen ?? 0,
    totalDef: raw.total_def ?? 0,
    aooLeft: raw.aoo_left ?? 1,
    fled: false,
    isSummon: false,
    polymorphedTurns: 0,
    disarmedTurns: raw.disarmed_turns ?? 0,
    bombChargesLeft: 99,
    activeConditions: new Set<string>(raw.active_conditions ?? []),
    combatConsumables: raw.combat_consumables ?? [],
    canSpendStandard: true,
    isPsychicCaster: false,
    inAntimagicField: false,
    negativeLevels: 0,
  };
}

function parseEvent(raw: any): TacticalCombatEvent {
  return {
    roundNum: raw.round_num,
    kind: raw.kind,
    actorUid: raw.actor_uid,
    targetUid: raw.target_uid,
    rollTotal: raw.roll_total,
    isNat1: raw.is_nat1,
    isNat20: raw.is_nat20,
    hit: raw.hit,
    isTouch: raw.is_touch,
    dmgDealt: raw.dmg_dealt,
    dmgBlocked: raw.dmg_blocked,
    dmgType: raw.dmg_type,
    materials: raw.materials,
    saveType: raw.save_type,
    dc: raw.dc,
    passed: raw.passed,
    detail: raw.detail,
  };
}

function parseMap(raw: any): TacticalBattleMap {
  return new TacticalBattleMap({
    width: raw.width,
    height: raw.height,
    walls: raw.walls ?? [],
    objectives: raw.objectives ?? [],
    modifiers: (raw.modifiers ?? []).map((m: any) => ({
      x: m.x,
      y: m.y,
      kind: m.kind,
      difficult: Boolean(m.difficult),
      concealment: m.concealment ?? 0,
      blocksMove: Boolean(m.blocks_move),
      blocksLos: Boolean(m.blocks_los),
      turnsLeft: m.turns_left ?? 4,
      ownerTeam: m.owner_team ?? 0,
    })),
  });
}

describe("PF1e Tactical AI Pure-TS Parity vs Python Algebraic Engine", () => {
  it("matches W_v21 CMA-ES 6x16 archetype weight matrix exactly", () => {
    expect(W_V21_WEIGHTS.length).toBe(6);
    for (let r = 0; r < 6; r += 1) {
      expect(W_V21_WEIGHTS[r]!.length).toBe(16);
      for (let c = 0; c < 16; c += 1) {
        expect(W_V21_WEIGHTS[r]![c]).toBeCloseTo(GOLDEN.W_v21[r][c], 5);
      }
    }
  });

  it("matches BeliefBoardV2 TMS intervals, Bayesian saves, SR/DR/Energy, VoI, and JSON round-trip", () => {
    const bc = GOLDEN.belief_cases[0];
    const allies = bc.allies.map(parseUnit);
    const enemies = bc.enemies.map(parseUnit);
    const events = bc.events.map(parseEvent);

    const board = new BeliefBoardV2(1, bc.mode as BeliefBoardMode);
    board.initializeEncounter(allies, enemies);
    for (const ev of events) board.observeEvent(ev);

    expect(board.expectedAc(0, false)).toBeCloseTo(bc.expected.fighter_expected_ac, 4);
    expect(board.expectedSave(0, "will")).toBeCloseTo(bc.expected.fighter_will_mean, 4);
    expect(board.savePassProb(0, "will", 17)).toBeCloseTo(bc.expected.fighter_will_pass_dc17, 4);

    const fMult = board.expectedDamageMultiplier(0, "slashing", ["magic"]);
    expect(fMult[0]).toBeCloseTo(bc.expected.fighter_slash_magic_mult[0], 4);
    expect(fMult[1]).toBeCloseTo(bc.expected.fighter_slash_magic_mult[1], 4);

    const wMult = board.expectedDamageMultiplier(1, "fire");
    expect(wMult[0]).toBeCloseTo(bc.expected.wizard_fire_mult[0], 4);
    expect(wMult[1]).toBeCloseTo(bc.expected.wizard_fire_mult[1], 4);

    const srMult = board.expectedDamageMultiplier(2, "fire", [], true, true, 6);
    expect(srMult[0]).toBeCloseTo(bc.expected.outsider_sr_mult_cl6[0], 4);
    expect(srMult[1]).toBeCloseTo(bc.expected.outsider_sr_mult_cl6[1], 4);

    const caster = allies[1]!;
    const probeVoi = board.computeVoiBonus(
      caster,
      { kind: "probe", dest: [1, 5], destZ: 0, targetUid: 2, abilityIdx: 0, aoeCenter: [-1, -1], pathAoos: 0, moveCost: 0 },
      2,
      2,
    );
    const aoeVoi = board.computeVoiBonus(
      caster,
      { kind: "aoe", dest: [1, 5], destZ: 0, targetUid: 2, abilityIdx: 0, aoeCenter: [6, 3], pathAoos: 0, moveCost: 0 },
      2,
      2,
    );
    expect(probeVoi).toBeCloseTo(bc.expected.voi_probe_outsider_r2, 4);
    expect(aoeVoi).toBeCloseTo(bc.expected.voi_high_aoe_outsider_r2, 4);
    expect(board.summaryDict()).toEqual(bc.expected.summary);

    // Round-trip serialization for Foundry combat flags
    const restored = BeliefBoardV2.deserialize(board.serialize());
    expect(restored.summaryDict()).toEqual(board.summaryDict());
    expect(restored.expectedSave(0, "will")).toBeCloseTo(board.expectedSave(0, "will"), 6);
  });

  for (const tc of GOLDEN.tactical_cases as any[]) {
    it(`golden case [${tc.id}]: ${tc.description}`, () => {
      const inp = tc.input;
      const units: TacticalUnit[] = inp.units.map(parseUnit);
      const actor = units.find((u) => u.uid === inp.actor_uid)!;
      const allies = units.filter((u) => u.hp > 0 && u.team === actor.team);
      const enemies = units.filter((u) => u.hp > 0 && u.team !== actor.team);
      const bmap = parseMap(inp.bmap);

      const board = new BeliefBoardV2(actor.team, inp.belief_mode as BeliefBoardMode);
      board.initializeEncounter(allies, enemies);
      for (const ev of (inp.events ?? []).map(parseEvent)) board.observeEvent(ev);

      const tgrid = new IncrementalThreatGrid(bmap, units);
      const ctrl = new V2TacticalController({
        overrideMode: inp.override_mode as TacticalOverrideMode,
      });
      const pendingSet = Array.isArray(inp.pending_ally_uids)
        ? new Set<number>(inp.pending_ally_uids)
        : undefined;

      const { action, receipt, previews } = ctrl.chooseAction(
        actor,
        units,
        bmap,
        board,
        tgrid,
        inp.round_num,
        inp.can_delay,
        pendingSet,
      );

      expect(action.kind).toBe(tc.expected.chosen.kind);
      expect(action.targetUid).toBe(tc.expected.chosen.target_uid);
      expect(action.destZ).toBe(tc.expected.chosen.dest_z);
      expect(receipt.doctrine).toBe(tc.expected.doctrine);
      expect(receipt.role).toBe(tc.expected.role);
      expect(receipt.topCandidates[0]!.totalScore).toBeCloseTo(
        tc.expected.top_candidates[0].total_score,
        1,
      );
      expect(previews.length).toBeGreaterThan(0);
    });
  }

  it("matches selective AoO holding parity (hold vs Combat Reflexes)", () => {
    const ctrl = new V2TacticalController();
    for (const ac of GOLDEN.aoo_cases as any[]) {
      const units: TacticalUnit[] = ac.units.map(parseUnit);
      const reactor = units.find((u) => u.uid === ac.reactor_uid)!;
      const provoker = units.find((u) => u.uid === ac.provoker_uid)!;
      const bmap = parseMap(ac.bmap);
      const board = new BeliefBoardV2(reactor.team, "blind");
      board.initializeEncounter(
        units.filter((u) => u.team === reactor.team),
        units.filter((u) => u.team !== reactor.team),
      );
      expect(ctrl.shouldTakeAoo(reactor, provoker, units, bmap, board)).toBe(ac.expected_take_aoo);
    }
  });

  it("supports Foundry continuous vector WallSegments in Dijkstra movement and LoS", () => {
    const unit = parseUnit(GOLDEN.tactical_cases[0].input.units[1]); // Orc at (4,5)
    // Place a continuous Foundry wall right along x = 5 from y = 0 to y = 12 (separating x=4 from x=5)
    const walledMap = new TacticalBattleMap({
      width: 12,
      height: 12,
      wallSegments: [
        { x1: 5, y1: 0, x2: 5, y2: 12, blocksCover: true, blocksLineOfEffect: true },
      ],
    });
    const dmap = dijkstraMoveMap(unit, [unit], walledMap);
    // Cannot cross the Foundry wall into x >= 5!
    expect(dmap.has("5,5")).toBe(false);
    expect(dmap.has("4,4")).toBe(true);
  });

  it("solves rectangular Hungarian assignment cleanly for Squad-HTN", () => {
    const cost = [
      [10, 2, 8],
      [3, 9, 4],
    ];
    const pairs = linearSumAssignment(cost);
    expect(pairs).toEqual([
      [0, 1],
      [1, 0],
    ]);
  });

  it("builds live tactical snapshot from pf1-next actor, translates Foundry events, and generates GM strategy brief", () => {
    const fighterDoc = importEngineBuildToPF1NextActor({
      build_id: "test_fighter",
      name: "Guard Captain",
      level: 6,
      race: "Human",
      class_levels: { fighter: 6 },
      base_abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      items: [{ name: "Full Plate", slot: "armor", armor_weight: "heavy" }],
    });
    const wizardDoc = importEngineBuildToPF1NextActor({
      build_id: "test_wizard",
      name: "Party Mage",
      level: 6,
      race: "Elf",
      class_levels: { wizard: 6 },
      base_abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 },
    });

    const pcFighter = buildLiveTacticalUnit({
      uid: 0,
      tokenId: "tok-pc-1",
      actorId: fighterDoc._id,
      team: 0,
      x: 7,
      y: 5,
      actorJson: fighterDoc as unknown as Record<string, unknown>,
    });
    const pcWizard = buildLiveTacticalUnit({
      uid: 1,
      tokenId: "tok-pc-2",
      actorId: wizardDoc._id,
      team: 0,
      x: 9,
      y: 5,
      actorJson: wizardDoc as unknown as Record<string, unknown>,
    });
    const enemyUnits = GOLDEN.tactical_cases[10].input.units
      .filter((u: any) => u.team === 1)
      .map(parseUnit);

    const brief = buildEncounterStrategyBrief({
      enemies: enemyUnits,
      party: [pcFighter, pcWizard],
      beliefMode: "blind",
    });

    expect(brief.squadDoctrine).toContain("Squad-HTN");
    expect(brief.openingSequence.length).toBe(enemyUnits.length);
    expect(brief.targetPriorities.length).toBe(2);
    expect(brief.synergyNotes.length).toBeGreaterThan(0);

    const events = translateFoundryRollToCombatEvents({
      roundNum: 1,
      kind: "attack",
      actorUid: 10,
      targetUid: 0,
      rollTotal: 22,
      naturalRoll: 12,
      hit: false,
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.kind).toBe("attack");
    expect(events[0]!.hit).toBe(false);
  });
});
