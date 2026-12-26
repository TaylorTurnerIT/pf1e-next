import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  LAST_PREPARED_SPELLS_FLAG,
  PF1_NEXT_FLAG_SCOPE,
  REST_8H_DURATION_SECONDS,
  buildNonClobberingPreparedSpellsFlagUpdate,
  buildSmartRestSummary,
  planKeepYesterdaysPreparations,
  snapshotPreparedSpells,
} from "../../module/ux-next/apps/smart-rest-helpers";
import {
  createFigmentManagerState,
  placeFigmentMarker,
  type CreativeCasterProfile,
} from "../../module/combat-next/figment-manager";
import * as FigmentBridge from "../../module/ux-next/canvas/foundry-figment-bridge.mjs";

// Type-safe aliases until foundry-figment-bridge.d.mts is extended in Wave 2.
const {
  attachDisbeliefTrackerLauncher,
  buildConcealSpellState,
  dismissFleetingSpell,
  resolveShadowGambitTrigger,
} = FigmentBridge as Record<string, any>;

const origGlobals: Record<string, unknown> = {};
const savedKeys = ["foundry", "canvas", "CONST", "game", "Hooks", "PIXI", "CONFIG", "MeasuredTemplateDocument", "_loc"];

function makeFakeElement(tag: string) {
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Array<(ev?: any) => void>>();
  const children: any[] = [];
  const el: any = {
    tagName: tag.toUpperCase(),
    className: "",
    textContent: "",
    innerHTML: "",
    checked: false,
    disabled: false,
    value: "",
    name: "",
    type: "",
    children,
    setAttribute(k: string, v: string) {
      attrs.set(k, String(v));
      if (k === "data-action") el.dataset.action = String(v);
    },
    getAttribute(k: string) {
      return attrs.get(k) ?? null;
    },
    dataset: {} as Record<string, string>,
    append(...nodes: any[]) {
      el.children.push(...nodes);
    },
    remove() {
      // no-op for detached mock
    },
    addEventListener(type: string, fn: (ev?: any) => void, opts?: { signal?: AbortSignal }) {
      if (opts?.signal?.aborted) return;
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
      opts?.signal?.addEventListener("abort", () => {
        const cur = listeners.get(type) ?? [];
        listeners.set(type, cur.filter((f) => f !== fn));
      });
    },
    dispatchClick() {
      for (const fn of [...(listeners.get("click") ?? [])]) {
        fn({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
      }
    },
    querySelector(selector: string): any {
      for (const child of el.children) {
        if (
          selector === '[data-action="openDisbeliefTracker"]'
          && (child.dataset?.action === "openDisbeliefTracker" || child.getAttribute?.("data-action") === "openDisbeliefTracker")
        ) {
          return child;
        }
        if (selector === 'input[name="keepYesterdaysPreparations"]' && child.name === "keepYesterdaysPreparations") {
          return child;
        }
        if (selector === ".col.right" && child.className === "col right") {
          return child;
        }
        const nested = child.querySelector?.(selector);
        if (nested) return nested;
      }
      return null;
    },
  };
  return el;
}

describe("Stage 3 #10 & #12 — Smart Rest, AoE Aiming & GM Illusion Launcher", () => {
  let AbilityTemplateMod: any;
  let ActorRestDialogMod: any;
  let hookRegistry: Map<string, Array<{ id: number; fn: (...args: any[]) => any }>>;
  let nextHookId = 1;

  beforeAll(async () => {
    for (const k of savedKeys) {
      origGlobals[k] = (globalThis as Record<string, unknown>)[k];
    }

    hookRegistry = new Map();
    const hooksMock = {
      on(event: string, fn: (...args: any[]) => any) {
        const id = nextHookId++;
        const list = hookRegistry.get(event) ?? [];
        list.push({ id, fn });
        hookRegistry.set(event, list);
        return id;
      },
      off(event: string, ref: number | ((...args: any[]) => any)) {
        const list = hookRegistry.get(event) ?? [];
        hookRegistry.set(
          event,
          list.filter((entry) => entry.id !== ref && entry.fn !== ref),
        );
      },
      once(event: string, fn: (...args: any[]) => any) {
        const id = nextHookId++;
        const wrapped = (...args: any[]) => {
          hooksMock.off(event, id);
          fn(...args);
        };
        const list = hookRegistry.get(event) ?? [];
        list.push({ id, fn: wrapped });
        hookRegistry.set(event, list);
        return id;
      },
      emit(event: string, ...args: any[]) {
        for (const entry of [...(hookRegistry.get(event) ?? [])]) {
          entry.fn(...args);
        }
      },
      count(event: string) {
        return (hookRegistry.get(event) ?? []).length;
      },
    };

    class MockDocumentSheetV2 {
      document: any;
      element: any;
      constructor(opts: any = {}) {
        this.document = opts.document ?? opts;
        this.element = opts.element ?? null;
      }
      async _onRender(_ctx?: any, _opts?: any) {}
      async _onClose(_opts?: any) {}
    }

    const HandlebarsApplicationMixin = (base: any) => class extends base {};

    class MockTemplateLayer {}
    class MockMeasuredTemplate {
      document: any;
      scene: any;
      layer: any;
      controlIcon: any;
      constructor(doc: any) {
        this.document = doc;
        this.scene = (globalThis as any).canvas?.scene ?? null;
        this.layer = { activate: vi.fn(), _onDragLeftCancel: vi.fn(), preview: { addChild: vi.fn() } };
        this.controlIcon = { removeAllListeners: vi.fn() };
      }
      async draw() {}
      refresh() {}
      getTokensWithin(): any[] {
        return [];
      }
    }

    (globalThis as any).CONST = {
      MEASURED_TEMPLATE_TYPES: { CONE: "cone", CIRCLE: "circle", RECTANGLE: "rect", RAY: "ray" },
      TOKEN_DISPOSITIONS: { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 },
      GRID_SNAPPING_MODES: { CENTER: 1, EDGE_MIDPOINT: 2, CORNER: 4 },
      GRID_TYPES: { GRIDLESS: 0, SQUARE: 1 },
    };
    (globalThis as any).Hooks = hooksMock;
    (globalThis as any)._loc = (key: string) => key;
    (globalThis as any).foundry = {
      applications: { api: { DocumentSheetV2: MockDocumentSheetV2, HandlebarsApplicationMixin } },
      canvas: {
        layers: { TemplateLayer: MockTemplateLayer },
        placeables: { MeasuredTemplate: MockMeasuredTemplate },
        geometry: { Ray: class {} },
      },
    };
    (globalThis as any).canvas = {
      grid: { size: 100, isHexagonal: false, isSquare: true, getSnappedPoint: (p: any) => p },
      dimensions: { distance: 5, size: 100 },
      scene: { activeLevel: { id: "lvl-0" }, tokens: { has: () => true } },
      stage: { on: vi.fn(), off: vi.fn() },
      app: { view: { addEventListener: vi.fn(), removeEventListener: vi.fn() } },
      interface: {
        children: [] as any[],
        addChild(child: any) {
          child.parent = this;
          this.children.push(child);
        },
        removeChild(child: any) {
          this.children = this.children.filter((c: any) => c !== child);
          child.parent = null;
        },
      },
      tokens: { placeables: [], controlled: [] },
    };
    (globalThis as any).PIXI = {
      Container: class {
        children: any[] = [];
        parent: any = null;
        name = "";
        eventMode = "";
        interactiveChildren = false;
        destroyed = false;
        addChild(c: any) { this.children.push(c); }
        destroy() { this.destroyed = true; this.children = []; }
      },
      Graphics: class {
        cleared = 0;
        clear() { this.cleared += 1; }
        lineStyle() {}
        drawCircle() {}
      },
      Text: class {
        text = "";
        visible = false;
        position = { x: 0, y: 0, set(x: number, y: number) { this.x = x; this.y = y; } };
      },
    };
    (globalThis as any).game = {
      user: { id: "user-p1", isGM: false, targets: [], _onUpdateTokenTargets: vi.fn() },
      time: { worldTime: 0 },
    };
    (globalThis as any).CONFIG = {
      MeasuredTemplate: {
        defaults: { width: 5, angle: 90 },
        documentClass: class {
          t: string;
          distance: number;
          flags: Record<string, any>;
          x = 0;
          y = 0;
          direction = 0;
          constructor(data: any) {
            this.t = data.t;
            this.distance = data.distance;
            this.flags = structuredClone(data.flags ?? {});
          }
          getFlag(scope: string, key: string) {
            return this.flags?.[scope]?.[key];
          }
          updateSource(patch: Record<string, any>) {
            for (const [k, v] of Object.entries(patch)) {
              if (k === "flags.pf1-next.selectiveExcludedIds") {
                this.flags["pf1-next"] = { ...(this.flags["pf1-next"] ?? {}), selectiveExcludedIds: v };
              }
              else {
                (this as any)[k] = v;
              }
            }
          }
          toObject() {
            return { t: this.t, distance: this.distance, flags: structuredClone(this.flags), x: this.x, y: this.y, direction: this.direction };
          }
          delete() {}
        },
      },
    };

    // @ts-expect-error Dynamic import of .mjs without companion .d.mts in Wave 1
    AbilityTemplateMod = await import("../../module/canvas/ability-template.mjs");
    // @ts-expect-error Dynamic import of .mjs without companion .d.mts in Wave 1
    ActorRestDialogMod = await import("../../module/applications/actor/actor-rest.mjs");
  });

  afterAll(() => {
    for (const k of savedKeys) {
      if (origGlobals[k] === undefined) {
        delete (globalThis as Record<string, unknown>)[k];
      }
      else {
        (globalThis as Record<string, unknown>)[k] = origGlobals[k];
      }
    }
  });

  // -------------------------------------------------------------------------
  // 1. Smart Rest Helpers & ActorRestDialog Integration
  // -------------------------------------------------------------------------
  describe("Smart Rest Helpers & ActorRestDialog", () => {
    it("detects dirty daily resources and excludes ability drain and wand/scroll/staff/potion charges", () => {
      const actor = {
        id: "pc-wiz",
        system: {
          attributes: {
            hp: { value: 18, max: 32, nonlethal: 0 },
            spells: {
              spellbooks: {
                primary: {
                  spells: {
                    spell1: { value: 2, max: 4 },
                    spell3: { value: 0, max: 2 },
                  },
                },
              },
            },
          },
          abilities: {
            str: { damage: 2, drain: 0 },
            con: { damage: 0, drain: 1 },
          },
        },
        items: [
          { id: "feat-arc-bond", name: "Arcane Bond", type: "feat", system: { uses: { per: "day", value: 0, max: 1 } } },
          { id: "wand-clw", name: "Wand of CLW", type: "consumable", system: { subType: "wand", uses: { per: "day", value: 12, max: 50 } } },
          { id: "staff-fire", name: "Staff of Fire", type: "consumable", system: { subType: "staff", uses: { value: 3, max: 10 } } },
          { id: "potion-bark", name: "Potion of Barkskin", type: "consumable", system: { subType: "potion", uses: { value: 0, max: 1 } } },
          { id: "feat-full", name: "Full Daily", type: "feat", system: { uses: { per: "day", value: 3, max: 3 } } },
        ],
      };

      const summary = buildSmartRestSummary(actor);
      expect(summary.durationSeconds).toBe(REST_8H_DURATION_SECONDS);
      expect(summary.dirtyResources.missingHp).toBe(14);
      expect(summary.dirtyResources.hasMissingHp).toBe(true);
      expect(summary.dirtyResources.abilityDamageKeys).toEqual(["str"]);
      expect(summary.dirtyResources.abilityDrainKeys).toEqual(["con"]);
      expect(summary.dirtyResources.hasAbilityDrain).toBe(true);
      expect(summary.dirtyResources.totalExpendedSpells).toBe(4);
      expect(summary.dirtyResources.depletedDailyItems.map((i) => i.itemId)).toEqual(["feat-arc-bond"]);
      expect(summary.dirtyResources.nonRecoverableConsumableCount).toBe(3);
      expect(summary.recommendedOptions).toEqual({
        restoreHealth: true,
        restoreDailyUses: true,
        hours: 8,
      });
      expect(summary.nonRecoverableNotes.length).toBe(2);
      expect(summary.originalBookVerified).toBe(false);
    });

    it("recommends unchecked restore checkboxes when actor resources are completely clean", () => {
      const cleanActor = {
        system: { attributes: { hp: { value: 40, max: 40, nonlethal: 0 } } },
        items: [
          { id: "feat-ok", name: "Smite", type: "feat", system: { uses: { per: "day", value: 2, max: 2 } } },
        ],
      };
      const summary = buildSmartRestSummary(cleanActor);
      expect(summary.dirtyResources.hasDirtyHealth).toBe(false);
      expect(summary.dirtyResources.hasDirtyDailyUses).toBe(false);
      expect(summary.recommendedOptions.restoreHealth).toBe(false);
      expect(summary.recommendedOptions.restoreDailyUses).toBe(false);
    });

    it("flags buffs expiring within the 8-hour rest window (<= 28800s) and ignores longer/permanent buffs", () => {
      const actor = {
        items: [
          { id: "b-exact", name: "Mage Armor (8h)", type: "buff", system: { active: true, duration: { value: 8, units: "hour" } } },
          { id: "b-over", name: "Long Buff (9h)", type: "buff", system: { active: true, duration: { value: 9, units: "hour" } } },
          { id: "b-short", name: "Shield (5m)", type: "buff", system: { active: true, duration: { value: 5, units: "minute" } } },
          { id: "b-off", name: "Inactive Buff", type: "buff", system: { active: false, duration: { value: 1, units: "minute" } } },
          { id: "b-perm", name: "Permanent Aura", type: "buff", system: { active: true, duration: { value: "", units: "perm" } } },
        ],
        timedBuffs: [
          { id: "tb-exp", name: "Heroism", durationKind: "10 min/level" as const, expiresAtSeconds: 10_000 },
          { id: "tb-long", name: "Endure Elements", durationKind: "hour/level" as const, expiresAtSeconds: 40_000 },
          { id: "tb-conc", name: "Silent Image", durationKind: "concentration" as const, maxDurationSeconds: null },
        ],
      };

      const summary = buildSmartRestSummary(actor, { hours: 8, currentWorldTimeSeconds: 1_000 });
      // Sleep during 8h rest breaks concentration (tb-conc) in addition to time-elapsed buffs (CRB p. 206)
      expect(summary.expiringBuffs.map((b) => b.id)).toEqual(["tb-conc", "b-short", "tb-exp", "b-exact"]);
    });

    it("snapshots and restores Keep Yesterday's Preparations strictly within slot caps without clobbering", () => {
      const yesterdayActor = {
        system: {
          attributes: {
            spells: {
              spellbooks: {
                primary: {
                  spells: {
                    spell1: { value: 0, max: 3 },
                    spell3: { value: 0, max: 2 },
                  },
                },
              },
            },
          },
        },
        items: [
          { id: "sp-mm", name: "Magic Missile", type: "spell", system: { spellbook: "primary", level: 1, preparation: { value: 0, max: 2 } } },
          { id: "sp-sh", name: "Shield", type: "spell", system: { spellbook: "primary", level: 1, preparation: { value: 0, max: 1 } } },
          { id: "sp-fb", name: "Fireball", type: "spell", system: { spellbook: "primary", level: 3, preparation: { value: 0, max: 2 } } },
        ],
      };

      const snapshot = snapshotPreparedSpells(yesterdayActor, { nowMs: 1234 });
      expect(snapshot?.entries.length).toBe(3);

      // Non-clobbering: empty snapshot returns null; existing valid snapshot preserved
      expect(snapshotPreparedSpells({ items: [] })).toBeNull();
      expect(buildNonClobberingPreparedSpellsFlagUpdate(snapshot, null)).toBeNull();
      expect(buildNonClobberingPreparedSpellsFlagUpdate(snapshot, snapshot, { preserveExisting: true })).toBeNull();

      // Current actor lost a 3rd-level slot (cap dropped from 2 to 1), prepared Haste instead, and forgot Shield
      const todayActor = {
        system: {
          attributes: {
            spells: {
              spellbooks: {
                primary: {
                  spells: {
                    spell1: { value: 3, max: 3 },
                    spell3: { value: 1, max: 1 },
                  },
                },
              },
            },
          },
        },
        items: [
          { id: "sp-mm", name: "Magic Missile", type: "spell", system: { spellbook: "primary", level: 1, preparation: { value: 0, max: 0 } } },
          { id: "sp-fb", name: "Fireball", type: "spell", system: { spellbook: "primary", level: 3, preparation: { value: 0, max: 0 } } },
          { id: "sp-ha", name: "Haste", type: "spell", system: { spellbook: "primary", level: 3, preparation: { value: 1, max: 1 } } },
        ],
      };

      const plan = planKeepYesterdaysPreparations(snapshot, todayActor);
      expect(plan.ok).toBe(true);
      expect(plan.skippedMissingSpellIds).toEqual(["sp-sh"]);
      expect(plan.cappedEntries).toEqual([
        { spellId: "sp-fb", name: "Fireball", spellbook: "primary", level: 3, requested: 2, granted: 1 },
      ]);
      // Fireball capped to 1/1, Magic Missile restored to 2/2, and non-snapshot Haste zeroed to 0/0!
      expect(plan.itemUpdates).toEqual([
        { _id: "sp-mm", "system.preparation.value": 2, "system.preparation.max": 2 },
        { _id: "sp-fb", "system.preparation.value": 1, "system.preparation.max": 1 },
        { _id: "sp-ha", "system.preparation.value": 0, "system.preparation.max": 0 },
      ]);
    });

    it("ActorRestDialog._rest keeps legacy performRest options clean and applies Keep Yesterday's Preparations", async () => {
      const performRest = vi.fn(async () => ({}));
      const updateEmbeddedDocuments = vi.fn(async () => []);
      const setFlag = vi.fn(async () => ({}));
      const savedSnap = {
        version: 1,
        savedAtMs: 1,
        entries: [{ spellId: "sp-fb", spellbook: "primary", level: 3, name: "Fireball", preparedMax: 2 }],
        slotCapsByBookAndLevel: { primary: { "3": 1 } },
      };
      const actor: any = {
        id: "pc-1",
        name: "Ezren",
        isOwner: true,
        flags: { [PF1_NEXT_FLAG_SCOPE]: { [LAST_PREPARED_SPELLS_FLAG]: savedSnap } } as Record<string, Record<string, any>>,
        getFlag: (scope: string, key: string) => actor.flags[scope]?.[key],
        system: {
          attributes: {
            hp: { value: 10, max: 20 },
            spells: { spellbooks: { primary: { spells: { spell3: { value: 0, max: 1 } } } } },
          },
        },
        items: [
          { id: "sp-fb", name: "Fireball", type: "spell", system: { spellbook: "primary", level: 3, preparation: { value: 0, max: 0 } } },
        ],
        performRest,
        updateEmbeddedDocuments,
        setFlag,
      };

      const dlg = new ActorRestDialogMod.ActorRestDialog({ document: actor });
      const ctx = await dlg._prepareContext({});
      expect(ctx.buttons[0].type).toBe("submit");
      expect(ctx.smartRest.hasSavedPreparations).toBe(true);

      await ActorRestDialogMod.ActorRestDialog._rest.call(dlg, {}, {}, {
        object: { restoreHealth: true, restoreDailyUses: true, hours: 8, keepYesterdaysPreparations: true },
      });

      // Legacy performRest MUST NOT receive unknown keepYesterdaysPreparations property
      expect(performRest).toHaveBeenCalledWith({ restoreHealth: true, restoreDailyUses: true, hours: 8 });
      // Existing saved snapshot preserved (non-clobbering!)
      expect(setFlag).not.toHaveBeenCalled();
      // Restored strictly capped to live slot max (1 instead of 2)
      expect(updateEmbeddedDocuments).toHaveBeenCalledWith("Item", [
        { _id: "sp-fb", "system.preparation.value": 1, "system.preparation.max": 1 },
      ]);
    });

    it("RAI-3: supports PF1e v14 spellcasting schema, skips spontaneous & unlimited cantrips, and prefers Day 2 snapshot", async () => {
      const v14Actor = {
        id: "pc-hyb",
        name: "V14 Caster",
        isOwner: true,
        items: [
          {
            id: "prof-wiz",
            name: "Wizard",
            type: "spellcasting",
            system: {
              identifier: "wizard",
              type: "prepared",
              prepared: true,
              spontaneous: false,
              cantrips: { enabled: true, limited: false },
              levels: {
                0: { slots: { max: 4, used: 0 } },
                1: { preparation: { max: 2, used: 0 }, slots: { max: 2, used: 1 } },
              },
            },
          },
          {
            id: "prof-sorc",
            name: "Sorcerer",
            type: "spellcasting",
            system: {
              identifier: "sorcerer",
              type: "spontaneous",
              prepared: false,
              spontaneous: true,
              cantrips: { enabled: true, limited: false },
              levels: { 1: { slots: { max: 4, used: 0 } } },
            },
          },
          { id: "sp-detect", name: "Detect Magic", type: "spell", system: { profile: "wizard", level: 0, preparation: { value: 1, max: 1 } } },
          { id: "sp-grease", name: "Grease", type: "spell", system: { profile: "wizard", level: 1, preparation: { value: 1, max: 2 } } },
          { id: "sp-sorc-mm", name: "Magic Missile", type: "spell", system: { profile: "sorcerer", level: 1, preparation: { value: 1, max: 1 } } },
        ],
      };

      const summary = buildSmartRestSummary(v14Actor);
      // 1 cast of prepared Grease is deduplicated against wizard level 1 slots.used=1 (never double-counted!)
      expect(summary.dirtyResources.totalExpendedSpells).toBe(1);

      // Snapshot skips spontaneous known spell AND unlimited cantrip
      const snap = snapshotPreparedSpells(v14Actor, { nowMs: 200 });
      expect(snap?.entries.map((e) => e.spellId)).toEqual(["sp-grease"]);
      expect(snap?.slotCapsByBookAndLevel.wizard?.["1"]).toBe(2);

      // Restore NEVER touches spontaneous spells or unlimited cantrips
      const restorePlan = planKeepYesterdaysPreparations(snap, v14Actor);
      expect(restorePlan.itemUpdates).toEqual([
        { _id: "sp-grease", "system.preparation.value": 2, "system.preparation.max": 2 },
      ]);

      // Day 2 evening rest with Keep checked prefers Day 2 (Grease) over stale Day 1 flag (Magic Missile)
      const performRest = vi.fn(async () => ({}));
      const updateEmbeddedDocuments = vi.fn(async () => []);
      const setFlag = vi.fn(async () => ({}));
      const staleDay1 = {
        version: 1,
        savedAtMs: 1,
        entries: [{ spellId: "sp-mm", spellbook: "wizard", level: 1, name: "Magic Missile", preparedMax: 2 }],
        slotCapsByBookAndLevel: { wizard: { "1": 2 } },
      };
      const day2Actor: any = {
        ...v14Actor,
        flags: { [PF1_NEXT_FLAG_SCOPE]: { [LAST_PREPARED_SPELLS_FLAG]: staleDay1 } } as Record<string, Record<string, any>>,
        getFlag: (s: string, k: string) => day2Actor.flags[s]?.[k],
        performRest,
        updateEmbeddedDocuments,
        setFlag,
      };
      const dlg = new ActorRestDialogMod.ActorRestDialog({ document: day2Actor });
      await ActorRestDialogMod.ActorRestDialog._rest.call(dlg, {}, {}, {
        object: { restoreHealth: true, restoreDailyUses: true, hours: 8, keepYesterdaysPreparations: true },
      });
      expect(updateEmbeddedDocuments).toHaveBeenCalledWith("Item", [
        { _id: "sp-grease", "system.preparation.value": 2, "system.preparation.max": 2 },
      ]);
      expect(setFlag).toHaveBeenCalledWith(
        PF1_NEXT_FLAG_SCOPE,
        LAST_PREPARED_SPELLS_FLAG,
        expect.objectContaining({ entries: [expect.objectContaining({ spellId: "sp-grease" })] }),
      );
    });

    it("RAI-3: declaratively syncs Smart Rest DOM on hours change without document.createElement and preserves Keep checked state", async () => {
      const makeSyncEl = (tag: string, hidden = false) => {
        const el = makeFakeElement(tag);
        el.hidden = hidden;
        const classes = new Set<string>();
        el.classList = {
          toggle(cls: string, force?: boolean) {
            if (force === undefined) {
              if (classes.has(cls)) classes.delete(cls);
              else classes.add(cls);
            }
            else if (force) classes.add(cls);
            else classes.delete(cls);
          },
          contains(cls: string) {
            return classes.has(cls);
          },
        };
        const removed: string[] = [];
        el.removeAttribute = (k: string) => {
          removed.push(k);
          if (k === "data-tooltip") el.setAttribute(k, "");
        };
        return el;
      };

      const healthEl = makeSyncEl("input");
      const dailyEl = makeSyncEl("input");
      const careEl = makeSyncEl("input");
      const hoursEl = makeSyncEl("input");
      hoursEl.value = "8";
      const keepEl = makeSyncEl("input");
      const keepRowEl = makeSyncEl("label");
      const keepLabelEl = makeSyncEl("span");
      const keepHintEl = makeSyncEl("p", true);
      const expiringEl = makeSyncEl("p", true);
      const nonRecoverableEl = makeSyncEl("p", true);

      const listenersMap = new Map<string, Array<() => void>>();
      const origAdd = hoursEl.addEventListener;
      hoursEl.addEventListener = (type: string, fn: any, opts: any) => {
        const list = listenersMap.get(type) ?? [];
        list.push(fn);
        listenersMap.set(type, list);
        origAdd.call(hoursEl, type, fn, opts);
      };

      const selectorMap: Record<string, any> = {
        'input[name="restoreHealth"]': healthEl,
        'input[name="restoreDailyUses"]': dailyEl,
        'input[name="longTermCare"]': careEl,
        'input[name="hours"]': hoursEl,
        'input[name="keepYesterdaysPreparations"]': keepEl,
        "[data-smart-rest-keep-row]": keepRowEl,
        "[data-smart-rest-keep-label]": keepLabelEl,
        "[data-smart-rest-keep-hint]": keepHintEl,
        "[data-smart-rest-expiring]": expiringEl,
        "[data-smart-rest-non-recoverable]": nonRecoverableEl,
      };
      const rootEl = {
        querySelector: (sel: string) => selectorMap[sel] ?? null,
      };

      const actor = {
        id: "pc-dom",
        items: [
          { id: "sp-1", name: "Shield", type: "spell", system: { profile: "primary", level: 1, preparation: { value: 0, max: 1 } } },
          { id: "b-long", name: "Mage Armor", type: "buff", system: { active: true, duration: { value: 10, units: "hour" } } },
        ],
      };

      const dlg = new ActorRestDialogMod.ActorRestDialog({ document: actor, element: rootEl });
      expect(ActorRestDialogMod.ActorRestDialog.DEFAULT_OPTIONS.classes).toContain("pf1n-app");
      expect(ActorRestDialogMod.ActorRestDialog.DEFAULT_OPTIONS.classes).toContain("is-shell-managed");
      expect(ActorRestDialogMod.ActorRestDialog.PARTS.footer).toBeUndefined();

      const ctx = await dlg._prepareContext({});
      expect(ctx.keepDisabled).toBe(false);
      expect(ctx.keepDisabledReason).toBe("");
      expect(ctx.hasExpiringBuffs).toBe(false);
      expect(ctx.durationInputId).toBe("pf1n-rest-hours-pc-dom");

      await dlg._onRender(ctx, {});
      expect(keepEl.disabled).toBe(false);
      expect(expiringEl.hidden).toBe(true);
      keepEl.checked = true;

      // Fire input event on hours input -> declarative nodes update in place -> checked state persists
      hoursEl.value = "12";
      for (const fn of listenersMap.get("input") ?? []) fn();

      expect(keepEl.checked).toBe(true);
      expect(expiringEl.hidden).toBe(false);
      expect(expiringEl.textContent).toContain("Expiring during 12h rest: Mage Armor");

      // Cancel action calls close()
      const closeSpy = vi.fn(async () => dlg);
      dlg.close = closeSpy;
      await ActorRestDialogMod.ActorRestDialog._onCancel.call(dlg);
      expect(closeSpy).toHaveBeenCalledTimes(1);

      await dlg._onClose({});

      // Non-prepared caster receives disabled toggle + clear tooltip/hint reason
      const martialDlg = new ActorRestDialogMod.ActorRestDialog({ document: { id: "pc-fgt", items: [] } });
      const martialCtx = await martialDlg._prepareContext({});
      expect(martialCtx.keepDisabled).toBe(true);
      expect(martialCtx.keepDisabledReason.length).toBeGreaterThan(0);
    });
  });

  // -------------------------------------------------------------------------
  // 2. Interactive AoE Aiming Polish
  // -------------------------------------------------------------------------
  describe("Interactive AoE Aiming Polish", () => {
    it("snaps cone/ray origins onto the caster token perimeter across corners, edges, center, and Large tokens", () => {
      const { snapOriginToCasterPerimeter } = AbilityTemplateMod;
      const caster = { document: { x: 100, y: 100, width: 1, height: 1 } };

      // East, SE, South, West, NW edge/corner snaps
      expect(snapOriginToCasterPerimeter("cone", { x: 350, y: 150 }, caster, { gridSize: 100 }))
        .toMatchObject({ x: 200, y: 150, direction: 0, snapped: true });
      expect(snapOriginToCasterPerimeter("cone", { x: 300, y: 300 }, caster, { gridSize: 100 }))
        .toMatchObject({ x: 200, y: 200, direction: 45, snapped: true });
      expect(snapOriginToCasterPerimeter("ray", { x: 150, y: 400 }, caster, { gridSize: 100 }))
        .toMatchObject({ x: 150, y: 200, direction: 90, snapped: true });
      expect(snapOriginToCasterPerimeter("ray", { x: 0, y: 150 }, caster, { gridSize: 100 }))
        .toMatchObject({ x: 100, y: 150, direction: 180, snapped: true });
      expect(snapOriginToCasterPerimeter("cone", { x: 0, y: 0 }, caster, { gridSize: 100 }))
        .toMatchObject({ x: 100, y: 100, direction: 225, snapped: true });

      // Pointer at exact caster center: deterministic perimeter edge, never NaN
      expect(snapOriginToCasterPerimeter("cone", { x: 150, y: 150 }, caster, { gridSize: 100 }))
        .toMatchObject({ x: 200, y: 150, direction: 0, snapped: true });

      // Pointer inside square still snaps outward to perimeter
      expect(snapOriginToCasterPerimeter("cone", { x: 175, y: 150 }, caster, { gridSize: 100 }))
        .toMatchObject({ x: 200, y: 150, snapped: true });

      // 2x2 Large token
      const largeCaster = { document: { x: 0, y: 0, width: 2, height: 2 } };
      expect(snapOriginToCasterPerimeter("cone", { x: 400, y: 100 }, largeCaster, { gridSize: 100 }))
        .toMatchObject({ x: 200, y: 100, snapped: true });
      expect(snapOriginToCasterPerimeter("cone", { x: 400, y: 400 }, largeCaster, { gridSize: 100 }))
        .toMatchObject({ x: 200, y: 200, snapped: true });

      // Circle and Ctrl-bypass do not snap
      expect(snapOriginToCasterPerimeter("circle", { x: 175, y: 150 }, caster, { gridSize: 100 }).snapped).toBe(false);
      expect(snapOriginToCasterPerimeter("cone", { x: 350, y: 150 }, caster, { gridSize: 100, bypassSnap: true }).snapped).toBe(false);
    });

    it("strictly excludes hidden, invisible, unobserved, off-level, and SECRET tokens for non-GM players", () => {
      const { countVisibleAoETargets } = AbilityTemplateMod;
      const tokens = [
        { id: "ally-1", visible: true, document: { id: "ally-1", disposition: 1, hidden: false, levelId: "lvl-0" } },
        { id: "foe-vis", visible: true, document: { id: "foe-vis", disposition: -1, hidden: false, levelId: "lvl-0" } },
        { id: "foe-hidden", visible: true, document: { id: "foe-hidden", disposition: -1, hidden: true, levelId: "lvl-0" } },
        { id: "foe-unseen", visible: false, document: { id: "foe-unseen", disposition: -1, hidden: false, levelId: "lvl-0" } },
        { id: "foe-invis", visible: true, actor: { isOwner: false, statuses: new Set(["invisible"]) }, document: { id: "foe-invis", disposition: -1, hidden: false, levelId: "lvl-0" } },
        { id: "foe-invis-eff", visible: true, actor: { isOwner: false, effects: [{ disabled: false, name: "Invisible" }] }, document: { id: "foe-invis-eff", disposition: -1, hidden: false, levelId: "lvl-0" } },
        { id: "foe-unobs", visible: true, isObserved: false, document: { id: "foe-unobs", disposition: -1, hidden: false, levelId: "lvl-0" } },
        { id: "foe-secret", visible: true, document: { id: "foe-secret", disposition: -2, hidden: false, levelId: "lvl-0" } },
        { id: "foe-lvl2", visible: true, document: { id: "foe-lvl2", disposition: -1, hidden: false, levelId: "lvl-1" } },
        { id: "ally-invis-own", visible: true, actor: { isOwner: true, statuses: new Set(["invisible"]) }, document: { id: "ally-invis-own", disposition: 1, hidden: false, levelId: "lvl-0" } },
      ];

      // Non-GM player sees ONLY ally-1, foe-vis, and their OWN invisible ally-invis-own! ZERO hidden/invisible foe leaks!
      const playerSummary = countVisibleAoETargets(tokens, {
        isGM: false,
        casterDisposition: 1,
        viewerLevelId: "lvl-0",
      });
      expect(playerSummary.visibleTokenIds).toEqual(["ally-1", "foe-vis", "ally-invis-own"]);
      expect(playerSummary.foes).toBe(1);
      expect(playerSummary.allies).toBe(2);
      expect(playerSummary.label).toBe("1 foe · 2 allies");

      // GM even explicitly requesting SECRET disposition cannot leak SECRET tokens to non-GM
      const playerSecretAttempt = countVisibleAoETargets(tokens, {
        isGM: false,
        targeting: { disposition: -2 },
        viewerLevelId: "lvl-0",
      });
      expect(playerSecretAttempt.total).toBe(0);

      // GM sees hidden + invisible enemies on the same level (excluding SECRET)
      const gmSummary = countVisibleAoETargets(tokens, {
        isGM: true,
        casterDisposition: 1,
        viewerLevelId: "lvl-0",
      });
      expect(gmSummary.visibleTokenIds).toContain("foe-hidden");
      expect(gmSummary.visibleTokenIds).toContain("foe-invis");
      expect(gmSummary.visibleTokenIds).not.toContain("foe-secret");
      expect(gmSummary.visibleTokenIds).not.toContain("foe-lvl2");

      // RAI-1: PF1e invisibility buffs, spell-name ActiveEffects, status "invisibility", conditions.invisible, isVisible:false, and v14 doc.level
      const rai1Tokens = [
        { id: "vis-ok", visible: true, isVisible: true, document: { id: "vis-ok", disposition: -1, hidden: false, level: "lvl-0" } },
        { id: "buff-invis", visible: true, actor: { isOwner: false, items: [{ type: "buff", name: "Invisibility", system: { active: true } }] }, document: { id: "buff-invis", disposition: -1, hidden: false } },
        { id: "eff-greater", visible: true, actor: { isOwner: false, effects: [{ disabled: false, name: "Greater Invisibility" }] }, document: { id: "eff-greater", disposition: -1, hidden: false } },
        { id: "eff-vanish", visible: true, actor: { isOwner: false, effects: [{ disabled: false, name: "Vanish" }] }, document: { id: "eff-vanish", disposition: -1, hidden: false } },
        { id: "eff-sphere", visible: true, actor: { isOwner: false, effects: [{ disabled: false, name: "Invisibility Sphere" }] }, document: { id: "eff-sphere", disposition: -1, hidden: false } },
        { id: "stat-invis", visible: true, actor: { isOwner: false, statuses: new Set(["invisibility"]) }, document: { id: "stat-invis", disposition: -1, hidden: false } },
        { id: "cond-invis", visible: true, actor: { isOwner: false, system: { traits: { conditions: { invisible: true } } } }, document: { id: "cond-invis", disposition: -1, hidden: false } },
        { id: "fow-unvis", isVisible: false, document: { id: "fow-unvis", disposition: -1, hidden: false } },
        { id: "v14-lvl-str", visible: true, document: { id: "v14-lvl-str", disposition: -1, hidden: false, level: "lvl-1" } },
        { id: "v14-lvl-obj", visible: true, document: { id: "v14-lvl-obj", disposition: -1, hidden: false, level: { id: "lvl-2" } } },
      ];
      const rai1Player = countVisibleAoETargets(rai1Tokens, { isGM: false, casterDisposition: 1, viewerLevelId: "lvl-0" });
      expect(rai1Player.visibleTokenIds).toEqual(["vis-ok"]);
      expect(rai1Player.foes).toBe(1);

      // Secret (-2) caster treats Hostile (-1) as allies and Friendly (+1) as foes; Neutral (0) caster keeps Neutral tokens neutral
      const mixedTokens = [
        { id: "pc-1", visible: true, document: { id: "pc-1", disposition: 1, hidden: false, levelId: "lvl-0" } },
        { id: "mob-1", visible: true, document: { id: "mob-1", disposition: -1, hidden: false, levelId: "lvl-0" } },
        { id: "civ-1", visible: true, document: { id: "civ-1", disposition: 0, hidden: false, levelId: "lvl-0" } },
      ];
      const secretCasterSummary = countVisibleAoETargets(mixedTokens, { isGM: true, casterDisposition: -2, viewerLevelId: "lvl-0" });
      expect(secretCasterSummary.foes).toBe(1);
      expect(secretCasterSummary.allies).toBe(1);
      expect(secretCasterSummary.neutral).toBe(1);

      const neutralCasterSummary = countVisibleAoETargets(mixedTokens, { isGM: true, casterDisposition: 0, viewerLevelId: "lvl-0" });
      expect(neutralCasterSummary.neutral).toBe(1);
      expect(neutralCasterSummary.allies).toBe(0);
      expect(neutralCasterSummary.foes).toBe(2);
    });

    it("enforces Selective Spell cap and blocks excluding hidden NPCs", () => {
      const { toggleSelectiveExclusion } = AbilityTemplateMod;
      const ally1 = { id: "a1", visible: true, document: { id: "a1", disposition: 1, hidden: false } };
      const ally2 = { id: "a2", visible: true, document: { id: "a2", disposition: 1, hidden: false } };
      const ally3 = { id: "a3", visible: true, document: { id: "a3", disposition: 1, hidden: false } };
      const hiddenNpc = { id: "h1", visible: true, document: { id: "h1", disposition: -1, hidden: true } };

      expect(toggleSelectiveExclusion([], ally1, { maxExclusions: 0, isGM: false }))
        .toMatchObject({ changed: false, reason: "disabled", excludedIds: [] });

      // Hidden NPC rejected for non-GM
      expect(toggleSelectiveExclusion([], hiddenNpc, { maxExclusions: 2, isGM: false }))
        .toMatchObject({ changed: false, reason: "not-visible", excludedIds: [] });

      // Fill up to cap=2
      const s1 = toggleSelectiveExclusion([], ally1, { maxExclusions: 2, isGM: false });
      expect(s1).toEqual({ changed: true, added: true, reason: null, excludedIds: ["a1"] });
      const s2 = toggleSelectiveExclusion(s1.excludedIds, ally2, { maxExclusions: 2, isGM: false });
      expect(s2).toEqual({ changed: true, added: true, reason: null, excludedIds: ["a1", "a2"] });

      // Third ally blocked at cap
      const s3 = toggleSelectiveExclusion(s2.excludedIds, ally3, { maxExclusions: 2, isGM: false });
      expect(s3).toEqual({ changed: false, added: false, reason: "cap-reached", excludedIds: ["a1", "a2"] });

      // Toggle ally1 OFF frees slot for ally3
      const s4 = toggleSelectiveExclusion(s3.excludedIds, ally1, { maxExclusions: 2, isGM: false });
      expect(s4).toEqual({ changed: true, added: false, reason: null, excludedIds: ["a2"] });
      const s5 = toggleSelectiveExclusion(s4.excludedIds, ally3, { maxExclusions: 2, isGM: false });
      expect(s5).toEqual({ changed: true, added: true, reason: null, excludedIds: ["a2", "a3"] });
    });

    it("restores prior targets on cancel, handles Shift+Click Selective Spell, persists flag on confirm, and cleans up on canvasTearDown", async () => {
      const updateTargets = vi.fn();
      (globalThis as any).game.user = {
        id: "user-p1",
        isGM: false,
        targets: [{ id: "prior-1" }, { id: "prior-deleted" }],
        _onUpdateTokenTargets: updateTargets,
      };

      const ally = { id: "ally-1", visible: true, center: { x: 50, y: 50 }, document: { id: "ally-1", x: 0, y: 0, width: 1, height: 1, disposition: 1, hidden: false, levelId: "lvl-0" } };
      const foe = { id: "foe-1", visible: true, center: { x: 150, y: 50 }, document: { id: "foe-1", x: 100, y: 0, width: 1, height: 1, disposition: -1, hidden: false, levelId: "lvl-0" } };
      const hiddenFoe = { id: "foe-hid", visible: true, center: { x: 50, y: 150 }, document: { id: "foe-hid", x: 0, y: 100, width: 1, height: 1, disposition: -1, hidden: true, levelId: "lvl-0" } };
      (globalThis as any).canvas.tokens.placeables = [{ id: "prior-1" }, ally, foe, hiddenFoe];

      // 1. Cancel restores only live prior targets and cleans up tearDown hook
      const tplCancel = AbilityTemplateMod.AbilityTemplate.fromData(
        { type: "circle", distance: 20 },
        { selectiveMaxExclusions: 1 },
      );
      tplCancel.getTokensWithin = () => [ally, foe, hiddenFoe];
      const cancelPromise = tplCancel.drawPreview({});
      await Promise.resolve();
      expect((globalThis as any).Hooks.count("canvasTearDown")).toBe(1);
      tplCancel._onCancel({});
      await expect(cancelPromise).rejects.toBeUndefined();
      expect(updateTargets).toHaveBeenLastCalledWith(["prior-1"]);
      expect((globalThis as any).Hooks.count("canvasTearDown")).toBe(0);

      // 2. Shift+Click excludes ally without confirming (and empty ground also does not confirm!); confirm persists selectiveExcludedIds flag and destroys PIXI overlay
      const tplConfirm = AbilityTemplateMod.AbilityTemplate.fromData(
        { type: "circle", distance: 20 },
        { selectiveMaxExclusions: 1 },
      );
      tplConfirm.getTokensWithin = () => [ally, foe, hiddenFoe];
      const confirmPromise = tplConfirm.drawPreview({});
      await Promise.resolve();
      tplConfirm._previewTargets({ x: 80, y: 80 });
      expect((globalThis as any).canvas.interface.children.length).toBe(1);

      // RAI-2: Shift+Click on empty ground or hidden NPC MUST NOT commit template placement
      let resolvedEarly = false;
      void confirmPromise.then(() => { resolvedEarly = true; });
      tplConfirm._onConfirm({
        shiftKey: true,
        getLocalPosition: () => ({ x: 999, y: 999 }),
        stopPropagation: vi.fn(),
        preventDefault: vi.fn(),
      });
      await Promise.resolve();
      expect(resolvedEarly).toBe(false);

      // RAI-2: FederatedPointerEvent getLocalPosition works without event.data
      tplConfirm._onConfirm({
        shiftKey: true,
        getLocalPosition: () => ({ x: 50, y: 50 }),
        stopPropagation: vi.fn(),
        preventDefault: vi.fn(),
      });

      // RAI-2: _onRotate refreshes target preview immediately
      const previewSpy = vi.spyOn(tplConfirm, "_previewTargets");
      tplConfirm._onRotate({
        deltaY: 1,
        ctrlKey: false,
        shiftKey: false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
      expect(previewSpy).toHaveBeenCalledTimes(1);

      // Normal click confirms and persists ONLY ally-1
      tplConfirm._onConfirm({ shiftKey: false });
      const res = await confirmPromise;
      expect(res.result).toBe(true);
      expect(res.selectiveExcludedIds).toEqual(["ally-1"]);
      expect(tplConfirm.document.getFlag("pf1-next", "selectiveExcludedIds")).toEqual(["ally-1"]);
      expect((globalThis as any).canvas.interface.children.length).toBe(0);
      expect((globalThis as any).Hooks.count("canvasTearDown")).toBe(0);

      // 3. canvasTearDown during active preview disposes overlay and listeners cleanly
      const tplTear = AbilityTemplateMod.AbilityTemplate.fromData({ type: "circle", distance: 20 });
      tplTear.getTokensWithin = () => [ally, foe];
      const tearPromise = tplTear.drawPreview({});
      await Promise.resolve();
      tplTear._previewTargets({ x: 40, y: 40 });
      expect((globalThis as any).canvas.interface.children.length).toBe(1);
      (globalThis as any).Hooks.emit("canvasTearDown");
      await expect(tearPromise).rejects.toBeUndefined();
      expect((globalThis as any).canvas.interface.children.length).toBe(0);
      expect((globalThis as any).Hooks.count("canvasTearDown")).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // 3. GM Illusion/Disbelief Launcher & Tier-C Creative Magic Triggers
  // -------------------------------------------------------------------------
  describe("GM Disbelief Launcher & Tier-C Creative Magic Triggers", () => {
    const casterProfile: CreativeCasterProfile = {
      id: "caster-1",
      name: "Vex",
      casterLevel: 6,
      castingAbilityMod: 4,
      feats: ["Shadow Gambit", "Fleeting Spell", "Conceal Spell"],
      classFeatures: [],
    };

    const nonOwnerCaster: CreativeCasterProfile = {
      id: "caster-2",
      name: "Other",
      casterLevel: 6,
      castingAbilityMod: 4,
      feats: ["Shadow Gambit"],
      classFeatures: [],
    };

    it("blocks attachDisbeliefTrackerLauncher completely for non-GM players and mounts idempotently for GM", async () => {
      const placed = placeFigmentMarker(createFigmentManagerState(1), {
        id: "fig-hud",
        spellName: "Silent Image",
        caster: casterProfile,
        linkedEffectIds: ["eff-1"],
      });
      const markerTile = {
        id: "tile-1",
        document: {
          id: "tile-1",
          flags: { "pf1-next": { isFigmentMarker: true, figmentMarkerId: "fig-hud" } },
        },
      };
      const normalTile = {
        id: "tile-norm",
        document: { id: "tile-norm", flags: {} },
      };

      const hooksRef = (globalThis as any).Hooks;
      const beforeTileHooks = hooksRef.count("renderTileHUD");

      // Non-GM denied: ZERO hooks registered
      const playerLauncher = attachDisbeliefTrackerLauncher(() => placed.state, {
        game: { user: { id: "p1", isGM: false } },
        Hooks: hooksRef,
      });
      expect(playerLauncher.attached).toBe(false);
      expect(playerLauncher.reason).toBe("gm-only");
      expect(hooksRef.count("renderTileHUD")).toBe(beforeTileHooks);
      expect(await playerLauncher.invokeForPlaceable(markerTile)).toEqual({
        opened: false,
        reason: "gm-only",
        app: null,
      });

      // GM attaches cleanly
      const mockRender = vi.fn(async () => ({}));
      class MockApp {
        render = mockRender;
      }
      const gmGame = { user: { id: "gm-1", isGM: true } };
      const gmLauncher = attachDisbeliefTrackerLauncher(() => placed.state, {
        game: gmGame,
        Hooks: hooksRef,
        AppClass: MockApp,
        document: { createElement: (t: string) => makeFakeElement(t) },
      });
      expect(gmLauncher.attached).toBe(true);
      expect(hooksRef.count("renderTileHUD")).toBe(beforeTileHooks + 1);

      // Normal tile gets ZERO buttons
      const normalRoot = makeFakeElement("div");
      const normalCol = makeFakeElement("div");
      normalCol.className = "col right";
      normalRoot.append(normalCol);
      hooksRef.emit("renderTileHUD", { object: normalTile }, normalRoot);
      expect(normalCol.children.length).toBe(0);

      // Figment marker tile gets exactly ONE accessible <button type="button"> idempotently
      const figRoot = makeFakeElement("div");
      const figCol = makeFakeElement("div");
      figCol.className = "col right";
      figRoot.append(figCol);
      hooksRef.emit("renderTileHUD", { object: markerTile }, figRoot);
      hooksRef.emit("renderTileHUD", { object: markerTile }, figRoot);
      expect(figCol.children.length).toBe(1);
      expect(figCol.children[0].tagName).toBe("BUTTON");
      expect(figCol.children[0].type).toBe("button");
      expect(figCol.children[0].getAttribute("aria-label")).toBe("Disbelief Tracker (GM)");
      expect(figCol.children[0].children[0].tagName).toBe("I");

      // Clicking opens Disbelief Tracker for GM
      figCol.children[0].dispatchClick();
      await Promise.resolve();
      await Promise.resolve();
      expect(mockRender).toHaveBeenCalledTimes(1);

      // If role drops to non-GM, direct invocation is blocked immediately
      gmGame.user.isGM = false;
      expect(await gmLauncher.invokeForPlaceable(markerTile)).toEqual({
        opened: false,
        reason: "gm-only",
        app: null,
      });

      gmLauncher.dispose();
      expect(hooksRef.count("renderTileHUD")).toBe(beforeTileHooks);

      // RAI-4: init-safe deferred attachment when game.user is undefined
      const deferredGame: { user?: { id: string; isGM: boolean } } = {};
      const initLauncherGm = attachDisbeliefTrackerLauncher(() => placed.state, {
        game: deferredGame,
        Hooks: hooksRef,
      });
      expect(initLauncherGm.attached).toBe(true);
      expect(initLauncherGm.deferred).toBe(true);
      expect(hooksRef.count("renderTileHUD")).toBe(beforeTileHooks);
      deferredGame.user = { id: "gm-2", isGM: true };
      hooksRef.emit("ready");
      expect(hooksRef.count("renderTileHUD")).toBe(beforeTileHooks + 1);
      initLauncherGm.dispose();
      expect(hooksRef.count("renderTileHUD")).toBe(beforeTileHooks);

      const deferredPlayerGame: { user?: { id: string; isGM: boolean } } = {};
      const initLauncherPlayer = attachDisbeliefTrackerLauncher(() => placed.state, {
        game: deferredPlayerGame,
        Hooks: hooksRef,
      });
      expect(initLauncherPlayer.deferred).toBe(true);
      deferredPlayerGame.user = { id: "p-2", isGM: false };
      hooksRef.emit("ready");
      expect(hooksRef.count("renderTileHUD")).toBe(beforeTileHooks);
      initLauncherPlayer.dispose();
    });

    it("validates dismissFleetingSpell authorization and Fleeting Spell eligibility", () => {
      const fleetingPlaced = placeFigmentMarker(createFigmentManagerState(1), {
        id: "fig-fleet",
        spellName: "Silent Image",
        caster: casterProfile,
        isFleeting: true,
        linkedEffectIds: ["eff-f"],
      });
      const normalPlaced = placeFigmentMarker(createFigmentManagerState(1), {
        id: "fig-norm",
        spellName: "Silent Image",
        caster: casterProfile,
        isFleeting: false,
      });

      // Non-owner player denied — even when spoofing options.ownerUserIds!
      const denied = dismissFleetingSpell(
        fleetingPlaced.state,
        "fig-fleet",
        { actor: { id: "caster-1", isOwner: false }, ownerUserIds: ["p2"] },
        { game: { user: { id: "p2", isGM: false } } },
      );
      expect(denied.ok).toBe(false);
      expect(denied.reason).toBe("forbidden");

      // Non-Fleeting marker rejected
      const notFleeting = dismissFleetingSpell(
        normalPlaced.state,
        "fig-norm",
        { actor: { id: "caster-1", isOwner: true } },
        { game: { user: { id: "p1", isGM: false } } },
      );
      expect(notFleeting.ok).toBe(false);
      expect(notFleeting.reason).toBe("requires-fleeting-spell");

      // Owner swift-dismisses Fleeting marker cleanly with zero linger
      const dismissed = dismissFleetingSpell(
        fleetingPlaced.state,
        "fig-fleet",
        { actor: { id: "caster-1", isOwner: true } },
        { game: { user: { id: "p1", isGM: false } } },
      );
      expect(dismissed.ok).toBe(true);
      expect(dismissed.actionCostUsed).toBe("swift");
      expect(dismissed.lingerTriggered).toBe(false);
      expect(dismissed.lingerRemainingRounds).toBe(0);
      expect(dismissed.removedEffectIds).toEqual(["eff-f"]);

      // Double-dismiss rejected
      const again = dismissFleetingSpell(
        dismissed.state,
        "fig-fleet",
        {},
        { game: { user: { id: "gm-1", isGM: true } } },
      );
      expect(again.ok).toBe(false);
      expect(again.reason).toBe("marker-inactive");
    });

    it("validates resolveShadowGambitTrigger auth, energy type, feat eligibility, and atomic consumption", () => {
      const placed = placeFigmentMarker(createFigmentManagerState(1), {
        id: "fig-sg",
        spellName: "Silent Image",
        caster: casterProfile,
        linkedEffectIds: ["eff-sg"],
      });

      // Invalid energy type rejected
      const badEnergy = resolveShadowGambitTrigger(
        placed.state,
        {
          markerId: "fig-sg",
          caster: casterProfile,
          energyType: "sonic",
          target: { id: "gob-1", name: "Goblin", willSaveBonus: 1 },
          actor: { id: "caster-1", isOwner: true },
        },
        { game: { user: { id: "p1", isGM: false } } },
      );
      expect(badEnergy.ok).toBe(false);
      expect(badEnergy.reason).toBe("invalid-energy-type");

      // Non-owner denied even if spoofing ownerUserIds and passing casterProfile
      const nonOwner = resolveShadowGambitTrigger(
        placed.state,
        {
          markerId: "fig-sg",
          caster: nonOwnerCaster,
          energyType: "fire",
          target: { id: "gob-1", name: "Goblin", willSaveBonus: 1 },
          actor: { id: "caster-2", isOwner: true },
          ownerUserIds: ["p2"],
        },
        { game: { user: { id: "p2", isGM: false } } },
      );
      expect(nonOwner.ok).toBe(false);
      expect(nonOwner.reason).toBe("forbidden");

      // RAI-4: GM attempting mismatched input.caster.id !== marker.casterId is rejected
      const mismatch = resolveShadowGambitTrigger(
        placed.state,
        {
          markerId: "fig-sg",
          caster: nonOwnerCaster,
          energyType: "fire",
          target: { id: "gob-1", name: "Goblin", willSaveBonus: 1 },
        },
        { game: { user: { id: "gm-1", isGM: true } } },
      );
      expect(mismatch.ok).toBe(false);
      expect(mismatch.reason).toBe("caster-mismatch");

      // Valid owner snap attack succeeds and consumes figment atomically
      const okRes = resolveShadowGambitTrigger(
        placed.state,
        {
          markerId: "fig-sg",
          caster: casterProfile,
          energyType: "fire",
          delivery: "ref-half",
          target: { id: "gob-1", name: "Goblin", willSaveBonus: 0, refSaveBonus: 0 },
          preRolledDamageDice: [4],
          preRolledWillSave: 2,
          preRolledDeliveryRoll: 2,
          actor: { id: "caster-1", isOwner: true },
        },
        { game: { user: { id: "p1", isGM: false } } },
      );
      expect(okRes.ok).toBe(true);
      expect(okRes.figmentConsumed).toBe(true);
      expect(okRes.disbelieved).toBe(false);
      expect(okRes.finalHpDamage).toBe(4);
      expect(okRes.removedEffectIds).toEqual(["eff-sg"]);
    });

    it("buildConcealSpellState strictly derives viewer from game.user.isGM and redacts secret rolls from players", () => {
      const input = {
        variant: "conceal-spell",
        spellName: "Charm Person",
        spellLevel: 1,
        caster: { id: "caster-1", name: "Vex", bluffBonus: 12, sleightOfHandBonus: 10 },
        observers: [
          {
            observerId: "guard-1",
            name: "Town Guard",
            perceptionBonus: 5,
            senseMotiveBonus: 4,
            spellcraftBonus: 6,
            preRolled: { perception: 10, senseMotive: 10, spellcraft: 10 },
          },
        ],
        preRolledCaster: { bluff: 12, sleightOfHand: 11 },
        viewer: "gm", // Attempted spoof — MUST be ignored for non-GM!
        actor: { id: "caster-1", isOwner: true },
      };

      const playerView = buildConcealSpellState(input, { game: { user: { id: "p1", isGM: false } } });
      expect(playerView.ok).toBe(true);
      expect(playerView.viewer).toBe("player");
      expect(playerView.cardPayload.visible).toBe(false);
      expect(playerView.cardPayload.casterRolls).toBeNull();
      expect(playerView.cardPayload.observers).toEqual([]);
      expect(playerView.resolution).toBeNull();

      const gmView = buildConcealSpellState(input, { game: { user: { id: "gm-1", isGM: true } } });
      expect(gmView.ok).toBe(true);
      expect(gmView.viewer).toBe("gm");
      expect(gmView.cardPayload.visible).toBe(true);
      // UI p. 80 Conceal Spell static DC: 15 + 12 = 27
      expect(gmView.cardPayload.casterRolls.bluff.total).toBe(27);
      expect(gmView.resolution.observers.length).toBe(1);

      const forbiddenView = buildConcealSpellState(
        { ...input, actor: { id: "caster-1", isOwner: false } },
        { game: { user: { id: "p2", isGM: false } } },
      );
      expect(forbiddenView.ok).toBe(false);
      expect(forbiddenView.reason).toBe("forbidden");
    });
  });
});
