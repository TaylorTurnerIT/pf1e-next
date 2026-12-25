/**
 * Multi-core streaming differential fuzzing coordinator (`runner.mjs`).
 *
 * Spawns `W` persistent Python oracle worker processes streaming NDJSON directly
 * over stdout pipes (zero process-spawn per case), evaluates 100% of records in
 * Tier 1 pure-TS `pf1e-next`, samples Tier 2 real Headless-Node Foundry v14,
 * deduplicates failures by fingerprint, delta-debug shrinks every unique
 * `REAL_DIVERGENCE`, and re-verifies every shrunk divergence in real Foundry v14.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { evaluateCasePureTs } from "./evaluators.mjs";
import { createFoundryEvaluator } from "./foundry-evaluator.mjs";
import {
  CLASSIFICATION,
  fingerprintMismatch,
  generateVitestSnippet,
  shrinkCase,
} from "./shrinker.mjs";

export const DEFAULT_TRACK_B_DIR = "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769";
export const DEFAULT_PYTHON_BIN = path.join(DEFAULT_TRACK_B_DIR, ".venv/bin/python");
export const DEFAULT_FAMILIES = "legality,derived_sheet,combat_spell,stateful_mutation";
export const EXTENDED_FAMILIES = "concentration_psychic,crit_and_immune,polymorph_size_ladder,kineticist_burn_overflow";

/**
 * Deterministic 32-bit FNV-1a hash for reproducible Foundry sampling.
 *
 * @param {string} text - Input key (`caseId`).
 * @returns {number} Value in `[0, 1)`.
 */
function deterministicUnitHash(text) {
  let hash = 0x811c9dc5; // eslint-disable-line unicorn/numeric-separators-style
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.codePointAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0; // eslint-disable-line unicorn/numeric-separators-style
  }
  return hash / 0x100000000; // eslint-disable-line unicorn/numeric-separators-style
}

/**
 * Partition `totalCount` evenly across `numWorkers` shards.
 *
 * @param {number} totalCount - Requested total case count (0 when time-boxed).
 * @param {number} workerId - Zero-based worker index.
 * @param {number} numWorkers - Total worker count.
 * @returns {number} Shard count.
 */
function shardCount(totalCount, workerId, numWorkers) {
  if (totalCount <= 0) return 0;
  const base = Math.floor(totalCount / numWorkers);
  const rem = totalCount % numWorkers;
  return base + (workerId < rem ? 1 : 0);
}

/**
 * Run a multi-core differential fuzzing campaign and emit a triage report.
 *
 * @param {object} options - Campaign options.
 * @returns {Promise<object>} Complete triage report JSON object.
 */
export async function runDifferentialCampaign(options = {}) {
  const seed = Number(options.seed ?? 20261224); // eslint-disable-line unicorn/numeric-separators-style
  const count = Number(options.count ?? 2_000);
  const minutes = options.minutes !== undefined && options.minutes !== null ? Number(options.minutes) : null;
  const workers = Math.max(1, Math.floor(Number(options.workers ?? 4)));
  const families = String(options.families ?? DEFAULT_FAMILIES);
  const includeExtended = Boolean(options.includeExtended);
  const resolvedFamilies = families.split(",").map((s) => s.trim()).filter(Boolean);
  if (includeExtended) {
    for (const ef of EXTENDED_FAMILIES.split(",")) {
      if (!resolvedFamilies.includes(ef)) resolvedFamilies.push(ef);
    }
  }
  const profiles = String(options.profiles ?? "");
  const foundrySampleRate = Math.max(0, Math.min(1, Number(options.foundrySampleRate ?? 0.15)));
  const maxShrink = Math.max(0, Math.floor(Number(options.maxShrink ?? 40)));
  const outPath = options.out ? path.resolve(String(options.out)) : null;
  const trackBDir = String(options.trackBDir ?? DEFAULT_TRACK_B_DIR);
  const pythonBin = String(options.pythonBin ?? DEFAULT_PYTHON_BIN);

  if (!fs.existsSync(pythonBin)) {
    throw new Error(`Track B Python venv not found: ${pythonBin}`);
  }
  const oracleScript = path.join(trackBDir, "pf1_sys/differential_fuzz_oracle.py");
  if (!fs.existsSync(oracleScript)) {
    throw new Error(`Track B oracle script not found: ${oracleScript}`);
  }

  const quiet = Boolean(options.quiet);
  const startWall = performance.now();

  // Boot real Headless-Node Foundry v14 ONCE for both Tier 1 (`pf1eNext` + compiled packs)
  // and Tier 2 (real `ActorPF` execution).
  const foundryEval = await createFoundryEvaluator({
    preloadPacks: ["classes"],
  });
  const pf1eNext = foundryEval.pf1eNext;

  const stats = {
    totalCases: 0,
    tier1Matches: 0,
    tier1RealDivergences: 0,
    tier1UnimplementedGaps: 0,
    tier1HydrationGaps: 0,
    foundrySampled: 0,
    foundryMatches: 0,
    foundryRealDivergences: 0,
    foundryUnimplementedGaps: 0,
    foundryHydrationGaps: 0,
    byFamily: {},
    bySubfamily: {},
    workerErrors: [],
  };

  /** @type {Map<string, { fingerprint: string, tier: string, family: string, subfamily: string, field: string, triggeringRuleOrItem: string, count: number, sampleCaseIds: string[], firstRecord: object, firstMismatch: object }>} */
  const divergenceMap = new Map();
  /** @type {Map<string, { key: string, family: string, subfamily: string, kind: string, detail: string, count: number, sampleCaseIds: string[] }>} */
  const unimplementedMap = new Map();
  /** @type {Map<string, { key: string, family: string, subfamily: string, kind: string, name: string, detail: string, count: number, sampleCaseIds: string[] }>} */
  const hydrationMap = new Map();

  const ensureBucket = (map, key) => {
    if (!map[key]) {
      map[key] = { total: 0, match: 0, realDivergence: 0, unimplementedGap: 0, hydrationGap: 0 };
    }
    return map[key];
  };

  const recordFailure = (record, mismatch, tier) => {
    const fp = fingerprintMismatch(record, mismatch, tier);
    const existing = divergenceMap.get(fp);
    if (existing) {
      existing.count += 1;
      if (existing.sampleCaseIds.length < 5) existing.sampleCaseIds.push(record.caseId);
      return;
    }
    divergenceMap.set(fp, {
      fingerprint: fp,
      tier,
      family: record.family,
      subfamily: record.subfamily,
      field: mismatch.field,
      triggeringRuleOrItem: mismatch.triggeringRuleOrItem ?? "general",
      count: 1,
      sampleCaseIds: [record.caseId],
      firstRecord: record,
      firstMismatch: mismatch,
    });
  };

  const recordUnimplemented = (record, gap) => {
    const key = `${record.family}::${gap.kind}`;
    const existing = unimplementedMap.get(key);
    if (existing) {
      existing.count += 1;
      if (existing.sampleCaseIds.length < 5) existing.sampleCaseIds.push(record.caseId);
      return;
    }
    unimplementedMap.set(key, {
      key,
      family: record.family,
      subfamily: record.subfamily,
      kind: gap.kind,
      detail: gap.detail,
      count: 1,
      sampleCaseIds: [record.caseId],
    });
  };

  const recordHydration = (record, gap) => {
    const key = `${gap.kind}::${gap.name}`;
    const existing = hydrationMap.get(key);
    if (existing) {
      existing.count += 1;
      if (existing.sampleCaseIds.length < 5) existing.sampleCaseIds.push(record.caseId);
      return;
    }
    hydrationMap.set(key, {
      key,
      family: record.family,
      subfamily: record.subfamily,
      kind: gap.kind,
      name: gap.name,
      detail: gap.detail,
      count: 1,
      sampleCaseIds: [record.caseId],
    });
  };

  // Spawn W persistent Python oracle workers streaming NDJSON in parallel.
  // We buffer sampled Foundry records into a queue drained sequentially through async
  // Foundry calls so Foundry's shared in-memory world stays strictly race-free.
  let activeWorkers = workers;
  const workerPromises = [];
  const foundryPending = [];

  const handleRecord = (record) => {
    stats.totalCases += 1;
    const famBucket = ensureBucket(stats.byFamily, record.family);
    const subBucket = ensureBucket(stats.bySubfamily, `${record.family}/${record.subfamily}`);
    famBucket.total += 1;
    subBucket.total += 1;

    // Tier 1: pure-TS evaluator on 100% of streamed cases
    const t1 = evaluateCasePureTs(record, pf1eNext);
    switch (t1.status) {
      case CLASSIFICATION.MATCH:
        stats.tier1Matches += 1;
        famBucket.match += 1;
        subBucket.match += 1;
        break;
      case CLASSIFICATION.REAL_DIVERGENCE:
        stats.tier1RealDivergences += 1;
        famBucket.realDivergence += 1;
        subBucket.realDivergence += 1;
        for (const m of t1.mismatches) recordFailure(record, m, "pure_ts");
        break;
      case CLASSIFICATION.HYDRATION_GAP:
        stats.tier1HydrationGaps += 1;
        famBucket.hydrationGap += 1;
        subBucket.hydrationGap += 1;
        break;
      case CLASSIFICATION.UNIMPLEMENTED_GAP:
        stats.tier1UnimplementedGaps += 1;
        famBucket.unimplementedGap += 1;
        subBucket.unimplementedGap += 1;
        break;
    }

    for (const g of t1.gaps ?? []) recordUnimplemented(record, g);
    for (const h of t1.hydrationGaps ?? []) recordHydration(record, h);

    // Tier 2 sampling queue (real Headless-Node Foundry v14 `ActorPF`)
    if (
      foundrySampleRate > 0
      && (record.family === "derived_sheet" || record.family === "stateful_mutation" || record.family === "legality")
      && deterministicUnitHash(record.caseId) < foundrySampleRate
    ) {
      foundryPending.push(record);
    }
  };

  for (let w = 0; w < workers; w += 1) {
    const wc = minutes !== null && minutes > 0 ? 0 : shardCount(count, w, workers);
    if (minutes === null && wc === 0) {
      activeWorkers -= 1;
      continue;
    }

    const args = [
      oracleScript,
      "--worker-id",
      String(w),
      "--num-workers",
      String(workers),
      "--seed",
      String(seed),
      "--count",
      String(wc),
      "--families",
      families,
    ];
    if (includeExtended) {
      args.push("--include-extended");
    }
    if (minutes !== null && minutes > 0) {
      args.push("--minutes", String(minutes));
    }
    if (profiles) {
      args.push("--profiles", profiles);
    }

    const wp = new Promise((resolve) => {
      const child = spawn(pythonBin, args, {
        cwd: trackBDir,
        env: { ...process.env, PYTHONPATH: trackBDir },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderrBuf = "";
      child.stderr.on("data", (chunk) => {
        stderrBuf += chunk.toString("utf8");
      });

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!line) return;
        try {
          const rec = JSON.parse(line);
          handleRecord(rec);
        }
        catch (err) {
          stats.workerErrors.push({ workerId: w, error: `JSON parse error: ${err.message}` });
        }
      });

      child.on("error", (err) => {
        stats.workerErrors.push({ workerId: w, error: `Spawn error: ${err.message}` });
        resolve();
      });
      child.on("close", (code) => {
        if (code !== 0) {
          stats.workerErrors.push({ workerId: w, exitCode: code, stderr: stderrBuf.trim().slice(0, 500) });
        }
        activeWorkers -= 1;
        resolve();
      });
    });
    workerPromises.push(wp);
  }

  // Wait for all streaming workers to finish Tier 1 ingestion
  await Promise.all(workerPromises);
  void activeWorkers;

  // Execute Tier 2 sampled records through REAL Headless Foundry v14 in bounded chunks
  // (50 actors per worker subprocess) so PF1e-Next's ActorPF retention (~10 MB/actor on
  // create+delete) never exhausts V8 heap during large or overnight campaigns.
  const FOUNDRY_CHUNK_SIZE = 50;
  let totalFoundryActors = 0;
  let totalFoundryEvalMs = 0;

  const evalFoundryChunk = async (records) => {
    if (records.length === 0) return [];
    const cliPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), "cli.mjs");
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cliPath, "--foundry-batch"], {
        cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.."),
        env: process.env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (c) => {
        stdout += c.toString("utf8");
      });
      child.stderr.on("data", (c) => {
        stderr += c.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`Foundry batch worker exited ${code}: ${stderr.slice(0, 400)}`));
          return;
        }
        const marker = "__FOUNDRY_BATCH_JSON__:";
        const line = stdout.split("\n").findLast((l) => l.startsWith(marker));
        if (!line) {
          reject(new Error(`Missing batch marker from Foundry worker: ${stdout.slice(-400)}`));
          return;
        }
        const payload = JSON.parse(line.slice(marker.length));
        totalFoundryActors += Number(payload.actorsCreated ?? 0);
        totalFoundryEvalMs += Number(payload.totalEvalMs ?? 0);
        resolve(payload.results ?? []);
      });
      child.stdin.write(JSON.stringify(records));
      child.stdin.end();
    });
  };

  const evaluateFoundryRecords = async (records) => {
    if (records.length === 0) return [];
    if (records.length <= FOUNDRY_CHUNK_SIZE) {
      const out = [];
      for (const rec of records) {
        out.push(await foundryEval.evaluateCase(rec));
      }
      return out;
    }
    const allResults = [];
    for (let start = 0; start < records.length; start += FOUNDRY_CHUNK_SIZE) {
      const chunk = records.slice(start, start + FOUNDRY_CHUNK_SIZE);
      const res = await evalFoundryChunk(chunk);
      allResults.push(...res);
    }
    return allResults;
  };

  const sampledResults = await evaluateFoundryRecords(foundryPending);
  for (let i = 0; i < foundryPending.length; i += 1) {
    const record = foundryPending[i];
    const fRes = sampledResults[i];
    if (!fRes || fRes.status === "NOT_APPLICABLE") continue;
    stats.foundrySampled += 1;
    switch (fRes.status) {
      case CLASSIFICATION.MATCH:
        stats.foundryMatches += 1;
        break;
      case CLASSIFICATION.REAL_DIVERGENCE:
        stats.foundryRealDivergences += 1;
        for (const m of fRes.mismatches) recordFailure(record, m, "foundry_v14");
        break;
      case CLASSIFICATION.HYDRATION_GAP:
        stats.foundryHydrationGaps += 1;
        break;
      case CLASSIFICATION.UNIMPLEMENTED_GAP:
        stats.foundryUnimplementedGaps += 1;
        break;
    }
    for (const g of fRes.gaps ?? []) recordUnimplemented(record, g);
    for (const h of fRes.hydrationGaps ?? []) recordHydration(record, h);
  }

  // Automatically shrink EVERY unique REAL_DIVERGENCE and check whether it reproduces in real Foundry v14!
  const uniqueRealDivergences = [];
  const shrunkEntries = [];
  const foundryVerifyQueue = [];
  const foundryVerifyIndices = [];

  for (const entry of divergenceMap.values()) {
    let minimalRecord = entry.firstRecord;
    let originalComplexity = 0;
    let minimalComplexity = 0;
    let shrinkIterations = 0;
    let reduced = false;

    if (entry.tier === "pure_ts" && maxShrink > 0) {
      const shrinkOut = shrinkCase(
        entry.firstRecord,
        (cand) => evaluateCasePureTs(cand, pf1eNext),
        {
          tier: "pure_ts",
          targetFingerprint: entry.fingerprint,
          maxShrink,
        },
      );
      minimalRecord = shrinkOut.minimalRecord;
      originalComplexity = shrinkOut.originalComplexity;
      minimalComplexity = shrinkOut.minimalComplexity;
      shrinkIterations = shrinkOut.shrinkIterations;
      reduced = shrinkOut.reduced;
    }

    shrunkEntries.push({
      entry,
      minimalRecord,
      originalComplexity,
      minimalComplexity,
      shrinkIterations,
      reduced,
    });

    if (
      minimalRecord.family === "derived_sheet"
      || minimalRecord.family === "stateful_mutation"
      || minimalRecord.family === "legality"
    ) {
      foundryVerifyIndices.push(shrunkEntries.length - 1);
      foundryVerifyQueue.push(minimalRecord);
    }
  }

  const foundryVerifyResults = foundryVerifyQueue.length > 0
    ? await evalFoundryChunk(foundryVerifyQueue.slice(0, FOUNDRY_CHUNK_SIZE))
    : [];
  const foundryVerifyOverflow = [];
  for (let start = FOUNDRY_CHUNK_SIZE; start < foundryVerifyQueue.length; start += FOUNDRY_CHUNK_SIZE) {
    const chunkRes = await evalFoundryChunk(foundryVerifyQueue.slice(start, start + FOUNDRY_CHUNK_SIZE));
    foundryVerifyOverflow.push(...chunkRes);
  }
  const allVerifyResults = [...foundryVerifyResults, ...foundryVerifyOverflow];
  const verifyByIdx = new Map();
  for (let i = 0; i < foundryVerifyIndices.length; i += 1) {
    verifyByIdx.set(foundryVerifyIndices[i], allVerifyResults[i]);
  }

  for (let idx = 0; idx < shrunkEntries.length; idx += 1) {
    const {
      entry,
      minimalRecord,
      originalComplexity,
      minimalComplexity,
      shrinkIterations,
      reduced,
    } = shrunkEntries[idx];

    let reproducesInFoundry = "not_applicable";
    let foundryDetail = null;
    const fCheck = verifyByIdx.get(idx);
    if (fCheck) {
      reproducesInFoundry = fCheck.status === CLASSIFICATION.REAL_DIVERGENCE;
      foundryDetail = fCheck.mismatches?.[0]?.detail ?? fCheck.status;
    }

    uniqueRealDivergences.push({
      fingerprint: entry.fingerprint,
      tier: entry.tier,
      family: entry.family,
      subfamily: entry.subfamily,
      field: entry.field,
      triggeringRuleOrItem: entry.triggeringRuleOrItem,
      count: entry.count,
      sampleCaseIds: entry.sampleCaseIds,
      expected: entry.firstMismatch.expected,
      actual: entry.firstMismatch.actual,
      detail: entry.firstMismatch.detail,
      reproducesInFoundry,
      foundryDetail,
      shrink: {
        originalComplexity,
        minimalComplexity,
        shrinkIterations,
        reduced,
      },
      minimalInput: minimalRecord.input,
      minimalExpected: minimalRecord.expected,
      vitestSnippet: generateVitestSnippet(minimalRecord, entry.firstMismatch, entry.fingerprint),
      original_book_verified: false,
    });
  }

  uniqueRealDivergences.sort((a, b) => b.count - a.count || a.fingerprint.localeCompare(b.fingerprint));

  const unimplementedGaps = [...unimplementedMap.values()]
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .map((g) => ({ ...g, original_book_verified: false }));

  const hydrationGaps = [...hydrationMap.values()]
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .map((g) => ({ ...g, original_book_verified: false }));

  const wallMs = Math.round((performance.now() - startWall) * 100) / 100;
  const inProcStats = foundryEval.getStats();
  const combinedActors = inProcStats.actorsCreated + totalFoundryActors;
  const combinedEvalMs = Math.round((inProcStats.totalEvalMs + totalFoundryEvalMs) * 100) / 100;
  const fStats = {
    bootMs: inProcStats.bootMs,
    foundryVersion: inProcStats.foundryVersion,
    actorsCreated: combinedActors,
    totalEvalMs: combinedEvalMs,
    actorsPerSec: combinedEvalMs > 0 ? Math.round((combinedActors / (combinedEvalMs / 1_000)) * 100) / 100 : 0,
  };

  const report = {
    schemaVersion: "1.0.0",
    original_book_verified: false,
    generatedAt: new Date().toISOString(),
    config: {
      seed,
      requestedCount: count,
      minutes,
      workers,
      families: resolvedFamilies,
      includeExtended,
      profiles: profiles ? profiles.split(",").map((s) => s.trim()).filter(Boolean) : [],
      foundrySampleRate,
      maxShrink,
    },
    throughput: {
      wallMs,
      casesPerSec: wallMs > 0 ? Math.round((stats.totalCases / (wallMs / 1_000)) * 100) / 100 : 0,
      foundryBootMs: fStats.bootMs,
      foundryVersion: fStats.foundryVersion,
      foundryActorsCreated: fStats.actorsCreated,
      foundryEvalMs: fStats.totalEvalMs,
      foundryActorsPerSec: fStats.actorsPerSec,
    },
    summary: {
      totalCases: stats.totalCases,
      tier1Matches: stats.tier1Matches,
      tier1RealDivergences: stats.tier1RealDivergences,
      tier1UnimplementedGaps: stats.tier1UnimplementedGaps,
      tier1HydrationGaps: stats.tier1HydrationGaps,
      foundrySampled: stats.foundrySampled,
      foundryMatches: stats.foundryMatches,
      foundryRealDivergences: stats.foundryRealDivergences,
      foundryUnimplementedGaps: stats.foundryUnimplementedGaps,
      foundryHydrationGaps: stats.foundryHydrationGaps,
      uniqueRealDivergenceCount: uniqueRealDivergences.length,
      uniqueUnimplementedGapCount: unimplementedGaps.length,
      uniqueHydrationGapCount: hydrationGaps.length,
      workerErrorCount: stats.workerErrors.length,
    },
    byFamily: stats.byFamily,
    bySubfamily: stats.bySubfamily,
    workerErrors: stats.workerErrors,
    uniqueRealDivergences,
    unimplementedGaps,
    hydrationGaps,
  };

  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (!quiet) {
    console.log(
      `[diff-fuzzer] Done: ${report.summary.totalCases} cases in ${wallMs}ms `
      + `(${report.throughput.casesPerSec} cases/sec) | Foundry: ${fStats.actorsCreated} actors `
      + `(${fStats.actorsPerSec} actors/sec) | uniqueRealDivergences=${uniqueRealDivergences.length} `
      + `unimplementedGaps=${unimplementedGaps.length} hydrationGaps=${hydrationGaps.length}`,
    );
  }

  return report;
}
