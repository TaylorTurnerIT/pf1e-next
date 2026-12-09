import { fileURLToPath } from "node:url";
import path from "node:path";
import { FoundryHarness } from "../../tools/foundry-harness/client.mjs";

export async function runShard({
  name,
  worldId,
  port,
  joinPlayer = false,
  fn,
}) {
  const t0 = Date.now();
  const harness = new FoundryHarness({ worldId, port });
  try {
    await harness.start();
    const gm = await harness.joinAs("gm");
    const player = joinPlayer ? await harness.joinAs("player") : null;

    const result = await fn({ harness, gm, player });
    const gmErrors = gm.getErrors();
    const playerErrors = player ? player.getErrors() : { pageErrors: [], consoleErrors: [], total: 0 };
    const totalRuntimeErrors = gmErrors.total + playerErrors.total;

    const failures = Array.isArray(result?.failures) ? [...result.failures] : [];
    const passedChecks = Number(result?.passedChecks ?? 0);
    const failedChecks = Number(result?.failedChecks ?? failures.length);
    const ok = Boolean(result?.ok) && failures.length === 0 && totalRuntimeErrors === 0;

    return {
      shard: name,
      port,
      ok,
      passedChecks,
      failedChecks,
      durationMs: Date.now() - t0,
      details: result?.details ?? {},
      failures,
      runtimeErrors: {
        gm: gmErrors,
        ...(player ? { player: playerErrors } : {}),
        total: totalRuntimeErrors,
      },
    };
  }
  catch (err) {
    return {
      shard: name,
      port,
      ok: false,
      passedChecks: 0,
      failedChecks: 1,
      durationMs: Date.now() - t0,
      details: {},
      failures: [err?.stack || String(err)],
      runtimeErrors: { gm: { pageErrors: [], consoleErrors: [], total: 0 }, total: 0 },
    };
  }
  finally {
    await harness.close();
  }
}

export function runShardIfMain(importMetaUrl, runner, defaultPort) {
  if (!process.argv[1] || path.resolve(process.argv[1]) !== fileURLToPath(importMetaUrl)) return;
  const args = process.argv.slice(2);
  const portIdx = args.indexOf("--port");
  const port = portIdx !== -1 && args[portIdx + 1] ? Number(args[portIdx + 1]) : defaultPort;
  runner(port).then((report) => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  }).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
