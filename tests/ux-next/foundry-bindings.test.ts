import { describe, expect, it, vi } from "vitest";
import {
  PF1_NEXT_TEMPLATE_PATHS,
  createPF1NextTextEnricher,
  extractChatActionPayload,
  handlePF1NextChatAction,
  registerPF1NextRuntime,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/foundry-bindings";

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
    const actor = { id: "npc-1", name: "Ogre", applyDamage, createEmbeddedDocuments };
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
});
