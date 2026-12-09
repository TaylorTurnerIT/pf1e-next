import type { StrikeItemInput, UnifiedStrikeViewModel } from "../../combat-next/strike-factory";
import type { PreparedActorState } from "../../rules/pipeline";
import type { TacticalToken } from "../../ux-next/canvas/tactical-overlays";
import type { AttackNextCardContext, FullAttackResolutionResult } from "../../combat-next/action-resolver";

export const ATTACK_CARD_TEMPLATE: string;
export const ACTIVE_STANCES_FLAG_KEY: string;
export const STANCE_SUBOPTIONS_FLAG_KEY: string;
export const STRIKE_GRIP_FLAG_KEY: string;

export function normalizeSizeKey(rawSize: unknown): string;
export function resolveWeaponDamageFormula(rawFormula: unknown, actorSize?: string): string;
export function extractStrikeItemInput(
  item: Record<string, unknown>,
  actorSystem?: Record<string, unknown>,
  gripOverrides?: Record<string, string>,
): StrikeItemInput;
export function synthesizeActorStanceRules(
  items: readonly Record<string, unknown>[],
  activeStances: ReadonlySet<string>,
  classes?: Record<string, number>,
): readonly Record<string, unknown>[];

export interface PipelineActorBundle {
  pipelineInput: Record<string, unknown>;
  preparedActor: PreparedActorState;
  ownedStanceItems: Record<string, unknown>[];
  strikeItems: StrikeItemInput[];
  unifiedStrikes: UnifiedStrikeViewModel[];
}

export function buildPipelineBundleFromActor(
  actor: Record<string, unknown>,
  activeStances?: ReadonlySet<string>,
  gripOverrides?: Record<string, string>,
): PipelineActorBundle;

export function adaptFoundryTokenToTactical(
  token: Record<string, unknown> | null,
  gridSizePx?: number,
): TacticalToken | null;

export function buildTargetCombatProfile(
  targetToken: Record<string, unknown> | null,
  overrides?: Record<string, unknown>,
): Record<string, unknown> | null;

export interface LiveTacticalSituation {
  hasAttackerToken: boolean;
  hasTargetToken: boolean;
  attackerToken: unknown;
  targetToken: unknown;
  targetName: string | null;
  targetTokenId: string | null;
  distanceFt: number | null;
  effectiveReachFt: number;
  rangeIncrementFt: number | null;
  inRange: boolean;
  rangeStatus: string;
  rangeSeverity: "ok" | "warning" | "info";
  rangePenalty: number;
  rangeMessage: string;
  autoFlanking: boolean;
  flankingBonus: number;
  flankingAllies: string[];
  autoFlankingReason: string;
  targetProneAuto: boolean;
  autoConcealmentPercent: number;
}

export function evaluateLiveTacticalSituation(input: {
  actor: unknown;
  strike: unknown;
  canvasObj?: unknown;
  userObj?: unknown;
}): LiveTacticalSituation;

export interface AttackDialogPreview {
  isMelee: boolean;
  flankingActive: boolean;
  flankingIsOverride: boolean;
  flankingBonus: number;
  situationalAttackDelta: number;
  situationalDamageDelta: number;
  coverKey: string;
  coverAcBonus: number;
  concealmentPercent: number;
  rangePenalty: number;
  modifierTags: string[];
  previewChips: Array<Record<string, unknown>>;
  attackPreviewSummary: string;
  damagePreviewSummary: string;
  coverOptions: Array<{ value: string; label: string; selected: boolean }>;
  concealmentOptions: Array<{ value: number; label: string; selected: boolean }>;
}

export function computeAttackDialogPreview(input: {
  strike: unknown;
  mode?: string;
  attackIndex?: number;
  tactical: LiveTacticalSituation;
  formState: Record<string, unknown>;
}): AttackDialogPreview;

export function executeStrikeAttackRoll(input: {
  actor: unknown;
  strike: unknown;
  mode?: string;
  attackIndex?: number;
  tactical: LiveTacticalSituation;
  formState?: Record<string, unknown>;
  isGM?: boolean;
  gmPrivacyMode?: boolean;
}): Promise<{
  resolution: FullAttackResolutionResult;
  cardContext: AttackNextCardContext;
  preview: AttackDialogPreview;
  chatMessage: unknown;
}>;

export function executeStrikeDamageRoll(input: {
  actor: unknown;
  strike: unknown;
  tactical?: LiveTacticalSituation;
}): Promise<{
  grandTotal: number;
  detailLines: string[];
  chatMessage: unknown;
}>;
