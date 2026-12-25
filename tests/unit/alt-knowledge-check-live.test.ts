import { describe, expect, it, vi } from "vitest";
import { parseCheckEnricher, renderEnricherHtml } from "../../module/chat/next-enrichers";
import { buildTokenHudQuickStrip } from "../../module/ux-next/canvas/token-hud-context";
import {
  SKILL_SELECTION_RAW_AUTO,
  buildTurnStartKnowledgePrompt,
  clearRevealedLoreSpecies,
  createEmptyKnownLoreStore,
  mergeRevealedLoreEntry,
  normalizeKnownLoreStore,
  prepareKnowledgeCheckDialogContext,
  prepareKnownLoreDrawerContext,
  removeRevealedLoreFact,
} from "../../module/ux-next/apps/knowledge-check";
import { preparePartyMonitorContext } from "../../module/ux-next/apps/party-monitor";
// @ts-expect-error .mjs live Foundry bridge intentionally has no sibling .d.mts file.
import * as knowledgeLiveApp from "../../module/applications/ux-next/alt-knowledge-check-app.mjs";

const {
  buildBlindKnowledgeGmChatPayload,
  buildTurnStartKnowledgeChatPayload,
  executeGmKnowledgeCheck,
  extractActorSkillOptions,
  handleCombatTurnKnowledgePrompt,
  handlePlayerKnowledgeSocketRequest,
} = knowledgeLiveApp;

function createFakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
  };
}

function makeFakePc(id: string, name: string, skills: Array<{ id: string; name: string; grouping?: string; rank: number; mod: number; rt?: boolean }>) {
  return {
    id,
    uuid: `Actor.${id}`,
    name,
    type: "character",
    isOwner: true,
    testUserPermission: () => true,
    system: {
      abilities: { int: { mod: 2 }, wis: { mod: 3 }, cha: { mod: 0 } },
      details: { level: { value: 6 } },
    },
    itemTypes: {
      class: [],
      skill: skills.map((s) => ({
        id: s.id,
        name: s.name,
        system: {
          fullIdentifier: s.id,
          identifier: s.id.includes(".") ? s.id.split(".")[1] : s.id,
          grouping: s.grouping ?? (s.id.includes(".") ? s.id.split(".")[0] : null),
          fullName: s.name,
          rank: s.rank,
          mod: s.mod,
          rt: s.rt ?? true,
        },
      })),
    },
    items: [],
  };
}

function makeFakeNpc() {
  return {
    id: "npc-kraken",
    uuid: "Actor.npc-kraken",
    name: "Juvenile Sea Monster",
    type: "npc",
    system: {
      details: { cr: { total: 8 } },
      attributes: {
        ac: { normal: { total: 22 }, touch: { total: 11 }, flatFooted: { total: 20 } },
        savingThrows: { fort: { total: 10 }, ref: { total: 6 }, will: { total: 8 } },
      },
      traits: {
        creatureTypes: { value: ["magicalBeast"] },
        creatureSubtypes: { value: ["aquatic"] },
        dr: { value: [{ amount: 5, types: ["coldIron", "magic"] }] },
        di: { value: ["cold"] },
        dv: { value: ["fire"] },
        sr: { total: 19 },
      },
    },
    items: [],
  };
}

describe("Knowledge Check UX, Zero-Wire Privacy & Live Foundry Bridge", () => {
  it("enforces strict Zero-Wire privacy in player mode while allowing arbitrary skill choice", () => {
    const pc = makeFakePc("pc-1", "Captain Quinn", [
      { id: "knowledge.arcana", name: "Knowledge (arcana)", grouping: "knowledge", rank: 0, mod: 2 },
      { id: "profession.sailor", name: "Profession (sailor)", grouping: "profession", rank: 6, mod: 12 },
    ]);

    const playerCtx = prepareKnowledgeCheckDialogContext({
      viewerIsGm: false,
      mode: "identify-creature",
      actors: [{ id: pc.id, name: pc.name, skills: extractActorSkillOptions(pc) }],
      selectedActorIds: [pc.id],
      target: {
        speciesKey: "sea_monster",
        name: "Juvenile Sea Monster",
        cr: 8,
        creatureTypes: ["magicalBeast"],
      },
      targetDisplayName: "Juvenile Sea Monster",
      selectedSkillId: "profession.sailor",
    });

    expect(playerCtx.viewerIsGm).toBe(false);
    expect(playerCtx.gmTargetMeta).toBeNull();
    expect(playerCtx.lastResultView).toBeNull();
    expect(playerCtx.selectedSkillId).toBe("profession.sailor");

    const allOptionIds = playerCtx.skillGroups.flatMap((g) => g.options.map((o) => o.id));
    expect(allOptionIds).toContain("profession.sailor");
    expect(allOptionIds).toContain("knowledge.arcana");
    expect(JSON.stringify(playerCtx)).not.toContain("magicalBeast");
  });

  it("executes player-originated arbitrary skill (Profession sailor) blind check on GM client and enforces blind whisper payload", async () => {
    const pc = makeFakePc("pc-1", "Captain Quinn", [
      { id: "knowledge.arcana", name: "Knowledge (arcana)", grouping: "knowledge", rank: 0, mod: 2 },
      { id: "profession.sailor", name: "Profession (sailor)", grouping: "profession", rank: 6, mod: 12 },
    ]);
    const npc = makeFakeNpc();
    const createdMessages: unknown[] = [];
    const storage = createFakeStorage();

    const runtime = {
      CONST: { DICE_ROLL_MODES: { BLIND: "blindroll" }, DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } },
      window: { localStorage: storage },
      game: {
        world: { id: "test-world" },
        user: { id: "gm-1", isGM: true },
        users: [{ id: "gm-1", isGM: true }, { id: "player-1", isGM: false }],
        actors: new Map<string, unknown>([[pc.id, pc], [npc.id, npc]]),
        settings: { get: () => ({ version: 1, entries: {} }) },
        combat: { started: false },
      },
      fromUuid: async (uuid: string) => (uuid === pc.uuid ? pc : uuid === npc.uuid ? npc : null),
      ChatMessage: { create: async (payload: unknown) => { createdMessages.push(payload); return payload; } },
    };

    const ok = await handlePlayerKnowledgeSocketRequest(
      {
        action: "knowledgeIdentifyRequest",
        actorId: pc.id,
        actorUuid: pc.uuid,
        targetActorUuid: npc.uuid,
        mode: "identify-creature",
        selectedSkillId: "profession.sailor",
        takeMode: "take10",
      },
      { id: "player-1", isGM: false },
      runtime,
    );

    expect(ok).toBe(true);
    expect(createdMessages).toHaveLength(1);
    const msg = createdMessages[0] as Record<string, unknown>;
    expect(msg.blind).toBe(true);
    expect(msg.rollMode).toBe("blindroll");
    expect(msg.whisper).toEqual(["gm-1"]);
    expect(String(msg.content)).toContain("Profession (sailor)");
    expect(String(msg.content)).toContain("Alternate Skill");

    // Non-GM caller cannot build blind GM payload
    const nonGmRuntime = { ...runtime, game: { ...runtime.game, user: { id: "player-1", isGM: false } } };
    expect(buildBlindKnowledgeGmChatPayload({ rollers: [] }, nonGmRuntime)).toBeNull();

    // Second attempt by same PC at same modifier is blocked by GM retry ledger
    const secondExec = await executeGmKnowledgeCheck(
      {
        actors: [pc],
        target: npc,
        selectedSkillId: "profession.sailor",
        takeMode: "take10",
        postToChat: false,
      },
      runtime,
    );
    expect(secondExec?.results[0]?.eligibility.retryBlocked).toBe(true);
    expect(secondExec?.results[0]?.eligibility.eligible).toBe(false);
  });

  it("persists sanitized Known Lore entries cleanly without leaking private stats", () => {
    let store = createEmptyKnownLoreStore();
    store = mergeRevealedLoreEntry(store, {
      speciesKey: "sea_monster",
      displayName: "Juvenile Sea Monster",
      newFacts: [
        { id: "defenses:vulnerabilities", category: "defenses_critical", label: "Vulnerabilities", text: "Vulnerable to Fire (+50% damage)." },
      ],
      timestamp: 1000,
    });

    // Defense-in-depth sanitizer strips injected private fields
    const dirtyRaw = {
      version: 1,
      entries: {
        sea_monster: {
          ...store.entries.sea_monster,
          cr: 8,
          dc: 18,
        },
      },
    };
    const clean = normalizeKnownLoreStore(dirtyRaw);
    expect(JSON.stringify(clean)).not.toContain('"cr":8');
    expect(JSON.stringify(clean)).not.toContain('"dc":18');

    const drawer = prepareKnownLoreDrawerContext({ store: clean, viewerIsGm: false, searchQuery: "fire" });
    expect(drawer.hasEntries).toBe(true);
    expect(drawer.entries[0]!.facts).toHaveLength(1);

    const afterRemove = removeRevealedLoreFact(clean, "sea_monster", "defenses:vulnerabilities");
    expect(Object.keys(afterRemove.entries)).toHaveLength(0);

    const afterClear = clearRevealedLoreSpecies(store, "sea_monster");
    expect(Object.keys(afterClear.entries)).toHaveLength(0);
  });

  it("wires Party Monitor Knowledge button, Token HUD Identify chip, and @Check Knowledge enrichers", () => {
    const pmCtx = preparePartyMonitorContext({ members: [], viewerIsGm: true });
    expect(pmCtx.showKnowledgeButton).toBe(true);
    expect(preparePartyMonitorContext({ members: [], viewerIsGm: false }).showKnowledgeButton).toBe(false);

    const hud = buildTokenHudQuickStrip({
      hudToken: { id: "tok-foe", name: "Ogre", isOwner: false, isHostile: true, isFriendly: false, isProne: false },
      controlledActorId: "pc-1",
      canIdentify: true,
    });
    expect(hud.visibleChips.some((c) => c.action === "hudIdentify")).toBe(true);

    const parsed = parseCheckEnricher("@Check[type:kpl|dc:20|secret:true]{Identify Demon}");
    expect(parsed).not.toBeNull();
    expect(parsed!.checkType).toBe("knowledge.planes");
    expect(parsed!.secret).toBe(true);
    const html = renderEnricherHtml(parsed!);
    expect(html).toContain('data-check-type="knowledge.planes"');
    expect(html).toContain('data-secret="true"');

    expect(SKILL_SELECTION_RAW_AUTO).toBe("__raw_auto__");
    expect(vi.isMockFunction(parseCheckEnricher)).toBe(false);
  });

  it("offers a whispered start-of-turn chat Knowledge prompt once per unattempted visible hostile species (RAW no retries)", async () => {
    // Pure deduplication & privacy filtering
    const prompt = buildTurnStartKnowledgePrompt({
      activeActorId: "pc-1",
      activeActorName: "Capt. Quinn",
      isPc: true,
      isConscious: true,
      hasKnownLore: true,
      candidates: [
        { tokenId: "tok-1", speciesKey: "red_dragon", displayName: "Young Red Dragon", isHostile: true },
        { tokenId: "tok-2", speciesKey: "red_dragon", displayName: "Young Red Dragon #2", isHostile: true },
        { tokenId: "tok-3", speciesKey: "shadow", displayName: "Hidden Shadow", isHostile: true, isHidden: true },
        { tokenId: "tok-4", speciesKey: "trap", displayName: "Secret Trap", isHostile: true, isSecret: true },
        { tokenId: "tok-5", speciesKey: "goblin", displayName: "Goblin", isHostile: true, alreadyAttempted: true },
      ],
    });
    expect(prompt.shouldPost).toBe(true);
    expect(prompt.targets).toHaveLength(1);
    expect(prompt.targets[0]!.displayName).toBe("Young Red Dragon");

    const chatPayload = buildTurnStartKnowledgeChatPayload(prompt, ["gm-1", "player-1"]);
    expect(chatPayload).not.toBeNull();
    expect(chatPayload.whisper).toEqual(["gm-1", "player-1"]);
    expect(chatPayload.content).toContain("Identify Young Red Dragon");
    expect(chatPayload.content).toContain("Known Lore");
    expect(chatPayload.content).not.toContain("Hidden Shadow");

    // Live turn-start handler suppresses after an attempt is recorded (RAW no retries)
    const pc = makeFakePc("pc-1", "Capt. Quinn", [
      { id: "knowledge.arcana", name: "Knowledge (arcana)", grouping: "knowledge", rank: 5, mod: 10 },
    ]);
    const npc = makeFakeNpc();
    const storage = createFakeStorage();
    const posted: unknown[] = [];
    const runtime = {
      CONST: {
        DICE_ROLL_MODES: { BLIND: "blindroll" },
        DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 },
        TOKEN_DISPOSITIONS: { HOSTILE: -1, SECRET: -2 },
      },
      window: { localStorage: storage },
      game: {
        world: { id: "turn-test" },
        user: { id: "gm-1", isGM: true },
        users: [{ id: "gm-1", isGM: true }, { id: "player-1", isGM: false }],
        settings: { get: () => ({ version: 1, entries: {} }) },
        combat: { started: true },
      },
      ChatMessage: { create: async (p: unknown) => { posted.push(p); return p; } },
    };

    const combat = {
      id: "cmb-1",
      started: true,
      round: 1,
      turn: 0,
      combatant: { id: "c-pc", actor: pc },
      combatants: [
        { id: "c-pc", actor: pc },
        { id: "c-npc", actor: npc, tokenId: "tok-dragon", token: { id: "tok-dragon", name: npc.name, disposition: -1, hidden: false } },
      ],
    };

    await handleCombatTurnKnowledgePrompt(combat, { turn: 0 }, runtime);
    expect(posted).toHaveLength(1);

    // PC attempts to identify the dragon
    await executeGmKnowledgeCheck({ actors: [pc], target: npc, selectedSkillId: "knowledge.arcana", postToChat: false }, runtime);

    // Round 2 same PC turn -> suppressed because PC already attempted at same modifier (RAW no retry!)
    const round2Combat = { ...combat, round: 2, turn: 0 };
    const r2 = await handleCombatTurnKnowledgePrompt(round2Combat, { round: 2, turn: 0 }, runtime);
    expect(r2.shouldPost).toBe(false);
    expect(posted).toHaveLength(1);
  });

  it("keeps prompting on turn start in PF2e progressive mode while succeeding, then stops on failure, and forwards player topic choices", async () => {
    const pc = makeFakePc("pc-2", "Ezren", [
      { id: "knowledge.arcana", name: "Knowledge (arcana)", grouping: "knowledge", rank: 8, mod: 16 },
    ]);
    const npc = makeFakeNpc(); // CR 8 -> DC 18
    const storage = createFakeStorage();
    const posted: Array<{ content?: string }> = [];
    const runtime = {
      CONST: {
        DICE_ROLL_MODES: { BLIND: "blindroll" },
        DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 },
        TOKEN_DISPOSITIONS: { HOSTILE: -1, SECRET: -2 },
      },
      window: { localStorage: storage },
      game: {
        world: { id: "prog-world" },
        user: { id: "gm-1", isGM: true },
        users: [{ id: "gm-1", isGM: true }, { id: "player-1", isGM: false }],
        settings: {
          get: (_sys: string, key: string) => (key === "knowledgeRulesMode" ? "pf2e_progressive" : { version: 1, entries: {} }),
        },
        combat: { started: true },
      },
      ChatMessage: { create: async (p: { content?: string }) => { posted.push(p); return p; } },
    };

    // Attempt 1 succeeds (Take 10 -> 26 >= 18) with player topic choices
    const exec1 = await executeGmKnowledgeCheck(
      {
        actors: [pc],
        target: npc,
        selectedSkillId: "knowledge.arcana",
        takeMode: "take10",
        inCombat: false,
        requestedTopicIds: ["saves", "immunities_vulnerabilities"],
        customQuestion: "Does it breathe fire?",
        postToChat: false,
      },
      runtime,
    );
    expect(exec1?.results[0]?.passed).toBe(true);
    expect(exec1?.resultView.hasRequestedTopics).toBe(true);
    expect(exec1?.resultView.customQuestion).toBe("Does it breathe fire?");
    expect(exec1?.resultView.facts.some((f: { requestedByPlayer: boolean }) => f.requestedByPlayer)).toBe(true);

    const combat = {
      id: "cmb-prog",
      started: true,
      round: 2,
      turn: 0,
      combatant: { id: "c-pc", actor: pc },
      combatants: [
        { id: "c-pc", actor: pc },
        { id: "c-npc", actor: npc, tokenId: "tok-k", token: { id: "tok-k", name: npc.name, disposition: -1, hidden: false } },
      ],
    };

    // Round 2: previous attempt SUCCEEDED -> progressive mode offers "Recall More"
    const p2 = await handleCombatTurnKnowledgePrompt(combat, { round: 2, turn: 0 }, runtime);
    expect(p2.shouldPost).toBe(true);
    expect(p2.targets[0].buttonLabel).toContain("Recall More");

    // Attempt 2 fails (d20=1 -> 17 < DC 20)
    const exec2 = await executeGmKnowledgeCheck(
      {
        actors: [pc],
        target: npc,
        selectedSkillId: "knowledge.arcana",
        inCombat: false,
        rng: () => 0.0, // rolls 1 -> total 17 < 20
        postToChat: false,
      },
      runtime,
    );
    expect(exec2?.results[0]?.dc).toBe(20); // 18 + 2 progressive
    expect(exec2?.results[0]?.passed).toBe(false);

    // Round 3: previous attempt FAILED -> progressive mode stops prompting!
    const p3 = await handleCombatTurnKnowledgePrompt({ ...combat, round: 3 }, { round: 3, turn: 0 }, runtime);
    expect(p3.shouldPost).toBe(false);
  });

  it("lets the GM run NPC-to-PC Knowledge checks privately and whispers GM-only prompts on intelligent NPC turns", async () => {
    const pc = makeFakePc("pc-quinn", "Capt. Quinn", [
      { id: "profession.sailor", name: "Profession (sailor)", grouping: "profession", rank: 6, mod: 12 },
    ]);
    const dragonNpc = {
      id: "npc-dragon",
      uuid: "Actor.npc-dragon",
      name: "Young Red Dragon",
      type: "npc",
      system: {
        abilities: { int: { value: 12, mod: 1 }, wis: { value: 13, mod: 1 }, cha: { value: 12, mod: 1 } },
        details: { cr: { total: 10 } },
        attributes: { hp: { value: 115, max: 115 } },
      },
      itemTypes: {
        class: [],
        skill: [
          {
            id: "knowledge.local",
            name: "Local",
            system: { fullIdentifier: "knowledge.local", identifier: "local", grouping: "knowledge", fullName: "Knowledge (Local)", rank: 8, mod: 12, rt: true },
          },
        ],
      },
      items: [],
    };
    const mindlessOoze = {
      id: "npc-ooze",
      uuid: "Actor.npc-ooze",
      name: "Gelatinous Cube",
      type: "npc",
      system: {
        abilities: { int: { value: null, total: null, mod: 0 }, wis: { value: 1, mod: -5 }, cha: { value: 1, mod: -5 } },
        details: { cr: { total: 3 } },
        attributes: { hp: { value: 50, max: 50 } },
      },
      itemTypes: { class: [], skill: [] },
      items: [],
    };

    const storage = createFakeStorage();
    const posted: Array<{ whisper?: string[]; blind?: boolean; content?: string }> = [];
    const runtime = {
      CONST: {
        DICE_ROLL_MODES: { BLIND: "blindroll" },
        DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 },
        TOKEN_DISPOSITIONS: { FRIENDLY: 1, HOSTILE: -1, SECRET: -2 },
      },
      window: { localStorage: storage },
      game: {
        world: { id: "npc-id-world" },
        user: { id: "gm-1", isGM: true },
        users: [{ id: "gm-1", isGM: true }, { id: "player-1", isGM: false }],
        settings: { get: () => ({ version: 1, entries: {} }) },
        combat: { started: true },
      },
      ChatMessage: { create: async (p: { whisper?: string[]; blind?: boolean; content?: string }) => { posted.push(p); return p; } },
    };

    // 1. Intelligent NPC turn whispers strictly GM-only prompt targeting opposing PC
    const dragonCombat = {
      id: "cmb-npc",
      started: true,
      round: 1,
      turn: 0,
      combatant: { id: "c-dragon", actor: dragonNpc },
      combatants: [
        { id: "c-dragon", actor: dragonNpc, tokenId: "tok-d", token: { id: "tok-d", name: dragonNpc.name, disposition: -1, hidden: false } },
        { id: "c-pc", actor: pc, tokenId: "tok-p", token: { id: "tok-p", name: pc.name, disposition: 1, hidden: false } },
      ],
    };
    const npcPrompt = await handleCombatTurnKnowledgePrompt(dragonCombat, { turn: 0 }, runtime);
    expect(npcPrompt?.shouldPost).toBe(true);
    expect(npcPrompt?.gmOnlyPrompt).toBe(true);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.whisper).toEqual(["gm-1"]); // Strictly GM-only!
    expect(posted[0]!.blind).toBe(true);
    expect(posted[0]!.content).toContain("Identify Capt. Quinn");

    // 2. Mindless ooze does NOT spam GM with a turn prompt
    const oozeCombat = { ...dragonCombat, turn: 1, combatant: { id: "c-ooze", actor: mindlessOoze } };
    const oozePrompt = await handleCombatTurnKnowledgePrompt(oozeCombat, { turn: 1 }, runtime);
    expect(oozePrompt).toBeNull();
    expect(posted).toHaveLength(1);

    // 3. GM executes Dragon -> Capt. Quinn Knowledge (local) check (PC level 6 -> DC 16)
    const exec = await executeGmKnowledgeCheck(
      {
        actors: [dragonNpc],
        target: pc,
        takeMode: "take10",
        inCombat: false,
        postToChat: true,
      },
      runtime,
    );
    expect(exec?.results[0]?.canonicalSkillId).toBe("knowledge.local");
    expect(exec?.results[0]?.dc).toBe(16); // 10 + PC level 6
    expect(exec?.results[0]?.passed).toBe(true); // 10 + 12 = 22 >= 16
    expect(exec?.results[0]?.factsUnlocked).toBe(2);
    expect(exec?.resultView.isNpcRoller).toBe(true);
    expect(posted[1]!.whisper).toEqual(["gm-1"]); // Blind GM-only!

    // 4. Dialog context separates PC & NPC rollers/targets for GM only
    const gmDialog = prepareKnowledgeCheckDialogContext({
      viewerIsGm: true,
      mode: "identify-creature",
      actors: [
        { id: pc.id, name: pc.name, actorType: "character", skills: extractActorSkillOptions(pc) },
        { id: dragonNpc.id, name: dragonNpc.name, actorType: "npc", skills: extractActorSkillOptions(dragonNpc) },
      ],
      selectedActorIds: [dragonNpc.id],
      availableTargets: [
        { id: dragonNpc.id, name: dragonNpc.name, actorType: "npc" },
        { id: pc.id, name: pc.name, actorType: "character" },
      ],
      selectedTargetId: pc.id,
      target: { targetId: pc.id, speciesKey: "capt_quinn", name: pc.name, cr: 6, creatureTypes: ["humanoid"] },
    });
    expect(gmDialog.isNpcRoller).toBe(true);
    expect(gmDialog.hasNpcActors).toBe(true);
    expect(gmDialog.pcTargets).toHaveLength(1);
    expect(gmDialog.submitLabel).toBe("Roll GM Monster Knowledge Check");
  });
});
