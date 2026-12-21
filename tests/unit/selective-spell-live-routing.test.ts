import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executeSpellCast,
  extractSpellActionProfile,
  placeAndCaptureSpellTemplate,
  selectSelectiveExcludedIds,
} from "../../module/applications/actor/alt-spell-bridge.mjs";
import { findPersistedGmSpellSnapshot } from "../../module/ux-next/public-privacy-serializer";
import { captureGmSpellSnapshotOnCreate } from "../../module/ux-next/spell-card-controller";

function makeToken(
  id: string,
  name: string,
  {
    disposition = 1,
    hidden = false,
    invisible = false,
    observed = true,
    isOwner = false,
    isNpc = disposition !== 1,
    ref = 5,
    hp = 50,
    x = 200,
    y = 200,
    statuses = new Set<string>(),
    effects = [] as any[],
  }: {
    disposition?: number;
    hidden?: boolean;
    invisible?: boolean;
    observed?: boolean;
    isOwner?: boolean;
    isNpc?: boolean;
    ref?: number;
    hp?: number;
    x?: number;
    y?: number;
    statuses?: Set<string>;
    effects?: any[];
  } = {},
) {
  const actor = {
    id: `act-${id}`,
    uuid: `Actor.act-${id}`,
    name,
    type: isNpc ? "npc" : "character",
    hasPlayerOwner: !isNpc,
    isOwner,
    statuses,
    effects,
    items: [],
    system: {
      abilities: { str: { value: 10 }, dex: { value: 10 }, con: { value: 10 }, int: { value: 10 }, wis: { value: 10 }, cha: { value: 10 } },
      attributes: {
        hp: { value: hp, max: hp },
        savingThrows: {
          fort: { total: 4, base: 4 },
          ref: { total: ref, base: ref },
          will: { total: 4, base: 4 },
        },
      },
      traits: { di: { value: [] }, eres: { value: [] } },
    },
  };
  return {
    id,
    name,
    x,
    y,
    center: { x: x + 50, y: y + 50 },
    isOwner,
    isObserved: observed,
    invisible,
    actor,
    document: {
      id,
      uuid: `Scene.scn-1.Token.${id}`,
      name,
      disposition,
      hidden,
      observed,
      elevation: 0,
      displayName: 50,
      actor,
    },
  };
}

function makeWizard({ intMod = 3, slot3 = 2, slot4 = 2 } = {}) {
  const intValue = 10 + intMod * 2;
  const profileItem = {
    id: "prof-wiz",
    name: "Wizard",
    type: "spellcasting",
    system: {
      identifier: "primary",
      type: "prepared",
      ability: "int",
      cl: { total: 9 },
      slots: { auto: false },
      levels: {
        3: { base: slot3, value: slot3 },
        4: { base: slot4, value: slot4 },
      },
    },
    update: vi.fn(async function (this: any, patch: Record<string, any>) {
      for (const [k, v] of Object.entries(patch)) {
        const parts = k.split(".");
        let cur = this;
        for (let i = 0; i < parts.length - 1; i++) {
          cur = cur[parts[i]!];
        }
        cur[parts[parts.length - 1]!] = v;
      }
      return this;
    }),
  };
  const items: any[] = [
    profileItem,
    { id: "feat-sel", name: "Selective Spell", type: "feat", system: { subType: "feat" } },
  ];
  return {
    id: "act-ezren",
    uuid: "Actor.act-ezren",
    name: "Ezren",
    type: "character",
    isOwner: true,
    statuses: new Set<string>(),
    items,
    system: {
      abilities: {
        str: { value: 10 },
        dex: { value: 12 },
        con: { value: 12 },
        int: { value: intValue, mod: intMod },
        wis: { value: 12 },
        cha: { value: 10 },
      },
    },
    getActiveTokens: (): any[] => [],
  };
}

function makeFireball({ slotValue = 2 } = {}) {
  const spell: any = {
    id: "sp-fireball",
    name: "Fireball",
    type: "spell",
    system: {
      level: 3,
      school: "evo",
      profile: "primary",
      sr: false,
      preparation: { value: slotValue, max: slotValue },
      duration: { units: "inst", value: "" },
      actions: {
        actFb: {
          _id: "actFb",
          name: "Cast",
          actionType: "spellsave",
          damage: { parts: [{ formula: "6d6", types: ["fire"] }] },
          save: { type: "ref", description: "Reflex half" },
          measureTemplate: { type: "circle", size: "20" },
        },
      },
    },
    update: vi.fn(async function (this: any, patch: Record<string, any>) {
      if ("system.preparation.value" in patch) {
        this.system.preparation.value = patch["system.preparation.value"];
      }
      return this;
    }),
  };
  return spell;
}

describe("Selective Spell live interactive AbilityTemplate routing", () => {
  const prevGlobalPf1 = (globalThis as any).pf1;
  const prevGlobalConst = (globalThis as any).CONST;

  afterEach(() => {
    (globalThis as any).pf1 = prevGlobalPf1;
    (globalThis as any).CONST = prevGlobalConst;
    vi.restoreAllMocks();
  });

  it("keeps Foundry v14 Region placement for non-Selective AoE spells (never calls AbilityTemplate)", async () => {
    const caster = makeWizard({ intMod: 3 });
    const spell = makeFireball();
    const profile = extractSpellActionProfile(spell, caster);
    expect(profile.selectiveMaxExclusions).toBe(0);

    const fromDataSpy = vi.fn();
    (globalThis as any).pf1 = { canvas: { AbilityTemplate: { fromData: fromDataSpy } } };

    const foe = makeToken("foe-1", "Goblin", { disposition: -1 });
    const placeRegion = vi.fn(async () => ({
      shapes: [{ type: "circle", x: 250, y: 250, radius: 400 }],
      elevation: { bottom: 0 },
      getTokensWithin: () => [foe],
    }));
    const mockCanvas = {
      scene: { id: "scn-1" },
      level: { id: "lvl-1" },
      dimensions: { distancePixels: 20 },
      grid: { distance: 5 },
      regions: { placeRegion },
      tokens: { placeables: [foe] },
    };

    const res = await placeAndCaptureSpellTemplate(caster, profile, {
      canvas: mockCanvas,
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });

    expect(res.cancelled).toBe(false);
    expect(placeRegion).toHaveBeenCalledTimes(1);
    expect(fromDataSpy).not.toHaveBeenCalled();
    expect(res.tokens).toEqual([foe]);
  });

  it("automatically routes live Selective Spell casts (selectiveMaxExclusions: 3) through AbilityTemplate.fromData without requiring useAbilityTemplate: true", async () => {
    const caster = makeWizard({ intMod: 3 });
    const casterToken = makeToken("tok-ezren", "Ezren", { disposition: 1, isNpc: false, isOwner: true, x: 100, y: 100 });
    const ally1 = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false });
    const ally2 = makeToken("ally-2", "Seoni", { disposition: 1, isNpc: false });
    const foe1 = makeToken("foe-1", "Orc", { disposition: -1 });

    const spell = makeFireball();
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective spell"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
    });
    expect(profile.selectiveMaxExclusions).toBe(3);

    const drawPreview = vi.fn(async () => ({
      result: true,
      selectiveExcludedIds: ["ally-1"],
      // Simulate real AbilityTemplate._previewTargets returning ALL visible tokens while removing ally-1 from game.user.targets
      targetSummary: { visibleTokenIds: ["ally-1", "ally-2", "foe-1"] },
    }));
    const fromData = vi.fn(() => ({ drawPreview }));
    (globalThis as any).pf1 = { canvas: { AbilityTemplate: { fromData } } };

    const placeRegion = vi.fn();
    const mockCanvas = {
      scene: { id: "scn-1" },
      level: { id: "lvl-1" },
      dimensions: { distancePixels: 20 },
      grid: { distance: 5 },
      regions: { placeRegion },
      tokens: { placeables: [casterToken, ally1, ally2, foe1] },
    };

    const res = await placeAndCaptureSpellTemplate(caster, profile, {
      canvas: mockCanvas,
      // Real AbilityTemplate already cleared ally-1 from game.user.targets
      game: { user: { isGM: false, color: "#ff6600", targets: new Set([ally2, foe1]) } },
      casterToken,
      isGM: false,
      action: { id: "actFb" },
    });

    expect(placeRegion).not.toHaveBeenCalled();
    expect(fromData).toHaveBeenCalledTimes(1);
    const [templateData, templateOpts] = fromData.mock.calls[0] as unknown as [any, any];
    expect(templateData.type).toBe("circle");
    expect(templateData.t).toBe("circle");
    expect(templateData.distance).toBe(20);
    expect(templateData.color).toBe("#ff6600");
    expect(templateData.flags["pf1-next"].selectiveMaxExclusions).toBe(3);
    expect(templateOpts.casterToken).toBe(casterToken);
    expect(templateOpts.selectiveMaxExclusions).toBe(3);
    expect(templateOpts.action).toEqual({ id: "actFb" });

    expect(res.cancelled).toBe(false);
    expect(res.usedAbilityTemplate).toBe(true);
    expect(res.selectiveExcludedIds).toEqual(["ally-1"]);
    // Recovered ally-1 from targetSummary.visibleTokenIds so resolveSpellCast marks it selective-excluded
    expect(res.tokens.map((t: any) => t.id)).toEqual(["ally-1", "ally-2", "foe-1"]);
  });

  it("caps exclusions at selectiveMaxExclusions, filters hidden/invisible/SECRET NPCs for non-GM, and honors document flag fallback", async () => {
    const caster = makeWizard({ intMod: 3 });
    const ally1 = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false });
    const ally2 = makeToken("ally-2", "Seoni", { disposition: 1, isNpc: false });
    const ally3 = makeToken("ally-3", "Kyra", { disposition: 1, isNpc: false });
    const ally4 = makeToken("ally-4", "Merisiel", { disposition: 1, isNpc: false });
    const hiddenNpc = makeToken("npc-hidden", "Hidden Assassin", { disposition: -1, hidden: true });
    const secretNpc = makeToken("npc-secret", "Secret Spy", { disposition: -2 });
    const invisNpc = makeToken("npc-invis", "Invisible Stalker", {
      disposition: -1,
      statuses: new Set(["invisible"]),
    });

    const spell = makeFireball();
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
    });

    const fromData = vi.fn(() => ({
      drawPreview: vi.fn(async () => ({
        document: {
          flags: {
            "pf1-next": {
              selectiveExcludedIds: ["npc-hidden", "npc-secret", "npc-invis", "ally-1", "ally-2", "ally-3", "ally-4"],
            },
          },
        },
      })),
    }));

    const res = await placeAndCaptureSpellTemplate(caster, profile, {
      abilityTemplateClass: { fromData },
      canvas: {
        scene: { id: "scn-1" },
        dimensions: { distancePixels: 20 },
        grid: { distance: 5 },
        tokens: { placeables: [ally1, ally2, ally3, ally4, hiddenNpc, secretNpc, invisNpc] },
      },
      game: {
        user: {
          isGM: false,
          targets: new Set([ally1, ally2, ally3, ally4, hiddenNpc, secretNpc, invisNpc]),
        },
      },
      isGM: false,
    });

    expect(res.cancelled).toBe(false);
    // Hidden, SECRET, and invisible NPCs are strictly filtered out of non-GM tokens and exclusions
    expect(res.tokens.map((t: any) => t.id)).toEqual(["ally-1", "ally-2", "ally-3", "ally-4"]);
    // Exclusions are capped strictly at selectiveMaxExclusions (3)
    expect(res.selectiveExcludedIds).toEqual(["ally-1", "ally-2", "ally-3"]);

    // selectSelectiveExcludedIds also rejects hidden/SECRET/invisible targets when isGM: false
    expect(
      (selectSelectiveExcludedIds as any)(
        [
          { id: "npc-hidden", disposition: "friendly", hidden: true },
          { id: "npc-secret", disposition: "secret" },
          { id: "npc-invis", disposition: "friendly", invisible: true },
          { id: "ally-2", disposition: "friendly" },
        ],
        false,
        3,
        ["npc-hidden", "npc-secret", "npc-invis", "ally-2"],
        { isGM: false },
      ),
    ).toEqual(["ally-2"]);
  });

  it("handles right-click drawPreview() cancel rejection cleanly with zero unhandled rejections and zero spent slots", async () => {
    const caster = makeWizard({ intMod: 3 });
    const spell = makeFireball({ slotValue: 2 });
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
    });

    const fromData = vi.fn(() => ({
      drawPreview: vi.fn(() => Promise.reject(undefined)),
    }));
    (globalThis as any).pf1 = { canvas: { AbilityTemplate: { fromData } } };

    const capRes = await placeAndCaptureSpellTemplate(caster, profile, {
      canvas: { scene: { id: "scn-1" }, dimensions: { distancePixels: 20 }, grid: { distance: 5 } },
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });
    expect(capRes).toEqual({
      cancelled: true,
      tokens: [],
      regionGeometry: null,
      regionId: null,
      selectiveExcludedIds: [],
    });

    const warn = vi.fn();
    const info = vi.fn();
    const castRes = await executeSpellCast({
      actor: caster,
      spell,
      isGM: false,
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
      runtime: {
        canvas: { scene: { id: "scn-1" }, dimensions: { distancePixels: 20 }, grid: { distance: 5 } },
        game: { user: { id: "p1", isGM: false, targets: new Set() } },
        ui: { notifications: { warn, info } },
      },
    });

    expect(castRes).toEqual({ cancelled: true });
    expect(spell.update).not.toHaveBeenCalled();
    expect(caster.items[0].update).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
  });

  it("honors explicit useAbilityTemplate: false override by forcing Region placement even for Selective Spell", async () => {
    const caster = makeWizard({ intMod: 3 });
    const spell = makeFireball();
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
    });
    expect(profile.selectiveMaxExclusions).toBe(3);

    const fromData = vi.fn();
    (globalThis as any).pf1 = { canvas: { AbilityTemplate: { fromData } } };

    const ally1 = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false });
    const placeRegion = vi.fn(async () => ({
      shapes: [{ type: "circle", x: 100, y: 100, radius: 400 }],
      elevation: { bottom: 0 },
      getTokensWithin: () => [ally1],
    }));

    const res = await placeAndCaptureSpellTemplate(caster, profile, {
      useAbilityTemplate: false,
      canvas: {
        scene: { id: "scn-1" },
        level: { id: "lvl-1" },
        dimensions: { distancePixels: 20 },
        grid: { distance: 5 },
        regions: { placeRegion },
      },
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });

    expect(res.cancelled).toBe(false);
    expect(placeRegion).toHaveBeenCalledTimes(1);
    expect(fromData).not.toHaveBeenCalled();
  });

  it("does not silently override partial Shift+Click exclusions in executeSpellCast, and falls back when 0 allies are excluded", async () => {
    const caster = makeWizard({ intMod: 3, slot4: 2 });
    const casterToken = makeToken("tok-ezren", "Ezren", { disposition: 1, isNpc: false, isOwner: true, x: 0, y: 0 });
    caster.getActiveTokens = () => [casterToken];
    const ally1 = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false });
    const ally2 = makeToken("ally-2", "Seoni", { disposition: 1, isNpc: false });
    const foe1 = makeToken("foe-1", "Goblin", { disposition: -1 });
    const secretNpc = makeToken("npc-secret", "Secret Assassin", { disposition: -2, hidden: true });
    const spell = makeFireball();

    const makeRuntime = (excludedIds: string[]) => {
      const messages: any[] = [];
      const fromData = vi.fn(() => ({
        drawPreview: vi.fn(async () => ({
          result: true,
          selectiveExcludedIds: excludedIds,
          targetSummary: { visibleTokenIds: ["ally-1", "ally-2", "foe-1"] },
        })),
      }));
      return {
        messages,
        fromData,
        runtime: {
          canvas: {
            scene: { id: "scn-1" },
            dimensions: { distancePixels: 20 },
            grid: { distance: 5 },
            tokens: { placeables: [casterToken, ally1, ally2, foe1, secretNpc] },
          },
          game: {
            user: { id: "p1", isGM: false, targets: new Set([ally2, foe1]) },
            settings: { get: () => "gm-only" },
          },
          ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
          ChatMessage: {
            create: vi.fn(async (data: any) => {
              const msg = { id: `msg-${messages.length + 1}`, ...data };
              messages.push(msg);
              return msg;
            }),
          },
        },
      };
    };

    // Case A: player explicitly excluded ONLY ally-2 (1 of 3 possible) -> must NOT also exclude ally-1!
    const partial = makeRuntime(["ally-2", "npc-secret"]);
    const resPartial = await executeSpellCast({
      actor: caster,
      spell,
      isGM: false,
      gmPrivacyMode: true,
      abilityTemplateClass: { fromData: partial.fromData },
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
      rng: () => 0.5,
      runtime: partial.runtime,
    });

    expect(resPartial.cast).toBe(true);
    expect(partial.fromData).toHaveBeenCalledTimes(1);
    expect(partial.messages[0].flags["pf1-next"].spellReplay.excludedTargetIds).toEqual(["ally-2"]);
    expect(resPartial.resolution.skippedTargets.map((s: any) => s.targetId)).toEqual(["ally-2"]);
    expect(resPartial.resolution.outcomes.map((t: any) => t.targetId)).toEqual(["ally-1", "foe-1"]);

    // Case B: player excluded 0 allies -> falls back cleanly to auto-excluding allies up to selectiveMaxExclusions
    const emptyPick = makeRuntime([]);
    const resFallback = await executeSpellCast({
      actor: caster,
      spell,
      isGM: false,
      gmPrivacyMode: true,
      abilityTemplateClass: { fromData: emptyPick.fromData },
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
      rng: () => 0.5,
      runtime: emptyPick.runtime,
    });

    expect(resFallback.cast).toBe(true);
    expect(emptyPick.messages[0].flags["pf1-next"].spellReplay.excludedTargetIds).toEqual(["ally-1", "ally-2"]);
    expect(resFallback.resolution.outcomes.map((t: any) => t.targetId)).toEqual(["foe-1"]);
  });

  it("skips automatic AbilityTemplate routing when explicit options.targets are pre-supplied", async () => {
    const caster = makeWizard({ intMod: 3 });
    const spell = makeFireball();
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
    });
    const ally1 = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false });
    const fromData = vi.fn();
    (globalThis as any).pf1 = { canvas: { AbilityTemplate: { fromData } } };
    const placeRegion = vi.fn(async () => ({
      shapes: [{ type: "circle", x: 0, y: 0, radius: 400 }],
      elevation: { bottom: 0 },
      getTokensWithin: () => [ally1],
    }));

    const res = await placeAndCaptureSpellTemplate(caster, profile, {
      targets: [ally1],
      canvas: {
        scene: { id: "scn-1" },
        level: { id: "lvl-1" },
        dimensions: { distancePixels: 20 },
        grid: { distance: 5 },
        regions: { placeRegion },
      },
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });

    expect(res.cancelled).toBe(false);
    expect(fromData).not.toHaveBeenCalled();
    expect(placeRegion).toHaveBeenCalledTimes(1);
  });

  it("blocks numeric SECRET (-2), visible:false, isVisible:false, observed:false, and invisible-ally auto-fallback for non-GM", async () => {
    // 1. Direct selectSelectiveExcludedIds check
    expect(
      (selectSelectiveExcludedIds as any)(
        [
          { id: "sec-num", disposition: -2 },
          { id: "not-vis", disposition: "friendly", visible: false },
          { id: "not-isvis", disposition: "friendly", isVisible: false },
          { id: "not-obs", disposition: "friendly", observed: false },
          { id: "ally-ok", disposition: "friendly" },
        ],
        false,
        3,
        ["sec-num", "not-vis", "not-isvis", "not-obs", "ally-ok"],
        { isGM: false },
      ),
    ).toEqual(["ally-ok"]);

    // 2. executeSpellCast auto-exclusion fallback (excludedTargetIds: []) never leaks invisible friendly NPC
    const caster = makeWizard({ intMod: 3, slot4: 2 });
    const ally1 = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false });
    const invisAllyNpc = makeToken("npc-invis-ally", "Invisible Herald", {
      disposition: 1,
      isNpc: true,
      isOwner: false,
      hidden: false,
      statuses: new Set(["invisible"]),
    });
    const foe1 = makeToken("foe-1", "Goblin", { disposition: -1 });
    const spell = makeFireball();
    const messages: any[] = [];

    const res = await executeSpellCast({
      actor: caster,
      spell,
      isGM: false,
      gmPrivacyMode: true,
      targets: [invisAllyNpc, ally1, foe1],
      skipTemplate: true,
      excludedTargetIds: [],
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
      rng: () => 0.5,
      runtime: {
        canvas: { scene: { id: "scn-1" }, dimensions: { distancePixels: 20 }, grid: { distance: 5 } },
        game: { user: { id: "p1", isGM: false, targets: new Set() }, settings: { get: () => "gm-only" } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
        ChatMessage: {
          create: vi.fn(async (data: any) => {
            const msg = { id: "msg-invis-guard", ...data };
            messages.push(msg);
            return msg;
          }),
        },
      },
    });

    expect(res.cast).toBe(true);
    expect(messages[0].flags["pf1-next"].spellReplay.excludedTargetIds).toEqual(["ally-1"]);
    expect(res.resolution.skippedTargets.map((s: any) => s.targetId)).toEqual(["ally-1"]);
    // targetInputs remained intact for resolveSpellCast
    expect(res.resolution.outcomes.map((o: any) => o.targetId)).toEqual(["npc-invis-ally", "foe-1"]);
  });

  it("never falls through to placeRegion when useAbilityTemplate: true and fromData returns null or throws, and treats { result: false } as cancelled", async () => {
    const caster = makeWizard({ intMod: 3 });
    const spell = makeFireball();
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
    });
    const placeRegion = vi.fn();
    const baseCanvas = {
      scene: { id: "scn-1" },
      level: { id: "lvl-1" },
      dimensions: { distancePixels: 20 },
      grid: { distance: 5 },
      regions: { placeRegion },
    };

    // Case 1: explicit useAbilityTemplate: true + fromData returns null -> must NOT call placeRegion
    const resNull = await placeAndCaptureSpellTemplate(caster, profile, {
      useAbilityTemplate: true,
      abilityTemplateClass: { fromData: vi.fn(() => null) },
      canvas: baseCanvas,
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });
    expect(placeRegion).not.toHaveBeenCalled();
    expect(resNull.cancelled).toBe(false);
    expect(resNull.tokens).toEqual([]);

    // Case 2: explicit useAbilityTemplate: true + fromData throws ReferenceError -> caught, must NOT call placeRegion
    const resThrow = await placeAndCaptureSpellTemplate(caster, profile, {
      useAbilityTemplate: true,
      abilityTemplateClass: {
        fromData: vi.fn(() => {
          throw new ReferenceError("canvas is not defined");
        }),
      },
      canvas: baseCanvas,
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });
    expect(placeRegion).not.toHaveBeenCalled();
    expect(resThrow.cancelled).toBe(false);
    expect(resThrow.tokens).toEqual([]);

    // Case 3: drawPreview resolves to { result: false } -> treated as cancelled
    const resCancelObj = await placeAndCaptureSpellTemplate(caster, profile, {
      useAbilityTemplate: true,
      abilityTemplateClass: {
        fromData: vi.fn(() => ({
          drawPreview: vi.fn(async () => ({ result: false })),
        })),
      },
      canvas: baseCanvas,
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });
    expect(resCancelObj).toEqual({
      cancelled: true,
      tokens: [],
      regionGeometry: null,
      regionId: null,
      selectiveExcludedIds: [],
    });
    expect(placeRegion).not.toHaveBeenCalled();
  });

  it("recovers in-template tokens via regionGeometry when preview template is destroyed or getTokensWithin() throws, with cleared targets", async () => {
    const caster = makeWizard({ intMod: 3 });
    const allyIn = makeToken("ally-in", "Valeros", { disposition: 1, isNpc: false, x: 250, y: 250 });
    const foeIn = makeToken("foe-in", "Orc", { disposition: -1, x: 350, y: 300 });
    const hiddenIn = makeToken("npc-hidden", "Hidden Assassin", { disposition: -1, hidden: true, x: 300, y: 320 });
    const secretIn = makeToken("npc-secret", "Secret Spy", { disposition: -2, x: 310, y: 290 });
    const foeOut = makeToken("foe-out", "Far Goblin", { disposition: -1, x: 1600, y: 1600 });

    const spell = makeFireball();
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
    });

    // Case A: template.destroyed === true -> must skip getTokensWithin() completely and capture via regionGeometry
    const destroyedGetTokensSpy = vi.fn(() => {
      throw new TypeError("Cannot read properties of null (reading 'contains')");
    });
    const fromDataDestroyed = vi.fn(() => ({
      destroyed: true,
      template: { destroyed: true },
      document: { t: "circle", x: 300, y: 300, distance: 20, parent: { id: "scn-1" } },
      getTokensWithin: destroyedGetTokensSpy,
      drawPreview: vi.fn(async () => ({
        result: true,
        selectiveExcludedIds: ["ally-in"],
        targetSummary: null,
      })),
    }));

    const resDestroyed = await placeAndCaptureSpellTemplate(caster, profile, {
      abilityTemplateClass: { fromData: fromDataDestroyed },
      canvas: {
        scene: { id: "scn-1", tokens: [allyIn, foeIn, hiddenIn, secretIn, foeOut] },
        level: { id: "lvl-1" },
        dimensions: { distancePixels: 20 },
        grid: { distance: 5 },
        tokens: { placeables: [allyIn, foeIn, hiddenIn, secretIn, foeOut] },
      },
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });

    expect(destroyedGetTokensSpy).not.toHaveBeenCalled();
    expect(resDestroyed.cancelled).toBe(false);
    expect(resDestroyed.tokens.map((t: any) => t.id)).toEqual(["ally-in", "foe-in"]);
    expect(resDestroyed.selectiveExcludedIds).toEqual(["ally-in"]);
    expect(resDestroyed.regionGeometry).toMatchObject({
      type: "circle",
      x: 300,
      y: 300,
      radius: 400,
      distanceFt: 20,
      pxPerFt: 20,
      gridSizePx: 100,
      gridDistanceFt: 5,
      levelId: "lvl-1",
      sceneId: "scn-1",
    });

    // Case B: template.template.destroyed === false, getTokensWithin() throws TypeError -> caught and falls back to regionGeometry (via scene.tokens when placeables is empty)
    const throwingGetTokensSpy = vi.fn(() => {
      throw new TypeError("Cannot read properties of undefined (reading 'x')");
    });
    const fromDataThrowing = vi.fn(() => ({
      destroyed: false,
      template: { destroyed: false },
      document: { t: "circle", x: 300, y: 300, distance: 20, parent: { id: "scn-1" } },
      getTokensWithin: throwingGetTokensSpy,
      drawPreview: vi.fn(async () => ({
        result: true,
        selectiveExcludedIds: [],
        targetSummary: null,
      })),
    }));

    const resThrowing = await placeAndCaptureSpellTemplate(caster, profile, {
      abilityTemplateClass: { fromData: fromDataThrowing },
      canvas: {
        scene: { id: "scn-1", tokens: [allyIn, foeIn, hiddenIn, secretIn, foeOut] },
        level: { id: "lvl-1" },
        dimensions: { distancePixels: 20 },
        grid: { distance: 5 },
        tokens: { placeables: [] },
      },
      game: { user: { isGM: false, targets: new Set() } },
      isGM: false,
    });

    expect(throwingGetTokensSpy).toHaveBeenCalledTimes(1);
    expect(resThrowing.cancelled).toBe(false);
    expect(resThrowing.tokens.map((t: any) => t.id)).toEqual(["ally-in", "foe-in"]);
  });

  it("populates regionGeometry for AbilityTemplate shapes and enables GM captureGmSpellSnapshotOnCreate to capture hidden/SECRET NPCs inside player-placed Selective template", async () => {
    const caster = makeWizard({ intMod: 3, slot4: 5 });
    const casterToken = makeToken("tok-ezren", "Ezren", { disposition: 1, isNpc: false, isOwner: true, x: -600, y: -600 });
    caster.getActiveTokens = () => [casterToken];

    const allyIn = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false, x: 250, y: 250 });
    const foeIn = makeToken("foe-1", "Goblin", { disposition: -1, x: 340, y: 280 });
    const secretIn = makeToken("npc-secret", "Secret Assassin", { disposition: -2, hidden: true, x: 310, y: 310 });
    const foeOut = makeToken("foe-out", "Far Orc", { disposition: -1, x: 1800, y: 1800 });

    const spell = makeFireball();
    const playerMessages: any[] = [];
    const fromDataCircle = vi.fn(() => ({
      destroyed: true,
      document: { t: "circle", x: 300, y: 300, distance: 20, elevation: 0, parent: { id: "scn-1" } },
      drawPreview: vi.fn(async () => ({
        result: true,
        selectiveExcludedIds: ["ally-1"],
      })),
    }));

    const castRes = await executeSpellCast({
      actor: caster,
      spell,
      isGM: false,
      gmPrivacyMode: true,
      abilityTemplateClass: { fromData: fromDataCircle },
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
      rng: () => 0.5,
      runtime: {
        canvas: {
          scene: { id: "scn-1", tokens: [casterToken, allyIn, foeIn, secretIn, foeOut] },
          level: { id: "lvl-1" },
          dimensions: { distancePixels: 20 },
          grid: { distance: 5 },
          tokens: { placeables: [casterToken, allyIn, foeIn, secretIn, foeOut] },
        },
        game: {
          user: { id: "p1", isGM: false, targets: new Set() },
          settings: { get: () => "gm-only" },
        },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
        ChatMessage: {
          create: vi.fn(async (data: any) => {
            const msg = { id: "msg-sel-gm-cap", author: { id: "p1" }, ...data, setFlag: vi.fn(async () => {}), update: vi.fn(async () => {}) };
            playerMessages.push(msg);
            return msg;
          }),
        },
      },
    });

    expect(castRes.cast).toBe(true);
    const postedMsg = playerMessages[0];
    const replayGeom = postedMsg.flags["pf1-next"].spellReplay.regionGeometry;
    expect(replayGeom).toMatchObject({
      type: "circle",
      x: 300,
      y: 300,
      radius: 400,
      sceneId: "scn-1",
      levelId: "lvl-1",
      pxPerFt: 20,
      gridSizePx: 100,
      gridDistanceFt: 5,
    });
    // Player client NEVER sees or leaks npc-secret
    expect(castRes.resolution.outcomes.map((o: any) => o.targetId)).toEqual(["foe-1"]);
    expect(castRes.resolution.skippedTargets.map((s: any) => s.targetId)).toEqual(["ally-1"]);

    // GM client receives message and runs captureGmSpellSnapshotOnCreate -> MUST capture npc-secret!
    const gmUserFlags: Record<string, any> = {};
    const gmUser = {
      id: "gm-1",
      isGM: true,
      active: true,
      getFlag: vi.fn((scope: string, key: string) => gmUserFlags[`${scope}.${key}`]),
      setFlag: vi.fn(async (scope: string, key: string, val: any) => {
        gmUserFlags[`${scope}.${key}`] = val;
      }),
    };
    const originScene = {
      id: "scn-1",
      dimensions: { distancePixels: 20, distance: 5, size: 100 },
      grid: { distance: 5, size: 100 },
      tokens: [casterToken, allyIn, foeIn, secretIn, foeOut],
      walls: [],
    };
    const gmRuntime: any = {
      systemId: "pf1-next",
      game: {
        user: gmUser,
        users: [gmUser],
        scenes: { get: (id: string) => (id === "scn-1" ? originScene : undefined) },
        messages: { get: (id: string) => (id === postedMsg.id ? postedMsg : undefined) },
      },
      canvas: {
        scene: originScene,
        dimensions: { distancePixels: 20 },
        grid: { distance: 5, size: 100 },
        tokens: { placeables: [casterToken, allyIn, foeIn, secretIn, foeOut] },
      },
      ChatMessage: { get: (id: string) => (id === postedMsg.id ? postedMsg : undefined) },
    };

    const capturedOk = await captureGmSpellSnapshotOnCreate(postedMsg, gmRuntime);
    expect(capturedOk).toBe(true);
    const gmSnapshot = findPersistedGmSpellSnapshot(postedMsg.id, gmRuntime);
    expect(gmSnapshot).not.toBeNull();
    expect(gmSnapshot!.skippedTargets.map((s: any) => s.targetId)).toEqual(["ally-1"]);
    expect(gmSnapshot!.outcomes.map((o: any) => o.targetId)).toEqual(["foe-1", "npc-secret"]);

    // Verify ray -> line, cone -> cone, rect -> rectangle shape mapping
    const mapShape = async (doc: Record<string, any>) => {
      const profile = extractSpellActionProfile(spell, caster, {
        pf1NextMetamagic: {
          appliedMetamagic: ["Selective Spell"],
          appliedMetamagicKeys: ["selective"],
          effectiveSlotLevel: 4,
          effectiveDcSpellLevel: 3,
        },
      });
      const r = await placeAndCaptureSpellTemplate(caster, profile, {
        abilityTemplateClass: {
          fromData: vi.fn(() => ({
            destroyed: true,
            document: doc,
            drawPreview: vi.fn(async () => ({ result: true, selectiveExcludedIds: [] })),
          })),
        },
        canvas: {
          scene: { id: "scn-1", tokens: [] },
          level: { id: "lvl-1" },
          dimensions: { distancePixels: 20 },
          grid: { distance: 5 },
          tokens: { placeables: [] },
        },
        game: { user: { isGM: false, targets: new Set() } },
        isGM: false,
      });
      return r.regionGeometry;
    };

    const lineGeom = await mapShape({ t: "ray", x: 100, y: 100, distance: 30, direction: 0, width: 5, parent: { id: "scn-1" } });
    expect(lineGeom).toMatchObject({ type: "line", x: 100, y: 100, length: 600, width: 100, rotation: 0 });
    const coneGeom = await mapShape({ t: "cone", x: 100, y: 100, distance: 15, direction: 90, angle: 90, parent: { id: "scn-1" } });
    expect(coneGeom).toMatchObject({ type: "cone", x: 100, y: 100, radius: 300, angle: 90, rotation: 90 });
    const rectGeom = await mapShape({ t: "rect", x: 100, y: 100, distance: 20 * Math.SQRT2, direction: 45, parent: { id: "scn-1" } });
    expect(rectGeom.type).toBe("rectangle");
    expect(rectGeom.x).toBeCloseTo(100, 5);
    expect(rectGeom.y).toBeCloseTo(100, 5);
    expect(rectGeom.width).toBeCloseTo(400, 5);
    expect(rectGeom.height).toBeCloseTo(400, 5);
  });

  it("fails closed to [] when all explicit Shift+Click exclusions are hidden or out-of-template, and still auto-excludes allies on genuine 0-pick confirm", async () => {
    const caster = makeWizard({ intMod: 3, slot4: 5 });
    const casterToken = makeToken("tok-ezren", "Ezren", { disposition: 1, isNpc: false, isOwner: true, x: -600, y: -600 });
    caster.getActiveTokens = () => [casterToken];
    const ally1 = makeToken("ally-1", "Valeros", { disposition: 1, isNpc: false, x: 250, y: 250 });
    const ally2 = makeToken("ally-2", "Seoni", { disposition: 1, isNpc: false, x: 270, y: 260 });
    const foe1 = makeToken("foe-1", "Goblin", { disposition: -1, x: 320, y: 280 });
    const hiddenNpc = makeToken("npc-hidden", "Hidden Assassin", { disposition: -1, hidden: true, x: 300, y: 300 });
    const outFoe = makeToken("out-of-template", "Far Bandit", { disposition: -1, x: 2000, y: 2000 });
    const spell = makeFireball({ slotValue: 5 });

    const runCast = async (excludedIds: string[], isGM = false) => {
      const messages: any[] = [];
      const fromData = vi.fn(() => ({
        destroyed: true,
        document: { t: "circle", x: 300, y: 300, distance: 20, parent: { id: "scn-1" } },
        drawPreview: vi.fn(async () => ({
          result: true,
          selectiveExcludedIds: excludedIds,
        })),
      }));
      const res = await executeSpellCast({
        actor: caster,
        spell,
        isGM,
        gmPrivacyMode: true,
        abilityTemplateClass: { fromData },
        pf1NextMetamagic: {
          appliedMetamagic: ["Selective Spell"],
          appliedMetamagicKeys: ["selective"],
          effectiveSlotLevel: 4,
          effectiveDcSpellLevel: 3,
        },
        rng: () => 0.5,
        runtime: {
          canvas: {
            scene: { id: "scn-1", tokens: [casterToken, ally1, ally2, foe1, hiddenNpc, outFoe] },
            level: { id: "lvl-1" },
            dimensions: { distancePixels: 20 },
            grid: { distance: 5 },
            tokens: { placeables: [casterToken, ally1, ally2, foe1, hiddenNpc, outFoe] },
          },
          game: {
            user: { id: isGM ? "gm-1" : "p1", isGM, targets: new Set() },
            settings: { get: () => "gm-only" },
          },
          ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
          ChatMessage: {
            create: vi.fn(async (data: any) => {
              const msg = { id: `msg-fc-${messages.length + 1}`, ...data };
              messages.push(msg);
              return msg;
            }),
          },
        },
      });
      return { res, msg: messages[0] };
    };

    // All-rejected hidden pick -> fails closed to [] (must NOT silently auto-exclude ally-1 / ally-2)
    const hiddenOnly = await runCast(["npc-hidden"], false);
    expect(hiddenOnly.res.cast).toBe(true);
    expect(hiddenOnly.msg.flags["pf1-next"].spellReplay.excludedTargetIds).toEqual([]);
    expect(hiddenOnly.res.resolution.skippedTargets).toEqual([]);
    expect(hiddenOnly.res.resolution.outcomes.map((o: any) => o.targetId)).toEqual(["ally-1", "ally-2", "foe-1"]);

    // All-rejected out-of-template pick -> fails closed to []
    const outOnly = await runCast(["out-of-template"], false);
    expect(outOnly.res.cast).toBe(true);
    expect(outOnly.msg.flags["pf1-next"].spellReplay.excludedTargetIds).toEqual([]);
    expect(outOnly.res.resolution.skippedTargets).toEqual([]);
    expect(outOnly.res.resolution.outcomes.map((o: any) => o.targetId)).toEqual(["ally-1", "ally-2", "foe-1"]);

    // GM-side bogus out-of-template IDs must NOT steal selectiveMaxExclusions (3) slots from valid in-template picks
    const gmBogus = await runCast(["out-of-template", "bogus-1", "bogus-2", "ally-1", "ally-2"], true);
    expect(gmBogus.res.cast).toBe(true);
    expect(gmBogus.msg.flags["pf1-next"].spellReplay.excludedTargetIds).toEqual(["ally-1", "ally-2"]);

    // Direct selectSelectiveExcludedIds with allowAutoFallback: false fails closed to []
    expect(
      selectSelectiveExcludedIds(
        [{ id: "ally-1", disposition: "friendly" }],
        false,
        3,
        [],
        { isGM: false, allowAutoFallback: false },
      ),
    ).toEqual([]);

    // Genuine 0-pick confirmation -> auto-excludes visible allies cleanly
    const zeroPick = await runCast([], false);
    expect(zeroPick.res.cast).toBe(true);
    expect(zeroPick.msg.flags["pf1-next"].spellReplay.excludedTargetIds).toEqual(["ally-1", "ally-2"]);
    expect(zeroPick.res.resolution.skippedTargets.map((s: any) => s.targetId)).toEqual(["ally-1", "ally-2"]);
    expect(zeroPick.res.resolution.outcomes.map((o: any) => o.targetId)).toEqual(["foe-1"]);
  });
});
