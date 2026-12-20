/**
 * Isolated Foundry VTT v14 World & Shard DataPath Seeder for PF1e-Next Live Harness.
 *
 * Creates a clean, passwordless test world (`Gamemaster` role 4 + `TestPlayer` role 1)
 * and active 20x20 5-ft grid scene (`Harness Arena`) using Foundry's bundled `classic-level`.
 *
 * SAFETY INVARIANT: Never modifies `pf1e-next-test-world` or the user's primary Foundry Data directory.
 * Each harness shard receives its own ephemeral `--dataPath` under `/tmp/pf1e-next-harness/<worldId>/`
 * with an APFS copy-on-write clone (`cp -cR`) of `dist/` so parallel Foundry instances never fight
 * over LevelDB compendium `LOCK` files or `options.json.lock`.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../../module/const.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");
export const DIST_DIR = path.join(REPO_ROOT, "dist");
export const FOUNDRY_APP_DIR = process.env.FOUNDRY_APP_DIR
  ?? "/Applications/Foundry Virtual Tabletop.app/Contents/Resources/app";
export const USER_FOUNDRY_DATA = process.env.USER_FOUNDRY_DATA
  ?? path.join(os.homedir(), "Library/Application Support/FoundryVTT");
export const HARNESS_TMP_ROOT = path.join(os.tmpdir(), "pf1e-next-harness");

export const HARNESS_GM_ID = "HARNESSGMUSER001";
export const HARNESS_PLAYER_ID = "HARNESSPLAYER001";
export const HARNESS_SCENE_ID = "HARNESSARENA0001";
export const HARNESS_LEVEL_ID = "harnessLevel0001";

const PROTECTED_WORLDS = new Set(["pf1e-next-test-world"]);

function loadClassicLevel() {
  const req = createRequire(import.meta.url);
  const candidates = [
    path.join(FOUNDRY_APP_DIR, "node_modules/classic-level"),
    "classic-level",
  ];
  for (const modPath of candidates) {
    try {
      const mod = req(modPath);
      if (mod?.ClassicLevel) return mod.ClassicLevel;
    }
    catch {
      // Try next candidate
    }
  }
  throw new Error(`Could not locate classic-level in ${candidates.join(" or ")}`);
}

function makeStats(now) {
  return {
    coreVersion: "14.371",
    systemId: SYSTEM_ID,
    systemVersion: MIGRATION_SCHEMA_VERSION,
    createdTime: now,
    modifiedTime: now,
    lastModifiedBy: HARNESS_GM_ID,
    compendiumSource: null,
    duplicateSource: null,
    exportSource: null,
  };
}

function cloneSystemDist(targetSystemDir) {
  if (!fs.existsSync(path.join(DIST_DIR, "system.json"))) {
    throw new Error(`Built system missing at ${DIST_DIR}. Run "npm run build:ci" first.`);
  }
  fs.mkdirSync(path.dirname(targetSystemDir), { recursive: true });
  fs.rmSync(targetSystemDir, { recursive: true, force: true });
  // Use macOS APFS copy-on-write clone (`cp -cR`) for instant, ~0-byte isolated packs/ locks.
  try {
    execFileSync("cp", ["-cR", DIST_DIR, targetSystemDir], { stdio: "ignore" });
  }
  catch {
    fs.cpSync(DIST_DIR, targetSystemDir, { recursive: true });
  }
}

/**
 * Prepare an isolated Foundry VTT `--dataPath` directory and seed a clean passwordless world.
 *
 * @param {object} [options]
 * @param {string} [options.worldId="pf1e-next-harness-world"]
 * @param {string} [options.title="PF1e-Next Harness World"]
 * @param {number} [options.port=30100]
 * @param {string} [options.rulesetVariant="paizo_1pp"]
 * @param {string} [options.showNpcDcAndAc="gm-only"]
 * @param {boolean} [options.seedMigrationVersion=true]
 * @param {string} [options.dataPath]
 * @returns {Promise<{ worldId: string, dataPath: string, worldDir: string, port: number }>}
 */
export async function seedHarnessShard({
  worldId = "pf1e-next-harness-world",
  title = "PF1e-Next Harness World",
  port = 30100,
  rulesetVariant = "paizo_1pp",
  showNpcDcAndAc = "gm-only",
  seedMigrationVersion = true,
  dataPath = path.join(HARNESS_TMP_ROOT, worldId),
} = {}) {
  if (PROTECTED_WORLDS.has(worldId)) {
    throw new Error(`Refusing to touch protected user world "${worldId}".`);
  }
  if (path.resolve(dataPath) === path.resolve(USER_FOUNDRY_DATA)) {
    throw new Error("Refusing to seed directly into primary user Foundry Data directory.");
  }

  fs.rmSync(dataPath, { recursive: true, force: true });
  const configDir = path.join(dataPath, "Config");
  const logsDir = path.join(dataPath, "Logs");
  const systemDir = path.join(dataPath, "Data/systems/pf1-next");
  const worldDir = path.join(dataPath, "Data/worlds", worldId);
  const worldDataDir = path.join(worldDir, "data");

  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  fs.mkdirSync(path.join(dataPath, "Data/modules"), { recursive: true });
  fs.mkdirSync(path.join(worldDir, "scenes"), { recursive: true });
  fs.mkdirSync(worldDataDir, { recursive: true });

  // Copy Foundry license.json so the headless server boots cleanly
  const srcLicense = path.join(USER_FOUNDRY_DATA, "Config/license.json");
  if (!fs.existsSync(srcLicense)) {
    throw new Error(`Foundry license.json not found at ${srcLicense}`);
  }
  fs.copyFileSync(srcLicense, path.join(configDir, "license.json"));

  // Write shard-local options.json
  const optionsJson = {
    dataPath,
    compressStatic: false,
    fullscreen: false,
    hostname: "127.0.0.1",
    language: "en.core",
    localHostname: "127.0.0.1",
    port,
    proxyHops: 1,
    proxyPort: null,
    proxySSL: false,
    routePrefix: null,
    updateChannel: "stable",
    upnp: false,
    adminUsername: null,
    awsConfig: null,
    compressSocket: false,
    cssTheme: "dark",
    tempDir: null,
    deleteNEDB: false,
    hotReload: false,
    passwordSalt: null,
    unixSocket: null,
    externalAdminAuth: false,
    sslCert: null,
    sslKey: null,
    world: worldId,
    serviceConfig: null,
    telemetry: false,
  };
  fs.writeFileSync(path.join(configDir, "options.json"), JSON.stringify(optionsJson, null, 2));

  // APFS clone built system into shard Data/systems/pf1-next
  cloneSystemDist(systemDir);

  // Write world.json
  const worldJson = {
    title,
    system: SYSTEM_ID,
    id: worldId,
    coreVersion: "14.371",
    compatibility: {
      minimum: "14",
      verified: "14",
    },
    systemVersion: MIGRATION_SCHEMA_VERSION,
    lastPlayed: new Date().toUTCString(),
    playtime: 0,
    description: "Automated PF1e-Next Foundry VTT v14 validation harness world.",
    flags: {},
  };
  fs.writeFileSync(path.join(worldDir, "world.json"), JSON.stringify(worldJson, null, 2));

  // Initialize LevelDB collections with clean v14 documents
  const ClassicLevel = loadClassicLevel();
  const now = Date.now();
  const stats = makeStats(now);

  // 1. Users (Gamemaster role 4 + TestPlayer role 1, both with empty password hashed per Foundry v14 pbkdf2)
  const makeEmptyPassword = () => {
    const passwordSalt = crypto.randomBytes(32).toString("hex");
    const password = crypto.pbkdf2Sync("", passwordSalt, 1000, 64, "sha512").toString("hex");
    return { password, passwordSalt };
  };
  const usersDb = new ClassicLevel(path.join(worldDataDir, "users"), { valueEncoding: "json" });
  await usersDb.put(`!users!${HARNESS_GM_ID}`, {
    _id: HARNESS_GM_ID,
    name: "Gamemaster",
    role: 4,
    ...makeEmptyPassword(),
    avatar: null,
    character: null,
    color: "#3b82f6",
    pronouns: "",
    hotbar: {},
    permissions: {},
    flags: {},
    _stats: stats,
  });
  await usersDb.put(`!users!${HARNESS_PLAYER_ID}`, {
    _id: HARNESS_PLAYER_ID,
    name: "TestPlayer",
    role: 1,
    ...makeEmptyPassword(),
    avatar: null,
    character: null,
    color: "#10b981",
    pronouns: "",
    hotbar: {},
    permissions: {},
    flags: {},
    _stats: stats,
  });
  await usersDb.close();

  // 2. Active 20x20 5-ft grid v14 Scene ("Harness Arena")
  const scenesDb = new ClassicLevel(path.join(worldDataDir, "scenes"), { valueEncoding: "json" });
  await scenesDb.put(`!scenes!${HARNESS_SCENE_ID}`, {
    _id: HARNESS_SCENE_ID,
    name: "Harness Arena",
    active: true,
    navigation: true,
    navOrder: 0,
    navName: "Harness Arena",
    width: 2000,
    height: 2000,
    padding: 0,
    shiftX: 0,
    shiftY: 0,
    initial: { x: 1000, y: 1000, scale: 0.75 },
    initialLevel: HARNESS_LEVEL_ID,
    grid: {
      type: 1,
      size: 100,
      style: "solidLines",
      thickness: 1,
      color: "#334155",
      alpha: 0.25,
      distance: 5,
      units: "ft",
    },
    tokenVision: false,
    fog: { exploration: false, reset: null },
    environment: {
      darknessLevel: 0,
      darknessLock: false,
    },
    levels: [HARNESS_LEVEL_ID],
    tokens: [],
    walls: [],
    lights: [],
    drawings: [],
    notes: [],
    regions: [],
    sounds: [],
    templates: [],
    tiles: [],
    flags: {},
    _stats: stats,
  });
  await scenesDb.put(`!scenes.levels!${HARNESS_SCENE_ID}.${HARNESS_LEVEL_ID}`, {
    _id: HARNESS_LEVEL_ID,
    name: "Ground Level",
    elevation: { bottom: 0, top: 100 },
    background: {
      color: "#181d25",
      src: null,
      tint: "#ffffff",
      alphaThreshold: 0.75,
    },
    foreground: { src: null, tint: "#ffffff", alphaThreshold: 0.75 },
    fog: { src: null },
    textures: { anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0, fit: "fill", scaleX: 1, scaleY: 1, rotation: 0 },
    visibility: { levels: [HARNESS_LEVEL_ID] },
    flags: {},
    _stats: stats,
  });
  await scenesDb.close();

  // 3. World settings (suppress first-launch popups, set PF1e rules defaults)
  const settingsDb = new ClassicLevel(path.join(worldDataDir, "settings"), { valueEncoding: "json" });
  const initialSettings = [
    [`${SYSTEM_ID}.firstLaunch`, false],
    ...(seedMigrationVersion ? [[`${SYSTEM_ID}.systemMigrationVersion`, MIGRATION_SCHEMA_VERSION]] : []),
    [`${SYSTEM_ID}.units`, "imperial"],
    [`${SYSTEM_ID}.distanceUnits`, "default"],
    [`${SYSTEM_ID}.weightUnits`, "default"],
    [`${SYSTEM_ID}.showNpcDcAndAc`, showNpcDcAndAc],
    [`${SYSTEM_ID}.rulesetVariant`, rulesetVariant],
    [`${SYSTEM_ID}.autoApplyDamage`, false],
    [`${SYSTEM_ID}.obscureSaveDCs`, true],
    [`${SYSTEM_ID}.initiativeTiebreaker`, true],
    ["core.gridDiagonals", 4],
    ["core.nue.shownTips", true],
    ["core.time", 0],
    ["core.tokenDragPreview", false],
  ];
  for (let i = 0; i < initialSettings.length; i += 1) {
    const [key, val] = initialSettings[i];
    const id = `HSET${String(i + 1).padStart(12, "0")}`;
    await settingsDb.put(`!settings!${id}`, {
      _id: id,
      key,
      user: null,
      value: JSON.stringify(val),
      _stats: stats,
    });
  }
  await settingsDb.close();

  // Initialize remaining standard Foundry LevelDB folders so Foundry finds clean empty DBs
  const emptyCollections = ["actors", "cards", "combats", "fog", "folders", "items", "journal", "macros", "messages", "playlists", "tables"];
  for (const col of emptyCollections) {
    const db = new ClassicLevel(path.join(worldDataDir, col), { valueEncoding: "json" });
    await db.close();
  }

  return { worldId, dataPath, worldDir, port };
}

/**
 * Remove an ephemeral shard `--dataPath` cleanly.
 *
 * @param {string} dataPath
 */
export function cleanupHarnessShard(dataPath) {
  if (!dataPath) return;
  const resolved = path.resolve(dataPath);
  if (!resolved.startsWith(path.resolve(HARNESS_TMP_ROOT))) {
    throw new Error(`Refusing to delete non-harness directory: ${resolved}`);
  }
  fs.rmSync(resolved, { recursive: true, force: true });
}

// Allow direct CLI usage: `node tools/foundry-harness/seed-world.mjs [--world id] [--port 30100]`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const worldIdx = args.indexOf("--world");
  const portIdx = args.indexOf("--port");
  const worldId = worldIdx !== -1 && args[worldIdx + 1] ? args[worldIdx + 1] : "pf1e-next-harness-world";
  const port = portIdx !== -1 && args[portIdx + 1] ? Number(args[portIdx + 1]) : 30100;
  seedHarnessShard({ worldId, port })
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
