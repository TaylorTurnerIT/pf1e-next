import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  PF1_NEXT_TEMPLATE_PATHS,
  cacheGmAttackSnapshot,
  cacheGmSpellSnapshot,
  captureGmAttackSnapshotOnCreate,
  clearGmSnapshotCache,
  createPF1NextTextEnricher,
  discardGmAttackSnapshot,
  extractChatActionPayload,
  findPersistedGmSpellSnapshot,
  getLocalGmSessionId,
  handlePF1NextChatAction,
  handlePF1NextSpellOrEnricherAction,
  handleSpellActionReplySocketMessage,
  handleSpellSaveSocketMessage,
  hydrateAttackCardForViewer,
  hydrateNextCardForViewer,
  migrateLegacyGmSnapshots,
  persistPrivateGmSnapshot,
  pruneUnauthorizedChatButtons,
  registerPF1NextRuntime,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/foundry-bindings";
import { resolveSpellCast } from "../../module/combat-next/spell-resolver";
import { buildAttackChatCardContext, createSequenceRng, resolveAction } from "../../module/combat-next/action-resolver";
import { buildTargetCombatProfileFromToken, extractActorDefenses } from "../../module/combat-next/target-defense-adapter";
import { resolveDamage as resolveEngineDamageDefenses } from "../../module/engine/resistance-dr";
import { resolveIncomingDamage } from "../../module/rules/elements/resistance-dr";

const ROOT = path.resolve(__dirname, "../..");

describe("PF1e-Next Foundry v14 Runtime Bindings", () => {
  it("registers templates, inline enrichers, optional Compact NPC Sheet, and chat hook cleanly", async () => {
    const loadTemplates = vi.fn(async () => undefined);
    const registerSheetCalls: unknown[][] = [];
    const DocumentSheetConfig = {
      pending: [] as unknown[],
      registerSheet: vi.fn(function (this: { pending?: unknown[] }, ...args: unknown[]) {
        if (!Array.isArray(this?.pending)) {
          throw new TypeError("DocumentSheetConfig.registerSheet must preserve receiver binding");
        }
        this.pending.push(args);
        registerSheetCalls.push(args);
      }),
    };
    const registerSheet = DocumentSheetConfig.registerSheet;
    const hooksOn = vi.fn();
    const enrichers: Array<{ id: string; pattern: RegExp; enricher: (m: RegExpMatchArray) => Promise<unknown> }> = [];

    class FakeActorSheet {}
    const FakeMixin = (Base: unknown) => Base;
    class FakeActor {}

    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Actor: FakeActor,
      CONFIG: { TextEditor: { enrichers } },
      Hooks: { on: hooksOn },
      foundry: {
        applications: {
          apps: { DocumentSheetConfig },
          api: { HandlebarsApplicationMixin: FakeMixin },
          sheets: { ActorSheet: FakeActorSheet },
          handlebars: { loadTemplates },
        },
      },
      game: {
        user: { isGM: false },
        settings: { get: () => "gm-only" },
      },
    };

    const result = registerPF1NextRuntime(runtime);

    expect(result.registered).toBe(true);
    expect(result.templateCount).toBe(PF1_NEXT_TEMPLATE_PATHS.length);
    expect(result.enricherIds).toEqual(["pf1-next-inline-enrichers"]);
    expect(result.registeredCharacterSheet).toBe(true);
    expect(result.registeredNpcSheet).toBe(true);
    expect(result.registeredChatHook).toBe(true);
    expect(loadTemplates).toHaveBeenCalledWith(PF1_NEXT_TEMPLATE_PATHS);
    expect(registerSheet).toHaveBeenCalledTimes(2);
    expect(hooksOn).toHaveBeenCalledWith("renderChatMessageHTML", expect.any(Function));
    expect(enrichers).toHaveLength(1);

    // Registered merged Character Sheet builds its view model without Foundry globals
    const charSheetCtor = registerSheet.mock.calls[0]?.[2] as new () => {
      document?: Record<string, unknown>;
      _prepareContext: () => Promise<Record<string, unknown>>;
    };
    const charSheetInstance = new charSheetCtor();
    charSheetInstance.document = {
      name: "Seelah",
      system: {
        abilities: { str: { total: 22, mod: 6 } },
        attributes: { hp: { value: 124, max: 136 }, ac: { normal: { total: 31 } } },
        details: { level: { value: 12 }, alignment: "LG" },
      },
    };
    const preparedCharCtx = await charSheetInstance._prepareContext();
    expect(preparedCharCtx.name).toBe("Seelah");
    expect((preparedCharCtx.hp as { current: number }).current).toBe(124);
    expect((preparedCharCtx.defenses as { ac: number }).ac).toBe(31);

    // Enricher hides DC for player in gm-only privacy mode
    const match = "@Check[will;dc=21;traits=illusion]".match(/@(Check|Damage|Effect|Template)\[([^\]]+)\](?:\{([^}]*)\})?/);
    expect(match).not.toBeNull();
    const rendered = await enrichers[0]!.enricher(match!);
    expect(typeof rendered).toBe("string");
    expect(String(rendered)).not.toContain("DC 21");
  });

  it("reveals DC in enrichers for GMs and handles chat damage & condition actions cleanly", async () => {
    const gmEnricher = createPF1NextTextEnricher(() => false);
    const match = "@Check[will;dc=21]".match(/@(Check|Damage|Effect|Template)\[([^\]]+)\](?:\{([^}]*)\})?/);
    const rendered = await gmEnricher.enricher(match!);
    expect(String(rendered)).toContain("DC 21");

    const applyDamage = vi.fn(async () => undefined);
    const createEmbeddedDocuments = vi.fn(async (_type: string, docs: unknown[]) => docs);
    const actor = { id: "npc-1", name: "Ogre", isOwner: true, applyDamage, createEmbeddedDocuments };
    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      canvas: {
        tokens: {
          get: (id: string) => (id === "tok-1" ? { actor } : undefined),
          controlled: [],
        },
      },
    };

    const dmgPayload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-1",
      value: "34",
      ratio: "0.5",
    });
    expect(dmgPayload).not.toBeNull();
    const dmgOutcome = await handlePF1NextChatAction(dmgPayload!, runtime);
    expect(dmgOutcome).toEqual({ applied: true, count: 1 });
    expect(applyDamage).toHaveBeenCalledWith(17);

    const condPayload = extractChatActionPayload({
      action: "applyConditionNext",
      targetId: "tok-1",
      conditionId: "shaken",
      duration: "3 rounds",
    });
    expect(condPayload).not.toBeNull();
    const condOutcome = await handlePF1NextChatAction(condPayload!, runtime);
    expect(condOutcome).toEqual({ applied: true, count: 1 });
    expect(createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("never double-halves ½ damage buttons across attack-next-card.hbs, damage-next-card.hbs, and handlePF1NextChatAction", async () => {
    const attackCardHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/attack-next-card.hbs"), "utf8");
    const damageCardHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/damage-next-card.hbs"), "utf8");

    // Templates must emit full damage (`finalDamage` / `grandTotal`) with `data-ratio="0.5"`, NEVER pre-halved `halfDamage`
    expect(attackCardHbs).not.toContain('data-value="{{this.halfDamage}}"');
    expect(attackCardHbs).not.toContain('data-value="{{grandHalfDamage}}"');
    expect(attackCardHbs).toContain('data-value="{{this.finalDamage}}"');
    expect(attackCardHbs).toContain('data-ratio="0.5"');
    expect(attackCardHbs).not.toContain("{{{tacticalBanner");
    expect(damageCardHbs).toContain('data-value="{{grandTotal}}"');
    expect(damageCardHbs).toContain('data-ratio="0.5"');
    expect(damageCardHbs).not.toContain("{{{");

    // Resolve an actual hit dealing 34 damage and verify ½ button applies exact 17 (NOT 8)
    const resolution = resolveAction({
      actionName: "Longsword +2",
      attackerName: "Seelah",
      attackKind: "melee",
      baseAttackBonus: 18,
      critThreatMin: 19,
      critMultiplier: 2,
      damageInstances: [{ fixedAmount: 34, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-ogre", name: "Ogre", ac: 15, touchAc: 10, flatFootedAc: 14 },
      rng: createSequenceRng([15]),
    });
    const ctx = buildAttackChatCardContext(resolution, {
      isGM: true,
      targetTokenUuid: "Scene.s1.Token.tok-ogre",
    });
    expect(ctx.attacks[0]?.finalDamage).toBe(34);
    expect(ctx.attacks[0]?.canApply).toBe(true);

    const applyDamage = vi.fn(async () => true);
    const ogre = { id: "ogre-1", name: "Ogre", isOwner: true, applyDamage };
    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      fromUuidSync: (u: string) => (u === "Scene.s1.Token.tok-ogre" ? { id: "tok-ogre", actor: ogre } : null),
      canvas: {
        tokens: {
          get: (id: string) => (id === "tok-ogre" ? { id: "tok-ogre", actor: ogre } : undefined),
          controlled: [],
        },
      },
    };

    // Simulate clicking the ½ button with rendered template dataset values
    const halfPayload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: ctx.targetTokenId ?? undefined,
      targetUuid: ctx.targetTokenUuid ?? undefined,
      value: String(ctx.attacks[0]!.finalDamage),
      ratio: "0.5",
    });
    const halfOutcome = await handlePF1NextChatAction(halfPayload!, runtime);
    expect(halfOutcome).toEqual({ applied: true, count: 1 });
    expect(applyDamage).toHaveBeenCalledWith(17);

    // Odd damage (15) floors cleanly to 7 on ½, never 3
    applyDamage.mockClear();
    const oddHalf = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-ogre",
      value: "15",
      ratio: "0.5",
    });
    await handlePF1NextChatAction(oddHalf!, runtime);
    expect(applyDamage).toHaveBeenCalledWith(7);
  });

  it("aborts safely on stale explicit target instead of damaging controlled PC tokens", async () => {
    const pcApplyDamage = vi.fn(async () => true);
    const warn = vi.fn();
    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      canvas: {
        tokens: {
          get: () => undefined,
          controlled: [{ id: "tok-pc", actor: { id: "pc-1", name: "Seelah", isOwner: true, applyDamage: pcApplyDamage } }],
        },
      },
      ui: { notifications: { warn } },
    };

    const payload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-deleted-goblin",
      value: "22",
      ratio: "1",
    });
    const outcome = await handlePF1NextChatAction(payload!, runtime);
    expect(outcome).toEqual({ applied: false, count: 0, staleTarget: true });
    expect(pcApplyDamage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no longer on the active scene"));
  });

  it("prefers targeted tokens, deduplicates linked actors, preserves synthetic unlinked tokens, and checks ownership & refusal", async () => {
    const linkedApply = vi.fn(async () => true);
    const linkedActor = { id: "hero-1", name: "Valeros", isToken: false, isOwner: true, applyDamage: linkedApply };

    const gob1Apply = vi.fn(async () => true);
    const gob2Apply = vi.fn(async () => false); // Refused / cancelled dialog
    const unownedApply = vi.fn(async () => true);

    const gob1Actor = { id: "gob-proto", name: "Goblin A", isToken: true, token: { id: "t-gob-1" }, isOwner: true, applyDamage: gob1Apply };
    const gob2Actor = { id: "gob-proto", name: "Goblin B", isToken: true, token: { id: "t-gob-2" }, isOwner: true, applyDamage: gob2Apply };
    const unownedActor = { id: "boss-1", name: "Dragon", isToken: false, isOwner: false, applyDamage: unownedApply };
    const controlledPcApply = vi.fn(async () => true);

    const warn = vi.fn();
    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: {
          isGM: false,
          targets: new Set([
            { id: "t-hero-a", actor: linkedActor },
            { id: "t-hero-b", actor: linkedActor }, // Duplicate linked token — must dedupe!
            { id: "t-gob-1", actor: gob1Actor },
            { id: "t-gob-2", actor: gob2Actor }, // Distinct synthetic unlinked token — must NOT dedupe!
            { id: "t-boss", actor: unownedActor }, // Unauthorized — must skip!
          ]),
        },
      },
      canvas: {
        tokens: {
          controlled: [{ id: "t-pc", actor: { id: "pc-2", name: "Kyra", isOwner: true, applyDamage: controlledPcApply } }],
        },
      },
      ui: { notifications: { warn } },
    };

    const instances = [{ amount: 14, types: ["fire"], category: "energy" }];
    const payload = extractChatActionPayload({
      action: "applyDamageNext",
      value: "14",
      ratio: "1",
      damageInstances: JSON.stringify(instances),
    });
    const outcome = await handlePF1NextChatAction(payload!, runtime);

    // Linked hero (1) + Goblin A (1) applied; Goblin B refused (0); Dragon unauthorized (0); Controlled PC untouched!
    expect(outcome.applied).toBe(true);
    expect(outcome.count).toBe(2);
    expect(outcome.unauthorizedCount).toBe(1);
    expect(linkedApply).toHaveBeenCalledTimes(1);
    expect(linkedApply).toHaveBeenCalledWith(14, { ratio: 1, damageInstances: instances, resolveDefenses: true });
    expect(gob1Apply).toHaveBeenCalledTimes(1);
    expect(gob2Apply).toHaveBeenCalledTimes(1);
    expect(unownedApply).not.toHaveBeenCalled();
    expect(controlledPcApply).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Dragon"));
  });

  it("prefers native setCondition / toggleStatusEffect before buff fallback", async () => {
    const setCondition = vi.fn(async () => true);
    const toggleStatusEffect = vi.fn(async () => true);
    const createEmbedded = vi.fn(async () => []);

    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: {
          targets: new Set([
            { id: "t1", actor: { id: "a1", name: "Knight", isOwner: true, setCondition, createEmbeddedDocuments: createEmbedded } },
            { id: "t2", actor: { id: "a2", name: "Rogue", isOwner: true, toggleStatusEffect, createEmbeddedDocuments: createEmbedded } },
          ]),
        },
      },
    };

    const payload = extractChatActionPayload({
      action: "applyConditionNext",
      conditionId: "prone",
    });
    const outcome = await handlePF1NextChatAction(payload!, runtime);
    expect(outcome).toEqual({ applied: true, count: 2 });
    expect(setCondition).toHaveBeenCalledWith("prone", true, { pf1: { escalate: true } });
    expect(toggleStatusEffect).toHaveBeenCalledWith("prone", { active: true });
    expect(createEmbedded).not.toHaveBeenCalled();
  });

  it("enforces per-viewer GM privacy hydration on player and GM attack chat cards", async () => {
    const resolution = resolveAction({
      actionName: "Longsword +2",
      attackerName: "Seelah",
      attackKind: "melee",
      baseAttackBonus: 18,
      critThreatMin: 19,
      critMultiplier: 2,
      gmPrivacyMode: true,
      damageInstances: [{ fixedAmount: 20, damageType: "slashing", category: "weapon-base" }],
      target: {
        tokenId: "tok-lich",
        name: "<b>Lich</b>",
        ac: 26,
        touchAc: 15,
        flatFootedAc: 24,
        defense: { dr: [{ value: 15, bypassLogic: "and", bypassTraits: ["bludgeoning", "magic"] }] },
      },
      rng: createSequenceRng([14]),
    });

    const flags = {
      "pf1-next": {
        type: "strike-attack",
        resolution,
        targetTokenUuid: "Scene.s1.Token.tok-lich",
        tacticalBanner: { severity: "warning", message: "Out of reach of <b>Lich</b>" },
        tacticalTags: ["Flanking +2", "Cover (+4 AC)", "Concealment (20%)"],
      },
    };

    // Player context redacts AC, DR, Apply buttons, AND cover/concealment tags
    const playerCtx = buildAttackChatCardContext(resolution, {
      isGM: false,
      targetTokenUuid: "Scene.s1.Token.tok-lich",
      tacticalBanner: { severity: "warning", message: "Out of reach of <b>Lich</b>" },
      tacticalTags: ["Flanking +2", "Cover (+4 AC)", "Concealment (20%)"],
    });
    expect(playerCtx.gmPrivacyMode).toBe(true);
    expect(playerCtx.showDefenseDetails).toBe(false);
    expect(playerCtx.tacticalTags).toEqual(["Flanking +2"]);

    // GM client dynamically hydrates full math + Apply buttons via renderTemplate
    const captured: { context: Record<string, unknown> | null } = { context: null };
    const mockCardEl = { outerHTML: '<article class="pf1-next-card">player-html</article>' };
    const htmlRoot = { querySelector: (sel: string) => (sel === ".pf1-next-card" ? mockCardEl : null) };

    const hydrated = await hydrateAttackCardForViewer(
      { flags },
      htmlRoot,
      {
        systemId: "pf1-next",
        game: { user: { isGM: true } },
        foundry: {
          applications: {
            handlebars: {
              renderTemplate: async (_tpl, data) => {
                captured.context = data;
                return `<article class="pf1-next-card" data-gm="true">${String(data.showDefenseDetails)}</article>`;
              },
            },
          },
        },
      },
    );

    expect(hydrated).toBe(true);
    expect(captured.context?.isGM).toBe(true);
    expect(captured.context?.showDefenseDetails).toBe(true);
    expect(captured.context?.tacticalTags).toEqual(["Flanking +2", "Cover (+4 AC)", "Concealment (20%)"]);
    expect(mockCardEl.outerHTML).toContain('data-gm="true"');
  });

  it("enforces strict UUID target isolation, post-mitigation HP toasts, immune setCondition {}, and zero-secret GM replay hydration", async () => {
    const { extractActorDefenses, buildTargetCombatProfileFromToken } = await import(
      "../../module/combat-next/target-defense-adapter"
    );
    const { pruneUnauthorizedChatButtons } = await import("../../module/ux-next/foundry-bindings");

    // 1. Live PF1 v12/v14 DataModel defense parsing (Array dr/eres with Set types, Trait objects with total/standard/custom)
    const liveDemonActor = {
      id: "demon-1",
      name: "Babau",
      system: {
        details: { alignment: "ce" },
        attributes: {
          ac: { normal: { total: 19 }, touch: { total: 11 }, flatFooted: { total: 18 } },
          cmd: { total: 21, flatFootedTotal: 20 },
          conditions: {},
        },
        traits: {
          dr: [{ amount: 10, types: new Set(["coldIron", "good"]), operator: false }],
          eres: [{ amount: 10, types: new Set(["fire", "acid"]) }],
          di: { total: new Set(["electricity", "poison"]), standard: new Set(["electricity"]), custom: new Set(["poison"]) },
          dv: { total: new Set(["cold"]), standard: new Set(["cold"]), custom: new Set() },
          ci: { total: new Set(["paralysis"]), standard: new Set(["paralysis"]), custom: new Set() },
          creatureTypes: { total: new Set(["outsider"]) },
          creatureSubtypes: { total: new Set(["demon", "evil"]) },
        },
      },
    };
    const defenses = extractActorDefenses(liveDemonActor);
    // PF1 DamageResistanceModel: operator === false means AND ("DR 10/coldIron and good"), operator === true means OR
    expect(defenses.dr).toEqual([
      expect.objectContaining({ value: 10, bypassLogic: "and", bypassTraits: ["coldIron", "good"] }),
    ]);
    expect(defenses.energyResistance).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ energyType: "fire", value: 10 }),
        expect.objectContaining({ energyType: "acid", value: 10 }),
      ]),
    );
    expect(defenses.energyImmunity).toContain("electricity");
    expect(defenses.energyVulnerability).toContain("cold");

    const demonProfile = buildTargetCombatProfileFromToken({
      id: "tok-demon",
      name: "Babau",
      document: { uuid: "Scene.s1.Token.tok-demon" },
      actor: liveDemonActor,
    });
    expect(demonProfile?.isEvil).toBe(true);
    expect(demonProfile?.defense?.dr?.[0]?.value).toBe(10);
    expect(demonProfile?.defense?.energyResistance?.length).toBe(2);

    // 2. Strict UUID isolation: stale targetUuid MUST abort even if short targetId matches another token on canvas!
    const wrongApply = vi.fn(async () => true);
    const warn = vi.fn();
    const info = vi.fn();
    const stalePayload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-shared-id",
      targetUuid: "Scene.oldScene.Token.tok-shared-id",
      value: "18",
      ratio: "1",
    });
    const staleOutcome = await handlePF1NextChatAction(stalePayload!, {
      systemId: "pf1-next",
      fromUuidSync: () => null,
      canvas: {
        tokens: {
          get: (id: string) =>
            id === "tok-shared-id"
              ? { id: "tok-shared-id", document: { uuid: "Scene.newScene.Token.tok-shared-id" }, actor: { id: "wrong", name: "Innocent", isOwner: true, applyDamage: wrongApply } }
              : undefined,
          placeables: [],
          controlled: [],
        },
      },
      ui: { notifications: { warn, info } },
    });
    expect(staleOutcome).toEqual({ applied: false, count: 0, staleTarget: true });
    expect(wrongApply).not.toHaveBeenCalled();

    // 3. Typed damage toast reports ACTUAL post-mitigation HP delta (10 slashing vs DR 5 -> "Applied 5 damage (10 raw)")
    info.mockClear();
    warn.mockClear();
    const drTarget: any = {
      id: "t-dr",
      name: "Skeleton",
      isOwner: true,
      system: { attributes: { hp: { value: 20, temp: 0 } } },
      applyDamage: vi.fn(async (amt: number, callerOpts?: Record<string, unknown>) => {
        // Mirror live ActorPF#applyDamage shallow-copy + callerOptions writeback!
        const options: Record<string, unknown> = { ...callerOpts, value: amt };
        const breakdown = { totalDamage: 5 };
        options.defenseBreakdown = breakdown;
        if (callerOpts && typeof callerOpts === "object") {
          callerOpts.defenseBreakdown = breakdown;
          callerOpts._defensesResolved = true;
        }
        drTarget.system.attributes.hp.value = 15;
        return true;
      }),
    };
    const typedPayload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-skel",
      value: "10",
      ratio: "1",
      damageInstances: JSON.stringify([{ amount: 10, damageType: "slashing", traits: [] }]),
    });
    const typedRes = await handlePF1NextChatAction(typedPayload!, {
      systemId: "pf1-next",
      canvas: { tokens: { get: () => ({ id: "tok-skel", actor: drTarget }), controlled: [] } },
      ui: { notifications: { warn, info } },
    });
    expect(typedRes.applied).toBe(true);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("Applied 5 damage (10 raw)"));

    // 4. Mitigated-to-0 (20 fire halved -> 10 minus ER 10 = 0 HP): returns mitigatedZeroCount, NEVER reports failure/refusal!
    info.mockClear();
    warn.mockClear();
    const erTarget: any = {
      id: "t-er",
      name: "Tiefling",
      isOwner: true,
      system: { attributes: { hp: { value: 20, temp: 0 } } },
      applyDamage: vi.fn(async (amt: number, callerOpts?: Record<string, unknown>) => {
        const options: Record<string, unknown> = { ...callerOpts, value: amt };
        const breakdown = { totalDamage: 0 };
        options.defenseBreakdown = breakdown;
        if (callerOpts && typeof callerOpts === "object") {
          callerOpts.defenseBreakdown = breakdown;
          callerOpts._defensesResolved = true;
        }
        return false;
      }),
    };
    const zeroPayload = extractChatActionPayload({
      action: "applyDamageNext",
      targetId: "tok-tief",
      value: "20",
      ratio: "0.5",
      damageInstances: JSON.stringify([{ amount: 20, damageType: "fire", traits: [] }]),
    });
    const zeroRes = await handlePF1NextChatAction(zeroPayload!, {
      systemId: "pf1-next",
      canvas: { tokens: { get: () => ({ id: "tok-tief", actor: erTarget }), controlled: [] } },
      ui: { notifications: { warn, info } },
    });
    expect(zeroRes.applied).toBe(false);
    expect(zeroRes.mitigatedZeroCount).toBe(1);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("0 damage applied to Tiefling (mitigated by defenses)"));
    expect(warn).not.toHaveBeenCalled();

    // 5. Immune `setCondition` returning `{}` reports immuneOrSkippedCount and NEVER claims condition applied!
    info.mockClear();
    warn.mockClear();
    const immuneTarget = {
      id: "t-imm",
      name: "Golem",
      isOwner: true,
      setCondition: vi.fn(async () => ({})),
    };
    const condPayload = extractChatActionPayload({
      action: "applyConditionNext",
      targetId: "tok-golem",
      conditionId: "shaken",
      duration: "2 rounds",
    });
    const condRes = await handlePF1NextChatAction(condPayload!, {
      systemId: "pf1-next",
      canvas: { tokens: { get: () => ({ id: "tok-golem", actor: immuneTarget }), controlled: [] } },
      ui: { notifications: { warn, info } },
    });
    expect(condRes.applied).toBe(false);
    expect(condRes.immuneOrSkippedCount).toBe(1);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("immune or already affected"));

    // 6. GM-side deterministic replay from public `gmReplay` (ZERO secrets in flags) + player button pruning!
    const publicOnlyFlags = {
      "pf1-next": {
        type: "strike-attack",
        gmPrivacyMode: true,
        targetTokenId: "tok-demon",
        targetTokenUuid: "Scene.s1.Token.tok-demon",
        tacticalTags: ["Flanking +2", "Cover (+4 AC)"],
        gmReplay: {
          actionInput: {
            actionName: "Longsword +1",
            attackerName: "Seelah",
            attackKind: "melee",
            baseAttackBonus: 12,
            critThreatMin: 19,
            critMultiplier: 2,
            gmPrivacyMode: true,
            damageInstances: [{ fixedAmount: 15, damageType: "slashing", category: "weapon-base", traits: ["magic"] }],
          },
          recordedDice: [15],
          targetOverrides: { cover: "cover" },
          hadTarget: true,
        },
      },
    };
    // Verify flags contain ZERO secret AC or DR values!
    const serializedFlags = JSON.stringify(publicOnlyFlags);
    expect(serializedFlags).not.toContain("targetDefenseValue");
    expect(serializedFlags).not.toContain("cold-iron");

    const gmCapture: { ctx: Record<string, unknown> | null } = { ctx: null };
    const gmCard = { outerHTML: '<article class="pf1-next-card">redacted</article>' };
    const gmHydrated = await hydrateAttackCardForViewer(
      { flags: publicOnlyFlags },
      { querySelector: (s: string) => (s === ".pf1-next-card" ? gmCard : null) },
      {
        systemId: "pf1-next",
        game: { user: { isGM: true } },
        fromUuidSync: (u: string) =>
          u === "Scene.s1.Token.tok-demon"
            ? { id: "tok-demon", name: "Babau", document: { uuid: u }, actor: liveDemonActor }
            : null,
        foundry: {
          applications: {
            handlebars: {
              renderTemplate: async (_tpl, ctx) => {
                gmCapture.ctx = ctx;
                return "<article>gm-replayed</article>";
              },
            },
          },
        },
      },
    );
    expect(gmHydrated).toBe(true);
    expect(gmCapture.ctx?.showDefenseDetails).toBe(true);
    // Babau AC 19 + Cover 4 = 23; attack rolled 15 + 12 = 27 -> HIT! DR 10/cold-iron or good reduces 15 magic slashing -> 5!
    expect((gmCapture.ctx?.attacks as Array<Record<string, unknown>>)?.[0]?.finalDamage).toBe(5);

    // Non-GM player viewer skips redundant renderTemplate on already-redacted card AND prunes unowned target buttons!
    const renderSpy = vi.fn(async () => "<article>should-not-run</article>");
    const unownedBtn = {
      dataset: { action: "applyDamageNext", targetUuid: "Scene.s1.Token.tok-demon" },
      hidden: false,
      disabled: false,
      setAttribute: vi.fn(),
    };
    const playerHtmlRoot = {
      querySelector: () => ({ outerHTML: "<article>redacted</article>" }),
      querySelectorAll: (sel: string) => (sel.includes("applyDamageNext") ? [unownedBtn] : []),
    };
    const playerHydrated = await hydrateAttackCardForViewer(
      { flags: publicOnlyFlags },
      playerHtmlRoot,
      {
        systemId: "pf1-next",
        game: { user: { isGM: false } },
        foundry: { applications: { handlebars: { renderTemplate: renderSpy } } },
      },
    );
    expect(playerHydrated).toBe(false);
    expect(renderSpy).not.toHaveBeenCalled();

    const pruned = pruneUnauthorizedChatButtons(
      playerHtmlRoot,
      { flags: publicOnlyFlags },
      {
        systemId: "pf1-next",
        game: { user: { isGM: false } },
        fromUuidSync: (u: string) =>
          u === "Scene.s1.Token.tok-demon"
            ? { id: "tok-demon", actor: { ...liveDemonActor, isOwner: false } }
            : null,
      },
    );
    expect(pruned).toBe(1);
    expect(unownedBtn.hidden).toBe(true);
    expect(unownedBtn.disabled).toBe(true);
  });

  it("enforces Round-3 GM snapshot immutability, same-target half-damage pre-DR, Applied state & repeat confirm, Clustered Shots, electric normalization, and player-owned Apply", async () => {
    clearGmSnapshotCache();
    const warn = vi.fn();
    const info = vi.fn();

    // 1. Live PF1 "electric" -> "electricity" normalization + swarm subtype + "neutral good" non-evil + inactive defense filtering
    const swarmElemActor = {
      id: "sw-1",
      name: "Lightning Swarm",
      system: {
        details: { alignment: "neutral good" },
        attributes: {
          ac: { normal: { total: 16 }, touch: { total: 14 }, flatFooted: { total: 14 } },
          cmd: { total: 18, flatFootedTotal: 16 },
        },
        traits: {
          creatureTypes: { total: new Set(["vermin"]) },
          creatureSubtypes: { total: new Set(["swarm"]) },
          eres: [{ amount: 10, types: ["electric"] }],
          di: { standard: new Set(["electric"]) },
        },
      },
      items: [
        { type: "feat", name: "Uncanny Dodge", system: { disabled: true } },
        { type: "equipment", name: "Heavy Fortification Breastplate", system: { equipped: false } },
      ],
    };
    const swarmProfile = buildTargetCombatProfileFromToken({ id: "tok-sw", name: "Lightning Swarm", actor: swarmElemActor });
    expect(swarmProfile?.isEvil).toBe(false);
    expect(swarmProfile?.hasUncannyDodge).toBe(false);
    expect(swarmProfile?.fortificationPercent).toBeUndefined();
    expect(swarmProfile?.defense?.immunePrecision).toBe(true);
    expect(swarmProfile?.defense?.energyResistance?.[0]?.energyType).toBe("electricity");
    expect(swarmProfile?.defense?.energyImmunity).toContain("electricity");
    const electricMit = resolveIncomingDamage(
      {
        dr: [],
        energyResistance: new Map([["electric", 10]]),
        damageImmunities: new Set(),
        conditionImmunities: new Set(),
        vulnerabilities: new Set(),
        hardness: 0,
      },
      [{ damageType: "electric", amount: 12 }],
    );
    expect(electricMit.totalDamage).toBe(2);

    // 2. GM snapshot immutability across target AC/condition changes, cache clear (reload), and token deletion!
    const mutableTargetActor: any = {
      id: "bandit-1",
      name: "Bandit",
      isOwner: false,
      system: {
        details: { alignment: "ce" },
        attributes: {
          ac: { normal: { total: 18 }, touch: { total: 14 }, flatFooted: { total: 14 } },
          cmd: { total: 18, flatFootedTotal: 14 },
          conditions: { flatFooted: true },
        },
      },
    };
    const mutableToken: any = {
      id: "tok-bandit",
      name: "Bandit",
      document: { uuid: "Scene.s1.Token.tok-bandit" },
      actor: mutableTargetActor,
    };
    const storedMessages: Array<Record<string, any>> = [];
    const gmChatCreate = vi.fn(async (data: Record<string, any>) => {
      const created = { id: `msg-snap-${storedMessages.length + 1}`, ...data };
      storedMessages.push(created);
      return created;
    });
    const replayFlags = {
      "pf1-next": {
        type: "strike-attack",
        gmPrivacyMode: true,
        targetTokenId: "tok-bandit",
        targetTokenUuid: "Scene.s1.Token.tok-bandit",
        tacticalTags: [],
        gmReplay: {
          actionInput: {
            actionName: "Longsword",
            attackerName: "Valeros",
            attackKind: "melee",
            baseAttackBonus: 5,
            critThreatMin: 19,
            critMultiplier: 2,
            gmPrivacyMode: true,
            damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
          },
          recordedDice: [11],
          targetOverrides: {},
          hadTarget: true,
        },
      },
    };

    const gmCaptureBox: { ctx: Record<string, any> | null } = { ctx: null };
    let gmClientStore: Record<string, any> = {};
    const gmSettingsSet = vi.fn(async (_ns: string, key: string, val: unknown) => {
      if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
    });
    const makeGmRuntime = (tokenPresent: boolean): FoundryRuntimeAdapter => ({
      systemId: "pf1-next",
      game: {
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: Object.assign(storedMessages, { contents: storedMessages }),
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: gmSettingsSet,
        },
      },
      ChatMessage: { create: gmChatCreate, getWhisperRecipients: () => [{ id: "gm-1" }] },
      fromUuidSync: (u: string) => (tokenPresent && u === "Scene.s1.Token.tok-bandit" ? mutableToken : null),
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: async (_tpl, ctx) => {
              gmCaptureBox.ctx = ctx;
              return "<article class=\"pf1-next-card\">gm</article>";
            },
          },
        },
      },
    });

    // Attack time: Bandit is flat-footed (AC 14). Roll 11 + 5 = 16 -> HIT!
    // Authoritative create-hook capture persists strictly in GM client store (ZERO whispered ChatMessages)!
    const captured = await captureGmAttackSnapshotOnCreate(
      { id: "msg-atk-1", author: { id: "player-1" }, flags: replayFlags },
      makeGmRuntime(true),
    );
    expect(captured).toBe(true);
    const h1 = await hydrateAttackCardForViewer(
      { id: "msg-atk-1", flags: replayFlags },
      { querySelector: () => ({ outerHTML: "<article class=\"pf1-next-card\">orig</article>" }) },
      makeGmRuntime(true),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(h1).toBe(true);
    expect(gmCaptureBox.ctx?.attacks?.[0]?.statusKey).toBe("hit");
    expect(gmChatCreate).not.toHaveBeenCalled();
    expect(gmSettingsSet).toHaveBeenCalledTimes(1);
    expect(gmClientStore["msg-atk-1"]).toBeDefined();

    // Next round: Flat-footed expires (AC 18 -> 16 would miss!) AND token deleted AND page reloaded (clearGmSnapshotCache)!
    mutableTargetActor.system.attributes.conditions.flatFooted = false;
    clearGmSnapshotCache();
    gmCaptureBox.ctx = null;
    const h2 = await hydrateAttackCardForViewer(
      { id: "msg-atk-1", flags: replayFlags },
      { querySelector: () => ({ outerHTML: "<article class=\"pf1-next-card\">orig</article>" }) },
      makeGmRuntime(false),
    );
    expect(h2).toBe(true);
    expect((gmCaptureBox.ctx as Record<string, any> | null)?.attacks?.[0]?.statusKey).toBe("hit");

    // If explicit target token was deleted BEFORE any snapshot was captured, preserve persisted card instead of turning it untargeted!
    clearGmSnapshotCache();
    const hDeleted = await hydrateAttackCardForViewer(
      { id: "msg-never-snapshotted", flags: replayFlags },
      { querySelector: () => ({ outerHTML: "<article class=\"pf1-next-card\">orig</article>" }), querySelectorAll: () => [] },
      makeGmRuntime(false),
    );
    expect(hDeleted).toBe(false);

    // 3. Same-target ½ button MUST send raw typedInstances (so 20 fire halved -> 10 vs ER 10 -> 0, NOT 5!)
    //    AND Applied ✓ visual state + DialogV2.confirm repeat-click protection!
    const hooksMap = new Map<string, (...args: unknown[]) => unknown>();
    const fireTargetActor: any = {
      id: "tief-1",
      name: "Tiefling",
      isOwner: true,
      system: { attributes: { hp: { value: 30, temp: 0 } } },
      applyDamage: vi.fn(async (_amt: number, callerOpts?: Record<string, unknown>) => {
        // Mirror live ActorPF#applyDamage: apply ratio BEFORE DR/ER on typed damageInstances, then write breakdown back to callerOpts!
        const ratio = typeof callerOpts?.ratio === "number" ? callerOpts.ratio : 1;
        const rawInsts = (callerOpts?.damageInstances as Array<{ amount: number; damageType: string }>) ?? [];
        const scaledInsts = ratio === 1
          ? rawInsts
          : rawInsts.map((inst) => ({ ...inst, amount: Math.floor(inst.amount * ratio) }));
        const resolved = resolveIncomingDamage(
          {
            dr: [],
            energyResistance: new Map([["fire", 10]]),
            damageImmunities: new Set(),
            conditionImmunities: new Set(),
            vulnerabilities: new Set(),
            hardness: 0,
          },
          scaledInsts,
        );
        if (callerOpts) {
          callerOpts.defenseBreakdown = resolved;
          callerOpts._defensesResolved = true;
        }
        if (resolved.totalDamage > 0) {
          fireTargetActor.system.attributes.hp.value -= resolved.totalDamage;
          return true;
        }
        return false;
      }),
    };
    const confirmMock = vi.fn(async () => false);
    const fakeClasses = new Set<string>();
    const makeBtn = (dataset: Record<string, string>, textContent: string) => ({
      dataset: { ...dataset },
      disabled: false,
      textContent,
      classList: {
        add: (c: string) => fakeClasses.add(c),
        contains: (c: string) => fakeClasses.has(c),
      },
      closest: function (sel: string) {
        return sel.includes("data-action") ? this : null;
      },
    });
    const halfBtn = makeBtn(
      { action: "applyDamageNext", targetId: "tok-tief", value: "10", ratio: "0.5", attackIndex: "0" },
      "½",
    );
    const fullBtn = makeBtn(
      { action: "applyDamageNext", targetId: "tok-tief", value: "25", ratio: "1", clustered: "true" },
      "Apply",
    );
    let clickListener: ((ev: unknown) => void) | null = null;
    const htmlContainer = {
      addEventListener: (_type: string, fn: (ev: unknown) => void) => {
        clickListener = fn;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const flushAsync = () => new Promise((r) => setTimeout(r, 5));
    registerPF1NextRuntime({
      systemId: "pf1-next",
      Hooks: { on: (name, fn) => hooksMap.set(name, fn) },
      game: { user: { isGM: true } },
      canvas: { tokens: { get: (id) => (id === "tok-tief" ? { id: "tok-tief", actor: fireTargetActor } : undefined), controlled: [] } },
      ui: { notifications: { warn, info } },
      foundry: { applications: { api: { DialogV2: { confirm: confirmMock } } } },
    });
    const renderHook = hooksMap.get("renderChatMessageHTML");
    expect(renderHook).toBeDefined();
    cacheGmAttackSnapshot("msg-fire", {} as never, []);
    cacheGmAttackSnapshot("msg-clustered", {} as never, []);
    renderHook!(
      {
        id: "msg-fire",
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false,
            authoringGmSessionId: getLocalGmSessionId(),
            resolution: {},
            targetTokenId: "tok-tief",
            rawDamageInstancesByAttack: {
              "0": [{ label: "Fire Blade", damageType: "fire", amount: 20, traits: [] }],
              clustered: [{ label: "Clustered Fire", damageType: "fire", amount: 25, traits: [] }],
            },
          },
        },
      },
      htmlContainer,
    );

    // Click ½ on same target -> sends raw 20 fire with ratio 0.5 (ActorPF halves to 10 BEFORE ER 10 -> 0 damage mitigated, NOT 5!)
    info.mockClear();
    warn.mockClear();
    clickListener!({ target: halfBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await flushAsync();
    expect(fireTargetActor.applyDamage).toHaveBeenCalledTimes(1);
    const passedOpts = fireTargetActor.applyDamage.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(passedOpts.ratio).toBe(0.5);
    expect((passedOpts.damageInstances as Array<{ amount: number }>)?.[0]?.amount).toBe(20);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("0 damage applied to Tiefling (mitigated by defenses)"));
    expect(halfBtn.dataset.pf1Applied).toBe("true");
    expect(halfBtn.textContent).toBe("½ ✓");

    // Click Clustered Shots Apply on a retargeted/different target -> pulls rawDamageInstancesByAttack.clustered (25 fire - ER 10 = 15 HP), marks Applied ✓
    const clusteredHtmlContainer = {
      addEventListener: (_type: string, fn: (ev: unknown) => void) => {
        clickListener = fn;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    renderHook!(
      {
        id: "msg-clustered",
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false,
            authoringGmSessionId: getLocalGmSessionId(),
            resolution: {},
            targetTokenId: "tok-other",
            rawDamageInstancesByAttack: {
              clustered: [{ label: "Clustered Fire", damageType: "fire", amount: 25, traits: [] }],
            },
          },
        },
      },
      clusteredHtmlContainer,
    );
    fireTargetActor.applyDamage.mockClear();
    info.mockClear();
    clickListener!({ target: fullBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await flushAsync();
    expect(fireTargetActor.system.attributes.hp.value).toBe(15);
    expect(fullBtn.dataset.pf1Applied).toBe("true");
    expect(fullBtn.textContent).toBe("Applied ✓");
    expect(info).toHaveBeenCalledWith(expect.stringContaining("Applied 15 damage (25 raw)"));

    // Clicking Applied button a second time triggers DialogV2.confirm -> declining skips duplicate damage!
    fireTargetActor.applyDamage.mockClear();
    confirmMock.mockResolvedValueOnce(false);
    clickListener!({ target: fullBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await flushAsync();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(fireTargetActor.applyDamage).not.toHaveBeenCalled();

    // 4. Player owning their own PC target keeps Apply button even under gmPrivacyMode: true!
    const pcHitRes = resolveAction({
      actionName: "Claw",
      attackerName: "Ghoul",
      attackKind: "melee",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 10, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-seelah", name: "Seelah", ac: 15, touchAc: 11, flatFootedAc: 14, cmd: 16, flatFootedCmd: 15 },
      gmPrivacyMode: true,
      rng: createSequenceRng([15]),
    });
    const pcCardCtx = buildAttackChatCardContext(pcHitRes, { isGM: false, targetOwnedByViewer: true });
    expect(pcCardCtx.showDefenseDetails).toBe(false);
    expect(pcCardCtx.attacks[0]?.canApply).toBe(true);
  });

  it("pools DR, ER, Hardness, canonical material traits, precision DR, and Manyshot hitGroups with exact engine-to-Apply parity", () => {
    const mkDr = (value: number, bypassTraits: string[] = []) => ({
      value,
      bypassLogic: (bypassTraits.length > 0 ? "or" : "none") as "none" | "or" | "and",
      bypassTraits,
      poolMax: null,
      sourceLabel: "DR",
    });

    // Clustered Shots ½: DR 10/— pools ONCE across [6, 7, 5] -> 8 (not 0)
    const clusteredHalf = resolveIncomingDamage(
      { dr: [mkDr(10)], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [
        { amount: 6, damageType: "slashing" },
        { amount: 7, damageType: "slashing" },
        { amount: 5, damageType: "slashing" },
      ],
    );
    expect(clusteredHalf.totalDamage).toBe(8);

    // Precision damage when base weapon damage < DR: 3 slashing + 9 precision vs DR 5/— -> 7 (CRB p. 562)
    const rogueLowBase = resolveIncomingDamage(
      { dr: [mkDr(5)], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [
        { amount: 3, damageType: "slashing" },
        { amount: 9, damageType: "precision", isPrecision: true },
      ],
    );
    expect(rogueLowBase.totalDamage).toBe(7);

    // Precision inherits weapon physical damage type for DR bypass (8 slashing + 9 precision vs DR 5/slashing -> 17)
    const rogueBypass = resolveIncomingDamage(
      { dr: [mkDr(5, ["slashing"])], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [
        { amount: 8, damageType: "slashing" },
        { amount: 9, damageType: "precision", isPrecision: true },
      ],
    );
    expect(rogueBypass.totalDamage).toBe(17);

    // Precision immunity (Ooze) strips precision before DR: 8 slashing + 9 precision vs DR 5/— -> 3
    const rogueVsOoze = resolveIncomingDamage(
      { dr: [mkDr(5)], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0, immunePrecision: true },
      [
        { amount: 8, damageType: "slashing" },
        { amount: 9, damageType: "precision", isPrecision: true },
      ],
    );
    expect(rogueVsOoze.totalDamage).toBe(3);

    // Morningstar B/P secondaryDamageTypes bypasses DR 5/piercing
    const morningstarVsDrPiercing = resolveIncomingDamage(
      { dr: [mkDr(5, ["piercing"])], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [{ amount: 10, damageType: "bludgeoning", secondaryDamageTypes: ["piercing"] }],
    );
    expect(morningstarVsDrPiercing.totalDamage).toBe(10);

    // Canonical material trait normalization: "alchemicalSilver" matches live PF1 DR "silver"; "coldIron" matches "cold-iron"
    const silverBypass = resolveIncomingDamage(
      { dr: [mkDr(10, ["silver"])], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [{ amount: 12, damageType: "slashing", traits: ["alchemicalSilver"] }],
    );
    expect(silverBypass.totalDamage).toBe(12);
    const coldIronBypass = resolveIncomingDamage(
      { dr: [mkDr(10, ["cold-iron"])], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [{ amount: 12, damageType: "piercing", traits: ["coldIron"] }],
    );
    expect(coldIronBypass.totalDamage).toBe(12);

    // +4 enhancement bypasses DR/adamantine ONLY, NEVER Hardness < 20 (CRB p. 173); actual Adamantine DOES bypass Hardness < 20
    const plus4VsHardness = resolveIncomingDamage(
      { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 10 },
      [{ amount: 15, damageType: "slashing", enhancementBonus: 4 }],
    );
    expect(plus4VsHardness.totalDamage).toBe(5);
    const realAdamantineVsHardness = resolveIncomingDamage(
      { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 10 },
      [{ amount: 15, damageType: "slashing", traits: ["adamantine"], isActualAdamantine: true }],
    );
    expect(realAdamantineVsHardness.totalDamage).toBe(15);

    // ENGINE-TO-APPLY PARITY 1: Flaming (5 fire) + Flaming Burst (8 fire) vs Resist fire 10 -> BOTH return 3!
    const engineFire = resolveEngineDamageDefenses(
      {
        parts: [
          { amount: 5, damageType: "fire", label: "Flaming" },
          { amount: 8, damageType: "fire", label: "Flaming Burst" },
        ],
      },
      { energyResistance: [{ energyType: "fire", value: 10 }] },
    );
    const applyFire = resolveIncomingDamage(
      { dr: [], energyResistance: new Map([["fire", 10]]), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [
        { amount: 5, damageType: "fire" },
        { amount: 8, damageType: "fire" },
      ],
    );
    expect(engineFire.finalHpDamage).toBe(3);
    expect(applyFire.totalDamage).toBe(engineFire.finalHpDamage);

    // ENGINE-TO-APPLY PARITY 2: Non-clustered Manyshot (2 arrows of 8 piercing vs DR 5/—) -> BOTH apply DR per arrow = 6!
    const manyshotRes = resolveAction({
      actionName: "Longbow",
      attackerName: "Harsk",
      attackKind: "ranged",
      baseAttackBonus: 8,
      attacks: [{ label: "Manyshot", iterativePenalty: 0, isManyshot: true }],
      damageInstances: [{ fixedAmount: 8, damageType: "piercing", category: "weapon-base" }],
      target: {
        tokenId: "tok-golem",
        name: "Golem",
        ac: 12,
        touchAc: 10,
        flatFootedAc: 12,
        defense: { dr: [{ value: 5, bypassLogic: "none", bypassTraits: [] }] },
      },
      rng: createSequenceRng([15]),
    });
    const engineManyshotFinal =
      (manyshotRes.attacks[0]?.damage?.finalHpDamage ?? 0)
      + (manyshotRes.attacks[0]?.manyshotSecondaryDamage?.finalHpDamage ?? 0);
    const applyManyshot = resolveIncomingDamage(
      { dr: [mkDr(5)], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [
        { amount: 8, damageType: "piercing", hitGroup: 0 },
        { amount: 8, damageType: "piercing", hitGroup: 1 },
      ],
    );
    expect(engineManyshotFinal).toBe(6);
    expect(applyManyshot.totalDamage).toBe(engineManyshotFinal);

    // Pooled Hardness across mixed slashing + fire in a single hitGroup
    const pooledHardness = resolveIncomingDamage(
      { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 10 },
      [
        { amount: 12, damageType: "slashing" },
        { amount: 6, damageType: "fire" },
      ],
    );
    expect(pooledHardness.totalDamage).toBe(8);
  });

  it("routes player-owned PC full Apply under gmPrivacyMode through ActorPF DR and restores durable appliedButtons", async () => {
    const mkDr = (value: number) => ({
      value,
      bypassLogic: "none" as const,
      bypassTraits: [] as string[],
      poolMax: null,
      sourceLabel: "DR",
    });
    const hooksMap = new Map<string, (...args: unknown[]) => unknown>();
    const info = vi.fn();
    const warn = vi.fn();
    const pcActor: any = {
      id: "pc-seelah",
      name: "Seelah",
      isOwner: true,
      system: { attributes: { hp: { value: 40, temp: 0 } } },
      applyDamage: vi.fn(async (amt: number, callerOpts?: Record<string, unknown>) => {
        const rawInsts = callerOpts?.damageInstances as Array<{ amount: number; damageType: string }> | undefined;
        if (callerOpts?.resolveDefenses && Array.isArray(rawInsts) && rawInsts.length > 0) {
          const resolved = resolveIncomingDamage(
            { dr: [mkDr(5)], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
            rawInsts,
          );
          callerOpts.defenseBreakdown = resolved;
          callerOpts._defensesResolved = true;
          pcActor.system.attributes.hp.value -= resolved.totalDamage;
          return true;
        }
        pcActor.system.attributes.hp.value -= amt;
        return true;
      }),
    };

    const setFlagSpy = vi.fn(async function (this: any, scope: string, key: string, val: unknown) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = val;
    });
    const privacyMsg: any = {
      id: "msg-pc-priv",
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: true,
          authoringGmSessionId: getLocalGmSessionId(),
          targetTokenId: "tok-seelah",
          rawDamageInstancesByAttack: {
            "0": [{ label: "Claw", damageType: "slashing", amount: 12, traits: [] }],
          },
        },
      },
      setFlag: setFlagSpy,
    };

    const labelSpan = { textContent: "Apply" };
    const classes = new Set<string>();
    const pcApplyBtn: any = {
      dataset: { action: "applyDamageNext", targetId: "tok-seelah", value: "12", ratio: "1", attackIndex: "0", preMitigated: "false" },
      disabled: false,
      textContent: "Apply",
      classList: { add: (c: string) => classes.add(c), contains: (c: string) => classes.has(c) },
      querySelector: (sel: string) => (sel === "i, svg" ? {} : sel === "span" ? labelSpan : null),
      closest: function (sel: string) {
        return sel.includes("data-action") ? this : null;
      },
    };
    let clickCb: ((ev: unknown) => void) | null = null;
    const htmlRoot = {
      dataset: {} as Record<string, string>,
      addEventListener: (_t: string, fn: (ev: unknown) => void) => {
        clickCb = fn;
      },
      querySelector: () => null,
      querySelectorAll: () => [pcApplyBtn],
    };

    // Wave 5 L7.1 GM writer containment: non-GM direct click on a strike-attack card MUST fail closed (no local bypass!)
    registerPF1NextRuntime({
      systemId: "pf1-next",
      Hooks: { on: (name, fn) => hooksMap.set(name, fn) },
      game: { user: { isGM: false }, messages: [] },
      canvas: { tokens: { get: (id) => (id === "tok-seelah" ? { id: "tok-seelah", actor: pcActor } : undefined), controlled: [] } },
      ui: { notifications: { warn, info } },
    });
    const playerRenderHook = hooksMap.get("renderChatMessageHTML")!;
    playerRenderHook(privacyMsg, htmlRoot);
    clickCb!({ target: pcApplyBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 10));
    expect(pcActor.system.attributes.hp.value).toBe(40);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Ask the active GM"));

    // Authoritative GM Apply on a `preMitigated: "false"` card routes raw typed instances through ActorPF DR (12 - DR 5 = 7 HP)
    // and persists durable `appliedButtons`!
    const gmHooksMap = new Map<string, (...args: unknown[]) => unknown>();
    const gmHtmlRoot = {
      dataset: {} as Record<string, string>,
      addEventListener: (_t: string, fn: (ev: unknown) => void) => {
        clickCb = fn;
      },
      querySelector: () => null,
      querySelectorAll: () => [pcApplyBtn],
    };
    cacheGmAttackSnapshot("msg-pc-priv", {} as never, []);
    registerPF1NextRuntime({
      systemId: "pf1-next",
      Hooks: { on: (name, fn) => gmHooksMap.set(name, fn) },
      game: { user: { id: "gm-1", isGM: true, isActiveGM: true }, users: { activeGM: { id: "gm-1", isSelf: true } }, messages: [] },
      canvas: { tokens: { get: (id) => (id === "tok-seelah" ? { id: "tok-seelah", actor: pcActor } : undefined), controlled: [] } },
      ui: { notifications: { warn, info } },
    });
    const renderHook = gmHooksMap.get("renderChatMessageHTML")!;
    renderHook(privacyMsg, gmHtmlRoot);

    clickCb!({ target: pcApplyBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 10));

    // MUST deduct 7 HP (12 - DR 5), NOT 12 raw!
    expect(pcActor.system.attributes.hp.value).toBe(33);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("Applied 7 damage (12 raw)"));
    expect(labelSpan.textContent).toBe("Applied ✓");
    expect(setFlagSpy).toHaveBeenCalledWith("pf1-next", "appliedButtons", expect.objectContaining({
      "applyDamageNext:0:1::tok-seelah": true,
    }));

    // Re-rendering on fresh DOM restores `Applied ✓` durably while preserving inner icon span
    const freshSpan = { textContent: "Apply" };
    const freshBtn: any = {
      dataset: { action: "applyDamageNext", targetId: "tok-seelah", value: "12", ratio: "1", attackIndex: "0", preMitigated: "false" },
      textContent: "Apply",
      classList: { add: vi.fn() },
      querySelector: (sel: string) => (sel === "i, svg" ? {} : sel === "span" ? freshSpan : null),
    };
    renderHook(privacyMsg, {
      dataset: {},
      addEventListener: vi.fn(),
      querySelector: () => null,
      querySelectorAll: () => [freshBtn],
    });
    expect(freshBtn.dataset.pf1Applied).toBe("true");
    expect(freshSpan.textContent).toBe("Applied ✓");
  });

  it("isolates appliedButtons keys per target and prunes unauthorized pf1-next-apply-target-damage buttons on multi-target spell cards", async () => {
    const hooksMap = new Map<string, (...args: unknown[]) => unknown>();
    const confirmMock = vi.fn(async () => false);
    const mkTarget = (id: string, name: string, isOwner: boolean) => ({
      id,
      name,
      isOwner,
      system: { attributes: { hp: { value: 20, temp: 0 } } },
      applyDamage: vi.fn(async (amt: number) => {
        return amt > 0;
      }),
    });
    const gob1 = mkTarget("gob-1", "Goblin 1", true);
    const gob2 = mkTarget("gob-2", "Goblin 2", true);
    const unownedGob = mkTarget("gob-3", "Goblin 3", false);

    const makeSpellBtn = (targetId: string) => {
      const btn: any = {
        dataset: { action: "pf1-next-apply-target-damage", targetId, value: "14", ratio: "1" },
        disabled: false,
        hidden: false,
        textContent: "Apply",
        classList: { add: vi.fn() },
        setAttribute: vi.fn(),
        querySelector: () => null,
        closest: function (sel: string) {
          return sel.includes("data-action") ? this : null;
        },
      };
      return btn;
    };

    const btn1 = makeSpellBtn("tok-gob-1");
    const btn2 = makeSpellBtn("tok-gob-2");
    const spellMsg: any = {
      id: "msg-fireball",
      flags: { "pf1-next": { type: "spell-aoe" } },
      setFlag: vi.fn(async function (this: any, scope: string, key: string, val: unknown) {
        this.flags[scope] ??= {};
        this.flags[scope][key] = val;
      }),
    };
    let clickCb: ((ev: unknown) => void) | null = null;
    registerPF1NextRuntime({
      systemId: "pf1-next",
      Hooks: { on: (name, fn) => hooksMap.set(name, fn) },
      game: { user: { isGM: true } },
      canvas: {
        tokens: {
          get: (id) =>
            id === "tok-gob-1" ? { id, actor: gob1 }
            : id === "tok-gob-2" ? { id, actor: gob2 }
            : id === "tok-gob-3" ? { id, actor: unownedGob }
            : undefined,
          controlled: [],
        },
      },
      ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      foundry: { applications: { api: { DialogV2: { confirm: confirmMock } } } },
    });
    const renderHook = hooksMap.get("renderChatMessageHTML")!;
    renderHook(spellMsg, {
      dataset: {},
      addEventListener: (_t: string, fn: (ev: unknown) => void) => {
        clickCb = fn;
      },
      querySelector: () => null,
      querySelectorAll: () => [btn1, btn2],
    });

    // Click Apply on Goblin 1 -> ONLY Goblin 1 is marked Applied ✓; Goblin 2 stays clean and does NOT trigger "Apply Again?"
    clickCb!({ target: btn1, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 10));
    expect(btn1.dataset.pf1Applied).toBe("true");
    expect(btn2.dataset.pf1Applied).toBeUndefined();

    // Re-render restores ONLY Goblin 1
    const fresh1 = makeSpellBtn("tok-gob-1");
    const fresh2 = makeSpellBtn("tok-gob-2");
    renderHook(spellMsg, {
      dataset: {},
      addEventListener: (_t: string, fn: (ev: unknown) => void) => {
        clickCb = fn;
      },
      querySelector: () => null,
      querySelectorAll: () => [fresh1, fresh2],
    });
    expect(fresh1.dataset.pf1Applied).toBe("true");
    expect(fresh2.dataset.pf1Applied).toBeUndefined();

    // Clicking Goblin 2 applies directly WITHOUT triggering DialogV2.confirm!
    clickCb!({ target: fresh2, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 10));
    expect(confirmMock).not.toHaveBeenCalled();
    expect(gob2.applyDamage).toHaveBeenCalledTimes(1);

    // Non-GM pruning hides `pf1-next-apply-target-damage` for unowned targets
    const { pruneUnauthorizedChatButtons } = await import("../../module/ux-next/foundry-bindings");
    const unownedBtn = makeSpellBtn("tok-gob-3");
    const pruned = pruneUnauthorizedChatButtons(
      { querySelectorAll: () => [unownedBtn] },
      spellMsg,
      {
        systemId: "pf1-next",
        game: { user: { isGM: false } },
        canvas: { tokens: { get: (id) => (id === "tok-gob-3" ? { id, actor: unownedGob } : undefined), controlled: [] } },
      },
    );
    expect(pruned).toBe(1);
    expect(unownedBtn.hidden).toBe(true);
    expect(unownedBtn.disabled).toBe(true);
  });

  it("persists GM attack snapshots in client localStorage store with zero whispered ChatMessages and restores hit across reload and deleted token", async () => {
    clearGmSnapshotCache();
    let gmClientStore: Record<string, any> = {};
    const gmChatCreate = vi.fn(async () => ({ id: "should-not-exist" }));
    const gmSettingsSet = vi.fn(async (_ns: string, key: string, val: unknown) => {
      if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
    });
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        world: { id: "world-a" },
        user: { isGM: true, id: "gm-1" },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: [],
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: gmSettingsSet,
        },
      },
      ChatMessage: { create: gmChatCreate, getWhisperRecipients: () => [{ id: "gm-1" }] },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_tpl: string, ctx: Record<string, unknown>) => `<article class="pf1-next-card">${String(ctx.targetName)}</article>`),
          },
        },
      },
    };
    const gmRes = resolveAction({
      actionName: "Longsword",
      attackerName: "GM Knight",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-t1", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });

    cacheGmAttackSnapshot("msg-gm-1", gmRes, ["Auto-Target: Guard"], gmRuntime);
    await new Promise((r) => setTimeout(r, 10));
    expect(gmChatCreate).not.toHaveBeenCalled();
    expect(gmSettingsSet).toHaveBeenCalledTimes(1);
    expect(gmClientStore["world-a:msg-gm-1"]?.authoritative).toBe(true);

    // Full reload (`clearGmSnapshotCache`) with deleted target token still hydrates original hit from client store!
    clearGmSnapshotCache();
    const cardEl = { outerHTML: '<article class="pf1-next-card">orig</article>' };
    const hydrated = await hydrateAttackCardForViewer(
      { id: "msg-gm-1", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true, gmReplay: { hadTarget: true, actionInput: {} } } } },
      { querySelector: () => cardEl, querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(hydrated).toBe(true);
    expect(cardEl.outerHTML).toContain("Guard");
  });

  it("deduplicates overlapping cacheGmAttackSnapshot and hydrateAttackCardForViewer saves via in-flight guard", async () => {
    clearGmSnapshotCache();
    let gmClientStore: Record<string, any> = {};
    const gmSettingsSet = vi.fn(async (_ns: string, key: string, val: unknown) => {
      await new Promise((r) => setTimeout(r, 25));
      if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
    });
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: { isGM: true, id: "gm-1" },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: [],
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: gmSettingsSet,
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async () => '<article class="pf1-next-card">hydrated</article>'),
          },
        },
      },
    };
    const gmRes = resolveAction({
      actionName: "Longsword",
      attackerName: "GM Knight",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-t1", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });

    // Fire cacheGmAttackSnapshot + two concurrent hydrateAttackCardForViewer calls before settings.set resolves
    cacheGmAttackSnapshot("msg-race-1", gmRes, ["Auto-Target: Guard"], gmRuntime);
    const parentMsg = { id: "msg-race-1", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true } } };
    await Promise.all([
      hydrateAttackCardForViewer(parentMsg, { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] }, gmRuntime),
      hydrateAttackCardForViewer(parentMsg, { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] }, gmRuntime),
    ]);
    await new Promise((r) => setTimeout(r, 40));
    expect(gmSettingsSet).toHaveBeenCalledTimes(1);
    expect(gmClientStore["msg-race-1"]).toBeDefined();
  });

  it("re-persists client store snapshot on hydrate if evicted while in-memory cache still holds it", async () => {
    clearGmSnapshotCache();
    let gmClientStore: Record<string, any> = {};
    const gmSettingsSet = vi.fn(async (_ns: string, key: string, val: unknown) => {
      if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
    });
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: { isGM: true, id: "gm-1" },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: [],
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: gmSettingsSet,
        },
      },
      foundry: {
        applications: {
          handlebars: { renderTemplate: vi.fn(async () => '<article class="pf1-next-card">ok</article>') },
        },
      },
    };
    const gmRes = resolveAction({
      actionName: "Longsword",
      attackerName: "GM Knight",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-t1", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });

    cacheGmAttackSnapshot("msg-del-1", gmRes, [], gmRuntime);
    await new Promise((r) => setTimeout(r, 10));
    expect(gmSettingsSet).toHaveBeenCalledTimes(1);

    gmClientStore = {};
    await hydrateAttackCardForViewer(
      { id: "msg-del-1", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true } } },
      { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] },
      gmRuntime,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(gmSettingsSet).toHaveBeenCalledTimes(2);
    expect(gmClientStore["msg-del-1"]).toBeDefined();
  });

  it("removes client store entry when deleteChatMessage fires for parent card", async () => {
    clearGmSnapshotCache();
    const gmRes = resolveAction({
      actionName: "Longsword",
      attackerName: "GM Knight",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-t1", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    let gmClientStore: Record<string, any> = {
      "msg-del-2": { authoritative: true, source: "live-gm", resolution: gmRes, tacticalTags: [], savedAt: Date.now() },
    };
    const gmHooks = new Map<string, (...args: unknown[]) => unknown>();
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Hooks: { on: (n, f) => gmHooks.set(n, f) },
      game: {
        user: { isGM: true, id: "gm-1" },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: [],
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: vi.fn(async (_ns: string, key: string, val: unknown) => {
            if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
          }),
        },
      },
      foundry: {
        applications: {
          handlebars: { renderTemplate: vi.fn(async () => '<article class="pf1-next-card">ok</article>') },
        },
      },
    };
    registerPF1NextRuntime(gmRuntime);
    const deleteHook = gmHooks.get("deleteChatMessage")!;

    const hydrated2 = await hydrateAttackCardForViewer(
      { id: "msg-del-2", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true } } },
      { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(hydrated2).toBe(true);

    deleteHook({ id: "msg-del-2" });
    await new Promise((r) => setTimeout(r, 15));
    expect(gmClientStore["msg-del-2"]).toBeUndefined();
  });

  it("migrates legacy whispered companion messages on active GM only and skips deletion on non-active GM", async () => {
    clearGmSnapshotCache();
    const gmRes = resolveAction({
      actionName: "Longsword",
      attackerName: "GM Knight",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-t1", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    const firstDel = vi.fn(async () => true);
    const dupDel = vi.fn(async () => true);
    const storedMessages: Array<Record<string, any>> = [
      { id: "snap-1", flags: { "pf1-next": { type: "gm-snapshot", parentMessageId: "msg-dup", resolution: gmRes, tacticalTags: [] } }, delete: firstDel },
      { id: "snap-2", flags: { "pf1-next": { type: "gm-snapshot", parentMessageId: "msg-dup", resolution: gmRes, tacticalTags: [] } }, delete: dupDel },
    ];
    const nonActiveRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: { user: { isGM: true, isActiveGM: false, id: "gm-2" }, users: { activeGM: { isSelf: false } }, messages: storedMessages },
    };
    const skipped = await migrateLegacyGmSnapshots(nonActiveRuntime);
    expect(skipped.deletedCompanionMessages).toBe(0);
    expect(firstDel).not.toHaveBeenCalled();
    expect(dupDel).not.toHaveBeenCalled();

    const activeRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: { user: { isGM: true, isActiveGM: true, id: "gm-1" }, users: { activeGM: { isSelf: true } }, messages: storedMessages },
    };
    const migrated = await migrateLegacyGmSnapshots(activeRuntime);
    expect(migrated.deletedCompanionMessages).toBe(2);
    expect(firstDel).toHaveBeenCalledTimes(1);
    expect(dupDel).toHaveBeenCalledTimes(1);
  });

  it("overwrites an earlier non-authoritative replay snapshot when an authoritative attack-time snapshot arrives", async () => {
    clearGmSnapshotCache();
    const replayRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-g", name: "Guard", ac: 25, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    const authRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-g", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    let gmClientStore: Record<string, any> = {
      "msg-auth-1": { authoritative: false, source: "render-replay", resolution: replayRes, tacticalTags: [], savedAt: 100 },
    };
    const setSpy = vi.fn(async (_ns: string, key: string, val: unknown) => {
      if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
    });
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: { isGM: true, id: "gm-1" },
        users: { activeGM: { isSelf: true } },
        messages: [],
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: setSpy,
        },
      },
    };

    cacheGmAttackSnapshot("msg-auth-1", authRes, ["Authoritative"], gmRuntime, { severity: "warning", message: "Exact GM banner" });
    await new Promise((r) => setTimeout(r, 15));
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(gmClientStore["msg-auth-1"].authoritative).toBe(true);
    expect(gmClientStore["msg-auth-1"].resolution.hitCount).toBe(1);
  });

  it("restores GM banner cleanly via structured template without corrupting literal Target words", async () => {
    clearGmSnapshotCache();
    const res = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 8, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-hid", name: "Target", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: false,
      rng: createSequenceRng([12]),
    });
    const captured: { ctx: Record<string, any> | null } = { ctx: null };
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: { user: { isGM: true, id: "gm-1" } },
      canvas: {
        tokens: {
          placeables: [
            { id: "tok-hid", document: { uuid: "Scene.s1.Token.tok-hid" }, actor: { name: "Lich Lord" } },
          ],
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => {
              captured.ctx = ctx;
              return "<article/>";
            }),
          },
        },
      },
    };
    const msg = {
      id: "msg-tpl-1",
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          targetTokenId: "tok-hid",
          targetTokenUuid: "Scene.s1.Token.tok-hid",
          resolution: res,
          tacticalBanner: {
            severity: "warning",
            message: "Target is 15 ft. away — Target Lock active.",
            template: "{target} is 15 ft. away — Target Lock active.",
          },
          tacticalTags: ["Auto-Target: Target"],
        },
      },
    };
    await hydrateAttackCardForViewer(msg, { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] }, gmRuntime);
    expect(captured.ctx?.tacticalBanner?.message).toBe("Lich Lord is 15 ft. away — Target Lock active.");
  });

  it("achieves 100% engine-to-Apply parity on +1 weapon + precision vs Incorporeal and reports incorporealReduced", () => {
    const incorpEngineDef = { incorporeal: true };
    const incorpApplyDef = {
      dr: [],
      energyResistance: new Map<string, number>(),
      damageImmunities: new Set<string>(),
      conditionImmunities: new Set<string>(),
      vulnerabilities: new Set<string>(),
      hardness: 0,
      incorporeal: true,
    };
    const engMagic = resolveEngineDamageDefenses(
      {
        parts: [
          { amount: 14, damageType: "slashing" },
          { amount: 10, damageType: "precision", isPrecision: true },
        ],
        enhancementBonus: 1,
        traits: ["magic", "slashing"],
      },
      incorpEngineDef,
    );
    const applyMagic = resolveIncomingDamage(incorpApplyDef, [
      { amount: 14, damageType: "slashing", enhancementBonus: 1, traits: ["magic", "slashing"], isMagical: true },
      { amount: 10, damageType: "precision", isPrecision: true, enhancementBonus: 1, traits: ["magic", "slashing"], isMagical: true },
    ]);
    expect(engMagic.finalHpDamage).toBe(7);
    expect(applyMagic.totalDamage).toBe(engMagic.finalHpDamage);
    expect(applyMagic.instances[0]?.incorporealReduced).toBe(7);
  });

  it("achieves 100% engine-to-Apply parity on non-magical physical and non-magical Alchemist Fire vs Incorporeal", () => {
    const incorpApplyDef = {
      dr: [],
      energyResistance: new Map<string, number>(),
      damageImmunities: new Set<string>(),
      conditionImmunities: new Set<string>(),
      vulnerabilities: new Set<string>(),
      hardness: 0,
      incorporeal: true,
    };
    const engMundane = resolveEngineDamageDefenses({ parts: [{ amount: 12, damageType: "slashing" }], isMagical: false }, { incorporeal: true });
    const applyMundane = resolveIncomingDamage(incorpApplyDef, [{ amount: 12, damageType: "slashing", isMagical: false }]);
    expect(engMundane.finalHpDamage).toBe(0);
    expect(applyMundane.totalDamage).toBe(0);

    const engAlchFire = resolveEngineDamageDefenses({ parts: [{ amount: 8, damageType: "fire" }], isMagical: false }, { incorporeal: true });
    const applyAlchFire = resolveIncomingDamage(incorpApplyDef, [{ amount: 8, damageType: "fire", isMagical: false }]);
    expect(engAlchFire.finalHpDamage).toBe(0);
    expect(applyAlchFire.totalDamage).toBe(0);
    expect(applyAlchFire.instances[0]?.incorporealReduced).toBe(8);
  });

  it("achieves 100% engine-to-Apply parity on Ghost Touch weapon + precision vs Incorporeal", () => {
    const engGhost = resolveEngineDamageDefenses(
      {
        parts: [
          { amount: 14, damageType: "slashing" },
          { amount: 10, damageType: "precision", isPrecision: true },
        ],
        enhancementBonus: 1,
        traits: ["magic", "ghostTouch", "slashing"],
      },
      { incorporeal: true },
    );
    const applyGhost = resolveIncomingDamage(
      { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0, incorporeal: true },
      [
        { amount: 14, damageType: "slashing", enhancementBonus: 1, traits: ["magic", "ghostTouch", "slashing"], isMagical: true },
        { amount: 10, damageType: "precision", isPrecision: true, enhancementBonus: 1, traits: ["magic", "ghostTouch", "slashing"], isMagical: true },
      ],
    );
    expect(engGhost.finalHpDamage).toBe(24);
    expect(applyGhost.totalDamage).toBe(engGhost.finalHpDamage);
    expect(applyGhost.instances[0]?.incorporealReduced).toBe(0);
  });

  it("achieves 100% engine-to-Apply parity on Object halving and records objectHalved without inflating energyResistAbsorbed", () => {
    const engObj = resolveEngineDamageDefenses(
      {
        parts: [
          { amount: 16, damageType: "piercing" },
          { amount: 10, damageType: "fire" },
        ],
        isRanged: true,
      },
      { isObject: true, hardness: 5 },
    );
    const applyObj = resolveIncomingDamage(
      { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 5, isObject: true },
      [
        { amount: 16, damageType: "piercing", isRanged: true },
        { amount: 10, damageType: "fire", isRanged: true },
      ],
    );
    expect(engObj.finalHpDamage).toBe(8);
    expect(applyObj.totalDamage).toBe(engObj.finalHpDamage);
    expect(applyObj.instances[0]?.objectHalved).toBe(8);
    expect(applyObj.instances[0]?.energyResistAbsorbed).toBe(0);
    expect(applyObj.instances[1]?.objectHalved).toBe(5);
    expect(applyObj.instances[1]?.energyResistAbsorbed).toBe(0);
  });

  it("achieves 100% engine-to-Apply parity on Energy Vulnerability (+50%) strictly before Energy Resistance (Bestiary p. 305)", () => {
    const engErVuln = resolveEngineDamageDefenses(
      { parts: [{ amount: 20, damageType: "fire" }] },
      { energyResistance: [{ energyType: "fire", value: 10 }], energyVulnerability: ["fire"] },
    );
    const applyErVuln = resolveIncomingDamage(
      { dr: [], energyResistance: new Map([["fire", 10]]), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(["fire"]), hardness: 0 },
      [{ amount: 20, damageType: "fire" }],
    );
    // Bestiary p. 305 / Paizo FAQ: floor(20 * 1.5) - 10 = 20
    expect(engErVuln.finalHpDamage).toBe(20);
    expect(applyErVuln.totalDamage).toBe(engErVuln.finalHpDamage);
    expect(applyErVuln.instances[0]?.energyResistAbsorbed).toBe(10);
    expect(applyErVuln.instances[0]?.vulnerabilityBonus).toBe(10);
  });

  it("blocks +4 weapon with mixed isActualAdamantine false and undefined parts from bypassing Hardness 10", () => {
    const applyMixed = resolveIncomingDamage(
      { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 10 },
      [
        { amount: 15, damageType: "slashing", traits: ["adamantine", "magic", "slashing"], enhancementBonus: 4, isActualAdamantine: false },
        { amount: 4, damageType: "fire" },
      ],
    );
    expect(applyMixed.totalDamage).toBe(9);
    expect(applyMixed.instances[0]?.hardnessAbsorbed).toBe(10);
  });

  it("exempts Energy Ray precision from physical DR and honors explicit isPhysical overrides on untyped damage", () => {
    const engRay = resolveEngineDamageDefenses(
      {
        parts: [
          { amount: 10, damageType: "fire" },
          { amount: 9, damageType: "precision", isPrecision: true },
        ],
      },
      { dr: [{ value: 5, bypassLogic: "none", bypassTraits: [] }] },
    );
    const applyRay = resolveIncomingDamage(
      { dr: [{ value: 5, bypassLogic: "none", bypassTraits: [], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [
        { amount: 10, damageType: "fire" },
        { amount: 9, damageType: "precision", isPrecision: true },
      ],
    );
    expect(engRay.finalHpDamage).toBe(19);
    expect(applyRay.totalDamage).toBe(19);

    const untypedPhys = resolveIncomingDamage(
      { dr: [{ value: 5, bypassLogic: "none", bypassTraits: [], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [{ amount: 12, damageType: "untyped", isPhysical: true }],
    );
    expect(untypedPhys.totalDamage).toBe(7);
    expect(untypedPhys.instances[0]?.drAbsorbed).toBe(5);

    const exemptSlash = resolveIncomingDamage(
      { dr: [{ value: 5, bypassLogic: "none", bypassTraits: [], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [{ amount: 12, damageType: "slashing", isPhysical: false }],
    );
    expect(exemptSlash.totalDamage).toBe(12);
    expect(exemptSlash.instances[0]?.drAbsorbed).toBe(0);
  });

  it("achieves 100% engine-to-Apply parity on +6 Epic DR bypass", () => {
    const drEpic = [{ value: 15, bypassLogic: "or" as const, bypassTraits: ["epic"], poolMax: null, sourceLabel: "DR 15/epic" }];
    const engPlus5 = resolveEngineDamageDefenses({ parts: [{ amount: 20, damageType: "slashing" }], enhancementBonus: 5 }, { dr: drEpic });
    const applyPlus5 = resolveIncomingDamage(
      { dr: drEpic, energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [{ amount: 20, damageType: "slashing", enhancementBonus: 5 }],
    );
    expect(engPlus5.finalHpDamage).toBe(5);
    expect(applyPlus5.totalDamage).toBe(5);

    const engPlus6 = resolveEngineDamageDefenses({ parts: [{ amount: 20, damageType: "slashing" }], enhancementBonus: 6 }, { dr: drEpic });
    const applyPlus6 = resolveIncomingDamage(
      { dr: drEpic, energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
      [{ amount: 20, damageType: "slashing", enhancementBonus: 6 }],
    );
    expect(engPlus6.finalHpDamage).toBe(20);
    expect(applyPlus6.totalDamage).toBe(20);
  });

  it("strips Target Partial/Cover/Improved and Concealment tags under gmPrivacyMode while keeping Auto-Target: Cover Spider and Charge", () => {
    const spiderRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 8, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-cs", name: "Cover Spider", ac: 15, touchAc: 12, flatFootedAc: 13, cmd: 16, flatFootedCmd: 14, concealmentPercent: 20 },
      gmPrivacyMode: true,
      rng: createSequenceRng([15, 90]),
    });
    const spiderCard = buildAttackChatCardContext(spiderRes, {
      isGM: false,
      tacticalTags: [
        "Auto-Target: Cover Spider",
        "Target Partial (+2 AC)",
        "Target Cover (+4 AC)",
        "Target Improved (+8 AC)",
        "Cover (+4 AC)",
        "Concealment (20%)",
        "Concealment 20%",
        "Charge +2 (−2 AC manual)",
      ],
    });
    expect(spiderCard.tacticalTags).toEqual([
      "Auto-Target: Cover Spider",
      "Charge +2 (−2 AC manual)",
    ]);
  });

  it("preserves authoritative in-memory snapshot in syncGmSnapshotIndex when companion update fails", async () => {
    clearGmSnapshotCache();
    const replayRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-g", name: "Guard", ac: 25, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    const authRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-g", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    const storedMessages: Array<Record<string, any>> = [
      {
        id: "snap-replay-fail",
        flags: { "pf1-next": { type: "gm-snapshot", parentMessageId: "msg-auth-fail", authoritative: false, resolution: replayRes, tacticalTags: [] } },
        update: vi.fn(async () => {
          throw new Error("DB error");
        }),
      },
    ];
    const captured: { ctx: Record<string, any> | null } = { ctx: null };
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: { user: { isGM: true, id: "gm-1" }, users: { activeGM: { isSelf: true } }, messages: storedMessages },
      ChatMessage: { create: vi.fn(), getWhisperRecipients: () => [{ id: "gm-1" }] },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => {
              captured.ctx = ctx;
              return "<article/>";
            }),
          },
        },
      },
    };

    cacheGmAttackSnapshot("msg-auth-fail", authRes, ["Authoritative"], gmRuntime);
    await new Promise((r) => setTimeout(r, 15));
    await hydrateAttackCardForViewer(
      { id: "msg-auth-fail", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true } } },
      { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(captured.ctx?.attacks?.[0]?.statusKey).toBe("hit");
  });

  it("restores GM banner on out-of-reach untargeted cards via bannerTargetTokenUuid with $-safe replacement", async () => {
    clearGmSnapshotCache();
    const res = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 8, damageType: "slashing", category: "weapon-base" }],
      target: null,
      gmPrivacyMode: false,
      rng: createSequenceRng([12]),
    });
    const captured: { ctx: Record<string, any> | null } = { ctx: null };
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: { user: { isGM: true, id: "gm-1" } },
      canvas: {
        tokens: {
          placeables: [
            { id: "tok-dollar", document: { uuid: "Scene.s1.Token.tok-dollar" }, actor: { name: "Vault $& Guard" } },
          ],
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => {
              captured.ctx = ctx;
              return "<article/>";
            }),
          },
        },
      },
    };
    const msg = {
      id: "msg-oor-gm",
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          targetTokenId: null,
          targetTokenUuid: null,
          bannerTargetTokenId: "tok-dollar",
          bannerTargetTokenUuid: "Scene.s1.Token.tok-dollar",
          resolution: res,
          tacticalBanner: {
            severity: "warning",
            message: "Target is 15 ft. away — exceeds your 5 ft. melee reach.",
            template: "{target} is 15 ft. away — exceeds your 5 ft. melee reach.",
          },
          tacticalTags: ["Out of Reach (15 ft.)", "Untargeted (Out of Range)"],
        },
      },
    };
    await hydrateAttackCardForViewer(msg, { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] }, gmRuntime);
    expect(captured.ctx?.tacticalBanner?.message).toBe("Vault $& Guard is 15 ft. away — exceeds your 5 ft. melee reach.");
    expect(captured.ctx?.targetTokenUuid).toBeNull();
  });

  it("prefers an authoritative client snapshot over a lower-priority replay snapshot and restores Auto-Target tag on banner-only GM path", async () => {
    clearGmSnapshotCache();
    const replayRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 8, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-d1", name: "Guard", ac: 25, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    const authRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 8, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-d1", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });
    let gmClientStore: Record<string, any> = {
      "msg-pref": { authoritative: true, source: "live-gm", resolution: authRes, tacticalTags: [], savedAt: 200 },
    };
    const captured: { ctx: Record<string, any> | null } = { ctx: null };
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: { isGM: true, id: "gm-1" },
        users: { activeGM: { isSelf: true } },
        messages: [],
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: async (_ns: string, key: string, val: unknown) => {
            if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
          },
        },
      },
      canvas: {
        tokens: {
          placeables: [
            { id: "tok-oor2", document: { uuid: "Scene.s1.Token.tok-oor2" }, actor: { name: "Dread Lich" } },
          ],
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => {
              captured.ctx = ctx;
              return "<article/>";
            }),
          },
        },
      },
    };
    // Lower-priority render-replay MUST NOT overwrite an existing authoritative live-gm entry in the client store!
    await persistPrivateGmSnapshot(
      "msg-pref",
      { authoritative: false, source: "render-replay", resolution: replayRes, tacticalTags: [] },
      gmRuntime,
    );
    await hydrateAttackCardForViewer(
      { id: "msg-pref", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true } } },
      { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(gmClientStore["msg-pref"].authoritative).toBe(true);
    expect(captured.ctx?.attacks?.[0]?.statusKey).toBe("hit");

    // Banner-only GM path restores both banner AND Auto-Target tag!
    captured.ctx = null;
    await hydrateAttackCardForViewer(
      {
        id: "msg-oor-tag",
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false,
            targetTokenId: null,
            targetTokenUuid: null,
            bannerTargetTokenId: "tok-oor2",
            bannerTargetTokenUuid: "Scene.s1.Token.tok-oor2",
            resolution: resolveAction({ actionName: "Sword", attackerName: "V", attackKind: "melee", baseAttackBonus: 6, damageInstances: [], target: null, rng: createSequenceRng([10]) }),
            tacticalBanner: { severity: "warning", message: "Target is 15 ft. away.", template: "{target} is 15 ft. away." },
            tacticalTags: ["Auto-Target: Target", "Untargeted (Out of Range)"],
          },
        },
      },
      { querySelector: () => ({ outerHTML: "" }), querySelectorAll: () => [] },
      gmRuntime,
    );
    const tagCtx = captured.ctx as Record<string, any> | null;
    expect(tagCtx?.tacticalBanner?.message).toBe("Dread Lich is 15 ft. away.");
    expect(tagCtx?.tacticalTags).toContain("Auto-Target: Dread Lich");
  });

  it("passes PF1 v14 seconds duration objects ({ duration: { value, units: 'seconds', expiry: null } }) to setCondition and labels unparseable durations honestly", async () => {
    const infoSpy = vi.fn();
    const setCondition = vi.fn(async () => ({ shaken: true }));
    const targetActor = { id: "act-cond-r12", name: "Goblin", isOwner: true, setCondition };
    const runtime = {
      CONFIG: { time: { roundTime: 6 } },
      game: {
        user: { isGM: true, targets: new Set([{ actor: targetActor }]) },
        canvas: { tokens: { controlled: [] } },
      },
      ui: { notifications: { info: infoSpy, warn: vi.fn(), error: vi.fn() } },
    };

    await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "shaken", duration: "2 rounds" },
      runtime as never,
    );
    expect(setCondition).toHaveBeenCalledWith(
      "shaken",
      { duration: { value: 12, units: "seconds", expiry: null } },
      { pf1: { escalate: true } },
    );
    expect(infoSpy).toHaveBeenCalledWith("Applied shaken (2 rounds) to Goblin.");

    setCondition.mockClear();
    infoSpy.mockClear();
    await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "shaken", duration: "1d4 rounds" },
      runtime as never,
    );
    expect(setCondition).toHaveBeenCalledWith("shaken", true, { pf1: { escalate: true } });
    expect(infoSpy).toHaveBeenCalledWith("Applied shaken (track duration: 1d4 rounds) to Goblin.");
  });

  it("captures an authoritative attack-time GM snapshot on createChatMessage before target AC changes", async () => {
    clearGmSnapshotCache();
    let liveAc = 12;
    const goblinToken = {
      id: "tok-gob-r13",
      name: "Goblin",
      document: { id: "tok-gob-r13", uuid: "Scene.s1.Token.tok-gob-r13" },
      actor: {
        id: "act-gob-r13",
        name: "Goblin",
        system: {
          attributes: {
            ac: {
              get normal() {
                return { total: liveAc };
              },
              get touch() {
                return { total: liveAc };
              },
              get flatFooted() {
                return { total: liveAc };
              },
            },
          },
          traits: {},
        },
        items: [],
      },
    };
    const messages: Array<Record<string, unknown>> = [];
    const createdCompanions: Array<Record<string, unknown>> = [];
    let gmClientStore: Record<string, any> = {};
    const hooks: Record<string, (...args: unknown[]) => void> = {};
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Hooks: {
        on: (name, cb) => {
          hooks[name] = cb;
          return 1;
        },
      },
      game: {
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { id: "gm-1", isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: { contents: messages },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: async (_ns: string, key: string, val: unknown) => {
            if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
          },
        },
      } as unknown as FoundryRuntimeAdapter["game"],
      ChatMessage: {
        create: vi.fn(async (data: Record<string, unknown>) => {
          const rec = { id: `snap-${createdCompanions.length + 1}`, ...data };
          createdCompanions.push(rec);
          messages.push(rec);
          return rec;
        }),
        getWhisperRecipients: () => [{ id: "gm-1" }],
      },
      fromUuidSync: (uuid) => (uuid === "Scene.s1.Token.tok-gob-r13" ? goblinToken : null),
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: async (_tpl, data) => JSON.stringify(data),
          },
        },
      },
    };

    registerPF1NextRuntime(gmRuntime);
    const playerMsg = {
      id: "msg-player-r13",
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: true,
          targetTokenId: "tok-gob-r13",
          targetTokenUuid: "Scene.s1.Token.tok-gob-r13",
          tacticalTags: [],
          gmReplay: {
            actionInput: {
              actionName: "Longsword (Full Attack)",
              attackerName: "Valeros",
              attackKind: "melee",
              defenseKind: "ac",
              baseAttackBonus: 6,
              fullAttack: true,
              attacks: [
                { label: "Attack 1", iterativePenalty: 0 },
                { label: "Attack 2", iterativePenalty: -5 },
              ],
              critThreatMin: 19,
              critMultiplier: 2,
              damageInstances: [{ label: "Longsword", damageType: "slashing", category: "weapon-base", formula: "1d8", flatBonus: 3, multiplyOnCrit: true }],
              traits: ["slashing"],
            },
            targetOverrides: { cover: "none" },
            recordedDice: [10, 5, 14, 5],
            hadTarget: true,
          },
        },
      },
    };
    messages.push(playerMsg);

    // 1. Active GM receives createChatMessage at execution time while Goblin has AC 12 (both +6+10=16 and +1+14=15 hit!)
    const capturedOk = await captureGmAttackSnapshotOnCreate(playerMsg, gmRuntime);
    expect(capturedOk).toBe(true);
    expect(createdCompanions).toHaveLength(0);
    expect(gmClientStore["msg-player-r13"]?.authoritative).toBe(true);
    expect((playerMsg.flags["pf1-next"] as Record<string, unknown>).authoringGmSessionId).toBe(getLocalGmSessionId(gmRuntime));

    // 2. Target AC rises to 30 BEFORE the GM ever opens/renders the chat card
    liveAc = 30;
    const cardEl = { outerHTML: '<article class="pf1-next-card">player</article>' };
    const hydrated = await hydrateAttackCardForViewer(
      playerMsg,
      { querySelector: () => cardEl, querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(hydrated).toBe(true);
    const parsedCtx = JSON.parse(cardEl.outerHTML) as { attacks: Array<{ statusKey: string }> };
    expect(parsedCtx.attacks.filter((a) => a.statusKey === "hit" || a.statusKey === "critical-hit")).toHaveLength(2);

    // 3. Discard cleans up cache and companion cleanly
    await discardGmAttackSnapshot("msg-player-r13", gmRuntime);
    expect(hooks.createChatMessage).toBeTypeOf("function");
  });

  it("annotates the persisted card as unavailable when target token is removed before any GM snapshot exists", async () => {
    clearGmSnapshotCache();
    const inserted: string[] = [];
    const cardEl = {
      outerHTML: '<article class="pf1-next-card">redacted</article>',
      dataset: {} as Record<string, string | undefined>,
      querySelector: () => null,
      insertAdjacentHTML: (_pos: string, html: string) => {
        inserted.push(html);
      },
    };
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: { user: { id: "gm-1", isGM: true }, messages: { contents: [] } } as unknown as FoundryRuntimeAdapter["game"],
      fromUuidSync: () => null,
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async () => "<article/>"),
          },
        },
      },
    };
    const res = await hydrateAttackCardForViewer(
      {
        id: "msg-missing-tok-r13",
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: true,
            targetTokenId: "tok-gone",
            targetTokenUuid: "Scene.s1.Token.tok-gone",
            tacticalTags: [],
            gmReplay: {
              actionInput: {
                actionName: "Longsword",
                attackerName: "Valeros",
                attackKind: "melee",
                defenseKind: "ac",
                baseAttackBonus: 5,
                fullAttack: false,
                attacks: [{ label: "Attack", iterativePenalty: 0 }],
                critThreatMin: 20,
                critMultiplier: 2,
                damageInstances: [{ label: "Longsword", damageType: "slashing", category: "weapon-base", formula: "1d8", flatBonus: 2, multiplyOnCrit: true }],
                traits: ["slashing"],
              },
              targetOverrides: {},
              recordedDice: [15, 6],
              hadTarget: true,
            },
          },
        },
      },
      { querySelector: (sel: string) => (sel === ".pf1-next-card" ? cardEl : null), querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(res).toBe(false);
    expect(cardEl.dataset.gmSnapshotUnavailable).toBe("true");
    expect(inserted[0]).toContain("Original attack-time target state unavailable");
  });

  it("unifies PF1e-Next Rule Element DR defenses across Attack target profiles and Actor Apply", () => {
    const ruleElementTargetActor = {
      id: "act-re-dr-r13",
      name: "Ironclad Barbarian",
      pf1eNext: {
        stage4: {
          derived: {
            defenses: {
              dr: [{ value: 5, bypassLogic: "none" as const, bypassTraits: [], sourceLabel: "Barbarian DR 5/—" }],
              energyResistance: new Map<string, number>([["fire", 10]]),
              hardness: 0,
              damageImmunities: new Set<string>(),
              conditionImmunities: new Set<string>(),
              vulnerabilities: new Set<string>(),
            },
          },
        },
      },
      system: {
        attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } },
        traits: {},
      },
      items: [],
    };
    const token = {
      id: "tok-re-dr-r13",
      name: "Ironclad Barbarian",
      document: { id: "tok-re-dr-r13", uuid: "Scene.s1.Token.tok-re-dr-r13" },
      actor: ruleElementTargetActor,
    };

    const targetProfile = buildTargetCombatProfileFromToken(token)!;
    const extracted = extractActorDefenses(ruleElementTargetActor);
    expect(extracted.dr).toHaveLength(1);
    expect(extracted.dr[0]!.value).toBe(5);
    expect(extracted.energyResistance).toEqual([{ energyType: "fire", value: 10, sourceLabel: "ER 10 (fire)" }]);

    const attackRes = resolveAction({
      actionName: "Spear",
      attackerName: "Goblin",
      attackKind: "melee",
      defenseKind: "ac",
      baseAttackBonus: 5,
      fullAttack: false,
      attacks: [{ label: "Attack", iterativePenalty: 0 }],
      critThreatMin: 20,
      critMultiplier: 2,
      damageInstances: [{ label: "Spear", damageType: "piercing", category: "weapon-base", formula: "1d1", flatBonus: 9, multiplyOnCrit: true }],
      traits: ["piercing"],
      target: targetProfile,
      rng: createSequenceRng([15, 1]),
    });
    expect(attackRes.attacks[0]!.damage!.finalHpDamage).toBe(5);

    const applyRes = resolveIncomingDamage(
      {
        dr: extracted.dr.map((d) => ({ value: d.value, bypassLogic: d.bypassLogic, bypassTraits: [...d.bypassTraits], poolMax: null, sourceLabel: d.sourceLabel ?? "DR" })),
        energyResistance: new Map(extracted.energyResistance.map((e) => [e.energyType, e.value])),
        hardness: extracted.hardness,
        damageImmunities: new Set(extracted.energyImmunity),
        conditionImmunities: new Set(extracted.conditionImmunity),
        vulnerabilities: new Set(extracted.energyVulnerability),
      },
      [{ amount: 10, damageType: "piercing", traits: ["piercing"], enhancementBonus: 0 }],
    );
    expect(applyRes.totalDamage).toBe(5);
  });

  it("treats removal-only condition track results ({ shaken: false }) as immune/skipped rather than applied", async () => {
    const infoSpy = vi.fn();
    const setCondition = vi.fn(async () => ({ shaken: false }));
    const targetActor = { id: "act-imm-trk", name: "Paladin", isOwner: true, setCondition };
    const runtime = {
      game: { user: { isGM: true, targets: new Set([{ actor: targetActor }]) } },
      ui: { notifications: { info: infoSpy, warn: vi.fn(), error: vi.fn() } },
    };

    const outcome = await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "frightened", duration: "2 rounds" },
      runtime as never,
    );
    expect(outcome.applied).toBe(false);
    expect(outcome.count).toBe(0);
    expect(outcome.immuneOrSkippedCount).toBe(1);
    expect(infoSpy).toHaveBeenCalledWith("Paladin: immune or already affected by frightened.");
  });

  it("does not overclaim native condition duration tracking when mixed targets include a toggleStatusEffect fallback", async () => {
    const infoSpy = vi.fn();
    const nativeActor = { id: "act-nat-1", name: "Goblin A", isOwner: true, setCondition: vi.fn(async () => ({ shaken: true })) };
    const fallbackActor = { id: "act-fb-2", name: "Goblin B", isOwner: true, toggleStatusEffect: vi.fn(async () => true) };
    const runtime = {
      CONFIG: { time: { roundTime: 6 } },
      game: { user: { isGM: true, targets: new Set([{ actor: nativeActor }, { actor: fallbackActor }]) } },
      ui: { notifications: { info: infoSpy, warn: vi.fn(), error: vi.fn() } },
    };

    await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "shaken", duration: "2 rounds" },
      runtime as never,
    );
    expect(infoSpy).toHaveBeenCalledWith("Applied shaken (track duration: 2 rounds) to Goblin A, Goblin B.");
  });

  it("preserves exact per-attack d20 rolls via structured recordedAttacks when target AC changes before replay", () => {
    // Roll initially against AC 12: Attack 0 rolls d20=8 (+6=14 hit!) + damage die=5; Attack 1 rolls d20=14 (+1=15 hit!) + damage die=6.
    const initial = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      fullAttack: true,
      attacks: [
        { label: "1st", iterativePenalty: 0 },
        { label: "2nd", iterativePenalty: -5 },
      ],
      damageInstances: [{ formula: "1d8", damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-g", name: "Goblin", ac: 12, touchAc: 10, flatFootedAc: 12 },
      rng: createSequenceRng([8, 5, 14, 6]),
    });
    expect(initial.attacks[0]?.naturalRoll).toBe(8);
    expect(initial.attacks[0]?.hitStatus).toBe("hit");
    expect(initial.attacks[1]?.naturalRoll).toBe(14);
    expect(initial.recordedAttacks).toHaveLength(2);
    expect(initial.recordedAttacks?.[0]?.d20).toBe(8);
    expect(initial.recordedAttacks?.[1]?.d20).toBe(14);

    // Replay after target AC rises to 17: Attack 0 flips to miss (no damage rolled),
    // and Attack 1 MUST keep d20=14 rather than consuming Attack 0's damage die (5)!
    const replayed = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      fullAttack: true,
      attacks: [
        { label: "1st", iterativePenalty: 0 },
        { label: "2nd", iterativePenalty: -5 },
      ],
      damageInstances: [{ formula: "1d8", damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-g", name: "Goblin", ac: 17, touchAc: 10, flatFootedAc: 12 },
      recordedAttacks: initial.recordedAttacks,
    });
    expect(replayed.attacks[0]?.naturalRoll).toBe(8);
    expect(replayed.attacks[0]?.hitStatus).toBe("miss");
    expect(replayed.attacks[1]?.naturalRoll).toBe(14);
    expect(replayed.attacks[1]?.totalAttack).toBe(15);
  });

  it("reads live globalThis.canvas lazily after registerPF1NextRuntime is called during init when canvas is undefined", async () => {
    const g = globalThis as Record<string, unknown>;
    const saved = {
      Hooks: g.Hooks,
      game: g.game,
      canvas: g.canvas,
      ui: g.ui,
      CONFIG: g.CONFIG,
      foundry: g.foundry,
      Actor: g.Actor,
      ChatMessage: g.ChatMessage,
    };
    const hooks: Record<string, (...args: unknown[]) => void> = {};
    const applyDamage = vi.fn(async () => true);
    const infoSpy = vi.fn();

    try {
      g.Hooks = {
        on: (name: string, cb: (...args: unknown[]) => void) => {
          hooks[name] = cb;
          return 1;
        },
      };
      g.game = { user: { id: "u-1", isGM: true, targets: new Set() }, messages: [] };
      g.canvas = undefined;
      g.ui = { notifications: { info: infoSpy, warn: vi.fn(), error: vi.fn() } };
      g.CONFIG = { TextEditor: { enrichers: [] } };
      g.foundry = {};
      g.Actor = undefined;
      g.ChatMessage = undefined;

      // Register during init while globalThis.canvas is still undefined
      registerPF1NextRuntime();
      expect(typeof hooks.renderChatMessageHTML).toBe("function");

      // Simulate Foundry ready populating globalThis.canvas AFTER init registration
      g.canvas = {
        tokens: {
          controlled: [{ id: "tok-ctrl-r14", name: "Seelah", actor: { id: "act-s", name: "Seelah", isOwner: true, applyDamage } }],
          placeables: [],
        },
      };

      const clickListeners: Array<(ev: unknown) => void> = [];
      const btn = {
        dataset: { action: "applyDamageNext", value: "9", ratio: "1" },
        disabled: false,
        classList: { add: vi.fn(), contains: () => false },
        closest: () => btn,
      };
      const htmlEl = {
        addEventListener: (ev: string, fn: (e: unknown) => void) => {
          if (ev === "click") clickListeners.push(fn);
        },
        querySelector: () => null,
        querySelectorAll: () => [],
      };
      hooks.renderChatMessageHTML!({ id: "msg-lazy-r14", flags: {} }, htmlEl);
      clickListeners[0]!({ target: btn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      await new Promise((r) => setTimeout(r, 10));

      expect(applyDamage).toHaveBeenCalledTimes(1);
      expect(applyDamage).toHaveBeenCalledWith(
        9,
        expect.objectContaining({
          appliedOpsUpdate: expect.objectContaining({
            ids: expect.objectContaining({ "msg-lazy-r14|apply-damage|-|act-s|-": expect.any(Number) }),
            prunedBefore: 0,
          }),
        }),
      );
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete g[k];
        else g[k] = v;
      }
    }
  });

  it("deletes a delayed client GM snapshot when deleteChatMessage fires while settings.set is still in flight", async () => {
    clearGmSnapshotCache();
    let resolveFirstSet!: () => void;
    let setCalls = 0;
    let gmClientStore: Record<string, any> = {};
    const hooks: Record<string, (...args: unknown[]) => void> = {};
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Hooks: { on: (name, cb) => { hooks[name] = cb; return 1; } },
      game: {
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: [],
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: vi.fn(async (_ns: string, key: string, val: unknown) => {
            setCalls += 1;
            if (setCalls === 1) {
              await new Promise<void>((res) => { resolveFirstSet = res; });
            }
            if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
          }),
        },
      },
    };

    registerPF1NextRuntime(gmRuntime);
    const gmRes = resolveAction({
      actionName: "Longsword",
      attackerName: "GM Knight",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 9, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-t1", name: "Guard", ac: 14, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([10]),
    });

    // Kick off delayed client-store write
    cacheGmAttackSnapshot("msg-race-r14", gmRes, [], gmRuntime);
    await new Promise((r) => setTimeout(r, 5));

    // Parent attack card is deleted BEFORE settings.set resolves
    hooks.deleteChatMessage!({ id: "msg-race-r14", flags: { "pf1-next": { type: "strike-attack" } } });

    // Now the delayed write finishes -> queued discard removes it immediately so zero orphans survive!
    resolveFirstSet();
    await new Promise((r) => setTimeout(r, 20));

    expect(gmClientStore["msg-race-r14"]).toBeUndefined();
  });

  it("blocks Apply clicks on cards flagged with ammoCommitFailed: true", async () => {
    const warnSpy = vi.fn();
    const applyDamage = vi.fn(async () => true);
    const hooks: Record<string, (...args: unknown[]) => void> = {};
    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Hooks: { on: (name, cb) => { hooks[name] = cb; return 1; } },
      game: {
        user: {
          id: "u-1",
          isGM: true,
          targets: new Set([{ actor: { id: "a", name: "Goblin", isOwner: true, applyDamage } }]),
        },
      } as unknown as FoundryRuntimeAdapter["game"],
      ui: { notifications: { info: vi.fn(), warn: warnSpy } },
    };
    registerPF1NextRuntime(runtime);

    const clickListeners: Array<(ev: unknown) => void> = [];
    const btn = {
      dataset: { action: "applyDamageNext", value: "8", ratio: "1" },
      disabled: false,
      closest: () => btn,
    };
    const htmlEl = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (ev === "click") clickListeners.push(fn);
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    hooks.renderChatMessageHTML!(
      { id: "msg-inert-r14", flags: { "pf1-next": { type: "strike-attack", ammoCommitFailed: true } } },
      htmlEl,
    );
    clickListeners[0]!({ target: btn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 10));

    expect(applyDamage).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("ammunition debit failed"));
  });

  it("skips create-hook replay for live GM-authored rolls and marks late non-authoritative GM view replays", async () => {
    clearGmSnapshotCache();
    const created: Array<Record<string, unknown>> = [];
    const renderSpy = vi.fn(async (_tpl: string, data: Record<string, unknown>) => JSON.stringify(data));
    const goblinToken = {
      id: "tok-g-late",
      name: "Goblin",
      document: { id: "tok-g-late", uuid: "Scene.s1.Token.tok-g-late" },
      actor: {
        id: "act-g-late",
        name: "Goblin",
        system: { attributes: { ac: { normal: { total: 14 }, touch: { total: 12 }, flatFooted: { total: 12 } } }, traits: {} },
        items: [],
      },
    };
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: { id: "gm-self", isGM: true },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-self", isGM: true }] },
        messages: created,
      },
      ChatMessage: {
        create: vi.fn(async (data: Record<string, unknown>) => {
          const rec = { id: `snap-${created.length + 1}`, ...data };
          created.push(rec);
          return rec;
        }),
        getWhisperRecipients: () => [{ id: "gm-self" }],
      },
      fromUuidSync: (u) => (u === "Scene.s1.Token.tok-g-late" ? goblinToken : null),
      foundry: { applications: { handlebars: { renderTemplate: renderSpy } } },
    };

    // 1. Live GM-authored card is skipped by create-hook (no race with cacheGmAttackSnapshot)
    const skipped = await captureGmAttackSnapshotOnCreate(
      {
        id: "msg-gm-own",
        author: { id: "gm-self" },
        flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true, gmReplay: { actionInput: { actionName: "Sword", attackerName: "GM", attackKind: "melee", baseAttackBonus: 5, damageInstances: [{ fixedAmount: 5, damageType: "slashing", category: "weapon-base" }] }, hadTarget: true }, targetTokenUuid: "Scene.s1.Token.tok-g-late" } },
      },
      gmRuntime,
    );
    expect(skipped).toBe(false);
    expect(created).toHaveLength(0);

    // 2. Late non-authoritative render replay (no attack-time snapshot) discloses "Defenses captured at GM view time"
    let renderedHtml = "";
    await hydrateAttackCardForViewer(
      {
        id: "msg-late-replay",
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: true,
            targetTokenUuid: "Scene.s1.Token.tok-g-late",
            gmReplay: {
              actionInput: { actionName: "Sword", attackerName: "Player", attackKind: "melee", baseAttackBonus: 6, damageInstances: [{ fixedAmount: 7, damageType: "slashing", category: "weapon-base" }] },
              recordedAttacks: [{ d20: 12, concealmentRolls: [], damageDice: [], manyshotSecondaryDamageDice: [] }],
              hadTarget: true,
            },
          },
        },
      },
      {
        querySelector: () => ({ set outerHTML(v: string) { renderedHtml = v; } }),
        querySelectorAll: () => [],
      },
      gmRuntime,
    );
    const parsed = JSON.parse(renderedHtml) as { tacticalTags?: string[] };
    expect(parsed.tacticalTags).toContain("Defenses captured at GM view time");
  });

  it("writes native BuffModel { value, units } duration on fallback condition buffs and preserves unparseable caveat", async () => {
    const infoSpy = vi.fn();
    const createEmbeddedDocuments = vi.fn(async () => [{ id: "buff-1" }]);
    const fallbackActor = { id: "act-fb-r14", name: "Guard", isOwner: true, createEmbeddedDocuments };
    const runtime = {
      CONFIG: { time: { roundTime: 6 } },
      game: { user: { isGM: true, targets: new Set([{ actor: fallbackActor }]) } },
      ui: { notifications: { info: infoSpy, warn: vi.fn(), error: vi.fn() } },
    };

    await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "shaken", duration: "2 rounds" },
      runtime as never,
    );
    expect(createEmbeddedDocuments).toHaveBeenCalledWith("Item", [
      expect.objectContaining({
        type: "buff",
        system: expect.objectContaining({ duration: { value: "2", units: "round" } }),
      }),
    ]);
    expect(infoSpy).toHaveBeenCalledWith("Applied shaken (2 rounds) to 1 target(s).");

    createEmbeddedDocuments.mockClear();
    infoSpy.mockClear();
    await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "shaken", duration: "1d4 rounds" },
      runtime as never,
    );
    expect(infoSpy).toHaveBeenCalledWith("Applied shaken (track duration: 1d4 rounds) to 1 target(s).");
  });

  it("preserves limited-pool DR poolMax in extractActorDefenses", () => {
    const defs = extractActorDefenses({
      pf1eNext: {
        stage4: {
          derived: {
            defenses: {
              dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 100 }],
            },
          },
        },
      },
      system: { traits: {} },
    });
    expect(defs.dr).toEqual([
      expect.objectContaining({ value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 100, poolRemaining: 100 }),
    ]);
  });

  it("blocks Apply clicks and disables buttons while ammoCommitPending is true and renders a cancelled banner on ammoCommitFailed", async () => {
    const warnSpy = vi.fn();
    const applyDamage = vi.fn(async () => true);
    const hooks: Record<string, (...args: unknown[]) => void> = {};
    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Hooks: { on: (name, cb) => { hooks[name] = cb; return 1; } },
      game: {
        user: {
          id: "gm-1",
          isGM: true,
          targets: new Set([{ actor: { id: "a", name: "Goblin", isOwner: true, applyDamage } }]),
        },
      } as unknown as FoundryRuntimeAdapter["game"],
      ui: { notifications: { info: vi.fn(), warn: warnSpy } },
    };
    registerPF1NextRuntime(runtime);

    // 1. ammoCommitPending disables button for GM and blocks click handler before debit resolves
    const pendingBtn = {
      dataset: { action: "applyDamageNext", value: "9", ratio: "1" },
      disabled: false,
      setAttribute: vi.fn(),
      closest: () => pendingBtn,
    };
    const clickListeners: Array<(ev: unknown) => void> = [];
    const pendingHtml = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (ev === "click") clickListeners.push(fn);
      },
      querySelector: () => null,
      querySelectorAll: () => [pendingBtn],
    };
    hooks.renderChatMessageHTML!(
      { id: "msg-pend-r15", flags: { "pf1-next": { type: "strike-attack", ammoCommitPending: true } } },
      pendingHtml,
    );
    expect(pendingBtn.disabled).toBe(true);
    // Even if clicked before disabled attribute took effect, click handler refuses
    pendingBtn.disabled = false;
    clickListeners[0]!({ target: pendingBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 10));
    expect(applyDamage).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("still completing"));

    // 2. ammoCommitFailed disables Apply buttons AND injects a cancelled warning banner on the card
    const failedBtn = { dataset: { action: "applyDamageNext" }, disabled: false, setAttribute: vi.fn() };
    const insertedHtml: string[] = [];
    const failedCount = pruneUnauthorizedChatButtons(
      {
        querySelector: () => ({
          querySelector: () => null,
          insertAdjacentHTML: (_pos: string, html: string) => insertedHtml.push(html),
        }),
        querySelectorAll: () => [failedBtn],
      },
      { id: "msg-fail-r15", flags: { "pf1-next": { type: "strike-attack", ammoCommitFailed: true } } },
      runtime,
    );
    expect(failedCount).toBe(1);
    expect(failedBtn.disabled).toBe(true);
    expect(insertedHtml[0]).toContain("Cancelled: ammunition debit failed");
  });

  it("uses deterministic fallback RNG on late GM replay when a miss flips to hit and records untargetedCritDamageDice", async () => {
    // 1. Untargeted critical threat records untargetedCritDamageDice so replay reproduces exact crit damage
    const untargeted = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      critThreatMin: 19,
      critMultiplier: 2,
      damageInstances: [{ formula: "1d8", flatBonus: 4, damageType: "slashing", category: "weapon-base" }],
      target: null,
      rng: createSequenceRng([20, 14, 6, 3, 7]),
    });
    expect(untargeted.attacks[0]?.untargetedCritDamage).toBeTruthy();
    const origCritDmg = untargeted.attacks[0]!.untargetedCritDamage!.finalHpDamage;
    expect(
      Object.values(untargeted.recordedAttacks?.[0]?.untargetedCritDamageDiceByKey ?? {}).flat().length,
    ).toBeGreaterThan(0);
    expect(untargeted.recordedAttacks?.[0]?.untargetedCritDamageDice).toBeUndefined();

    for (let run = 0; run < 5; run += 1) {
      const replayedUntargeted = resolveAction({
        actionName: "Longsword",
        attackerName: "Valeros",
        attackKind: "melee",
        baseAttackBonus: 6,
        critThreatMin: 19,
        critMultiplier: 2,
        damageInstances: [{ formula: "1d8", flatBonus: 4, damageType: "slashing", category: "weapon-base" }],
        target: null,
        recordedAttacks: untargeted.recordedAttacks,
        rng: createSequenceRng([], (s) => Math.max(1, Math.ceil(s / 2))),
      });
      expect(replayedUntargeted.attacks[0]!.untargetedCritDamage!.finalHpDamage).toBe(origCritDmg);
    }

    // 2. Late GM render replay where AC dropped (miss -> hit, unrecorded damage die) is 100% deterministic (never Math.random!)
    const goblinToken = {
      id: "tok-det-r15",
      name: "Goblin",
      document: { id: "tok-det-r15", uuid: "Scene.s1.Token.tok-det-r15" },
      actor: {
        id: "act-det-r15",
        name: "Goblin",
        system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: {} },
        items: [],
      },
    };
    const totals = new Set<number>();
    for (let run = 0; run < 10; run += 1) {
      clearGmSnapshotCache();
      let rendered = "";
      const gmRuntime: FoundryRuntimeAdapter = {
        systemId: "pf1-next",
        game: { user: { id: "gm-1", isGM: true }, messages: [] },
        fromUuidSync: (u) => (u === "Scene.s1.Token.tok-det-r15" ? goblinToken : null),
        foundry: { applications: { handlebars: { renderTemplate: async (_t, d) => JSON.stringify(d) } } },
      };
      await hydrateAttackCardForViewer(
        {
          id: `msg-det-${run}`,
          flags: {
            "pf1-next": {
              type: "strike-attack",
              gmPrivacyMode: true,
              targetTokenUuid: "Scene.s1.Token.tok-det-r15",
              gmReplay: {
                actionInput: {
                  actionName: "Longsword",
                  attackerName: "Valeros",
                  attackKind: "melee",
                  baseAttackBonus: 6,
                  damageInstances: [{ formula: "1d8", flatBonus: 2, damageType: "slashing", category: "weapon-base" }],
                },
                recordedAttacks: [{ d20: 10 }],
                hadTarget: true,
              },
            },
          },
        },
        { querySelector: () => ({ set outerHTML(v: string) { rendered = v; } }), querySelectorAll: () => [] },
        gmRuntime,
      );
      const parsed = JSON.parse(rendered) as { attacks?: Array<{ finalDamage?: number }> };
      totals.add(parsed.attacks?.[0]?.finalDamage ?? -1);
    }
    // Every single replay produces the exact deterministic ceil(8/2)+2 = 6 total!
    expect([...totals]).toEqual([6]);
  });

  it("preserves per-instance damage dice (damageDiceByKey) when a confirmed crit flips to a normal hit on replay", () => {
    // Flaming Longsword: d20=20 (threat), confirm=14 (hits AC 15), base 1d8=5, crit 1d8=7, fire 1d6=3
    const instances = [
      { formula: "1d8", damageType: "slashing", category: "weapon-base" as const },
      { formula: "1d6", damageType: "fire", category: "elemental" as const },
    ];
    const orig = resolveAction({
      actionName: "Flaming Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      critThreatMin: 19,
      critMultiplier: 2,
      damageInstances: instances,
      target: { tokenId: "tok-g", name: "Goblin", ac: 15, touchAc: 10, flatFootedAc: 12 },
      rng: createSequenceRng([20, 14, 5, 7, 3]),
    });
    expect(orig.attacks[0]?.hitStatus).toBe("critical-hit");
    expect(orig.recordedAttacks?.[0]?.damageDiceByKey).toEqual({ "0:base": [5], "0:crit": [7], "1:base": [3] });

    // AC rises to 25 -> nat 20 still hits, confirm 14+6=20 misses AC 25 -> normal hit!
    // Base slashing MUST stay 5 AND fire MUST stay 3 (NOT 7 from the skipped crit die!).
    const replayed = resolveAction({
      actionName: "Flaming Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      critThreatMin: 19,
      critMultiplier: 2,
      damageInstances: instances,
      target: { tokenId: "tok-g", name: "Goblin", ac: 25, touchAc: 10, flatFootedAc: 12 },
      recordedAttacks: orig.recordedAttacks,
      rng: createSequenceRng([], (s) => Math.max(1, Math.ceil(s / 2))),
    });
    expect(replayed.attacks[0]?.hitStatus).toBe("hit");
    const lines = replayed.attacks[0]?.damage?.auditLines ?? [];
    expect(lines.find((l) => l.damageType === "slashing")?.finalAmount).toBe(5);
    expect(lines.find((l) => l.damageType === "fire")?.finalAmount).toBe(3);
  });

  it("enforces finite DR pools across multi-attack volleys and multi-group Apply with exact engine-to-Apply parity", () => {
    // Target has DR 10/adamantine with a remaining pool of 2 (e.g., nearly exhausted Stoneskin)
    const token = {
      id: "tok-stone-r15",
      name: "Stoneskin Guard",
      document: { id: "tok-stone-r15", uuid: "Scene.s1.Token.tok-stone-r15" },
      actor: {
        id: "act-stone-r15",
        name: "Stoneskin Guard",
        pf1eNext: {
          stage4: {
            derived: {
              defenses: {
                dr: [{ id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 2 }],
              },
            },
          },
        },
        system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: {} },
        items: [],
      },
    };
    const targetProfile = buildTargetCombatProfileFromToken(token);
    const engineRes = resolveAction({
      actionName: "Longsword",
      attackerName: "Valeros",
      attackKind: "melee",
      baseAttackBonus: 6,
      fullAttack: true,
      attacks: [
        { label: "1st", iterativePenalty: 0 },
        { label: "2nd", iterativePenalty: -5 },
      ],
      damageInstances: [{ fixedAmount: 15, damageType: "slashing", category: "weapon-base" }],
      target: targetProfile,
      rng: createSequenceRng([15, 15]),
    });
    // Hit 1 absorbs 2 (deals 13); Hit 2 has 0 pool left (deals 15) -> total 28!
    expect(engineRes.attacks[0]?.finalHpDamage).toBe(13);
    expect(engineRes.attacks[1]?.finalHpDamage).toBe(15);
    expect(engineRes.totalFinalHpDamage).toBe(28);

    // Apply path with 2 hitGroups of 15 MUST match exact 28 and report remainingAfter: 0!
    const defs = extractActorDefenses(token.actor);
    const applyRes = resolveIncomingDamage(
      {
        dr: defs.dr.map((d) => ({
          id: d.id,
          value: d.value,
          bypassLogic: d.bypassLogic,
          bypassTraits: [...d.bypassTraits],
          poolMax: d.poolMax ?? null,
          poolRemaining: d.poolRemaining ?? null,
          sourceLabel: d.sourceLabel ?? "DR",
        })),
        energyResistance: new Map(),
        hardness: 0,
        damageImmunities: new Set(),
        conditionImmunities: new Set(),
        vulnerabilities: new Set(),
      },
      [
        { amount: 15, damageType: "slashing", hitGroup: 0 },
        { amount: 15, damageType: "slashing", hitGroup: 1 },
      ],
    );
    expect(applyRes.totalDamage).toBe(28);
    expect(applyRes.instances[0]?.finalAmount).toBe(13);
    expect(applyRes.instances[1]?.finalAmount).toBe(15);
    expect(applyRes.drPoolUpdates?.[0]?.remainingAfter).toBe(0);
  });

  it("rejects late cacheGmAttackSnapshot after deleteChatMessage marks a parent deleted and protects live-gm precedence", async () => {
    clearGmSnapshotCache();
    const createSpy = vi.fn(async (d: Record<string, unknown>) => ({ id: "snap-should-not-exist", ...d }));
    const hooks: Record<string, (...args: unknown[]) => void> = {};
    const gmRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Hooks: { on: (name, cb) => { hooks[name] = cb; return 1; } },
      game: {
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
        messages: [],
      },
      ChatMessage: { create: createSpy, getWhisperRecipients: () => [{ id: "gm-1" }] },
    };
    registerPF1NextRuntime(gmRuntime);

    // Delete parent BEFORE live snapshot publication runs
    hooks.deleteChatMessage!({ id: "msg-del-first-r15", flags: { "pf1-next": { type: "strike-attack" } } });

    const res = resolveAction({
      actionName: "Longsword",
      attackerName: "GM",
      attackKind: "melee",
      baseAttackBonus: 6,
      damageInstances: [{ fixedAmount: 8, damageType: "slashing", category: "weapon-base" }],
      target: { tokenId: "tok-g", name: "Goblin", ac: 12, touchAc: 10, flatFootedAc: 12 },
      gmPrivacyMode: true,
      rng: createSequenceRng([12]),
    });
    cacheGmAttackSnapshot("msg-del-first-r15", res, [], gmRuntime);
    await new Promise((r) => setTimeout(r, 15));

    expect(createSpy).not.toHaveBeenCalled();
  });

  it("writes native BuffModel conditions and refreshes duration on both creation and re-application of fallback condition buffs", async () => {
    const infoSpy = vi.fn();
    const existingBuffUpdates: Array<{ patch: Record<string, unknown>; context?: Record<string, unknown> }> = [];
    const createdBuffs: Array<Record<string, unknown>> = [];
    const actorItems: Array<Record<string, unknown>> = [];
    const fallbackActor: Record<string, unknown> = {
      id: "act-fb-upd-r15",
      name: "Guard",
      isOwner: true,
      items: actorItems,
      createEmbeddedDocuments: vi.fn(async (_t: string, docs: Array<Record<string, unknown>>) => {
        for (const d of docs) {
          const rec = {
            id: `buff-${actorItems.length + 1}`,
            ...d,
            update: vi.fn(async (patch: Record<string, unknown>, context?: Record<string, unknown>) => {
              existingBuffUpdates.push({ patch, context });
            }),
          };
          createdBuffs.push(rec);
          actorItems.push(rec);
        }
        return createdBuffs;
      }),
    };
    const runtime = {
      CONFIG: { time: { roundTime: 6 } },
      game: {
        time: { worldTime: 120 },
        user: { isGM: true, targets: new Set([{ actor: fallbackActor }]) },
      },
      ui: { notifications: { info: infoSpy, warn: vi.fn() } },
    };

    // 1. Creation writes native `conditions: ["shaken"]` and valid BuffModel `duration` (no stripped `start` subfield)
    await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "shaken", duration: "2 rounds" },
      runtime as never,
    );
    expect(createdBuffs).toHaveLength(1);
    expect((createdBuffs[0] as { system?: Record<string, unknown> }).system).toMatchObject({
      active: true,
      conditions: ["shaken"],
      duration: { value: "2", units: "round" },
    });

    // 2. Re-application updates existing buff with BOTH conditions, 3-round duration, and `pf1NextRefreshDuration: true`!
    (runtime.game.time as { worldTime: number }).worldTime = 132;
    await handlePF1NextChatAction(
      { action: "applyConditionNext", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: "shaken", duration: "3 rounds" },
      runtime as never,
    );
    expect(existingBuffUpdates).toHaveLength(1);
    expect((existingBuffUpdates[0]!.patch as { system?: Record<string, unknown> }).system).toMatchObject({
      active: true,
      conditions: ["shaken"],
      duration: { value: "3", units: "round" },
    });
    expect(existingBuffUpdates[0]!.context).toEqual({ pf1NextRefreshDuration: true });
  });

  it("debits finite DR pools on normal GM pre-mitigated Apply clicks including 0-net Apply (Absorb)", async () => {
    clearGmSnapshotCache();
    const applyCalls: Array<{ amount: number; opts?: Record<string, unknown> }> = [];
    const targetActor: Record<string, unknown> = {
      id: "act-gm-pool",
      name: "Seelah",
      isOwner: true,
      system: { attributes: { hp: { value: 50, max: 50, temp: 0 } } },
      applyDamage: vi.fn(async (amount: number, opts?: Record<string, unknown>) => {
        applyCalls.push({ amount, opts });
        return amount === 0 ? false : targetActor;
      }),
    };
    const targetToken = { id: "tok-gm-pool", document: { uuid: "Scene.s.Token.tok-gm-pool" }, actor: targetActor };

    // Resolve an attack against Stoneskin DR 10/adamantine (pool 20) where Attack 1 hits for 8 (0 net, 8 absorbed)
    const res = resolveAction({
      actionName: "Longsword",
      attackerName: "Orc",
      attackKind: "melee",
      baseAttackBonus: 10,
      critThreatMin: 20,
      critMultiplier: 2,
      damageInstances: [{ formula: "1d8", flatBonus: 2, damageType: "slashing", category: "weapon-base" }],
      target: {
        tokenId: "tok-gm-pool",
        name: "Seelah",
        ac: 15,
        touchAc: 10,
        flatFootedAc: 15,
        cmd: 18,
        flatFootedCmd: 18,
        isFlatFooted: false,
        hasUncannyDodge: false,
        concealmentPercent: 0,
        invisible: false,
        defense: {
          dr: [{ id: "st-item-1:stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 20, sourceLabel: "Stoneskin" }],
        },
      },
      gmPrivacyMode: true,
      rng: createSequenceRng([15, 6]),
    });

    // 0-net fully-absorbed hit STILL enables Apply (Absorb) for GM with no ½ button!
    const gmCard = buildAttackChatCardContext(res, { isGM: true, targetOwnedByViewer: true, targetTokenUuid: targetToken.document.uuid });
    expect(gmCard.attacks[0]?.finalDamage).toBe(0);
    expect(gmCard.attacks[0]?.canApply).toBe(true);
    expect(gmCard.attacks[0]?.canApplyHalf).toBe(false);
    expect(gmCard.attacks[0]?.applyButtonLabel).toBe("Apply (Absorb)");

    // Cache GM snapshot (privacy mode: NO resolution in public message flags!)
    cacheGmAttackSnapshot("msg-gm-pool-1", res, []);

    const hooks: Record<string, Array<(...args: unknown[]) => unknown>> = {};
    const runtime: any = {
      systemId: "pf1-next",
      Hooks: {
        on: (ev: string, fn: (...args: unknown[]) => unknown) => {
          hooks[ev] = hooks[ev] ?? [];
          hooks[ev]!.push(fn);
        },
      },
      game: { user: { id: "gm-1", isGM: true }, messages: { contents: [] } },
      canvas: { tokens: { get: (id: string) => (id === "tok-gm-pool" ? targetToken : undefined), placeables: [targetToken], controlled: [] } },
      ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      foundry: { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article></article>") } } },
    };
    registerPF1NextRuntime(runtime);

    let clickHandler: ((ev: any) => void) | null = null;
    const btn: any = {
      disabled: false,
      dataset: {
        action: "applyDamageNext",
        attackIndex: "0",
        targetId: "tok-gm-pool",
        targetUuid: targetToken.document.uuid,
        value: "0",
        ratio: "1",
        preMitigated: "true",
      },
      classList: { add: vi.fn() },
      textContent: "Apply (Absorb)",
    };
    const root: any = {
      dataset: {},
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (ev: string, fn: (e: any) => void) => {
        if (ev === "click") clickHandler = fn;
      },
    };
    const msg = {
      id: "msg-gm-pool-1",
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: true,
          authoringGmSessionId: getLocalGmSessionId(runtime),
          targetTokenId: "tok-gm-pool",
          targetTokenUuid: targetToken.document.uuid,
          rawDamageInstancesByAttack: { "0": [{ amount: 8, damageType: "slashing" }] },
        },
      },
      setFlag: vi.fn(async () => undefined),
    };
    for (const h of hooks.renderChatMessageHTML ?? []) h(msg, root);
    expect(clickHandler).toBeTypeOf("function");

    clickHandler!({ preventDefault: vi.fn(), target: { closest: () => btn } });
    await new Promise((r) => setTimeout(r, 15));

    expect(applyCalls).toHaveLength(1);
    expect(applyCalls[0]!.amount).toBe(0);
    expect((applyCalls[0]!.opts?.defenseBreakdown as { drPoolUpdates?: Array<{ id: string; absorbed: number }> })?.drPoolUpdates?.[0]).toMatchObject({
      id: "st-item-1:stoneskin",
      absorbed: 8,
    });
    expect(btn.dataset.pf1Applied).toBe("true");
  });

  it("keeps live-gm snapshot over an earlier create-hook entry in client store priority ordering", async () => {
    clearGmSnapshotCache();
    const baseRes = resolveAction({
      actionName: "Longsword",
      attackerName: "GM",
      attackKind: "melee",
      baseAttackBonus: 6,
      critThreatMin: 20,
      critMultiplier: 2,
      damageInstances: [{ formula: "1d8", flatBonus: 2, damageType: "slashing", category: "weapon-base" }],
      target: null,
      rng: createSequenceRng([12, 5]),
    });
    const liveRes = { ...baseRes, actionName: "Longsword (Live GM)" };
    const hookRes = { ...baseRes, actionName: "Longsword (Create Hook)" };

    let gmClientStore: Record<string, any> = {
      "parent-prio-1": { authoritative: true, source: "create-hook", resolution: hookRes, tacticalTags: [], savedAt: 100 },
    };
    let renderedContext: any = null;
    const runtime: any = {
      systemId: "pf1-next",
      game: {
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { isSelf: true } },
        messages: { contents: [] },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? gmClientStore : undefined),
          set: async (_ns: string, key: string, val: unknown) => {
            if (key === "gmAttackSnapshots") gmClientStore = val as Record<string, any>;
          },
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_tpl: string, ctx: any) => {
              renderedContext = ctx;
              return "<article class=\"pf1-next-card\"></article>";
            }),
          },
        },
      },
    };

    // Live-GM supersedes create-hook; subsequent lower-priority create-hook CANNOT overwrite live-GM!
    await persistPrivateGmSnapshot(
      "parent-prio-1",
      { authoritative: true, source: "live-gm", resolution: liveRes, tacticalTags: [] },
      runtime,
    );
    await persistPrivateGmSnapshot(
      "parent-prio-1",
      { authoritative: true, source: "create-hook", resolution: hookRes, tacticalTags: [] },
      runtime,
    );
    clearGmSnapshotCache();
    const card = { outerHTML: "<article class=\"pf1-next-card\"></article>" };
    await hydrateAttackCardForViewer(
      { id: "parent-prio-1", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true, gmReplay: {} } } },
      { querySelector: () => card, querySelectorAll: () => [] },
      runtime,
    );
    expect(gmClientStore["parent-prio-1"]?.source).toBe("live-gm");
    expect(renderedContext?.actionName).toBe("Longsword (Live GM)");
  });

  it("shows a styled pending banner while ammo debit is in flight and lets GM override after 30s", () => {
    const inserted: string[] = [];
    const btn: any = { disabled: false, dataset: { action: "applyDamageNext" }, setAttribute: vi.fn() };
    const card: any = {
      querySelector: () => null,
      insertAdjacentHTML: (_pos: string, html: string) => inserted.push(html),
    };
    const root: any = {
      querySelector: () => card,
      querySelectorAll: () => [btn],
    };

    // Fresh pending (< 30s): disables button and injects styled waiting banner
    const freshMsg = {
      flags: { "pf1-next": { ammoCommitPending: true, ammoCommitPendingAt: Date.now() } },
    };
    const disabledFresh = pruneUnauthorizedChatButtons(root, freshMsg, { systemId: "pf1-next", game: { user: { isGM: true } } } as never);
    expect(disabledFresh).toBe(1);
    expect(btn.disabled).toBe(true);
    expect(inserted[0]).toContain("pf1-next-card__tactical is-warning");
    expect(inserted[0]).toContain("Ammunition debit in progress");

    // Stale pending (> 30s) for GM: leaves Apply enabled with timeout override cue
    btn.disabled = false;
    inserted.length = 0;
    const staleMsg = {
      flags: { "pf1-next": { ammoCommitPending: true, ammoCommitPendingAt: Date.now() - 45_000 } },
    };
    const disabledStale = pruneUnauthorizedChatButtons(root, staleMsg, { systemId: "pf1-next", game: { user: { isGM: true } } } as never);
    expect(disabledStale).toBe(0);
    expect(btn.disabled).toBe(false);
    expect(inserted[0]).toContain("GM may click Apply to override");
  });

  it("persists GM attack snapshots in private user-scoped setting without creating whispered ChatMessages", async () => {
    clearGmSnapshotCache();
    let storedSnapshots: Record<string, unknown> = {};
    const createMsgSpy = vi.fn(async () => ({ id: "should-not-exist" }));
    const setSettingSpy = vi.fn(async (_ns: string, _key: string, val: Record<string, unknown>) => {
      storedSnapshots = val;
    });
    const runtime: any = {
      systemId: "pf1-next",
      ChatMessage: { create: createMsgSpy },
      game: {
        user: { id: "gm-priv", isGM: true },
        users: { activeGM: { isSelf: true } },
        messages: { contents: [] },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? storedSnapshots : undefined),
          set: setSettingSpy,
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_tpl: string, ctx: any) => `<article data-target="${ctx.targetName}"></article>`),
          },
        },
      },
    };

    const res: any = {
      actionName: "Bastard Sword",
      targetName: "Xanthir Secret Boss",
      attacks: [],
      shadowedModifiers: [],
      triggeredConditions: [],
      notes: [],
      totalDamage: 14,
      hitsCount: 1,
      critsCount: 0,
      recordedAttacks: [],
    };
    cacheGmAttackSnapshot("msg-priv-1", res, ["Flanking"], runtime);
    await new Promise((r) => setTimeout(r, 20));
    expect(createMsgSpy).not.toHaveBeenCalled();
    expect(setSettingSpy).toHaveBeenCalledTimes(1);
    expect(storedSnapshots["msg-priv-1"]).toBeDefined();

    // Simulate full browser reload by clearing in-memory cache; hydration restores from private user setting!
    clearGmSnapshotCache();
    const card = { outerHTML: "" };
    await hydrateAttackCardForViewer(
      { id: "msg-priv-1", flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: true, gmReplay: {} } } },
      { querySelector: () => card, querySelectorAll: () => [] },
      runtime,
    );
    expect(card.outerHTML).toContain("Xanthir Secret Boss");

    // Deleting parent message discards the entry cleanly from private user setting
    await discardGmAttackSnapshot("msg-priv-1", runtime);
    expect(storedSnapshots["msg-priv-1"]).toBeUndefined();
  });

  it("matches nested-bracket PF1e-Next @Damage[10d6[fire]] while letting legacy @Damage[10;nonlethal] pass through", async () => {
    const enricher = createPF1NextTextEnricher(() => false);
    const typedMatches = Array.from("@Damage[10d6[fire]]".matchAll(enricher.pattern));
    expect(typedMatches).toHaveLength(1);
    const typedRendered = await enricher.enricher(typedMatches[0]!);
    expect(String(typedRendered)).toContain("pf1-next-damage");
    expect(String(typedRendered)).toContain("10d6");

    const legacyMatches = Array.from("@Damage[10;nonlethal]".matchAll(enricher.pattern));
    expect(legacyMatches).toHaveLength(1);
    const legacyRendered = await enricher.enricher(legacyMatches[0]!);
    expect(legacyRendered).toBeNull();
  });

  it("hydrates private GM spell snapshots, verifies socket ownership on quiet PC save rolls, and resolves GM Roll NPC Saves + Apply All + Stop Bleed", async () => {
    clearGmSnapshotCache();
    const resolution = resolveSpellCast({
      id: "spell-fb",
      spellName: "Fireball",
      spellLevel: 3,
      caster: { id: "wiz-1", name: "Ezren", casterLevel: 10, spellPenetrationBonus: 0, isNpc: false },
      sr: false,
      save: { type: "ref", dc: 18, effect: "half" },
      damageParts: [{ amount: 30, damageType: "fire" }],
      saveResolutionMode: "auto-npc-prompt-pc",
      targets: [
        {
          id: "tok-pc",
          targetUuid: "Scene.sc1.Token.tok-pc",
          name: "Valeros",
          disposition: "friendly",
          sr: 0,
          saves: { fort: 8, ref: 6, will: 4 },
          defenses: { energyResistance: [{ energyType: "fire", value: 5 }] },
        },
        {
          id: "tok-rogue",
          targetUuid: "Scene.sc1.Token.tok-rogue",
          name: "Shadow Rogue",
          disposition: "hostile",
          sr: 0,
          saves: { fort: 4, ref: 15, will: 4 },
          defenses: { saveFeatures: { evasion: true, armorCategory: "light" } },
        },
      ],
      rng: () => 0.5, // d20 = 11
    });

    // PC starts pending; NPC Rogue auto-passed with Evasion -> 0 dmg!
    expect(resolution.outcomes[0]?.save?.status).toBe("pending");
    expect(resolution.outcomes[1]?.damage?.saveFeatureTriggered).toBe("evasion");
    expect(resolution.outcomes[1]?.finalHpDamage).toBe(0);

    const pcApplyDamage = vi.fn(async () => ({}));
    const pcSetCondition = vi.fn(async () => ({ bleed: false }));
    const pcUpdate = vi.fn(async () => ({}));
    const pcActor: Record<string, any> = {
      id: "act-pc",
      name: "Valeros",
      isOwner: true,
      testUserPermission: (user: any, level: number) => user?.id === "user-p1" && level <= 3,
      system: {
        attributes: { savingThrows: { fort: { total: 8 }, ref: { total: 6 }, will: { total: 4 } } },
      },
      applyDamage: pcApplyDamage,
      setCondition: pcSetCondition,
      update: pcUpdate,
    };

    const rogueApplyDamage = vi.fn(async () => ({}));
    const rogueActor: Record<string, any> = {
      id: "act-rogue",
      name: "Shadow Rogue",
      isOwner: true,
      system: { attributes: { savingThrows: { fort: { total: 4 }, ref: { total: 15 }, will: { total: 4 } } } },
      applyDamage: rogueApplyDamage,
    };

    const msgUpdate = vi.fn(async () => ({}));
    const spellMessage: Record<string, any> = {
      id: "msg-spell-1",
      content: "<div>redacted</div>",
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: true,
          authoringGmSessionId: getLocalGmSessionId(),
          spellName: "Fireball",
        },
      },
      update: msgUpdate,
    };

    const storedSnapshots: Record<string, unknown> = {};
    const gmRuntime: any = {
      systemId: "pf1-next",
      game: {
        user: { id: "user-gm", isGM: true, isActiveGM: true },
        users: {
          activeGM: { isSelf: true },
          get: (uid: string) =>
            uid === "user-p1"
              ? { id: "user-p1", isGM: false }
              : (uid === "user-intruder" ? { id: "user-intruder", isGM: false } : null),
        },
        messages: {
          contents: [spellMessage],
          get: (id: string) => (id === "msg-spell-1" ? spellMessage : null),
        },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? storedSnapshots : "gm-only"),
          set: vi.fn(async (_ns: string, _key: string, val: Record<string, unknown>) => {
            Object.assign(storedSnapshots, val);
          }),
        },
      },
      canvas: {
        tokens: {
          placeables: [
            { id: "tok-pc", document: { id: "tok-pc", uuid: "Scene.sc1.Token.tok-pc" }, actor: pcActor },
            { id: "tok-rogue", document: { id: "tok-rogue", uuid: "Scene.sc1.Token.tok-rogue" }, actor: rogueActor },
          ],
          controlled: [],
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_tpl: string, vm: any) =>
              `<article data-viewer="${vm.viewer}" data-rows="${vm.targets.length}">${vm.targets.map((t: any) => `${t.targetName}:${t.summaryText}:${t.finalHpDamage}`).join("|")}</article>`),
          },
        },
      },
      Roll: class FixedRoll {
        total = 14;
        async evaluate() { return this; }
      },
      ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
    };

    cacheGmSpellSnapshot("msg-spell-1", resolution, gmRuntime);

    // 1. GM hydration swaps in full Evasion breakdown privately
    const cardEl = { outerHTML: "" };
    await hydrateNextCardForViewer(
      spellMessage,
      { querySelector: () => cardEl, querySelectorAll: () => [] },
      gmRuntime,
    );
    expect(cardEl.outerHTML).toContain("Evasion");

    // 2. Unauthorized user spoofing Valeros's save over the socket MUST BE REJECTED!
    const spoofed = await handleSpellSaveSocketMessage(
      {
        eventType: "pf1NextSpellSaveRoll",
        messageId: "msg-spell-1",
        targetId: "tok-pc",
        targetUuid: "Scene.sc1.Token.tok-pc",
        natural: 20,
      },
      "user-intruder",
      gmRuntime,
    );
    expect(spoofed).toBe(false);

    // 3. Authorized owner user-p1 rolls d20 = 14 (+6 Ref = 20 vs DC 18 -> pass -> half 15 - ER 5 = 10 dmg) quietly in place!
    const legit = await handleSpellSaveSocketMessage(
      {
        eventType: "pf1NextSpellSaveRoll",
        messageId: "msg-spell-1",
        targetId: "tok-pc",
        targetUuid: "Scene.sc1.Token.tok-pc",
        natural: 14,
      },
      "user-p1",
      gmRuntime,
    );
    expect(legit).toBe(true);
    expect(msgUpdate).toHaveBeenCalled();

    // 4. GM clicks Apply All -> Valeros takes 10 (half minus Fire Resist 5), Shadow Rogue takes 0 (Evasion, no HP debit!)
    const applyAllRes = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-apply-all-damage",
        value: 0,
        ratio: 1,
        targetId: null,
        targetUuid: null,
        conditionId: null,
        duration: null,
        attackIndex: null,
        damageInstances: undefined,
      },
      spellMessage,
      gmRuntime,
    );
    expect(applyAllRes.applied).toBe(true);
    expect(pcApplyDamage).toHaveBeenCalledWith(
      10,
      expect.objectContaining({
        defenseBreakdown: {
          totalDamage: 10,
          instances: [{ damageType: "fire", finalAmount: 10 }],
        },
        appliedOpsUpdate: expect.objectContaining({
          ids: expect.objectContaining({ "msg-spell-1|apply-damage|-|act-pc|-": expect.any(Number) }),
          prunedBefore: 0,
        }),
      }),
    );
    expect(rogueApplyDamage).not.toHaveBeenCalled();

    // 5. Stop Bleed button clears bleed status and bleedAmount flag cleanly
    const stopBleed = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-stop-bleed",
        targetId: "tok-pc",
        targetUuid: "Scene.sc1.Token.tok-pc",
        value: 0,
        ratio: 1,
        conditionId: null,
        duration: null,
        attackIndex: null,
        damageInstances: undefined,
      },
      null,
      gmRuntime,
    );
    expect(stopBleed.applied).toBe(true);
    expect(pcSetCondition).toHaveBeenCalledWith("bleed", false);
    expect(pcUpdate).toHaveBeenCalledWith({ "flags.pf1-next.-=bleedAmount": null });
  });

  it("hardens socket spell saves (rejects missing sender, invalid d20, spoofed saveBonus, duplicate rerolls, and serializes concurrent PC saves) and refuses unowned Concentration checks", async () => {
    const { resolveSpellCast } = await import("../../module/combat-next/spell-resolver");
    const resolution = resolveSpellCast({
      id: "spell-cone",
      spellName: "Cone of Cold",
      spellLevel: 5,
      caster: { id: "npc-1", name: "Frost Witch", casterLevel: 10, spellPenetrationBonus: 0, isNpc: true },
      sr: false,
      save: { type: "ref", dc: 20, effect: "half" },
      damageParts: [{ amount: 40, damageType: "cold" }],
      saveResolutionMode: "auto-npc-prompt-pc",
      targets: [
        { id: "tok-p1", targetUuid: "Scene.s1.Token.tok-p1", name: "Valeros", disposition: "friendly", isNpc: false, saves: { fort: 8, ref: 4, will: 4 }, sr: 0 },
        { id: "tok-p2", targetUuid: "Scene.s1.Token.tok-p2", name: "Kyra", disposition: "friendly", isNpc: false, saves: { fort: 8, ref: 3, will: 10 }, sr: 0 },
      ],
    });

    const p1Actor = {
      id: "act-p1",
      name: "Valeros",
      system: { attributes: { savingThrows: { ref: { total: 4 } } } },
      testUserPermission: (u: any) => u?.id === "user-p1",
    };
    const p2Actor = {
      id: "act-p2",
      name: "Kyra",
      system: { attributes: { savingThrows: { ref: { total: 3 } } } },
      testUserPermission: (u: any) => u?.id === "user-p2",
    };

    const msgUpdate = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return {};
    });
    const spellMsg: Record<string, any> = {
      id: "msg-concurrent-1",
      content: "<div>initial</div>",
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: true,
          authoringGmSessionId: getLocalGmSessionId(),
          spellName: "Cone of Cold",
        },
      },
      update: msgUpdate,
    };
    const storedSnapshots: Record<string, unknown> = {};
    const warn = vi.fn();
    const gmRuntime: any = {
      systemId: "pf1-next",
      game: {
        user: { id: "user-gm", isGM: true, isActiveGM: true },
        users: {
          activeGM: { isSelf: true },
          get: (uid: string) =>
            uid === "user-p1"
              ? { id: "user-p1", isGM: false }
              : (uid === "user-p2" ? { id: "user-p2", isGM: false } : null),
        },
        messages: { contents: [spellMsg], get: (id: string) => (id === "msg-concurrent-1" ? spellMsg : null) },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? storedSnapshots : "gm-only"),
          set: vi.fn(async (_ns: string, _key: string, val: Record<string, unknown>) => {
            Object.assign(storedSnapshots, val);
          }),
        },
      },
      canvas: {
        tokens: {
          placeables: [
            { id: "tok-p1", document: { id: "tok-p1", uuid: "Scene.s1.Token.tok-p1" }, actor: p1Actor },
            { id: "tok-p2", document: { id: "tok-p2", uuid: "Scene.s1.Token.tok-p2" }, actor: p2Actor },
          ],
          controlled: [],
        },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async (_tpl: string, vm: any) =>
              vm.targets.map((t: any) => `${t.targetId}:${t.saveStatus}:${t.finalHpDamage}`).join("|")),
          },
        },
      },
      ui: { notifications: { info: vi.fn(), warn, error: vi.fn() } },
    };

    const gmRollSequence = [10, 18];
    let gmRollIdx = 0;
    gmRuntime.Roll = class SeqRoll {
      total: number;
      constructor() {
        this.total = gmRollSequence[gmRollIdx++] ?? 10;
      }
      async evaluate() { return this; }
    };

    await cacheGmSpellSnapshot("msg-concurrent-1", resolution, gmRuntime);

    // Reject missing sender, out-of-range d20 values, AND mismatched targetId/targetUuid spoofing!
    expect(await handleSpellSaveSocketMessage(
      { eventType: "pf1NextSpellSaveRoll", messageId: "msg-concurrent-1", targetId: "tok-p1", natural: 15 },
      undefined,
      gmRuntime,
    )).toBe(false);
    expect(await handleSpellSaveSocketMessage(
      { eventType: "pf1NextSpellSaveRoll", messageId: "msg-concurrent-1", targetId: "tok-p1", natural: 21 },
      "user-p1",
      gmRuntime,
    )).toBe(false);
    // P0-1 / Opus P1-1 spoof: user-p1 owns tok-p1 and tries to resolve tok-p2 by passing tok-p1's UUID!
    expect(await handleSpellSaveSocketMessage(
      {
        eventType: "pf1NextSpellSaveRoll",
        messageId: "msg-concurrent-1",
        targetId: "tok-p2",
        targetUuid: "Scene.s1.Token.tok-p1",
        natural: 1,
      },
      "user-p1",
      gmRuntime,
    )).toBe(false);

    // Failed message.update MUST NOT poison GM snapshot cache — retry succeeds cleanly!
    msgUpdate.mockRejectedValueOnce(new Error("temporary DB outage"));
    expect(await handleSpellSaveSocketMessage(
      { eventType: "pf1NextSpellSaveRoll", messageId: "msg-concurrent-1", targetId: "tok-p1", targetUuid: "Scene.s1.Token.tok-p1" },
      "user-p1",
      gmRuntime,
    )).toBe(false);
    expect(findPersistedGmSpellSnapshot("msg-concurrent-1", gmRuntime)!.outcomes.find((o) => o.targetId === "tok-p1")!.save?.status).toBe("pending");
    gmRollIdx = 0; // Reset GM sequence for retry

    // Concurrent saves from BOTH players: Valeros sends spoofed natural:20 + saveBonus:99 (BOTH ignored — GM rolls 10 + 4 = 14 -> fail -> 40 dmg!),
    // while GM rolls 18 (+3 = 21 -> pass -> 20 dmg!) for Kyra. BOTH must persist!
    const [r1, r2] = await Promise.all([
      handleSpellSaveSocketMessage(
        { eventType: "pf1NextSpellSaveRoll", messageId: "msg-concurrent-1", targetId: "tok-p1", targetUuid: "Scene.s1.Token.tok-p1", natural: 20, saveBonus: 99 },
        "user-p1",
        gmRuntime,
      ),
      handleSpellSaveSocketMessage(
        { eventType: "pf1NextSpellSaveRoll", messageId: "msg-concurrent-1", targetId: "tok-p2", targetUuid: "Scene.s1.Token.tok-p2", natural: 1 },
        "user-p2",
        gmRuntime,
      ),
    ]);
    expect(r1).toBe(true);
    expect(r2).toBe(true);

    const latestSnap = findPersistedGmSpellSnapshot("msg-concurrent-1", gmRuntime)!;
    const p1Out = latestSnap.outcomes.find((o) => o.targetId === "tok-p1")!;
    const p2Out = latestSnap.outcomes.find((o) => o.targetId === "tok-p2")!;
    expect(p1Out.save?.status).toBe("fail");
    expect(p1Out.save?.natural).toBe(10); // Spoofed natural:20 ignored!
    expect(p1Out.finalHpDamage).toBe(40); // Spoofed saveBonus:99 ignored!
    expect(p2Out.save?.status).toBe("pass");
    expect(p2Out.save?.natural).toBe(18);
    expect(p2Out.finalHpDamage).toBe(20);

    // Duplicate save reroll on already-resolved PC row MUST be rejected!
    expect(await handleSpellSaveSocketMessage(
      { eventType: "pf1NextSpellSaveRoll", messageId: "msg-concurrent-1", targetId: "tok-p1", targetUuid: "Scene.s1.Token.tok-p1" },
      "user-p1",
      gmRuntime,
    )).toBe(false);

    // Non-author player clicking save on a NON-PRIVATE GM card still routes over socket (never fails message.update)
    const emitted: unknown[] = [];
    const nonPrivatePlayerRes = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-save",
        targetId: "tok-p1",
        targetUuid: "Scene.s1.Token.tok-p1",
        value: 0,
        ratio: 1,
        conditionId: null,
        duration: null,
        attackIndex: null,
      },
      {
        id: "msg-nonpriv",
        author: { id: "user-gm" },
        flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: false, resolution } },
        update: vi.fn(async () => { throw new Error("players cannot edit GM messages"); }),
      },
      {
        systemId: "pf1-next",
        game: {
          user: { id: "user-p1", isGM: false },
          users: { activeGM: { id: "user-gm" } },
          socket: {
            emit: (_ch: string, payload: unknown) => {
              emitted.push(payload);
              const reqId = (payload as { requestId?: string })?.requestId;
              if (reqId) {
                queueMicrotask(() => {
                  handleSpellActionReplySocketMessage(
                    { eventType: "pf1NextSpellSaveRollReply", requestId: reqId, ok: true },
                    "user-gm",
                  );
                });
              }
            },
          },
        },
        canvas: {
          tokens: {
            placeables: [
              { id: "tok-p1", document: { id: "tok-p1", uuid: "Scene.s1.Token.tok-p1" }, actor: { ...p1Actor, isOwner: true } },
              { id: "tok-p2", document: { id: "tok-p2", uuid: "Scene.s1.Token.tok-p2" }, actor: { ...p2Actor, isOwner: false } },
            ],
            controlled: [],
          },
        },
        ui: gmRuntime.ui,
      },
    );
    expect(nonPrivatePlayerRes.applied).toBe(true);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).not.toHaveProperty("natural");
    expect(emitted[0]).not.toHaveProperty("saveBonus");

    // Concentration check with no owned caster/controlled token warns and returns applied: false
    const concRes = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-concentration",
        situation: "defensive",
        value: 0,
        ratio: 1,
        targetId: null,
        targetUuid: null,
        conditionId: null,
        duration: null,
        attackIndex: null,
        damageInstances: undefined,
      },
      null,
      gmRuntime,
    );
    expect(concRes.applied).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Select the caster"));
  });

  it("replays exact Cone geometry + wall LoE on GM create hook, keeps hidden apply receipts private, prunes NPC SR buttons, and binds turn-tick Stabilize/Extinguish/Confused actions", async () => {
    const { captureGmSpellSnapshotOnCreate } = await import("../../module/ux-next/foundry-bindings");
    const makeTok = (id: string, name: string, x: number, y: number, hidden = false) => ({
      id,
      center: { x, y },
      document: { id, uuid: `Scene.s1.Token.${id}`, name, hidden, disposition: -1, elevation: 0, level: "lvl-1" },
      actor: {
        id: `act-${id}`,
        name,
        type: "npc",
        system: { attributes: { savingThrows: { fort: { total: 4 }, ref: { total: 4 }, will: { total: 4 } }, sr: { total: 0 } } },
        applyDamage: vi.fn(async () => ({})),
        setCondition: vi.fn(async () => ({})),
        setConditions: vi.fn(async () => ({})),
      },
    });
    const inConeClear = makeTok("tok-in-cone", "Hidden Stalker", 250, 100, true);
    const behindCaster = makeTok("tok-behind", "Behind Ally", 20, 100, false);
    const behindWall = makeTok("tok-walled", "Walled Goblin", 300, 120, true);

    const stored: Record<string, any> = {};
    const setFlagSpy = vi.fn(async () => ({}));
    const replayMsg: Record<string, any> = {
      id: "msg-cone-replay",
      author: { id: "user-p1" },
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: true,
          spellName: "Cone of Cold",
          spellReplay: {
            spellId: "cone-of-cold",
            spellName: "Cone of Cold",
            spellLevel: 5,
            caster: { id: "pc-1", name: "Ezren", casterLevel: 10, spellPenetrationBonus: 0, isNpc: false },
            sr: false,
            save: { type: "ref", dc: 19, effect: "half" },
            rawDamageParts: [{ amount: 30, damageType: "cold" }],
            visibleTargetRefs: [],
            regionGeometry: {
              type: "cone",
              x: 100,
              y: 100,
              radius: 300,
              angle: 90,
              rotation: 0, // Facing East (+X)
              distanceFt: 60,
              pxPerFt: 5,
              originElevationFt: 0,
              levelId: "lvl-1",
              sceneId: "s1",
            },
          },
        },
      },
      update: vi.fn(async () => ({})),
      setFlag: setFlagSpy,
    };

    const gmRuntime: any = {
      systemId: "pf1-next",
      CONFIG: {
        Canvas: {
          polygonBackends: {
            move: {
              // Wall blocks anything past x >= 280
              testCollision: (_orig: any, target: any) => target.x >= 280,
            },
          },
        },
      },
      game: {
        user: { id: "user-gm", isGM: true, isActiveGM: true },
        users: { activeGM: { isSelf: true } },
        messages: { contents: [replayMsg], get: (id: string) => (id === "msg-cone-replay" ? replayMsg : null) },
        settings: {
          settings: new Set(["pf1-next.gmAttackSnapshots"]),
          get: (_ns: string, key: string) => (key === "gmAttackSnapshots" ? stored : "gm-only"),
          set: vi.fn(async (_ns: string, _key: string, val: Record<string, unknown>) => {
            Object.assign(stored, val);
          }),
        },
      },
      canvas: {
        scene: { id: "s1" },
        walls: { placeables: [{ id: "wall-1" }] },
        tokens: { placeables: [inConeClear, behindCaster, behindWall], controlled: [] },
      },
      foundry: {
        applications: {
          handlebars: {
            renderTemplate: vi.fn(async () => "<div>updated</div>"),
          },
        },
      },
      Roll: class FixedRoll {
        total = 18;
        async evaluate() { return this; }
      },
      ui: { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
    };

    await captureGmSpellSnapshotOnCreate(replayMsg, gmRuntime);
    const snap = findPersistedGmSpellSnapshot("msg-cone-replay", gmRuntime)!;
    // ONLY inConeClear is hit — behindCaster (behind cone) and behindWall (blocked by LoE) are excluded!
    expect(snap.outcomes.map((o) => o.targetId)).toEqual(["tok-in-cone"]);

    // Apply All on hidden target MUST NOT publish hidden token ID into public message appliedButtons flag!
    const applyRes = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-apply-all-damage",
        targetId: null,
        targetUuid: null,
        attackIndex: null,
        value: 0,
        ratio: 1,
        conditionId: null,
        duration: null,
      },
      replayMsg,
      gmRuntime,
    );
    expect(applyRes.applied).toBe(true);
    expect(setFlagSpy).not.toHaveBeenCalled();
    expect(stored["msg-cone-replay"]?.appliedButtons).toBeDefined();

    // pruneUnauthorizedChatButtons hides `pf1-next-sr` for players on NPC casts
    const srBtn: any = { dataset: { action: "pf1-next-sr" }, disabled: false, hidden: false, setAttribute: vi.fn() };
    pruneUnauthorizedChatButtons(
      { querySelectorAll: () => [srBtn] },
      { flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true, spellReplay: { caster: { name: "Caster" } } } } },
      { systemId: "pf1-next", game: { user: { isGM: false } } },
    );
    expect(srBtn.hidden).toBe(true);

    // Bound Stabilize, Extinguish, and Confused actions target the bound token (not controlled) and commit condition changes!
    const stabilizeRes = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-check",
        targetId: "tok-in-cone",
        targetUuid: "Scene.s1.Token.tok-in-cone",
        checkType: "con",
        checkAction: "stabilize",
        dc: 12,
        attackIndex: null,
        value: null,
        ratio: 1,
        conditionId: null,
        duration: null,
      },
      null,
      gmRuntime,
    );
    expect(stabilizeRes.applied).toBe(true);
    expect(inConeClear.actor.setConditions).toHaveBeenCalledWith({ dying: false, stable: true });

    const extinguishRes = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-check",
        targetId: "tok-in-cone",
        targetUuid: "Scene.s1.Token.tok-in-cone",
        checkType: "ref",
        checkAction: "extinguish",
        dc: 15,
        attackIndex: null,
        value: null,
        ratio: 1,
        conditionId: null,
        duration: null,
      },
      null,
      gmRuntime,
    );
    expect(extinguishRes.applied).toBe(true);
    expect(inConeClear.actor.setCondition).toHaveBeenCalledWith("burning", false);

    const confusedRes = await handlePF1NextSpellOrEnricherAction(
      {
        action: "pf1-next-confused",
        targetId: "tok-in-cone",
        targetUuid: "Scene.s1.Token.tok-in-cone",
        attackIndex: null,
        value: null,
        ratio: 1,
        conditionId: null,
        duration: null,
      },
      null,
      gmRuntime,
    );
    expect(confusedRes.applied).toBe(true);
    expect(gmRuntime.ui.notifications.info).toHaveBeenCalledWith(expect.stringContaining("Act normally"));
  });
});
