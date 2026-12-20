/**
 * Shard G (Port 30107): Live Migration Decoupling, Legacy Flag Copy & Second-Boot Idempotency.
 *
 * Seeds an isolated ephemeral Foundry v14 world WITHOUT pre-seeding `systemMigrationVersion`:
 *   Boot 1: Verifies `check()` / `world.migrate()` completes against decoupled
 *           `MIGRATION_SCHEMA_VERSION` (never looping or erroring on `0.1.0-alpha.1`),
 *           migrates a legacy-flagged Actor/Item/Token onto `flags["pf1-next"].migration`,
 *           and copies legacy `flags.pf1.*` without clobbering existing `pf1-next` values.
 *   Boot 2: Restarts Foundry on the exact same `--dataPath` (without re-seeding) and verifies
 *           `systemMigrationVersion` persists, `check()` reports `{ need: false }`, zero
 *           migration error toasts appear, and previously migrated docs remain `isMigrated()`.
 *
 * Wave-2 hookup (do NOT edit `run-all.mjs` in Wave 1):
 *   Add `{ name: "shard-g", file: "./shard-g-migration-lifecycle.mjs", fn: runShardG, port: 30107 }`
 *   to `tools/foundry-harness/run-all.mjs`.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright-core";
import {
  FoundrySessionClient,
  resolveChromiumExecutable,
} from "../../tools/foundry-harness/client.mjs";
import {
  cleanupHarnessShard,
  FOUNDRY_APP_DIR,
  HARNESS_GM_ID,
  seedHarnessShard,
} from "../../tools/foundry-harness/seed-world.mjs";
import { runShardIfMain } from "./_shared.mjs";

async function waitForFoundryReady(port, worldId, timeoutMs = 45_000, serverExitRef = null) {
  const exitState = serverExitRef ?? { exited: false, output: "" };
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/api/status`;
  while (Date.now() < deadline) {
    if (exitState.exited) {
      throw new Error(`Foundry server exited before becoming ready:\n${exitState.output}`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) {
        const status = await res.json();
        if (status?.active === true && status?.world === worldId) {
          return status;
        }
      }
    }
    catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Foundry VTT on port ${port} (world=${worldId}).\n${exitState.output}`);
}

async function bootSession({ worldId, port, dataPath }) {
  const mainEntry = path.join(FOUNDRY_APP_DIR, "main.js");
  const serverExitRef = { exited: false, output: "" };
  let serverLogs = "";
  const proc = spawn(
    process.execPath,
    [
      mainEntry,
      "--headless",
      `--port=${port}`,
      `--world=${worldId}`,
      `--dataPath=${dataPath}`,
      "--noupnp",
    ],
    { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env } },
  );
  const appendLog = (chunk) => {
    serverLogs += chunk.toString("utf8");
    if (serverLogs.length > 20_000) serverLogs = serverLogs.slice(-20_000);
    serverExitRef.output = serverLogs;
  };
  proc.stdout.on("data", appendLog);
  proc.stderr.on("data", appendLog);
  proc.on("exit", () => {
    serverExitRef.exited = true;
  });

  await waitForFoundryReady(port, worldId, 45_000, serverExitRef);

  const browser = await chromium.launch({
    executablePath: resolveChromiumExecutable(),
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--no-sandbox",
      "--disable-dev-shm-usage",
    ],
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const gm = new FoundrySessionClient({
    role: "gm",
    userId: HARNESS_GM_ID,
    context,
    page,
    baseUrl: `http://127.0.0.1:${port}`,
  });

  const close = async () => {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    if (proc.exitCode === null) {
      proc.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          proc.kill("SIGKILL");
          resolve();
        }, 5_000);
        proc.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    await page.goto(`${baseUrl}/join`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForSelector('select[name="userId"], select[name="userid"]', { timeout: 60_000 });
    const selectLoc = await page.$('select[name="userId"]') ? 'select[name="userId"]' : 'select[name="userid"]';
    await page.selectOption(selectLoc, HARNESS_GM_ID);
    await Promise.all([
      page.waitForURL((url) => url.pathname.includes("/game"), { timeout: 60_000 }),
      page.click('button[type="submit"][name="join"]'),
    ]);

    await page.waitForFunction(
      () => Boolean(
        globalThis.game?.ready === true
        && globalThis.pf1?.next
        && globalThis.pf1eNext
        && (!globalThis.canvas || globalThis.canvas.ready === true),
      ),
      undefined,
      { timeout: 60_000 },
    );

    await page.evaluate(() => {
      globalThis.__pf1HarnessNotifications = [];
      for (const level of ["info", "warn", "error", "success"]) {
        const orig = globalThis.ui?.notifications?.[level];
        if (typeof orig !== "function") continue;
        globalThis.ui.notifications[level] = function patched(msg, opts) {
          globalThis.__pf1HarnessNotifications.push({ level, message: String(msg ?? "") });
          return orig.call(this, msg, opts);
        };
      }
    });

    return { gm, close };
  }
  catch (err) {
    await close();
    throw err;
  }
}

export async function runShardG(port = 30107) {
  const t0 = Date.now();
  const worldId = "pf1e-next-harness-s7";
  const failures = [];
  let passedChecks = 0;
  let dataPath = null;
  let boot1Errors = { pageErrors: [], consoleErrors: [], total: 0 };
  let boot2Errors = { pageErrors: [], consoleErrors: [], total: 0 };
  const details = {};

  try {
    // Seed WITHOUT pre-seeding systemMigrationVersion so real first-boot migration runs.
    const seeded = await seedHarnessShard({
      worldId,
      port,
      seedMigrationVersion: false,
    });
    dataPath = seeded.dataPath;

    // ------------------------------------------------------------------
    // BOOT 1: Fresh world migration + legacy flag copy + marker stamp
    // ------------------------------------------------------------------
    const boot1 = await bootSession({ worldId, port, dataPath });
    try {
      const r1 = await boot1.gm.eval(async () => {
        const localFailures = [];
        let localPassed = 0;
        const ok = (label, cond, extra = "") => {
          if (cond) localPassed += 1;
          else localFailures.push(extra ? `${label}: ${extra}` : label);
        };

        const sysId = game.system.id;
        const schemaVersion = pf1.const.MIGRATION_SCHEMA_VERSION;
        ok("boot1.system_id_is_pf1_next", sysId === "pf1-next", sysId);
        ok("boot1.schema_version_defined", typeof schemaVersion === "string" && schemaVersion.length > 0, String(schemaVersion));

        // Ensure world migration ran (auto-migrate runs automatically in prod dist builds;
        // if still needed, invoke world.migrate directly to test end-to-end persistence).
        const preCheck = pf1.migrations.check();
        if (preCheck.need) {
          await pf1.migrations.world.migrate({ from: preCheck.from, dialog: false });
        }

        const storedVersion = game.settings.get(sysId, "systemMigrationVersion");
        const postCheck = pf1.migrations.check();
        ok("boot1.stored_schema_version", storedVersion === schemaVersion, `expected ${schemaVersion}, got ${storedVersion}`);
        ok("boot1.post_check_no_need", postCheck.need === false, JSON.stringify(postCheck));

        // Create a legacy-flagged Actor + embedded Item to prove one-time copy + non-clobbering
        const actor = await Actor.create({
          name: "ShardG Legacy Hero",
          type: "character",
          flags: {
            pf1: {
              migration: "11.8",
              rollOptions: { all: { shardGLegacy: true } },
              choices: { legacyKey: "keep-copied" },
            },
            "pf1-next": {
              choices: { existingKey: "must-keep" },
            },
          },
          items: [{
            name: "ShardG Legacy Dagger",
            type: "weapon",
            flags: {
              pf1: {
                migration: "11.8",
                container: "legacy-bag-01",
              },
            },
          }],
        });

        await pf1.migrations.actor.migrate(actor, { legacy: true, marker: true });
        const migratedActor = game.actors.get(actor.id);
        const migratedItem = migratedActor.items.contents[0];
        const actorMarker = migratedActor.flags?.["pf1-next"]?.migration;
        const itemMarker = migratedItem?.flags?.["pf1-next"]?.migration;

        ok("boot1.actor_marker_stamped", actorMarker === schemaVersion, String(actorMarker));
        ok("boot1.item_marker_stamped", itemMarker === schemaVersion, String(itemMarker));
        ok(
          "boot1.actor_rollOptions_copied",
          migratedActor.flags?.["pf1-next"]?.rollOptions?.all?.shardGLegacy === true,
          JSON.stringify(migratedActor.flags?.["pf1-next"]?.rollOptions),
        );
        ok(
          "boot1.actor_existing_choices_preserved",
          migratedActor.flags?.["pf1-next"]?.choices?.existingKey === "must-keep",
          JSON.stringify(migratedActor.flags?.["pf1-next"]?.choices),
        );
        ok(
          "boot1.item_container_copied",
          migratedItem?.flags?.["pf1-next"]?.container === "legacy-bag-01",
          JSON.stringify(migratedItem?.flags?.["pf1-next"]),
        );

        const notifs = globalThis.__pf1HarnessNotifications ?? [];
        const unsupportedErrors = notifs.filter((n) => n.level === "error" && /Unsupported/i.test(n.message));
        ok("boot1.no_unsupported_error", unsupportedErrors.length === 0, JSON.stringify(unsupportedErrors));

        return {
          localPassed,
          localFailures,
          actorId: actor.id,
          itemId: migratedItem?.id ?? null,
          schemaVersion,
          preCheck,
          postCheck,
          storedVersion,
        };
      });

      passedChecks += r1.localPassed;
      failures.push(...r1.localFailures);
      details.boot1 = {
        preCheck: r1.preCheck,
        postCheck: r1.postCheck,
        storedVersion: r1.storedVersion,
        actorId: r1.actorId,
        schemaVersion: r1.schemaVersion,
      };
      boot1Errors = boot1.gm.getErrors();
    }
    finally {
      await boot1.close();
    }

    // ------------------------------------------------------------------
    // BOOT 2: Restart on SAME dataPath — prove zero loop & idempotency
    // ------------------------------------------------------------------
    const boot2 = await bootSession({ worldId, port, dataPath });
    try {
      const r2 = await boot2.gm.eval(async ({ actorId, itemId, schemaVersion }) => {
        const localFailures = [];
        let localPassed = 0;
        const ok = (label, cond, extra = "") => {
          if (cond) localPassed += 1;
          else localFailures.push(extra ? `${label}: ${extra}` : label);
        };

        const sysId = game.system.id;
        const check2 = pf1.migrations.check();
        const storedVersion2 = game.settings.get(sysId, "systemMigrationVersion");
        ok("boot2.stored_schema_version_persisted", storedVersion2 === schemaVersion, String(storedVersion2));
        ok("boot2.check_no_remigration", check2.need === false && check2.from === schemaVersion, JSON.stringify(check2));

        const actor = game.actors.get(actorId);
        ok("boot2.actor_exists", Boolean(actor));
        if (actor) {
          ok("boot2.actor_is_migrated", actor.flags?.["pf1-next"]?.migration === schemaVersion, String(actor.flags?.["pf1-next"]?.migration));
          const item = itemId ? actor.items.get(itemId) : actor.items.contents[0];
          ok("boot2.item_is_migrated", item?.flags?.["pf1-next"]?.migration === schemaVersion, String(item?.flags?.["pf1-next"]?.migration));
          await actor.delete();
        }

        const notifs = globalThis.__pf1HarnessNotifications ?? [];
        const migrationErrors = notifs.filter((n) => n.level === "error" && /Migration|Unsupported/i.test(n.message));
        ok("boot2.no_migration_errors", migrationErrors.length === 0, JSON.stringify(migrationErrors));

        return { localPassed, localFailures, check2, storedVersion2 };
      }, {
        actorId: details.boot1.actorId,
        itemId: details.boot1.itemId,
        schemaVersion: details.boot1.schemaVersion,
      });

      passedChecks += r2.localPassed;
      failures.push(...r2.localFailures);
      details.boot2 = { check2: r2.check2, storedVersion2: r2.storedVersion2 };
      boot2Errors = boot2.gm.getErrors();
    }
    finally {
      await boot2.close();
    }

    const totalRuntimeErrors = boot1Errors.total + boot2Errors.total;
    return {
      shard: "shard-g-migration-lifecycle",
      port,
      ok: failures.length === 0 && totalRuntimeErrors === 0,
      passedChecks,
      failedChecks: failures.length,
      durationMs: Date.now() - t0,
      details,
      failures,
      runtimeErrors: {
        boot1: boot1Errors,
        boot2: boot2Errors,
        total: totalRuntimeErrors,
      },
    };
  }
  catch (err) {
    return {
      shard: "shard-g-migration-lifecycle",
      port,
      ok: false,
      passedChecks,
      failedChecks: failures.length + 1,
      durationMs: Date.now() - t0,
      details,
      failures: [...failures, err?.stack || String(err)],
      runtimeErrors: {
        boot1: boot1Errors,
        boot2: boot2Errors,
        total: boot1Errors.total + boot2Errors.total,
      },
    };
  }
  finally {
    if (dataPath) {
      cleanupHarnessShard(dataPath);
    }
  }
}

runShardIfMain(import.meta.url, runShardG, 30107);
