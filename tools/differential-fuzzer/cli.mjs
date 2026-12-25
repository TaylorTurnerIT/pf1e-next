#!/usr/bin/env node
/**
 * CLI entry point for the PF1e-Next multi-core algebraic differential fuzzer.
 *
 * Example:
 *   node tools/differential-fuzzer/cli.mjs \
 *     --seed 20261224 --count 2000 --workers 4 \
 *     --foundry-sample-rate 0.15 --out out/fuzz_triage_report.json
 */

import { createFoundryEvaluator } from "./foundry-evaluator.mjs";
import {
  DEFAULT_PYTHON_BIN,
  DEFAULT_TRACK_B_DIR,
  runDifferentialCampaign,
} from "./runner.mjs";

if (process.argv.includes("--foundry-batch")) {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const records = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const fe = await createFoundryEvaluator({ preloadPacks: ["classes"] });
  const results = [];
  for (const rec of records) {
    results.push(await fe.evaluateCase(rec));
  }
  const stats = fe.getStats();
  process.stdout.write(`__FOUNDRY_BATCH_JSON__:${JSON.stringify({ ...stats, results })}\n`);
  process.exit(0);
}

/**
 * Parse command-line flags into a runner options object.
 *
 * @param {string[]} argv - Raw process args (excluding node & script).
 * @returns {object} Parsed options.
 */
function parseArgs(argv) {
  const opts = {
    seed: 20261224, // eslint-disable-line unicorn/numeric-separators-style
    count: 2_000,
    minutes: null,
    workers: 4,
    families: undefined,
    includeExtended: false,
    overlap: false,
    profiles: "",
    foundrySampleRate: 0.15,
    maxShrink: 40,
    out: "out/fuzz_triage_report.json",
    trackBDir: DEFAULT_TRACK_B_DIR,
    pythonBin: DEFAULT_PYTHON_BIN,
    quiet: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for flag ${arg}`);
      }
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case "--seed":
        opts.seed = Number(next());
        break;
      case "--count":
        opts.count = Number(next());
        break;
      case "--minutes":
        opts.minutes = Number(next());
        break;
      case "--workers":
        opts.workers = Number(next());
        break;
      case "--families":
        opts.families = next();
        break;
      case "--include-extended":
        opts.includeExtended = true;
        break;
      case "--overlap":
        opts.overlap = true;
        break;
      case "--profiles":
        opts.profiles = next();
        break;
      case "--foundry-sample-rate":
        opts.foundrySampleRate = Number(next());
        break;
      case "--max-shrink":
        opts.maxShrink = Number(next());
        break;
      case "--out":
        opts.out = next();
        break;
      case "--track-b-dir":
        opts.trackBDir = next();
        break;
      case "--python-bin":
        opts.pythonBin = next();
        break;
      case "--quiet":
        opts.quiet = true;
        break;
      case "--help":
      case "-h":
        console.log([
          "Usage: node tools/differential-fuzzer/cli.mjs [options]",
          "  --seed <int>                  Deterministic RNG seed (default: 20261224)",
          "  --count <int>                 Total cases across workers (default: 2000)",
          "  --minutes <float>             Time-boxed campaign duration (overrides --count)",
          "  --workers <int>               Persistent Python oracle workers (default: 4)",
          "  --families <csv>              Comma-separated oracle families",
          "  --include-extended            Append Wave-18 extended RAW oracle families",
          "  --overlap                     Run Wave C combinatorial multi-ability overlap families",
          "  --profiles <csv>              Optional capability profile filter",
          "  --foundry-sample-rate <0..1>  Fraction sampled in real Headless Foundry (default: 0.15)",
          "  --max-shrink <int>            Max delta-debugging shrink iterations per bug (default: 40)",
          "  --out <path>                  Output triage report JSON path",
          "  --track-b-dir <path>          Track B repository root",
          "  --python-bin <path>           Track B Python executable path",
          "  --quiet                       Suppress summary stdout line",
        ].join("\n"));
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const report = await runDifferentialCampaign(opts);
process.exit(report.summary.workerErrorCount > 0 ? 1 : 0);
