import fc from "fast-check";

export const DEFAULT_FUZZ_SEED = 20261224;
export const DEFAULT_BASE_RUNS = 250;

export interface FuzzOptions {
  readonly baseRuns?: number;
  readonly seed?: number;
  readonly path?: string;
  readonly endOnFailure?: boolean;
  readonly fileHint?: string;
}

function parseEnvNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getFuzzSeed(fallback: number = DEFAULT_FUZZ_SEED): number {
  const envSeed = parseEnvNumber(process.env.FUZZ_SEED);
  if (envSeed !== null) return Math.trunc(envSeed);
  return Math.trunc(fallback);
}

export function getFuzzScale(): number {
  const envScale = parseEnvNumber(process.env.FUZZ_SCALE);
  if (envScale !== null && envScale > 0) return envScale;
  return 1;
}

export function getFuzzRuns(baseRuns: number): number {
  const envRuns = parseEnvNumber(process.env.FUZZ_RUNS);
  if (envRuns !== null && envRuns >= 1) {
    return Math.max(1, Math.round(envRuns));
  }
  return Math.max(1, Math.round(baseRuns * getFuzzScale()));
}

export function getFuzzPath(fallback?: string): string | undefined {
  const raw = process.env.FUZZ_PATH?.trim();
  if (raw && raw.length > 0) return raw;
  const trimmedFallback = fallback?.trim();
  return trimmedFallback && trimmedFallback.length > 0 ? trimmedFallback : undefined;
}

export function getFuzzParameters(opts: FuzzOptions = {}): fc.Parameters<unknown> {
  const seed = getFuzzSeed(opts.seed ?? DEFAULT_FUZZ_SEED);
  const numRuns = getFuzzRuns(opts.baseRuns ?? DEFAULT_BASE_RUNS);
  const path = getFuzzPath(opts.path);

  const params: fc.Parameters<unknown> = {
    seed,
    numRuns,
  };
  if (path !== undefined) {
    params.path = path;
  }
  if (opts.endOnFailure !== undefined) {
    params.endOnFailure = opts.endOnFailure;
  }
  return params;
}

export function formatFuzzReplayHint(
  err: unknown,
  fallbackSeed: number,
  fallbackPath?: string,
  fileHint?: string,
): string {
  const message = err instanceof Error ? err.message : String(err);
  const seedMatch = /seed:\s*(-?\d+)/.exec(message);
  const pathMatch = /path:\s*"([^"]+)"/.exec(message);

  const seed = seedMatch?.[1] ?? String(fallbackSeed);
  const path = pathMatch?.[1] ?? fallbackPath;
  const pathPart = path ? ` FUZZ_PATH="${path}"` : "";

  if (!fileHint) {
    return `FUZZ_SEED=${seed}${pathPart} npm run test:fuzz`;
  }
  if (fileHint.startsWith("tests/fuzz/")) {
    return `FUZZ_SEED=${seed}${pathPart} npm run test:fuzz -- ${fileHint}`;
  }
  if (fileHint.startsWith("tests/invariants/")) {
    return `FUZZ_SEED=${seed}${pathPart} npm run test:invariants -- ${fileHint}`;
  }
  return `FUZZ_SEED=${seed}${pathPart} npx vitest run ${fileHint}`;
}

function attachReplayHint(
  err: unknown,
  params: fc.Parameters<unknown>,
  fileHint?: string,
): Error {
  const replayCmd = formatFuzzReplayHint(
    err,
    params.seed ?? DEFAULT_FUZZ_SEED,
    params.path,
    fileHint,
  );
  const suffix = `\n\nReplay counterexample:\n  ${replayCmd}`;

  if (err instanceof Error) {
    if (!err.message.includes("Replay counterexample:")) {
      err.message = `${err.message}${suffix}`;
    }
    return err;
  }
  return new Error(`${String(err)}${suffix}`);
}

export function assertFuzz<Ts>(property: fc.IProperty<Ts>, opts: FuzzOptions = {}): void {
  const params = getFuzzParameters(opts);
  try {
    fc.assert(property, params as fc.Parameters<Ts>);
  } catch (err) {
    throw attachReplayHint(err, params, opts.fileHint);
  }
}

export async function assertAsyncFuzz<Ts>(
  property: fc.IAsyncProperty<Ts>,
  opts: FuzzOptions = {},
): Promise<void> {
  const params = getFuzzParameters(opts);
  try {
    await fc.assert(property, params as fc.Parameters<Ts>);
  } catch (err) {
    throw attachReplayHint(err, params, opts.fileHint);
  }
}
