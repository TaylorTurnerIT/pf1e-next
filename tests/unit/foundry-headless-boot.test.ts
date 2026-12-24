import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { FOUNDRY_APP_DIR } from "../../tools/foundry-headless/boot.mjs";
import type { HeadlessOracleParityReport } from "../../tools/foundry-headless/oracle-parity-bench.mjs";

const execFileAsync = promisify(execFile);
const HAS_LOCAL_FOUNDRY = fs.existsSync(FOUNDRY_APP_DIR);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const BOOT_MODULE_URL = new URL("../../tools/foundry-headless/boot.mjs", import.meta.url).href;
const ORACLE_CLI_PATH = path.join(REPO_ROOT, "tools/foundry-headless/oracle-parity-bench.mjs");

/**
 * Run a snippet in a clean Node.js 24 process so Node's native `node:module`
 * `registerHooks()` handles Foundry's `@common/*` and `@client/*` aliases without
 * Vite's module runner interfering or polluting the Vitest worker global scope.
 */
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
  const marker = "__HEADLESS_JSON__:";
  const line = stdout.split("\n").findLast((l) => l.startsWith(marker));
  if (!line) {
    throw new Error(`No JSON marker in Node subprocess output:\n${stdout}`);
  }
  return JSON.parse(line.slice(marker.length)) as T;
}

describe.skipIf(!HAS_LOCAL_FOUNDRY)("Real headless-Node Foundry VTT v14 runtime", () => {
  it("boots real Foundry v14 classes, loads dist/pf1.mjs, preloads all 13 compiled packs, and executes full ActorPF CRUD", async () => {
    const result = await runInNode<{
      stats: {
        booted: boolean;
        foundryVersion: string;
        systemId: string;
        ruleIndex: { featPrereqCount: number; archetypeCount: number; racesCatalogCount: number };
        compendiums: { registeredPacks: number };
      };
      identities: {
        mergeObjectIsReal: boolean;
        backendIsReal: boolean;
        settingsIsReal: boolean;
        i18nIsReal: boolean;
        fighterIsItem: boolean;
        actorIsDocument: boolean;
        systemIsTypeDataModel: boolean;
        sizeShape: { base: string; value: number };
      };
      checks: {
        bab: number;
        fort: number;
        strAfterUpdate: number;
        modAfterUpdate: number;
        tempSet: number;
        tempDeleted: boolean;
        itemCreated: string;
        itemUpdated: string;
        itemDeleted: boolean;
        combatCreated: boolean;
        actorsAfterReset: number;
        combatsAfterReset: number;
      };
    }>(`
      import { bootHeadlessFoundry, createHeadlessActor, getHeadlessStats, resetHeadlessWorld } from ${JSON.stringify(BOOT_MODULE_URL)};

      const rt = await bootHeadlessFoundry();
      const stats = getHeadlessStats();
      await resetHeadlessWorld();

      const classesPack = game.packs.get("pf1-next.classes");
      const idx = await classesPack.getIndex({ fields: ["name", "system.tag"] });
      const fighterEntry = idx.find((e) => e.name === "Fighter");
      const fighterDoc = await classesPack.getDocument(fighterEntry._id);
      const fighterObj = fighterDoc.toObject();
      delete fighterObj._id;
      fighterObj.system.level = 5;

      const actor = await createHeadlessActor({
        name: "Headless Valeros",
        type: "character",
        system: {
          abilities: {
            str: { value: 16 },
            dex: { value: 14 },
            con: { value: 14 },
            int: { value: 10 },
            wis: { value: 12 },
            cha: { value: 10 },
          },
        },
        items: [fighterObj],
      });

      const bab = actor.system.attributes.bab.total;
      const fort = actor.system.attributes.savingThrows.fort.total;
      const sizeShape = actor.system.traits.size;

      await actor.update({
        "system.abilities.str.value": 18,
        "flags.pf1-next.tempCheck": 42,
      });
      const strAfterUpdate = actor.system.abilities.str.total;
      const modAfterUpdate = actor.system.abilities.str.mod;
      const tempSet = actor.flags["pf1-next"].tempCheck;

      await actor.update({ "flags.pf1-next.tempCheck": new foundry.data.operators.ForcedDeletion() });
      const tempDeleted = actor.flags["pf1-next"]?.tempCheck === undefined;

      const [sword] = await actor.createEmbeddedDocuments("Item", [
        { name: "Longsword", type: "weapon", system: { subType: "martial" } },
      ]);
      const itemCreated = actor.items.get(sword.id)?.name;
      await actor.updateEmbeddedDocuments("Item", [{ _id: sword.id, name: "Masterwork Longsword" }]);
      const itemUpdated = actor.items.get(sword.id)?.name;
      await actor.deleteEmbeddedDocuments("Item", [sword.id]);
      const itemDeleted = actor.items.get(sword.id) === undefined;

      const combat = await Combat.create({ scene: null });
      const combatCreated = Boolean(game.combats.get(combat.id));

      await resetHeadlessWorld();

      console.log("__HEADLESS_JSON__:" + JSON.stringify({
        stats,
        identities: {
          mergeObjectIsReal: foundry.utils.mergeObject === rt.realRefs.mergeObject,
          backendIsReal: CONFIG.DatabaseBackend instanceof rt.realRefs.ClientDatabaseBackend,
          settingsIsReal: game.settings instanceof rt.realRefs.ClientSettings,
          i18nIsReal: game.i18n instanceof rt.realRefs.Localization,
          fighterIsItem: fighterDoc instanceof Item,
          actorIsDocument: actor instanceof foundry.abstract.Document,
          systemIsTypeDataModel: actor.system instanceof foundry.abstract.TypeDataModel,
          sizeShape,
        },
        checks: {
          bab,
          fort,
          strAfterUpdate,
          modAfterUpdate,
          tempSet,
          tempDeleted,
          itemCreated,
          itemUpdated,
          itemDeleted,
          combatCreated,
          actorsAfterReset: game.actors.size,
          combatsAfterReset: game.combats.size,
        },
      }));
      process.exit(0);
    `);

    expect(result.stats.booted).toBe(true);
    expect(result.stats.foundryVersion).toBe("14.371.0");
    expect(result.stats.systemId).toBe("pf1-next");
    expect(result.stats.ruleIndex.featPrereqCount).toBe(2938);
    expect(result.stats.ruleIndex.archetypeCount).toBe(125);
    expect(result.stats.ruleIndex.racesCatalogCount).toBe(80);
    expect(result.stats.compendiums.registeredPacks).toBeGreaterThanOrEqual(20);

    expect(result.identities).toEqual({
      mergeObjectIsReal: true,
      backendIsReal: true,
      settingsIsReal: true,
      i18nIsReal: true,
      fighterIsItem: true,
      actorIsDocument: true,
      systemIsTypeDataModel: true,
      sizeShape: { base: "med", value: 4 },
    });

    expect(result.checks).toEqual({
      bab: 5,
      fort: 6,
      strAfterUpdate: 18,
      modAfterUpdate: 4,
      tempSet: 42,
      tempDeleted: true,
      itemCreated: "Longsword",
      itemUpdated: "Masterwork Longsword",
      itemDeleted: true,
      combatCreated: true,
      actorsAfterReset: 0,
      combatsAfterReset: 0,
    });
  }, 60_000);

  it("achieves 10/10 build parity and 15/15 negative trap parity against proof-oracle.json", async () => {
    const { stdout } = await execFileAsync(
      process.execPath,
      [ORACLE_CLI_PATH, "--no-benchmark"],
      {
        cwd: REPO_ROOT,
        env: process.env,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    const jsonStart = stdout.indexOf("{");
    expect(jsonStart).toBeGreaterThanOrEqual(0);
    const report = JSON.parse(stdout.slice(jsonStart)) as HeadlessOracleParityReport;

    expect(report.failures).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.buildsPassed).toBe(10);
    expect(report.buildCount).toBe(10);
    expect(report.trapsPassed).toBe(15);
    expect(report.trapCount).toBe(15);
    expect(report.classIdentities.actorInstanceofDocument).toBe(true);
    expect(report.classIdentities.systemInstanceofTypeDataModel).toBe(true);
    expect(report.classIdentities.mergeObjectIsRealFoundry).toBe(true);
    expect(report.classIdentities.traitsSizeShape).toEqual({ base: "med", value: 4 });
  }, 60_000);
});
