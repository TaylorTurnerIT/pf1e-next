import { describe, expect, it, vi } from "vitest";
import {
  TokenSpatialRegistry,
  createBardicDirgeOfDoom,
  createBardicInspireCourage,
  createPaladinAuraOfCourage,
  evaluateSpatialAuras,
  isTargetInsideAuraCone,
  measurePF1eDistanceFt,
  type SpatialAuraSource,
  type SpatialToken,
} from "../../module/combat-next/aura-manager";
import {
  createFigmentManagerState,
  placeFigmentMarker,
  setObserverBeliefState,
} from "../../module/combat-next/figment-manager";
import {
  buildSpatialTokenFromPlaceable,
  getVisibleHoverAurasForToken,
  syncCanvasAuras,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import {
  renderHoverTokenOverlay,
} from "../../module/ux-next/canvas/foundry-overlay-layer.mjs";
import {
  applyFigmentOpacityToPlaceable,
  computeMarkerOpacityForViewer,
  openDisbeliefTrackerForMarker,
  projectFigmentOpacityByObserver,
  projectFigmentOpacityByUser,
} from "../../module/ux-next/canvas/foundry-figment-bridge.mjs";
import { buildPipelineBundleFromActor } from "../../module/applications/actor/alt-tactical-bridge.mjs";
import { SpecificityTier, createRuleCitation } from "../../module/engine/types";

function makeCanvasToken(id: string, name: string, opts: Record<string, any> = {}) {
  const actor: Record<string, any> = {
    id: `act-${id}`,
    uuid: `Actor.act-${id}`,
    name,
    statuses: new Set(opts.statuses ?? []),
    system: {
      abilities: { cha: { mod: opts.chaMod ?? 3 } },
      attributes: { hp: { value: opts.hp ?? 40, max: 40 } },
      traits: { size: { value: opts.size ?? "med" } },
    },
    items: opts.items ?? [],
    effects: opts.effects ?? [],
    flags: structuredClone(opts.flags ?? {}),
    update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
      this.flags["pf1-next"] ??= {};
      if ("flags.pf1-next.auraRules" in patch) {
        this.flags["pf1-next"].auraRules = patch["flags.pf1-next.auraRules"];
      }
      if ("flags.pf1-next.auraState" in patch) {
        this.flags["pf1-next"].auraState = patch["flags.pf1-next.auraState"];
      }
      return this;
    }),
    createEmbeddedDocuments: vi.fn(async function (this: any, _type: string, docs: any[]) {
      const created = docs.map((d, idx) => ({ id: `ae-new-${idx}`, ...d }));
      this.effects.push(...created);
      return created;
    }),
    deleteEmbeddedDocuments: vi.fn(async function (this: any, _type: string, ids: string[]) {
      const idSet = new Set(ids);
      this.effects = this.effects.filter((ae: any) => !idSet.has(ae.id));
      return ids;
    }),
  };

  const docFlags: Record<string, any> = {};
  const documentObj: Record<string, any> = {
    id,
    name,
    x: (opts.gridX ?? 0) * 100,
    y: (opts.gridY ?? 0) * 100,
    width: opts.width ?? 1,
    height: opts.height ?? 1,
    elevation: opts.elevation ?? 0,
    level: opts.level ?? null,
    disposition: opts.disposition ?? 1,
    hidden: Boolean(opts.hidden),
    rotation: opts.rotation ?? 0,
    flags: docFlags,
    update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
      this.flags["pf1-next"] ??= {};
      if ("flags.pf1-next.tokenSpatialProjection" in patch) {
        this.flags["pf1-next"].tokenSpatialProjection = patch["flags.pf1-next.tokenSpatialProjection"];
      }
      return this;
    }),
  };

  return {
    id,
    name,
    center: { x: (opts.gridX ?? 0) * 100 + 50, y: (opts.gridY ?? 0) * 100 + 50 },
    document: documentObj,
    actor,
  };
}

function makeMockGraphics() {
  return {
    clear: vi.fn(),
    lineStyle: vi.fn(),
    beginFill: vi.fn(),
    drawPolygon: vi.fn(),
    drawCircle: vi.fn(),
    endFill: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
  };
}

describe("Phase 3 — Spatial Canvas Auras, Opt-In Overlays & Creative Magic Bridges", () => {
  it("enforces v14 levelId isolation, neutral/secret disposition exclusion, and directional cone geometry", () => {
    const tokens: SpatialToken[] = [
      { id: "pal", name: "Seelah", x: 0, y: 0, levelId: "floor-1", disposition: "friendly", facingDeg: 0 },
      { id: "ally-same", name: "Valeros", x: 1, y: 0, levelId: "floor-1", disposition: "friendly" },
      { id: "ally-upstairs", name: "Kyra", x: 1, y: 0, levelId: "floor-2", disposition: "friendly" },
      { id: "neutral-bystander", name: "Merchant", x: 1, y: 0, levelId: "floor-1", disposition: "neutral" },
      { id: "secret-trap", name: "Hidden Trap", x: 1, y: 0, levelId: "floor-1", disposition: "secret" },
      { id: "enemy-east", name: "Goblin East", x: 2, y: 0, levelId: "floor-1", disposition: "hostile" },
      { id: "enemy-west", name: "Goblin West", x: -2, y: 0, levelId: "floor-1", disposition: "hostile" },
    ];

    const coneAura: SpatialAuraSource = {
      id: "aura:cone-fear",
      emitterTokenId: "pal",
      powerType: "Su",
      coneAngleDeg: 90,
      rule: {
        key: "Aura",
        id: "aura:cone-fear",
        label: "Conical Dread",
        sourceTag: "feat:cone-dread",
        specificityTier: SpecificityTier.CLASS_FEATURE,
        slug: "cone-dread",
        radiusFt: 15,
        shape: "cone",
        affects: "enemies",
        requiresLineOfEffect: true,
        suppressesMagic: false,
        citation: createRuleCitation("Core Rulebook", { page: 175 }),
        effects: [],
      },
    };

    const res = evaluateSpatialAuras(tokens, [createPaladinAuraOfCourage("pal"), coneAura], 5);

    // Same level ally gets Aura of Courage; different v14 levelId ally does NOT!
    expect(res.byTokenId["ally-same"]!.activeAuras.some((a) => a.slug === "paladin-aura-of-courage")).toBe(true);
    expect(res.byTokenId["ally-upstairs"]!.activeAuras).toHaveLength(0);

    // Neutral bystander & SECRET trap are excluded from BOTH allies-only and enemies-only auras!
    expect(res.byTokenId["neutral-bystander"]!.activeAuras).toHaveLength(0);
    expect(res.byTokenId["secret-trap"]!.activeAuras).toHaveLength(0);

    // Cone facing East (0 deg): hits Goblin East, misses Goblin West!
    expect(isTargetInsideAuraCone(tokens[0]!, tokens[5]!, 90)).toBe(true);
    expect(isTargetInsideAuraCone(tokens[0]!, tokens[6]!, 90)).toBe(false);
    expect(res.byTokenId["enemy-east"]!.activeAuras.some((a) => a.slug === "cone-dread")).toBe(true);
    expect(res.byTokenId["enemy-west"]!.activeAuras.some((a) => a.slug === "cone-dread")).toBe(false);
  });

  it("syncCanvasAuras is GM-authoritative, respects wall LoE & unconsciousness, cleans up on exit, and never escalates Dirge of Doom", async () => {
    const paladin = makeCanvasToken("t-pal", "Seelah", {
      gridX: 0,
      gridY: 0,
      disposition: 1,
      items: [{ type: "feat", name: "Aura of Courage", system: {} }],
    });
    const bard = makeCanvasToken("t-bard", "Lem", {
      gridX: 0,
      gridY: 1,
      disposition: 1,
      items: [{ type: "buff", name: "Dirge of Doom", system: { active: true } }],
    });
    const ally = makeCanvasToken("t-ally", "Valeros", { gridX: 2, gridY: 0, disposition: 1 });
    const goblin = makeCanvasToken("t-gob", "Goblin", { gridX: 1, gridY: 1, disposition: -1 });

    // 1. Non-GM player MUST NOT write aura flags!
    const playerSync = await syncCanvasAuras({
      game: { user: { isGM: false, isActiveGM: false }, actors: [] },
      canvas: { tokens: { placeables: [paladin, bard, ally, goblin] }, scene: { grid: { size: 100, distance: 5 } } },
    });
    expect(playerSync.synced).toBe(false);
    expect(ally.actor.update).not.toHaveBeenCalled();

    // 2. Active GM sync records token-scoped states in registry & visible TokenDocument projections ONLY (zero actor-wide writes or auraManaged effects!)
    const registry = new TokenSpatialRegistry();
    const gmRuntime = {
      sceneId: "scene-auras-1",
      registry,
      game: {
        user: { isGM: true, isActiveGM: true },
        actors: [paladin.actor, bard.actor, ally.actor, goblin.actor],
      },
      canvas: {
        tokens: { placeables: [paladin, bard, ally, goblin] },
        scene: { id: "scene-auras-1", grid: { size: 100, distance: 5 } },
      },
    };
    const firstSync = await syncCanvasAuras(gmRuntime);
    expect(firstSync.synced).toBe(true);
    expect(ally.actor.update).not.toHaveBeenCalled();
    expect(goblin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(ally.document.flags["pf1-next"].tokenSpatialProjection.activeAuraIds).toContain("aura:paladin-courage:t-pal");
    expect(registry.getTokenState({ sceneId: "scene-auras-1", tokenId: "t-pal" })?.grantedImmunities).toContain("fear");
    expect(registry.getTokenState({ sceneId: "scene-auras-1", tokenId: "t-gob" })?.appliedConditions).toContain("shaken");
    expect(registry.getTokenState({ sceneId: "scene-auras-1", tokenId: "t-gob" })?.nonEscalatingConditions).toContain("shaken");

    // 3. Move Valeros to 2 diagonals (15 ft -> outside 10 ft) & close wall blocking Bard -> Goblin
    ally.document.x = 200;
    ally.document.y = 200;
    ally.center = { x: 250, y: 250 };

    const wallBlockedSync = await syncCanvasAuras({
      ...gmRuntime,
      CONFIG: {
        Canvas: {
          polygonBackends: {
            move: {
              testCollision: (p1: any, p2: any) =>
                (p1.x === bard.center.x && p2.x === goblin.center.x) || (p2.x === bard.center.x && p1.x === goblin.center.x),
            },
          },
        },
      },
    });
    expect(wallBlockedSync.synced).toBe(true);
    expect(ally.document.flags["pf1-next"].tokenSpatialProjection.activeAuraIds).toEqual([]);
    expect(ally.document.flags["pf1-next"].tokenSpatialProjection.activeRules).toEqual([]);
    // Goblin's token-scoped shaken condition is cleanly removed when wall blocks LoE!
    expect(registry.getTokenState({ sceneId: "scene-auras-1", tokenId: "t-gob" })?.appliedConditions).toEqual([]);

    // 4. Paladin goes unconscious (hp = -2) -> Aura of Courage pauses!
    paladin.actor.system.attributes.hp.value = -2;
    await syncCanvasAuras(gmRuntime);
    expect(paladin.document.flags["pf1-next"].tokenSpatialProjection.activeAuraIds).toEqual([]);
  });

  it("hides aura rings and emitter names for hidden / SECRET emitters from non-GM viewers", async () => {
    const hiddenAntipaladin = makeCanvasToken("t-sec", "Secret Antipaladin", {
      gridX: 0,
      gridY: 0,
      disposition: -1,
      hidden: true,
      items: [{ type: "feat", name: "Aura of Cowardice", system: {} }],
    });
    const pc = makeCanvasToken("t-pc", "Seelah", { gridX: 1, gridY: 0, disposition: 1 });

    // Hover rings: non-GM sees ZERO rings on hidden emitter; GM sees 1!
    expect(getVisibleHoverAurasForToken(hiddenAntipaladin, { game: { user: { isGM: false } } })).toHaveLength(0);
    expect(getVisibleHoverAurasForToken(hiddenAntipaladin, { game: { user: { isGM: true } } })).toHaveLength(1);

    // Synced public token projection on PC sanitizes the hidden emitter's name/sourceTag,
    // and writes ZERO public projection onto the hidden emitter token!
    const registry = new TokenSpatialRegistry();
    await syncCanvasAuras({
      sceneId: "scene-sec",
      registry,
      game: { user: { isGM: true, isActiveGM: true }, actors: [hiddenAntipaladin.actor, pc.actor] },
      canvas: { tokens: { placeables: [hiddenAntipaladin, pc] }, scene: { id: "scene-sec", grid: { size: 100, distance: 5 } } },
    });
    expect(hiddenAntipaladin.document.update).not.toHaveBeenCalled();
    expect(registry.getPublicProjection({ sceneId: "scene-sec", tokenId: "t-sec" })).toBeNull();
    const pcProj = pc.document.flags["pf1-next"].tokenSpatialProjection;
    const pcRulesJson = JSON.stringify(pcProj.activeRules);
    expect(pcRulesJson).not.toContain("Cowardice");
    expect(pcRulesJson).not.toContain("Secret Antipaladin");
    expect(pcProj.strippedImmunities).toContain("fear");
  });

  it("keeps opt-in hover overlays strictly OFF by default and clears cleanly on unhover", () => {
    const paladin = makeCanvasToken("t-pal", "Seelah", {
      gridX: 1,
      gridY: 1,
      disposition: 1,
      items: [{ type: "feat", name: "Aura of Courage", system: {} }],
    });
    const gfx = makeMockGraphics();

    // Default (`tacticalOverlaysEnabled: false`): emits ZERO draw calls!
    const offRes = renderHoverTokenOverlay(gfx, paladin, true, {
      game: { user: { isGM: false }, settings: { get: () => false } },
      canvas: { scene: { grid: { size: 100, distance: 5 } } },
    });
    expect(offRes.rendered).toBe(false);
    expect(offRes.reason).toBe("disabled-by-default");
    expect(gfx.drawPolygon).not.toHaveBeenCalled();
    expect(gfx.drawCircle).not.toHaveBeenCalled();

    // Enabled (`tacticalOverlaysEnabled: true`) + hovered: draws reach polygon AND aura ring!
    const onRes = renderHoverTokenOverlay(gfx, paladin, true, {
      game: { user: { isGM: false }, settings: { get: () => true } },
      canvas: { scene: { grid: { size: 100, distance: 5 } } },
    });
    expect(onRes.rendered).toBe(true);
    expect(onRes.auraRingCount).toBe(1);
    expect(gfx.drawPolygon).toHaveBeenCalled();
    expect(gfx.drawCircle).toHaveBeenCalled();

    // Unhover (`hovered: false`): clears graphics immediately and draws nothing!
    gfx.drawPolygon.mockClear();
    gfx.drawCircle.mockClear();
    const unhoverRes = renderHoverTokenOverlay(gfx, paladin, false, {
      game: { user: { isGM: false }, settings: { get: () => true } },
      canvas: { scene: { grid: { size: 100, distance: 5 } } },
    });
    expect(unhoverRes.rendered).toBe(false);
    expect(gfx.clear).toHaveBeenCalled();
    expect(gfx.drawPolygon).not.toHaveBeenCalled();
  });

  it("projects privacy-safe per-user 0.3 ghost opacity for disbelieving illusion observers only", async () => {
    let state = createFigmentManagerState(1);
    const placed = placeFigmentMarker(state, {
      id: "ill-wall",
      spellName: "Silent Image",
      spellLevel: 1,
      caster: {
        id: "wiz-1",
        name: "Ezren",
        casterLevel: 5,
        castingAbilityMod: 4,
        feats: [],
        classFeatures: [],
      },
      observers: [
        { observerId: "obs-p1", name: "Valeros", willSaveBonus: 4, ownerUserIds: ["user-p1"] },
        { observerId: "obs-p2", name: "Merisiel", willSaveBonus: 6, ownerUserIds: ["user-p2"] },
      ],
    });
    state = setObserverBeliefState(placed.state, "ill-wall", "obs-p1", "disbelieved");
    const marker = state.markers["ill-wall"]!;

    // Privacy-safe projection contains ONLY user-p1: 0.3 (ZERO DCs, ZERO spell names, ZERO user-p2!)
    const projection = projectFigmentOpacityByUser(marker, [
      { id: "user-gm", isGM: true },
      { id: "user-p1", isGM: false },
      { id: "user-p2", isGM: false },
    ]);
    expect(projection).toEqual({ "user-p1": 0.3 });

    const tilePlaceable = {
      mesh: { alpha: 1.0 },
      document: {
        flags: {
          "pf1-next": {
            isFigmentMarker: true,
            figmentMarkerId: "ill-wall",
            figmentOpacityByUser: projection,
          },
        },
      },
    };

    // Disbeliever gets 0.3 ghost opacity
    expect(computeMarkerOpacityForViewer(tilePlaceable, { game: { user: { id: "user-p1", isGM: false } } })).toBe(0.3);
    applyFigmentOpacityToPlaceable(tilePlaceable, { game: { user: { id: "user-p1", isGM: false } } });
    expect(tilePlaceable.mesh.alpha).toBe(0.3);

    // Believer still sees 1.0 solid opacity
    applyFigmentOpacityToPlaceable(tilePlaceable, { game: { user: { id: "user-p2", isGM: false } } });
    expect(tilePlaceable.mesh.alpha).toBe(1.0);

    // GM always sees 1.0 solid opacity
    applyFigmentOpacityToPlaceable(tilePlaceable, { game: { user: { id: "user-gm", isGM: true } } });
    expect(tilePlaceable.mesh.alpha).toBe(1.0);

    // GM-only Disbelief Tracker opener rejects non-GM players and opens cleanly for GM
    const mockRender = vi.fn(async () => ({}));
    class MockTrackerApp {
      opts: any;
      constructor(opts: any) { this.opts = opts; }
      render = mockRender;
    }
    const denied = await openDisbeliefTrackerForMarker(tilePlaceable, state, {
      game: { user: { id: "user-p1", isGM: false } },
      AppClass: MockTrackerApp,
    });
    expect(denied.opened).toBe(false);
    expect(denied.reason).toBe("gm-only");

    const opened = await openDisbeliefTrackerForMarker(tilePlaceable, state, {
      game: { user: { id: "user-gm", isGM: true } },
      AppClass: MockTrackerApp,
    });
    expect(opened.opened).toBe(true);
    expect(mockRender).toHaveBeenCalledTimes(1);
  });

  it("handles non-square token footprints (width:2, height:1) and merges live auraRules (Inspire Courage +2) into buildPipelineBundleFromActor Strikes", () => {
    // 1. Non-square token footprint (2x1): y-adjacent target at (0, 2) is 10 ft away (not 5 ft!)
    const longHorse = buildSpatialTokenFromPlaceable({
      id: "tok-horse",
      document: { id: "tok-horse", name: "Warhorse", x: 0, y: 0, width: 2, height: 1, disposition: 1 },
    }, 100);
    const riderEast = buildSpatialTokenFromPlaceable({
      id: "tok-east",
      document: { id: "tok-east", name: "East", x: 200, y: 0, width: 1, height: 1, disposition: 1 },
    }, 100);
    const riderSouth = buildSpatialTokenFromPlaceable({
      id: "tok-south",
      document: { id: "tok-south", name: "South", x: 0, y: 200, width: 1, height: 1, disposition: 1 },
    }, 100);
    expect(longHorse.footprintSquares).toBe(2);
    expect(longHorse.footprintHeightSquares).toBe(1);
    expect(measurePF1eDistanceFt(longHorse, riderEast)).toBe(5);
    expect(measurePF1eDistanceFt(longHorse, riderSouth)).toBe(10);

    // 2. Live Inspire Courage +2 competence auraRules flow directly into Unified Strikes attack & damage!
    const bardAura = createBardicInspireCourage("tok-bard", 2);
    const evaluated = evaluateSpatialAuras(
      [
        { id: "tok-bard", name: "Lem", x: 0, y: 0, disposition: "friendly" },
        { id: "tok-f", name: "Valeros", x: 1, y: 0, disposition: "friendly" },
      ],
      [bardAura],
    );
    const inspireRules = evaluated.byTokenId["tok-f"]!.activeRules;
    const baseFighter: Record<string, any> = {
      id: "act-valeros",
      name: "Valeros",
      system: {
        abilities: { str: { total: 16, mod: 3 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 5 }, ac: { normal: { total: 12 } }, savingThrows: { fort: { base: 4, total: 6 }, ref: { base: 1, total: 3 }, will: { base: 1, total: 1 } } },
        details: { level: { value: 5 } },
        traits: { size: "med" },
      },
      items: [
        {
          id: "w-sword",
          name: "Longsword",
          type: "weapon",
          system: {
            equipped: true,
            carried: true,
            subType: "martial",
            weaponSubtype: "1h",
            actions: { a1: { name: "Attack", actionType: "mwak", damage: { parts: [["1d8", "slashing"]] } } },
          },
        },
      ],
      flags: {},
    };
    const withoutAura = buildPipelineBundleFromActor(baseFighter);
    const withAura = buildPipelineBundleFromActor(
      baseFighter,
      new Set(),
      {},
      {},
      { spatialState: { activeRules: inspireRules, inAntimagicField: false } },
    );

    const baseAtk = withoutAura.unifiedStrikes[0]!.attacks[0]!.bonus;
    const inspiredAtk = withAura.unifiedStrikes[0]!.attacks[0]!.bonus;
    expect(inspiredAtk - baseAtk).toBe(2);
    expect(
      withAura.unifiedStrikes[0]!.breakdown.damageTotal
      - withoutAura.unifiedStrikes[0]!.breakdown.damageTotal,
    ).toBe(2);
  });

  it("prevents Dirge of Doom -4 double-stacking and fear-immune leakage, scrubs hidden aura emitter IDs, and switches per-observer figment opacity across controlled tokens", async () => {
    // 1. Dirge of Doom emits ONLY managed `shaken` (zero duplicate FlatModifier rules!) and skips fear-immune targets!
    const dirgeAura = createBardicDirgeOfDoom("tok-bard");
    const paladinAura = createPaladinAuraOfCourage("tok-pal", { radiusFt: 10 });
    const dirgeEval = evaluateSpatialAuras(
      [
        { id: "tok-bard", name: "Evil Bard", x: 0, y: 0, disposition: "hostile" },
        { id: "tok-pal", name: "Seelah", x: 2, y: 0, disposition: "friendly" },
        { id: "tok-foe", name: "Militia", x: 1, y: 0, disposition: "friendly" },
      ],
      [dirgeAura, paladinAura],
    );
    // Militia gets `shaken` condition and ZERO extra FlatModifier penalties (so total penalty is -2, NOT -4!)
    expect(dirgeEval.byTokenId["tok-foe"]!.appliedConditions).toEqual(["shaken"]);
    expect(dirgeEval.byTokenId["tok-foe"]!.activeRules.filter((r) => r.key === "FlatModifier" && r.value === -2)).toHaveLength(0);
    // Paladin is immune to fear via Aura of Courage -> receives neither `shaken` nor any Dirge penalty!
    expect(dirgeEval.byTokenId["tok-pal"]!.appliedConditions).toEqual([]);
    expect(dirgeEval.byTokenId["tok-pal"]!.activeRules.filter((r) => r.id?.includes("dirge"))).toHaveLength(0);

    // 2. Hidden aura emitter MUST scrub its emitter-revealing auraId to "aura:hidden" in public token actor flags!
    const hiddenEvil = makeCanvasToken("tok-hidden-antipal", "Hidden Antipaladin", {
      gridX: 0,
      gridY: 0,
      disposition: -1,
      hidden: true,
      items: [{ type: "feat", name: "Aura of Cowardice", system: {} }],
    });
    const pcTarget = makeCanvasToken("tok-pc-victim", "Valeros", {
      gridX: 1,
      gridY: 0,
      disposition: 1,
    });
    const secRegistry = new TokenSpatialRegistry();
    await syncCanvasAuras({
      sceneId: "scene-hidden-scrub",
      registry: secRegistry,
      game: { user: { isActiveGM: true } },
      canvas: { scene: { id: "scene-hidden-scrub", grid: { size: 100, distance: 5 } }, tokens: { placeables: [hiddenEvil, pcTarget] } },
    });
    const writtenProj = pcTarget.document.flags["pf1-next"]?.tokenSpatialProjection;
    expect(writtenProj?.strippedImmunities).toContain("fear");
    expect(writtenProj?.activeAuraIds).toEqual(["aura:hidden"]);
    expect(JSON.stringify(writtenProj)).not.toContain("tok-hidden-antipal");
    expect(JSON.stringify(writtenProj?.activeRules ?? [])).not.toContain("tok-hidden-antipal");
    expect(pcTarget.actor.update).not.toHaveBeenCalled();

    // 3. Per-observer figment opacity switches dynamically when a player controls a believing vs disbelieving token!
    let figState = createFigmentManagerState(1);
    const placed = placeFigmentMarker(figState, {
      id: "ill-shared-player",
      spellName: "Silent Image",
      spellLevel: 1,
      caster: { id: "wiz-1", name: "Ezren", casterLevel: 5, castingAbilityMod: 4, feats: [], classFeatures: [] },
      observers: [
        { observerId: "tok-pc", name: "Valeros", willSaveBonus: 4, ownerUserIds: ["user-p1"] },
        { observerId: "tok-familiar", name: "Owl", willSaveBonus: 8, ownerUserIds: ["user-p1"] },
      ],
    });
    figState = setObserverBeliefState(placed.state, "ill-shared-player", "tok-familiar", "disbelieved");
    const marker = figState.markers["ill-shared-player"]!;
    const byObserver = projectFigmentOpacityByObserver(marker);
    expect(byObserver).toEqual({ "tok-familiar": 0.3 });

    const tile = {
      document: {
        flags: {
          "pf1-next": {
            isFigmentMarker: true,
            figmentMarkerId: "ill-shared-player",
            figmentOpacityByUser: { "user-p1": 0.3 },
            figmentOpacityByObserver: byObserver,
          },
        },
      },
    };
    // Selecting believing PC -> sees 1.0 solid! Selecting disbelieving Owl -> sees 0.3 ghost!
    expect(
      computeMarkerOpacityForViewer(tile, {
        game: { user: { id: "user-p1", isGM: false } },
        canvas: { tokens: { controlled: [{ id: "tok-pc", actor: { id: "act-pc" } }] } },
      }),
    ).toBe(1.0);
    expect(
      computeMarkerOpacityForViewer(tile, {
        game: { user: { id: "user-p1", isGM: false } },
        canvas: { tokens: { controlled: [{ id: "tok-familiar", actor: { id: "act-owl" } }] } },
      }),
    ).toBe(0.3);
  });
});
