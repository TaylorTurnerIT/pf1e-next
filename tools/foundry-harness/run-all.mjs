#!/usr/bin/env node
/**
 * Parallel 10-Shard Live Foundry VTT v14 Validation Swarm Runner.
 *
 * Spawns Shards A–J concurrently against isolated APFS-cloned Foundry worlds
 * on ports 30101–30110 and aggregates pass/fail counts and browser runtime errors.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const SHARDS = [
  { id: "A", name: "shard-a-oracle-builder", file: "tests/e2e-foundry/shard-a-oracle-builder.mjs", port: 30101 },
  { id: "B", name: "shard-b-strikes-tactical", file: "tests/e2e-foundry/shard-b-strikes-tactical.mjs", port: 30102 },
  { id: "C", name: "shard-c-combat-privacy", file: "tests/e2e-foundry/shard-c-combat-privacy.mjs", port: 30103 },
  { id: "D", name: "shard-d-spells-metamagic", file: "tests/e2e-foundry/shard-d-spells-metamagic.mjs", port: 30104 },
  { id: "E", name: "shard-e-sheet-ui", file: "tests/e2e-foundry/shard-e-sheet-ui.mjs", port: 30105 },
  { id: "F", name: "shard-f-spells-auras-live", file: "tests/e2e-foundry/shard-f-spells-auras-live.mjs", port: 30106 },
  { id: "G", name: "shard-g-migration-lifecycle", file: "tests/e2e-foundry/shard-g-migration-lifecycle.mjs", port: 30107 },
  { id: "H", name: "shard-h-socket-security", file: "tests/e2e-foundry/shard-h-socket-security.mjs", port: 30108 },
  { id: "I", name: "shard-i-stage2-3-apps", file: "tests/e2e-foundry/shard-i-stage2-3-apps.mjs", port: 30109 },
  { id: "J", name: "shard-j-all54-classes", file: "tests/e2e-foundry/shard-j-all54-classes.mjs", port: 30110 },
];

function runShardProcess(shard) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(
      process.execPath,
      [path.join(REPO_ROOT, shard.file), "--port", String(shard.port)],
      {
        cwd: REPO_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });

    child.on("close", (code) => {
      let parsed = null;
      const start = stdout.indexOf("{");
      const end = stdout.lastIndexOf("}");
      if (start !== -1 && end > start) {
        try {
          parsed = JSON.parse(stdout.slice(start, end + 1));
        }
        catch {
          parsed = null;
        }
      }
      if (!parsed) {
        resolve({
          shard: shard.name,
          port: shard.port,
          ok: false,
          passedChecks: 0,
          failedChecks: 1,
          durationMs: Date.now() - t0,
          failures: [`Shard exited with code ${code}: ${stderr.trim() || stdout.trim() || "no output"}`],
          runtimeErrors: { total: 0 },
        });
        return;
      }
      resolve({
        ...parsed,
        ok: Boolean(parsed.ok) && code === 0,
      });
    });
  });
}

async function main() {
  const t0 = Date.now();
  const filterArg = process.argv.slice(2).find((a) => a.startsWith("--shards="));
  const selected = filterArg
    ? SHARDS.filter((s) => filterArg.slice("--shards=".length).toUpperCase().split(",").includes(s.id))
    : SHARDS;

  console.log(`Launching ${selected.length} live Foundry VTT v14 validation shard(s) in parallel...`);
  const results = await Promise.all(selected.map((s) => runShardProcess(s)));

  const totalPassed = results.reduce((sum, r) => sum + (r.passedChecks || 0), 0);
  const totalFailed = results.reduce((sum, r) => sum + (r.failedChecks || 0), 0);
  const totalRuntimeErrors = results.reduce((sum, r) => sum + (r.runtimeErrors?.total || 0), 0);
  const allOk = results.every((r) => r.ok) && totalFailed === 0 && totalRuntimeErrors === 0;

  const summary = {
    ok: allOk,
    shardsRun: results.length,
    shardsPassed: results.filter((r) => r.ok).length,
    totalPassedChecks: totalPassed,
    totalFailedChecks: totalFailed,
    totalRuntimeErrors,
    wallTimeMs: Date.now() - t0,
    shards: results,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (!allOk) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
