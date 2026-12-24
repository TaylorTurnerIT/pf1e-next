export declare const DEFAULT_ORACLE_PATH: string;

export interface HeadlessOracleParityOptions {
  oraclePath?: string;
  runBenchmark?: boolean;
  benchmarkCount?: number;
}

export interface HeadlessOracleParityReport {
  ok: boolean;
  runtime: Record<string, unknown>;
  classIdentities: {
    actorClassName: string;
    systemClassName: string;
    actorInstanceofDocument: boolean;
    systemInstanceofTypeDataModel: boolean;
    mergeObjectIsRealFoundry: boolean;
    databaseBackendIsRealClientBackend: boolean;
    settingsIsRealClientSettings: boolean;
    i18nIsRealLocalization: boolean;
    traitsSizeShape: { base: string; value: number };
  };
  parityMs: number;
  buildCount: number;
  buildsPassed: number;
  trapCount: number;
  trapsPassed: number;
  builds: Array<{ build_id: string; ruleset: string; ok: boolean; bab: number; saves: Record<string, number>; failures: string[] }>;
  traps: Array<{ trap_id: string; ok: boolean; failures: string[] }>;
  benchmark: {
    actorsCreatedAndPrepared: number;
    totalMs: number;
    totalSec: number;
    actorsPerSec: number;
    chromiumShardARefSec: number;
    speedupVsChromiumShardA: number;
  } | null;
  failures: string[];
}

export declare function runHeadlessOracleParity(options?: HeadlessOracleParityOptions): Promise<HeadlessOracleParityReport>;
