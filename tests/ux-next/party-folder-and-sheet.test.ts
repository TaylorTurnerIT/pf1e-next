import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  addPartyMemberRefs,
  buildPartyDirectoryViewModel,
  buildPartyLanguagesSummary,
  buildPartySensesSummary,
  buildPartySkillsMatrix,
  computeCurrencyDistribution,
  computeOverlandTravelPace,
  computePartyApl,
  computePartyTokenFormation,
  currencyPoolToCopper,
  normalizePartyMemberRefs,
  preparePartySheetViewModel,
  removePartyMemberRefs,
  reorderPartyMemberRefs,
  updatePartyMemberRole,
  type PartyMemberSnapshot,
} from "../../module/ux-next/party/party-sheet-engine";
import { FOUNDRY_APP_DIR } from "../../tools/foundry-headless/boot.mjs";

const execFileAsync = promisify(execFile);
const HAS_LOCAL_FOUNDRY = fs.existsSync(FOUNDRY_APP_DIR);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const BOOT_MODULE_URL = new URL("../../tools/foundry-headless/boot.mjs", import.meta.url).href;

function makeMember(overrides: Partial<PartyMemberSnapshot> & { id: string; name: string }): PartyMemberSnapshot {
  return {
    uuid: `Actor.${overrides.id}`,
    img: `icons/${overrides.id}.webp`,
    type: "character",
    level: 5,
    classSummary: "Fighter 5",
    race: "Human",
    alignment: "NG",
    role: "",
    marchingOrder: 1,
    hp: { value: 42, max: 45, temp: 0 },
    ac: 20,
    touchAc: 12,
    flatFootedAc: 18,
    cmd: 21,
    saves: { fort: 6, ref: 3, will: 2 },
    initiative: 2,
    speedFt: 30,
    senses: [],
    languages: ["Common"],
    conditions: [],
    skills: {
      per: { mod: 5, rank: 2 },
      sen: { mod: 1, rank: 0 },
      ste: { mod: 2, rank: 0 },
      dev: { mod: 2, rank: 0, rt: true },
      kar: { mod: 0, rank: 0, rt: true },
    },
    wealthGp: 250,
    canEdit: true,
    ...overrides,
  };
}

describe("PF1e-Next Party Engine (pure TS)", () => {
  it("normalizes, adds, removes, reorders, and updates member roles cleanly", () => {
    const initial = normalizePartyMemberRefs([
      "Actor.a",
      { uuid: "Actor.b", role: "scout" },
      "Actor.a",
      "",
      null,
    ]);
    expect(initial).toEqual([
      { uuid: "Actor.a", role: "", notes: "" },
      { uuid: "Actor.b", role: "scout", notes: "" },
    ]);

    const added = addPartyMemberRefs(initial, ["Actor.b", "Actor.c"]);
    expect(added.map((m) => m.uuid)).toEqual(["Actor.a", "Actor.b", "Actor.c"]);

    const movedUp = reorderPartyMemberRefs(added, "Actor.c", { delta: -1 });
    expect(movedUp.map((m) => m.uuid)).toEqual(["Actor.a", "Actor.c", "Actor.b"]);

    const roled = updatePartyMemberRole(movedUp, "Actor.c", "point");
    expect(roled.find((m) => m.uuid === "Actor.c")?.role).toBe("point");

    // Removing by bare actor ID matches trailing segment of Actor.<id>
    const removed = removePartyMemberRefs(roled, ["b"]);
    expect(removed.map((m) => m.uuid)).toEqual(["Actor.a", "Actor.c"]);
  });

  it("computes strict Paizo 1PP RAW Average Party Level (CRB p. 397)", () => {
    // Standard 4-PC party: no size adjustment
    expect(computePartyApl([5, 5, 6, 4])).toEqual({
      memberCount: 4,
      rawAverage: 5,
      sizeAdjustment: 0,
      apl: 5,
    });

    // Small 3-PC party: -1 adjustment
    expect(computePartyApl([5, 5, 5])).toEqual({
      memberCount: 3,
      rawAverage: 5,
      sizeAdjustment: -1,
      apl: 4,
    });

    // Small 2-PC level-1 party floors at APL 1
    expect(computePartyApl([1, 1])).toEqual({
      memberCount: 2,
      rawAverage: 1,
      sizeAdjustment: -1,
      apl: 1,
    });

    // Large 6-PC party: +1 adjustment
    expect(computePartyApl([7, 7, 7, 7, 7, 7])).toEqual({
      memberCount: 6,
      rawAverage: 7,
      sizeAdjustment: 1,
      apl: 8,
    });

    // Empty party
    expect(computePartyApl([])).toEqual({
      memberCount: 0,
      rawAverage: 0,
      sizeAdjustment: 0,
      apl: 0,
    });
  });

  it("computes strict Paizo 1PP RAW overland travel pace from slowest member (CRB pp. 170-172)", () => {
    // 20 ft Dwarf slows down 30 ft party to 2 mph / 16 mi/day on road
    const roadWalk = computeOverlandTravelPace([30, 30, 20, 40], { terrain: "road", pace: "walk" });
    expect(roadWalk.slowestSpeedFt).toBe(20);
    expect(roadWalk.milesPerHour).toBe(2);
    expect(roadWalk.milesPerDay).toBe(16);
    expect(roadWalk.note).toBeNull();

    // Trackless forest (x0.5) for 30 ft party -> 1.5 mph / 12 mi/day
    const forestWalk = computeOverlandTravelPace([30, 30], { terrain: "trackless_forest", pace: "walk" });
    expect(forestWalk.milesPerHour).toBe(1.5);
    expect(forestWalk.milesPerDay).toBe(12);

    // Hustle doubles speed and emits CRB p. 171 fatigue warning
    const hustle = computeOverlandTravelPace([30], { terrain: "highway", pace: "hustle" });
    expect(hustle.milesPerHour).toBe(6);
    expect(hustle.milesPerDay).toBe(48);
    expect(hustle.note).toContain("nonlethal");

    // Forced march adds 2 extra hours (10 hr) with CRB p. 171 Con check note
    const forced = computeOverlandTravelPace([30], { terrain: "road", pace: "forced_march" });
    expect(forced.milesPerDay).toBe(30);
    expect(forced.note).toContain("DC 10");
  });

  it("conserves exact copper during currency splits in both convert and exact modes", () => {
    const pool = { pp: 1, gp: 5, sp: 3, cp: 7 }; // 1537 cp total
    const recipients = ["pc1", "pc2", "pc3", "pc4"];

    const convertPlan = computeCurrencyDistribution(pool, recipients, { mode: "convert" });
    expect(convertPlan.canDistribute).toBe(true);
    expect(convertPlan.totalCopperBefore).toBe(1537);
    expect(convertPlan.distributedCopper + convertPlan.remainderCopper).toBe(1537);
    // 1537 / 4 = 384 cp each (3 gp, 8 sp, 4 cp) with 1 cp remainder
    expect(convertPlan.shares[0]!.coins).toEqual({ pp: 0, gp: 3, sp: 8, cp: 4 });
    expect(convertPlan.remainder).toEqual({ pp: 0, gp: 0, sp: 0, cp: 1 });

    const exactPool = { pp: 5, gp: 10, sp: 7, cp: 3 };
    const exactPlan = computeCurrencyDistribution(exactPool, recipients, { mode: "exact" });
    expect(exactPlan.canDistribute).toBe(true);
    expect(exactPlan.shares[0]!.coins).toEqual({ pp: 1, gp: 2, sp: 1, cp: 0 });
    expect(exactPlan.remainder).toEqual({ pp: 1, gp: 2, sp: 3, cp: 3 });
    expect(exactPlan.distributedCopper + exactPlan.remainderCopper).toBe(currencyPoolToCopper(exactPool));
  });

  it("enforces PF1e trained-only rules and highlights best-in-party in the Skills Matrix", () => {
    const fighter = makeMember({
      id: "valeros",
      name: "Valeros",
      skills: {
        per: { mod: 4, rank: 1 },
        dev: { mod: 4, rank: 0, rt: true }, // High Dex mod but UNTRAINED
        kar: { mod: 1, rank: 0, rt: true },
      },
    });
    const rogue = makeMember({
      id: "merisiel",
      name: "Merisiel",
      skills: {
        per: { mod: 11, rank: 5 },
        dev: { mod: 12, rank: 5, rt: true }, // Trained
        kar: { mod: 0, rank: 0, rt: true },
      },
    });
    const wizard = makeMember({
      id: "ezren",
      name: "Ezren",
      skills: {
        per: { mod: 3, rank: 0 },
        dev: { mod: 2, rank: 0, rt: true },
        kar: { mod: 14, rank: 5, rt: true }, // Trained
      },
    });

    const scouting = buildPartySkillsMatrix([fighter, rogue, wizard], "scouting");
    const perRow = scouting.find((r) => r.key === "per")!;
    expect(perRow.bestModifier).toBe(11);
    expect(perRow.cells.find((c) => c.memberId === "merisiel")?.isBest).toBe(true);
    expect(perRow.cells.find((c) => c.memberId === "valeros")?.isBest).toBe(false);

    const devRow = scouting.find((r) => r.key === "dev")!;
    expect(devRow.trainedOnly).toBe(true);
    expect(devRow.cells.find((c) => c.memberId === "valeros")?.canRoll).toBe(false);
    expect(devRow.cells.find((c) => c.memberId === "merisiel")?.canRoll).toBe(true);
    expect(devRow.cells.find((c) => c.memberId === "merisiel")?.isBest).toBe(true);

    const knowledge = buildPartySkillsMatrix([fighter, rogue, wizard], "knowledge");
    const arcanaRow = knowledge.find((r) => r.key === "kar")!;
    expect(arcanaRow.bestModifier).toBe(14);
    expect(arcanaRow.cells.find((c) => c.memberId === "ezren")?.isBest).toBe(true);
    expect(arcanaRow.cells.find((c) => c.memberId === "valeros")?.canRoll).toBe(false);
  });

  it("aggregates shared languages and special senses across party members", () => {
    const members = [
      makeMember({ id: "a", name: "Harsk", languages: ["Common", "Dwarven"], senses: ["Darkvision 60 ft"] }),
      makeMember({ id: "b", name: "Merisiel", languages: ["Common", "Elven"], senses: ["Low-Light Vision"] }),
      makeMember({ id: "c", name: "Seoni", languages: ["Common", "Draconic", "Elven"], senses: ["Darkvision 60 ft"] }),
    ];

    const langs = buildPartyLanguagesSummary(members);
    expect(langs.map((l) => l.label)).toEqual(["Common", "Draconic", "Dwarven", "Elven"]);
    expect(langs.find((l) => l.label === "Common")?.speakers).toEqual(["Harsk", "Merisiel", "Seoni"]);
    expect(langs.find((l) => l.label === "Elven")?.speakers).toEqual(["Merisiel", "Seoni"]);

    const senses = buildPartySensesSummary(members);
    expect(senses.map((s) => s.label)).toEqual(["Darkvision 60 ft", "Low-Light Vision"]);
    expect(senses.find((s) => s.label === "Darkvision 60 ft")?.speakers).toEqual(["Harsk", "Seoni"]);
  });

  it("computes deterministic grid-aligned canvas drop formations", () => {
    const points = computePartyTokenFormation(1000, 1000, 100, 4, 2);
    expect(points).toHaveLength(4);
    expect(points).toEqual([
      { index: 0, x: 950, y: 950 },
      { index: 1, x: 1050, y: 950 },
      { index: 2, x: 950, y: 1050 },
      { index: 3, x: 1050, y: 1050 },
    ]);
  });

  it("builds duplicate-free Actors Directory Party Folder view model with multiple parties", () => {
    const vm = buildPartyDirectoryViewModel({
      actors: [
        { id: "party1", uuid: "Actor.party1", name: "Main Party", img: null, type: "party", memberRefs: [{ uuid: "Actor.pc1", role: "point" }, { uuid: "Actor.pc2", role: "" }] },
        { id: "party2", uuid: "Actor.party2", name: "Side Quest", img: null, type: "party", memberRefs: [{ uuid: "Actor.pc3", role: "" }] },
        { id: "pc1", uuid: "Actor.pc1", name: "Valeros", img: null, type: "character", subtitle: "Fighter 5" },
        { id: "pc2", uuid: "Actor.pc2", name: "Kyra", img: null, type: "character", subtitle: "Cleric 5" },
        { id: "pc3", uuid: "Actor.pc3", name: "Ezren", img: null, type: "character", subtitle: "Wizard 5" },
        { id: "npc1", uuid: "Actor.npc1", name: "Goblin", img: null, type: "npc" },
      ],
      activePartyId: "party1",
      isGm: true,
    });

    expect(vm.visible).toBe(true);
    expect(vm.activeParty?.id).toBe("party1");
    expect(vm.members.map((m) => m.id)).toEqual(["pc1", "pc2"]);
    expect(vm.members[0]?.roleLabel).toBe("Point / Vanguard");
    expect(vm.otherParties.map((p) => p.id)).toEqual(["party2"]);

    // Party actors and active party members are hidden from the normal tree, while non-members remain visible
    expect(vm.hiddenActorIds.has("party1")).toBe(true);
    expect(vm.hiddenActorIds.has("party2")).toBe(true);
    expect(vm.hiddenActorIds.has("pc1")).toBe(true);
    expect(vm.hiddenActorIds.has("pc2")).toBe(true);
    expect(vm.hiddenActorIds.has("pc3")).toBe(false);
    expect(vm.hiddenActorIds.has("npc1")).toBe(false);

    // Non-GM with no parties at all sees no empty GM folder clutter
    const playerEmpty = buildPartyDirectoryViewModel({
      actors: [{ id: "npc1", uuid: "Actor.npc1", name: "Goblin", img: null, type: "npc" }],
      activePartyId: "",
      isGm: false,
    });
    expect(playerEmpty.visible).toBe(false);
  });

  it("enforces GM-only notes privacy and zero-clutter condition/sense chips on Party Sheet view model", () => {
    const cleanMember = makeMember({ id: "pc1", name: "Valeros", senses: [], conditions: [] });
    const playerVm = preparePartySheetViewModel({
      members: [cleanMember],
      currency: { pp: 0, gp: 40, sp: 0, cp: 0 },
      stashItemsGp: 150,
      viewerIsGm: false,
    });
    expect(playerVm.gmNotesVisible).toBe(false);
    expect(playerVm.members[0]!.hasConditions).toBe(false);
    expect(playerVm.members[0]!.hasSenses).toBe(false);
    expect(playerVm.members[0]!.metaLine).toBe("Human · Fighter 5");
    expect(playerVm.stashTotalGp).toBe(190);

    const gmVm = preparePartySheetViewModel({
      members: [cleanMember],
      currency: { pp: 0, gp: 40, sp: 0, cp: 0 },
      stashItemsGp: 150,
      viewerIsGm: true,
      showAlignment: true,
    });
    expect(gmVm.gmNotesVisible).toBe(true);
    expect(gmVm.members[0]!.metaLine).toBe("Human · Fighter 5 · NG");
  });
});

async function runInNode<T>(script: string): Promise<T> {
  const { stdout } = await execFileAsync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      cwd: REPO_ROOT,
      env: process.env,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  const marker = "__PARTY_HEADLESS_JSON__:";
  const line = stdout.split("\n").findLast((l) => l.startsWith(marker));
  if (!line) {
    throw new Error(`No JSON marker in headless Node output:\n${stdout}`);
  }
  return JSON.parse(line.slice(marker.length)) as T;
}

describe.skipIf(!HAS_LOCAL_FOUNDRY)("Real headless-Node Foundry v14 Party Actor & Stash integration", () => {
  it("creates a real type='party' ActorPF, tracks active party via game.actors.party, splits currency, and transfers stash items", async () => {
    const result = await runInNode<{
      activePartyName: string | null;
      memberNames: string[];
      reorderedNames: string[];
      roleAfterUpdate: string;
      splitSuccess: boolean;
      valerosGp: number;
      kyraGp: number;
      stashRemainderCp: number;
      partyPotionQtyLeft: number;
      kyraPotionQty: number;
    }>(`
      import { bootHeadlessFoundry, createHeadlessActor, resetHeadlessWorld } from ${JSON.stringify(BOOT_MODULE_URL)};

      await bootHeadlessFoundry();
      await resetHeadlessWorld();

      const valeros = await createHeadlessActor({
        name: "Valeros",
        type: "character",
        system: { currency: { pp: 0, gp: 10, sp: 0, cp: 0 } },
      });
      const kyra = await createHeadlessActor({
        name: "Kyra",
        type: "character",
        system: { currency: { pp: 0, gp: 5, sp: 0, cp: 0 } },
      });

      const party = await pf1.utils.party.createParty({
        name: "Sandpoint Heroes",
        members: [valeros, kyra],
        activate: true,
        renderSheet: false,
      });

      const activePartyName = game.actors.party?.name ?? null;
      const memberNames = party.system.resolvedMembers.map((m) => m.name);

      await party.system.reorderMember(kyra.uuid, { delta: -1 });
      const reorderedNames = party.system.resolvedMembers.map((m) => m.name);

      await party.system.setMemberRole(valeros.uuid, "point");
      const roleAfterUpdate = party.system.members.find((m) => m.uuid === valeros.uuid)?.role ?? "";

      // Deposit 21 gp + 1 cp (2101 cp) into Party Stash and split evenly across 2 members -> 10 gp 5 sp each, 1 cp left
      await party.update({ "system.currency": { pp: 0, gp: 21, sp: 0, cp: 1 } });
      const splitPlan = await party.system.distributeCurrency({ mode: "convert", postChat: false });

      // Add a stack of 5 Cure Light Wounds potions to Party Stash and give 2 to Kyra
      const [potion] = await party.createEmbeddedDocuments("Item", [
        { name: "Potion of Cure Light Wounds", type: "consumable", system: { subType: "potion", quantity: 5, price: { base: 50 } } },
      ]);
      await party.system.transferItemToMember(potion, kyra, { quantity: 2 });

      const partyPotion = party.items.find((i) => i.name === "Potion of Cure Light Wounds");
      const kyraPotion = kyra.items.find((i) => i.name === "Potion of Cure Light Wounds");

      console.log("__PARTY_HEADLESS_JSON__:" + JSON.stringify({
        activePartyName,
        memberNames,
        reorderedNames,
        roleAfterUpdate,
        splitSuccess: splitPlan.canDistribute,
        valerosGp: valeros.system.currency.gp,
        kyraGp: kyra.system.currency.gp,
        stashRemainderCp: party.system.currency.cp,
        partyPotionQtyLeft: partyPotion?.system?.quantity ?? 0,
        kyraPotionQty: kyraPotion?.system?.quantity ?? 0,
      }));
      process.exit(0);
    `);

    expect(result.activePartyName).toBe("Sandpoint Heroes");
    expect(result.memberNames).toEqual(["Valeros", "Kyra"]);
    expect(result.reorderedNames).toEqual(["Kyra", "Valeros"]);
    expect(result.roleAfterUpdate).toBe("point");
    expect(result.splitSuccess).toBe(true);
    expect(result.valerosGp).toBe(20); // 10 + 10
    expect(result.kyraGp).toBe(15); // 5 + 10
    expect(result.stashRemainderCp).toBe(1);
    expect(result.partyPotionQtyLeft).toBe(3);
    expect(result.kyraPotionQty).toBe(2);
  });
});
