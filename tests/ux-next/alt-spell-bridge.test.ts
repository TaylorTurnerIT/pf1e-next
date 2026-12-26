import { describe, expect, it, vi } from "vitest";
import {
  buildRegionShapeForTemplate,
  commitSpellResources,
  executeSpellCast,
  extractSpellActionProfile,
  rollDeterministicFormula,
  rollSpellDamageParts,
  selectSelectiveExcludedIds,
  validateSpellCastResources,
} from "../../module/applications/actor/alt-spell-bridge.mjs";
import { buildSpellChatCardViewModel } from "../../module/combat-next/spell-resolver";
import {
  DEFAULT_TOKEN_SPATIAL_REGISTRY,
  createPaladinAuraOfCourage,
  evaluateSpatialAuras,
} from "../../module/combat-next/aura-manager";
import { buildSpellTargetInputFromToken } from "../../module/combat-next/target-defense-adapter";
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
                spell6: { value: 1, max: 1 },
                spell8: { value: 1, max: 1 },
              },
            },
          },
        },
      },
      ...(overrides.system ?? {}),
    },
    items: overrides.items ?? [
      { id: "f-heighten", name: "Heighten Spell", type: "feat", system: {} },
      { id: "f-persist", name: "Persistent Spell", type: "feat", system: {} },
      { id: "f-select", name: "Selective Spell", type: "feat", system: {} },
      { id: "f-empower", name: "Empower Spell", type: "feat", system: {} },
    ],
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
        effectiveSlotLevel: 8, // Base 3 + Heighten(+2 -> L5) + Persistent(+2) + Selective(+1) = L8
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

  it("enforces NPC caster privacy (omits CL/SP/DC & displayName-hidden NPC names from public flags/DOM) and hides hidden exclusions", async () => {
    const npcCaster = makeCasterActor({
      id: "act-lich",
      name: "Runelord Lich",
      type: "npc",
      cl: 14,
      intMod: 6,
      items: [
        { id: "f-sp", name: "Spell Penetration", type: "feat", system: {} },
        { id: "f-sel", name: "Selective Spell", type: "feat", system: {} },
      ],
    });
    const spell = makeSpellDoc();

    const pcTarget = makeToken("tok-pc", "Valeros", {
      isNpc: false,
      disposition: 1,
      ref: 8,
      sr: 18,
    });
    const hiddenNameNpc = makeToken("tok-nameless", "Secret Assassin", {
      isNpc: true,
      disposition: 0, // Neutral NPC: affected by the NPC caster's Selective Fireball, NOT auto-excluded as ally!
      ref: 20,
      items: [{ id: "f-ev", name: "Evasion", type: "feat", system: {} }],
    });
    hiddenNameNpc.document.displayName = 0; // NONE — hidden from players!
    const hiddenAlly = makeToken("tok-hidden-ally", "Invisible Minion", {
      isNpc: true,
      disposition: -1,
      hidden: true,
    });

    const createdMessages: any[] = [];
    const res = await executeSpellCast({
      actor: npcCaster,
      spell,
      isGM: true,
      gmPrivacyMode: true,
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 4,
        effectiveDcSpellLevel: 3,
      },
      excludedTargetIds: ["tok-hidden-ally"],
      targets: [pcTarget, hiddenNameNpc, hiddenAlly],
      skipTemplate: true,
      rng: { rollDie: (s: number) => (s === 20 ? 15 : 4) },
      runtime: {
        ChatMessage: {
          create: vi.fn(async (data: any) => {
            const msg = { id: "msg-npc-priv", ...data };
            createdMessages.push(msg);
            return msg;
          }),
        },
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    });

    expect(res.cast).toBe(true);
    const pubFlags = createdMessages[0].flags["pf1-next"];
    // NPC caster CL, SP, and isNpc are omitted from public replay flags
    expect(pubFlags.spellReplay.caster.casterLevel).toBeUndefined();
    expect(pubFlags.spellReplay.caster.spellPenetrationBonus).toBeUndefined();
    expect(pubFlags.spellReplay.caster.isNpc).toBeUndefined();
    // Hidden/SECRET token ID is excluded from public `excludedTargetIds`
    expect(pubFlags.spellReplay.excludedTargetIds).not.toContain("tok-hidden-ally");

    // Player view model hides displayName:0 NPC name, hides NPC caster CL/SP in PC details, and never leaks Evasion/Unaffected
    const playerVm = res.persistedViewModel;
    const npcRow = playerVm.targets.find((t: any) => t.targetId === "tok-nameless");
    expect(npcRow).toBeDefined();
    expect(npcRow.targetName).toBe("Target");
    expect(npcRow.summaryText).toBe("Passed");
    expect(npcRow.summaryText).not.toContain("Evasion");
    expect(npcRow.summaryText).not.toContain("Unaffected");
    expect(npcRow.summaryText).not.toContain("0 dmg");

    const serializedDetails = JSON.stringify(playerVm.details ?? []);
    expect(serializedDetails).not.toContain("14 CL");
    expect(serializedDetails).not.toContain("SP");
    expect(serializedDetails).not.toContain("Secret Assassin");

    // GM view model sees the real NPC name and Evasion result privately
    const gmVm = buildSpellChatCardViewModel(res.resolution, { viewer: "gm", gmPrivacyMode: true });
    const gmNpcRow = gmVm.targets.find((t: any) => t.targetId === "tok-nameless");
    expect(gmNpcRow?.targetName).toBe("Secret Assassin");
  });

  it("ignores stored metamagicOverlay on plain sheet casts so rods never double-debit, enforces Spell Points balance, caps Selective exclusions, and cleans up duration Regions on render failure", async () => {
    // 1. Plain cast must NOT consume stored rod overlay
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
    const spellWithSavedPlan = makeSpellDoc({
      flags: {
        "pf1-next": {
          metamagicOverlay: {
            appliedMetamagic: ["Empower Spell"],
            appliedMetamagicKeys: ["empower"],
            activeRodId: "rod-emp",
            activeRodName: "Lesser Empower Metamagic Rod",
            effectiveSlotLevel: 3,
            effectiveDcSpellLevel: 3,
          },
        },
      },
    });
    const caster = makeCasterActor({ items: [rodItem] });
    const plainProfile = extractSpellActionProfile(spellWithSavedPlan, caster);
    expect(plainProfile.isEmpowered).toBe(false);
    expect(plainProfile.activeRodId).toBeNull();
    expect(rollDeterministicFormula("10d6*2")).toBe(0);

    // 2. Selective Spell strictly enforces cap (including cap <= 0 and explicit IDs)
    expect(selectSelectiveExcludedIds([{ id: "a1", disposition: "friendly" }], false, 0, ["a1"])).toEqual([]);
    expect(
      selectSelectiveExcludedIds(
        [{ id: "a1", disposition: "friendly" }, { id: "a2", disposition: "friendly" }],
        false,
        1,
        ["nonexistent", "a1", "a2"],
      ),
    ).toEqual(["a1"]);
    // Friendly NPC ally (e.g. Cohort/Summon) uses its actual Friendly token disposition instead of casterIsNpc -> hostile
    expect(
      selectSelectiveExcludedIds(
        [{ id: "pc-1", disposition: "friendly" }, { id: "mob-1", disposition: "hostile" }],
        true,
        2,
        [],
        { casterDisposition: 1 },
      ),
    ).toEqual(["pc-1"]);
    // Neutral caster has no automatic ally side for fallback exclusion
    expect(
      selectSelectiveExcludedIds(
        [{ id: "pc-1", disposition: "friendly" }, { id: "mob-1", disposition: "hostile" }],
        true,
        2,
        [],
        { casterDisposition: 0 },
      ),
    ).toEqual([]);

    // 3. Spell Points: checks balance against real cost, blocks insufficient points, debits exact cost & rolls back
    const spCaster = makeCasterActor({
      items: [{
        id: "prof-sp",
        type: "spellcasting",
        system: {
          tag: "primary",
          ability: "int",
          cl: { total: 10 },
          spellPoints: { enabled: true, value: 3, max: 20 },
        },
        update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
          if ("system.spellPoints.value" in patch) this.system.spellPoints.value = patch["system.spellPoints.value"];
          return this;
        }),
      }],
    });
    const spSpell = makeSpellDoc({
      getDefaultChargeCost: () => 5,
      addCharges: vi.fn(async (delta: number) => {
        spCaster.items[0].system.spellPoints.value += delta;
      }),
    });
    const spProfile = extractSpellActionProfile(spSpell, spCaster);
    expect(spProfile.spellPointCost).toBe(5);
    expect(validateSpellCastResources(spCaster, spSpell, spProfile).ok).toBe(false);

    spCaster.items[0].system.spellPoints.value = 6;
    expect(validateSpellCastResources(spCaster, spSpell, spProfile).ok).toBe(true);
    const tx = await commitSpellResources(spCaster, spSpell, spProfile);
    expect(spCaster.items[0].system.spellPoints.value).toBe(1);
    await tx.rollback();
    expect(spCaster.items[0].system.spellPoints.value).toBe(6);

    // 4. Render error BEFORE commit spends ZERO slots and deletes newly created duration Region
    const createdRegionDelete = vi.fn(async () => ({}));
    const webSpell = makeSpellDoc({
      id: "spell-web",
      name: "Web",
      system: {
        level: 2,
        school: "con",
        profile: "primary",
        sr: false,
        preparation: { value: 2, max: 2 },
        duration: { units: "minute", value: "@cl" },
        actions: {
          act1: {
            save: { type: "ref", description: "Reflex negates" },
            measureTemplate: { type: "circle", size: "20" },
          },
        },
      },
    });
    const createRegionSpy = vi.fn(async () => [{ id: "reg-web-temp", delete: createdRegionDelete }]);
    const renderFailRes = await executeSpellCast({
      actor: caster,
      spell: webSpell,
      isGM: true,
      runtime: {
        canvas: {
          dimensions: { distancePixels: 20 },
          level: { id: "lvl-1" },
          regions: {
            placeRegion: vi.fn(async () => ({
              shapes: [{ type: "circle", x: 100, y: 100, radius: 400 }],
              getTokensWithin: () => new Set(),
              toObject: () => ({ name: "Web" }),
            })),
          },
          scene: {
            createEmbeddedDocuments: createRegionSpy,
          },
        },
        foundry: {
          applications: {
            handlebars: {
              renderTemplate: vi.fn(async () => {
                throw new Error("Template syntax error");
              }),
            },
          },
        },
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    });
    expect(renderFailRes.blocked).toBe(true);
    expect(renderFailRes.reason).toBe("render-failed");
    expect(webSpell.system.preparation.value).toBe(2);
    // Duration region creation is deferred until after ASF & renderTemplate succeed (zero orphan canvas churn!)
    expect(createRegionSpy).not.toHaveBeenCalled();
    expect(createdRegionDelete).not.toHaveBeenCalled();
  });

  it("suppresses Evasion/Improved Evasion when helpless and steps down Mithral armor via v14 material.addon Set", () => {
    const helplessRogue = makeToken("tok-helpless", "Helpless Merisiel", {
      isNpc: false,
      ref: 12,
      items: [
        { id: "f-ev", name: "Improved Evasion", type: "feat", system: {} },
        {
          id: "eq-bp",
          name: "Mithral Breastplate",
          type: "equipment",
          system: {
            subType: "armor",
            equipped: true,
            armor: { subType: "medium", material: { addon: new Set(["mithral"]) } },
          },
        },
      ],
    });
    helplessRogue.actor.statuses = new Set(["paralyzed"]);
    const input = buildSpellTargetInputFromToken(helplessRogue, { isGM: true })!;
    expect(input.defenses?.saveFeatures?.evasion).toBe(true);
    expect(input.defenses?.saveFeatures?.improvedEvasion).toBe(true);
    expect(input.defenses?.saveFeatures?.armorCategory).toBe("light"); // Mithral stepped medium -> light!
    expect(input.defenses?.saveFeatures?.helpless).toBe(true);

    // Clear paralysis -> active Mithral Evasion works; while paralyzed -> Evasion & Improved Evasion suppressed!
    const spell = makeSpellDoc();
    const caster = makeCasterActor();
    return executeSpellCast({
      actor: caster,
      spell,
      isGM: true,
      saveResolutionMode: "auto-all",
      targets: [helplessRogue],
      skipTemplate: true,
      rng: { rollDie: (s: number) => (s === 20 ? 2 : 3) }, // 10*3 = 30 fire, fail Ref save (2 + 12 = 14 vs DC 18)
      runtime: {
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    }).then((res) => {
      // Helpless suppresses Improved Evasion -> takes full 30 instead of half 15!
      expect(res.resolution.outcomes[0].finalHpDamage).toBe(30);
    });
  });

  it("uses 1 grid square width for Line AoE, anchors ranged AoE elevation to the Region (true 3D sphere), reduces nested formulas, and gates Selective Spell & whole-word rods", async () => {
    // 1. Line AoE width MUST be 1 grid square (5 ft = 100 px), NOT radiusPx / 4 (which made a 120 ft line 30 ft wide!)
    const lineShape = buildRegionShapeForTemplate("ray", 2400, { x: 100, y: 100 }, 0, 100);
    expect(lineShape.type).toBe("line");
    expect(lineShape.width).toBe(100);
    expect(lineShape.length).toBe(2400);

    // 2. Nested compendium formula `(min(5, floor(@cl / 2)))d6` at CL 10 reduces cleanly to `5d6`!
    const nestedSpell = makeSpellDoc({
      id: "spell-nested",
      name: "Flaming Sphere Variant",
      system: {
        level: 2,
        school: "evo",
        profile: "primary",
        sr: true,
        preparation: { value: 2, max: 2 },
        duration: { units: "inst", value: "" },
        actions: {
          act1: {
            damage: { parts: [{ formula: "(min(5, floor(@cl / 2)))d6", types: ["fire"] }] },
            save: { type: "ref", description: "Reflex half" },
          },
        },
      },
    });
    const caster = makeCasterActor({
      items: [
        // "Primeval Rod" must NOT match "rime" by substring!
        { id: "rod-primeval", name: "Primeval Metamagic Rod", type: "equipment", system: { uses: { value: 3, max: 3 } } },
        { id: "feat-sel", name: "Selective Spell", type: "feat", system: {} },
      ],
    });
    const nestedProfile = extractSpellActionProfile(nestedSpell, caster);
    expect(nestedProfile.damageSpecs[0]?.formula).toBe("5d6");
    expect(rollDeterministicFormula(nestedProfile.damageSpecs[0]!.formula, { rng: { rollDie: () => 4 } })).toBe(20);

    // Whole-word rod check: "Primeval Rod" must NOT auto-attach as a Rime rod when casting a Rime plan
    const rimeProfile = extractSpellActionProfile(nestedSpell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Rime Spell"],
        appliedMetamagicKeys: ["rime"],
        activeRodId: "rod-primeval",
        effectiveSlotLevel: 2,
        effectiveDcSpellLevel: 2,
      },
    });
    expect(rimeProfile.activeRodId).toBe("rod-primeval");
    const nonMatchingRodProfile = extractSpellActionProfile(nestedSpell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Rime Spell"],
        appliedMetamagicKeys: ["rime"],
        effectiveSlotLevel: 3,
        effectiveDcSpellLevel: 3,
      },
    });
    expect(nonMatchingRodProfile.activeRodId).toBeNull();

    // 3. Selective Spell is strictly gated to instantaneous area spells (duration Web gets 0 exclusions!)
    const webSpell = makeSpellDoc({
      id: "spell-web-sel",
      name: "Web",
      system: {
        level: 2,
        school: "con",
        profile: "primary",
        sr: false,
        preparation: { value: 2, max: 2 },
        duration: { units: "minute", value: "@cl" },
        actions: {
          act1: {
            save: { type: "ref", description: "Reflex negates" },
            measureTemplate: { type: "circle", size: "20" },
          },
        },
      },
    });
    const webProfile = extractSpellActionProfile(webSpell, caster, {
      pf1NextMetamagic: {
        appliedMetamagic: ["Selective Spell"],
        appliedMetamagicKeys: ["selective"],
        effectiveSlotLevel: 3,
        effectiveDcSpellLevel: 2,
      },
    });
    expect(webProfile.selectiveMaxExclusions).toBe(0);

    // 4. Flying caster (elevation 30 ft) casting 20-ft Fireball at ground Region (elevation 0) captures ground goblin,
    //    and rejects a 3D diagonal corner goblin at (dx=20ft, dz=20ft -> dist=28.3ft > 20ft) via true spherical check!
    const flyingCasterToken = {
      id: "tok-fly-wiz",
      center: { x: 100, y: 100 },
      actor: caster,
      document: { id: "tok-fly-wiz", elevation: 30, level: "lvl-1", x: 50, y: 50, width: 1, height: 1 },
    };
    const groundGoblin: any = makeToken("tok-gnd", "Ground Goblin", {
      x: 500,
      y: 500,
      elevation: 0,
      ref: 0,
    });
    groundGoblin.center = { x: 550, y: 550 };
    groundGoblin.document.x = 500;
    groundGoblin.document.y = 500;
    groundGoblin.document.elevation = 0;

    const cornerGoblin: any = makeToken("tok-corner", "Corner Bat", {
      x: 850,
      y: 500,
      elevation: 20,
      ref: 0,
    });
    cornerGoblin.center = { x: 900, y: 550 };
    cornerGoblin.document.x = 850;
    cornerGoblin.document.y = 500;
    cornerGoblin.document.elevation = 20;

    // Region centered at (550, 550), radius 400 px (20 ft at 20 px/ft), elevation 0
    // Verify executeSpellCast passes the Region's elevation (0 ft, NOT flying caster's 30 ft!) & radiusFt=20 to getTokensWithin!
    const getTokensWithinSpy = vi.fn((opts: Record<string, any>) => {
      const originElev = Number(opts?.originElevationFt ?? 0);
      const rFt = Number(opts?.radiusFt ?? 20);
      const pxPerFt = 20;
      const inSphere = [groundGoblin, cornerGoblin].filter((t) => {
        const dx = t.center.x - 550;
        const dy = t.center.y - 550;
        const dz = (Number(t.document.elevation ?? 0) - originElev) * pxPerFt;
        return dx * dx + dy * dy + dz * dz <= (rFt * pxPerFt) ** 2 + 1;
      });
      return new Set(inSphere);
    });
    const groundRegion = {
      id: "reg-fb-3d",
      elevation: { bottom: 0, top: null },
      shapes: [{ type: "circle", x: 550, y: 550, radius: 400 }],
      getTokensWithin: getTokensWithinSpy,
      toObject: () => ({ name: "Fireball", elevation: { bottom: 0, top: null } }),
    };
    const res3d = await executeSpellCast({
      actor: caster,
      spell: makeSpellDoc(),
      isGM: true,
      placedRegion: groundRegion,
      saveResolutionMode: "auto-all",
      rng: { rollDie: () => 3 },
      runtime: {
        canvas: {
          dimensions: { distancePixels: 20, size: 100, distance: 5 },
          level: { id: "lvl-1" },
          tokens: { placeables: [flyingCasterToken, groundGoblin, cornerGoblin], controlled: [flyingCasterToken] },
        },
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    });
    expect(getTokensWithinSpy).toHaveBeenCalledWith(expect.objectContaining({
      checkElevation: true,
      originElevationFt: 0,
      radiusFt: 20,
    }));
    expect(res3d.resolution.outcomes.map((o: any) => o.targetId)).toEqual(["tok-gnd"]);
  });

  it("serializes concurrent double-casts of a 1-slot spell, protects caller placedRegion on chat failure, applies contextual aura saves + non-damage Mettle, and redacts displayName:0 NPC casters", async () => {
    // 1. Concurrent double-cast of a 1-slot prepared spell MUST succeed once and block the second call!
    let prepValue = 1;
    const oneSlotSpell = makeSpellDoc({
      id: "spell-once",
      system: {
        level: 3,
        school: "evo",
        profile: "primary",
        sr: false,
        preparation: { value: 1, max: 1 },
        duration: { units: "inst", value: "" },
        actions: { act1: { damage: { parts: [{ formula: "3d6", types: ["fire"] }] }, save: { type: "ref", description: "Reflex half" } } },
      },
      update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
        await new Promise((r) => setTimeout(r, 10));
        if ("system.preparation.value" in patch) {
          prepValue = Number(patch["system.preparation.value"]);
          this.system.preparation.value = prepValue;
        }
        return this;
      }),
    });
    const serialCaster = makeCasterActor({ id: "actor-serial-test" });
    const [r1, r2] = await Promise.all([
      executeSpellCast({
        actor: serialCaster,
        spell: oneSlotSpell,
        isGM: true,
        skipTemplate: true,
        targets: [],
        runtime: { game: { user: { id: "gm", isGM: true } }, ui: { notifications: { warn: vi.fn(), info: vi.fn() } } },
      }),
      executeSpellCast({
        actor: serialCaster,
        spell: oneSlotSpell,
        isGM: true,
        skipTemplate: true,
        targets: [],
        runtime: { game: { user: { id: "gm", isGM: true } }, ui: { notifications: { warn: vi.fn(), info: vi.fn() } } },
      }),
    ]);
    expect([r1.blocked, r2.blocked].filter(Boolean)).toHaveLength(1);
    expect(prepValue).toBe(0);

    // 2. Caller-provided placedRegion MUST NOT be deleted or mutated if ChatMessage.create fails!
    const existingRegionDelete = vi.fn(async () => undefined);
    const existingRegionUpdate = vi.fn(async () => undefined);
    const chatFailSpell = makeSpellDoc({ id: "spell-chatfail" });
    const chatFailRes = await executeSpellCast({
      actor: makeCasterActor({ id: "actor-chatfail" }),
      spell: chatFailSpell,
      isGM: true,
      placedRegion: {
        id: "reg-existing",
        shapes: [{ type: "circle", x: 100, y: 100, radius: 400 }],
        getTokensWithin: () => new Set(),
        delete: existingRegionDelete,
        update: existingRegionUpdate,
      },
      runtime: {
        ChatMessage: {
          create: vi.fn(async () => {
            throw new Error("Socket down");
          }),
          getSpeaker: () => ({ alias: "Ezren" }),
        },
        foundry: { applications: { handlebars: { renderTemplate: vi.fn(async () => "<section>card</section>") } } },
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } },
      },
    });
    expect(chatFailRes.blocked).toBe(true);
    expect(existingRegionDelete).not.toHaveBeenCalled();
    expect(existingRegionUpdate).not.toHaveBeenCalled();

    // 3. Contextual Aura of Courage (+4 morale vs fear) from REAL evaluateSpatialAuras + non-damage Mettle negating Cause Fear pass-rider!
    const auraEval = evaluateSpatialAuras(
      [
        { id: "tok-pal", name: "Seelah", x: 0, y: 0, disposition: "friendly" },
        { id: "tok-inq", name: "Imrijka", x: 1, y: 0, disposition: "friendly" },
      ],
      [createPaladinAuraOfCourage("tok-pal")],
    );
    const braveInquisitor = makeToken("tok-inq", "Imrijka", { isNpc: false, will: 6 });
    braveInquisitor.actor.items = [{ id: "f-mettle", name: "Mettle", type: "feat", system: {} }];
    DEFAULT_TOKEN_SPATIAL_REGISTRY.setSceneStates("default-scene", [
      {
        sceneId: "default-scene",
        tokenId: "tok-inq",
        actorKey: String(braveInquisitor.actor.uuid ?? braveInquisitor.actor.id),
        hidden: false,
        state: auraEval.byTokenId["tok-inq"]!,
        publicProjection: null,
      },
    ]);
    const causeFear = makeSpellDoc({
      id: "spell-cause-fear",
      name: "Cause Fear",
      system: {
        level: 1,
        school: "nec",
        descriptors: { value: ["fear", "mind-affecting"] },
        profile: "primary",
        sr: false,
        preparation: { value: 2, max: 2 },
        duration: { units: "inst", value: "" },
        actions: {
          act1: {
            save: { type: "will", description: "Will partial" },
          },
        },
      },
    });
    const fearRes = await executeSpellCast({
      actor: makeCasterActor({ id: "actor-necro" }),
      spell: causeFear,
      isGM: true,
      skipTemplate: true,
      targets: [braveInquisitor],
      saveResolutionMode: "auto-all",
      // Base DC = 10 + 1 + 5 = 16; roll d20=7 + 6 Will + 4 Aura of Courage = 17 -> PASSES!
      // Without Aura of Courage, 7 + 6 = 13 would FAIL! With Mettle on Will partial pass, shaken rider is NEGATED!
      rng: { rollDie: () => 7 },
      runtime: { game: { user: { id: "gm", isGM: true } }, ui: { notifications: { warn: vi.fn(), info: vi.fn() } } },
    });
    expect(fearRes.resolution.outcomes[0].save.status).toBe("pass");
    expect(fearRes.resolution.outcomes[0].save.total).toBe(17);
    expect(fearRes.resolution.outcomes[0].appliedConditions).toEqual([]);
    expect(fearRes.resolution.outcomes[0].notes.some((n: string) => /Mettle/i.test(n))).toBe(true);

    // 4. Hidden-name NPC caster (`displayName: 0`) redacts speaker alias, caster name, casterActorUuid, and CL damage formula!
    const secretLich = makeCasterActor({ id: "act-lich", uuid: "Actor.act-lich", name: "Tar-Baphon", type: "npc" });
    const lichToken = {
      id: "tok-lich",
      name: "Tar-Baphon",
      actor: secretLich,
      document: { id: "tok-lich", name: "Tar-Baphon", displayName: 0, disposition: -1, hidden: false, elevation: 0 },
    };
    const postedMsgs: any[] = [];
    const lichRes = await executeSpellCast({
      actor: secretLich,
      spell: makeSpellDoc(),
      isGM: true,
      gmPrivacyMode: true,
      skipTemplate: true,
      targets: [],
      rng: { rollDie: () => 3 },
      runtime: {
        ChatMessage: {
          create: vi.fn(async (data: any) => {
            postedMsgs.push(data);
            return { id: "msg-lich", ...data };
          }),
          getSpeaker: () => ({ alias: "Tar-Baphon", token: "tok-lich" }),
        },
        canvas: { tokens: { placeables: [lichToken], controlled: [lichToken] } },
        foundry: { applications: { handlebars: { renderTemplate: vi.fn(async () => "<section>card</section>") } } },
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      },
    });
    expect(postedMsgs[0].speaker.alias).toBe("Caster");
    expect(postedMsgs[0].speaker.token).toBeUndefined();
    expect(postedMsgs[0].speaker.actor).toBeUndefined();
    expect(postedMsgs[0].flags["pf1-next"].spellReplay.caster.name).toBe("Caster");
    expect(postedMsgs[0].flags["pf1-next"].spellReplay.caster.casterActorUuid).toBeUndefined();
    expect(postedMsgs[0].flags["pf1-next"].spellReplay.damageFormulaLabel).not.toContain("10d6");
    const playerVm = buildSpellChatCardViewModel(lichRes.resolution, { viewer: "player", gmPrivacyMode: true });
    expect(playerVm.caster.name).toBe("Caster");
    expect(playerVm.spell.damageFormulaLabel).not.toContain("10d6");
  });
});
