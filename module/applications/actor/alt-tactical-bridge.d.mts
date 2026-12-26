import type { BonusLedger } from "../../engine/bonus-ledger";
import type {
  CombinedAttackRoutineViewModel,
  StrikeItemInput,
  UnifiedStrikeViewModel,
} from "../../combat-next/strike-factory";
import type { PreparedActorState } from "../../rules/pipeline";
import type { TacticalToken } from "../../ux-next/canvas/tactical-overlays";
import type { AttackNextCardContext, FullAttackResolutionResult } from "../../combat-next/action-resolver";

export const ATTACK_CARD_TEMPLATE: string;
export const DAMAGE_CARD_TEMPLATE: string;
export const ACTIVE_STANCES_FLAG_KEY: string;
export const STANCE_SUBOPTIONS_FLAG_KEY: string;
export const STRIKE_GRIP_FLAG_KEY: string;
export const LOADED_AMMO_FLAG_KEY: string;
export const LOADED_AMMO_META_FLAG_KEY: string;

export function resolveFoundryMessageMode(): { mode: string | null; isBlind: boolean };
export function hasTrackedMagazine(weaponItem: unknown): boolean;
export function getTrackedLoadedAmmo(weaponItem: unknown): number;
export function getTrackedLoadedAmmoMeta(weaponItem: unknown): {
  material: string | null;
  traits: string[];
  enh: number;
  masterwork: boolean;
  isActualAdamantine: boolean;
} | null;
export function extractAmmoStackMeta(stackItem: unknown): {
  material: string | null;
  traits: string[];
  enh: number;
  masterwork: boolean;
  isActualAdamantine: boolean;
};
export function mergeDrawnAmmoMetas(drawnMetas: ReadonlyArray<{
  material: string | null;
  traits: string[];
  enh: number;
  masterwork?: boolean;
  isActualAdamantine: boolean;
}>): {
  material: string | null;
  traits: string[];
  enh: number;
  masterwork: boolean;
  isActualAdamantine: boolean;
};

export function toggleStanceWithExclusivity(
  activeStances: Iterable<string> | null | undefined,
  optionKey: string,
): { nextStances: Set<string>; enabling: boolean; disabledConflicts: string[] };

export function normalizeSizeKey(rawSize: unknown): string;
export function resolveWeaponDamageFormula(rawFormula: unknown, actorSize?: string, rollData?: Record<string, unknown> | null): string;
export function findActorCompatibleAmmo(
  actor: unknown,
  weaponItem: unknown,
): { ammoType: string; stacks: Array<Record<string, unknown>>; totalStock: number; hasAbundant: boolean };
export function actorHasFeatOrFeature(actor: unknown, pattern: RegExp): boolean;
export function extractStrikeItemInput(
  item: Record<string, unknown>,
  actorSystem?: Record<string, unknown>,
  gripOverrides?: Record<string, string>,
  actor?: unknown,
): StrikeItemInput & { isTouch?: boolean };
export function synthesizeActorStanceRules(
  items: readonly Record<string, unknown>[],
  activeStances: ReadonlySet<string>,
  classes?: Record<string, number>,
  stanceSuboptions?: Record<string, string>,
  actor?: unknown,
): readonly Record<string, unknown>[];
export function buildReconciledActorBonusLedger(
  actor: unknown,
  preparedActor: PreparedActorState,
  spatialOptions?: Record<string, unknown>,
): BonusLedger;
export function resolveActiveRulesetVariant(): "paizo_1pp" | "eitr_2021";

export function resolveFirearmRangeDecision(input: {
  isFirearm: boolean;
  firearmEra?: "early" | "advanced" | string | null;
  distanceFt?: number | null;
  rangeIncrementFt?: number | null;
}): {
  isFirearmTouch: boolean;
  maxIncrements: number;
};

export interface PipelineActorBundle {
  rulesetVariant: "paizo_1pp" | "eitr_2021";
  pipelineInput: Record<string, unknown>;
  preparedActor: PreparedActorState;
  bonusLedger: BonusLedger;
  ownedStanceItems: Record<string, unknown>[];
  strikeItems: StrikeItemInput[];
  unifiedStrikes: UnifiedStrikeViewModel[];
  naturalRoutine: CombinedAttackRoutineViewModel | null;
  mixedRoutine: CombinedAttackRoutineViewModel | null;
  spatialState?: unknown;
  inAntimagicField?: boolean;
  spatialRefusalReason?: string | null;
}

export function buildPipelineBundleFromActor(
  actor: Record<string, unknown>,
  activeStances?: ReadonlySet<string>,
  gripOverrides?: Record<string, string>,
  stanceSuboptions?: Record<string, string>,
  spatialOptions?: Record<string, unknown>,
): PipelineActorBundle;

export function adaptFoundryTokenToTactical(
  token: Record<string, unknown> | null,
  gridSizePx?: number,
  activeStrike?: unknown,
  activeStances?: ReadonlySet<string> | null,
): TacticalToken | null;

export function buildTargetCombatProfile(
  targetToken: Record<string, unknown> | null,
  overrides?: Record<string, unknown>,
): {
  tokenId: string;
  tokenUuid: string | null;
  name: string;
  alignment: string;
  isEvil: boolean;
  ac: number;
  touchAc: number;
  flatFootedAc: number;
  cmd: number;
  flatFootedCmd: number;
  isFlatFooted: boolean;
  hasUncannyDodge: boolean;
  concealmentPercent: number;
  invisible: boolean;
  mirrorImages?: number;
  fortificationPercent?: number;
  defense: {
    dr?: Array<{ value: number; bypassLogic: "none" | "or" | "and"; bypassTraits: string[]; sourceLabel?: string }>;
    energyResistance?: Array<{ energyType: string; value: number; sourceLabel?: string }>;
    energyImmunity?: string[];
    energyVulnerability?: string[];
    hardness?: number;
    isObject?: boolean;
    incorporeal?: boolean;
    immuneCritical?: boolean;
    immunePrecision?: boolean;
  };
  isProne: boolean;
} | null;

export interface QuickTargetCandidate {
  tokenId: string;
  name: string;
  distFt: number;
  disposition: "friendly" | "hostile" | "neutral";
  dispositionLabel: "Friendly" | "Hostile" | "Neutral";
  incapacitated: boolean;
}

export interface LiveTacticalSituation {
  hasAttackerToken: boolean;
  hasTargetToken: boolean;
  autoTargeted?: boolean;
  autoTargetTiedCount?: number;
  noMeleeEnemyInReach?: boolean;
  quickTargetCandidates?: QuickTargetCandidate[];
  attackerToken: unknown;
  targetToken: unknown;
  targetName: string | null;
  targetTokenId: string | null;
  targetTokenUuid: string | null;
  targetIsEvil: boolean | null;
  multiTargetNote: string | null;
  publicMultiTargetNote?: string | null;
  distanceFt: number | null;
  publicDistanceFt?: number | null;
  effectiveReachFt: number;
  rangeIncrementFt: number | null;
  inRange: boolean;
  rangeStatus: string;
  rangeSeverity: "ok" | "warning" | "info";
  rangePenalty: number;
  rangeMessage: string;
  publicRangeMessage?: string;
  rangeMessageTemplate?: string | null;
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
  activeStances?: ReadonlySet<string> | null;
  canvasObj?: unknown;
  userObj?: unknown;
}): LiveTacticalSituation;

export interface AttackDialogFormState {
  flankingOverride: boolean | null;
  higherGround: boolean;
  charge: boolean;
  targetProne: boolean;
  targetProneTouched: boolean;
  pointBlankShot: boolean;
  pointBlankShotTouched: boolean;
  ownsPointBlankShot: boolean;
  pbsAlreadyOnDock: boolean;
  applyRangePenalty: boolean;
  manualRangeOverride: boolean;
  cover: string;
  concealmentPercent: number;
  concealmentTouched: boolean;
  miscAttack: number;
  miscDamage: number;
}

export function buildDefaultAttackFormState(
  tactical: LiveTacticalSituation,
  strike: unknown,
  actor: unknown,
  activeStances?: ReadonlySet<string>,
): AttackDialogFormState;

export function refreshAutoAttackFormState(
  formState: AttackDialogFormState,
  tactical: LiveTacticalSituation,
  strike: unknown,
  actor: unknown,
  activeStances?: ReadonlySet<string>,
): AttackDialogFormState;

export interface AttackDialogPreview {
  isMelee: boolean;
  flankingActive: boolean;
  flankingIsOverride: boolean;
  flankingBonus: number;
  situationalAttackDelta: number;
  situationalDamageDelta: number;
  smiteAtkAdjust: number;
  smiteDmgAdjust: number;
  suppressTargetedHit: boolean;
  ammoBlocked?: boolean;
  ammoBlockReason?: "reload-required" | "out-of-ammo" | null;
  fittedAttackCount?: number;
  ammoWarning?: string | null;
  coverKey: string;
  coverAcBonus: number;
  concealmentPercent: number;
  rangePenalty: number;
  modifierTags: string[];
  advisoryWarnings: string[];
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
  formState: AttackDialogFormState | Record<string, unknown>;
  activeStances?: ReadonlySet<string>;
  actor?: unknown;
  skipAmmoPlan?: boolean;
}): AttackDialogPreview;

export function executeStrikeAttackRoll(input: {
  actor: unknown;
  strike: unknown;
  mode?: string;
  attackIndex?: number;
  tactical: LiveTacticalSituation;
  formState?: AttackDialogFormState | Record<string, unknown>;
  activeStances?: ReadonlySet<string>;
  isGM?: boolean;
  gmPrivacyMode?: boolean;
}): Promise<{
  blocked?: boolean;
  reason?: string;
  warning?: string | null;
  resolution: FullAttackResolutionResult | null;
  cardContext: AttackNextCardContext | null;
  persistedCardContext: AttackNextCardContext | null;
  preview: AttackDialogPreview;
  rolls: unknown[];
  chatMessage: unknown;
}>;

export function computeCombinedRoutinePreview(input: {
  routine: CombinedAttackRoutineViewModel | null;
  tactical: LiveTacticalSituation | Record<string, unknown>;
  formState: AttackDialogFormState | Record<string, unknown>;
  activeStances?: ReadonlySet<string>;
  actor?: unknown;
}): AttackDialogPreview;

export function executeCombinedRoutineRoll(input: {
  actor: unknown;
  routine: CombinedAttackRoutineViewModel | null;
  tactical: LiveTacticalSituation | Record<string, unknown>;
  formState?: AttackDialogFormState | Record<string, unknown>;
  activeStances?: ReadonlySet<string>;
  isGM?: boolean;
  gmPrivacyMode?: boolean;
}): Promise<{
  blocked?: boolean;
  reason?: string;
  warning?: string | null;
  resolution: FullAttackResolutionResult | null;
  cardContext: AttackNextCardContext | null;
  persistedCardContext: AttackNextCardContext | null;
  preview: AttackDialogPreview | null;
  rolls: unknown[];
  chatMessage: unknown;
}>;

export function executeStrikeDamageRoll(input: {
  actor: unknown;
  strike: unknown;
  tactical?: LiveTacticalSituation;
}): Promise<{
  grandTotal: number;
  detailLines: string[];
  damageInstances?: Record<string, unknown>[];
  cardData?: Record<string, unknown>;
  rolls?: unknown[];
  chatMessage: unknown;
  error?: string;
}>;

export function isActorBlinded(actor: unknown): boolean;
export function extractObserverSensesFromActor(actor: unknown): Record<string, unknown>;
export function extractTargetSenseStateFromToken(targetToken: unknown): Record<string, unknown>;
export function extractActorCombatUmrHooks(
  actor: unknown,
  strike: unknown,
  targetProfile: unknown,
  isCharging?: boolean,
): Record<string, unknown> | null;

export function getAvailableClassActionsForActor(actor: unknown): Array<{
  kind: string;
  label: string;
  category: string;
}>;

export function evaluateActorClassAction(
  actor: unknown,
  actionKind: string,
  params?: Record<string, unknown>,
): Record<string, unknown> | null;

export function getAvailableBasicActionsForActor(actor: unknown): Array<{
  kind: string;
  label: string;
  category: string;
  actionCost: string;
  rangeFt: number;
  area: boolean;
}>;
