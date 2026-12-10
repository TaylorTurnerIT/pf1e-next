import { describe, expect, it, vi } from "vitest";
import {
  buildRegionShapeForTemplate,
  executeSpellCast,
  extractSpellActionProfile,
  rollSpellDamageParts,
  selectSelectiveExcludedIds,
} from "../../module/applications/actor/alt-spell-bridge.mjs";
import { buildSpellChatCardViewModel } from "../../module/combat-next/spell-resolver";
import {
  clearGmSnapshotCache,
  findPersistedGmSpellSnapshot,
} from "../../module/ux-next/foundry-bindings";

function makeSpellDoc(overrides: Record<string, any> = {}) {
  return {
    id: "spell-fireball",
    name: "Fireball",
    type: "spell",
    img: "icons/magic/fire/projectile-fireball-orange.webp",
    system: {
      level: 3,
      school: "evo",
      profile: "primary",
      sr: true,
      preparation: { value: 2, max: 2 },
      duration: { units: "inst", value: "" },
      actions: {
        act1: {
          name: "Cast",
          damage: {
            parts: [{ formula: "10d6", types: ["fire"] }],
          },
          save: {
            type: "ref",
            description: "Reflex half",
          },
          measureTemplate: {
            type: "circle",
            size: "20",
          },
        },
      },
      ...(overrides.system ?? {}),
    },
    flags: overrides.flags ?? {},
    update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
      if ("system.preparation.value" in patch) {
        this.system.preparation.value = patch["system.preparation.value"];
      }
      return this;
    }),
    ...overrides,
  };
}

function makeCasterActor(overrides: Record<string, any> = {}) {
  const actor: Record<string, any> = {
    id: "actor-ezren",
    uuid: "Actor.actor-ezren",
    name: "Ezren",
    type: "character",
    isOwner: true,
    system: {
      abilities: {
        int: { total: 20, mod: 5 },
        cha: { total: 12, mod: 1 },
        wis: { total: 14, mod: 2 },
      },
      attributes: {
        spells: {
          spellbooks: {
            primary: {
              cl: { total: 10 },
              ability: "int",
              spontaneous: false,
              spells: {
                spell3: { value: 3, max: 3 },
                spell5: { value: 2, max: 2 },
              },
            },
          },
        },
      },
      ...(overrides.system ?? {}),
    },
    items: overrides.items ?? [],
    update: vi.fn(async () => actor),
    ...overrides,
  };
  return actor;
}

function makeToken(id: string, name: string, opts: Record<string, any> = {}) {
  return {
    id,
    name,
    document: {
      id,
      uuid: `Scene.sc1.Token.${id}`,
      name,
      disposition: opts.disposition ?? -1,
      hidden: Boolean(opts.hidden),
      displayName: opts.displayName ?? 50,
      elevation: opts.elevation ?? 0,
      level: opts.level ?? null,
    },
    actor: {
      id: `act-${id}`,
      uuid: `Actor.act-${id}`,
      name,
      type: opts.actorType ?? "npc",
      isOwner: opts.isOwner ?? false,
      system: {
        attributes: {
          hp: { value: opts.hp ?? 40, max: opts.hp ?? 40 },
          sr: { total: opts.sr ?? 0 },
          savingThrows: {
            fort: { total: opts.fort ?? 4 },
            ref: { total: opts.ref ?? 4 },
            will: { total: opts.will ?? 4 },
          },
        },
        traits: {
          eres: { value: opts.er ?? [] },
          di: { value: opts.di ?? [] },
          dv: { value: opts.dv ?? [] },
        },
      },
      items: opts.items ?? [],
      ...(opts.actorExtra ?? {}),
    },
  };
}

describe("Alt Spell Bridge — Metamagic Math, Privacy Redaction, Templates & Rollback", () => {
  it("computes exact PF1e Empower (x1.5), Maximize, and CRB p. 131 non-stacking Maximize+Empower damage", async () => {
    // Constant RNG 0.5 -> d6 yields 4 each (10d6 = 40)
    const fixedRng = () => 0.5;
    const specs = [{ formula: "10d6", damageType: "fire" }];

    const normal = await rollSpellDamageParts(specs, { rng: fixedRng });
    expect(normal.totalRaw).toBe(40);

    const emp = await rollSpellDamageParts(specs, { isEmpowered: true, rng: fixedRng });
    expect(emp.totalRaw).toBe(60); // floor(40 * 1.5) = 60
    expect(emp.formulaLabel).toContain("(Emp)");

    const maxOnly = await rollSpellDamageParts(specs, { isMaximized: true, rng: fixedRng });
    expect(maxOnly.totalRaw).toBe(60); // 10 * 6 = 60
    expect(maxOnly.formulaLabel).toContain("(Max)");

    // CRB p. 131: Maximized (60) + half of separately rolled 10d6 (floor(40 * 0.5) = 20) = 80 (NEVER 1.5 * 60 = 90!)
    const maxEmp = await rollSpellDamageParts(specs, {
      isMaximized: true,
      isEmpowered: true,
      rng: fixedRng,
    });
    expect(maxEmp.totalRaw).toBe(80);
    expect(maxEmp.totalRaw).not.toBe(90);
    expect(maxEmp.formulaLabel).toContain("(Max + Emp)");
  });

  it("applies Heighten DC, Persistent double-save, Selective ally exclusion, and strict GM privacy on chat cards", async () => {
    clearGmSnapshotCache();
    const spell = makeSpellDoc();
    const caster = makeCasterActor();

    const allyPc = makeToken("tok-ally", "Valeros", { disposition: 1, actorType: "character", ref: 6 });
    const rogueNpc = makeToken("tok-rogue", "Shadow Rogue", {
      disposition: -1,
      ref: 14,
      items: [{ type: "feat", name: "Evasion" }],
    });
    const elementalNpc = makeToken("tok-elem", "Fire Elemental", {
      disposition: -1,
      ref: 2,
      di: ["fire"],
    });
    const hiddenGoblin = makeToken("tok-hidden", "Secret Assassin", {
      disposition: -2,
      hidden: true,
      ref: 2,
    });

    const createdMessages: any[] = [];
    const mockChatMessage = {
      create: vi.fn(async (data: any) => {
        const msg = { id: `msg-${createdMessages.length + 1}`, ...data };
        createdMessages.push(msg);
        return msg;
      }),
    };

    const res = await executeSpellCast({
      actor: caster,
      spell,
      pf1NextMetamagic: {
        appliedMetamagic: ["Heighten Spell", "Persistent Spell", "Selective Spell"],
        appliedMetamagicKeys: ["heighten spell", "persistent spell", "selective spell"],
        effectiveSlotLevel: 6,
        effectiveDcSpellLevel: 5,
      },
      targets: [allyPc, rogueNpc, elementalNpc, hiddenGoblin],
      skipTemplate: true,
      saveResolutionMode: "auto-npc-prompt-pc",
      gmPrivacyMode: true,
      isGM: false,
      // Constant RNG 0.5 -> d20 = 11, 10d6 = 40
      rng: () => 0.5,
      runtime: {
        ChatMessage: mockChatMessage,
        game: { user: { id: "u-player", isGM: false } },
      },
    });

    expect(res.blocked).toBeFalsy();
    expect(res.cancelled).toBeFalsy();
    // Heighten to level 5 + Int +5 + 10 = DC 20
    expect(res.resolution.saveSpec?.dc).toBe(20);
    expect(res.resolution.saveSpec?.persistent).toBe(true);

    // Selective excluded friendly ally Valeros!
    expect(res.resolution.skippedTargets.some((t: any) => t.targetId === "tok-ally" && t.reason === "selective-excluded")).toBe(true);

    // Shadow Rogue (Ref +14, roll 11 = 25 >= 20 twice for Persistent!) takes 0 via Evasion
    const rogueRes = res.resolution.outcomes.find((t: any) => t.targetId === "tok-rogue");
    expect(rogueRes?.save?.status).toBe("pass");
    expect(rogueRes?.damage?.saveFeatureTriggered).toBe("evasion");
    expect(rogueRes?.finalHpDamage).toBe(0);

    // Fire Elemental takes 0 via Fire Immunity
    const elemRes = res.resolution.outcomes.find((t: any) => t.targetId === "tok-elem");
    expect(elemRes?.finalHpDamage).toBe(0);

    // Published ChatMessage MUST be strictly player-safe redacted!
    expect(createdMessages).toHaveLength(1);
    const pubMsg = createdMessages[0];
    expect(pubMsg.flags["pf1-next"].type).toBe("spell-cast");
    // ZERO hidden/SECRET token UUIDs or names in public flags!
    const pubFlagJson = JSON.stringify(pubMsg.flags["pf1-next"]);
    expect(pubFlagJson).not.toContain("tok-hidden");
    expect(pubFlagJson).not.toContain("Secret Assassin");
    expect(pubFlagJson).not.toContain("evasion");
    expect(pubFlagJson).not.toContain("Evasion");

    // Verify player ViewModel vs GM ViewModel redaction contrast
    const playerVm = buildSpellChatCardViewModel(res.resolution, { viewer: "player", gmPrivacyMode: true });
    expect(playerVm.targets.some((t) => t.targetId === "tok-hidden")).toBe(false);
    const playerRogueRow = playerVm.targets.find((t) => t.targetId === "tok-rogue");
    expect(playerRogueRow?.summaryText).not.toContain("Evasion");
    expect(playerRogueRow?.summaryText).toBe("Passed");

    const gmVm = buildSpellChatCardViewModel(res.resolution, { viewer: "gm", gmPrivacyMode: true });
    expect(gmVm.targets.some((t) => t.targetId === "tok-hidden")).toBe(true);
    const gmRogueRow = gmVm.targets.find((t) => t.targetId === "tok-rogue");
    expect(gmRogueRow?.summaryText).toContain("Evasion");
    expect(gmRogueRow?.finalHpDamage).toBe(0);

    // Player client MUST NOT cache a private GM snapshot!
    expect(findPersistedGmSpellSnapshot(pubMsg.id, { systemId: "pf1-next", game: { user: { isGM: true } } })).toBeNull();
  });

  it("auto-deletes instantaneous Regions after capture and preserves duration Regions with expiry flags", async () => {
    const deleteFn = vi.fn(async () => true);
    const updateFn = vi.fn(async () => true);
    const goblin = makeToken("tok-g1", "Goblin", { disposition: -1 });
    const fakeRegion = {
      id: "reg-1",
      getTokensWithin: vi.fn(() => [goblin]),
      delete: deleteFn,
      update: updateFn,
    };

    const instSpell = makeSpellDoc({ system: { duration: { units: "inst", value: "" } } });
    const caster = makeCasterActor();
    const ChatMessage = { create: vi.fn(async (d: any) => ({ id: "msg-inst", ...d })) };

    await executeSpellCast({
      actor: caster,
      spell: instSpell,
      placedRegion: fakeRegion,
      runtime: { ChatMessage, game: { user: { isGM: true }, time: { worldTime: 100 } } },
    });
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(updateFn).not.toHaveBeenCalled();
    // GM-authored cast caches private GM snapshot immediately!
    expect(findPersistedGmSpellSnapshot("msg-inst", { systemId: "pf1-next", game: { user: { isGM: true } } })?.outcomes).toHaveLength(1);

    // Duration spell (Web: 10 min/level = 6000 s at CL 10) keeps Region and sets expiry flag
    deleteFn.mockClear();
    updateFn.mockClear();
    const webSpell = makeSpellDoc({
      id: "spell-web",
      name: "Web",
      system: {
        level: 2,
        duration: { units: "tenMin", value: "@cl" },
        preparation: { value: 2, max: 2 },
        actions: {
          act1: {
            save: { type: "ref", description: "Reflex negates" },
            measureTemplate: { type: "circle", size: "20" },
          },
        },
      },
    });
    await executeSpellCast({
      actor: caster,
      spell: webSpell,
      placedRegion: fakeRegion,
      runtime: { ChatMessage, game: { user: { isGM: true }, time: { worldTime: 1000 } } },
    });
    expect(deleteFn).not.toHaveBeenCalled();
    expect(updateFn).toHaveBeenCalledWith(
      expect.objectContaining({
        "flags.pf1-next": expect.objectContaining({
          spellRegion: true,
          spellName: "Web",
          expiresAtWorldTime: 7000,
        }),
      }),
    );
  });

  it("spends zero slots or rod charges on cancel and atomically rolls back both if ChatMessage.create fails", async () => {
    const rodItem = {
      id: "rod-emp",
      name: "Lesser Empower Metamagic Rod",
      type: "equipment",
      system: { uses: { value: 3, max: 3 } },
      update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
        if ("system.uses.value" in patch) this.system.uses.value = patch["system.uses.value"];
        return this;
      }),
    };
    const spell = makeSpellDoc();
    const caster = makeCasterActor({ items: [rodItem] });
    const warn = vi.fn();

    // Failing ChatMessage.create must roll back BOTH preparation.value (2) AND rod charges (3)!
    const failingChat = {
      create: vi.fn(async () => {
        throw new Error("DB chat write failure");
      }),
    };
    const res = await executeSpellCast({
      actor: caster,
      spell,
      pf1NextMetamagic: {
        appliedMetamagic: ["Empower Spell"],
        appliedMetamagicKeys: ["empower spell"],
        activeRodId: "rod-emp",
        effectiveSlotLevel: 3,
        effectiveDcSpellLevel: 3,
      },
      targets: [makeToken("tok-g", "Goblin")],
      skipTemplate: true,
      runtime: {
        ChatMessage: failingChat,
        ui: { notifications: { warn, info: vi.fn() } },
        game: { user: { isGM: true } },
      },
    });

    expect(res.blocked).toBe(true);
    expect(res.reason).toBe("chat-create-failed");
    expect(spell.system.preparation.value).toBe(2);
    expect(rodItem.system.uses.value).toBe(3);
    expect(warn).toHaveBeenCalled();
  });

  it("builds valid Foundry v14 RegionDocument shapes and enforces Selective Spell ally cap", () => {
    expect(buildRegionShapeForTemplate("circle", 400, { x: 200, y: 300 })).toEqual({
      type: "circle",
      x: 200,
      y: 300,
      radius: 400,
    });
    expect(buildRegionShapeForTemplate("cone", 300, { x: 100, y: 100 }, 90)).toMatchObject({
      type: "cone",
      radius: 300,
      angle: 90,
    });
    expect(buildRegionShapeForTemplate("line", 600, { x: 0, y: 0 })).toMatchObject({
      type: "line",
      length: 600,
    });

    const excluded = selectSelectiveExcludedIds(
      [
        { id: "a1", disposition: "friendly" },
        { id: "a2", disposition: "friendly" },
        { id: "a3", disposition: "friendly" },
        { id: "e1", disposition: "hostile" },
      ],
      false,
      2,
    );
    expect(excluded).toEqual(["a1", "a2"]);
  });

  it("extracts profile cleanly including Heighten DC override and metamagic summary", () => {
    const caster = makeCasterActor();
    const spell = makeSpellDoc();
    const profile = extractSpellActionProfile(spell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Empower Spell", "Heighten Spell"],
        appliedMetamagicKeys: ["empower spell", "heighten spell"],
        effectiveSlotLevel: 6,
        effectiveDcSpellLevel: 4,
      },
    });
    expect(profile.isEmpowered).toBe(true);
    expect(profile.effectiveDcSpellLevel).toBe(4);
    expect(profile.saveSpec?.dc).toBe(19); // 10 + 4 + 5 Int
    expect(profile.metamagicSummary).toContain("Empower");
  });
});
