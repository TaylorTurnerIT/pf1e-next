import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  POLYMORPH_FORM_CATALOG,
  applyPolymorphForm,
  createPolymorphState,
} from "../../module/combat-next/polymorph-manager";
import { evaluatePolymorphState } from "../../module/engine/polymorph-engine";
// @ts-expect-error Wave-1 .mjs module intentionally has no sibling .d.mts file yet.
import * as polymorphLiveRaw from "../../module/applications/ux-next/alt-polymorph-app.mjs";

interface MockDoc {
  id: string;
  _id: string;
  name: string;
  type?: string;
  disabled?: boolean;
  system?: Record<string, unknown>;
  flags?: Record<string, Record<string, unknown>>;
  getFlag?: (scope: string, key: string) => unknown;
  update: (patch: Record<string, unknown>) => Promise<MockDoc>;
}

interface MockTokenDoc {
  id: string;
  actorId: string;
  width: number;
  height: number;
  texture: { scaleX: number; scaleY: number };
  update: (patch: Record<string, unknown>) => Promise<MockTokenDoc>;
}

interface MockActor {
  id: string;
  uuid: string;
  documentName: string;
  name: string;
  isOwner: boolean;
  system: {
    traits: { size: string | { base: string; value?: number } };
    abilities: Record<string, { value: number; total?: number }>;
    attributes: {
      bab: { total: number };
      naturalAC?: number;
      speed?: { land?: { total?: number; base?: number } };
    };
  };
  prototypeToken: { width: number; height: number; texture: { scaleX: number; scaleY: number } };
  items: MockDoc[];
  effects: MockDoc[];
  flags: Record<string, Record<string, unknown>>;
  getFlag: (scope: string, key: string) => unknown;
  setFlag: (scope: string, key: string, value: unknown) => Promise<void>;
  unsetFlag: (scope: string, key: string) => Promise<void>;
  update: (patch: Record<string, unknown>) => Promise<MockActor>;
  createEmbeddedDocuments: (docType: string, docs: Record<string, unknown>[]) => Promise<MockDoc[]>;
  deleteEmbeddedDocuments: (docType: string, ids: string[]) => Promise<string[]>;
  getActiveTokens: () => MockTokenDoc[];
}

interface PolymorphPreview {
  formId: string;
  kind: "polymorph" | "size-spell";
  name: string;
  baseSize: string;
  targetSize: string;
  sizeStepDelta: number;
  naturalArmorBonus: number;
  abilityChanges: Array<{ key: string; delta: number; baseScore: number; newScore: number }>;
  speeds: Array<{ key: string; value: number; formatted: string }>;
  senses: Array<{ key: string; value: number | boolean; formatted: string }>;
  naturalAttacks: Array<{ name: string; count: number; primary: boolean; attackBonus: number; damageFormula: string }>;
  suppressedSizeEffects: string[];
  suppressionWarnings: Array<{ code: string; effectId: string; effectName: string; message: string }>;
  isSuppressedByActivePolymorph: boolean;
  original_book_verified: boolean;
}

interface PolymorphSnapshot {
  activeFormId: string;
  activeFormName: string;
  originalSize: string;
  originalPrototypeToken: { width: number; height: number; scaleX: number; scaleY: number } | null;
  originalTokens: Array<{ id: string; width: number; height: number; scaleX: number; scaleY: number }>;
  createdItemIds: string[];
  suppressedSizeEffectIds: string[];
  suppressedSizeEffectItems: Array<{ id: string; docKind: "item" | "effect"; wasActive: boolean }>;
  suppressedSizeSpells: Array<{ id: string; name: string; reason: string }>;
  previousActiveFormId: string | null;
  original_book_verified: boolean;
}

interface AltPolymorphAppInstance {
  rendered: boolean;
  selectedFormId: string;
  familyFilter: string;
  searchQuery: string;
  render: (options?: { force?: boolean }) => Promise<AltPolymorphAppInstance>;
  close: () => Promise<AltPolymorphAppInstance>;
  dispatchAction: (action: string, event?: Record<string, unknown>, target?: { dataset?: Record<string, string> }) => Promise<unknown>;
  _prepareContext: () => Promise<{
    authorized: boolean;
    isPolymorphed: boolean;
    activeFormName: string | null;
    originalSize: string;
    currentSize: string;
    forms: Array<{ id: string; familyGroup: string; isWildShapeForm: boolean; wildShapeEligible: boolean | null }>;
    preview: PolymorphPreview | null;
    hasSuppressionWarnings: boolean;
    original_book_verified: boolean;
  }>;
}

interface PolymorphController {
  isRegistered: boolean;
  open: (actor: MockActor) => AltPolymorphAppInstance | null;
  close: (actor: MockActor) => void;
  getApp: (actor: MockActor) => AltPolymorphAppInstance | null;
  applyForm: (actor: MockActor, formId: string) => Promise<{ applied: boolean; reason?: string; snapshot?: PolymorphSnapshot }>;
  revertForm: (actor: MockActor) => Promise<{ reverted: boolean; reason?: string }>;
  handleHeaderControls: (sheet: { actor: MockActor }, controls: unknown[]) => boolean;
  handleActorSheetHeaderButtons: (sheet: { actor: MockActor }, buttons: unknown[]) => boolean;
  teardown: () => void;
}

interface PolymorphLiveModule {
  POLYMORPH_FLAG_SCOPE: string;
  POLYMORPH_FLAG_KEY: string;
  POLYMORPH_TOKEN_SIZES: Record<string, { w: number; h: number; scale: number }>;
  AltPolymorphAppPF: {
    new (options?: { actor?: MockActor; runtime?: unknown }): AltPolymorphAppInstance;
    DEFAULT_OPTIONS: { classes: string[] };
  };
  isActorOwnerOrGm: (actor: MockActor, runtime?: unknown) => boolean;
  listPolymorphCatalogEntries: (options?: { actor?: MockActor; family?: string; query?: string }) => Array<{
    id: string;
    familyGroup: string;
    isWildShapeForm: boolean;
    wildShapeEligible: boolean | null;
  }>;
  previewPolymorphForm: (actor: MockActor, formId: string) => PolymorphPreview | null;
  applyLivePolymorphForm: (
    actor: MockActor,
    formId: string,
    options?: { runtime?: unknown },
  ) => Promise<{ applied: boolean; replaced?: boolean; suppressed?: boolean; reason?: string; snapshot?: PolymorphSnapshot; preview?: PolymorphPreview }>;
  revertLivePolymorphForm: (
    actor: MockActor,
    options?: { runtime?: unknown },
  ) => Promise<{ reverted: boolean; reason?: string; restoredSize?: string; removedItemIds?: string[]; restoredEffectIds?: string[] }>;
  openPolymorphManager: (actor: MockActor, options?: { runtime?: unknown; freshInstance?: boolean }) => AltPolymorphAppInstance | null;
  registerPolymorphUI: (runtime?: unknown) => PolymorphController;
}

const {
  POLYMORPH_FLAG_SCOPE,
  POLYMORPH_FLAG_KEY,
  AltPolymorphAppPF,
  isActorOwnerOrGm,
  listPolymorphCatalogEntries,
  previewPolymorphForm,
  applyLivePolymorphForm,
  revertLivePolymorphForm,
  openPolymorphManager,
  registerPolymorphUI,
} = polymorphLiveRaw as PolymorphLiveModule;

function setByDotPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let cursor: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!cursor[key] || typeof cursor[key] !== "object") {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]!] = value;
}

function createMockActor(options: {
  id?: string;
  isOwner?: boolean;
  size?: string;
  bab?: number;
  str?: number;
  dex?: number;
  con?: number;
  items?: Array<Partial<MockDoc> & { id: string; name: string }>;
  effects?: Array<Partial<MockDoc> & { id: string; name: string }>;
  tokenWidth?: number;
  tokenHeight?: number;
  tokenScale?: number;
  delayMs?: number;
} = {}): { actor: MockActor; token: MockTokenDoc } {
  const id = options.id ?? `actor-${Math.random().toString(36).slice(2, 8)}`;
  let itemSeq = 1;
  const delay = async () => {
    if (options.delayMs && options.delayMs > 0) {
      await new Promise((r) => setTimeout(r, options.delayMs));
    }
  };

  const token: MockTokenDoc = {
    id: `tok-${id}`,
    actorId: id,
    width: options.tokenWidth ?? 1,
    height: options.tokenHeight ?? 1,
    texture: { scaleX: options.tokenScale ?? 1, scaleY: options.tokenScale ?? 1 },
    async update(patch) {
      await delay();
      for (const [k, v] of Object.entries(patch)) {
        setByDotPath(token as unknown as Record<string, unknown>, k, v);
      }
      return token;
    },
  };

  const makeMockDoc = (raw: Partial<MockDoc> & { id: string; name: string }): MockDoc => {
    const doc: MockDoc = {
      id: raw.id,
      _id: raw.id,
      name: raw.name,
      type: raw.type,
      disabled: raw.disabled,
      system: raw.system ? JSON.parse(JSON.stringify(raw.system)) as Record<string, unknown> : {},
      flags: raw.flags ? JSON.parse(JSON.stringify(raw.flags)) as Record<string, Record<string, unknown>> : {},
      getFlag(scope, key) {
        return doc.flags?.[scope]?.[key];
      },
      async update(patch) {
        await delay();
        for (const [k, v] of Object.entries(patch)) {
          setByDotPath(doc as unknown as Record<string, unknown>, k, v);
        }
        return doc;
      },
    };
    return doc;
  };

  const actor: MockActor = {
    id,
    uuid: `Actor.${id}`,
    documentName: "Actor",
    name: "Lini",
    isOwner: options.isOwner ?? true,
    system: {
      traits: { size: options.size ?? "med" },
      abilities: {
        str: { value: options.str ?? 14 },
        dex: { value: options.dex ?? 12 },
        con: { value: options.con ?? 14 },
        int: { value: 10 },
        wis: { value: 18 },
        cha: { value: 10 },
      },
      attributes: {
        bab: { total: options.bab ?? 6 },
        naturalAC: 0,
        speed: { land: { total: 30 } },
      },
    },
    prototypeToken: {
      width: options.tokenWidth ?? 1,
      height: options.tokenHeight ?? 1,
      texture: { scaleX: options.tokenScale ?? 1, scaleY: options.tokenScale ?? 1 },
    },
    items: (options.items ?? []).map(makeMockDoc),
    effects: (options.effects ?? []).map(makeMockDoc),
    flags: {},
    getFlag(scope, key) {
      return actor.flags[scope]?.[key];
    },
    async setFlag(scope, key, value) {
      await delay();
      actor.flags[scope] ??= {};
      actor.flags[scope][key] = JSON.parse(JSON.stringify(value));
    },
    async unsetFlag(scope, key) {
      await delay();
      if (actor.flags[scope]) {
        delete actor.flags[scope][key];
      }
    },
    async update(patch) {
      await delay();
      for (const [k, v] of Object.entries(patch)) {
        setByDotPath(actor as unknown as Record<string, unknown>, k, v);
      }
      return actor;
    },
    async createEmbeddedDocuments(_docType, docs) {
      await delay();
      const created = docs.map((d) => {
        const newId = `poly-item-${itemSeq++}`;
        const doc = makeMockDoc({
          id: newId,
          name: String(d.name ?? newId),
          type: String(d.type ?? "buff"),
          system: (d.system as Record<string, unknown>) ?? {},
          flags: (d.flags as Record<string, Record<string, unknown>>) ?? {},
        });
        actor.items.push(doc);
        return doc;
      });
      return created;
    },
    async deleteEmbeddedDocuments(_docType, ids) {
      await delay();
      const idSet = new Set(ids);
      actor.items = actor.items.filter((i) => !idSet.has(i.id));
      return ids;
    },
    getActiveTokens() {
      return [token];
    },
  };

  return { actor, token };
}

function createMockRuntime(options: { isGM?: boolean; tokens?: MockTokenDoc[] } = {}) {
  const listeners = new Map<string, Array<{ id: number; fn: (...args: unknown[]) => unknown }>>();
  let seq = 1;
  const notifications = { warn: vi.fn(), info: vi.fn() };
  return {
    game: {
      user: { isGM: Boolean(options.isGM) },
    },
    canvas: {
      scene: {
        tokens: options.tokens ?? [],
      },
    },
    ui: { notifications },
    Hooks: {
      on: vi.fn((name: string, fn: (...args: unknown[]) => unknown) => {
        const id = seq++;
        const list = listeners.get(name) ?? [];
        list.push({ id, fn });
        listeners.set(name, list);
        return id;
      }),
      off: vi.fn((name: string, idOrFn: number | ((...args: unknown[]) => unknown)) => {
        const list = listeners.get(name) ?? [];
        listeners.set(name, list.filter((e) => e.id !== idOrFn && e.fn !== idOrFn));
      }),
      call(name: string, ...args: unknown[]) {
        for (const e of listeners.get(name) ?? []) {
          e.fn(...args);
        }
      },
      count(name: string) {
        return (listeners.get(name) ?? []).length;
      },
    },
  };
}

describe("Stage 3 #9 — Live Polymorph & Wild Shape Manager UI", () => {
  it("omits 'themed' from AltPolymorphAppPF outer window classes and includes is-shell-managed", () => {
    expect(AltPolymorphAppPF.DEFAULT_OPTIONS.classes).not.toContain("themed");
    expect(AltPolymorphAppPF.DEFAULT_OPTIONS.classes).toContain("is-shell-managed");
    expect(AltPolymorphAppPF.DEFAULT_OPTIONS.classes).toContain("pf1-next-polymorph-window");
  });

  it("strictly gates non-owner players on open, preview, apply, revert, actions, and header buttons", async () => {
    const { actor } = createMockActor({ isOwner: false });
    const playerRuntime = createMockRuntime({ isGM: false });
    const gmRuntime = createMockRuntime({ isGM: true });

    expect(isActorOwnerOrGm(actor, playerRuntime)).toBe(false);
    expect(isActorOwnerOrGm(actor, gmRuntime)).toBe(true);

    expect(openPolymorphManager(actor, { runtime: playerRuntime })).toBeNull();

    const applyDenied = await applyLivePolymorphForm(actor, "beast-shape-2-tiger", { runtime: playerRuntime });
    expect(applyDenied).toEqual({ applied: false, reason: "unauthorized" });
    expect(actor.system.traits.size).toBe("med");
    expect(actor.items).toHaveLength(0);

    const app = new AltPolymorphAppPF({ actor, runtime: playerRuntime });
    const ctx = await app._prepareContext();
    expect(ctx.authorized).toBe(false);
    expect(ctx.forms).toHaveLength(0);

    const actionDenied = await app.dispatchAction("apply-form", {}, { dataset: { formId: "beast-shape-2-tiger" } });
    expect(actionDenied).toBeNull();
    expect(actor.items).toHaveLength(0);

    const revertDenied = await revertLivePolymorphForm(actor, { runtime: playerRuntime });
    expect(revertDenied).toEqual({ reverted: false, reason: "unauthorized" });

    const controls: unknown[] = [];
    const controller = registerPolymorphUI(playerRuntime);
    expect(controller.handleHeaderControls({ actor }, controls)).toBe(false);
    expect(controls).toHaveLength(0);
    controller.teardown();

    // Owner is permitted
    actor.isOwner = true;
    const ownerApp = openPolymorphManager(actor, { runtime: playerRuntime, freshInstance: true });
    expect(ownerApp).not.toBeNull();
  });

  it("matches polymorph-engine.ts and polymorph-manager.ts math for form previews", () => {
    const { actor } = createMockActor({
      size: "med",
      bab: 8,
      str: 14,
      dex: 12,
      con: 14,
      items: [
        { id: "cls-druid", name: "Druid", type: "class", system: { tag: "druid", level: 8 } },
        { id: "arm-hide", name: "Wild Hide Armor +1", type: "equipment", system: { subType: "armor", equipped: true, armor: { value: 4, enh: 1, acp: -3 } } },
        { id: "wpn-spear", name: "Spear", type: "weapon", system: { equipped: true } },
      ],
    });

    const formId = "beast-shape-2-tiger";
    const preview = previewPolymorphForm(actor, formId);
    expect(preview).not.toBeNull();

    const pureBase = createPolymorphState({
      actorId: actor.id,
      name: actor.name,
      baseSize: "med",
      bab: 8,
      abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 18, cha: 10 },
      gear: [
        { id: "arm-hide", name: "Wild Hide Armor +1", slot: "armor", activationMode: "constant", hasWildEnchant: true, armorBonus: 4, enhancementBonus: 1, armorCheckPenalty: -3 },
        { id: "wpn-spear", name: "Spear", slot: "weapon", activationMode: "held" },
      ],
    });
    const pureRes = applyPolymorphForm(pureBase, formId);
    expect(pureRes.applied).toBe(true);

    expect(preview!.targetSize).toBe(pureRes.state.effectiveSize);
    expect(preview!.naturalArmorBonus).toBe(POLYMORPH_FORM_CATALOG[formId]!.rule.naturalArmorBonus);
    expect(preview!.abilityChanges.find((a) => a.key === "str")?.newScore).toBe(pureRes.state.abilities.str);
    expect(preview!.abilityChanges.find((a) => a.key === "dex")?.newScore).toBe(pureRes.state.abilities.dex);
    expect(preview!.naturalAttacks).toHaveLength(pureRes.state.naturalAttacks.length);
    for (let i = 0; i < pureRes.state.naturalAttacks.length; i += 1) {
      expect(preview!.naturalAttacks[i]!.attackBonus).toBe(pureRes.state.naturalAttacks[i]!.attackBonus);
      expect(preview!.naturalAttacks[i]!.damageFormula).toBe(pureRes.state.naturalAttacks[i]!.damageFormula);
    }
    expect(preview!.original_book_verified).toBe(false);
    // Special qualities deduplicated against Movement & Senses and formatted via humanizeSlug
    const sq = (preview as unknown as { specialQualities: string[] }).specialQualities;
    expect(sq).toEqual(["Pounce", "Grab"]);
    expect(sq).not.toContain("low-light-vision");
    expect(sq).not.toContain("Low-Light Vision");
    expect(sq).not.toContain("Scent");

    // Catalog includes Beast Shape, Elemental Body, Plant Shape, Dragon Form, Giant Form, Size Spells
    const all = listPolymorphCatalogEntries({ actor });
    const families = new Set(all.map((e) => e.familyGroup));
    expect(families.has("beast-shape")).toBe(true);
    expect(families.has("elemental-body")).toBe(true);
    expect(families.has("plant-shape")).toBe(true);
    expect(families.has("form-of-the-dragon")).toBe(true);
    expect(families.has("giant-form")).toBe(true);
    expect(families.has("size-spell")).toBe(true);
  });

  it("performs lossless apply -> revert restoring size, tokens, user items, and suppressed size effects", async () => {
    const { actor, token } = createMockActor({
      size: "sm",
      tokenWidth: 1,
      tokenHeight: 1,
      tokenScale: 0.75,
      items: [
        { id: "user-scimitar", name: "Scimitar", type: "weapon", system: { equipped: true } },
        { id: "buff-enlarge", name: "Enlarge Person", type: "buff", system: { active: true } },
      ],
    });
    const runtime = createMockRuntime({ isGM: false, tokens: [token] });

    const applyRes = await applyLivePolymorphForm(actor, "form-of-the-dragon-2-red", { runtime });
    expect(applyRes.applied).toBe(true);
    expect(applyRes.preview!.suppressionWarnings.some((w) => w.code === "size-stacking-suppressed")).toBe(true);
    expect(actor.system.traits.size).toBe("lg");
    expect(actor.prototypeToken.width).toBe(2);
    expect(token.width).toBe(2);
    expect(token.height).toBe(2);

    // Enlarge Person is suppressed while polymorphed
    const enlargeItem = actor.items.find((i) => i.id === "buff-enlarge");
    expect(enlargeItem?.system?.active).toBe(false);

    // Managed items created, user item untouched
    const createdIds = applyRes.snapshot!.createdItemIds;
    expect(createdIds.length).toBeGreaterThanOrEqual(2);
    expect(actor.items.some((i) => i.id === "user-scimitar")).toBe(true);

    // Revert restores everything cleanly
    const revertRes = await revertLivePolymorphForm(actor, { runtime });
    expect(revertRes.reverted).toBe(true);
    expect(revertRes.restoredSize).toBe("sm");
    expect(actor.system.traits.size).toBe("sm");
    expect(actor.prototypeToken.width).toBe(1);
    expect(actor.prototypeToken.texture.scaleX).toBe(0.75);
    expect(token.width).toBe(1);
    expect(token.height).toBe(1);
    expect(token.texture.scaleX).toBe(0.75);
    expect(actor.items.some((i) => i.id === "user-scimitar")).toBe(true);
    for (const cid of createdIds) {
      expect(actor.items.some((i) => i.id === cid)).toBe(false);
    }
    expect(enlargeItem?.system?.active).toBe(true);
    expect(actor.getFlag(POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY)).toBeUndefined();
  });

  it("preserves original base snapshot when switching directly from Form A -> Form B", async () => {
    const { actor, token } = createMockActor({
      size: "med",
      tokenWidth: 1,
      tokenHeight: 1,
      tokenScale: 1,
      items: [
        { id: "buff-enlarge", name: "Enlarge Person", type: "buff", system: { active: true } },
      ],
    });
    const runtime = createMockRuntime({ isGM: false, tokens: [token] });

    const resA = await applyLivePolymorphForm(actor, "beast-shape-2-tiger", { runtime });
    expect(resA.applied).toBe(true);
    expect(actor.system.traits.size).toBe("lg");
    expect(token.width).toBe(2);
    const formAItemIds = [...resA.snapshot!.createdItemIds];

    const resB = await applyLivePolymorphForm(actor, "elemental-body-4-earth", { runtime });
    expect(resB.applied).toBe(true);
    expect(resB.replaced).toBe(true);
    expect(resB.snapshot!.originalSize).toBe("med");
    expect(resB.snapshot!.originalPrototypeToken?.width).toBe(1);
    expect(resB.snapshot!.previousActiveFormId).toBe("beast-shape-2-tiger");
    expect(actor.system.traits.size).toBe("huge");
    expect(token.width).toBe(3);

    // Form A managed items removed cleanly
    for (const aid of formAItemIds) {
      expect(actor.items.some((i) => i.id === aid)).toBe(false);
    }

    // Revert returns to Medium (base), NOT Large (Form A)
    await revertLivePolymorphForm(actor, { runtime });
    expect(actor.system.traits.size).toBe("med");
    expect(actor.prototypeToken.width).toBe(1);
    expect(token.width).toBe(1);
    expect(actor.items.find((i) => i.id === "buff-enlarge")?.system?.active).toBe(true);
  });

  it("enforces RAW size-stacking suppression parity when casting Enlarge Person while polymorphed", async () => {
    const { actor, token } = createMockActor({ size: "med" });
    const runtime = createMockRuntime({ isGM: false, tokens: [token] });

    await applyLivePolymorphForm(actor, "beast-shape-1-wolf", { runtime });
    const preview = previewPolymorphForm(actor, "enlarge-person");
    expect(preview).not.toBeNull();
    expect(preview!.isSuppressedByActivePolymorph).toBe(true);
    expect(preview!.suppressionWarnings.length).toBeGreaterThan(0);

    // Parity with polymorph-engine.ts
    const engineRes = evaluatePolymorphState({
      baseSize: "med",
      forms: [POLYMORPH_FORM_CATALOG["beast-shape-1-wolf"]!.rule],
      gear: [],
      sizeEffects: [{ id: "spell:enlarge-person", name: "Enlarge Person", sourceTag: "spell:enlarge_person", kind: "actual", sizeStepDelta: 1 }],
    });
    expect(engineRes.suppressedSizeEffectIds.has("spell:enlarge-person")).toBe(true);

    const applySpellRes = await applyLivePolymorphForm(actor, "enlarge-person", { runtime });
    expect(applySpellRes.suppressed).toBe(true);
    expect(applySpellRes.snapshot!.activeFormId).toBe("beast-shape-1-wolf");
    expect(actor.system.traits.size).toBe("med");
  });

  it("serializes concurrent double-apply calls with per-actor FIFO lock (zero duplicate items or base drift)", async () => {
    const { actor, token } = createMockActor({ size: "med", delayMs: 8 });
    const runtime = createMockRuntime({ isGM: false, tokens: [token] });

    const [r1, r2] = await Promise.all([
      applyLivePolymorphForm(actor, "beast-shape-2-tiger", { runtime }),
      applyLivePolymorphForm(actor, "form-of-the-dragon-3-gold", { runtime }),
    ]);

    expect(r1.applied).toBe(true);
    expect(r2.applied).toBe(true);
    expect(actor.system.traits.size).toBe("huge");
    expect(r2.snapshot!.originalSize).toBe("med");

    // Only the winning form's managed items remain
    const managedItems = actor.items.filter((i) => i.getFlag?.(POLYMORPH_FLAG_SCOPE, "polymorphManaged") === true);
    expect(managedItems.length).toBe(r2.snapshot!.createdItemIds.length);
    expect(managedItems.every((i) => i.getFlag?.(POLYMORPH_FLAG_SCOPE, "polymorphFormId") === "form-of-the-dragon-3-gold")).toBe(true);

    await revertLivePolymorphForm(actor, { runtime });
    expect(actor.system.traits.size).toBe("med");
    expect(actor.items.filter((i) => i.getFlag?.(POLYMORPH_FLAG_SCOPE, "polymorphManaged") === true)).toHaveLength(0);
  });

  it("registers init-safe hooks and tears them down cleanly", () => {
    const runtime = createMockRuntime({ isGM: true });
    const controller = registerPolymorphUI(runtime);
    expect(controller.isRegistered).toBe(true);
    expect(runtime.Hooks.count("getHeaderControlsApplicationV2")).toBe(1);
    expect(runtime.Hooks.count("getActorSheetHeaderButtons")).toBe(1);

    const { actor } = createMockActor({ isOwner: true });
    const controls: Array<{ action?: string }> = [];
    runtime.Hooks.call("getHeaderControlsApplicationV2", { document: actor }, controls);
    expect(controls.some((c) => c.action === "pf1-next-open-polymorph")).toBe(true);

    // PM-2: Never attach Polymorph header button to Item sheets or AltPolymorphAppPF itself
    const itemSheetControls: Array<{ action?: string }> = [];
    runtime.Hooks.call("getHeaderControlsApplicationV2", { document: { documentName: "Item" }, actor }, itemSheetControls);
    expect(itemSheetControls).toHaveLength(0);

    const selfApp = new AltPolymorphAppPF({ actor, runtime });
    const selfControls: Array<{ action?: string }> = [];
    runtime.Hooks.call("getHeaderControlsApplicationV2", selfApp, selfControls);
    expect(selfControls).toHaveLength(0);

    controller.teardown();
    expect(controller.isRegistered).toBe(false);
    expect(runtime.Hooks.count("getHeaderControlsApplicationV2")).toBe(0);
    expect(runtime.Hooks.count("getActorSheetHeaderButtons")).toBe(0);
  });

  it("PM-1: preserves active polymorph and actual size on Strong Jaw, and suppresses manager-applied Enlarge Person", async () => {
    const { actor, token } = createMockActor({ size: "med", tokenWidth: 1, tokenHeight: 1 });
    const runtime = createMockRuntime({ isGM: false, tokens: [token] });

    // Manager-applied Enlarge Person -> Dire Tiger suppresses (does NOT delete) Enlarge Person
    const enlargeRes = await applyLivePolymorphForm(actor, "enlarge-person", { runtime });
    expect(enlargeRes.applied).toBe(true);
    const enlargeId = enlargeRes.snapshot!.createdItemIds[0]!;
    expect(actor.system.traits.size).toBe("lg");

    const tigerRes = await applyLivePolymorphForm(actor, "beast-shape-2-tiger", { runtime });
    expect(tigerRes.applied).toBe(true);
    const enlargeItem = actor.items.find((i) => i.id === enlargeId);
    expect(enlargeItem).toBeDefined();
    expect(enlargeItem?.system?.active).toBe(false);
    expect(tigerRes.snapshot!.suppressedSizeEffectIds).toContain(enlargeId);

    // Applying effective-size spell Strong Jaw MUST NOT delete Tiger or mutate actual size/tokens
    const tigerItemIds = [...tigerRes.snapshot!.createdItemIds];
    const strongJawRes = await applyLivePolymorphForm(actor, "strong-jaw", { runtime });
    expect(strongJawRes.applied).toBe(true);
    expect(actor.system.traits.size).toBe("lg");
    expect(token.width).toBe(2);
    for (const tid of tigerItemIds) {
      expect(actor.items.some((i) => i.id === tid)).toBe(true);
    }
    const snapAfterStrongJaw = actor.getFlag(POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY) as PolymorphSnapshot;
    expect(snapAfterStrongJaw.activeFormId).toBe("beast-shape-2-tiger");

    // Reverting Dire Tiger re-enables the suppressed manager-applied Enlarge Person AND re-applies Large size (never orphaned at Medium!)
    const rev = await revertLivePolymorphForm(actor, { runtime });
    expect(rev.reverted).toBe(true);
    expect(actor.system.traits.size).toBe("lg");
    expect(actor.items.find((i) => i.id === enlargeId)?.system?.active).toBe(true);

    // Second revert cleanly removes Enlarge Person and restores base Medium size
    const rev2 = await revertLivePolymorphForm(actor, { runtime });
    expect(rev2.reverted).toBe(true);
    expect(actor.system.traits.size).toBe("med");
  });

  it("PM-3: attaches PolymorphForm rule in flags['pf1-next'].rules, handles numeric sizes, and rolls back mid-flight failures", async () => {
    const { actor, token } = createMockActor({ size: "med", tokenWidth: 1, tokenHeight: 1 });
    actor.system.traits.size = { value: 5 } as unknown as { base: string; value?: number };
    const runtime = createMockRuntime({ isGM: false, tokens: [token] });

    const preview = previewPolymorphForm(actor, "beast-shape-1-wolf");
    expect(preview).not.toBeNull();
    expect(preview!.baseSize).toBe("lg");

    // Normal apply attaches PolymorphForm rule in flags["pf1-next"].rules
    actor.system.traits.size = "med";
    const okRes = await applyLivePolymorphForm(actor, "beast-shape-2-tiger", { runtime });
    expect(okRes.applied).toBe(true);
    const buffItem = actor.items.find((i) => i.getFlag?.(POLYMORPH_FLAG_SCOPE, "polymorphItemRole") === "buff");
    const rules = buffItem?.getFlag?.(POLYMORPH_FLAG_SCOPE, "rules") as Array<{ key?: string }> | undefined;
    expect(Array.isArray(rules)).toBe(true);
    expect(rules?.[0]?.key).toBe("PolymorphForm");

    // Mid-flight failure during createEmbeddedDocuments preserves Form A intact and restores size/tokens
    const formAIds = [...okRes.snapshot!.createdItemIds];
    const origCreate = actor.createEmbeddedDocuments;
    actor.createEmbeddedDocuments = async () => {
      throw new Error("Simulated DB failure");
    };
    const failRes = await applyLivePolymorphForm(actor, "elemental-body-4-earth", { runtime });
    actor.createEmbeddedDocuments = origCreate;
    expect(failRes.applied).toBe(false);
    expect(failRes.reason).toBe("mutation-failed");
    expect(actor.system.traits.size).toBe("lg");
    expect(token.width).toBe(2);
    for (const id of formAIds) {
      expect(actor.items.some((i) => i.id === id)).toBe(true);
    }
    const snap = actor.getFlag(POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY) as PolymorphSnapshot;
    expect(snap.activeFormId).toBe("beast-shape-2-tiger");
  });

  it("PM-4 & PM-5: aborts search listeners / cleans up on _onClose, hides suppressed ability deltas, and encodes multi-attack counts", async () => {
    const { actor, token } = createMockActor({ size: "med" });
    const runtime = createMockRuntime({ isGM: false, tokens: [token] });

    // PM-5a: Dire Tiger has 2x Claw -> extraAttacks.manual has length 1
    // PM-6: system.changes and system.actions are 8-char ID-keyed Records (never Arrays)
    const tigerRes = await applyLivePolymorphForm(actor, "beast-shape-2-tiger", { runtime });
    expect(tigerRes.applied).toBe(true);
    const buffItem = actor.items.find((i) => i.getFlag?.(POLYMORPH_FLAG_SCOPE, "polymorphItemRole") === "buff");
    const rawChanges = buffItem?.system?.changes as Record<string, { _id?: string }> | undefined;
    expect(Array.isArray(rawChanges)).toBe(false);
    expect(rawChanges && typeof rawChanges === "object").toBe(true);
    for (const [k, v] of Object.entries(rawChanges ?? {})) {
      expect(k).toMatch(/^[a-zA-Z0-9]{8}$/);
      expect(v._id).toBe(k);
    }

    const clawItem = actor.items.find((i) => i.name.startsWith("Claw ("));
    const rawActions = clawItem?.system?.actions as Record<string, Record<string, unknown>> | undefined;
    expect(Array.isArray(rawActions)).toBe(false);
    expect(rawActions && typeof rawActions === "object").toBe(true);
    const [actionKey, clawAction] = Object.entries(rawActions ?? {})[0]!;
    expect(actionKey).toMatch(/^[a-zA-Z0-9]{8}$/);
    expect(clawAction._id).toBe(actionKey);
    const extraAttacks = clawAction?.extraAttacks as { type?: string; manual?: unknown[] } | undefined;
    expect(extraAttacks?.type).toBe("custom");
    expect(extraAttacks?.manual).toHaveLength(1);

    // PM-5b: Enlarge Person preview while polymorphed reports empty abilityChanges
    const enlargePreview = previewPolymorphForm(actor, "enlarge-person");
    expect(enlargePreview!.isSuppressedByActivePolymorph).toBe(true);
    expect(enlargePreview!.abilityChanges).toHaveLength(0);

    // PM-4: _onRender aborts prior listener on re-render and _onClose cleans up singleton
    const controller = registerPolymorphUI(runtime);
    const app = controller.open(actor) as unknown as AltPolymorphAppInstance & {
      element: { querySelector: (sel: string) => unknown };
      _onRender: (ctx: unknown, opts: unknown) => void;
      _onClose: (opts: unknown) => void;
    };
    const addSpy = vi.fn();
    let capturedSignal: AbortSignal | undefined;
    app.element = {
      querySelector: () => ({
        addEventListener: (_evt: string, _fn: unknown, opts?: { signal?: AbortSignal }) => {
          addSpy();
          capturedSignal = opts?.signal;
        },
        focus: vi.fn(),
        setSelectionRange: vi.fn(),
      }),
    };
    app._onRender({}, {});
    const firstSignal = capturedSignal;
    expect(firstSignal?.aborted).toBe(false);
    app._onRender({}, {});
    expect(firstSignal?.aborted).toBe(true);
    expect(addSpy).toHaveBeenCalledTimes(2);
    app._onClose({});
    expect(capturedSignal?.aborted).toBe(true);
    expect(controller.getApp(actor)).toBeNull();
    controller.teardown();
  });

  it("uses zero amber, yellow, gold, or parchment colors in polymorph-manager.css", () => {
    const cssPath = resolve(process.cwd(), "css/next/polymorph-manager.css");
    const css = readFileSync(cssPath, "utf8");
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toMatch(/--poly-/);
    expect(stripped).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    expect(stripped).not.toMatch(/\brgba?\s*\(/i);
    expect(stripped).not.toMatch(/\bhsla?\s*\(/i);
    expect(stripped).not.toMatch(/999px/i);
    expect(stripped).not.toMatch(/\bopacity\s*:\s*0?\.\d+/i);
    expect(stripped).not.toMatch(/\b(amber|yellow|gold|parchment|orange)\b/i);
    expect(stripped).not.toMatch(/--pf1n-(amber|gold)/i);
    const hexMatches = css.match(/#[0-9a-f]{3,6}\b/gi) ?? [];
    for (const raw of hexMatches) {
      const hex = raw.length === 4
        ? raw.slice(1).split("").map((c) => c + c).join("")
        : raw.slice(1);
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const isWarmAmberYellowParchment = r > b + 20 && g > b + 10 && r >= 160;
      expect(isWarmAmberYellowParchment, `Forbidden warm color ${raw} in polymorph-manager.css`).toBe(false);
    }
  });
});
