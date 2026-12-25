export function resolveSimpleBuffFormulaValue(rawValue: unknown, buffDoc?: any): number;
export function resolveBuffDurationSeconds(buffDoc: any): number;
export function parseBleedSpec(raw: unknown): {
  isDice: boolean;
  formula: string;
  flatAmount: number | null;
  average: number;
};
export function applyBleedToActor(
  actor: any,
  incomingBleed: number | string,
  options?: { setCondition?: boolean },
): Promise<{
  previousBleed: number | string;
  incomingBleed: number | string;
  effectiveBleed: number | string;
}>;
export function buildCombatAnchor(options?: Record<string, any>): {
  combatantId: string | null;
  tokenId: string | null;
  actorUuid: string | null;
};
export function matchAnchorIdentity(
  anchor: { combatantId?: string | null; tokenId?: string | null; actorUuid?: string | null } | null | undefined,
  legacyActorUuid: string | null | undefined,
  activeSnapshot: { combatantId?: string | null; tokenId?: string | null; actorUuid?: string | null } | null | undefined,
): boolean;
export function collectAllWorldAndSceneActors(options?: { gameObj?: any; canvasObj?: any }): any[];
export function evaluateNextEffectTurnExpiry(effect: any, options?: Record<string, any>): boolean | null;
export function expireAllActorEffects(options?: Record<string, any>): Promise<{ checked: number; expired: number }>;
export function expireCasterAnchoredEffects(casterActorUuid: string | Record<string, any>, options?: Record<string, any>): Promise<number>;
export function expireSpellRegions(options?: Record<string, any>): Promise<number>;
export function processActorCombatTurnStart(actor: any, options?: Record<string, any>): Promise<{
  events: Array<Record<string, any>>;
}>;
export function processActorCombatTurnEnd(actor: any, options?: Record<string, any>): Promise<{
  events: Array<Record<string, any>>;
}>;
export function computeBuffDurationBadge(
  buffDoc: any,
  worldTimeSeconds?: number,
  currentRound?: number | null,
): {
  buffId: string;
  name: string;
  fractionRemaining: number;
  shortLabel: string;
  remainingSeconds: number | null;
  remainingRounds: number | null;
  isExpiringSoon: boolean;
  isConcentration: boolean;
  isPermanent: boolean;
} | null;
