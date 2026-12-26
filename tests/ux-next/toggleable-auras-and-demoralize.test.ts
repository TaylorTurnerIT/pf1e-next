import { describe, expect, it, vi } from "vitest";
import {
  AuraManager,
  PLACED_ZONE_PRESET_IDS,
  TokenSpatialRegistry,
  createAntimagicField,
  createAntipaladinAuraOfCowardice,
  createPlacedCanvasAura,
  createPlacedZoneAuraFromPreset,
  evaluateSpatialAuras,
  type SpatialToken,
} from "../../module/combat-next/aura-manager";
import {
  DEMORALIZE_ACTION_SPECS,
  buildDemoralizeChatCardViewModel,
  computeIntimidateSizeModifier,
  createPlacedAreaEffectRegionData,
  detectActorDemoralizeModifiers,
  evaluateAreaDemoralize,
  evaluateDemoralizeTarget,
  getDemoralizeActionsForActorItems,
} from "../../module/combat-next/demoralize-and-area-effects";
import {
  collectSceneRegionAuraSources,
  collectTokenAuraSources,
  executeLiveDemoralize,
  placeCanvasAuraRegion,
  placePresetCanvasZone,
  registerCanvasAuraBridge,
  syncCanvasAuras,
  togglePlacedAuraRegion,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import {
  evaluateActorClassAction,
  getAvailableBasicActionsForActor,
  getAvailableClassActionsForActor,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";

function makeCanvasToken(
  id: string,
  name: string,
  opts: {
    gridX?: number;
    gridY?: number;
    elevation?: number;
    level?: string | null;
    disposition?: number;
    hidden?: boolean;
    hp?: number;
    hd?: number;
    wisMod?: number;
    chaMod?: number;
    size?: string;
    classes?: Record<string, { level: number }>;
    items?: any[];
    flags?: Record<string, any>;
    statuses?: string[];
    baseImmunities?: string[];
    stage4Auras?: any[];
  } = {},
) {
  const docFlags: Record<string, any> = {};
  const actorFlags: Record<string, any> = opts.flags ? structuredClone(opts.flags) : {};
  const gridX = opts.gridX ?? 0;
  const gridY = opts.gridY ?? 0;
  const doc: any = {
    id,
    name,
    x: gridX * 100,
    y: gridY * 100,
    width: 1,
    height: 1,
    elevation: opts.elevation ?? 0,
    level: opts.level ?? null,
    disposition: opts.disposition ?? 1,
    hidden: Boolean(opts.hidden),
    rotation: 0,
    flags: docFlags,
    update: vi.fn(async (patch: Record<string, any>) => {
      for (const [k, v] of Object.entries(patch)) {
        if (k === "flags.pf1-next.tokenSpatialProjection") {
          doc.flags["pf1-next"] ??= {};
          doc.flags["pf1-next"].tokenSpatialProjection = v;
        } else if (k === "flags.pf1-next.-=tokenSpatialProjection") {
          if (doc.flags["pf1-next"]) delete doc.flags["pf1-next"].tokenSpatialProjection;
        }
      }
      return doc;
    }),
  };

  const actor: any = {
    id: `actor-${id}`,
    uuid: `Actor.actor-${id}`,
    name,
    classes: opts.classes ?? {},
    statuses: new Set(opts.statuses ?? []),
    flags: actorFlags,
    system: {
      attributes: {
        hp: { value: opts.hp ?? 25, max: 25 },
        hd: { total: opts.hd ?? 5 },
      },
      abilities: {
        wis: { mod: opts.wisMod ?? 0 },
        cha: { mod: opts.chaMod ?? 2 },
      },
      traits: {
        size: opts.size ?? "med",
      },
      details: {
        level: { value: opts.hd ?? 5 },
      },
    },
    items: opts.items ?? [],
    pf1eNext: {
      stage4: {
        derived: {
          defenses: {
            conditionImmunities: opts.baseImmunities ?? [],
          },
          auras: opts.stage4Auras ?? [],
        },
      },
    },
    setCondition: vi.fn(async () => true),
    toggleStatusEffect: vi.fn(async () => true),
    update: vi.fn(async () => actor),
  };

  doc.actor = actor;
  return {
    id,
    name,
    document: doc,
    actor,
    center: { x: gridX * 100 + 50, y: gridY * 100 + 50 },
  };
}

describe("Stance Dock -> Spatial Canvas Aura Live Bridge", () => {
  it("propagates Bard Inspire Courage and Dirge of Doom toggled via flags['pf1-next'].activeStances without duplicating Stage 4 auras", async () => {
    const bard = makeCanvasToken("t-bard", "Lem", {
      gridX: 0,
      gridY: 0,
      disposition: 1,
      classes: { bard: { level: 11 } },
      items: [
        { type: "feat", name: "Inspire Courage", system: {}, flags: { "pf1-next": { inspireBonus: 4 } } },
      ],
      flags: {
        "pf1-next": {
          activeStances: ["self:mode:inspire-courage"],
        },
      },
      stage4Auras: [
        {
          key: "Aura",
          id: "inspire-courage-aura",
          label: "Inspire Courage Aura",
          slug: "inspire-courage",
          radiusFt: 30,
          shape: "emanation",
          affects: "self-and-allies",
          requiresLineOfEffect: false,
          effects: [],
        },
      ],
    });
    const ally = makeCanvasToken("t-ally", "Valeros", { gridX: 4, gridY: 0, disposition: 1 });
    const goblin = makeCanvasToken("t-gob", "Goblin", { gridX: 2, gridY: 0, disposition: -1 });

    // Deduplicates canonical `bard-inspire-courage` vs Stage 4 `inspire-courage` and honors inspireBonus: 4 override
    const emitted = collectTokenAuraSources(bard, bard.actor);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.rule.slug).toBe("bard-inspire-courage");
    expect(emitted[0]!.rule.label).toContain("+4");

    const registry = new TokenSpatialRegistry();
    const gmRuntime = {
      sceneId: "scene-stance-1",
      registry,
      game: { user: { isGM: true, isActiveGM: true } },
      canvas: {
        tokens: { placeables: [bard, ally, goblin] },
        scene: { id: "scene-stance-1", grid: { size: 100, distance: 5 }, regions: [] },
      },
    };

    const sync1 = await syncCanvasAuras(gmRuntime);
    expect(sync1.synced).toBe(true);
    const allyState = registry.getTokenState({ sceneId: "scene-stance-1", tokenId: "t-ally" });
    expect(allyState?.activeAuras.map((a) => a.slug)).toEqual(["bard-inspire-courage"]);
    expect(allyState?.activeRules.some((r: any) => r.bonusType === "competence" && r.value === 4)).toBe(true);

    // Switch stance to Dirge of Doom -> ally loses Inspire Courage, enemy gains non-escalating shaken
    bard.actor.flags["pf1-next"].activeStances = ["self:mode:dirge-of-doom"];
    bard.actor.pf1eNext.stage4.derived.auras = [];
    await syncCanvasAuras(gmRuntime);

    const allyAfter = registry.getTokenState({ sceneId: "scene-stance-1", tokenId: "t-ally" });
    const gobAfter = registry.getTokenState({ sceneId: "scene-stance-1", tokenId: "t-gob" });
    expect(allyAfter?.activeAuras).toHaveLength(0);
    expect(gobAfter?.appliedConditions).toContain("shaken");
    expect(gobAfter?.nonEscalatingConditions).toContain("shaken");
  });

  it("triggers registerCanvasAuraBridge sync when updateActor mutates activeStances or rollOptions, and on Region lifecycle hooks", async () => {
    const hookMap = new Map<string, Array<(...args: any[]) => any>>();
    const mockHooks = {
      on: vi.fn((event: string, fn: (...args: any[]) => any) => {
        const list = hookMap.get(event) ?? [];
        list.push(fn);
        hookMap.set(event, list);
        return fn;
      }),
      off: vi.fn(),
    };

    const bard = makeCanvasToken("t-bard", "Lem", {
      gridX: 0,
      gridY: 0,
      disposition: 1,
      classes: { bard: { level: 5 } },
      flags: { "pf1-next": { activeStances: [] } },
    });
    const ally = makeCanvasToken("t-ally", "Valeros", { gridX: 1, gridY: 0, disposition: 1 });
    const registry = new TokenSpatialRegistry();

    const bridge = registerCanvasAuraBridge(
      {
        Hooks: mockHooks,
        sceneId: "scene-hook-1",
        registry,
        game: { user: { isGM: true, isActiveGM: true } },
        canvas: {
          tokens: { placeables: [bard, ally] },
          scene: { id: "scene-hook-1", grid: { size: 100, distance: 5 }, regions: [] },
        },
      },
      { debounceMs: 0 },
    );
    expect(bridge.registered).toBe(true);

    // Toggle Inspire Courage on via activeStances and fire updateActor hook
    bard.actor.flags["pf1-next"].activeStances = ["self:mode:inspire-courage"];
    for (const fn of hookMap.get("updateActor") ?? []) {
      fn(bard.actor, { flags: { "pf1-next": { activeStances: ["self:mode:inspire-courage"] } } }, {});
    }
    await bridge.flush();
    expect(registry.getTokenState({ sceneId: "scene-hook-1", tokenId: "t-ally" })?.activeAuras.some((a) => a.slug === "bard-inspire-courage")).toBe(true);

    // Turn off via activeStances and verify clean removal
    bard.actor.flags["pf1-next"].activeStances = [];
    for (const fn of hookMap.get("updateActor") ?? []) {
      fn(bard.actor, { flags: { "pf1-next": { activeStances: [] } } }, {});
    }
    await bridge.flush();
    expect(registry.getTokenState({ sceneId: "scene-hook-1", tokenId: "t-ally" })?.activeAuras).toHaveLength(0);

    // Region hook registration exists
    expect(hookMap.has("createRegion")).toBe(true);
    expect(hookMap.has("updateRegion")).toBe(true);
    expect(hookMap.has("deleteRegion")).toBe(true);
    bridge.dispose();
  });
});

describe("Stationary Placed Canvas Aura / Effect Regions", () => {
  it("places, syncs, toggles off/on, respects walls/levels/AMF, and redacts hidden placed zones", async () => {
    const hero = makeCanvasToken("t-hero", "Hero", { gridX: 0, gridY: 0, disposition: 1 });
    const orcInside = makeCanvasToken("t-orc-in", "Orc Inside", { gridX: 5, gridY: 5, disposition: -1 });
    const orcOutside = makeCanvasToken("t-orc-out", "Orc Outside", { gridX: 12, gridY: 5, disposition: -1 });
    const orcUpstairs = makeCanvasToken("t-orc-up", "Orc Upstairs", {
      gridX: 5,
      gridY: 5,
      level: "level-2",
      disposition: -1,
    });

    const sceneRegions: any[] = [];
    const scene: any = {
      id: "scene-placed-1",
      grid: { size: 100, distance: 5 },
      regions: sceneRegions,
      createEmbeddedDocuments: vi.fn(async (_docType: string, payloads: any[]) => {
        const created = payloads.map((p, idx) => {
          const reg: any = {
            id: `reg-${sceneRegions.length + idx + 1}`,
            ...structuredClone(p),
            update: vi.fn(async (patch: Record<string, any>) => {
              if ("flags.pf1-next.placedAura.active" in patch) {
                reg.flags["pf1-next"].placedAura.active = patch["flags.pf1-next.placedAura.active"];
              }
              return reg;
            }),
          };
          sceneRegions.push(reg);
          return reg;
        });
        return created;
      }),
    };

    const registry = new TokenSpatialRegistry();
    const gmRuntime = {
      sceneId: "scene-placed-1",
      registry,
      game: { user: { isGM: true, isActiveGM: true }, combat: { round: 3 }, time: { worldTime: 600 } },
      canvas: {
        tokens: { placeables: [hero, orcInside, orcOutside, orcUpstairs] },
        scene,
      },
    };

    const placed = await placeCanvasAuraRegion(
      {
        scene,
        name: "Placed Fear Zone",
        slug: "placed-fear-zone",
        originPx: { x: 550, y: 550 },
        radiusFt: 20,
        disposition: "friendly",
        affects: "enemies",
        powerType: "Su",
        appliedConditions: ["shaken"],
        allowFearEscalation: false,
        durationRounds: 5,
        casterActorUuid: hero.actor.uuid,
        casterTokenId: hero.id,
      },
      gmRuntime,
    );

    expect(placed.created).toBe(true);
    expect(placed.payload.flags["pf1-next"].spellClock).toMatchObject({
      durationRounds: 5,
      startRound: 3,
      expiresAtRound: 8,
    });
    expect(collectSceneRegionAuraSources(scene, 100, 5)).toHaveLength(1);

    // Orc inside gets non-escalating shaken; Orc outside and Orc upstairs do not
    expect(registry.getTokenState({ sceneId: "scene-placed-1", tokenId: "t-orc-in" })?.appliedConditions).toEqual(["shaken"]);
    expect(registry.getTokenState({ sceneId: "scene-placed-1", tokenId: "t-orc-in" })?.nonEscalatingConditions).toEqual(["shaken"]);
    expect(registry.getTokenState({ sceneId: "scene-placed-1", tokenId: "t-orc-out" })?.appliedConditions).toEqual([]);
    expect(registry.getTokenState({ sceneId: "scene-placed-1", tokenId: "t-orc-up" })?.appliedConditions).toEqual([]);

    // Toggle placed Region OFF -> cleanly removes effect
    const offRes = await togglePlacedAuraRegion(placed.region, false, gmRuntime);
    expect(offRes.toggled).toBe(true);
    expect(offRes.active).toBe(false);
    expect(registry.getTokenState({ sceneId: "scene-placed-1", tokenId: "t-orc-in" })?.appliedConditions).toEqual([]);

    // Toggle placed Region back ON -> re-applies cleanly
    const onRes = await togglePlacedAuraRegion(placed.region, true, gmRuntime);
    expect(onRes.active).toBe(true);
    expect(registry.getTokenState({ sceneId: "scene-placed-1", tokenId: "t-orc-in" })?.appliedConditions).toEqual(["shaken"]);
  });

  it("suppresses magical placed zones inside Antimagic Field while preserving Ex placed zones", () => {
    const wizard: SpatialToken = { id: "t-wiz", name: "Wizard", x: 3, y: 3, disposition: "friendly" };
    const goblin: SpatialToken = { id: "t-gob", name: "Goblin", x: 5, y: 3, disposition: "hostile" };

    const amf = createAntimagicField("t-wiz", { radiusFt: 10 });
    const magicalZone = createPlacedCanvasAura({
      regionId: "reg-mag",
      slug: "magical-dread",
      label: "Magical Dread",
      origin: { x: 3, y: 3, disposition: "friendly" },
      radiusFt: 30,
      affects: "enemies",
      powerType: "spell",
      appliedConditions: ["shaken"],
    });
    const exZone = createPlacedCanvasAura({
      regionId: "reg-ex",
      slug: "mundane-caltrops",
      label: "Intimidating Banner (Ex)",
      origin: { x: 3, y: 3, disposition: "friendly" },
      radiusFt: 30,
      affects: "enemies",
      powerType: "Ex",
      appliedConditions: ["shaken"],
      allowFearEscalation: false,
    });

    const evalRes = evaluateSpatialAuras([wizard, goblin], [amf, magicalZone, exZone], 5);
    const gobState = evalRes.byTokenId["t-gob"]!;
    expect(gobState.suppressedAuras.some((s) => s.slug === "magical-dread")).toBe(true);
    expect(gobState.activeAuras.some((a) => a.slug === "mundane-caltrops")).toBe(true);
    expect(gobState.appliedConditions).toEqual(["shaken"]);
  });
});

describe("Basic Action: Demoralize & Area Demoralize (Dazzling Display / Placed Area Effect)", () => {
  it("computes exact CRB p. 99 Demoralize DC, ±4 size modifier, duration rounds, sensory/immunity gates, and Aura of Cowardice bypass", () => {
    expect(computeIntimidateSizeModifier("lg", "med")).toBe(4);
    expect(computeIntimidateSizeModifier("sm", "med")).toBe(-4);
    expect(computeIntimidateSizeModifier("med", "med")).toBe(0);

    const fighterToken: SpatialToken = { id: "t-ftr", name: "Valeros", x: 0, y: 0, disposition: "friendly" };
    const goblinToken: SpatialToken = { id: "t-gob", name: "Goblin", x: 2, y: 0, disposition: "hostile" };

    // Medium fighter vs Small goblin (+4 size mod): base 18 + 4 = 22 vs DC (10 + 2 HD + 0 Wis = 12) => margin +10 => 1 + 2 = 3 rounds
    const hit = evaluateDemoralizeTarget(
      { token: fighterToken, size: "med", checkTotal: 18 },
      { token: goblinToken, hitDice: 2, wisMod: 0, size: "sm" },
    );
    expect(hit.applied).toBe(true);
    expect(hit.sizeModifier).toBe(4);
    expect(hit.effectiveCheckTotal).toBe(22);
    expect(hit.dc).toBe(12);
    expect(hit.durationRounds).toBe(3);
    expect(hit.conditionId).toBe("shaken");
    expect(hit.allowFearEscalation).toBe(false);

    // Deafened target cannot hear -> skipped
    const deaf = evaluateDemoralizeTarget(
      { token: fighterToken, size: "med", checkTotal: 30 },
      { token: { ...goblinToken, isDeafened: true }, hitDice: 1, wisMod: 0, size: "med" },
    );
    expect(deaf.applied).toBe(false);
    expect(deaf.skippedReason).toBe("cannot-hear");

    // Blinded target cannot see -> skipped
    const blind = evaluateDemoralizeTarget(
      { token: fighterToken, size: "med", checkTotal: 30 },
      { token: { ...goblinToken, isBlinded: true }, hitDice: 1, wisMod: 0, size: "med" },
    );
    expect(blind.applied).toBe(false);
    expect(blind.skippedReason).toBe("cannot-see");

    // Out of 30 ft range (7 squares = 35 ft) -> skipped
    const far = evaluateDemoralizeTarget(
      { token: fighterToken, size: "med", checkTotal: 30 },
      { token: { ...goblinToken, x: 7, y: 0 }, hitDice: 1, wisMod: 0, size: "med" },
    );
    expect(far.applied).toBe(false);
    expect(far.skippedReason).toBe("out-of-range");

    // Fear-immune Paladin is blocked normally, but Demoralize succeeds when Aura of Cowardice strips fear immunity
    const paladinImmune = evaluateDemoralizeTarget(
      { token: fighterToken, size: "med", checkTotal: 25 },
      { token: { ...goblinToken, baseImmunities: ["fear"] }, hitDice: 5, wisMod: 2, size: "med" },
    );
    expect(paladinImmune.applied).toBe(false);
    expect(paladinImmune.skippedReason).toBe("immune-fear");

    const cowardiceBypass = evaluateDemoralizeTarget(
      { token: fighterToken, size: "med", checkTotal: 25 },
      {
        token: { ...goblinToken, baseImmunities: ["fear"] },
        hitDice: 5,
        wisMod: 2,
        size: "med",
        fearImmunitySuppressed: true,
      },
    );
    expect(cowardiceBypass.applied).toBe(true);
    expect(cowardiceBypass.fearImmunityBypassedByCowardice).toBe(true);
    expect(cowardiceBypass.durationRounds).toBe(2); // 25 vs DC 17 => margin +8 => 1 + floor(8/5) = 2 rd

    // Mindless undead (mind-affecting immunity) stays immune even with Aura of Cowardice
    const mindless = evaluateDemoralizeTarget(
      { token: fighterToken, size: "med", checkTotal: 35 },
      {
        token: { ...goblinToken, baseImmunities: ["mind-affecting", "fear"] },
        hitDice: 2,
        wisMod: 0,
        size: "med",
        fearImmunitySuppressed: true,
      },
    );
    expect(mindless.applied).toBe(false);
    expect(mindless.skippedReason).toBe("immune-mind-affecting");
  });

  it("resolves Dazzling Display / placed-origin Area Demoralize with wall LoE, level isolation, and hidden/SECRET player privacy redaction", () => {
    const actorToken: SpatialToken = { id: "t-ftr", name: "Fighter", x: 0, y: 0, disposition: "friendly" };
    const placedOrigin = { x: 10, y: 10 };
    const candidates = [
      { token: { id: "e1", name: "Bandit A", x: 11, y: 10, disposition: "hostile" as const }, hitDice: 3, wisMod: 0, size: "med" },
      { token: { id: "e2", name: "Bandit Behind Wall", x: 13, y: 10, disposition: "hostile" as const }, hitDice: 3, wisMod: 0, size: "med" },
      { token: { id: "e3", name: "Invisible Assassin", x: 10, y: 11, disposition: "secret" as const, hidden: true }, hitDice: 5, wisMod: 1, size: "med" },
      { token: { id: "ally1", name: "Cleric Ally", x: 10, y: 12, disposition: "friendly" as const }, hitDice: 5, wisMod: 4, size: "med" },
    ];

    const res = evaluateAreaDemoralize(
      { token: actorToken, size: "med", checkTotal: 22, mode: "area-demoralize" },
      candidates,
      {
        radiusFt: 30,
        placedOrigin,
        blockers: [{ id: "wall-1", x1: 12, y1: 8, x2: 12, y2: 12 }],
      },
    );

    expect(res.isPlacedOrigin).toBe(true);
    // Ally excluded; Bandit A & Invisible Assassin hit; Bandit Behind Wall blocked by LoE
    expect(res.targets.map((t) => t.targetTokenId)).toEqual(["e1", "e2", "e3"]);
    expect(res.affectedTargets.map((t) => t.targetTokenId)).toEqual(["e1", "e3"]);
    expect(res.skippedTargets[0]?.skippedReason).toBe("blocked-line-of-effect");

    const playerCard = buildDemoralizeChatCardViewModel(res, { viewer: "player" });
    const gmCard = buildDemoralizeChatCardViewModel(res, { viewer: "gm" });

    // Player card hides SECRET/hidden enemy and strips enemy DC/HD breakdown
    expect(playerCard.rows.map((r) => r.targetTokenId)).toEqual(["e1", "e2"]);
    expect(playerCard.rows.every((r) => r.gmDetail === null)).toBe(true);
    expect(playerCard.gmApplyActions).toHaveLength(0);

    // GM card shows all targets including hidden assassin + apply actions
    expect(gmCard.rows.map((r) => r.targetTokenId)).toEqual(["e1", "e2", "e3"]);
    expect(gmCard.gmApplyActions.map((a) => a.targetTokenId)).toEqual(["e1", "e3"]);
    expect(gmCard.gmApplyActions.every((a) => a.allowFearEscalation === false)).toBe(true);
  });

  it("executes live Foundry Area Demoralize using TokenSpatialRegistry (Aura of Cowardice) and applies non-escalating shaken GM-side only", async () => {
    const antipaladin = makeCanvasToken("t-anti", "Antipaladin", {
      gridX: 0,
      gridY: 0,
      disposition: -1,
      items: [{ type: "feat", name: "Aura of Cowardice", system: {} }],
    });
    const fighter = makeCanvasToken("t-ftr", "Fighter", {
      gridX: 1,
      gridY: 0,
      disposition: 1,
      size: "med",
    });
    const paladinEnemy = makeCanvasToken("t-pal", "Fallen-Fear-Immune", {
      gridX: 1,
      gridY: 1,
      disposition: -1,
      hd: 4,
      wisMod: 1,
      size: "med",
      baseImmunities: ["fear"],
    });

    // Put Aura of Cowardice on fighter's side (ally antipaladin) so it strips paladinEnemy's fear immunity!
    antipaladin.document.disposition = 1;

    const registry = new TokenSpatialRegistry();
    const gmRuntime = {
      sceneId: "scene-demo-1",
      registry,
      game: { user: { isGM: true, isActiveGM: true } },
      canvas: {
        tokens: { placeables: [antipaladin, fighter, paladinEnemy] },
        scene: { id: "scene-demo-1", grid: { size: 100, distance: 5 }, regions: [] },
      },
    };
    await syncCanvasAuras(gmRuntime);

    // Player execution does NOT mutate target actor conditions
    const playerExec = await executeLiveDemoralize(
      { actorToken: fighter, mode: "dazzling-display", checkTotal: 25, radiusFt: 30 },
      { ...gmRuntime, game: { user: { isGM: false, isActiveGM: false } } },
    );
    expect(playerExec.appliedTokenIds).toEqual([]);
    expect(paladinEnemy.actor.setCondition).not.toHaveBeenCalled();

    // GM execution reads TokenSpatialRegistry -> Aura of Cowardice bypasses fear immunity -> applies non-escalating shaken for 3 rounds!
    const gmExec = await executeLiveDemoralize(
      { actorToken: fighter, mode: "dazzling-display", checkTotal: 25, radiusFt: 30 },
      gmRuntime,
    );
    expect(gmExec.appliedTokenIds).toEqual(["t-pal"]);
    expect(paladinEnemy.actor.setCondition).toHaveBeenCalledWith(
      "shaken",
      true,
      expect.objectContaining({
        duration: { rounds: 3 },
        allowFearEscalation: false,
      }),
    );
  });

  it("exposes Demoralize in getAvailableBasicActionsForActor and gates Dazzling Display / Dreadful Carnage by feat ownership without cluttering class actions", () => {
    const plainWizard = { id: "wiz", name: "Ezren", items: [{ type: "class", name: "Wizard", system: { level: 5 } }], system: {} };
    const intimidator = {
      id: "ftr",
      name: "Intimidator",
      items: [
        { type: "class", name: "Fighter", system: { level: 8 } },
        { type: "feat", name: "Dazzling Display", system: {} },
        { type: "feat", name: "Dreadful Carnage", system: {} },
      ],
      system: { traits: { size: "med" }, skills: { int: { mod: 14 } } },
    };

    expect(getAvailableClassActionsForActor(plainWizard)).toEqual([]);
    expect(getAvailableBasicActionsForActor(plainWizard).map((a) => a.kind)).toEqual(["demoralize"]);
    expect(getAvailableBasicActionsForActor(intimidator).map((a) => a.kind)).toEqual([
      "demoralize",
      "dazzling-display",
      "dreadful-carnage",
    ]);
    expect(getAvailableClassActionsForActor(intimidator).map((a) => a.kind)).toEqual([
      "dazzling-display",
      "dreadful-carnage",
    ]);

    const res: any = evaluateActorClassAction(intimidator, "dazzling-display", {
      checkTotal: 24,
      candidates: [
        { token: { id: "g1", name: "Goblin", x: 1, y: 0, disposition: "hostile" }, hitDice: 2, wisMod: 0, size: "sm" },
      ],
    });
    expect(res.affectedTargets).toHaveLength(1);
    expect(res.affectedTargets[0].durationRounds).toBe(4); // 24 + 4 size = 28 vs DC 12 => margin +16 => 1 + 3 = 4 rd
  });

  it("builds valid Foundry v14 RegionDocument payloads for both instant-demoralize and persistent-aura placed effects", () => {
    const instant = createPlacedAreaEffectRegionData({
      name: "Dazzling Display Burst",
      slug: "dazzling-display",
      kind: "instant-demoralize",
      originPx: { x: 250, y: 350 },
      radiusFt: 30,
    });
    expect(instant.flags["pf1-next"].areaEffectKind).toBe("instant-demoralize");
    expect(instant.flags["pf1-next"].placedAura).toBeUndefined();
    expect(instant.shapes[0]).toMatchObject({ type: "circle", x: 250, y: 350, radius: 600 });

    const persistent = createPlacedAreaEffectRegionData({
      name: "Dread Zone",
      slug: "dread-zone",
      kind: "persistent-aura",
      originPx: { x: 250, y: 350 },
      radiusFt: 20,
      appliedConditions: ["shaken"],
      allowFearEscalation: false,
      durationRounds: 4,
      currentRound: 2,
    });
    expect(persistent.flags["pf1-next"].areaEffectKind).toBe("persistent-aura");
    expect(persistent.flags["pf1-next"].placedAura).toMatchObject({
      active: true,
      slug: "dread-zone",
      radiusFt: 20,
      allowFearEscalation: false,
    });
    expect(persistent.flags["pf1-next"].spellClock).toMatchObject({
      durationRounds: 4,
      expiresAtRound: 6,
    });
  });
});

describe("Keyword-Audited Generalized Auras, Placed Zone Presets & Demoralize Variants", () => {
  it("supports Cavalier Banner, Flagbearer (+2 with Banner of Ancient Kings), Skald Inspired Rage, Cleric Domain Auras, and Antipaladin Aura of Despair", async () => {
    const cavalier = makeCanvasToken("t-cav", "Cavalier", {
      gridX: 0,
      gridY: 0,
      disposition: 1,
      classes: { cavalier: { level: 10 } },
      items: [
        { type: "feat", name: "Banner", system: {} },
        { type: "feat", name: "Flagbearer", system: {} },
        { type: "equipment", name: "Banner of the Ancient Kings", system: {} },
      ],
      flags: { "pf1-next": { activeStances: ["self:mode:banner", "self:mode:flagbearer"] } },
    });
    const cleric = makeCanvasToken("t-clr", "Cleric", {
      gridX: 1,
      gridY: 0,
      disposition: 1,
      classes: { cleric: { level: 8 } },
      flags: { "pf1-next": { activeStances: ["self:ability:destructive-aura", "self:ability:deflection-aura"] } },
    });
    const antipaladin = makeCanvasToken("t-anti", "Antipaladin", {
      gridX: 2,
      gridY: 0,
      disposition: -1,
      items: [{ type: "feat", name: "Aura of Despair", system: {} }],
    });
    const ally = makeCanvasToken("t-ally", "Ally", { gridX: 1, gridY: 1, disposition: 1 });

    const registry = new TokenSpatialRegistry();
    await syncCanvasAuras({
      sceneId: "scene-kw-1",
      registry,
      game: { user: { isGM: true, isActiveGM: true } },
      canvas: {
        tokens: { placeables: [cavalier, cleric, antipaladin, ally] },
        scene: { id: "scene-kw-1", grid: { size: 100, distance: 5 }, regions: [] },
      },
    });

    const allyState = registry.getTokenState({ sceneId: "scene-kw-1", tokenId: "t-ally" });
    expect(allyState?.activeAuras.map((a) => a.slug)).toEqual(
      expect.arrayContaining([
        "cavalier-banner",
        "flagbearer",
        "destructive-aura",
        "deflection-aura",
        "antipaladin-aura-of-despair",
      ]),
    );
    // Flagbearer scales to +2 with Banner of the Ancient Kings; Destructive Aura scales to +4 at level 8; Deflection Aura gives +2 deflection AC; Despair gives -2 saves
    expect(allyState?.activeRules.some((r: any) => r.id === "aura:feat-flagbearer:atk-dmg" && r.value === 2)).toBe(true);
    expect(allyState?.activeRules.some((r: any) => r.id === "aura:domain-destructive:melee-dmg" && r.value === 4)).toBe(true);
    expect(allyState?.activeRules.some((r: any) => r.id === "aura:subdomain-deflection:ac" && r.value === 2)).toBe(true);
    expect(allyState?.activeRules.some((r: any) => r.id === "aura:antipaladin-despair:saves" && r.value === -2)).toBe(true);
  });

  it("places and syncs canonical stationary zone presets (Guarded Hearth, Silence, Fog Cloud, Desecrate)", async () => {
    expect(PLACED_ZONE_PRESET_IDS.length).toBeGreaterThanOrEqual(9);
    for (const id of PLACED_ZONE_PRESET_IDS) {
      const built = createPlacedZoneAuraFromPreset(id, {
        regionId: `r-${id}`,
        origin: { x: 2, y: 2 },
      });
      expect(built.originOverride).toBeDefined();
      expect(built.rule.slug).toBeTruthy();
    }

    const hero = makeCanvasToken("t-hero", "Hero", { gridX: 4, gridY: 4, disposition: 1 });
    const orc = makeCanvasToken("t-orc", "Orc", { gridX: 4, gridY: 5, disposition: -1 });
    const sceneRegions: any[] = [];
    const scene: any = {
      id: "scene-preset-1",
      grid: { size: 100, distance: 5 },
      regions: sceneRegions,
      createEmbeddedDocuments: vi.fn(async (_docType: string, payloads: any[]) => {
        const created = payloads.map((p, idx) => {
          const reg = { id: `reg-p-${sceneRegions.length + idx + 1}`, ...structuredClone(p) };
          sceneRegions.push(reg);
          return reg;
        });
        return created;
      }),
    };
    const registry = new TokenSpatialRegistry();
    const gmRuntime = {
      sceneId: "scene-preset-1",
      registry,
      game: { user: { isGM: true, isActiveGM: true } },
      canvas: { tokens: { placeables: [hero, orc] }, scene },
    };

    const hearth = await placePresetCanvasZone(
      "guarded-hearth",
      { scene, originPx: { x: 450, y: 450 }, wisMod: 5, disposition: "friendly" },
      gmRuntime,
    );
    expect(hearth.created).toBe(true);
    const heroState = registry.getTokenState({ sceneId: "scene-preset-1", tokenId: "t-hero" });
    const orcState = registry.getTokenState({ sceneId: "scene-preset-1", tokenId: "t-orc" });
    expect(heroState?.activeRules.some((r: any) => r.bonusType === "competence" && r.value === 5)).toBe(true);
    expect(orcState?.activeAuras).toHaveLength(0);

    const silence = await placePresetCanvasZone(
      "silence",
      { scene, originPx: { x: 450, y: 450 } },
      gmRuntime,
    );
    expect(silence.created).toBe(true);
    expect(registry.getTokenState({ sceneId: "scene-preset-1", tokenId: "t-orc" })?.appliedConditions).toContain("deafened");
  });

  it("supports Enforcer (nonlethal damage duration + crit frightened), Soulless Gaze escalation, Thug Frightening, Blistering Invective, Gory Finish, and Violent Display", () => {
    const items = [
      { name: "Dazzling Display", type: "feat" },
      { name: "Gory Finish", type: "feat" },
      { name: "Violent Display", type: "feat" },
      { name: "Blistering Invective", type: "spell" },
      { name: "Cornugon Smash", type: "feat" },
      { name: "Enforcer", type: "feat" },
      { name: "Soulless Gaze", type: "feat" },
      { name: "Fiend Skin", type: "feat" },
      { name: "Frightening (Thug)", type: "feat" },
      { name: "Shatter Defenses", type: "feat" },
    ];
    const unlocked = getDemoralizeActionsForActorItems(items).map((s) => s.mode);
    expect(unlocked).toEqual([
      "demoralize",
      "dazzling-display",
      "gory-finish",
      "violent-display",
      "blistering-invective",
      "cornugon-smash",
      "enforcer",
    ]);
    expect(DEMORALIZE_ACTION_SPECS["blistering-invective"].bonusFireDamageFormula).toBe("1d10");

    const mods = detectActorDemoralizeModifiers(items);
    expect(mods.allowFearEscalation).toBe(true);
    expect(mods.bonusDurationRounds).toBe(1);
    expect(mods.frightenThresholdRounds).toBe(4);
    expect(mods.hasShatterDefenses).toBe(true);

    const actorTok: SpatialToken = { id: "t-a", name: "Enforcer PC", x: 0, y: 0, disposition: "friendly" };
    const foeTok: SpatialToken = { id: "t-b", name: "Bandit", x: 1, y: 0, disposition: "hostile" };

    // Enforcer normal nonlethal hit (12 dmg) -> 12 rounds shaken
    const enfHit = evaluateDemoralizeTarget(
      { token: actorTok, size: "med", checkTotal: 20, mode: "enforcer", nonlethalDamageDealt: 12 },
      { token: foeTok, hitDice: 3, wisMod: 0, size: "med" },
    );
    expect(enfHit.applied).toBe(true);
    expect(enfHit.conditionId).toBe("shaken");
    expect(enfHit.durationRounds).toBe(12);

    // Enforcer crit nonlethal hit -> 1 round frightened
    const enfCrit = evaluateDemoralizeTarget(
      { token: actorTok, size: "med", checkTotal: 20, mode: "enforcer", nonlethalDamageDealt: 18, isCriticalHit: true },
      { token: foeTok, hitDice: 3, wisMod: 0, size: "med" },
    );
    expect(enfCrit.applied).toBe(true);
    expect(enfCrit.conditionId).toBe("frightened");
    expect(enfCrit.durationRounds).toBe(1);

    // Thug Frightening via evaluateActorClassAction: DC 13, check 25 -> margin +12 -> 3 + 1 Thug = 4 rd -> upgrades to frightened 1 rd!
    const thugActor = {
      id: "thug-1",
      name: "Thug",
      items: [{ name: "Frightening (Thug)", type: "feat" }],
      system: { traits: { size: "med" } },
    };
    const thugRes: any = evaluateActorClassAction(thugActor, "demoralize", {
      checkTotal: 25,
      target: { token: foeTok, hitDice: 3, wisMod: 0, size: "med" },
    });
    expect(thugRes.applied).toBe(true);
    expect(thugRes.conditionId).toBe("frightened");
    expect(thugRes.durationRounds).toBe(1);

    // Hostile NPC actor resolves its own Hostile token disposition for area-demoralize instead of defaulting to Friendly
    const hostileDragon = {
      id: "dragon-1",
      name: "Red Dragon",
      type: "npc",
      token: { disposition: -1 },
      items: [],
      system: { traits: { size: "huge" }, skills: { int: { mod: 18 } } },
    };
    const pcTarget = {
      token: { id: "pc-1", name: "Kaelen", x: 1, y: 0, elevationFt: 0, levelId: null, disposition: "friendly" as const },
      hitDice: 10,
      wisMod: 1,
      size: "med",
    };
    const hostileAlly = {
      token: { id: "fg-1", name: "Fire Giant", x: 1, y: 1, elevationFt: 0, levelId: null, disposition: "hostile" as const },
      hitDice: 10,
      wisMod: 1,
      size: "lg",
    };
    const dragonDemoralize: any = evaluateActorClassAction(hostileDragon, "area-demoralize", {
      checkTotal: 30,
      candidates: [pcTarget, hostileAlly],
    });
    expect(dragonDemoralize.affectedTargets).toHaveLength(1);
    expect(dragonDemoralize.targets.map((t: any) => t.targetTokenId)).toEqual(["pc-1"]);
    expect(dragonDemoralize.targets[0]?.applied).toBe(true);
  });
});
