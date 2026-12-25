import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTacticalOverlayController,
  type CanvasTokenLike,
  type TacticalOverlayRuntimeLike,
} from "../../module/ux-next/canvas/tactical-overlay-controller";
import {
  buildMovementAooCardViewModel,
  computeMovementAcrobaticsDc,
  computeTokenMaxAoOs,
  debitMovementAooReaction,
  dismissMovementAooCard,
  resolveMovementAcrobaticsRoll,
  type MovementAooCardState,
} from "../../module/ux-next/chat/movement-aoo-card";
import {
  clearGmSnapshotCache,
  clearLockStateForTests,
  handleMovementAooCardAction,
  handleUndoSmartRestAction,
  handleUndoTurnTickAction,
  registerPF1NextRuntime,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/foundry-bindings";
import type { MessageLikeRecord } from "../../module/ux-next/public-privacy-serializer";
import {
  buildRollOptionsDockViewModel,
  type OwnedStanceItem,
} from "../../module/ux-next/sheets/roll-options-dock";
import * as tacticalBridgeRaw from "../../module/applications/actor/alt-tactical-bridge.mjs";
import * as spellBridgeRaw from "../../module/applications/actor/alt-spell-bridge.mjs";

const tacticalBridge = tacticalBridgeRaw as unknown as {
  buildPipelineBundleFromActor: (
    actor: unknown,
    activeStances?: Set<string>,
    gripOverrides?: Record<string, string>,
    stanceSuboptions?: Record<string, string>,
  ) => {
    pipelineInput: {
      classes: Record<string, number>;
      rules: Array<{ sourceTag?: string; value?: number; diceNumber?: number }>;
      baseRollContext: { values?: Map<string, number> };
    };
    strikeActorInput: {
      unarmedDamageDie?: string;
      wearingMediumOrHeavyArmorOrShield: boolean;
      wearingArmorOrShield: boolean;
    };
    unifiedStrikes: Array<{ label: string; attacks: readonly unknown[] }>;
    preparedActor: Parameters<typeof buildRollOptionsDockViewModel>[0];
    ownedStanceItems: readonly OwnedStanceItem[];
  };
  evaluateActorClassAction: (
    actor: unknown,
    actionKind: string,
    params?: Record<string, unknown>,
  ) => Record<string, unknown> | null;
  getAvailableClassActionsForActor: (
    actor: unknown,
  ) => Array<{ kind: string; label: string; category: string }>;
};

const spellBridge = spellBridgeRaw as unknown as {
  checkWizardOppositionPreparationCost: (
    actor: unknown,
    spell: unknown,
    availableSlotsAtLevel?: number,
  ) => { isOppositionSchool: boolean; slotCost: number; allowed: boolean };
  evaluateActorSpellClassAction: (
    actor: unknown,
    actionKind: string,
    params?: Record<string, unknown>,
  ) => Record<string, unknown> | null;
};

const { buildPipelineBundleFromActor, evaluateActorClassAction, getAvailableClassActionsForActor } = tacticalBridge;
const { checkWizardOppositionPreparationCost, evaluateActorSpellClassAction } = spellBridge;

const ROOT = process.cwd();

function makePixiFactory() {
  return {
    createContainer: () => ({
      name: "",
      eventMode: "none",
      interactiveChildren: false,
      visible: false,
      children: [] as unknown[],
      addChild(...children: unknown[]) {
        this.children.push(...children);
      },
      removeChild() {},
      destroy() {},
    }),
    createGraphics: () => ({
      clear() {},
      lineStyle() {},
      beginFill() {},
      endFill() {},
      drawRect() {},
      drawRoundedRect() {},
      moveTo() {},
      lineTo() {},
    }),
    createText: (text: string) => ({
      text,
      visible: false,
      x: 0,
      y: 0,
      anchor: { set() {} },
      destroy() {},
    }),
  };
}

function makeMockToken(opts: {
  id: string;
  name: string;
  x: number;
  y: number;
  disposition: number;
  cmd?: number;
  dexMod?: number;
  hidden?: boolean;
  invisible?: boolean;
  hasCombatReflexes?: boolean;
  isOwner?: boolean;
  acrMod?: number;
  rollSkill?: (skill: string, opts?: Record<string, unknown>) => Promise<unknown>;
  aoosUsed?: number;
}): CanvasTokenLike {
  const items: Array<{ id: string; name: string; type: string; system: Record<string, unknown> }> = [
    {
      id: `${opts.id}-sword`,
      name: "Longsword",
      type: "weapon",
      system: {
        equipped: true,
        weaponSubtype: "1h",
        actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } }],
      },
    },
  ];
  if (opts.hasCombatReflexes) {
    items.push({ id: `${opts.id}-cr`, name: "Combat Reflexes", type: "feat", system: {} });
  }
  const statuses = new Set<string>();
  if (opts.invisible) statuses.add("invisible");

  return {
    id: opts.id,
    name: opts.name,
    visible: !opts.hidden,
    x: opts.x * 100,
    y: opts.y * 100,
    document: {
      id: opts.id,
      uuid: `Scene.s1.Token.${opts.id}`,
      name: opts.name,
      x: opts.x * 100,
      y: opts.y * 100,
      width: 1,
      height: 1,
      hidden: Boolean(opts.hidden),
      disposition: opts.disposition,
      flags: opts.aoosUsed ? { "pf1-next": { aooReactionState: { round: 1, used: opts.aoosUsed } } } : {},
      setFlag: vi.fn(async () => true),
    },
    actor: {
      id: `actor-${opts.id}`,
      uuid: `Actor.actor-${opts.id}`,
      name: opts.name,
      isOwner: opts.isOwner !== false,
      statuses,
      flags: {},
      system: {
        traits: { size: "med" },
        abilities: { dex: { mod: opts.dexMod ?? 0 } },
        attributes: {
          speed: { land: { total: 30 } },
          cmd: { total: opts.cmd ?? 15 },
        },
        ...(opts.acrMod !== undefined ? { skills: { acr: { mod: opts.acrMod } } } : {}),
      } as never,
      items,
      ...(opts.rollSkill ? { rollSkill: opts.rollSkill } : {}),
    } as never,
  };
}

interface FakeUndoBtn {
  type: string;
  className: string;
  textContent: string;
  innerHTML: string;
  disabled: boolean;
  attrs: Record<string, string>;
  listeners: Record<string, Array<(e: { preventDefault?: () => void }) => void>>;
  removed: boolean;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | undefined;
  addEventListener(ev: string, fn: (e: { preventDefault?: () => void }) => void): void;
  click(): void;
  remove(): void;
}

function createFakeDomEnvironment() {
  const createBtn = (): FakeUndoBtn => {
    const btn: FakeUndoBtn = {
      type: "",
      className: "",
      textContent: "",
      innerHTML: "",
      disabled: false,
      attrs: {},
      listeners: {},
      removed: false,
      setAttribute(k, v) {
        this.attrs[k] = v;
      },
      getAttribute(k) {
        return this.attrs[k];
      },
      addEventListener(ev, fn) {
        this.listeners[ev] ??= [];
        this.listeners[ev]!.push(fn);
      },
      click() {
        for (const fn of this.listeners.click ?? []) {
          fn({ preventDefault() {} });
        }
      },
      remove() {
        this.removed = true;
      },
    };
    return btn;
  };
  const fakeDoc = {
    createElement: vi.fn(() => createBtn()),
  };
  return fakeDoc;
}

function makeFakeSlotMap(slotNames: readonly string[]) {
  const slots = new Map<string, { innerHTML: string; children: FakeUndoBtn[]; appendChild: (n: FakeUndoBtn) => void }>();
  for (const name of slotNames) {
    slots.set(name, {
      innerHTML: "",
      children: [],
      appendChild(node: FakeUndoBtn) {
        this.children.push(node);
      },
    });
  }
  return slots;
}

describe("Wave B — Movement AoO & Acrobatics Tumble Chat Card Automation", () => {
  beforeEach(() => {
    clearGmSnapshotCache();
    clearLockStateForTests();
  });

  it("computes exact CRB p. 87 Acrobatics DCs (CMD, +5 through space, +2/extra foe, +10 full speed, +2 difficult terrain)", () => {
    expect(computeMovementAcrobaticsDc({
      cmd: 18,
      throughEnemySpace: false,
      additionalOpponents: 0,
      fullSpeed: false,
      difficultTerrain: false,
    })).toBe(18);

    expect(computeMovementAcrobaticsDc({
      cmd: 18,
      throughEnemySpace: true,
      additionalOpponents: 2,
      fullSpeed: true,
      difficultTerrain: true,
    })).toBe(18 + 5 + 4 + 10 + 2);

    expect(computeTokenMaxAoOs({ hasCombatReflexes: false, dexMod: 4 })).toBe(1);
    expect(computeTokenMaxAoOs({ hasCombatReflexes: true, dexMod: 4 })).toBe(5);
    expect(computeTokenMaxAoOs({ hasCombatReflexes: true, dexMod: -2 })).toBe(1);
  });

  it("emits ONE deduplicated public card on updateToken drag commit, hides enemy CMD from players, and whispers hidden/invisible foes strictly to GM", async () => {
    const mover = makeMockToken({ id: "pc-1", name: "Valeros", x: 1, y: 1, disposition: 1 });
    const visibleFoe = makeMockToken({ id: "orc-1", name: "Orc Raider", x: 2, y: 2, disposition: -1, cmd: 21 });
    const hiddenFoe = makeMockToken({ id: "assassin-1", name: "Shadow Assassin", x: 2, y: 0, disposition: -1, cmd: 24, hidden: true });
    const invisibleFoe = makeMockToken({ id: "stalker-1", name: "Invisible Stalker", x: 3, y: 2, disposition: -1, cmd: 26, invisible: true });

    const createdMessages: Array<Record<string, unknown>> = [];
    const hooks = new Map<string, Array<(...args: unknown[]) => void>>();
    let nowMs = 10_000;

    const runtime: TacticalOverlayRuntimeLike = {
      Hooks: {
        on(ev, fn) {
          const list = hooks.get(ev) ?? [];
          list.push(fn);
          hooks.set(ev, list);
          return list.length;
        },
      },
      ChatMessage: {
        create: vi.fn(async (data: Record<string, unknown>) => {
          createdMessages.push(data);
          return { id: `msg-${createdMessages.length}`, ...data };
        }),
        getWhisperRecipients: vi.fn((role: string) => (role === "GM" ? [{ id: "gm-user-1" }] : [])),
      },
      game: {
        user: { id: "player-1", isGM: false },
        users: [{ id: "gm-user-1", isGM: true }, { id: "player-1", isGM: false }],
        combat: { started: true, round: 1, turn: 0 },
        settings: {
          get: (_s, k) => (k === "tacticalOverlaysEnabled" ? true : "gm-only"),
          settings: { has: () => true },
        },
      },
      canvas: {
        ready: true,
        scene: { id: "scene-1", grid: { size: 100, distance: 5 }, walls: [] },
        interface: makePixiFactory().createContainer(),
        tokens: {
          placeables: [mover, visibleFoe, hiddenFoe, invisibleFoe],
          controlled: [mover],
        },
      },
    };

    const controller = createTacticalOverlayController(runtime, {
      pixiFactory: makePixiFactory(),
      nowFn: () => nowMs,
      dedupeWindowMs: 1500,
    });
    controller.registerHooks();

    // Drag across squares threatened by Orc Raider (visible), Shadow Assassin (hidden), and Invisible Stalker (invisible)
    const path = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 }];
    controller.onDragWaypoints(mover, path);

    // Trigger updateToken hook (dragging client)
    for (const fn of hooks.get("updateToken") ?? []) {
      fn({ id: "pc-1" });
    }
    await new Promise((r) => setTimeout(r, 10));

    expect(createdMessages).toHaveLength(2);
    const publicMsg = createdMessages[0]!;
    const ambushMsg = createdMessages[1]!;

    // Public card: visible foe ONLY, NO hidden/invisible names, NO enemy CMD leak!
    expect(publicMsg.whisper).toBeUndefined();
    const publicHtml = String(publicMsg.content ?? "");
    expect(publicHtml).toContain("Orc Raider");
    expect(publicHtml).not.toContain("Shadow Assassin");
    expect(publicHtml).not.toContain("Invisible Stalker");
    expect(publicHtml).not.toContain("DC 21");
    expect(publicHtml).not.toContain("21");
    const publicState = (publicMsg.flags as Record<string, Record<string, unknown>>)["pf1-next"]!.movementAoo as MovementAooCardState;
    expect(publicState.threats).toHaveLength(1);
    expect(publicState.threats[0]!.authoritativeDc).toBeNull();
    expect(publicState.threats[0]!.cmd).toBeNull();

    // GM Ambush card: whispered strictly to GM with hidden & invisible foes + exact DCs!
    expect(ambushMsg.whisper).toEqual(["gm-user-1"]);
    const ambushHtml = String(ambushMsg.content ?? "");
    expect(ambushHtml).toContain("Shadow Assassin");
    expect(ambushHtml).toContain("Invisible Stalker");
    expect(ambushHtml).toContain("DC 24");

    // Deduplication within 1500ms: repeating the exact same path within 500ms must NOT emit duplicate cards
    nowMs += 500;
    controller.onDragWaypoints(mover, path);
    await controller.commitDragAndClear();
    expect(createdMessages).toHaveLength(2);

    // After 1500ms window passes, a new movement commit CAN emit again
    nowMs += 1600;
    controller.onDragWaypoints(mover, path);
    await controller.commitDragAndClear();
    expect(createdMessages).toHaveLength(4);
  });

  it("handles Roll Acrobatics, Roll AoO with Combat Reflexes budget & 0-remaining warning, and Dismiss interactively", async () => {
    const rollSkill = vi.fn(async () => ({ total: 20 }));
    const mover = makeMockToken({ id: "pc-1", name: "Merisiel", x: 1, y: 1, disposition: 1, rollSkill });
    const foeWeak = makeMockToken({ id: "gob-1", name: "Goblin", x: 2, y: 2, disposition: -1, cmd: 16, hasCombatReflexes: true, dexMod: 2 });
    const foeStrong = makeMockToken({ id: "ogre-1", name: "Ogre", x: 3, y: 2, disposition: -1, cmd: 22, hasCombatReflexes: false, dexMod: 0 });

    const initialState: MovementAooCardState = {
      id: "move-1",
      moverTokenId: "pc-1",
      moverTokenUuid: "Scene.s1.Token.pc-1",
      moverActorUuid: "Actor.actor-pc-1",
      moverName: "Merisiel",
      mode: "acrobatics-half",
      modeLabel: "Acrobatics (Half Speed)",
      totalDistanceFt: 15,
      pathHash: "pc-1|1,1;2,1;3,1",
      difficultTerrain: false,
      acrobaticsRequested: true,
      acrobaticsAttempted: false,
      acrobaticsFullSpeed: false,
      acrobaticsRollTotal: null,
      acrobaticsRolledAt: null,
      dismissed: false,
      isAmbushWhisper: false,
      threats: [
        {
          enemyId: "gob-1",
          enemyUuid: "Scene.s1.Token.gob-1",
          enemyActorUuid: "Actor.actor-gob-1",
          enemyName: "Goblin",
          stepIndex: 1,
          throughEnemySpace: false,
          hidden: false,
          invisible: false,
          rawDisposition: -1,
          authoritativeDc: null, // Redacted in public flags!
          cmd: null,
          aoosMax: 3,
          aoosRemaining: 3,
          status: "pending",
          acrobaticsRollTotal: null,
        },
        {
          enemyId: "ogre-1",
          enemyUuid: "Scene.s1.Token.ogre-1",
          enemyActorUuid: "Actor.actor-ogre-1",
          enemyName: "Ogre",
          stepIndex: 2,
          throughEnemySpace: false,
          hidden: false,
          invisible: false,
          rawDisposition: -1,
          authoritativeDc: null,
          cmd: null,
          aoosMax: 1,
          aoosRemaining: 1,
          status: "pending",
          acrobaticsRollTotal: null,
        },
      ],
      original_book_verified: false,
    };

    const msg: MessageLikeRecord = {
      id: "msg-move-1",
      flags: {
        "pf1-next": {
          type: "movement-aoo",
          gmPrivacyMode: true,
          movementAoo: initialState,
        },
      },
      update: vi.fn(async (patch: Record<string, unknown>) => {
        if (patch["flags.pf1-next.movementAoo"]) {
          msg.flags!["pf1-next"]!.movementAoo = patch["flags.pf1-next.movementAoo"];
        }
        return msg;
      }),
    };

    const strikeSpy = vi.fn(async () => ({ rolled: true }));
    const warnSpy = vi.fn();
    const infoSpy = vi.fn();

    const runtime: FoundryRuntimeAdapter & { executeMovementAooStrike: typeof strikeSpy } = {
      systemId: "pf1-next",
      game: { user: { id: "gm-1", isGM: true } },
      ui: { notifications: { warn: warnSpy, info: infoSpy, error: vi.fn() } },
      canvas: {
        tokens: {
          get: (id: string) => [mover, foeWeak, foeStrong].find((t) => t.id === id),
          placeables: [mover, foeWeak, foeStrong] as never,
        },
      },
      executeMovementAooStrike: strikeSpy,
    };

    // 1. Roll Acrobatics (20 vs Goblin DC 16 -> Avoided; vs Ogre DC 22 + 2 = 24 -> Provoked!)
    const acroRes = await handleMovementAooCardAction("rollMovementAcrobatics", { moverId: "pc-1" }, msg, runtime);
    expect(acroRes.handled).toBe(true);
    expect(rollSkill).toHaveBeenCalledWith("acr", { skipDialog: true });
    expect(acroRes.state?.threats[0]?.status).toBe("avoided");
    expect(acroRes.state?.threats[1]?.status).toBe("provoked");

    // 2. Roll AoO for Goblin (avoided!) -> blocked cleanly
    const avoidedAoo = await handleMovementAooCardAction("rollMovementAoo", { enemyId: "gob-1", moverId: "pc-1" }, msg, runtime);
    expect(avoidedAoo.handled).toBe(false);
    expect(strikeSpy).not.toHaveBeenCalled();

    // 3. Roll AoO for Ogre (1/1 AoO remaining -> debits to 0 and triggers melee strike!)
    const ogreAoo = await handleMovementAooCardAction("rollMovementAoo", { enemyId: "ogre-1", moverId: "pc-1" }, msg, runtime);
    expect(ogreAoo.handled).toBe(true);
    expect(strikeSpy).toHaveBeenCalledTimes(1);
    expect(ogreAoo.state?.threats[1]?.aoosRemaining).toBe(0);
    expect(ogreAoo.state?.threats[1]?.status).toBe("aoo-rolled");

    // 4. Attempting a second AoO with 0 remaining triggers warning and blocks
    const zeroCheck = debitMovementAooReaction(ogreAoo.state!, "ogre-1");
    expect(zeroCheck.allowed).toBe(false);
    expect(zeroCheck.warning).toContain("0 Attacks of Opportunity remaining");

    // 5. Dismiss marks prompt cleanly dismissed
    const dismissRes = await handleMovementAooCardAction("dismissMovementAoo", {}, msg, runtime);
    expect(dismissRes.handled).toBe(true);
    expect(dismissRes.state?.dismissed).toBe(true);

    // Pure view model check: GM sees DC, player does NOT
    const pureResolved = resolveMovementAcrobaticsRoll(initialState, 20, { "gob-1": 16, "ogre-1": 24 });
    const playerVm = buildMovementAooCardViewModel(pureResolved.nextState, { viewer: "player", gmPrivacyMode: true });
    const gmVm = buildMovementAooCardViewModel(
      {
        ...pureResolved.nextState,
        threats: pureResolved.nextState.threats.map((t, i) => ({ ...t, authoritativeDc: i === 0 ? 16 : 24 })),
      },
      { viewer: "gm", gmPrivacyMode: true },
    );
    expect(playerVm.threats.every((t) => t.dcLabel === null)).toBe(true);
    expect(gmVm.threats[0]?.dcLabel).toBe("DC 16");
    expect(gmVm.threats[1]?.dcLabel).toBe("DC 24");
    expect(dismissMovementAooCard(pureResolved.nextState).dismissed).toBe(true);
  });
});

describe("Wave B — Compact Icon-Only Undo Buttons & Standardized Rest/Turn-Tick Undo", () => {
  beforeEach(() => {
    clearGmSnapshotCache();
    clearLockStateForTests();
  });

  it("places inline [data-undo-slot] anchors across all chat card HBS templates with zero style= or raw title=", () => {
    const attackHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/attack-next-card.hbs"), "utf8");
    const damageHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/damage-next-card.hbs"), "utf8");
    const spellHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/spell-next-card.hbs"), "utf8");
    const moveHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/movement-aoo-card.hbs"), "utf8");

    expect(attackHbs).toContain('data-undo-slot="{{this.index}}"');
    expect(attackHbs).toContain('data-undo-slot="clustered"');
    expect(attackHbs).toContain('data-undo-slot="all"');
    expect(attackHbs).toContain('data-undo-slot="condition-{{this.conditionId}}"');

    expect(damageHbs).toContain('data-undo-slot="damage"');

    expect(spellHbs).toContain('data-undo-slot="spell-all"');
    expect(spellHbs).toContain('data-undo-slot="effect"');
    expect(spellHbs).toContain('data-undo-slot="target-{{target.targetId}}"');
    expect(spellHbs).toContain('data-undo-slot="condition-{{cond.targetId}}-{{cond.conditionId}}"');

    for (const tpl of [attackHbs, damageHbs, spellHbs, moveHbs]) {
      expect(tpl).not.toMatch(/(?<![a-zA-Z0-9-])style\s*=/i);
      expect(tpl).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
    }
  });

  it("mounts icon-only fa-rotate-left Undo buttons (no 'Undo' text) for Damage, Clustered Shots, Damage-Only, and Condition revert", async () => {
    const origDoc = (globalThis as { document?: unknown }).document;
    const fakeDoc = createFakeDomEnvironment();
    (globalThis as { document?: unknown }).document = fakeDoc;

    try {
      const targetHp = { value: 40, max: 40, temp: 0, nonlethal: 0 };
      const targetStatuses = new Set<string>();
      const targetActor = {
        id: "t1",
        uuid: "Actor.t1",
        name: "Bandit",
        isOwner: true,
        statuses: targetStatuses,
        flags: {},
        system: { attributes: { hp: targetHp } },
        applyDamage: vi.fn(async (amt: number) => {
          targetHp.value -= amt;
          return { applied: amt };
        }),
        setCondition: vi.fn(async (id: string, active: boolean) => {
          if (active) targetStatuses.add(id);
          else targetStatuses.delete(id);
          return { [id]: active };
        }),
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch["system.attributes.hp.value"] === "number") {
            targetHp.value = patch["system.attributes.hp.value"];
          }
          return targetActor;
        }),
      };

      const hooks = new Map<string, (...args: unknown[]) => void>();
      const runtime: FoundryRuntimeAdapter = {
        systemId: "pf1-next",
        Hooks: {
          on: (ev, fn) => {
            hooks.set(ev, fn);
            return 1;
          },
        },
        game: { user: { id: "gm-1", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } },
        canvas: {
          tokens: {
            get: (id: string) => (id === "tok-1" ? { id: "tok-1", document: { id: "tok-1", uuid: "Scene.s1.Token.tok-1" }, actor: targetActor } : undefined),
            placeables: [{ id: "tok-1", document: { id: "tok-1", uuid: "Scene.s1.Token.tok-1" }, actor: targetActor }],
          },
        },
      };

      registerPF1NextRuntime(runtime);
      const renderHook = hooks.get("renderChatMessageHTML");
      expect(renderHook).toBeTypeOf("function");

      const slots = makeFakeSlotMap(["0", "clustered", "damage", "condition-shaken"]);
      let clickHandler: ((ev: Event) => void) | null = null;
      const root = {
        dataset: {} as Record<string, string>,
        addEventListener: (_ev: string, cb: (e: Event) => void) => {
          clickHandler = cb;
        },
        querySelector: (sel: string) => {
          const m = /\[data-undo-slot="([^"]+)"\]/.exec(sel);
          return m ? slots.get(m[1]!) ?? null : null;
        },
        querySelectorAll: () => [],
      };
      const message = {
        id: "msg-dmg-1",
        flags: { "pf1-next": { type: "damage-only", appliedButtons: {} } },
        setFlag: vi.fn(async () => true),
      };

      renderHook!(message, root);
      expect(clickHandler).toBeTypeOf("function");

      // 1. Damage-only Apply -> mounts icon-only Undo in [data-undo-slot="damage"] and reverts HP cleanly!
      const dmgBtn = {
        dataset: { action: "applyDamageNext", targetId: "tok-1", value: "12", ratio: "1" },
        disabled: false,
        textContent: "Apply",
        classList: { add: vi.fn(), remove: vi.fn() },
      };
      clickHandler!({
        preventDefault: vi.fn(),
        target: { closest: () => dmgBtn },
      } as unknown as Event);
      await new Promise((r) => setTimeout(r, 25));

      expect(targetHp.value).toBe(28);
      const dmgUndoBtn = slots.get("damage")!.children[0];
      expect(dmgUndoBtn).toBeDefined();
      expect(dmgUndoBtn!.textContent).toBe("");
      expect(dmgUndoBtn!.innerHTML).toContain("fa-solid fa-rotate-left");
      expect(dmgUndoBtn!.getAttribute("aria-label")).toContain("Undo");
      expect(dmgUndoBtn!.getAttribute("data-tooltip")).toContain("Undo");
      expect(dmgUndoBtn!.getAttribute("title")).toBeUndefined();

      dmgUndoBtn!.click();
      await new Promise((r) => setTimeout(r, 25));
      expect(targetHp.value).toBe(40);
      expect(dmgUndoBtn!.removed).toBe(true);

      // 2. Clustered Shots Apply -> mounts icon-only Undo in [data-undo-slot="clustered"]!
      const clusterBtn = {
        dataset: { action: "applyDamageNext", clustered: "true", targetId: "tok-1", value: "15", ratio: "1" },
        disabled: false,
        textContent: "Apply",
        classList: { add: vi.fn(), remove: vi.fn() },
      };
      clickHandler!({
        preventDefault: vi.fn(),
        target: { closest: () => clusterBtn },
      } as unknown as Event);
      await new Promise((r) => setTimeout(r, 25));
      expect(targetHp.value).toBe(25);
      expect(slots.get("clustered")!.children[0]?.innerHTML).toContain("fa-solid fa-rotate-left");
      slots.get("clustered")!.children[0]!.click();
      await new Promise((r) => setTimeout(r, 25));
      expect(targetHp.value).toBe(40);

      // 3. Condition Apply -> mounts icon-only Undo in [data-undo-slot="condition-shaken"] and removes condition!
      const condBtn = {
        dataset: { action: "applyConditionNext", conditionId: "shaken", targetId: "tok-1" },
        disabled: false,
        textContent: "Apply Shaken",
        classList: { add: vi.fn(), remove: vi.fn() },
      };
      clickHandler!({
        preventDefault: vi.fn(),
        target: { closest: () => condBtn },
      } as unknown as Event);
      await new Promise((r) => setTimeout(r, 25));
      expect(targetStatuses.has("shaken")).toBe(true);
      const condUndoBtn = slots.get("condition-shaken")!.children[0];
      expect(condUndoBtn?.innerHTML).toContain("fa-solid fa-rotate-left");
      expect(condUndoBtn?.getAttribute("aria-label")).toContain("Undo shaken");
      condUndoBtn!.click();
      await new Promise((r) => setTimeout(r, 25));
      expect(targetStatuses.has("shaken")).toBe(false);
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it("handles standardized undoSmartRest and undoTurnTick chat actions losslessly and blocks double-undo", async () => {
    const actorState: Record<string, unknown> = {
      hp: 50,
      temp: 0,
      nonlethal: 0,
      strDmg: 0,
      subsystemsHub: { kineticist: { burn: 0 } },
    };
    const itemUses = new Map<string, number>([["item-ki", 6], ["spell-1", 1]]);
    const statuses = new Set<string>(["bleed"]);

    const actor = {
      id: "hero-1",
      uuid: "Actor.hero-1",
      name: "Seelah",
      isOwner: true,
      statuses,
      items: [
        { id: "item-ki", type: "feat", system: { uses: { value: 6 } } },
        { id: "spell-1", type: "spell", system: { preparation: { value: 1 } } },
      ],
      update: vi.fn(async (patch: Record<string, unknown>) => {
        if ("system.attributes.hp.value" in patch) actorState.hp = patch["system.attributes.hp.value"];
        if ("system.attributes.hp.temp" in patch) actorState.temp = patch["system.attributes.hp.temp"];
        if ("system.attributes.hp.nonlethal" in patch) actorState.nonlethal = patch["system.attributes.hp.nonlethal"];
        if ("system.abilities.str.damage" in patch) actorState.strDmg = patch["system.abilities.str.damage"];
        if ("flags.pf1-next.subsystemsHub" in patch) actorState.subsystemsHub = patch["flags.pf1-next.subsystemsHub"];
        return actor;
      }),
      updateEmbeddedDocuments: vi.fn(async (_type: string, updates: Array<Record<string, unknown>>) => {
        for (const u of updates) {
          const id = String(u._id);
          if (typeof u["system.uses.value"] === "number") itemUses.set(id, u["system.uses.value"]);
          if (typeof u["system.preparation.value"] === "number") itemUses.set(id, u["system.preparation.value"]);
        }
        return updates;
      }),
      setCondition: vi.fn(async (id: string, active: boolean) => {
        if (active) statuses.add(id);
        else statuses.delete(id);
      }),
    };

    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: { user: { id: "gm-1", isGM: true } },
      fromUuid: vi.fn(async (u: string) => (u === "Actor.hero-1" ? actor : null)),
      ui: { notifications: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } },
    };

    // 1. undoSmartRest
    const restMsg: MessageLikeRecord = {
      id: "msg-rest-1",
      flags: {
        "pf1-next": {
          smartRestUndoSnapshot: {
            actorUuid: "Actor.hero-1",
            undone: false,
            hp: { value: 23, temp: 5, nonlethal: 8 },
            abilities: { str: { damage: 2, drain: 0 } },
            spellbooks: { primary: { "1": { value: 1, prepared: { "spell-1": 0 } } } },
            itemUses: { "item-ki": 2 },
            subsystemsHub: { kineticist: { burn: 3 } },
          },
        },
      },
      update: vi.fn(async () => restMsg),
    };
    const restBtn = { disabled: false };
    const restRes = await handleUndoSmartRestAction(restMsg, runtime, restBtn);
    expect(restRes.undone).toBe(true);
    expect(restBtn.disabled).toBe(true);
    expect(actorState.hp).toBe(23);
    expect(actorState.temp).toBe(5);
    expect(actorState.nonlethal).toBe(8);
    expect(actorState.strDmg).toBe(2);
    expect(actorState.subsystemsHub).toEqual({ kineticist: { burn: 3 } });
    expect(itemUses.get("item-ki")).toBe(2);
    expect(itemUses.get("spell-1")).toBe(0);

    // Double-undo blocked cleanly
    const restRetry = await handleUndoSmartRestAction(restMsg, runtime, restBtn);
    expect(restRetry.undone).toBe(false);
    expect(restRetry.reason).toBe("already-undone");

    // 2. undoTurnTick
    const tickMsg: MessageLikeRecord = {
      id: "msg-tick-1",
      flags: {
        "pf1-next": {
          turnTickUndoSnapshot: {
            actorUuid: "Actor.hero-1",
            round: 2,
            turn: 0,
            undone: false,
            hpBefore: { value: 30, temp: 0, nonlethal: 0 },
            itemUsesBefore: { "item-ki": 4 },
            addedConditionIds: ["bleed"],
            removedConditionIds: ["fatigued"],
          },
        },
      },
      update: vi.fn(async () => tickMsg),
    };
    const tickBtn = { disabled: false };
    const tickRes = await handleUndoTurnTickAction(tickMsg, undefined, runtime, tickBtn);
    expect(tickRes.undone).toBe(true);
    expect(tickBtn.disabled).toBe(true);
    expect(actorState.hp).toBe(30);
    expect(itemUses.get("item-ki")).toBe(4);
    expect(statuses.has("bleed")).toBe(false);
    expect(statuses.has("fatigued")).toBe(true);
  });
});

describe("Wave B — Live Sheet & Tactical Bridge Wiring, Unchained Tags, Brawler Flurry, Class Actions & Arcanist Hybrid", () => {
  it("normalizes all 4 Unchained camelCase classes and wires Ki Pool DR bypass + pool:ki:remaining", () => {
    const ucBarbActor = {
      id: "ucb-1",
      name: "Amiri UC",
      system: {
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 16, mod: 3 }, int: { total: 10, mod: 0 }, wis: { total: 12, mod: 1 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 5 }, hd: { total: 5 } },
        details: { level: { value: 5 } },
        traits: { size: "med" },
      },
      items: [
        { id: "c1", name: "Barbarian (Unchained)", type: "class", system: { tag: "barbarianUnchained", level: 5 } },
        { id: "f1", name: "Rage", type: "feat", system: {} },
      ],
    };
    const barbBundle = buildPipelineBundleFromActor(ucBarbActor, new Set(["self:mode:rage"]));
    expect(barbBundle.pipelineInput.classes.unchained_barbarian).toBe(5);
    expect(barbBundle.pipelineInput.rules.some((r: { sourceTag?: string }) => r.sourceTag === "class:rage-unchained:atk")).toBe(true);

    // Unchained Monk L3 camelCase tag `monkUnchained` + Ki Pool >= 1 -> bypasses DR/magic!
    const ucMonkActor = {
      id: "ucm-1",
      name: "Sajan UC",
      system: {
        abilities: { str: { total: 16, mod: 3 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 16, mod: 3 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 3 } },
        details: { level: { value: 3 } },
        traits: { size: "med" },
      },
      items: [
        { id: "c1", name: "Monk (Unchained)", type: "class", system: { tag: "monkUnchained", level: 3 } },
        { id: "k1", name: "Ki Pool", type: "feat", system: { uses: { value: 4, max: 4 } } },
        { id: "u1", name: "Unarmed Strike", type: "weapon", system: { equipped: true, weaponSubtype: "light", properties: { mnk: true } } },
      ],
    };
    const monkBundle = buildPipelineBundleFromActor(ucMonkActor);
    expect(monkBundle.pipelineInput.classes.unchained_monk).toBe(3);
    expect(monkBundle.pipelineInput.baseRollContext.values?.get("pool:ki:remaining")).toBe(4);
    const kiEval = evaluateActorClassAction(ucMonkActor, "ki-pool");
    expect(kiEval?.unlocked).toBe(true);
    expect(kiEval?.drBypassTraits).toContain("magic");
  });

  it("fixes Brawler unarmed die scaling with scaleDamageDieBySize AND allows equipped shields during Brawler's Flurry", () => {
    const smallBrawler = {
      id: "br-sm",
      name: "Halfling Brawler",
      system: {
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 16, mod: 3 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 4 } },
        details: { level: { value: 4 } },
        traits: { size: "sm" },
      },
      items: [
        { id: "c1", name: "Brawler", type: "class", system: { tag: "brawler", level: 4 } },
        { id: "f1", name: "Brawler's Flurry", type: "feat", system: {} },
        { id: "sh1", name: "Heavy Steel Shield", type: "equipment", system: { subType: "shield", equipped: true, carried: true } },
        { id: "u1", name: "Unarmed Strike", type: "weapon", system: { equipped: true, weaponSubtype: "light", properties: { mnk: true } } },
      ],
    };

    const bundle = buildPipelineBundleFromActor(smallBrawler, new Set(["self:mode:brawler-s-flurry"]));
    // Small Brawler L4: Med 1d8 scaled down 1 step via Paizo May 2015 Size FAQ = 1d6 (NOT 1d4!)
    expect(bundle.strikeActorInput.unarmedDamageDie).toBe("1d6");
    // Equipped shield does NOT set wearingMediumOrHeavyArmorOrShield for Brawler's Flurry!
    expect(bundle.strikeActorInput.wearingMediumOrHeavyArmorOrShield).toBe(false);
    expect(bundle.strikeActorInput.wearingArmorOrShield).toBe(true);

    // Brawler's Flurry actually adds the extra flurry attack even while holding a shield!
    const unarmedStrike = bundle.unifiedStrikes.find((s) => /unarmed/i.test(String(s.label ?? "")));
    expect(unarmedStrike).toBeDefined();
    expect(unarmedStrike!.attacks.length).toBeGreaterThanOrEqual(2);

    // Roll Options Dock surfaces Brawler's Flurry cleanly for Brawler L4 (never L1!)
    const dock = buildRollOptionsDockViewModel(bundle.preparedActor, bundle.ownedStanceItems, "paizo_1pp");
    expect(dock.topBarToggles.some((t) => t.option === "self:mode:flurry-of-blows" && t.label === "Brawler's Flurry")).toBe(true);
  });

  it("wires all 7 previously dead combat-dock toggles and Wave-12 / Wave-A class actions cleanly with zero clutter", () => {
    // 1. Sneak Attack + Unchained Rogue camelCase (`rogueUnchained`) + Debilitating Injury + Finesse Training
    const ucRogue = {
      id: "ucr-1",
      name: "Merisiel UC",
      system: {
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 20, mod: 5 }, con: { total: 12, mod: 1 }, int: { total: 12, mod: 1 }, wis: { total: 10, mod: 0 }, cha: { total: 12, mod: 1 } },
        attributes: { bab: { total: 4 } },
        details: { level: { value: 6 } },
        traits: { size: "med" },
      },
      items: [
        { id: "c1", name: "Rogue (Unchained)", type: "class", system: { tag: "rogueUnchained", level: 6 } },
        { id: "f1", name: "Sneak Attack", type: "feat", system: {} },
        { id: "f2", name: "Debilitating Injury", type: "feat", system: {} },
      ],
    };
    const rogueBundle = buildPipelineBundleFromActor(ucRogue, new Set(["self:mode:sneak-attack", "self:mode:debilitating-injury"]));
    expect(rogueBundle.pipelineInput.classes.unchained_rogue).toBe(6);
    expect(rogueBundle.pipelineInput.rules.some((r: { sourceTag?: string; diceNumber?: number }) => r.sourceTag === "class:sneak-attack:dice" && r.diceNumber === 3)).toBe(true);
    expect(rogueBundle.pipelineInput.rules.some((r: { sourceTag?: string }) => r.sourceTag === "class:unchained-rogue:debilitating-injury:bewildered")).toBe(true);
    const finesse = evaluateActorClassAction(ucRogue, "finesse-training", { weaponName: "rapier", trainedWeapons: ["rapier"], grip: "1h" });
    expect(finesse?.applies).toBe(true);
    expect(finesse?.damageBonus).toBe(5);

    // 2. Antipaladin Smite Good + Investigator Studied Combat + Bard Inspire Competence / Dirge of Doom + Cavalier Challenge -2 AC
    const multiTestActor = {
      id: "m1",
      name: "Hybrid Tester",
      system: {
        abilities: { str: { total: 16, mod: 3 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 18, mod: 4 }, wis: { total: 14, mod: 2 }, cha: { total: 16, mod: 3 } },
        attributes: { bab: { total: 10 } },
        details: { level: { value: 10 } },
        traits: { size: "med" },
      },
      items: [
        { id: "c-anti", name: "Antipaladin", type: "class", system: { tag: "antipaladin", level: 6 } },
        { id: "c-inv", name: "Investigator", type: "class", system: { tag: "investigator", level: 6 } },
        { id: "c-bard", name: "Bard", type: "class", system: { tag: "bard", level: 8 } },
        { id: "c-cav", name: "Cavalier", type: "class", system: { tag: "cavalier", level: 5 } },
        { id: "c-mag", name: "Magus", type: "class", system: { tag: "magus", level: 5 } },
        { id: "f-sg", name: "Smite Good", type: "feat", system: {} },
        { id: "f-sc", name: "Studied Combat", type: "feat", system: {} },
        { id: "f-ic", name: "Inspire Competence", type: "feat", system: {} },
        { id: "f-dd", name: "Dirge of Doom", type: "feat", system: {} },
        { id: "f-ch", name: "Challenge", type: "feat", system: {} },
        { id: "f-ss", name: "Spellstrike", type: "feat", system: {} },
      ],
    };
    const multiBundle = buildPipelineBundleFromActor(
      multiTestActor,
      new Set([
        "self:mode:smite-good",
        "self:mode:studied-combat",
        "self:mode:inspire-competence",
        "self:mode:dirge-of-doom",
        "self:mode:challenge",
        "self:mode:spellstrike",
      ]),
    );
    expect(multiBundle.pipelineInput.rules.some((r: { sourceTag?: string }) => r.sourceTag === "class:antipaladin:smite-good:dmg")).toBe(true);
    expect(multiBundle.pipelineInput.rules.some((r: { sourceTag?: string; value?: number }) => r.sourceTag === "class:investigator:studied-combat:atk" && r.value === 3)).toBe(true);
    expect(multiBundle.pipelineInput.rules.some((r: { sourceTag?: string; value?: number }) => r.sourceTag === "class:bard:inspire-competence:skill" && r.value === 3)).toBe(true);
    expect(multiBundle.pipelineInput.rules.some((r: { sourceTag?: string }) => r.sourceTag === "class:bard:dirge-of-doom:aura")).toBe(true);
    expect(multiBundle.pipelineInput.rules.some((r: { sourceTag?: string; value?: number }) => r.sourceTag === "class:cavalier:challenge:ac" && r.value === -2)).toBe(true);
    expect(multiBundle.pipelineInput.rules.some((r: { sourceTag?: string }) => r.sourceTag === "class:magus:spellstrike:mode")).toBe(true);

    // 3. Wave-12 / Wave-A evaluators via generalized dispatchers
    const witchActor = {
      id: "w-1",
      name: "Feiya",
      flags: { "pf1-next": { witchHexLockouts: { "slumber:gob-1": 200_000 } } },
      system: { abilities: { int: { total: 20, mod: 5 } } },
      items: [{ id: "cw", name: "Witch", type: "class", system: { tag: "witch", level: 8 } }],
    };
    expect(getAvailableClassActionsForActor(witchActor).map((a: { kind: string }) => a.kind)).toEqual(["witch-hex"]);
    const hexFresh = evaluateActorClassAction(witchActor, "witch-hex", { hexId: "slumber", targetId: "gob-2", worldTimeSeconds: 150_000 });
    expect(hexFresh?.allowed).toBe(true);
    expect(hexFresh?.saveDc).toBe(19);
    const hexLocked = evaluateActorClassAction(witchActor, "witch-hex", { hexId: "slumber", targetId: "gob-1", worldTimeSeconds: 150_000 });
    expect(hexLocked?.allowed).toBe(false);
    expect(hexLocked?.reason).toBe("locked-out-24h");

    // Cleric Channel Energy & Spontaneous Conversion + Wizard Opposition School 2-slot cost
    const clericActor = {
      id: "cl-1",
      name: "Kyra",
      system: { abilities: { cha: { total: 14, mod: 2 }, wis: { total: 18, mod: 4 } } },
      items: [{ id: "cc", name: "Cleric", type: "class", system: { tag: "cleric", level: 5 } }],
    };
    const channelRes = evaluateActorClassAction(clericActor, "channel-energy", {
      choice: "positive-heal-living",
      rolledAmount: 10,
      targets: [{ id: "pc-1", name: "Valeros", isUndead: false }],
    }) as { diceCount: number; outcomes: Array<{ effect: string }> } | null;
    expect(channelRes?.diceCount).toBe(3);
    expect(channelRes?.outcomes[0]?.effect).toBe("heal");
    const spontRes = evaluateActorSpellClassAction(clericActor, "spontaneous-conversion", { preparedSlotLevel: 2 });
    expect(spontRes?.allowed).toBe(true);
    expect(spontRes?.allowedFamily).toBe("cure");

    const wizardActor = {
      id: "wz-1",
      name: "Ezren",
      flags: { "pf1-next": { oppositionSchools: ["necromancy", "enchantment"] } },
      system: { abilities: { int: { total: 20, mod: 5 } } },
      items: [{ id: "cwz", name: "Wizard", type: "class", system: { tag: "wizard", level: 7 } }],
    };
    // Progressive disclosure: pure Wizard gets ZERO melee/cleric class actions!
    expect(getAvailableClassActionsForActor(wizardActor)).toEqual([]);
    const oppCost = checkWizardOppositionPreparationCost(wizardActor, { system: { school: "necromancy" } }, 2);
    expect(oppCost.isOppositionSchool).toBe(true);
    expect(oppCost.slotCost).toBe(2);
    expect(oppCost.allowed).toBe(true);
    const oppBlocked = checkWizardOppositionPreparationCost(wizardActor, { system: { school: "necromancy" } }, 1);
    expect(oppBlocked.allowed).toBe(false);

    // Warpriest Sacred Weapon + Fervor + Skald Inspired Rage + Gunslinger Gun Training + Ranger Quarry + Bard Versatile Performance
    const wpActor = {
      id: "wp-1",
      system: { abilities: { wis: { total: 16, mod: 3 } } },
      items: [{ id: "cwp", name: "Warpriest", type: "class", system: { tag: "warpriest", level: 8 } }],
    };
    expect(evaluateActorClassAction(wpActor, "sacred-weapon")?.enhancementBudget).toBe(2);
    expect(evaluateActorClassAction(wpActor, "fervor", { mode: "swift-self-spell", spellTargetsSelfOnly: true })?.allowed).toBe(true);

    const bardActor = {
      id: "bd-1",
      system: { abilities: { cha: { total: 18, mod: 4 } } },
      items: [{ id: "cbd", name: "Bard", type: "class", system: { tag: "bard", level: 6 } }],
    };
    const vp = evaluateActorClassAction(bardActor, "versatile-performance", {
      selectedCategories: ["oratory"],
      performTotals: { oratory: 14 },
      targetSkill: "diplomacy",
      baseSkillTotal: 4,
    });
    expect(vp?.usedSubstitution).toBe(true);
    expect(vp?.effectiveTotal).toBe(14);
  });

  it("renders Arcanist hybrid prepared-spells and daily-casts counters ONLY in hybrid mode in actor-spellbook.hbs", () => {
    const spellbookHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/actors/alt/parts/actor-spellbook.hbs"),
      "utf8",
    );
    expect(spellbookHbs).toContain('{{#if (or ../hybrid (eq ../type "hybrid"))}}');
    expect(spellbookHbs).toContain('data-hybrid-counter="prepared"');
    expect(spellbookHbs).toContain('data-hybrid-counter="casts"');
    expect(spellbookHbs).toContain("section.preparation.value");
    expect(spellbookHbs).toContain("section.preparation.max");
    expect(spellbookHbs).not.toMatch(/(?<![a-zA-Z0-9-])style\s*=/i);
    expect(spellbookHbs).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
  });
});
