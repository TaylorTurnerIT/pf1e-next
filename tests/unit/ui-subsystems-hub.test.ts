import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadCompiledRuleIndex } from "../../module/rules/compiled-index";
import {
  SUBSYSTEMS_HUB_APP_CONFIG,
  SUBSYSTEMS_HUB_FLAG_KEY,
  SUBSYSTEMS_HUB_FLAG_SCOPE,
  SUBSYSTEMS_HUB_TEMPLATE,
  createSubsystemsHubState,
  detectRecommendedSubsystemTabs,
  dispatchSubsystemsHubAction,
  prepareSubsystemsHubContext,
  sanitizeSubsystemsHubStateForFlag,
  type SubsystemsHubActorSnapshot,
} from "../../module/ux-next/apps/subsystems-hub";
// @ts-expect-error Wave UI-1B .mjs module intentionally has no sibling .d.mts file yet.
import * as subsystemsHubAppRaw from "../../module/applications/ux-next/alt-subsystems-hub-app.mjs";

const {
  AltSubsystemsHubAppPF,
  buildMythicSurgeChatPayload,
  buildUeLootWhisperPayload,
  openSubsystemsHub,
  postUeLootRollWhisper,
  registerSubsystemsHubUI,
} = subsystemsHubAppRaw as {
  AltSubsystemsHubAppPF: {
    new (options?: Record<string, unknown>): {
      options: { id: string };
      _prepareContext: () => Promise<{ authorized: boolean; loot: unknown }>;
      dispatchAction: (
        action: string | Record<string, unknown>,
        event?: unknown,
        target?: Record<string, unknown>,
      ) => Promise<{ ok: boolean; error: string | null } | null>;
    };
    DEFAULT_OPTIONS: { actions: Record<string, unknown> };
  };
  buildMythicSurgeChatPayload: (
    actor: Record<string, unknown>,
    surgeResult: Record<string, unknown>,
    runtime?: Record<string, unknown>,
  ) => Record<string, unknown> | null;
  buildUeLootWhisperPayload: (
    outcome: Record<string, unknown>,
    runtime?: Record<string, unknown>,
  ) => Record<string, unknown> | null;
  openSubsystemsHub: (
    actor: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => InstanceType<typeof AltSubsystemsHubAppPF> | null;
  postUeLootRollWhisper: (
    outcome: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<unknown>;
  registerSubsystemsHubUI: (runtime?: Record<string, unknown>) => {
    isRegistered: boolean;
    handleHeaderControls: (sheet: Record<string, unknown>, controls: Array<{ action?: string }>) => boolean;
    teardown: () => void;
  };
};

const ROOT = process.cwd();
const OVERRIDES_DIR = path.join(ROOT, "packs/next-overrides");
const HBS_PATH = path.join(ROOT, "public/templates/ux-next/subsystems-hub.hbs");
const CSS_PATH = path.join(ROOT, "css/next/subsystems-hub.css");
const TS_PATH = path.join(ROOT, "module/ux-next/apps/subsystems-hub.ts");

function makeActorSnapshot(
  overrides: Partial<SubsystemsHubActorSnapshot> = {},
): SubsystemsHubActorSnapshot {
  return {
    actorId: "actor-1",
    actorName: "Test Hero",
    actorType: "character",
    totalCharacterLevel: 8,
    currentHp: 64,
    maxHp: 64,
    bab: 6,
    abilities: { str: 14, dex: 14, con: 14, int: 14, wis: 12, cha: 12 },
    saves: { fort: 6, ref: 4, will: 4 },
    skillRanks: 8,
    classes: [{ slug: "fighter", name: "Fighter", level: 8 }],
    feats: [],
    items: [],
    activeConditions: [],
    linkedActors: [{ uuid: "Actor.comp-1", name: "Wolf Companion" }],
    ...overrides,
  };
}

function makeFoundryActorMock(overrides: Record<string, unknown> = {}) {
  const flags: Record<string, Record<string, unknown>> = {};
  return {
    id: "pc-1",
    uuid: "Actor.pc-1",
    name: "Kael",
    type: "character",
    documentName: "Actor",
    isOwner: true,
    flags,
    system: {
      details: { level: { value: 11 }, skillRanks: { value: 11 } },
      attributes: {
        hp: { value: 88, max: 88 },
        bab: { total: 8 },
        savingThrows: { fort: { total: 9 }, ref: { total: 7 }, will: { total: 4 } },
        conditions: {},
      },
      abilities: {
        str: { value: 10 },
        dex: { value: 16 },
        con: { value: 18 },
        int: { value: 14 },
        wis: { value: 12 },
        cha: { value: 12 },
      },
    },
    items: [
      { id: "cls-1", type: "class", name: "Kineticist", system: { tag: "kineticist", level: 11 } },
    ],
    effects: [],
    getFlag(scope: string, key: string) {
      return flags[scope]?.[key];
    },
    async setFlag(scope: string, key: string, value: unknown) {
      flags[scope] ??= {};
      flags[scope][key] = structuredClone(value);
    },
    ...overrides,
  };
}

function makeRuntime({ isGM = false, userId = "u-player" } = {}) {
  const hooks = new Map<string, Array<{ fn: (...args: unknown[]) => unknown; id: number }>>();
  let nextHookId = 1;
  const messages: unknown[] = [];
  const warnings: string[] = [];

  return {
    messages,
    warnings,
    CONST: { DICE_ROLL_MODES: { BLIND: "blindroll" } },
    game: {
      user: { id: userId, isGM },
      users: [
        { id: "u-gm", isGM: true },
        { id: "u-player", isGM: false },
      ],
      actors: [],
    },
    ui: {
      notifications: {
        warn: (msg: string) => warnings.push(msg),
      },
    },
    ChatMessage: {
      create: vi.fn(async (payload: unknown) => {
        messages.push(payload);
        return payload;
      }),
    },
    Hooks: {
      on(name: string, fn: (...args: unknown[]) => unknown) {
        const id = nextHookId++;
        const list = hooks.get(name) ?? [];
        list.push({ fn, id });
        hooks.set(name, list);
        return id;
      },
      off(name: string, idOrFn: number | ((...args: unknown[]) => unknown)) {
        const list = hooks.get(name) ?? [];
        hooks.set(
          name,
          list.filter((entry) => entry.id !== idOrFn && entry.fn !== idOrFn),
        );
      },
      call(name: string, ...args: unknown[]) {
        for (const entry of hooks.get(name) ?? []) {
          entry.fn(...args);
        }
      },
    },
    pf1: {},
  };
}

/** Strict recursive Handlebars syntax & block-balance verifier. */
function validateHandlebarsSyntax(source: string): string[] {
  const errors: string[] = [];
  if (source.includes("{{{")) {
    errors.push("Contains unescaped triple-stache {{{");
  }
  const tokenRegex = /\{\{([\s\S]*?)\}\}/g;
  const stack: string[] = [];
  const blockNames = new Set(["if", "unless", "each", "with"]);
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(source)) !== null) {
    const raw = (match[1] ?? "").trim();
    if (!raw || raw.startsWith("!")) continue;
    if (raw.startsWith("#")) {
      const name = raw.slice(1).split(/\s+/)[0] ?? "";
      if (!blockNames.has(name)) {
        errors.push(`Unsupported/unexpected block helper #${name}`);
      }
      stack.push(name);
    }
    else if (raw === "else") {
      if (stack.length === 0) {
        errors.push("Stray {{else}} outside any block");
      }
    }
    else if (raw.startsWith("/")) {
      const name = raw.slice(1).split(/\s+/)[0] ?? "";
      const top = stack.pop();
      if (top !== name) {
        errors.push(`Mismatched closing block {{/${name}}} (expected {{/${top ?? "none"}}})`);
      }
    }
  }
  if (stack.length > 0) {
    errors.push(`Unclosed Handlebars block(s): ${stack.join(", ")}`);
  }
  return errors;
}

describe("Wave UI-1B: Pure-TS Subsystems Hub Controller & View-Model", () => {
  it("enforces pure TypeScript (zero Foundry/DOM/Node imports) and original_book_verified: false", () => {
    const source = fs.readFileSync(TS_PATH, "utf8");
    expect(source).not.toMatch(/\bfrom\s+["']node:/);
    expect(source).not.toMatch(/\bglobalThis\b|\bdocument\.|\bwindow\.|\bChatMessage\b|\bHooks\b|\bActor\.|\bgame\.user\b/);

    const fighter = makeActorSnapshot();
    const state = createSubsystemsHubState(fighter, { viewerIsGm: false });
    expect(state.original_book_verified).toBe(false);

    const unauthorized = prepareSubsystemsHubContext(fighter, state, {
      authorized: false,
      viewerIsGm: false,
    });
    expect(unauthorized.authorized).toBe(false);
    expect(unauthorized.loot).toBeNull();
    expect(unauthorized.companions).toBeNull();
    expect(unauthorized.original_book_verified).toBe(false);
  });

  it("handles progressive disclosure (recommendedTabs) for Fighter, Kineticist, Druid, and GM", () => {
    const fighter = makeActorSnapshot();
    expect(detectRecommendedSubsystemTabs(fighter, { viewerIsGm: false })).toEqual([]);
    expect(detectRecommendedSubsystemTabs(fighter, { viewerIsGm: true })).toEqual(["loot"]);

    const fighterState = createSubsystemsHubState(fighter, { viewerIsGm: false });
    const fighterCtx = prepareSubsystemsHubContext(fighter, fighterState, {
      authorized: true,
      viewerIsGm: false,
    });
    expect(fighterCtx.showEmptyHint).toBe(true);
    expect(fighterCtx.visibleTabs).toEqual([]);
    expect(fighterCtx.loot).toBeNull();

    // showAllTabs unlocks 3 player tabs, NEVER loot for non-GM
    const toggled = dispatchSubsystemsHubAction(
      fighterState,
      { type: "toggleShowAllTabs" },
      fighter,
      { viewerIsGm: false },
    );
    const expandedCtx = prepareSubsystemsHubContext(fighter, toggled.state, {
      authorized: true,
      viewerIsGm: false,
    });
    expect(expandedCtx.visibleTabs.map((t) => t.id)).toEqual([
      "companions",
      "occult",
      "mythic-tech",
    ]);
    expect(expandedCtx.loot).toBeNull();

    const kineticist = makeActorSnapshot({
      classes: [{ slug: "kineticist", name: "Kineticist", level: 11 }],
    });
    expect(detectRecommendedSubsystemTabs(kineticist, { viewerIsGm: false })).toEqual(["occult"]);

    const druid = makeActorSnapshot({
      classes: [{ slug: "druid", name: "Druid", level: 6 }],
    });
    expect(detectRecommendedSubsystemTabs(druid, { viewerIsGm: false })).toEqual(["companions"]);

    const mythicDruid = makeActorSnapshot({
      classes: [{ slug: "druid", name: "Druid", level: 8 }],
      items: [{ id: "t1", name: "Timeworn Laser Rifle", type: "weapon", isTech: true, isTimeworn: true, capacity: 10, chargesRemaining: 10 }],
    });
    expect(detectRecommendedSubsystemTabs(mythicDruid, { viewerIsGm: true })).toEqual([
      "companions",
      "mythic-tech",
      "loot",
    ]);
  });

  it("evaluates Animal Companion, Familiar, Synthesist fused rules, and Leadership", () => {
    const rangerNoBoon = makeActorSnapshot({
      totalCharacterLevel: 7,
      classes: [
        { slug: "ranger", name: "Ranger", level: 7 },
        { slug: "wizard", name: "Wizard", level: 5 },
      ],
      feats: ["Leadership"],
      abilities: { str: 10, dex: 14, con: 12, int: 16, wis: 12, cha: 14 },
    });
    const deniedBoon = dispatchSubsystemsHubAction(
      createSubsystemsHubState(rangerNoBoon, { viewerIsGm: false }),
      { type: "updateCompanionConfig", hasBoonCompanionOverride: true },
      rangerNoBoon,
    );
    expect(deniedBoon.ok).toBe(false);
    expect(deniedBoon.error).toBe("boon_companion_requires_feat");

    const ranger = makeActorSnapshot({
      totalCharacterLevel: 7,
      classes: [
        { slug: "ranger", name: "Ranger", level: 7 },
        { slug: "wizard", name: "Wizard", level: 5 },
      ],
      feats: ["Leadership", "Boon Companion"],
      abilities: { str: 10, dex: 14, con: 12, int: 16, wis: 12, cha: 14 },
    });
    let state = createSubsystemsHubState(ranger, { viewerIsGm: false });

    // Enable Boon Companion (+4 capped at char level 7: Ranger 7 -> base EDL 4 + 3 = 7)
    const boonRes = dispatchSubsystemsHubAction(
      state,
      { type: "updateCompanionConfig", hasBoonCompanionOverride: true, linkedCompanionUuid: "Actor.comp-1" },
      ranger,
    );
    expect(boonRes.ok).toBe(true);
    state = boonRes.state;

    // Synthesist fused with armor attempt & cure_spell healing violation
    const synthRes = dispatchSubsystemsHubAction(
      state,
      {
        type: "toggleSynthesistFused",
        fused: true,
        wearsPhysicalArmorAttempt: true,
        healAttempt: "cure_spell",
        eidolonMaxHp: 42,
        eidolonAbilities: { str: 20, dex: 16, con: 18, int: 7, wis: 10, cha: 11 },
      },
      ranger,
    );
    expect(synthRes.ok).toBe(true);
    state = synthRes.state;

    const ctx = prepareSubsystemsHubContext(ranger, state, { authorized: true, viewerIsGm: false });
    expect(ctx.companions?.animalCompanion.effectiveDruidLevel).toBe(7);
    expect(ctx.companions?.animalCompanion.boonCompanionBonus).toBe(3);
    expect(ctx.companions?.linkedCompanionUuid).toBe("Actor.comp-1");
    expect(ctx.companions?.familiar.hasFamiliar).toBe(true);
    expect(ctx.companions?.familiar.speakWithMaster).toBe(true);
    expect(ctx.companions?.synthesistState?.fusedAbilities.str).toBe(20);
    expect(ctx.companions?.synthesistState?.fusedAbilities.int).toBe(16);
    expect(ctx.companions?.synthesistState?.tempHpPool).toBe(42);
    expect(ctx.companions?.synthesistState?.effectiveArmorAcBonus).toBe(0);
    expect(ctx.companions?.synthesistState?.sharedActionPool).toEqual({
      standard: 1,
      move: 1,
      swift: 1,
    });
    expect(ctx.companions?.synthesistState?.violations).toContain(
      "synthesist_cannot_wear_armor_while_fused",
    );
    expect(ctx.companions?.synthesistState?.violations).toContain(
      "cure_spell_cannot_heal_synthesist_temp_hp",
    );
    expect(ctx.companions?.leadership.eligible).toBe(true);
    expect(ctx.companions?.leadership.derivedScore).toBe(9);
  });

  it("enforces Kineticist Supercharge, staggered legal boundary, KO rejection, and reset", () => {
    const kin = makeActorSnapshot({
      totalCharacterLevel: 11,
      currentHp: 33,
      maxHp: 88,
      abilities: { str: 10, dex: 16, con: 18, int: 12, wis: 12, cha: 10 },
      classes: [{ slug: "kineticist", name: "Kineticist", level: 11 }],
    });
    let state = createSubsystemsHubState(kin);

    // L11 Supercharge move Gather Power reduces burn by 2 -> raw 3 -> net 1
    const r1 = dispatchSubsystemsHubAction(
      state,
      {
        type: "kineticistAcceptBurn",
        gatherMode: "move",
        rawInfusionBurn: 3,
        rawMetakinesisBurn: 2,
      },
      kin,
    );
    expect(r1.ok).toBe(true);
    state = r1.state;
    // Infusion Spec L11 = 3 -> rawInf 0; meta 2 - Supercharge move 2 = net 0
    expect(state.occult.kineticistCurrentBurn).toBe(0);

    // Accept exact 3 burn => 3 * 11 = 33 nonlethal === 33 currentHp (STAGGERED, LEGAL)
    const staggered = dispatchSubsystemsHubAction(
      state,
      {
        type: "kineticistAcceptBurn",
        gatherMode: "none",
        rawInfusionBurn: 3,
        rawMetakinesisBurn: 3,
      },
      kin,
    );
    expect(staggered.ok).toBe(true);
    state = staggered.state;
    expect(state.occult.kineticistCurrentBurn).toBe(3);

    // One more burn => 4 * 11 = 44 > 33 HP (KO BLOCKED, state unchanged!)
    const ko = dispatchSubsystemsHubAction(
      state,
      {
        type: "kineticistAcceptBurn",
        gatherMode: "none",
        rawInfusionBurn: 3,
        rawMetakinesisBurn: 1,
      },
      kin,
    );
    expect(ko.ok).toBe(false);
    expect(ko.error).toMatch(/burn_nonlethal_ko/);
    expect(ko.state.occult.kineticistCurrentBurn).toBe(3);

    // Reset clears burn cleanly
    const reset = dispatchSubsystemsHubAction(state, { type: "kineticistResetBurn" }, kin);
    expect(reset.ok).toBe(true);
    expect(reset.state.occult.kineticistCurrentBurn).toBe(0);
  });

  it("enforces Psychic, Occultist focus conservation, Mesmerist round cap, and Medium takeover", () => {
    const occultActor = makeActorSnapshot({
      totalCharacterLevel: 6,
      abilities: { str: 10, dex: 12, con: 12, int: 18, wis: 14, cha: 14 },
      classes: [
        { slug: "psychic", name: "Psychic", level: 6 },
        { slug: "occultist", name: "Occultist", level: 6 },
        { slug: "mesmerist", name: "Mesmerist", level: 6 },
        { slug: "medium", name: "Medium", level: 6 },
      ],
      activeConditions: ["shaken"],
    });
    let state = createSubsystemsHubState(occultActor);

    // Psychic blocked by shaken emotion condition
    const psyBlocked = dispatchSubsystemsHubAction(
      state,
      { type: "psychicSpendPhrenic", points: 1 },
      occultActor,
    );
    expect(psyBlocked.ok).toBe(false);
    expect(psyBlocked.error).toMatch(/emotion_component_blocked/);

    // Clear shaken -> Thought uncentered adds +10 DC & phrenic spends cleanly
    const calmActor = { ...occultActor, activeConditions: [] };
    const psyOk = dispatchSubsystemsHubAction(
      state,
      { type: "psychicSpendPhrenic", points: 2, centered: false },
      calmActor,
    );
    expect(psyOk.ok).toBe(true);
    expect((psyOk.result as { thoughtDcPenalty: number }).thoughtDcPenalty).toBe(10);

    // Occultist pool = L6 + INT(+4) = 10; reject over-allocation (11 > 10) and negative
    const occOk = dispatchSubsystemsHubAction(
      psyOk.state,
      { type: "occultistAdjustFocus", school: "abjuration", points: 6 },
      calmActor,
    );
    expect(occOk.ok).toBe(true);
    const occOver = dispatchSubsystemsHubAction(
      occOk.state,
      { type: "occultistAdjustFocus", school: "transmutation", points: 5 },
      calmActor,
    );
    expect(occOver.ok).toBe(false);
    expect(occOver.error).toMatch(/mental_focus_exceeds_pool/);
    expect(occOver.state.occult.occultistAllocations.transmutation).toBe(0);

    // Mesmerist Painful Stare triggers once per round, second blocked
    const stare1 = dispatchSubsystemsHubAction(
      occOk.state,
      { type: "mesmeristTriggerStare", triggerSource: "mesmerist" },
      calmActor,
    );
    expect(stare1.ok).toBe(true);
    const stare2 = dispatchSubsystemsHubAction(
      stare1.state,
      { type: "mesmeristTriggerStare", triggerSource: "ally" },
      calmActor,
    );
    expect(stare2.ok).toBe(false);
    expect(stare2.error).toMatch(/painful_stare_once_per_round_cap/);

    // Medium Spirit Influence climbs to 6 -> NPC takeover lock
    state = stare1.state;
    const medRes = dispatchSubsystemsHubAction(
      state,
      { type: "mediumAdjustInfluence", spirit: "champion", delta: 6 },
      calmActor,
    );
    expect(medRes.ok).toBe(true);
    const medCtx = prepareSubsystemsHubContext(calmActor, medRes.state, { authorized: true });
    expect(medCtx.occult?.mediumResult.spiritPenalty).toBe(-2);
    expect(medCtx.occult?.mediumResult.npcTakeoverLocked).toBe(true);
  });

  it("enforces Mythic power conservation, Tech timeworn glitches, and Cybertech Int cap", () => {
    const hero = makeActorSnapshot({
      abilities: { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      mythicPath: "champion",
      mythicTier: 1,
    });
    let state = createSubsystemsHubState(hero);

    // Tier 1 max power = 3 + 2(1) = 5
    const spendAll = dispatchSubsystemsHubAction(
      state,
      { type: "mythicSpendPower", cost: 5 },
      hero,
    );
    expect(spendAll.ok).toBe(true);
    state = spendAll.state;

    const underflow = dispatchSubsystemsHubAction(
      state,
      { type: "mythicSpendPower", cost: 1 },
      hero,
    );
    expect(underflow.ok).toBe(false);
    expect(underflow.error).toMatch(/Insufficient mythic power/);
    expect(underflow.state.mythicTech.mythicPowerSpent).toBe(5);

    const rested = dispatchSubsystemsHubAction(state, { type: "mythicRestPool" }, hero);
    expect(rested.ok).toBe(true);
    const surge = dispatchSubsystemsHubAction(
      rested.state,
      { type: "mythicRollSurge", rolledValue: 4 },
      hero,
    );
    expect(surge.ok).toBe(true);
    expect(surge.state.mythicTech.mythicPowerSpent).toBe(1);
    expect(surge.state.mythicTech.lastSurgeRoll).toEqual({
      tier: 1,
      die: "1d6",
      rolledValue: 4,
    });

    // Timeworn glitch roll 1 -> outcome 30 (drain extra charge)
    const tech = dispatchSubsystemsHubAction(
      surge.state,
      {
        type: "techUseCharge",
        capacity: 10,
        chargesRemaining: 10,
        cost: 1,
        isTimeworn: true,
        glitchRoll: 1,
        glitchOutcomeRoll: 30,
      },
      hero,
    );
    expect(tech.ok).toBe(true);
    expect(tech.state.mythicTech.techChargesRemaining).toBe(8);

    // Timeworn item cannot recharge
    const recharge = dispatchSubsystemsHubAction(
      tech.state,
      { type: "techUseCharge", resetCharges: true, isTimeworn: true },
      hero,
    );
    expect(recharge.ok).toBe(false);
    expect(recharge.error).toBe("timeworn_item_cannot_recharge");

    // Cybertech TG p. 36 cap is max(Con 14, Int 10) = 14: 11 pts legal, 15 pts rejected
    const cyberLegal = dispatchSubsystemsHubAction(
      tech.state,
      {
        type: "techUpdateImplants",
        implants: [
          { name: "Cyberarm", implantPoints: 6, slot: "arm" },
          { name: "Skillslot", implantPoints: 5, slot: "brain" },
        ],
      },
      hero,
    );
    expect(cyberLegal.ok).toBe(true);

    const cyberOver = dispatchSubsystemsHubAction(
      cyberLegal.state,
      {
        type: "techUpdateImplants",
        implants: [
          { name: "Cyberarm", implantPoints: 8, slot: "arm" },
          { name: "Skillslot", implantPoints: 7, slot: "brain" },
        ],
      },
      hero,
    );
    expect(cyberOver.ok).toBe(false);
    expect(cyberOver.error).toMatch(/exceeds max\(Con 14, Int 10\) capacity \(14\)/);
  });

  it("gates the 269 compiled UE Loot tables strictly to GM users (non-GM rejected)", async () => {
    const index = await loadCompiledRuleIndex((filename) =>
      JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, filename), "utf8")),
    );
    const ueTables = index.getAllCompiledUltimateEquipmentTables();
    expect(ueTables.length).toBe(269);

    const hero = makeActorSnapshot();
    const playerState = createSubsystemsHubState(hero, { viewerIsGm: false });

    // Non-GM switching to loot or rolling is strictly rejected
    const deniedTab = dispatchSubsystemsHubAction(
      playerState,
      { type: "switchSubsystemTab", tab: "loot" },
      hero,
      { viewerIsGm: false, ueTables },
    );
    expect(deniedTab.ok).toBe(false);
    expect(deniedTab.error).toBe("gm_only_loot_roller_denied");

    const deniedRoll = dispatchSubsystemsHubAction(
      playerState,
      { type: "rollUeLootTable", tableId: ueTables[0]!.id, seed: 42 },
      hero,
      { viewerIsGm: false, ueTables },
    );
    expect(deniedRoll.ok).toBe(false);
    expect(deniedRoll.error).toBe("gm_only_loot_roller_denied");

    // GM rolls deterministically over real compiled table
    const gmState = createSubsystemsHubState(hero, { viewerIsGm: true });
    const rollA = dispatchSubsystemsHubAction(
      gmState,
      { type: "rollUeLootTable", tableId: ueTables[0]!.id, seed: 1337 },
      hero,
      {
        viewerIsGm: true,
        ueTables,
        tableLookup: (id) => index.getCompiledUltimateEquipmentTable(id),
      },
    );
    const rollB = dispatchSubsystemsHubAction(
      gmState,
      { type: "rollUeLootTable", tableId: ueTables[0]!.id, seed: 1337 },
      hero,
      {
        viewerIsGm: true,
        ueTables,
        tableLookup: (id) => index.getCompiledUltimateEquipmentTable(id),
      },
    );
    expect(rollA.ok).toBe(true);
    expect(rollA.result).toEqual(rollB.result);

    // Flag sanitizer strips GM loot data completely
    const sanitized = sanitizeSubsystemsHubStateForFlag(rollA.state);
    expect(sanitized.activeTab).not.toBe("loot");
    expect(sanitized.loot.lastOutcome).toBeNull();
    expect(sanitized.loot.selectedTableId).toBeNull();

    // Unseeded consecutive live GM clicks use real random seeds (distinct positive ints, not sequential 1 -> 2)
    const unseeded1 = dispatchSubsystemsHubAction(
      gmState,
      { type: "rollUeLootTable", tableId: ueTables[0]!.id },
      hero,
      {
        viewerIsGm: true,
        ueTables,
        tableLookup: (id) => index.getCompiledUltimateEquipmentTable(id),
      },
    );
    expect(unseeded1.ok).toBe(true);
    expect(unseeded1.state.loot.lastSeed).toBeGreaterThan(0);
    const unseeded2 = dispatchSubsystemsHubAction(
      unseeded1.state,
      { type: "rollUeLootTable", tableId: ueTables[0]!.id },
      hero,
      {
        viewerIsGm: true,
        ueTables,
        tableLookup: (id) => index.getCompiledUltimateEquipmentTable(id),
      },
    );
    expect(unseeded2.ok).toBe(true);
    expect(unseeded2.state.loot.lastSeed).toBeGreaterThan(0);
    expect(unseeded2.state.loot.lastSeed).not.toBe(unseeded1.state.loot.lastSeed);
  });
});

describe("Wave UI-1B: Foundry ApplicationV2 Bridge, Privacy, Registration & Template Syntax", () => {
  it("enforces owner/GM authorization, persists flag without GM loot, and whispers UE rolls blind", async () => {
    const actor = makeFoundryActorMock({ isOwner: false });
    const playerRuntime = makeRuntime({ isGM: false, userId: "u-stranger" });

    // Non-owner, non-GM strictly denied
    expect(openSubsystemsHub(actor, { runtime: playerRuntime })).toBeNull();
    const deniedApp = new AltSubsystemsHubAppPF({ actor, runtime: playerRuntime });
    const deniedCtx = await deniedApp._prepareContext();
    expect(deniedCtx.authorized).toBe(false);
    expect(deniedCtx.loot).toBeNull();
    expect(await deniedApp.dispatchAction("kineticistResetBurn")).toBeNull();

    // Owner allowed to mutate PC state under flags["pf1-next"].subsystemsHub
    const ownerActor = makeFoundryActorMock({ isOwner: true });
    const ownerRuntime = makeRuntime({ isGM: false, userId: "u-player" });
    const ownerApp = openSubsystemsHub(ownerActor, { runtime: ownerRuntime, freshInstance: true })!;
    expect(ownerApp).not.toBeNull();
    expect(ownerApp.options.id).toBe(`${SUBSYSTEMS_HUB_APP_CONFIG.id}-${ownerActor.id}`);

    const acceptRes = await ownerApp.dispatchAction("kineticistAcceptBurn", {}, {
      dataset: { gatherMode: "none", rawInfusionBurn: "3", rawMetakinesisBurn: "1" },
    });
    expect(acceptRes?.ok).toBe(true);
    const savedFlag = ownerActor.getFlag(SUBSYSTEMS_HUB_FLAG_SCOPE, SUBSYSTEMS_HUB_FLAG_KEY) as Record<string, unknown>;
    expect(savedFlag).toBeTruthy();
    expect((savedFlag.loot as { lastOutcome: unknown }).lastOutcome).toBeNull();

    // Owner denied GM loot roll
    const ownerLootDeny = await ownerApp.dispatchAction("rollUeLootTable", {}, {
      dataset: { tableId: "any" },
    });
    expect(ownerLootDeny?.ok).toBe(false);
    expect(ownerLootDeny?.error).toBe("gm_only_loot_roller_denied");

    // GM whisper payload strict check + non-GM returns null
    const sampleOutcome = {
      ok: true,
      tableId: "t1",
      tableName: "Minor Weapons",
      rolledValue: 12,
      result: { id: "r1", range: [1, 20], weight: 1, type: "text", name: "+1 Longsword", text: null, documentCollection: null, documentId: null, documentUuid: null },
      subTableOutcome: null,
      chain: ["t1"],
      original_book_verified: false,
    };
    expect(buildUeLootWhisperPayload(sampleOutcome, ownerRuntime)).toBeNull();
    const gmRuntime = makeRuntime({ isGM: true, userId: "u-gm" });
    const whisperPayload = buildUeLootWhisperPayload(sampleOutcome, gmRuntime) as Record<string, unknown>;
    expect(whisperPayload.blind).toBe(true);
    expect(whisperPayload.rollMode).toBe("blindroll");
    expect(whisperPayload.whisper).toEqual(["u-gm"]);
    await postUeLootRollWhisper(sampleOutcome, { runtime: gmRuntime });
    expect(gmRuntime.ChatMessage.create).toHaveBeenCalledTimes(1);

    // Mythic surge chat payload owner/GM gated
    expect(buildMythicSurgeChatPayload(actor, { ok: true, tier: 1, surgeDie: "1d6", bonus: 5 }, playerRuntime)).toBeNull();
    expect(buildMythicSurgeChatPayload(ownerActor, { ok: true, tier: 1, surgeDie: "1d6", bonus: 5 }, ownerRuntime)).not.toBeNull();
  });

  it("registers pf1.applications API, header controls, refresh hooks, and tears down cleanly", () => {
    const runtime = makeRuntime({ isGM: true, userId: "u-gm" });
    const controller = registerSubsystemsHubUI(runtime);

    expect(controller.isRegistered).toBe(true);
    expect((runtime.pf1 as { applications: { actor: { AltSubsystemsHubAppPF: unknown }; openSubsystemsHub: unknown } }).applications.actor.AltSubsystemsHubAppPF).toBe(AltSubsystemsHubAppPF);
    expect(typeof (runtime.pf1 as { applications: { openSubsystemsHub: unknown } }).applications.openSubsystemsHub).toBe("function");

    const actor = makeFoundryActorMock({ isOwner: true });
    const controls: Array<{ action?: string }> = [];
    expect(controller.handleHeaderControls({ document: actor }, controls)).toBe(true);
    expect(controls.some((c) => c.action === SUBSYSTEMS_HUB_APP_CONFIG.headerControlAction)).toBe(true);

    controller.teardown();
    expect(controller.isRegistered).toBe(false);
  });

  it("passes strict Handlebars syntax check, matches all DEFAULT_OPTIONS.actions, and follows unslop CSS rules", async () => {
    const hbs = fs.readFileSync(HBS_PATH, "utf8");
    expect(SUBSYSTEMS_HUB_TEMPLATE).toBe("systems/pf1-next/templates/ux-next/subsystems-hub.hbs");
    expect(validateHandlebarsSyntax(hbs)).toEqual([]);
    expect(hbs).toContain("{{#if authorized}}");
    expect(hbs).toContain("{{#if viewerIsGm}}");
    expect(hbs).toContain('data-original-book-verified="false"');
    expect(hbs).not.toMatch(/>[^<]*original_book_verified[^<]*</);
    expect(hbs).not.toContain("Compiled reference data");
    expect(hbs).not.toContain("verify against official Paizo sourcebooks");
    expect(hbs).not.toMatch(/\bstyle\s*=/i);
    expect(hbs).not.toMatch(/\btitle\s*=/i);
    expect(SUBSYSTEMS_HUB_APP_CONFIG.classes).toContain("pf1n-app");
    expect(SUBSYSTEMS_HUB_APP_CONFIG.classes).toContain("is-shell-managed");
    expect(SUBSYSTEMS_HUB_APP_CONFIG.classes).not.toContain("pf1alt");
    expect(SUBSYSTEMS_HUB_APP_CONFIG.classes).not.toContain("app");

    // Verify zero fabricated "Timeworn Battery" and clean disabled flags on Fighter
    const fighterSnap = makeActorSnapshot();
    const fighterSt = createSubsystemsHubState(fighterSnap, { viewerIsGm: true });
    const fighterCtx = prepareSubsystemsHubContext(fighterSnap, fighterSt, {
      authorized: true,
      viewerIsGm: true,
      ueTables: Array.from({ length: 65 }, (_, i) => ({
        id: `tbl${String(i).padStart(13, "0")}`,
        uuid: `Compendium.pf1-next.rolltables.RollTable.tbl${String(i).padStart(13, "0")}`,
        name: `Table ${i + 1} (y7aKlmUJ8DQV1UaB)`,
        formula: "1d100",
        replacement: true,
        results: [],
      })),
    });
    expect(fighterCtx.mythicTech?.hasTechItem).toBe(false);
    expect(fighterCtx.mythicTech?.techItemName).toBe("");
    expect(fighterCtx.mythicTech?.canUseTechCharge).toBe(false);
    expect(fighterCtx.mythicTech?.canSpendMythicPower).toBe(false);
    expect(fighterCtx.occult?.canAcceptBurn).toBe(false);
    expect(fighterCtx.occult?.canSpendPhrenic).toBe(false);
    expect(fighterCtx.loot?.isTruncated).toBe(true);
    expect(fighterCtx.loot?.page).toBe(1);
    expect(fighterCtx.loot?.totalPages).toBe(7);
    expect(fighterCtx.loot?.displayedTableCount).toBe(10);
    expect(fighterCtx.loot?.truncationNotice).toBe("Page 1 / 7 · 1–10 of 65 tables");
    expect(fighterCtx.loot?.tables[0]?.name).toBe("Table 1");

    const templateActions = new Set(
      Array.from(hbs.matchAll(/data-action="([^"]+)"/g)).map((m) => m[1]!),
    );
    const registeredActions = new Set(
      Object.keys(AltSubsystemsHubAppPF.DEFAULT_OPTIONS.actions),
    );
    const requiredActions = [
      "switchSubsystemTab",
      "toggleShowAllTabs",
      "updateCompanionConfig",
      "toggleSynthesistFused",
      "kineticistAcceptBurn",
      "kineticistResetBurn",
      "psychicSpendPhrenic",
      "occultistAdjustFocus",
      "mesmeristTriggerStare",
      "mediumAdjustInfluence",
      "mythicSpendPower",
      "mythicRestPool",
      "techUseCharge",
      "rollUeLootTable",
      "lootSetPage",
    ];
    for (const action of requiredActions) {
      expect(templateActions.has(action), `Missing data-action="${action}" in template`).toBe(true);
      expect(registeredActions.has(action), `Missing handler "${action}" in DEFAULT_OPTIONS.actions`).toBe(true);
    }
    expect(templateActions).toEqual(registeredActions);

    // GM switching to "loot" tab does NOT call actor.setFlag (Zero-Wire hygiene)
    const setFlagSpy = vi.fn(async (_s: string, _k: string, _v: unknown) => {});
    const gmActor = makeFoundryActorMock({ isOwner: true, setFlag: setFlagSpy });
    const gmFocusTarget = { isConnected: true, focus: vi.fn() };
    const gmFocusRuntime = makeRuntime({ isGM: true, userId: "u-gm" }) as Record<string, unknown>;
    gmFocusRuntime.document = { activeElement: gmFocusTarget };
    const gmApp = openSubsystemsHub(gmActor, { runtime: gmFocusRuntime, freshInstance: true }) as unknown as {
      dispatchAction: (action: string, event?: unknown, target?: Record<string, unknown>) => Promise<{ ok: boolean } | null>;
      _onClose: (options?: unknown) => void;
    };
    const lootSwitch = await gmApp.dispatchAction("switchSubsystemTab", {}, { dataset: { tab: "loot" } });
    expect(lootSwitch?.ok).toBe(true);
    expect(setFlagSpy).not.toHaveBeenCalled();

    // Closing restores focus to the previously focused connected element
    gmApp._onClose({});
    expect(gmFocusTarget.focus).toHaveBeenCalledTimes(1);

    // Unslop CSS check (#442 / #447 / #450): strictly token-based, container queries for floating windows,
    // zero raw hex/rgb, zero transition:all, hover gated, reduced-motion honored, focus-visible present.
    expect(hbs).not.toMatch(/<svg\b/i);
    const css = fs.readFileSync(CSS_PATH, "utf8");
    const strippedCss = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(strippedCss).not.toMatch(/--sub-/);
    expect(strippedCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(strippedCss).not.toMatch(/\brgba?\s*\(/i);
    expect(strippedCss).not.toMatch(/\bhsla?\s*\(/i);
    expect(strippedCss).not.toMatch(/999px/i);
    expect(strippedCss).not.toMatch(/\bopacity\s*:\s*0?\.\d+/i);
    expect(strippedCss).not.toMatch(/transition\s*:\s*all\b/i);
    expect(strippedCss).not.toMatch(/\.pf1-subsystems-focus-list\s*\{[^}]*(?:overflow-y\s*:\s*auto|max-height\s*:)/i);
    expect(strippedCss).toContain("var(--pf1n-");
    expect(strippedCss).toContain("font-variant-numeric: tabular-nums");
    expect(strippedCss).toContain("min-width: 0");
    expect(strippedCss).toContain("container-type: inline-size");
    expect(strippedCss).toContain("@container (max-width: 680px)");
    expect(strippedCss).toContain("@container (max-width: 520px)");
    expect(strippedCss).toContain(":focus-visible");
    expect(strippedCss).toContain(":active");
    expect(strippedCss).toContain("@media (hover: hover) and (pointer: fine)");
    expect(strippedCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(strippedCss).toContain("@media (max-width: 520px)");
  });
});
