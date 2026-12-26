export function classifySpellProfile(spell: any, actor: any): {
  profileId: string;
  profileItem: any;
  isSpellLike: boolean | null;
  requiresExplicitClassification: boolean;
  ambiguityReason: string | null;
  isAlchemyExtract: boolean;
  isStatExempt: boolean;
  kind: string;
  abilityKey: string;
  abilityTotal: number | null;
};
export function classifySlaFrequency(spell: any, isSpellLike?: boolean): {
  bucket: "constant" | "at-will" | "per-day" | "per-week" | "per-month" | "per-year" | null;
  unlimited: boolean;
  usesValue: number | null;
  usesMax: number | null;
  resetsOnDailyRest: boolean;
};
export function applyIntensifiedCapIncrease(rawFormula: string): string;
export function extractSpellActionProfile(spell: any, actor: any, options?: any): any;
export function rollDeterministicFormula(formula: string, options?: any): number;
export function rollSpellDamageParts(damageSpecs: any[], options?: any): Promise<{
  parts: Array<{ amount: number; damageType: string; label?: string }>;
  totalRaw: number;
  formulaLabel: string | null;
  rolls: any[];
}>;
export function selectSelectiveExcludedIds(
  targetInputs: any[],
  casterIsNpc: boolean,
  maxExclusions: number,
  explicitExcludedIds?: string[],
  options?: { isGM?: boolean; allowAutoFallback?: boolean; casterDisposition?: number | string | null },
): string[];
export function validateSpellCastResources(actor: any, spell: any, profile: any): { ok: boolean; reason?: string };
export function commitSpellResources(
  actor: any,
  spell: any,
  profile: any,
  options?: any,
): Promise<{ rollback: () => Promise<void>; rodDebited: boolean; rodRemainingUses: number | null }>;
export function buildRegionShapeForTemplate(
  templateType: string,
  radiusPx: number,
  origin?: { x: number; y: number },
  angleDeg?: number,
  gridWidthPx?: number,
): Record<string, any>;
export function placeAndCaptureSpellTemplate(actor: any, profile: any, options?: any): Promise<any>;
export function executeSpellCast(options?: Record<string, any>): Promise<any>;
