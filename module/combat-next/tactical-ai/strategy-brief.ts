/**
 * Live Foundry Combatant Snapshot Adapter, CombatEvent Translator & Pre-Encounter Strategy Brief.
 *
 * Bridges `roguelike-bridge.ts` (`CreatureV2Json`) and live Foundry token/actor snapshots
 * into `V2TacticalController` + `BeliefBoardV2` for both:
 * 1. Pre-Encounter Strategic Playbooks (shown in GM Party Monitor -> Encounter Balance)
 * 2. Live On-Turn Tactical Advice (shown in GM NPC Compact Sheet / Turn-Start Advisor)
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import {
  exportPF1NextActorToRoguelikeCreature,
  type CreatureV2Json,
  type PreparedActorStateLike,
} from "../../compat/roguelike-bridge";
import { BeliefBoardV2 } from "./belief-board";
import { IncrementalThreatGrid, TacticalBattleMap } from "./spatial-planner";
import { V2TacticalController } from "./tactical-controller";
import {
  isUnitAlive,
  type BeliefBoardMode,
  type TacticalActiveBuff,
  type TacticalAoESpec,
  type TacticalAttackSpec,
  type TacticalBuffSpec,
  type TacticalCombatEvent,
  type TacticalControlSpec,
  type TacticalCreatureSpec,
  type TacticalHealSpec,
  type TacticalPolymorphSpec,
  type TacticalSummonSpec,
  type TacticalTerrainSpec,
  type TacticalUnit,
} from "./types";

/* -------------------------------------------------------------------------- */
/*  1. CreatureV2Json -> TacticalCreatureSpec Adapter                         */
/* -------------------------------------------------------------------------- */

function mapAttackSpec(raw: CreatureV2Json["melee_full"][number]): TacticalAttackSpec {
  return {
    name: raw.name,
    atk: raw.atk,
    dmg: raw.dmg,
    dmgType: raw.dmg_type,
    materials: [...raw.materials],
    isTouch: raw.is_touch,
    isSpell: raw.is_spell,
    hasGrab: raw.has_grab,
    hasTrip: raw.has_trip,
    critMult: raw.crit_mult,
    attackKind: raw.attack_kind,
    bonusDiceDmg: raw.bonus_dice_dmg,
    precisionDmg: raw.precision_dmg,
    critRangeMin: raw.crit_range_min,
    energyDrainLevels: raw.energy_drain_levels,
  };
}

function mapAoESpec(raw: CreatureV2Json["aoes"][number]): TacticalAoESpec {
  return {
    name: raw.name,
    shape: raw.shape,
    radiusSq: raw.radius_sq,
    rangeSq: raw.range_sq,
    dmg: raw.dmg,
    dmgType: raw.dmg_type,
    dc: raw.dc,
    saveType: raw.save_type,
    halfOnSave: raw.half_on_save,
    isSpell: raw.is_spell,
    subjectToSr: raw.subject_to_sr,
    uses: raw.uses,
    cooldown: raw.cooldown,
    spellLevel: raw.spell_level,
  };
}

export function creatureV2JsonToTacticalSpec(
  creature: CreatureV2Json,
  extraUnmodeledAbilities: readonly string[] = [],
): TacticalCreatureSpec {
  const aoes: TacticalAoESpec[] = creature.aoes.map(mapAoESpec);
  const controls: TacticalControlSpec[] = creature.controls.map((c) => ({
    name: c.name,
    rangeSq: c.range_sq,
    dc: c.dc,
    saveType: c.save_type,
    effect: c.effect,
    duration: c.duration,
    isSpell: c.is_spell,
    subjectToSr: c.subject_to_sr,
    isMindAffecting: c.is_mind_affecting,
    uses: c.uses,
    spellLevel: c.spell_level,
  }));
  const heals: TacticalHealSpec[] = creature.heals.map((h) => ({
    name: h.name,
    rangeSq: h.range_sq,
    healAvg: h.heal_avg,
    isAoeAllies: h.is_aoe_allies,
    radiusSq: h.radius_sq,
    uses: h.uses,
  }));
  const buffs: TacticalBuffSpec[] = creature.buffs.map((b) => ({
    name: b.name,
    targetScope: b.target_scope,
    acBonus: b.ac_bonus,
    touchAcBonus: b.touch_ac_bonus,
    atkBonus: b.atk_bonus,
    extraAttack: b.extra_attack,
    concealment: b.concealment,
    mirrorImages: b.mirror_images,
    duration: b.duration,
    uses: b.uses,
    spellLevel: b.spell_level,
    bonusType: b.bonus_type,
  }));
  const terrains: TacticalTerrainSpec[] = creature.terrains.map((t) => ({
    name: t.name,
    shape: t.shape,
    radiusSq: t.radius_sq,
    rangeSq: t.range_sq,
    difficult: t.difficult,
    concealment: t.concealment,
    blocksMove: t.blocks_move,
    blocksLos: t.blocks_los,
    dc: t.dc,
    saveType: t.save_type,
    duration: t.duration,
    uses: t.uses,
    spellLevel: t.spell_level,
  }));
  const summons: TacticalSummonSpec[] = creature.summons.map((s) => ({
    name: s.name,
    spellLevel: s.spell_level,
    creatureName: s.creature_name,
    count: s.count,
    rangeSq: s.range_sq,
    duration: s.duration,
    uses: s.uses,
    augmentSummoning: s.augment_summoning,
    superiorSummoning: s.superior_summoning,
    isSummonerSla: s.is_summoner_sla,
  }));
  const polymorphs: TacticalPolymorphSpec[] = creature.polymorphs.map((p) => ({
    name: p.name,
    formName: p.form_name,
    spellLevel: p.spell_level,
    targetSize: p.target_size,
    strBonus: p.str_bonus,
    dexBonus: p.dex_bonus,
    conBonus: p.con_bonus,
    nacBonus: p.nac_bonus,
    flySq: p.fly_sq,
    reachSq: p.reach_sq,
    grantPounce: p.grant_pounce,
    grantGrab: p.grant_grab,
    naturalAttacks: p.natural_attacks.map(mapAttackSpec),
    breathWeapon: p.breath_weapon ? mapAoESpec(p.breath_weapon) : null,
    duration: p.duration,
    uses: p.uses,
  }));

  return {
    name: creature.name,
    cr: creature.cr,
    ctype: creature.ctype,
    size: creature.size,
    footprint: creature.footprint,
    hp: creature.hp,
    ac: creature.ac,
    touchAc: creature.touch_ac,
    flatFootedAc: creature.flat_footed_ac,
    fort: creature.fort,
    ref: creature.ref,
    will: creature.will,
    cmd: creature.cmd,
    initMod: creature.init_mod,
    landSq: creature.land_sq,
    flySq: creature.fly_sq,
    reachSq: creature.reach_sq,
    minReachSq: creature.min_reach_sq,
    meleeFull: creature.melee_full.map(mapAttackSpec),
    meleeSingle: creature.melee_single ? mapAttackSpec(creature.melee_single) : null,
    rangedFull: creature.ranged_full.map(mapAttackSpec),
    rangedSingle: creature.ranged_single ? mapAttackSpec(creature.ranged_single) : null,
    rangedRangeSq: creature.ranged_range_sq,
    aoes,
    controls,
    heals,
    buffs,
    terrains,
    summons,
    polymorphs,
    drAmount: creature.dr_amount,
    drBypass: [...creature.dr_bypass],
    energyResist: creature.energy_resist.map(([k, v]) => [k, v] as const),
    energyImmune: [...creature.energy_immune],
    sr: creature.sr,
    spellImmune: creature.spell_immune,
    precisionImmune: creature.precision_immune,
    mindImmune: creature.mind_immune,
    isIncorporeal: creature.is_incorporeal,
    fastHeal: creature.fast_heal,
    regenAmount: creature.regen_amount,
    regenSuppress: [...creature.regen_suppress],
    hasPounce: creature.has_pounce,
    hasGrab: creature.has_grab,
    hasTrip: creature.has_trip,
    hasSneak: creature.has_sneak,
    sneakDice: creature.sneak_dice,
    aoosPerRound: creature.aoos_per_round,
    acrobaticsMod: creature.acrobatics_mod,
    intVal: creature.int_val,
    intTier: creature.int_tier,
    isMindless: creature.is_mindless,
    knowledgeBonuses: creature.knowledge_bonuses.map(([k, v]) => [k, v] as const),
    moraleRetreatHp: creature.morale_retreat_hp,
    domArch: creature.dom_arch,
    archW: [...creature.arch_w] as [number, number, number, number, number, number],
    appearance: {
      size: creature.appearance.size,
      footprint: creature.appearance.footprint,
      ctypeSilhouette: creature.appearance.ctype_silhouette,
      armorClassVisual: creature.appearance.armor_class_visual,
      weaponVisual: creature.appearance.weapon_visual,
      hasVisibleWings: creature.appearance.has_visible_wings,
    },
    feats: [...creature.feats],
    tags: [...creature.tags],
    constrictDmg: creature.constrict_dmg,
    hasVitalStrike: creature.has_vital_strike,
    useElephantInTheRoom: creature.use_elephant_in_the_room,
    hasSavageCharge: creature.has_savage_charge,
    isEidolon: creature.is_eidolon,
    unmodeledAbilities: extraUnmodeledAbilities,
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Live Foundry Actor/Token -> TacticalUnit Snapshot Adapter              */
/* -------------------------------------------------------------------------- */

export interface LiveTokenSnapshotInput {
  readonly uid: number;
  readonly tokenId?: string;
  readonly actorId?: string;
  readonly team: 0 | 1;
  readonly x: number;
  readonly y: number;
  /** Token elevation in feet (converted to 5-ft `z` squares). */
  readonly elevationFt?: number;
  readonly currentHp?: number;
  readonly actorJson: Record<string, unknown>;
  readonly preparedState?: PreparedActorStateLike;
  readonly activeConditions?: readonly string[];
  readonly activeBuffs?: readonly TacticalActiveBuff[];
  readonly hidden?: boolean;
  readonly prone?: boolean;
  readonly aooLeft?: number;
  readonly grappledTurns?: number;
  readonly debuffTurns?: number;
  readonly unmodeledAbilities?: readonly string[];
}

function detectUnmodeledSpecialAbilities(
  actorJson: Record<string, unknown>,
  spec: TacticalCreatureSpec,
): string[] {
  const modeledNames = new Set<string>(
    [
      ...spec.aoes.map((a) => a.name),
      ...spec.controls.map((c) => c.name),
      ...spec.heals.map((h) => h.name),
      ...spec.buffs.map((b) => b.name),
      ...spec.terrains.map((t) => t.name),
      ...spec.summons.map((s) => s.name),
      ...spec.polymorphs.map((p) => p.name),
    ].map((n) => n.toLowerCase()),
  );
  const items = Array.isArray(actorJson.items) ? actorJson.items : [];
  const unmodeled: string[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name || modeledNames.has(name.toLowerCase())) continue;
    const iType = String(item.type ?? "");
    const iSys = item.system && typeof item.system === "object" ? (item.system as Record<string, unknown>) : {};
    const subType = String(iSys.subType ?? "").toLowerCase();
    const abilityType = String(iSys.abilityType ?? "").toLowerCase();
    if (
      (iType === "feat" && (subType === "misc" || abilityType === "su" || abilityType === "sp"))
      || (iType === "attack" && (subType === "misc" || abilityType === "su" || abilityType === "sp"))
    ) {
      const lower = name.toLowerCase();
      if (["breath", "gaze", "aura", "frightful", "swallow", "trample", "gaze", "web", "channel", "smite", "hex", "stare", "ritual", "curse"].some((k) => lower.includes(k))) {
        unmodeled.push(name);
      }
    }
  }
  return [...new Set(unmodeled)].slice(0, 6);
}

export function buildLiveTacticalUnit(input: LiveTokenSnapshotInput): TacticalUnit {
  const creature = exportPF1NextActorToRoguelikeCreature(
    input.actorJson,
    input.preparedState,
    { activeConditions: input.activeConditions },
  );
  const detected = detectUnmodeledSpecialAbilities(input.actorJson, creatureV2JsonToTacticalSpec(creature));
  const mergedUnmodeled = [...new Set([...(input.unmodeledAbilities ?? []), ...detected])];
  const spec = creatureV2JsonToTacticalSpec(creature, mergedUnmodeled);

  const condSet = new Set<string>([
    ...creature.active_conditions.map((c) => c.toLowerCase()),
    ...(input.activeConditions ?? []).map((c) => c.toLowerCase()),
  ]);

  const sys = input.actorJson.system && typeof input.actorJson.system === "object"
    ? (input.actorJson.system as Record<string, unknown>)
    : {};
  const attrs = sys.attributes && typeof sys.attributes === "object"
    ? (sys.attributes as Record<string, unknown>)
    : {};
  const hpObj = attrs.hp && typeof attrs.hp === "object" ? (attrs.hp as Record<string, unknown>) : {};
  const liveHp = input.currentHp ?? Number(hpObj.value ?? spec.hp);

  return {
    uid: input.uid,
    tokenId: input.tokenId,
    actorId: input.actorId,
    team: input.team,
    spec,
    x: Math.max(0, Math.trunc(input.x)),
    y: Math.max(0, Math.trunc(input.y)),
    z: Math.max(0, Math.round((input.elevationFt ?? 0) / 5)),
    hp: Math.max(0, Math.round(liveHp)),
    aoeUses: spec.aoes.map((a) => a.uses),
    aoeCds: spec.aoes.map(() => 0),
    ctrlUses: spec.controls.map((c) => c.uses),
    healUses: spec.heals.map((h) => h.uses),
    buffUses: spec.buffs.map((b) => b.uses),
    terrainUses: spec.terrains.map((t) => t.uses),
    summonUses: spec.summons.map((s) => s.uses),
    polyUses: spec.polymorphs.map((p) => p.uses),
    activeBuffs: (input.activeBuffs ?? []).map((b) => ({ ...b })),
    debuffTurns: input.debuffTurns ?? (["paralyzed", "stunned", "dazed", "petrified", "unconscious"].some((c) => condSet.has(c)) ? 1 : 0),
    grappledTurns: input.grappledTurns ?? (condSet.has("grappled") || condSet.has("pinned") ? 1 : 0),
    grapplerUid: -1,
    prone: input.prone ?? condSet.has("prone"),
    hidden: input.hidden ?? condSet.has("invisible"),
    readyInterrupt: false,
    chargeAcPen: condSet.has("charging") ? 2 : 0,
    totalDef: condSet.has("total-defense") ? 4 : 0,
    aooLeft: input.aooLeft ?? Math.max(1, spec.aoosPerRound),
    fled: false,
    isSummon: false,
    polymorphedTurns: 0,
    disarmedTurns: 0,
    bombChargesLeft: 99,
    activeConditions: condSet,
    combatConsumables: [],
    canSpendStandard: true,
    isPsychicCaster: false,
    inAntimagicField: condSet.has("antimagic-field"),
    negativeLevels: 0,
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Live Chat / Combat Payload -> TacticalCombatEvent Translator           */
/* -------------------------------------------------------------------------- */

export interface FoundryRollEventPayload {
  readonly roundNum: number;
  readonly kind: "attack" | "damage" | "save" | "buff" | "spell" | "sr" | "dispel" | "regen";
  readonly actorUid: number;
  readonly targetUid?: number;
  readonly rollTotal?: number;
  readonly naturalRoll?: number;
  readonly hit?: boolean;
  readonly isTouch?: boolean;
  readonly damageDealt?: number;
  readonly damageBlocked?: number;
  readonly damageType?: string;
  readonly materials?: readonly string[];
  readonly saveType?: string;
  readonly dc?: number;
  readonly passed?: boolean;
  readonly label?: string;
}

export function translateFoundryRollToCombatEvents(
  payload: FoundryRollEventPayload,
): TacticalCombatEvent[] {
  const events: TacticalCombatEvent[] = [];
  const isNat1 = payload.naturalRoll === 1;
  const isNat20 = payload.naturalRoll === 20;
  const targetUid = payload.targetUid ?? -1;

  if (payload.kind === "attack") {
    events.push({
      roundNum: payload.roundNum,
      kind: "attack",
      actorUid: payload.actorUid,
      targetUid,
      rollTotal: payload.rollTotal ?? 0,
      isNat1,
      isNat20,
      hit: Boolean(payload.hit),
      isTouch: Boolean(payload.isTouch),
      detail: payload.label ?? "",
    });
  } else if (payload.kind === "damage") {
    events.push({
      roundNum: payload.roundNum,
      kind: "damage",
      actorUid: payload.actorUid,
      targetUid,
      dmgDealt: payload.damageDealt ?? 0,
      dmgBlocked: payload.damageBlocked ?? 0,
      dmgType: payload.damageType ?? "",
      materials: payload.materials ?? [],
      detail: payload.label ?? "",
    });
  } else if (payload.kind === "save") {
    events.push({
      roundNum: payload.roundNum,
      kind: "save",
      actorUid: payload.actorUid,
      targetUid,
      saveType: payload.saveType ?? "will",
      dc: payload.dc ?? 15,
      passed: Boolean(payload.passed),
      isNat1,
      isNat20,
      detail: payload.label ?? "",
    });
  } else if (payload.kind === "buff") {
    events.push({
      roundNum: payload.roundNum,
      kind: "cast_buff",
      actorUid: payload.actorUid,
      targetUid,
      detail: payload.label ?? "buff",
    });
  } else if (payload.kind === "spell") {
    events.push({
      roundNum: payload.roundNum,
      kind: "cast_spell",
      actorUid: payload.actorUid,
      targetUid,
      detail: payload.label ?? "spell",
    });
  } else if (payload.kind === "sr") {
    events.push({
      roundNum: payload.roundNum,
      kind: payload.passed ? "sr_pass" : "sr_block",
      actorUid: payload.actorUid,
      targetUid,
      rollTotal: payload.rollTotal ?? 0,
      passed: Boolean(payload.passed),
      isNat1,
      isNat20,
    });
  } else if (payload.kind === "dispel") {
    events.push({
      roundNum: payload.roundNum,
      kind: "dispel",
      actorUid: payload.actorUid,
      targetUid,
      detail: payload.label ?? "magic",
    });
  } else if (payload.kind === "regen") {
    events.push({
      roundNum: payload.roundNum,
      kind: "regen",
      actorUid: payload.actorUid,
      targetUid,
      dmgDealt: payload.damageDealt ?? 0,
      dmgType: payload.damageType ?? "",
      detail: payload.label ?? "tick",
    });
  }

  return events;
}

/* -------------------------------------------------------------------------- */
/*  4. Pre-Encounter GM Strategic Playbook Generator                          */
/* -------------------------------------------------------------------------- */

export interface EncounterUnitStrategyEntry {
  readonly uid: number;
  readonly name: string;
  readonly role: string;
  readonly doctrine: string;
  readonly openingAction: string;
  readonly assignedTarget: string | null;
  readonly moraleNote: string;
  readonly unmodeledAbilities: readonly string[];
}

export interface EncounterStrategyBrief {
  readonly squadDoctrine: string;
  readonly openingSequence: readonly string[];
  readonly targetPriorities: readonly string[];
  readonly synergyNotes: readonly string[];
  readonly moraleSummary: string;
  readonly unitPlans: readonly EncounterUnitStrategyEntry[];
  readonly beliefMode: BeliefBoardMode;
  readonly original_book_verified: false;
}

export function buildEncounterStrategyBrief(input: {
  readonly enemies: readonly TacticalUnit[];
  readonly party: readonly TacticalUnit[];
  readonly bmap?: TacticalBattleMap;
  readonly beliefMode?: BeliefBoardMode;
}): EncounterStrategyBrief {
  const beliefMode = input.beliefMode ?? "blind";
  const allUnits = [...input.party, ...input.enemies];
  const bmap = input.bmap ?? new TacticalBattleMap({ width: 16, height: 16 });
  const board = new BeliefBoardV2(1, beliefMode);
  board.initializeEncounter(input.enemies, input.party);
  const tgrid = new IncrementalThreatGrid(bmap, allUnits);
  const ctrl = new V2TacticalController();

  const aliveEnemies = input.enemies.filter((u) => isUnitAlive(u));
  const aliveParty = input.party.filter((u) => isUnitAlive(u));
  const shadowParty = aliveParty.map((p) => board.buildBeliefShadowUnit(p));
  const partyById = new Map(aliveParty.map((p) => [p.uid, p]));

  const tacticalSquadCount = aliveEnemies.filter((u) => u.spec.intTier >= 3).length;
  const squadDoctrine = tacticalSquadCount >= 2
    ? "Coordinated Squad-HTN (flank lanes, focus-fire discipline, zero-friendly-fire templates)"
    : aliveEnemies.every((u) => u.spec.intTier <= 0)
      ? "Mindless Reflex (direct pursuit, no retreat, no AoO conservation)"
      : "Opportunistic / Solo 2-Ply (individual threat awareness and target selection)";

  const htnMap = aliveEnemies.length > 0
    ? ctrl.htnPrimaryTargets(aliveEnemies[0]!, aliveEnemies, shadowParty)
    : new Map<number, number>();

  // Order enemies by initiative descending to reflect natural Round-1 opener sequence
  const ordered = [...aliveEnemies].sort((a, b) => b.spec.initMod - a.spec.initMod);
  const pendingSet = new Set(ordered.map((u) => u.uid));

  const unitPlans: EncounterUnitStrategyEntry[] = [];
  const openingSequence: string[] = [];

  for (const enemy of ordered) {
    pendingSet.delete(enemy.uid);
    const { receipt } = ctrl.chooseAction(enemy, allUnits, bmap, board, tgrid, 1, true, pendingSet);
    const assignedUid = htnMap.get(enemy.uid);
    const assignedTarget = assignedUid !== undefined ? (partyById.get(assignedUid)?.spec.name ?? null) : null;
    const moraleNote = enemy.spec.moraleRetreatHp > 0
      ? `Retreat below ${Math.round(enemy.spec.moraleRetreatHp * 100)}% HP if outnumbered.`
      : enemy.spec.isMindless
        ? "Fights to destruction (mindless)."
        : "Holds ground unless overridden by GM.";

    unitPlans.push({
      uid: enemy.uid,
      name: enemy.spec.name,
      role: receipt.role,
      doctrine: receipt.doctrine,
      openingAction: receipt.chosenAction,
      assignedTarget,
      moraleNote,
      unmodeledAbilities: receipt.unmodeledAbilities,
    });
    openingSequence.push(`${enemy.spec.name} (${receipt.role}): ${receipt.chosenAction}`);
  }

  // Strictly zero-leak target cues from VisibleAppearance
  const targetPriorities: string[] = [];
  for (const p of aliveParty) {
    const b = board.beliefs.get(p.uid);
    if (!b) continue;
    if (b.inferredCaster) {
      targetPriorities.push(`${p.spec.name}: visible spellcaster silhouette (${p.spec.appearance.armorClassVisual}/${p.spec.appearance.weaponVisual}) — prioritize disruption, AoE, or ranged pressure.`);
    } else if (p.spec.appearance.armorClassVisual === "heavy_armor") {
      targetPriorities.push(`${p.spec.name}: heavy armor frontliner — probe touch AC, saves, or flank rather than trading single hits.`);
    } else {
      targetPriorities.push(`${p.spec.name}: skirmisher profile (${p.spec.appearance.armorClassVisual}) — deny flanking lanes and focus-fire if exposed.`);
    }
  }

  const synergyNotes: string[] = [];
  const hasFlanker = aliveEnemies.some((e) => e.spec.hasSneak || e.spec.tags.includes("pack_flanker"));
  const hasBruiser = aliveEnemies.some((e) => e.spec.meleeSingle !== null && !e.spec.hasSneak);
  if (hasFlanker && hasBruiser) {
    synergyNotes.push("Flank Setup: Have frontline bruisers engage with an open opposite square, and delay flank strikers until the lane opens.");
  }
  if (aliveEnemies.some((e) => e.spec.buffs.some((b) => b.extraAttack || b.targetScope === "allies"))) {
    synergyNotes.push("Round-1 Force Multiplier: Cast squad buffs (such as Haste or Bless) before bruisers commit full attacks.");
  }
  if (aliveEnemies.some((e) => e.spec.heals.length > 0)) {
    synergyNotes.push("Healer Discipline: Reserve healing for allies dropping under ~38% HP to prevent action-economy loss from KOs.");
  }
  if (aliveEnemies.some((e) => e.spec.aoosPerRound === 1 && e.spec.intTier >= 3)) {
    synergyNotes.push("Selective AoO: Intelligent single-AoO creatures should hold their AoO against armored tanks if a visible caster is also threatened.");
  }
  if (aliveEnemies.some((e) => e.spec.flySq > 0)) {
    synergyNotes.push("3D Altitude Advantage: Flying creatures should maintain 15 ft elevation when using breath weapons, spells, or ranged attacks.");
  }

  const retreaters = aliveEnemies.filter((e) => e.spec.moraleRetreatHp > 0);
  const moraleSummary = retreaters.length > 0
    ? `${retreaters.length}/${aliveEnemies.length} creatures have morale retreat thresholds (${retreaters.map((r) => `${r.spec.name} <= ${Math.round(r.spec.moraleRetreatHp * 100)}%`).join(", ")}).`
    : "No creatures carry automatic morale retreat thresholds; use the GM Retreat override if the squad breaks.";

  return {
    squadDoctrine,
    openingSequence,
    targetPriorities,
    synergyNotes,
    moraleSummary,
    unitPlans,
    beliefMode,
    original_book_verified: false,
  };
}
