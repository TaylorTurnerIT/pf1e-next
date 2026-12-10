import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyArchetypesToLiveActor,
  computeActorArchetypePlan,
  rollbackLastArchetypeApplication,
  syncActorArchetypesOnLevelChange,
  validateActorArchetypeSelection,
  type LiveActorItemLike,
  type LiveActorLike,
} from "../../module/ux-next/apps/actor-archetype-service";
import {
  buildSequentialMultiHitPlan,
  checkUndoDrift,
  evaluateSelfDamageGuard,
  resolveApplyModeAdjustment,
} from "../../module/ux-next/chat/apply-history";
import {
  buildReachPivotChip,
  evaluateConditionLegalityGates,
  evaluateShieldGripStep,
  evaluateTargetBoundModes,
  evaluateZeroAmmoContinuity,
  filterStancesForStrike,
  findMatchingSpellRecallItem,
} from "../../module/ux-next/sheets/friction-helpers";
import {
  buildAttackChatCardContext,
  createSequenceRng,
  resolveAction,
} from "../../module/combat-next/action-resolver";
import {
  extractChatActionPayload,
  handlePF1NextChatAction,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/public-privacy-serializer";
import {
  createCompiledRuleIndex,
  getDefaultCompiledRuleIndex,
  setDefaultCompiledRuleIndex,
  type CompiledArchetypeRulesPack,
} from "../../module/rules/compiled-index";

beforeAll(() => {
  const archPath = path.resolve(process.cwd(), "packs/next-overrides/compiled_archetype_rules.json");
  const archetypeRules = JSON.parse(fs.readFileSync(archPath, "utf8")) as CompiledArchetypeRulesPack;
  setDefaultCompiledRuleIndex(createCompiledRuleIndex({ archetypeRules }));
});

interface MockItem {
  id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  flags: Record<string, Record<string, unknown>>;
}

function setNestedPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!cur[key] || typeof cur[key] !== "object") cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1]!;
  if (last.startsWith("-=")) {
    delete cur[last.slice(2)];
  } else {
    cur[last] = value;
  }
}

function createMockLiveActor(options: {
  id?: string;
  name?: string;
  items: MockItem[];
  failOnCreate?: boolean;
}): LiveActorLike & { _items: MockItem[]; _flags: Record<string, Record<string, unknown>> } {
  const store = options.items.map((i) => ({
    ...i,
    system: structuredClone(i.system),
    flags: structuredClone(i.flags ?? {}),
  }));
  const flags: Record<string, Record<string, unknown>> = { "pf1-next": {} };
  let nextSeq = 1;

  const itemsIterable = {
    [Symbol.iterator]: () => store[Symbol.iterator](),
    get: (id: string) => store.find((i) => i.id === id),
  };

  return {
    id: options.id ?? "actor-1",
    uuid: `Actor.${options.id ?? "actor-1"}`,
    name: options.name ?? "Test Hero",
    isOwner: true,
    items: itemsIterable as unknown as LiveActorLike["items"],
    flags,
    _items: store,
    _flags: flags,
    getFlag(scope: string, key: string) {
      return flags[scope]?.[key];
    },
    async setFlag(scope: string, key: string, value: unknown) {
      flags[scope] ??= {};
      flags[scope]![key] = structuredClone(value);
    },
    async updateEmbeddedDocuments(_type: string, updates: Record<string, unknown>[]) {
      for (const u of updates) {
        const doc = store.find((i) => i.id === String(u._id));
        if (!doc) continue;
        for (const [k, v] of Object.entries(u)) {
          if (k === "_id") continue;
          setNestedPath(doc as unknown as Record<string, unknown>, k, v);
        }
      }
      return [];
    },
    async createEmbeddedDocuments(_type: string, creations: Record<string, unknown>[]) {
      if (options.failOnCreate) {
        throw new Error("Simulated Foundry DB failure during createEmbeddedDocuments");
      }
      const created: LiveActorItemLike[] = [];
      for (const c of creations) {
        const doc: MockItem = {
          id: `created-${nextSeq++}`,
          name: String(c.name ?? "Feature"),
          type: String(c.type ?? "feat"),
          system: structuredClone((c.system as Record<string, unknown>) ?? {}),
          flags: structuredClone((c.flags as Record<string, Record<string, unknown>>) ?? {}),
        };
        store.push(doc);
        created.push(doc as unknown as LiveActorItemLike);
      }
      return created;
    },
    async deleteEmbeddedDocuments(_type: string, ids: string[]) {
      const idSet = new Set(ids);
      for (let i = store.length - 1; i >= 0; i -= 1) {
        if (idSet.has(store[i]!.id)) store.splice(i, 1);
      }
      return ids;
    },
  };
}

describe("Track A Step 7 — Live Actor Archetype Application Service", () => {
  it("Cave Druid delays Wild Shape at L5 and auto-unlocks it on level-up to L6", async () => {
    const index = getDefaultCompiledRuleIndex();
    const caveDruid = index.getAllCompiledArchetypes().find((a) => a.archetypeId.includes("cave-druid"));
    expect(caveDruid).toBeDefined();

    const actor = createMockLiveActor({
      name: "Oozeshaper",
      items: [
        { id: "cls-druid", name: "Druid", type: "class", system: { tag: "druid", level: 5 }, flags: {} },
        {
          id: "feat-ws",
          name: "Wild Shape",
          type: "feat",
          system: { subType: "classFeat", tag: "wildShape", disabled: false, associations: { classes: ["druid"] } },
          flags: { "pf1-next": { featureTag: "class_feature:druid:wild_shape" } },
        },
      ],
    });

    const resL5 = await applyArchetypesToLiveActor(actor, [caveDruid!.archetypeId]);
    expect(resL5.applied).toBe(true);
    expect(resL5.rolledBack).toBe(false);
    const wsL5 = actor._items.find((i) => i.id === "feat-ws")!;
    expect(wsL5.system.disabled).toBe(true);
    expect(wsL5.flags["pf1-next"]?.delayedUntilLevel).toBe(6);

    // Idempotent no-op sync at L5 does not add duplicate rollback snapshots
    const histBefore = (actor._flags["pf1-next"]?.archetypeHistory as unknown[]).length;
    const noopRes = await syncActorArchetypesOnLevelChange(actor);
    expect(noopRes?.applied).toBe(true);
    expect(noopRes?.snapshotId).toBeNull();
    expect((actor._flags["pf1-next"]?.archetypeHistory as unknown[]).length).toBe(histBefore);

    // Level up Druid to 6 -> sync automatically unlocks Wild Shape!
    actor._items.find((i) => i.id === "cls-druid")!.system.level = 6;
    const resL6 = await syncActorArchetypesOnLevelChange(actor);
    expect(resL6?.applied).toBe(true);
    expect(actor._items.find((i) => i.id === "feat-ws")!.system.disabled).toBe(false);
  });

  it("Vivisectionist suppresses Bomb non-destructively, creates managed features, and rolls back cleanly", async () => {
    const index = getDefaultCompiledRuleIndex();
    const vivi = index.getAllCompiledArchetypes().find((a) => a.archetypeId.includes("vivisectionist"));
    expect(vivi).toBeDefined();

    const actor = createMockLiveActor({
      name: "Vivi",
      items: [
        { id: "cls-alch", name: "Alchemist", type: "class", system: { tag: "alchemist", level: 4 }, flags: {} },
        {
          id: "feat-bomb",
          name: "Bomb",
          type: "feat",
          system: { subType: "classFeat", tag: "bomb", disabled: false, associations: { classes: ["alchemist"] } },
          flags: { "pf1-next": { featureTag: "class_feature:alchemist:bomb" } },
        },
      ],
    });

    const outcome = await applyArchetypesToLiveActor(actor, [vivi!.archetypeId]);
    expect(outcome.applied).toBe(true);
    expect(actor._items.find((i) => i.id === "feat-bomb")!.system.disabled).toBe(true);
    expect(actor._items.find((i) => i.id === "feat-bomb")!.flags["pf1-next"]?.replacedByArchetype).toBe(vivi!.archetypeId);
    const managedItems = actor._items.filter((i) => i.flags["pf1-next"]?.archetypeManaged === true);
    expect(managedItems.length).toBeGreaterThan(0);

    const rollback = await rollbackLastArchetypeApplication(actor);
    expect(rollback.restored).toBe(true);
    expect(actor._items.find((i) => i.id === "feat-bomb")!.system.disabled).toBe(false);
    expect(actor._items.filter((i) => i.flags["pf1-next"]?.archetypeManaged === true).length).toBe(0);
    expect(actor._flags["pf1-next"]?.activeArchetypeIds).toEqual([]);
  });

  it("blocks incompatible Unchained Monk archetypes and overlapping archetype conflicts with zero mutations", async () => {
    const index = getDefaultCompiledRuleIndex();
    const zenArcher = index.getAllCompiledArchetypes().find((a) => a.archetypeId.includes("zen-archer"));
    expect(zenArcher).toBeDefined();

    const uMonk = createMockLiveActor({
      name: "Unchained",
      items: [
        { id: "cls-umonk", name: "Monk (Unchained)", type: "class", system: { tag: "unchained-monk", level: 5 }, flags: {} },
      ],
    });
    const validation = validateActorArchetypeSelection(uMonk, [zenArcher!.archetypeId]);
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => /unchained monk/i.test(e))).toBe(true);

    const fighterArchs = index.getAllCompiledArchetypes().filter((a) => a.baseClassTag === "fighter" && a.rule.replaces.length > 0);
    // Find any two fighter archetypes replacing the same feature (e.g. armor_training / weapon_training)
    let conflictPair: [string, string] | null = null;
    for (let i = 0; i < fighterArchs.length && !conflictPair; i += 1) {
      for (let j = i + 1; j < fighterArchs.length && !conflictPair; j += 1) {
        const a = fighterArchs[i]!;
        const b = fighterArchs[j]!;
        const aTags = new Set(a.rule.replaces.map((r) => r.featureTag));
        if (b.rule.replaces.some((r) => aTags.has(r.featureTag))) {
          conflictPair = [a.archetypeId, b.archetypeId];
        }
      }
    }
    expect(conflictPair).not.toBeNull();
    const fighter = createMockLiveActor({
      name: "Fighter",
      items: [{ id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 8 }, flags: {} }],
    });
    const res = await applyArchetypesToLiveActor(fighter, conflictPair!);
    expect(res.applied).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(fighter._flags["pf1-next"]?.activeArchetypeIds).toBeUndefined();
  });

  it("atomically rolls back prior item updates if createEmbeddedDocuments throws mid-transaction", async () => {
    const index = getDefaultCompiledRuleIndex();
    const vivi = index.getAllCompiledArchetypes().find((a) => a.archetypeId.includes("vivisectionist"));
    expect(vivi).toBeDefined();

    const actor = createMockLiveActor({
      name: "Failing DB Actor",
      failOnCreate: true,
      items: [
        { id: "cls-alch", name: "Alchemist", type: "class", system: { tag: "alchemist", level: 4 }, flags: {} },
        {
          id: "feat-bomb",
          name: "Bomb",
          type: "feat",
          system: { subType: "classFeat", tag: "bomb", disabled: false, associations: { classes: ["alchemist"] } },
          flags: { "pf1-next": { featureTag: "class_feature:alchemist:bomb" } },
        },
      ],
    });

    const plan = computeActorArchetypePlan(actor, [vivi!.archetypeId]);
    expect(plan.itemsToCreate.length).toBeGreaterThan(0);

    const outcome = await applyArchetypesToLiveActor(actor, [vivi!.archetypeId]);
    expect(outcome.applied).toBe(false);
    expect(outcome.rolledBack).toBe(true);
    // Bomb AND class activeArchetypes must be restored back to pre-mutation state after rollback!
    expect(actor._items.find((i) => i.id === "feat-bomb")!.system.disabled).toBe(false);
    expect(actor._items.find((i) => i.id === "feat-bomb")!.flags["pf1-next"]?.replacedByArchetype).toBeUndefined();
    expect(actor._items.find((i) => i.id === "cls-alch")!.flags["pf1-next"]?.activeArchetypes).toBeUndefined();
  });
});

describe("Track A Step 7 — Smart Apply Cluster, Multi-Hit DR, Self-Guard & Undo", () => {
  it("builds sequential per-hit Apply All plan when >= 2 hits and Clustered Shots is off", () => {
    const plan = buildSequentialMultiHitPlan(
      [
        { attackIndex: 0, hit: true, rawTotal: 14, postDrTotal: 9 },
        { attackIndex: 1, hit: false, rawTotal: 0, postDrTotal: 0 },
        { attackIndex: 2, hit: true, rawTotal: 12, postDrTotal: 7 },
      ],
      { clusteredShotsApplied: false, gmPrivacyMode: true, viewerIsGM: true },
    );
    expect(plan.eligible).toBe(true);
    expect(plan.sequentialPerHit).toBe(true);
    expect(plan.orderedAttackIndices).toEqual([0, 2]);
    expect(plan.displayTotal).toBe(16);
    expect(plan.buttonLabel).toContain("2 hits");

    // Player privacy view uses raw total (26), never post-DR total (16)
    const playerPlan = buildSequentialMultiHitPlan(
      [
        { attackIndex: 0, hit: true, rawTotal: 14, postDrTotal: 9 },
        { attackIndex: 2, hit: true, rawTotal: 12, postDrTotal: 7 },
      ],
      { clusteredShotsApplied: false, gmPrivacyMode: true, viewerIsGM: false },
    );
    expect(playerPlan.displayTotal).toBe(26);

    // Clustered Shots disables Apply All because clusteredSummary already applies pooled DR
    const clusteredPlan = buildSequentialMultiHitPlan(
      [
        { attackIndex: 0, hit: true, rawTotal: 14, postDrTotal: 14 },
        { attackIndex: 1, hit: true, rawTotal: 12, postDrTotal: 12 },
      ],
      { clusteredShotsApplied: true, gmPrivacyMode: false, viewerIsGM: true },
    );
    expect(clusteredPlan.eligible).toBe(false);
  });

  it("exposes applyAllSummary on multi-hit attack cards and executes heal/nonlethal/x2 modes cleanly", async () => {
    const res = resolveAction({
      actionName: "Longsword Full Attack",
      attackKind: "melee",
      baseAttackBonus: 11,
      bab: 11,
      fullAttack: true,
      damageInstances: [{ formula: "1d8+6", damageType: "slashing", category: "weapon-base" }],
      target: {
        tokenId: "tok-orc",
        name: "Orc",
        ac: 15,
        touchAc: 11,
        flatFootedAc: 14,
      },
      gmPrivacyMode: false,
      rng: createSequenceRng([15, 6, 14, 5, 2]),
    });
    const ctx = buildAttackChatCardContext(res, { isGM: true });
    expect(ctx.applyAllSummary?.eligible).toBe(true);
    expect(ctx.applyAllSummary?.sequentialPerHit).toBe(true);
    expect(ctx.applyAllSummary?.orderedAttackIndices.length).toBeGreaterThanOrEqual(2);

    expect(resolveApplyModeAdjustment(15, "heal", 1)).toEqual({ amount: -15, asNonlethal: false, ratio: 1, mode: "heal" });
    expect(resolveApplyModeAdjustment(15, "nonlethal", 1)).toEqual({ amount: 15, asNonlethal: true, ratio: 1, mode: "nonlethal" });
    expect(resolveApplyModeAdjustment(15, "damage", 2)).toEqual({ amount: 30, asNonlethal: false, ratio: 2, mode: "damage" });

    // Verify extractChatActionPayload + handlePF1NextChatAction wire heal & nonlethal
    const applyDamageSpy = vi.fn(async () => true);
    const mockActor = {
      id: "orc-1",
      uuid: "Actor.orc-1",
      name: "Orc",
      isOwner: true,
      system: { attributes: { hp: { value: 20, temp: 0, nonlethal: 0 } } },
      applyDamage: applyDamageSpy,
    };
    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1",
      game: { user: { isGM: true } },
      canvas: { tokens: { get: () => ({ id: "tok-orc", actor: mockActor, document: { id: "tok-orc" } }) } },
    };

    const healPayload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-orc",
      value: "12",
      ratio: "1",
      applyMode: "heal",
    });
    expect(healPayload?.applyMode).toBe("heal");
    const healOut = await handlePF1NextChatAction(healPayload!, runtime);
    expect(healOut.applied).toBe(true);
    expect(applyDamageSpy).toHaveBeenCalledWith(-12);

    const nlPayload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-orc",
      value: "10",
      ratio: "1",
      applyMode: "nonlethal",
    });
    const nlOut = await handlePF1NextChatAction(nlPayload!, runtime);
    expect(nlOut.applied).toBe(true);
    expect(applyDamageSpy).toHaveBeenCalledWith(10, expect.objectContaining({ asNonlethal: true }));
  });

  it("enforces self-damage 2-click confirmation guard and Undo HP drift detection", () => {
    const guard1 = evaluateSelfDamageGuard({
      cardHadExplicitTarget: false,
      attackerActorUuid: "Actor.pc1",
      resolvedRecipientUuids: ["Actor.pc1"],
      mode: "damage",
      alreadyArmedSelfConfirm: false,
    });
    expect(guard1.requireConfirm).toBe(true);
    expect(guard1.promptLabel).toBe("Apply to self?");

    const guard2 = evaluateSelfDamageGuard({
      cardHadExplicitTarget: false,
      attackerActorUuid: "Actor.pc1",
      resolvedRecipientUuids: ["Actor.pc1"],
      mode: "damage",
      alreadyArmedSelfConfirm: true,
    });
    expect(guard2.requireConfirm).toBe(false);

    const healGuard = evaluateSelfDamageGuard({
      cardHadExplicitTarget: false,
      attackerActorUuid: "Actor.pc1",
      resolvedRecipientUuids: ["Actor.pc1"],
      mode: "heal",
    });
    expect(healGuard.requireConfirm).toBe(false);

    const record = {
      buttonKey: "btn-1",
      appliedAt: 1000,
      entries: [
        {
          actorUuid: "Actor.orc1",
          before: { actorUuid: "Actor.orc1", hp: 30, temp: 5, nonlethal: 0 },
          after: { actorUuid: "Actor.orc1", hp: 20, temp: 0, nonlethal: 0 },
        },
      ],
    };
    const noDrift = checkUndoDrift(
      record,
      new Map([["Actor.orc1", { actorUuid: "Actor.orc1", hp: 20, temp: 0, nonlethal: 0 }]]),
    );
    expect(noDrift.hasDrift).toBe(false);
    expect(noDrift.revertPlans[0]?.exactTarget.hp).toBe(30);
    expect(noDrift.revertPlans[0]?.exactTarget.temp).toBe(5);

    const withDrift = checkUndoDrift(
      record,
      new Map([["Actor.orc1", { actorUuid: "Actor.orc1", hp: 15, temp: 0, nonlethal: 0 }]]),
    );
    expect(withDrift.hasDrift).toBe(true);
    expect(withDrift.revertPlans[0]?.exactTarget.hp).toBe(25);
  });
});

describe("Track A Step 7 — Sheet, Attack Dialog & Spellbook Friction Helpers", () => {
  it("filters stances by melee/ranged and pauses full-attack-only stances on single attacks", () => {
    const toggles = [
      { id: "self:mode:power-attack", label: "Power Attack", active: true },
      { id: "self:mode:deadly-aim", label: "Deadly Aim", active: true },
      { id: "self:mode:rapid-shot", label: "Rapid Shot", active: true },
      { id: "self:mode:flurry-of-blows", label: "Flurry", active: true },
    ];
    const meleeSingle = filterStancesForStrike(toggles, { category: "melee", mode: "single" });
    expect(meleeSingle.map((s) => s.id)).toEqual(["self:mode:power-attack", "self:mode:flurry-of-blows"]);
    expect(meleeSingle.find((s) => s.id === "self:mode:flurry-of-blows")?.paused).toBe(true);

    const rangedFull = filterStancesForStrike(toggles, { category: "ranged", mode: "full" });
    expect(rangedFull.map((s) => s.id)).toEqual(["self:mode:deadly-aim", "self:mode:rapid-shot"]);
    expect(rangedFull.every((s) => !s.paused)).toBe(true);
  });

  it("evaluates condition legality gates, target-bound pausing, reach pivot, shield grip, zero-ammo & spell recall", () => {
    const proneBow = evaluateConditionLegalityGates({ statuses: ["prone", "blinded"], isBow: true });
    expect(proneBow.blocks.some((b) => b.code === "prone-bow")).toBe(true);
    expect(proneBow.autoConcealmentPercent).toBe(50);

    const proneXbow = evaluateConditionLegalityGates({ statuses: ["prone"], isBow: false, isCrossbow: true });
    expect(proneXbow.blocks).toHaveLength(0);

    const grappled2h = evaluateConditionLegalityGates({
      statuses: ["grappled", "fatigued"],
      isTwoHanded: true,
      requestedStances: ["self:mode:rage", "self:mode:charge"],
    });
    expect(grappled2h.blocks.map((b) => b.code)).toEqual(["grappled-two-handed", "fatigued-rage", "fatigued-charge"]);

    const bound = evaluateTargetBoundModes({
      activeStances: ["self:mode:power-attack", "self:mode:smite-evil"],
      stanceTargets: { "self:mode:smite-evil": "Scene.s1.Token.boss" },
      currentTargetUuid: "Scene.s1.Token.minion",
    });
    expect(bound.effectiveStances).toEqual(["self:mode:power-attack"]);
    expect(bound.pausedModes).toEqual(["self:mode:smite-evil"]);

    const backupChip = buildReachPivotChip({
      rangeStatus: "reach-dead-zone",
      targetDistanceFt: 5,
      backupWeapons: [{ id: "w-spiked", name: "Armor Spikes", minReachFt: 5, maxReachFt: 5 }],
    });
    expect(backupChip?.kind).toBe("switch-backup");
    expect(backupChip?.label).toBe("Switch to Armor Spikes");

    const lungeChip = buildReachPivotChip({
      rangeStatus: "out-of-reach",
      targetDistanceFt: 10,
      hasLunge: true,
      lungeActive: false,
      currentMaxReachFt: 5,
    });
    expect(lungeChip?.kind).toBe("enable-lunge");

    expect(
      evaluateShieldGripStep({
        equippedShieldName: "Heavy Steel Shield",
        heldWeapons: [{ id: "w1", name: "Longsword", held: "2h", versatile1hCapable: true }],
      }),
    ).toEqual([{ itemId: "w1", weaponName: "Longsword", nextHeld: "1h" }]);
    expect(
      evaluateShieldGripStep({
        equippedShieldName: "Mithral Buckler",
        heldWeapons: [{ id: "w1", name: "Longsword", held: "2h", versatile1hCapable: true }],
      }),
    ).toEqual([]);

    expect(
      evaluateZeroAmmoContinuity({
        remainingAmmo: 0,
        hasTrackedMagazine: true,
        hasRapidReload: true,
        compatibleStacks: [{ id: "a1", name: "Bolts", quantity: 10 }],
      }).kind,
    ).toBe("reload-and-roll");

    expect(
      evaluateZeroAmmoContinuity({
        remainingAmmo: 0,
        hasTrackedMagazine: false,
        hasRapidReload: false,
        compatibleStacks: [
          { id: "a-adam", name: "Adamantine Arrows", quantity: 5, isSpecialMaterial: true },
          { id: "a-std", name: "Common Arrows", quantity: 20, isSpecialMaterial: false },
        ],
      }).alternateStackId,
    ).toBe("a-std");

    const pearl = findMatchingSpellRecallItem({
      spellLevel: 3,
      preparedValue: 0,
      preparedMax: 2,
      ownedItems: [
        { id: "p1", name: "Pearl of Power (1st Level)", charges: 1 },
        { id: "p3-empty", name: "Pearl of Power (3rd Level)", charges: 0 },
        { id: "p3", name: "Pearl of Power (3rd Level)", charges: 1 },
      ],
    });
    expect(pearl?.itemId).toBe("p3");
    expect(pearl?.kind).toBe("pearl-of-power");
  });
});
