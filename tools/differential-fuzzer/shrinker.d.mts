export const CLASSIFICATION: Readonly<{
  MATCH: "MATCH";
  REAL_DIVERGENCE: "REAL_DIVERGENCE";
  UNIMPLEMENTED_GAP: "UNIMPLEMENTED_GAP";
  HYDRATION_GAP: "HYDRATION_GAP";
}>;

export interface FuzzerMismatch {
  field: string;
  expected: unknown;
  actual: unknown;
  triggeringRuleOrItem?: string;
  detail?: string;
}

export interface FuzzerEvalResult {
  status: "MATCH" | "REAL_DIVERGENCE" | "UNIMPLEMENTED_GAP" | "HYDRATION_GAP";
  mismatches: FuzzerMismatch[];
  gaps?: unknown[];
  hydrationGaps?: unknown[];
  notes?: string[];
}

export interface ShrinkOutcome {
  minimalRecord: Record<string, unknown>;
  minimalResult: FuzzerEvalResult;
  originalComplexity: number;
  minimalComplexity: number;
  shrinkIterations: number;
  reduced: boolean;
}

export function fingerprintMismatch(
  record: Record<string, unknown>,
  mismatch: FuzzerMismatch,
  tier?: "pure_ts" | "foundry_v14",
): string;

export function measureCaseComplexity(record: Record<string, unknown>): number;

export function shrinkCase(
  record: Record<string, unknown>,
  evaluateFn: (candidate: Record<string, unknown>) => FuzzerEvalResult,
  options?: {
    targetFingerprint?: string;
    tier?: "pure_ts" | "foundry_v14";
    maxShrink?: number;
    allowBroadShrink?: boolean;
    recomputeOracle?: (candidate: Record<string, unknown>) => Record<string, unknown>;
  },
): ShrinkOutcome;

export function generateVitestSnippet(
  minimalRecord: Record<string, unknown>,
  mismatch: FuzzerMismatch,
  fingerprint: string,
): string;
