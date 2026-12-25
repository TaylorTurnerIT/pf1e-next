/**
 * PF1e-Next Knowledge Check Dialog, GM Fact Disclosure Workbench & Known Lore Drawer
 * (`module/ux-next/apps/knowledge-check.ts`).
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 *
 * Zero-Wire GM Privacy invariants:
 * - In player mode (`viewerIsGm: false`), target creature CR, creature types, rarity,
 *   canonical DC, and retry history are NEVER included in the view model.
 * - Players can select Auto (RAW creature skill, resolved privately by the GM) OR pick
 *   any arbitrary skill/sub-skill from their sheet (e.g., `Profession (sailor)`,
 *   Unchained `Lore`, `Craft`, `Survival`).
 * - Known Lore entries persisted for players contain ONLY GM-approved sanitized facts.
 */

import { formatSignedBonus } from "../../combat-next/strike-factory";
import {
  GENERAL_KNOWLEDGE_DC_PRESETS,
  PLAYER_KNOWLEDGE_TOPICS,
  computeMonsterIdentificationDc,
  resolveCanonicalCreatureKnowledgeSkill,
  resolvePlayerRequestedFacts,
  type KnowledgeActorCapabilities,
  type KnowledgeActorSkillOption,
  type KnowledgeCheckMode,
  type KnowledgeCheckResult,
  type KnowledgeRulesMode,
  type KnowledgeTakeMode,
  type KnowledgeTargetProfile,
  type MonsterFactCategory,
  type MonsterFactItem,
  type MonsterRarity,
  type PlayerKnowledgeTopicId,
  type SanitizedRevealedFact,
} from "../../engine/knowledge-engine";
import { DEFAULT_PROVENANCE } from "../../engine/types";

export const KNOWLEDGE_CHECK_TEMPLATE =
  "systems/pf1-next/templates/ux-next/knowledge-check-dialog.hbs" as const;

export const KNOWN_LORE_TEMPLATE =
  "systems/pf1-next/templates/ux-next/known-lore-drawer.hbs" as const;

export const KNOWLEDGE_CHECK_APP_CONFIG = Object.freeze({
  id: "pf1-next-knowledge-check",
  template: KNOWLEDGE_CHECK_TEMPLATE,
  classes: Object.freeze(["pf1-next-knowledge-check", "themed"]),
});

export const KNOWN_LORE_APP_CONFIG = Object.freeze({
  id: "pf1-next-known-lore",
  template: KNOWN_LORE_TEMPLATE,
  classes: Object.freeze(["pf1-next-known-lore", "themed"]),
});

export const SKILL_SELECTION_RAW_AUTO = "__raw_auto__" as const;

/* -------------------------------------------------------------------------- */
/*  Sanitized Known Lore Ledger (Player-Safe Persistence Contract)            */
/* -------------------------------------------------------------------------- */

export interface KnownLoreSpeciesEntry {
  readonly speciesKey: string;
  readonly displayName: string;
  readonly revealedFacts: readonly SanitizedRevealedFact[];
  readonly updatedAt: number;
}

export interface KnownLoreStore {
  readonly version: 1;
  readonly entries: Readonly<Record<string, KnownLoreSpeciesEntry>>;
}

export function createEmptyKnownLoreStore(): KnownLoreStore {
  return Object.freeze({
    version: 1,
    entries: Object.freeze({}),
  });
}

/**
 * Normalizes a persisted Known Lore world setting payload while stripping any
 * unexpected or private keys (defense-in-depth against accidental CR/DC leakage).
 */
export function normalizeKnownLoreStore(raw: unknown): KnownLoreStore {
  if (!raw || typeof raw !== "object") return createEmptyKnownLoreStore();
  const rawEntries = (raw as { entries?: unknown }).entries;
  if (!rawEntries || typeof rawEntries !== "object") return createEmptyKnownLoreStore();

  const entries: Record<string, KnownLoreSpeciesEntry> = {};
  for (const [key, value] of Object.entries(rawEntries as Record<string, unknown>)) {
    if (!key || !value || typeof value !== "object") continue;
    const rec = value as Record<string, unknown>;
    const displayName = String(rec.displayName ?? "").trim();
    if (!displayName) continue;
    const rawFacts = Array.isArray(rec.revealedFacts) ? rec.revealedFacts : [];
    const seen = new Set<string>();
    const facts: SanitizedRevealedFact[] = [];
    for (const f of rawFacts) {
      if (!f || typeof f !== "object") continue;
      const fr = f as Record<string, unknown>;
      const id = String(fr.id ?? "").trim();
      const label = String(fr.label ?? "").trim();
      const text = String(fr.text ?? "").trim();
      const category = String(fr.category ?? "custom") as MonsterFactCategory;
      if (!id || !text || seen.has(id)) continue;
      seen.add(id);
      facts.push(Object.freeze({ id, category, label: label || "Fact", text }));
    }
    if (facts.length === 0) continue;
    entries[key] = Object.freeze({
      speciesKey: key,
      displayName,
      revealedFacts: Object.freeze(facts),
      updatedAt: Number.isFinite(Number(rec.updatedAt)) ? Number(rec.updatedAt) : 0,
    });
  }

  return Object.freeze({
    version: 1,
    entries: Object.freeze(entries),
  });
}

/**
 * Merges GM-approved sanitized facts into the per-species Known Lore store.
 */
export function mergeRevealedLoreEntry(
  store: KnownLoreStore,
  params: {
    readonly speciesKey: string;
    readonly displayName: string;
    readonly newFacts: readonly SanitizedRevealedFact[];
    readonly timestamp?: number;
  },
): KnownLoreStore {
  const key = params.speciesKey.trim();
  const displayName = params.displayName.trim() || "Unknown Creature";
  if (!key || params.newFacts.length === 0) return store;

  const existing = store.entries[key];
  const mergedMap = new Map<string, SanitizedRevealedFact>();
  for (const f of existing?.revealedFacts ?? []) {
    mergedMap.set(f.id, f);
  }
  for (const f of params.newFacts) {
    if (!f.id || !f.text.trim()) continue;
    mergedMap.set(
      f.id,
      Object.freeze({
        id: f.id,
        category: f.category,
        label: f.label,
        text: f.text.trim(),
      }),
    );
  }

  const nextEntries: Record<string, KnownLoreSpeciesEntry> = {
    ...store.entries,
    [key]: Object.freeze({
      speciesKey: key,
      displayName,
      revealedFacts: Object.freeze(Array.from(mergedMap.values())),
      updatedAt: params.timestamp ?? Date.now(),
    }),
  };

  return Object.freeze({
    version: 1,
    entries: Object.freeze(nextEntries),
  });
}

/**
 * Removes one revealed fact from a species entry (GM edit/redaction).
 */
export function removeRevealedLoreFact(
  store: KnownLoreStore,
  speciesKey: string,
  factId: string,
): KnownLoreStore {
  const existing = store.entries[speciesKey];
  if (!existing) return store;
  const remaining = existing.revealedFacts.filter((f) => f.id !== factId);
  const nextEntries: Record<string, KnownLoreSpeciesEntry> = { ...store.entries };
  if (remaining.length === 0) {
    delete nextEntries[speciesKey];
  } else {
    nextEntries[speciesKey] = Object.freeze({
      ...existing,
      revealedFacts: Object.freeze(remaining),
      updatedAt: Date.now(),
    });
  }
  return Object.freeze({ version: 1, entries: Object.freeze(nextEntries) });
}

/**
 * Clears all revealed lore for a species (GM reset).
 */
export function clearRevealedLoreSpecies(
  store: KnownLoreStore,
  speciesKey: string,
): KnownLoreStore {
  if (!(speciesKey in store.entries)) return store;
  const nextEntries: Record<string, KnownLoreSpeciesEntry> = { ...store.entries };
  delete nextEntries[speciesKey];
  return Object.freeze({ version: 1, entries: Object.freeze(nextEntries) });
}

/* -------------------------------------------------------------------------- */
/*  Dialog & Workbench View Models                                            */
/* -------------------------------------------------------------------------- */

export interface KnowledgeActorPickerEntry {
  readonly id: string;
  readonly name: string;
  readonly actorType?: "character" | "npc";
  readonly skills: readonly KnowledgeActorSkillOption[];
  readonly capabilities?: KnowledgeActorCapabilities;
}

export interface KnowledgeTargetPickerEntry {
  readonly id: string;
  readonly name: string;
  readonly actorType: "character" | "npc";
}

export interface KnowledgeSkillGroupView {
  readonly groupId: string;
  readonly groupLabel: string;
  readonly options: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly modFormatted: string;
    readonly rankLabel: string;
    readonly trained: boolean;
    readonly requiresTraining: boolean;
    readonly isRawRecommended: boolean;
    readonly selected: boolean;
  }>;
}

export interface PrepareKnowledgeDialogInput {
  readonly viewerIsGm: boolean;
  readonly mode: KnowledgeCheckMode;
  readonly rulesMode?: KnowledgeRulesMode;
  readonly actors: readonly KnowledgeActorPickerEntry[];
  readonly selectedActorIds: readonly string[];
  readonly rollAllParty?: boolean;
  readonly rollAllNpcs?: boolean;
  readonly availableTargets?: readonly KnowledgeTargetPickerEntry[];
  readonly selectedTargetId?: string | null;
  readonly target?: KnowledgeTargetProfile | null;
  /** Safe display name visible to players (token name — never raw species stats). */
  readonly targetDisplayName?: string | null;
  readonly selectedSkillId?: string;
  readonly requestedTopicIds?: readonly PlayerKnowledgeTopicId[];
  readonly customQuestion?: string | null;
  readonly rarity?: MonsterRarity;
  readonly manualDc?: number | null;
  readonly gmDcModifier?: number;
  readonly consolidatedSkills?: boolean;
  readonly takeMode?: KnowledgeTakeMode;
  readonly inCombat?: boolean;
  readonly useLibrary?: boolean;
  readonly libraryBonus?: number;
  readonly useInspiration?: boolean;
  readonly useKirinStyle?: boolean;
  readonly applyPartialRelatednessPenalty?: boolean;
  readonly situationalModifier?: number;
  readonly gmAllowUntrained?: boolean;
  readonly gmAllowRetry?: boolean;
  readonly gmAllowTake10?: boolean;
  readonly gmAllowTake20?: boolean;
  readonly lastResultView?: GmKnowledgeResultView | null;
  readonly knownLoreCount?: number;
}

export interface KnowledgeTopicChoiceView {
  readonly id: PlayerKnowledgeTopicId;
  readonly label: string;
  readonly shortLabel: string;
  readonly selected: boolean;
}

export interface KnowledgeDialogContext {
  readonly viewerIsGm: boolean;
  readonly isPlayerMode: boolean;
  readonly mode: KnowledgeCheckMode;
  readonly rulesMode: KnowledgeRulesMode;
  readonly isProgressiveMode: boolean;
  readonly rulesModeLabel: string;
  readonly isIdentifyMode: boolean;
  readonly isGeneralMode: boolean;
  readonly hasTarget: boolean;
  readonly targetDisplayName: string | null;
  readonly topicChoices: readonly KnowledgeTopicChoiceView[];
  readonly customQuestion: string;
  /** Strictly GM-only target metadata; always null when `viewerIsGm` is false. */
  readonly gmTargetMeta: {
    readonly cr: number;
    readonly creatureTypesLabel: string;
    readonly canonicalSkillId: string;
    readonly canonicalSkillLabel: string;
    readonly rarity: MonsterRarity;
    readonly computedDc: number;
    readonly dcFormulaLabel: string;
    readonly secondarySkills: ReadonlyArray<{ readonly skillId: string; readonly label: string }>;
  } | null;
  readonly actors: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly actorType: "character" | "npc";
    readonly selected: boolean;
  }>;
  readonly pcActors: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly selected: boolean;
  }>;
  readonly npcActors: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly selected: boolean;
  }>;
  readonly hasNpcActors: boolean;
  readonly isNpcRoller: boolean;
  readonly canRollPartyGroup: boolean;
  readonly rollAllParty: boolean;
  readonly canRollNpcGroup: boolean;
  readonly rollAllNpcs: boolean;
  readonly npcTargets: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly selected: boolean;
  }>;
  readonly pcTargets: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly selected: boolean;
  }>;
  readonly hasSelectableTargets: boolean;
  readonly selectedSkillId: string;
  readonly isRawAutoSelected: boolean;
  readonly skillGroups: readonly KnowledgeSkillGroupView[];
  readonly rarity: MonsterRarity;
  readonly rarityOptions: ReadonlyArray<{ readonly key: MonsterRarity; readonly label: string; readonly selected: boolean }>;
  readonly dcPresets: ReadonlyArray<{ readonly key: string; readonly label: string; readonly dc: number }>;
  readonly manualDc: number | null;
  readonly gmDcModifier: number;
  readonly takeMode: KnowledgeTakeMode;
  readonly isTakeRoll: boolean;
  readonly isTake10: boolean;
  readonly isTake20: boolean;
  readonly inCombat: boolean;
  readonly useLibrary: boolean;
  readonly libraryBonus: number;
  readonly showInspirationToggle: boolean;
  readonly useInspiration: boolean;
  readonly showKirinStyleToggle: boolean;
  readonly useKirinStyle: boolean;
  readonly applyPartialRelatednessPenalty: boolean;
  readonly situationalModifier: number;
  readonly gmAllowUntrained: boolean;
  readonly gmAllowRetry: boolean;
  readonly gmAllowTake10: boolean;
  readonly gmAllowTake20: boolean;
  readonly hasLastResult: boolean;
  readonly lastResultView: GmKnowledgeResultView | null;
  readonly knownLoreCount: number;
  readonly hasKnownLore: boolean;
  readonly submitLabel: string;
  readonly original_book_verified: false;
}

export interface GmKnowledgeRollerRowView {
  readonly actorId: string;
  readonly actorName: string;
  readonly selectedSkillLabel: string;
  readonly isAlternateSkill: boolean;
  readonly trained: boolean;
  readonly rank: number;
  readonly eligible: boolean;
  readonly blockSummary: string | null;
  readonly d20: number | null;
  readonly modifierFormatted: string;
  readonly inspirationText: string | null;
  readonly total: number | null;
  readonly passed: boolean;
  readonly factsUnlocked: number;
  readonly outcomeLabel: string;
  readonly breakdownParts: readonly string[];
  readonly notes: readonly string[];
}

export interface GmFactChecklistItemView {
  readonly id: string;
  readonly tier: number;
  readonly tierLabel: string;
  readonly category: MonsterFactCategory;
  readonly label: string;
  readonly detail: string;
  readonly playerText: string;
  readonly alreadyRevealed: boolean;
  readonly requestedByPlayer: boolean;
  readonly preselected: boolean;
}

export interface GmKnowledgeResultView {
  readonly gmOnly: true;
  readonly blind: true;
  readonly visibleToPlayers: false;
  readonly isNpcRoller: boolean;
  readonly mode: KnowledgeCheckMode;
  readonly rulesMode: KnowledgeRulesMode;
  readonly isProgressiveMode: boolean;
  readonly attemptNumber: number;
  readonly targetSpeciesKey: string | null;
  readonly targetName: string | null;
  readonly dc: number;
  readonly dcFormulaLabel: string;
  readonly canonicalSkillLabel: string | null;
  readonly requestedTopicLabels: readonly string[];
  readonly hasRequestedTopics: boolean;
  readonly customQuestion: string | null;
  readonly hasCustomQuestion: boolean;
  readonly rollers: readonly GmKnowledgeRollerRowView[];
  readonly maxFactsUnlocked: number;
  readonly anyPassed: boolean;
  readonly hasFactCatalog: boolean;
  readonly facts: readonly GmFactChecklistItemView[];
  readonly primaryRollerName: string | null;
  readonly original_book_verified: false;
}

export interface SanitizedPlayerLoreCardView {
  readonly visibleToPlayers: true;
  readonly speciesKey: string;
  readonly creatureLabel: string;
  readonly rollerName: string | null;
  readonly facts: readonly SanitizedRevealedFact[];
  readonly hasFacts: boolean;
}

export interface KnownLoreDrawerContext {
  readonly viewerIsGm: boolean;
  readonly searchQuery: string;
  readonly entries: ReadonlyArray<{
    readonly speciesKey: string;
    readonly displayName: string;
    readonly factCount: number;
    readonly facts: readonly SanitizedRevealedFact[];
  }>;
  readonly hasEntries: boolean;
  readonly totalSpeciesCount: number;
}

function classifySkillGroup(skill: KnowledgeActorSkillOption): { readonly id: string; readonly label: string; readonly order: number } {
  if (skill.isKnowledge) return { id: "knowledge", label: "Knowledge Skills", order: 1 };
  if (skill.isLore) return { id: "lore", label: "Lore Skills", order: 2 };
  if (skill.isProfession) return { id: "profession", label: "Profession Skills", order: 3 };
  if (skill.grouping === "craft" || skill.id.startsWith("craft")) return { id: "craft", label: "Craft Skills", order: 4 };
  return { id: "other", label: "Other Skills", order: 5 };
}

function buildGroupedSkillOptions(
  actors: readonly KnowledgeActorPickerEntry[],
  selectedActorIds: readonly string[],
  selectedSkillId: string,
  canonicalSkillId: string | null,
): readonly KnowledgeSkillGroupView[] {
  const activeActors = selectedActorIds.length > 0
    ? actors.filter((a) => selectedActorIds.includes(a.id))
    : actors;
  const skillById = new Map<string, KnowledgeActorSkillOption>();
  for (const actor of activeActors) {
    for (const sk of actor.skills) {
      const prev = skillById.get(sk.id);
      if (!prev || sk.mod > prev.mod) {
        skillById.set(sk.id, sk);
      }
    }
  }

  const buckets = new Map<string, { label: string; order: number; items: KnowledgeActorSkillOption[] }>();
  for (const sk of skillById.values()) {
    const grp = classifySkillGroup(sk);
    let bucket = buckets.get(grp.id);
    if (!bucket) {
      bucket = { label: grp.label, order: grp.order, items: [] };
      buckets.set(grp.id, bucket);
    }
    bucket.items.push(sk);
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[1].order - b[1].order)
    .map(([groupId, bucket]) => {
      const sorted = [...bucket.items].sort((a, b) => {
        const aCanon = canonicalSkillId && a.id === canonicalSkillId ? 0 : 1;
        const bCanon = canonicalSkillId && b.id === canonicalSkillId ? 0 : 1;
        if (aCanon !== bCanon) return aCanon - bCanon;
        return a.label.localeCompare(b.label);
      });
      return {
        groupId,
        groupLabel: bucket.label,
        options: sorted.map((sk) => ({
          id: sk.id,
          label: sk.label,
          modFormatted: formatSignedBonus(sk.mod),
          rankLabel: sk.rank > 0 ? `${sk.rank}r` : "Untrained",
          trained: sk.rank > 0,
          requiresTraining: sk.requiresTraining,
          isRawRecommended: Boolean(canonicalSkillId && sk.id === canonicalSkillId),
          selected: sk.id === selectedSkillId,
        })),
      };
    });
}

/**
 * Prepares the progressive-disclosure context for `knowledge-check-dialog.hbs`.
 * Strictly enforces Zero-Wire privacy when `viewerIsGm` is false.
 */
export function prepareKnowledgeCheckDialogContext(
  input: PrepareKnowledgeDialogInput,
): KnowledgeDialogContext {
  const viewerIsGm = Boolean(input.viewerIsGm);
  const mode: KnowledgeCheckMode = input.mode;
  const rulesMode: KnowledgeRulesMode = input.rulesMode ?? "paizo_1pp";
  const isProgressiveMode = rulesMode === "pf2e_progressive";
  const rulesModeLabel = isProgressiveMode
    ? "PF2e Progressive Recall (Homebrew: retry until failure)"
    : "Paizo 1PP RAW (1 attempt per creature)";
  const rarity: MonsterRarity = input.rarity ?? input.target?.rarity ?? "standard";
  const selectedSkillId = input.selectedSkillId ?? SKILL_SELECTION_RAW_AUTO;
  const takeMode: KnowledgeTakeMode = input.takeMode ?? "roll";
  const requestedSet = new Set(input.requestedTopicIds ?? []);
  const topicChoices: KnowledgeTopicChoiceView[] = PLAYER_KNOWLEDGE_TOPICS.map((t) => ({
    id: t.id,
    label: t.label,
    shortLabel: t.shortLabel,
    selected: requestedSet.has(t.id),
  }));

  const selectedSet = new Set(input.selectedActorIds);
  const pcActorEntries = input.actors.filter((a) => (a.actorType ?? "character") === "character");
  const npcActorEntries = input.actors.filter((a) => a.actorType === "npc");
  const rollAllParty = Boolean(viewerIsGm && input.rollAllParty && pcActorEntries.length > 0);
  const rollAllNpcs = Boolean(viewerIsGm && !rollAllParty && input.rollAllNpcs && npcActorEntries.length > 0);

  const activeActors = rollAllParty
    ? pcActorEntries
    : rollAllNpcs
      ? npcActorEntries
      : input.actors.filter((a) => selectedSet.has(a.id));
  const isNpcRoller = viewerIsGm && (rollAllNpcs || (activeActors.length > 0 && activeActors.every((a) => a.actorType === "npc")));

  const showInspirationToggle = activeActors.some((a) => Boolean(a.capabilities?.hasInspiration));
  const showKirinStyleToggle = mode === "identify-creature"
    && activeActors.some((a) => Boolean(a.capabilities?.hasKirinStyle));

  let gmTargetMeta: KnowledgeDialogContext["gmTargetMeta"] = null;
  let canonicalSkillIdForSort: string | null = null;

  if (viewerIsGm && mode === "identify-creature" && input.target) {
    const routing = resolveCanonicalCreatureKnowledgeSkill(input.target.creatureTypes, {
      consolidated: Boolean(input.consolidatedSkills),
    });
    const dcRes = computeMonsterIdentificationDc({
      cr: input.target.cr,
      rarity,
      kirinStyle: Boolean(input.useKirinStyle),
      gmModifier: input.gmDcModifier,
      manualDc: input.manualDc,
    });
    canonicalSkillIdForSort = routing.effectiveSkillId;
    const formattedTypes = input.target.creatureTypes
      .map((t) =>
        String(t)
          .replace(/([a-z])([A-Z])/g, "$1 $2")
          .replace(/[_-]+/g, " ")
          .trim()
          .replace(/\b\w/g, (ch) => ch.toUpperCase()),
      )
      .filter(Boolean);
    gmTargetMeta = {
      cr: input.target.cr,
      creatureTypesLabel: formattedTypes.join(", ") || "Unknown",
      canonicalSkillId: routing.effectiveSkillId,
      canonicalSkillLabel: routing.label,
      rarity,
      computedDc: dcRes.dc,
      dcFormulaLabel: dcRes.formulaLabel,
      secondarySkills: routing.secondaryOptions.map((o) => ({ skillId: o.skillId, label: o.label })),
    };
  }

  const skillGroups = buildGroupedSkillOptions(
    input.actors,
    activeActors.map((a) => a.id),
    selectedSkillId,
    canonicalSkillIdForSort,
  );

  const targetDisplayName = input.targetDisplayName ?? input.target?.name ?? null;
  const hasTarget = Boolean(targetDisplayName);

  const dcPresets = Object.entries(GENERAL_KNOWLEDGE_DC_PRESETS).map(([key, val]) => ({
    key,
    label: val.label,
    dc: val.dc,
  }));

  const rarityOptions: ReadonlyArray<{ readonly key: MonsterRarity; readonly label: string; readonly selected: boolean }> = [
    { key: "common", label: "Common (5 + CR)", selected: rarity === "common" },
    { key: "standard", label: "Standard (10 + CR)", selected: rarity === "standard" },
    { key: "rare", label: "Rare (15 + CR)", selected: rarity === "rare" },
  ];

  let submitLabel = "Roll Blind Check to GM";
  if (viewerIsGm) {
    if (rollAllParty) submitLabel = "Roll Blind Party Check";
    else if (rollAllNpcs) submitLabel = "Roll GM NPC Group Check";
    else if (isNpcRoller) submitLabel = "Roll GM Monster Knowledge Check";
    else submitLabel = "Roll Blind Knowledge Check";
  }

  const targetList = viewerIsGm ? (input.availableTargets ?? []) : [];
  const selectedTargetId = input.selectedTargetId ?? input.target?.targetId ?? null;
  const npcTargets = targetList
    .filter((t) => t.actorType === "npc")
    .map((t) => ({ id: t.id, name: t.name, selected: t.id === selectedTargetId }));
  const pcTargets = targetList
    .filter((t) => t.actorType === "character")
    .map((t) => ({ id: t.id, name: t.name, selected: t.id === selectedTargetId }));

  return {
    viewerIsGm,
    isPlayerMode: !viewerIsGm,
    mode,
    rulesMode,
    isProgressiveMode,
    rulesModeLabel,
    isIdentifyMode: mode === "identify-creature",
    isGeneralMode: mode === "general-question",
    hasTarget,
    targetDisplayName,
    topicChoices,
    customQuestion: String(input.customQuestion ?? ""),
    gmTargetMeta,
    actors: input.actors.map((a) => ({
      id: a.id,
      name: a.name,
      actorType: a.actorType ?? "character",
      selected: selectedSet.has(a.id),
    })),
    pcActors: pcActorEntries.map((a) => ({
      id: a.id,
      name: a.name,
      selected: !rollAllParty && !rollAllNpcs && selectedSet.has(a.id),
    })),
    npcActors: npcActorEntries.map((a) => ({
      id: a.id,
      name: a.name,
      selected: !rollAllParty && !rollAllNpcs && selectedSet.has(a.id),
    })),
    hasNpcActors: viewerIsGm && npcActorEntries.length > 0,
    isNpcRoller,
    canRollPartyGroup: viewerIsGm && pcActorEntries.length > 1,
    rollAllParty,
    canRollNpcGroup: viewerIsGm && npcActorEntries.length > 1,
    rollAllNpcs,
    npcTargets,
    pcTargets,
    hasSelectableTargets: viewerIsGm && targetList.length > 0,
    selectedSkillId,
    isRawAutoSelected: selectedSkillId === SKILL_SELECTION_RAW_AUTO,
    skillGroups,
    rarity,
    rarityOptions,
    dcPresets,
    manualDc: input.manualDc ?? null,
    gmDcModifier: Math.trunc(input.gmDcModifier ?? 0),
    takeMode,
    isTakeRoll: takeMode === "roll",
    isTake10: takeMode === "take10",
    isTake20: takeMode === "take20",
    inCombat: Boolean(input.inCombat),
    useLibrary: Boolean(input.useLibrary),
    libraryBonus: Math.trunc(input.libraryBonus ?? 0),
    showInspirationToggle,
    useInspiration: Boolean(input.useInspiration),
    showKirinStyleToggle,
    useKirinStyle: Boolean(input.useKirinStyle),
    applyPartialRelatednessPenalty: Boolean(input.applyPartialRelatednessPenalty),
    situationalModifier: Math.trunc(input.situationalModifier ?? 0),
    gmAllowUntrained: Boolean(input.gmAllowUntrained),
    gmAllowRetry: Boolean(input.gmAllowRetry),
    gmAllowTake10: Boolean(input.gmAllowTake10),
    gmAllowTake20: Boolean(input.gmAllowTake20),
    hasLastResult: Boolean(viewerIsGm && input.lastResultView),
    lastResultView: viewerIsGm ? (input.lastResultView ?? null) : null,
    knownLoreCount: Math.max(0, Math.trunc(input.knownLoreCount ?? 0)),
    hasKnownLore: (input.knownLoreCount ?? 0) > 0,
    submitLabel,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

const TIER_LABELS: Readonly<Record<number, string>> = Object.freeze({
  0: "Identity",
  1: "Critical Defenses",
  2: "Physical Defenses",
  3: "Saves",
  4: "Offense & Mobility",
});

/**
 * Builds the GM-only result and fact-disclosure workbench model from one or more
 * resolved Knowledge check results.
 */
export function prepareGmKnowledgeResultView(params: {
  readonly results: readonly KnowledgeCheckResult[];
  readonly factCatalog?: readonly MonsterFactItem[];
  readonly alreadyRevealedIds?: readonly string[];
  readonly requestedTopicIds?: readonly PlayerKnowledgeTopicId[];
  readonly customQuestion?: string | null;
  readonly isNpcRoller?: boolean;
}): GmKnowledgeResultView {
  const first = params.results[0];
  const revealedSet = new Set(params.alreadyRevealedIds ?? []);
  const requestedIds = params.requestedTopicIds ?? [];
  const requestedTopicLabels = PLAYER_KNOWLEDGE_TOPICS
    .filter((t) => requestedIds.includes(t.id))
    .map((t) => t.label);
  const cleanCustomQuestion = String(params.customQuestion ?? "").trim() || null;

  let maxFactsUnlocked = 0;
  let primaryRollerName: string | null = null;
  let bestTotal = -Infinity;

  const rollers: GmKnowledgeRollerRowView[] = params.results.map((r) => {
    if (r.factsUnlocked > maxFactsUnlocked) {
      maxFactsUnlocked = r.factsUnlocked;
    }
    if (r.passed && r.total !== null && r.total > bestTotal) {
      bestTotal = r.total;
      primaryRollerName = r.actorName;
    }

    const breakdownParts = [
      `Base ${formatSignedBonus(r.baseSkillMod)}`,
      ...r.ledger.winningModifiers.map(
        (m) => `${m.sourceLabel} ${formatSignedBonus(m.effectiveValue)}`,
      ),
    ];

    let outcomeLabel = "Fail";
    if (!r.eligibility.eligible) {
      outcomeLabel = "Ineligible";
    } else if (r.passed) {
      outcomeLabel = `Pass (${r.factsUnlocked} ${r.factsUnlocked === 1 ? "fact" : "facts"})`;
    }

    return {
      actorId: r.actorId,
      actorName: r.actorName,
      selectedSkillLabel: r.selectedSkillLabel,
      isAlternateSkill: r.skillSource === "alternate",
      trained: r.trained,
      rank: r.rank,
      eligible: r.eligibility.eligible,
      blockSummary: r.eligibility.blockMessages.length > 0
        ? r.eligibility.blockMessages.join(" ")
        : null,
      d20: r.d20,
      modifierFormatted: formatSignedBonus(r.effectiveModifier),
      inspirationText: r.inspirationRoll !== null && r.inspirationDieSides !== null
        ? `+${r.inspirationRoll} (1d${r.inspirationDieSides} Insp)`
        : null,
      total: r.total,
      passed: r.passed,
      factsUnlocked: r.factsUnlocked,
      outcomeLabel,
      breakdownParts,
      notes: r.notes,
    };
  });

  // Match player-requested topics first, then fall back to Tier 1 -> 4 -> 0
  const { augmentedCatalog, matchedFactIds } = resolvePlayerRequestedFacts({
    catalog: params.factCatalog ?? [],
    requestedTopicIds: requestedIds,
  });

  const priorityOrder = [...augmentedCatalog].sort((a, b) => {
    const aReq = matchedFactIds.has(a.id) ? 0 : 1;
    const bReq = matchedFactIds.has(b.id) ? 0 : 1;
    if (aReq !== bReq) return aReq - bReq;
    const pa = a.tier === 0 ? 5 : a.tier;
    const pb = b.tier === 0 ? 5 : b.tier;
    return pa - pb;
  });
  const preselectedIds = new Set<string>();
  for (const item of priorityOrder) {
    if (preselectedIds.size >= maxFactsUnlocked) break;
    if (revealedSet.has(item.id)) continue;
    preselectedIds.add(item.id);
  }

  const orderedFacts = [...augmentedCatalog].sort((a, b) => {
    const aReq = matchedFactIds.has(a.id) ? 0 : 1;
    const bReq = matchedFactIds.has(b.id) ? 0 : 1;
    return aReq - bReq;
  });

  const facts: GmFactChecklistItemView[] = orderedFacts.map((item) => ({
    id: item.id,
    tier: item.tier,
    tierLabel: TIER_LABELS[item.tier] ?? "Lore",
    category: item.category,
    label: item.label,
    detail: item.detail,
    playerText: item.playerText,
    alreadyRevealed: revealedSet.has(item.id),
    requestedByPlayer: matchedFactIds.has(item.id),
    preselected: preselectedIds.has(item.id),
  }));

  const rulesMode: KnowledgeRulesMode = first?.rulesMode ?? "paizo_1pp";

  return {
    gmOnly: true,
    blind: true,
    visibleToPlayers: false,
    isNpcRoller: Boolean(params.isNpcRoller),
    mode: first?.mode ?? "identify-creature",
    rulesMode,
    isProgressiveMode: rulesMode === "pf2e_progressive",
    attemptNumber: first?.attemptNumber ?? 1,
    targetSpeciesKey: first?.targetSpeciesKey ?? null,
    targetName: first?.targetName ?? null,
    dc: first?.dc ?? 15,
    dcFormulaLabel: first?.dcFormulaLabel ?? "DC 15",
    canonicalSkillLabel: first?.canonicalSkillLabel ?? null,
    requestedTopicLabels,
    hasRequestedTopics: requestedTopicLabels.length > 0,
    customQuestion: cleanCustomQuestion,
    hasCustomQuestion: Boolean(cleanCustomQuestion),
    rollers,
    maxFactsUnlocked,
    anyPassed: rollers.some((r) => r.passed),
    hasFactCatalog: facts.length > 0,
    facts,
    primaryRollerName,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

/**
 * Builds the strictly sanitized player-facing disclosure card payload.
 */
export function buildSanitizedPlayerLoreCard(params: {
  readonly speciesKey: string;
  readonly creatureLabel: string;
  readonly rollerName?: string | null;
  readonly facts: readonly SanitizedRevealedFact[];
}): SanitizedPlayerLoreCardView {
  return Object.freeze({
    visibleToPlayers: true,
    speciesKey: params.speciesKey,
    creatureLabel: params.creatureLabel.trim() || "Creature",
    rollerName: params.rollerName?.trim() || null,
    facts: Object.freeze(
      params.facts.map((f) =>
        Object.freeze({
          id: f.id,
          category: f.category,
          label: f.label,
          text: f.text,
        }),
      ),
    ),
    hasFacts: params.facts.length > 0,
  });
}

/**
 * Prepares context for the shared player/GM Known Lore Drawer (`known-lore-drawer.hbs`).
 * Only displays GM-approved facts from the sanitized `KnownLoreStore`.
 */
export function prepareKnownLoreDrawerContext(params: {
  readonly store: KnownLoreStore;
  readonly viewerIsGm: boolean;
  readonly searchQuery?: string;
}): KnownLoreDrawerContext {
  const query = String(params.searchQuery ?? "").trim().toLowerCase();
  const allEntries = Object.values(params.store.entries).sort(
    (a, b) => b.updatedAt - a.updatedAt || a.displayName.localeCompare(b.displayName),
  );
  const filtered = query.length === 0
    ? allEntries
    : allEntries.filter(
        (e) =>
          e.displayName.toLowerCase().includes(query)
          || e.revealedFacts.some(
            (f) =>
              f.label.toLowerCase().includes(query)
              || f.text.toLowerCase().includes(query),
          ),
      );

  return {
    viewerIsGm: Boolean(params.viewerIsGm),
    searchQuery: params.searchQuery ?? "",
    entries: filtered.map((e) => ({
      speciesKey: e.speciesKey,
      displayName: e.displayName,
      factCount: e.revealedFacts.length,
      facts: e.revealedFacts,
    })),
    hasEntries: filtered.length > 0,
    totalSpeciesCount: allEntries.length,
  };
}

/* -------------------------------------------------------------------------- */
/*  Start-of-Turn RAW Knowledge Prompt (No Action, Once Per Species, No Retry)*/
/* -------------------------------------------------------------------------- */

export interface TurnStartKnowledgeCandidate {
  readonly tokenId: string;
  readonly speciesKey: string;
  readonly displayName: string;
  readonly isHostile: boolean;
  readonly isHidden?: boolean;
  readonly isSecret?: boolean;
  readonly isDefeated?: boolean;
  /** True when the active PC is locked out of further attempts against this species. */
  readonly alreadyAttempted?: boolean;
  /** In PF2e progressive mode, attempt number (> 1 indicates a follow-up check after prior success). */
  readonly attemptNumber?: number;
}

export interface TurnStartKnowledgePromptView {
  readonly shouldPost: boolean;
  readonly gmOnlyPrompt: boolean;
  readonly rulesMode: KnowledgeRulesMode;
  readonly activeActorId: string;
  readonly activeActorName: string;
  readonly targets: ReadonlyArray<{
    readonly tokenId: string;
    readonly speciesKey: string;
    readonly displayName: string;
    readonly buttonLabel: string;
    readonly attemptNumber: number;
  }>;
  readonly rawRuleNote: string;
  readonly hasKnownLore: boolean;
}

/**
 * Evaluates whether a start-of-turn Knowledge chat prompt should be whispered:
 * - For PCs: whispered to the PC's owner(s) and GM for unattempted visible hostile creatures.
 * - For intelligent NPCs (`isNpcRoller: true`): strictly GM-only whisper for unattempted
 *   visible opposing PCs/allies (never visible to players).
 * - `paizo_1pp` (Default RAW): No action, 1 attempt per creature species (no retries).
 * - `pf2e_progressive` (Homebrew): Continue trying with escalating DC until failure.
 */
export function buildTurnStartKnowledgePrompt(params: {
  readonly rulesMode?: KnowledgeRulesMode;
  readonly activeActorId: string;
  readonly activeActorName: string;
  readonly isPc: boolean;
  readonly isNpcRoller?: boolean;
  readonly isConscious: boolean;
  readonly candidates: readonly TurnStartKnowledgeCandidate[];
  readonly hasKnownLore?: boolean;
}): TurnStartKnowledgePromptView {
  const rulesMode: KnowledgeRulesMode = params.rulesMode ?? "paizo_1pp";
  const gmOnlyPrompt = Boolean(!params.isPc && params.isNpcRoller);
  const rawRuleNote = rulesMode === "pf2e_progressive"
    ? "Progressive Recall (Homebrew) · Retry with escalating DC until you fail"
    : "No action · 1 attempt per creature (no retries)";
  if ((!params.isPc && !params.isNpcRoller) || !params.isConscious) {
    return {
      shouldPost: false,
      gmOnlyPrompt,
      rulesMode,
      activeActorId: params.activeActorId,
      activeActorName: params.activeActorName,
      targets: [],
      rawRuleNote,
      hasKnownLore: Boolean(params.hasKnownLore),
    };
  }

  const seenSpecies = new Set<string>();
  const targets: Array<{
    readonly tokenId: string;
    readonly speciesKey: string;
    readonly displayName: string;
    readonly buttonLabel: string;
    readonly attemptNumber: number;
  }> = [];

  for (const c of params.candidates) {
    if (!c.isHostile || c.isHidden || c.isSecret || c.isDefeated || c.alreadyAttempted) continue;
    const spKey = c.speciesKey.trim();
    if (!spKey || seenSpecies.has(spKey)) continue;
    seenSpecies.add(spKey);
    const cleanName = c.displayName.trim() || "Unknown Creature";
    const attemptNumber = Math.max(1, Math.trunc(c.attemptNumber ?? 1));
    const buttonLabel = rulesMode === "pf2e_progressive" && attemptNumber > 1
      ? `Recall More: ${cleanName}`
      : `Identify ${cleanName}`;
    targets.push({
      tokenId: c.tokenId,
      speciesKey: spKey,
      displayName: cleanName,
      buttonLabel,
      attemptNumber,
    });
  }

  return {
    shouldPost: targets.length > 0,
    gmOnlyPrompt,
    rulesMode,
    activeActorId: params.activeActorId,
    activeActorName: params.activeActorName,
    targets: Object.freeze(targets),
    rawRuleNote,
    hasKnownLore: Boolean(params.hasKnownLore),
  };
}

/* -------------------------------------------------------------------------- */
/*  Foundry v14 ApplicationV2 Action Handlers                                 */
/* -------------------------------------------------------------------------- */

export interface KnowledgeActionTargetLike {
  readonly dataset?: Readonly<Record<string, string | undefined>>;
}

export interface KnowledgeActionCallbacks {
  readonly onSwitchMode?: (mode: KnowledgeCheckMode) => void | Promise<void>;
  readonly onApplyDcPreset?: (dc: number) => void | Promise<void>;
  readonly onSelectQuickSkill?: (skillId: string) => void | Promise<void>;
  readonly onRunKnowledgeCheck?: () => void | Promise<void>;
  readonly onRevealToParty?: () => void | Promise<void>;
  readonly onWhisperToRoller?: () => void | Promise<void>;
  readonly onOpenKnownLore?: () => void | Promise<void>;
  readonly onClearResult?: () => void | Promise<void>;
}

export function createKnowledgeCheckActionHandlers(
  callbacks: KnowledgeActionCallbacks,
): Readonly<Record<string, (_event: unknown, target: KnowledgeActionTargetLike) => void | Promise<void>>> {
  return Object.freeze({
    "switch-knowledge-mode": (_event, target) => {
      const mode = target.dataset?.mode as KnowledgeCheckMode | undefined;
      if ((mode !== "identify-creature" && mode !== "general-question") || !callbacks.onSwitchMode) return;
      return callbacks.onSwitchMode(mode);
    },
    "apply-dc-preset": (_event, target) => {
      const dc = Number(target.dataset?.dc);
      if (!Number.isFinite(dc) || !callbacks.onApplyDcPreset) return;
      return callbacks.onApplyDcPreset(Math.trunc(dc));
    },
    "select-quick-skill": (_event, target) => {
      const skillId = target.dataset?.skillId;
      if (!skillId || !callbacks.onSelectQuickSkill) return;
      return callbacks.onSelectQuickSkill(skillId);
    },
    "run-knowledge-check": () => callbacks.onRunKnowledgeCheck?.(),
    "reveal-to-party": () => callbacks.onRevealToParty?.(),
    "whisper-to-roller": () => callbacks.onWhisperToRoller?.(),
    "open-known-lore": () => callbacks.onOpenKnownLore?.(),
    "clear-knowledge-result": () => callbacks.onClearResult?.(),
  });
}
