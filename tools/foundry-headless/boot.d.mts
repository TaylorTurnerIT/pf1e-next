export declare const FOUNDRY_APP_DIR: string;

export interface HeadlessRuntimeStats {
  booted: boolean;
  foundryVersion?: string;
  foundryAppDir?: string;
  systemId?: string;
  systemVersion?: string;
  bootMs?: number;
  ruleIndex?: {
    featPrereqCount: number;
    archetypeCount: number;
    racesCatalogCount: number;
    [key: string]: unknown;
  } | null;
  world?: {
    actors: number;
    items: number;
    combats: number;
    scenes: number;
    messages: number;
  };
  compendiums?: {
    registeredPacks: number;
    loadedPacks: string[];
    cachedDocumentCount: number;
  };
}

export interface HeadlessRuntimeHandle {
  foundryAppDir: string;
  foundryVersion: string;
  systemId: string;
  systemVersion: string;
  bootMs: number;
  realRefs: {
    mergeObject: (...args: unknown[]) => unknown;
    Document: abstract new (...args: unknown[]) => unknown;
    TypeDataModel: abstract new (...args: unknown[]) => unknown;
    ClientDatabaseBackend: new (...args: unknown[]) => unknown;
    Localization: new (...args: unknown[]) => unknown;
    ClientSettings: new (...args: unknown[]) => unknown;
  };
  [key: string]: unknown;
}

export interface BootHeadlessOptions {
  foundryAppDir?: string;
  rulesetVariant?: string;
  preloadPacks?: string[];
  force?: boolean;
}

export interface FoundryPackageMeta {
  version: string;
  coreVersion: string;
  release: {
    generation: number;
    build: number;
    channel: string;
    version: string;
    node_version: number;
  };
}

export declare function readFoundryPackageMeta(foundryAppDir?: string): FoundryPackageMeta;
export declare function bootHeadlessFoundry(options?: BootHeadlessOptions): Promise<HeadlessRuntimeHandle>;
export declare function createHeadlessActor(data: Record<string, unknown>, options?: Record<string, unknown>): Promise<any>;
export declare function resetHeadlessWorld(): Promise<void>;
export declare function getHeadlessStats(): HeadlessRuntimeStats;
