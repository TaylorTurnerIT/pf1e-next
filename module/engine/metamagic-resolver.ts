/**
 * Pure-TypeScript PF1e Metamagic Resolver (CRB p. 113, p. 536; APG p. 169-170;
 * Paizo Magical Lineage & Quicken Spell FAQs).
 *
 * Zero Foundry VTT globals. Mirrors pf1_sys/z3_legality_prover.py axioms
 * `A_METAMAGIC_01`..`A_METAMAGIC_05` and `Trap_104` / `Trap_128`.
 *
 * Provenance: original_book_verified: false.
 */

export const METAMAGIC_ADJUSTMENTS: Readonly<Record<string, number>> = Object.freeze({
  "heighten spell": 0,
  "merciful spell": 0,
  "fleeting spell": 0,
  "conceal spell": 0,
  "bouncing spell": 1,
  "disruptive spell": 1,
  "ectoplasmic spell": 1,
  "elemental spell": 1,
  "enlarge spell": 1,
  "extend spell": 1,
  "flaring spell": 1,
  "focused spell": 1,
  "intensified spell": 1,
  "lingering spell": 1,
  "piercing spell": 1,
  "reach spell": 1,
  "rime spell": 1,
  "rimed spell": 1,
  "selective spell": 1,
  "silent spell": 1,
  "solid shadows": 1,
  "still spell": 1,
  "toppling spell": 1,
  "concussive spell": 2,
  "empower spell": 2,
  "persistent spell": 2,
  "sickening spell": 2,
  "thundering spell": 2,
  "umbral spell": 2,
  "dazing spell": 3,
  "echoing spell": 3,
  "maximize spell": 3,
  "widen spell": 3,
  "quicken spell": 4,
});

export type MetamagicRodTier = "lesser" | "normal" | "greater";

export const ROD_MAX_SPELL_LEVEL: Readonly<Record<MetamagicRodTier, number>> = Object.freeze({
  lesser: 3,
  normal: 6,
  greater: 9,
});

export interface OwnedMetamagicRod {
  readonly id?: string;
  readonly name: string;
  /** Canonical metamagic name, e.g., "Empower Spell" or "empower". */
  readonly metamagic: string;
  readonly tier: MetamagicRodTier;
  readonly chargesRemaining?: number;
}

export interface SpellPerfectionConfig {
  readonly spellName: string;
  readonly spellcraftRanks: number;
  readonly ownedMetamagicFeats: readonly string[];
  /** Optional specific feat chosen as the free Spell Perfection metamagic. */
  readonly freeMetamagicFeat?: string;
}

export type BaseCastingTime = "swift" | "immediate" | "standard" | "full-round" | "longer";

export interface MetamagicResolutionInput {
  readonly spellName: string;
  readonly baseSpellLevel: number;
  /** Requested metamagic feats to apply (names or IDs, e.g. ["Empower Spell", "Quicken Spell"]). */
  readonly appliedMetamagic: readonly string[];
  /** Custom slot-level adjustment overrides keyed by normalized metamagic name. */
  readonly adjustmentOverrides?: Readonly<Record<string, number>>;
  /** Target spell level when Heighten Spell is applied (must be > baseSpellLevel and <= 9). */
  readonly heightenTargetLevel?: number;
  /** Metamagic feats owned by the caster. */
  readonly ownedMetamagicFeats: readonly string[];
  /** Metamagic rods equipped/available to the caster. */
  readonly ownedRods?: readonly OwnedMetamagicRod[];
  /** Explicit rod name/metamagic claimed by the cast (optional; auto-matched when omitted). */
  readonly requestedRod?: string;
  /** Optional explicit count of Metamagic Rods attempted on this cast (CRB p. 536: max 1 per spell). */
  readonly rodsAttemptedCount?: number;
  /** True if caster has Magical Lineage trait on this spell (-1 metamagic cost). */
  readonly hasMagicalLineage?: boolean;
  /** True if caster has Wayang Spellhunter trait on this spell (-1 cost, base level <= 3 only). */
  readonly hasWayangSpellhunter?: boolean;
  /** Additional verified reducer amount (e.g., Arcane Thesis / Sacred Geometry / class feature). */
  readonly extraBackedReducer?: number;
  /** Optional explicit reducer claimed (validated against backed reducers per A_METAMAGIC_03). */
  readonly claimedReducer?: number;
  /** Optional Spell Perfection configuration. */
  readonly spellPerfection?: SpellPerfectionConfig;
  /** Max spell slot level the caster can legally cast (default 9). */
  readonly maxCastableSpellLevel?: number;
  /** Optional casting ability score for 10 + effectiveSlotLevel check (A_METAMAGIC_02). */
  readonly castingAbilityScore?: number;
  readonly isSpontaneousCaster?: boolean;
  readonly baseCastingTime?: BaseCastingTime;
  /** True when the caster has Spontaneous Metafocus or another exemption for this spell. */
  readonly spontaneousCastingTimeExempt?: boolean;
  /** True when the cast is a Spell-Like Ability (barred from standard metamagic & rods; AbilityTypes.lean:163). */
  readonly isSpellLike?: boolean;
  /** True when the cast is an Alchemist Extract (barred from standard metamagic & rods; InheritedRules.lean:210). */
  readonly isAlchemyExtract?: boolean;
}

export interface MetamagicViolation {
  readonly code:
    | "DUPLICATE_METAMAGIC"
    | "UNOWNED_METAMAGIC"
    | "UNBACKED_ROD"
    | "UNUSED_METAMAGIC_ROD"
    | "ROD_LEVEL_CAP_EXCEEDED"
    | "ROD_CHARGES_EXHAUSTED"
    | "MULTIPLE_RODS_FORBIDDEN"
    | "UNBACKED_REDUCER"
    | "WAYANG_LEVEL_CAP_EXCEEDED"
    | "SPELL_PERFECTION_PREREQS_UNMET"
    | "SPELL_PERFECTION_WRONG_SPELL"
    | "SPELL_PERFECTION_EXCEEDS_9TH"
    | "EXCEEDS_MAX_SLOT_LEVEL"
    | "CASTING_ABILITY_TOO_LOW"
    | "INVALID_HEIGHTEN_LEVEL"
    | "SLA_METAMAGIC_FORBIDDEN"
    | "EXTRACT_METAMAGIC_FORBIDDEN"
    | "SPONTANEOUS_QUICKEN_FORBIDDEN"
    | "LONG_CAST_QUICKEN_FORBIDDEN";
  readonly axiomId:
    | "A_METAMAGIC_01"
    | "A_METAMAGIC_02"
    | "A_METAMAGIC_03"
    | "A_METAMAGIC_04";
  readonly message: string;
}

export interface MetamagicResolutionResult {
  readonly legal: boolean;
  readonly spellName: string;
  readonly baseSpellLevel: number;
  readonly rawMetamagicAdjustment: number;
  readonly rodCoveredMetamagic: string | null;
  readonly rodUsed: OwnedMetamagicRod | null;
  readonly rodAdjustmentSaved: number;
  readonly spellPerfectionActive: boolean;
  readonly spellPerfectionFreeFeat: string | null;
  readonly spellPerfectionAdjustmentSaved: number;
  readonly perfectionFeatBonusMultiplier: 1 | 2;
  readonly backedTraitReducer: number;
  readonly effectiveReducerApplied: number;
  readonly reducerFloorHit: boolean;
  readonly effectiveSlotLevel: number;
  readonly effectiveDcSpellLevel: number;
  readonly effectiveCastingTime: BaseCastingTime;
  readonly violations: readonly MetamagicViolation[];
}

/**
 * Normalizes metamagic identifiers such as "empower", "feat:empower_spell", or "Empower Spell"
 * into canonical lowercase key format matching `METAMAGIC_ADJUSTMENTS`.
 */
export function normalizeMetamagicKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^feat:/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");

  if (cleaned in METAMAGIC_ADJUSTMENTS) {
    return cleaned;
  }
  const withSpell = `${cleaned} spell`;
  if (withSpell in METAMAGIC_ADJUSTMENTS) {
    return withSpell;
  }
  if (cleaned === "rime" || cleaned === "rimed") {
    return "rime spell";
  }
  if (cleaned === "solid shadows" || cleaned === "solid shadow") {
    return "solid shadows";
  }
  return cleaned;
}

/**
 * Looks up the canonical PF1e slot-level adjustment for a metamagic feat.
 */
export function getMetamagicAdjustment(
  metamagic: string,
  overrides?: Readonly<Record<string, number>>,
): number {
  const key = normalizeMetamagicKey(metamagic);
  if (overrides) {
    for (const [ok, ov] of Object.entries(overrides)) {
      if (normalizeMetamagicKey(ok) === key) {
        return ov;
      }
    }
  }
  return METAMAGIC_ADJUSTMENTS[key] ?? 1;
}

/**
 * Shared canonical PF1e Metamagic Rod name matcher (Master Spec v2.5 L4.3).
 *
 * Supports both `"Metamagic Rod"` and compendium `"Rod of <Metamagic>"` forms plus silent-`e`
 * stems (`maximize` -> `maximize|maximized|maximizing`, `rime` -> `rime|rimed|riming`,
 * `intensified` -> `intensify|intensified|intensifying`), with strict word boundaries so
 * unrelated words like `"Primeval"` NEVER match `"rime"`.
 */
export function matchesMetamagicRodName(rodName: string, metamagicKey: string): boolean {
  const lower = String(rodName ?? "").trim().toLowerCase();
  if (!lower || !/\brod\b/.test(lower)) return false;

  const normKey = normalizeMetamagicKey(metamagicKey);
  if (!normKey) return false;
  const stem = normKey.replace(/\s+spell$/, "").trim();
  if (!stem) return false;

  const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const variants = new Set<string>([stem]);

  // Handle multi-word keys (e.g., "solid shadows") directly, plus single-word inflection stems
  if (!stem.includes(" ")) {
    if (stem.endsWith("ied")) {
      const root = stem.slice(0, -3);
      variants.add(`${root}y`);
      variants.add(`${root}ying`);
    } else if (stem.endsWith("ing")) {
      const root = stem.slice(0, -3);
      variants.add(root);
      variants.add(`${root}e`);
      variants.add(`${root}ed`);
    } else if (stem.endsWith("ed")) {
      const root = stem.slice(0, -2);
      variants.add(root);
      variants.add(`${root}e`);
      variants.add(`${root}ing`);
    } else if (stem.endsWith("e")) {
      const root = stem.slice(0, -1);
      variants.add(`${root}ed`);
      variants.add(`${root}ing`);
    } else {
      variants.add(`${stem}ed`);
      variants.add(`${stem}ing`);
    }
  }

  const pattern = new RegExp(`\\b(?:${Array.from(variants).map(escaped).join("|")})\\b`, "i");
  if (!pattern.test(lower)) return false;

  // Require explicit "metamagic" OR "rod of ..." / "<metamagic> rod" phrasing
  if (lower.includes("metamagic")) return true;
  if (/\brod\s+of\b/.test(lower)) return true;
  const adjRodPattern = new RegExp(
    `\\b(?:${Array.from(variants).map(escaped).join("|")})(?:\\s+spell)?\\s+rod\\b`,
    "i",
  );
  return adjRodPattern.test(lower);
}

/**
 * Classifies an inventory item name as a PF1e Metamagic Rod using the single canonical matcher.
 */
export function classifyMetamagicRodItem(rodName: string): {
  readonly isRod: boolean;
  readonly metamagicKey: string | null;
  readonly tier: MetamagicRodTier;
} {
  const lower = String(rodName ?? "").trim().toLowerCase();
  if (!lower || !/\brod\b/.test(lower)) {
    return { isRod: false, metamagicKey: null, tier: "normal" };
  }
  let tier: MetamagicRodTier = "normal";
  if (/\blesser\b/.test(lower)) tier = "lesser";
  else if (/\bgreater\b/.test(lower)) tier = "greater";

  // Match longer keys first so "solid shadows" / "greater" never collide with shorter stems
  const keys = Object.keys(METAMAGIC_ADJUSTMENTS)
    .filter((k) => k !== "rimed spell")
    .sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (matchesMetamagicRodName(rodName, key)) {
      return { isRod: true, metamagicKey: key, tier };
    }
  }
  return { isRod: false, metamagicKey: null, tier };
}

/**
 * Checks whether an actor satisfies the Spell Perfection feat prerequisites (APG p. 169-170):
 * Spellcraft >= 15 ranks AND at least 3 distinct metamagic feats.
 */
export function checkSpellPerfectionPrerequisites(input: {
  readonly spellcraftRanks: number;
  readonly ownedMetamagicFeats: readonly string[];
}): { readonly eligible: boolean; readonly reasons: readonly string[] } {
  const distinctOwned = new Set(
    input.ownedMetamagicFeats
      .map(normalizeMetamagicKey)
      .filter((k) => k.length > 0 && k !== "spell perfection"),
  );
  const reasons: string[] = [];
  if (input.spellcraftRanks < 15) {
    reasons.push(
      `Spell Perfection requires Spellcraft 15 ranks (has ${input.spellcraftRanks}; APG p. 170).`,
    );
  }
  if (distinctOwned.size < 3) {
    reasons.push(
      `Spell Perfection requires at least 3 metamagic feats (has ${distinctOwned.size}; APG p. 170; A_METAMAGIC_01).`,
    );
  }
  return { eligible: reasons.length === 0, reasons };
}

/**
 * Resolves effective spell slot level, reducer floor, duplicate checks, Spell Perfection,
 * Metamagic Rod backing, DC level, and spontaneous casting time.
 */
export function resolveMetamagic(input: MetamagicResolutionInput): MetamagicResolutionResult {
  const baseLevel = Math.max(0, Math.trunc(input.baseSpellLevel));
  const maxCastable = Math.min(9, Math.max(0, Math.trunc(input.maxCastableSpellLevel ?? 9)));
  const violations: MetamagicViolation[] = [];

  const ownedFeats = new Set(
    input.ownedMetamagicFeats.map(normalizeMetamagicKey).filter((x) => x.length > 0),
  );
  const ownedRods = input.ownedRods ?? [];

  // 1. Duplicate metamagic check (CRB p. 113; A_METAMAGIC_01)
  const normalizedApplied: string[] = [];
  const seenApplied = new Set<string>();
  for (const raw of input.appliedMetamagic) {
    const key = normalizeMetamagicKey(raw);
    if (!key) continue;
    if (seenApplied.has(key)) {
      violations.push({
        code: "DUPLICATE_METAMAGIC",
        axiomId: "A_METAMAGIC_01",
        message: `Cannot apply the same metamagic feat ("${key}") more than once to "${input.spellName}" (CRB p. 113).`,
      });
    } else {
      seenApplied.add(key);
      normalizedApplied.push(key);
    }
  }

  // 1b. SLAs and Alchemist Extracts are barred from standard metamagic feats and rods (L4.2)
  if (input.isSpellLike && (normalizedApplied.length > 0 || Boolean(input.requestedRod))) {
    violations.push({
      code: "SLA_METAMAGIC_FORBIDDEN",
      axiomId: "A_METAMAGIC_01",
      message: `Spell-like ability "${input.spellName}" cannot use standard metamagic feats or metamagic rods (AbilityTypes.lean:163).`,
    });
  }
  if (input.isAlchemyExtract && (normalizedApplied.length > 0 || Boolean(input.requestedRod))) {
    violations.push({
      code: "EXTRACT_METAMAGIC_FORBIDDEN",
      axiomId: "A_METAMAGIC_01",
      message: `Alchemist extract "${input.spellName}" cannot use standard metamagic feats or metamagic rods (InheritedRules.lean:210).`,
    });
  }

  // 2. Heighten Spell validation
  let heightenDelta = 0;
  if (seenApplied.has("heighten spell")) {
    const target = input.heightenTargetLevel;
    if (target === undefined || target <= baseLevel || target > 9) {
      violations.push({
        code: "INVALID_HEIGHTEN_LEVEL",
        axiomId: "A_METAMAGIC_01",
        message: `Heighten Spell target level (${target ?? "unset"}) must be strictly greater than base level ${baseLevel} and <= 9.`,
      });
    } else {
      heightenDelta = target - baseLevel;
    }
  }

  const adjFor = (key: string): number =>
    key === "heighten spell" ? heightenDelta : getMetamagicAdjustment(key, input.adjustmentOverrides);

  // 3. Explicit rod validation & rod matching (CRB p. 536: max 1 rod per spell; A_METAMAGIC_04)
  let rodUsed: OwnedMetamagicRod | null = null;
  let rodCoveredMetamagic: string | null = null;
  let rodAdjustmentSaved = 0;

  const findQualifyingRod = (
    mmKey: string,
  ): {
    readonly rod: OwnedMetamagicRod | null;
    readonly failureCode:
      | "UNBACKED_ROD"
      | "ROD_LEVEL_CAP_EXCEEDED"
      | "ROD_CHARGES_EXHAUSTED"
      | null;
  } => {
    const matching = ownedRods.filter((r) => normalizeMetamagicKey(r.metamagic) === mmKey);
    if (matching.length === 0) {
      return { rod: null, failureCode: "UNBACKED_ROD" };
    }
    const levelOk = matching.filter((r) => baseLevel <= ROD_MAX_SPELL_LEVEL[r.tier]);
    if (levelOk.length === 0) {
      return { rod: null, failureCode: "ROD_LEVEL_CAP_EXCEEDED" };
    }
    const charged = levelOk.filter((r) => (r.chargesRemaining ?? 3) >= 1);
    if (charged.length === 0) {
      return { rod: null, failureCode: "ROD_CHARGES_EXHAUSTED" };
    }
    // Prefer lowest tier rod that qualifies (lesser before normal before greater).
    charged.sort((a, b) => ROD_MAX_SPELL_LEVEL[a.tier] - ROD_MAX_SPELL_LEVEL[b.tier]);
    return { rod: charged[0] ?? null, failureCode: null };
  };

  if (input.requestedRod) {
    const reqKey = normalizeMetamagicKey(input.requestedRod);
    // Match against owned rods by metamagic key or rod name substring.
    const matchedByName = ownedRods.filter(
      (r) =>
        normalizeMetamagicKey(r.metamagic) === reqKey ||
        r.name.trim().toLowerCase().includes(input.requestedRod!.trim().toLowerCase()),
    );
    if (matchedByName.length === 0) {
      violations.push({
        code: "UNBACKED_ROD",
        axiomId: "A_METAMAGIC_04",
        message: `Claimed Metamagic Rod "${input.requestedRod}" is not owned (Trap_128 / A_METAMAGIC_04).`,
      });
    } else {
      const levelEligible = matchedByName.filter((r) => baseLevel <= ROD_MAX_SPELL_LEVEL[r.tier]);
      if (levelEligible.length === 0) {
        violations.push({
          code: "ROD_LEVEL_CAP_EXCEEDED",
          axiomId: "A_METAMAGIC_04",
          message: `Metamagic Rod "${input.requestedRod}" cannot modify level-${baseLevel} spell "${input.spellName}".`,
        });
      } else {
        const charged = levelEligible.filter((r) => (r.chargesRemaining ?? 3) >= 1);
        if (charged.length === 0) {
          violations.push({
            code: "ROD_CHARGES_EXHAUSTED",
            axiomId: "A_METAMAGIC_04",
            message: `Metamagic Rod "${input.requestedRod}" has 0 daily charges remaining.`,
          });
        } else {
          const candidateRod = charged[0] ?? null;
          if (candidateRod) {
            const rodMm = normalizeMetamagicKey(candidateRod.metamagic);
            if (seenApplied.has(rodMm)) {
              rodUsed = candidateRod;
              rodCoveredMetamagic = rodMm;
              rodAdjustmentSaved = adjFor(rodMm);
            } else {
              // F2 / L4.3-A: NEVER consume or return rodUsed when the rod's metamagic is not applied!
              violations.push({
                code: "UNUSED_METAMAGIC_ROD",
                axiomId: "A_METAMAGIC_04",
                message: `Metamagic Rod "${candidateRod.name}" (${rodMm}) was requested without applying "${rodMm}" to "${input.spellName}".`,
              });
            }
          }
        }
      }
    }
  }

  // Verify every applied metamagic is backed by either an owned feat or <= 1 Metamagic Rod.
  let rodsNeeded = rodCoveredMetamagic !== null ? 1 : 0;
  for (const mmKey of normalizedApplied) {
    if (mmKey === rodCoveredMetamagic) {
      continue;
    }
    if (ownedFeats.has(mmKey)) {
      continue;
    }
    const rodLookup = findQualifyingRod(mmKey);
    if (rodLookup.rod) {
      rodsNeeded += 1;
      if (rodsNeeded === 1) {
        rodUsed = rodLookup.rod;
        rodCoveredMetamagic = mmKey;
        rodAdjustmentSaved = adjFor(mmKey);
      }
    } else if (rodLookup.failureCode === "ROD_LEVEL_CAP_EXCEEDED") {
      violations.push({
        code: "ROD_LEVEL_CAP_EXCEEDED",
        axiomId: "A_METAMAGIC_04",
        message: `Owned Metamagic Rod for "${mmKey}" does not cover level-${baseLevel} spell "${input.spellName}".`,
      });
    } else if (rodLookup.failureCode === "ROD_CHARGES_EXHAUSTED") {
      violations.push({
        code: "ROD_CHARGES_EXHAUSTED",
        axiomId: "A_METAMAGIC_04",
        message: `Owned Metamagic Rod for "${mmKey}" has no remaining charges.`,
      });
    } else {
      violations.push({
        code: "UNOWNED_METAMAGIC",
        axiomId: "A_METAMAGIC_02",
        message: `Metamagic "${mmKey}" on "${input.spellName}" requires owning the feat or a qualifying Metamagic Rod.`,
      });
    }
  }

  const explicitRodsAttempted =
    input.rodsAttemptedCount !== undefined && Number.isFinite(input.rodsAttemptedCount)
      ? Math.max(0, Math.trunc(input.rodsAttemptedCount))
      : 0;
  const effectiveRodsAttempted = Math.max(rodsNeeded, explicitRodsAttempted);

  if (effectiveRodsAttempted > 1) {
    violations.push({
      code: "MULTIPLE_RODS_FORBIDDEN",
      axiomId: "A_METAMAGIC_04",
      message: `Cannot apply ${effectiveRodsAttempted} Metamagic Rods to "${input.spellName}" (CRB p. 536: max 1 rod per spell).`,
    });
  }

  // 4. Spell Perfection gate (APG p. 169-170; Trap_104)
  let spellPerfectionActive = false;
  let spellPerfectionFreeFeat: string | null = null;
  let spellPerfectionAdjustmentSaved = 0;

  if (input.spellPerfection) {
    const sp = input.spellPerfection;
    const prereqCheck = checkSpellPerfectionPrerequisites({
      spellcraftRanks: sp.spellcraftRanks,
      ownedMetamagicFeats: sp.ownedMetamagicFeats,
    });
    if (!prereqCheck.eligible) {
      for (const reason of prereqCheck.reasons) {
        violations.push({
          code: "SPELL_PERFECTION_PREREQS_UNMET",
          axiomId: "A_METAMAGIC_01",
          message: reason,
        });
      }
    } else if (sp.spellName.trim().toLowerCase() !== input.spellName.trim().toLowerCase()) {
      violations.push({
        code: "SPELL_PERFECTION_WRONG_SPELL",
        axiomId: "A_METAMAGIC_01",
        message: `Spell Perfection is bound to "${sp.spellName}", not "${input.spellName}".`,
      });
    } else {
      spellPerfectionActive = true;
      // Pick one owned, non-rod metamagic feat to apply for free (highest adjustment if unspecified).
      const candidates = normalizedApplied.filter(
        (k) => k !== rodCoveredMetamagic && ownedFeats.has(k) && k !== "heighten spell",
      );
      if (sp.freeMetamagicFeat) {
        const reqFree = normalizeMetamagicKey(sp.freeMetamagicFeat);
        if (candidates.includes(reqFree)) {
          spellPerfectionFreeFeat = reqFree;
          spellPerfectionAdjustmentSaved = adjFor(reqFree);
        }
      } else if (candidates.length > 0) {
        let bestFeat = candidates[0]!;
        let bestAdj = adjFor(bestFeat);
        for (const cand of candidates.slice(1)) {
          const a = adjFor(cand);
          if (a > bestAdj) {
            bestAdj = a;
            bestFeat = cand;
          }
        }
        spellPerfectionFreeFeat = bestFeat;
        spellPerfectionAdjustmentSaved = bestAdj;
      }
    }
  }

  // 5. Reducers & strict floor (never below baseSpellLevel; Paizo FAQ; A_METAMAGIC_03)
  let backedTraitReducer = 0;
  if (input.hasMagicalLineage) {
    backedTraitReducer += 1;
  }
  if (input.hasWayangSpellhunter) {
    if (baseLevel <= 3) {
      backedTraitReducer += 1;
    } else {
      violations.push({
        code: "WAYANG_LEVEL_CAP_EXCEEDED",
        axiomId: "A_METAMAGIC_03",
        message: `Wayang Spellhunter applies only to spells of 3rd level or lower (got level ${baseLevel}).`,
      });
    }
  }
  const maxBackedReducer = backedTraitReducer + Math.max(0, Math.trunc(input.extraBackedReducer ?? 0));

  let effectiveReducerApplied = maxBackedReducer;
  if (input.claimedReducer !== undefined) {
    const claimed = Math.max(0, Math.trunc(input.claimedReducer));
    if (claimed > maxBackedReducer) {
      violations.push({
        code: "UNBACKED_REDUCER",
        axiomId: "A_METAMAGIC_03",
        message: `Claimed metamagic reducer (${claimed}) exceeds backed reducers (${maxBackedReducer}).`,
      });
    }
    effectiveReducerApplied = Math.min(claimed, maxBackedReducer);
  }

  const rawMetamagicAdjustment = normalizedApplied.reduce((sum, k) => sum + adjFor(k), 0);
  // Paizo RAW / FAQ: Heighten Spell raises the spell's actual level to `heightenFloor`, which
  // reducers CANNOT lower; reducers apply strictly to non-Heighten metamagic adjustments.
  const heightenFloor = baseLevel + heightenDelta;
  const nonHeightenRaw = rawMetamagicAdjustment - heightenDelta;
  const nonHeightenRodSaved = rodCoveredMetamagic === "heighten spell" ? 0 : rodAdjustmentSaved;
  const netNonHeightenBeforeFloor =
    nonHeightenRaw -
    nonHeightenRodSaved -
    spellPerfectionAdjustmentSaved -
    effectiveReducerApplied;

  // Paizo FAQ: Reducers can NEVER reduce effective slot level below original spell level (or Heighten floor)!
  const reducerFloorHit =
    normalizedApplied.length > 0 && netNonHeightenBeforeFloor < 0;
  const effectiveSlotLevel = Math.max(heightenFloor, heightenFloor + netNonHeightenBeforeFloor);

  // 6. Slot level cap (<= min(9, maxCastable)) & Spell Perfection 9th-level pre-reduction ceiling (APG p. 170)
  if (spellPerfectionActive && spellPerfectionAdjustmentSaved > 0) {
    const prePerfectionLevel =
      heightenFloor + Math.max(0, nonHeightenRaw - nonHeightenRodSaved - effectiveReducerApplied);
    if (prePerfectionLevel > 9) {
      violations.push({
        code: "SPELL_PERFECTION_EXCEEDS_9TH",
        axiomId: "A_METAMAGIC_01",
        message: `Spell Perfection on "${input.spellName}" cannot apply free metamagic when total modified level before reduction (${prePerfectionLevel}) exceeds 9th level (APG p. 170).`,
      });
    }
  }

  if (effectiveSlotLevel > 9 || effectiveSlotLevel > maxCastable) {
    violations.push({
      code: "EXCEEDS_MAX_SLOT_LEVEL",
      axiomId: "A_METAMAGIC_01",
      message: `Effective metamagic slot level (${effectiveSlotLevel}) for "${input.spellName}" exceeds maximum castable slot (${maxCastable}).`,
    });
  }

  if (
    input.castingAbilityScore !== undefined &&
    input.castingAbilityScore < 10 + effectiveSlotLevel
  ) {
    violations.push({
      code: "CASTING_ABILITY_TOO_LOW",
      axiomId: "A_METAMAGIC_02",
      message: `Casting "${input.spellName}" in a level-${effectiveSlotLevel} slot requires casting ability >= ${10 + effectiveSlotLevel} (has ${input.castingAbilityScore}).`,
    });
  }

  // 7. Spontaneous casting time & Quicken Spell legality (CRB pp. 113, 128; RuleOverride.lean:151-154)
  // PF1e CRB p. 128 Special: spontaneous casters CAN apply Quicken Spell to spells with casting time
  // <= 1 full-round action (overriding spontaneous full-round conversion to swift), whereas spells
  // with casting time > 1 full-round action ("longer") CANNOT be quickened by any caster.
  const baseTime: BaseCastingTime = input.baseCastingTime ?? "standard";
  let effectiveCastingTime: BaseCastingTime = baseTime;
  const hasQuicken = seenApplied.has("quicken spell");
  const hasNonQuicken = normalizedApplied.some((k) => k !== "quicken spell");

  if (hasQuicken) {
    // CRB p. 128 & p. 536: a spontaneous full-round spell modified by any non-Quicken
    // metamagic feat has casting time > 1 full round and CANNOT be quickened even via a Rod of Quicken.
    const spontaneousExceedsFullRound =
      Boolean(input.isSpontaneousCaster)
      && baseTime === "full-round"
      && hasNonQuicken
      && !input.spontaneousCastingTimeExempt;
    if (baseTime === "longer" || spontaneousExceedsFullRound) {
      violations.push({
        code: "LONG_CAST_QUICKEN_FORBIDDEN",
        axiomId: "A_METAMAGIC_01",
        message: `Cannot apply Quicken Spell to "${input.spellName}" with a casting time longer than 1 full round (CRB p. 128).`,
      });
    } else {
      effectiveCastingTime = "swift";
    }
  } else if (
    input.isSpontaneousCaster &&
    hasNonQuicken &&
    !input.spontaneousCastingTimeExempt
  ) {
    if (baseTime === "standard") {
      effectiveCastingTime = "full-round";
    } else if (baseTime === "full-round") {
      effectiveCastingTime = "longer";
    }
  }

  // 8. Save DC spell level (CRB pp. 113, 126: only Heighten Spell raises effective DC spell level,
  // and Heighten Spell's effective DC level cannot exceed the actual cast slot level when reducers apply).
  const effectiveDcSpellLevel = Math.min(effectiveSlotLevel, baseLevel + heightenDelta);

  return {
    legal: violations.length === 0,
    spellName: input.spellName,
    baseSpellLevel: baseLevel,
    rawMetamagicAdjustment,
    rodCoveredMetamagic,
    rodUsed,
    rodAdjustmentSaved,
    spellPerfectionActive,
    spellPerfectionFreeFeat,
    spellPerfectionAdjustmentSaved,
    perfectionFeatBonusMultiplier: spellPerfectionActive ? 2 : 1,
    backedTraitReducer,
    effectiveReducerApplied,
    reducerFloorHit,
    effectiveSlotLevel,
    effectiveDcSpellLevel,
    effectiveCastingTime,
    violations,
  };
}

/**
 * OO facade over the pure PF1e Metamagic resolver.
 */
export class MetamagicResolver {
  static readonly ADJUSTMENTS = METAMAGIC_ADJUSTMENTS;
  static readonly ROD_MAX_SPELL_LEVEL = ROD_MAX_SPELL_LEVEL;
  static normalizeKey = normalizeMetamagicKey;
  static getAdjustment = getMetamagicAdjustment;
  static checkSpellPerfectionPrerequisites = checkSpellPerfectionPrerequisites;
  static resolve = resolveMetamagic;

  resolve(input: MetamagicResolutionInput): MetamagicResolutionResult {
    return resolveMetamagic(input);
  }
}
