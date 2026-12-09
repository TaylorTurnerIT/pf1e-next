#!/usr/bin/env node
/**
 * PF1e-Next Foundry VTT v14 Live Harness CLI.
 *
 * Subcommands:
 *   smoke [--port 30100] [--world id]
 *     Boots an isolated harness world, connects BOTH GM and Player simultaneously,
 *     verifies game.ready + canvas.ready + pf1.next + pf1eNext + zero errors.
 *
 *   eval [--role gm|player] [--port 30100] "<async JS body>"
 *     Boots a harness session, runs the expression inside the live Foundry client,
 *     prints JSON result, and exits cleanly.
 *
 *   seed [--world id] [--port 30100]
 *     Seeds an isolated shard dataPath and prints its paths.
 */

import { FoundryHarness } from "./client.mjs";
import { seedHarnessShard } from "./seed-world.mjs";

function parseArg(args, flag, fallback) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] !== undefined) return args[idx + 1];
  return fallback;
}

async function runSmoke(args) {
  const port = Number(parseArg(args, "--port", "30100"));
  const worldId = parseArg(args, "--world", "pf1e-next-harness-smoke");
  const harness = new FoundryHarness({ worldId, port });
  try {
    await harness.start();
    const [gm, player] = await Promise.all([
      harness.joinAs("gm"),
      harness.joinAs("player"),
    ]);

    const gmInfo = await gm.eval(() => ({
      systemId: game.system.id,
      systemVersion: game.system.version,
      coreVersion: game.version,
      user: game.user.name,
      isGM: game.user.isGM,
      sceneName: canvas.scene?.name ?? null,
      gridDistance: canvas.grid?.distance ?? null,
      hasPf1Next: Boolean(globalThis.pf1?.next),
      hasPf1eNextGlobal: Boolean(globalThis.pf1eNext),
      packCount: game.packs.size,
      activeUsers: game.users.filter((u) => u.active).map((u) => u.name).sort((a, b) => a.localeCompare(b)),
    }));
    const playerInfo = await player.eval(() => ({
      user: game.user.name,
      isGM: game.user.isGM,
      sceneName: canvas.scene?.name ?? null,
      hasPf1eNextGlobal: Boolean(globalThis.pf1eNext),
    }));

    const gmErrors = gm.getErrors();
    const playerErrors = player.getErrors();
    const summary = { ok: gmErrors.total === 0 && playerErrors.total === 0, gmInfo, playerInfo, gmErrors, playerErrors };
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok || gmInfo.systemId !== "pf1-next" || !gmInfo.hasPf1eNextGlobal || !playerInfo.hasPf1eNextGlobal) {
      process.exitCode = 1;
    }
  }
  finally {
    await harness.close();
  }
}

async function runEval(args) {
  const port = Number(parseArg(args, "--port", "30100"));
  const role = parseArg(args, "--role", "gm");
  const worldId = parseArg(args, "--world", "pf1e-next-harness-eval");
  const expr = args.find((a, i) => !a.startsWith("--") && !["--port", "--role", "--world"].includes(args[i - 1]));
  if (!expr) {
    throw new Error('Usage: node tools/foundry-harness/cli.mjs eval [--role gm|player] "<js body>"');
  }
  const harness = new FoundryHarness({ worldId, port });
  try {
    await harness.start();
    const session = await harness.joinAs(role === "player" ? "player" : "gm");
    const result = await session.eval(async (code) => {
      const fn = new Function(`return (async () => { ${code} })();`);
      return fn();
    }, expr);
    console.log(JSON.stringify({ ok: true, result, errors: session.getErrors() }, null, 2));
  }
  finally {
    await harness.close();
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "smoke":
      await runSmoke(rest);
      break;
    case "eval":
      await runEval(rest);
      break;
    case "seed": {
      const port = Number(parseArg(rest, "--port", "30100"));
      const worldId = parseArg(rest, "--world", "pf1e-next-harness-world");
      const res = await seedHarnessShard({ worldId, port });
      console.log(JSON.stringify(res, null, 2));
      break;
    }
    default:
      console.error("Usage: node tools/foundry-harness/cli.mjs <smoke|eval|seed> [options]");
      process.exitCode = 1;
      break;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
