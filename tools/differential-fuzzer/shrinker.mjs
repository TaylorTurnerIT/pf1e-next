/**
 * Failure classification, fingerprinting, automatic delta-debugging shrinker,
 * and Vitest regression snippet generator for the PF1e-Next differential fuzzer.
 *
 * Provenance rule: every emitted report and snippet carries
 * `original_book_verified: false`.
 */

export const CLASSIFICATION = Object.freeze({
  MATCH: "MATCH",
  REAL_DIVERGENCE: "REAL_DIVERGENCE",
  UNIMPLEMENTED_GAP: "UNIMPLEMENTED_GAP",
  HYDRATION_GAP: "HYDRATION_GAP",
});

/**
 * Build a deterministic root-cause fingerprint so thousands of failures collapse
 * into distinct bugs.
 *
 * @param {object} record - Oracle NDJSON record.
 * @param {object} mismatch - Single mismatch descriptor.
 * @param {"pure_ts" | "foundry_v14"} [tier="pure_ts"] - Evaluation tier.
 * @returns {string} Canonical fingerprint string.
 */
export function fingerprintMismatch(record, mismatch, tier = "pure_ts") {
  const family = String(record?.family ?? "unknown");
  const subfamily = String(record?.subfamily ?? "unknown");
  const field = String(mismatch?.field ?? "unknown");
  const trigger = String(mismatch?.triggeringRuleOrItem ?? "general")
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, "_")
    .slice(0, 64);
  return `${family}::${subfamily}::${tier}::${field}::${trigger}`;
}

/**
 * Compute a deterministic structural complexity score for a fuzz case.
 * Lower score means a smaller, more minimal counterexample.
 *
 * @param {object} record - Oracle NDJSON record.
 * @returns {number} Non-negative complexity metric.
 */
export function measureCaseComplexity(record) {
  const inp = record?.input ?? {};
  let score = 0;
  const listFields = [
    "feats",
    "traits",
    "alternateRacialTraits",
    "archetypes",
    "items",
    "metamagicClaims",
    "bonuses",
    "activeBuffs",
    "drEntries",
    "weaponMaterials",
    "weaponEnchantments",
    "energyResist",
    "energyImmune",
    "energyVulnerable",
    "concealmentSources",
    "attackerFeats",
    "metamagicFeats",
    "initialItems",
    "initialBuffs",
    "steps",
    "activeConditions",
  ];
  for (const key of listFields) {
    if (Array.isArray(inp[key])) score += inp[key].length;
  }
  const mapFields = ["gearAbilityBonuses", "inherentBonuses", "levelUpBumps", "pinnedFeatLevels"];
  for (const key of mapFields) {
    if (inp[key] && typeof inp[key] === "object") {
      score += Object.keys(inp[key]).length;
    }
  }
  return score;
}

/**
 * Clone a plain JSON-compatible object safely.
 *
 * @template T
 * @param {T} value - Input value.
 * @returns {T} Deep clone.
 */
function cloneRecord(value) {
  return structuredClone(value);
}

/**
 * Run binary delta-debugging (`ddmin`) over an array field inside `candidate.input`,
 * keeping only reductions where `pred(nextCandidate)` remains `true`.
 *
 * @param {object} record - Current best record.
 * @param {(candidate: object) => object} applySlice - Produce new candidate from kept elements.
 * @param {unknown[]} items - Original array elements.
 * @param {(candidate: object) => boolean} matchesTarget - Predicate confirming exact bug reproduction.
 * @param {{ remaining: number, iterations: number }} budget - Mutable shrink step budget.
 * @returns {object} Reduced record.
 */
function ddminArray(record, applySlice, items, matchesTarget, budget) {
  if (!Array.isArray(items) || items.length === 0 || budget.remaining <= 0) {
    return record;
  }
  let current = [...items];
  let bestRecord = record;
  let granularity = 2;

  while (current.length > 0 && budget.remaining > 0) {
    let reduced = false;
    const chunkSize = Math.max(1, Math.ceil(current.length / granularity));
    for (let start = 0; start < current.length && budget.remaining > 0; start += chunkSize) {
      const next = [...current.slice(0, start), ...current.slice(start + chunkSize)];
      budget.remaining -= 1;
      budget.iterations += 1;
      const cand = applySlice(next);
      if (matchesTarget(cand)) {
        current = next;
        bestRecord = cand;
        reduced = true;
        granularity = Math.max(2, granularity - 1);
        break;
      }
    }
    if (!reduced) {
      if (granularity >= current.length) break;
      granularity = Math.min(current.length, granularity * 2);
    }
  }
  return bestRecord;
}

/**
 * Return safe, oracle-preserving removable array descriptors for a record.
 * Only elements that cannot invalidate the static `expected` oracle value are
 * offered unless the caller sets `allowExpectedChangingShrink: true` (used in
 * custom unit tests or when `recomputeOracle` is supplied).
 *
 * @param {object} record - Oracle NDJSON record.
 * @param {object} options - Shrink descriptor options.
 * @returns {Array<{ key: string, items: unknown[], apply: (base: object, next: unknown[]) => object }>} Shrinkable slots.
 */
function getShrinkableSlots(record, options = {}) {
  const inp = record?.input ?? {};
  const allowBroad = Boolean(options.allowBroadShrink);
  const slots = [];

  const pushArraySlot = (key, transform) => {
    const arr = inp[key];
    if (!Array.isArray(arr) || arr.length === 0) return;
    slots.push({
      key,
      items: arr,
      apply: (base, next) => {
        const cloned = cloneRecord(base);
        cloned.input[key] = next;
        if (transform) transform(cloned, next);
        return cloned;
      },
    });
  };

  switch (record.family) {
    case "legality":
      pushArraySlot("items");
      pushArraySlot("traits");
      pushArraySlot("alternateRacialTraits");
      pushArraySlot("archetypes");
      pushArraySlot("metamagicClaims");
      pushArraySlot("feats", (cloned, nextFeats) => {
        if (!(cloned.input.pinnedFeatLevels && typeof cloned.input.pinnedFeatLevels === "object")) {
          return;
        }

        const keep = new Set(nextFeats.map((f) => String(f).toLowerCase()));
        const nextPinned = {};
        for (const [k, v] of Object.entries(cloned.input.pinnedFeatLevels)) {
          if (keep.has(k.toLowerCase())) nextPinned[k] = v;
        }
        cloned.input.pinnedFeatLevels = nextPinned;
      });

      break;
    case "derived_sheet":
      if (allowBroad) {
        pushArraySlot("bonuses");
        pushArraySlot("activeBuffs");
        pushArraySlot("items");
        pushArraySlot("traits");
        pushArraySlot("alternateRacialTraits");
      }
      else {
      // Only offer entries that match irrelevant targets or zero values, OR let the
      // caller verify exact fingerprint match against a live oracle recomputer.
        const violField = String(options.violatedField ?? "");
        if (Array.isArray(inp.bonuses) && inp.bonuses.length > 0) {
          const removable = inp.bonuses
            .map((b, idx) => ({ b, idx }))
            .filter(({ b }) => {
              if (violField.includes("ac") || violField.includes("cmd") || violField.includes("touch") || violField.includes("flat")) {
                return b.target !== "ac" && b.target !== "cmd" && b.target !== "dex" && b.target !== "str";
              }
              if (violField.includes("fort")) return b.target !== "fort" && b.target !== "con";
              if (violField.includes("ref")) return b.target !== "ref" && b.target !== "dex";
              if (violField.includes("will")) return b.target !== "will" && b.target !== "wis" && b.target !== "cha";
              return false;
            });
          if (removable.length > 0) {
            const removableSet = new Set(removable.map((r) => r.idx));
            const pinned = inp.bonuses.filter((_, i) => !removableSet.has(i));
            slots.push({
              key: "bonuses(unrelated)",
              items: removable.map((r) => r.b),
              apply: (base, next) => {
                const cloned = cloneRecord(base);
                cloned.input.bonuses = [...pinned, ...next];
                return cloned;
              },
            });
          }
        }
        if (Array.isArray(inp.activeBuffs) && inp.activeBuffs.length > 0 && !violField.includes("amf")) {
          const removable = inp.activeBuffs
            .map((b, idx) => ({ b, idx }))
            .filter(({ b }) => {
              if (violField.includes("ac") || violField.includes("cmd") || violField.includes("touch") || violField.includes("flat")) {
                return b.target !== "ac" && b.target !== "cmd";
              }
              if (violField.includes("fort")) return b.target !== "fort";
              if (violField.includes("ref")) return b.target !== "ref";
              if (violField.includes("will")) return b.target !== "will";
              return false;
            });
          if (removable.length > 0) {
            const removableSet = new Set(removable.map((r) => r.idx));
            const pinned = inp.activeBuffs.filter((_, i) => !removableSet.has(i));
            slots.push({
              key: "activeBuffs(unrelated)",
              items: removable.map((r) => r.b),
              apply: (base, next) => {
                const cloned = cloneRecord(base);
                cloned.input.activeBuffs = [...pinned, ...next];
                return cloned;
              },
            });
          }
        }
        if (Array.isArray(inp.traits) && inp.traits.length > 0) {
          const pinned = inp.traits.filter((t) => {
            const low = String(t).toLowerCase();
            return low === "indomitable faith" || low === "fate's favored";
          });
          const removable = inp.traits.filter((t) => {
            const low = String(t).toLowerCase();
            return low !== "indomitable faith" && low !== "fate's favored";
          });
          if (removable.length > 0) {
            slots.push({
              key: "traits(unrelated)",
              items: removable,
              apply: (base, next) => {
                const cloned = cloneRecord(base);
                cloned.input.traits = [...pinned, ...next];
                return cloned;
              },
            });
          }
        }
      }
      break;
    case "combat_spell":
      if (allowBroad) {
        pushArraySlot("drEntries");
        pushArraySlot("weaponMaterials");
        pushArraySlot("weaponEnchantments");
        pushArraySlot("energyResist");
        pushArraySlot("energyImmune");
        pushArraySlot("energyVulnerable");
        pushArraySlot("concealmentSources");
        pushArraySlot("attackerFeats");
        pushArraySlot("metamagicFeats");
      }
      else {
        const dmgType = String(inp.damageType ?? "").toLowerCase();
        if (Array.isArray(inp.energyResist) && inp.energyResist.length > 0) {
          const pinned = inp.energyResist.filter(([k]) => String(k).toLowerCase() === dmgType);
          const removable = inp.energyResist.filter(([k]) => String(k).toLowerCase() !== dmgType);
          if (removable.length > 0) {
            slots.push({
              key: "energyResist(unrelated)",
              items: removable,
              apply: (base, next) => {
                const cloned = cloneRecord(base);
                cloned.input.energyResist = [...pinned, ...next];
                return cloned;
              },
            });
          }
        }
        if (Array.isArray(inp.energyImmune) && inp.energyImmune.length > 0) {
          const pinned = inp.energyImmune.filter((k) => String(k).toLowerCase() === dmgType);
          const removable = inp.energyImmune.filter((k) => String(k).toLowerCase() !== dmgType);
          if (removable.length > 0) {
            slots.push({
              key: "energyImmune(unrelated)",
              items: removable,
              apply: (base, next) => {
                const cloned = cloneRecord(base);
                cloned.input.energyImmune = [...pinned, ...next];
                return cloned;
              },
            });
          }
        }
        if (Array.isArray(inp.energyVulnerable) && inp.energyVulnerable.length > 0) {
          const pinned = inp.energyVulnerable.filter((k) => String(k).toLowerCase() === dmgType);
          const removable = inp.energyVulnerable.filter((k) => String(k).toLowerCase() !== dmgType);
          if (removable.length > 0) {
            slots.push({
              key: "energyVulnerable(unrelated)",
              items: removable,
              apply: (base, next) => {
                const cloned = cloneRecord(base);
                cloned.input.energyVulnerable = [...pinned, ...next];
                return cloned;
              },
            });
          }
        }
        if (Array.isArray(inp.weaponEnchantments) && inp.weaponEnchantments.length > 0) {
          pushArraySlot("weaponEnchantments");
        }
        if (Array.isArray(inp.drEntries) && inp.drEntries.length > 1) {
          pushArraySlot("drEntries");
        }
        if (Array.isArray(inp.attackerFeats) && inp.attackerFeats.length > 0) {
          pushArraySlot("attackerFeats");
        }
      }
      break;
    case "stateful_mutation":
      if (allowBroad) {
        pushArraySlot("steps");
        pushArraySlot("initialItems");
        pushArraySlot("initialBuffs");
      }
      else if (Array.isArray(inp.steps) && inp.steps.length > 0) {
      // Safe no-op step removal preserves exact final snapshot semantics.
        const removableIndices = [];
        for (let i = 0; i < inp.steps.length; i += 1) {
          const st = inp.steps[i];
          const nextSt = inp.steps[i + 1];
          if (st?.op === "undo_last" || nextSt?.op === "undo_last") continue;
          if (st?.op === "tick_bleed" && Number(record?.expected?.finalState?.bleed ?? 0) === 0) {
            removableIndices.push(i);
          }
        }
        if (removableIndices.length > 0) {
          const removeSet = new Set(removableIndices);
          const keepItems = inp.steps.filter((_, i) => !removeSet.has(i));
          const cand = cloneRecord(record);
          cand.input.steps = keepItems;
          slots.push({
            key: "steps(noop)",
            items: removableIndices.map((idx) => inp.steps[idx]),
            apply: (base, next) => {
              const cloned = cloneRecord(base);
              cloned.input.steps = [...keepItems, ...next];
              return cloned;
            },
          });
        }
      }
      break;
    case "concentration_psychic":
      if (allowBroad) {
        pushArraySlot("activeConditions");
      }
      break;
    case "crit_and_immune":
      if (allowBroad) {
        pushArraySlot("weaponMaterials");
      }
      break;
    case "polymorph_size_ladder":
    case "kineticist_burn_overflow":
      break;
  // No default
  }

  return slots;
}

/**
 * Delta-debug shrink a failing oracle record while verifying the exact same
 * failure fingerprint reproduces on every accepted reduction.
 *
 * @param {object} record - Failing oracle record.
 * @param {(candidate: object) => object} evaluateFn - Evaluator returning `{ status, mismatches }`.
 * @param {object} [options] - Shrink configuration.
 * @param {string} [options.targetFingerprint] - Fingerprint that must keep triggering.
 * @param {"pure_ts" | "foundry_v14"} [options.tier="pure_ts"] - Evaluation tier for fingerprinting.
 * @param {number} [options.maxShrink=40] - Maximum evaluator re-executions.
 * @param {boolean} [options.allowBroadShrink=false] - Allow shrinking fields that affect `expected` (when caller supplies a recomputed oracle or synthetic test predicate).
 * @param {(candidate: object) => object} [options.recomputeOracle] - Optional synchronous oracle recomputer for exact broad shrinking.
 * @returns {{ minimalRecord: object, minimalResult: object, originalComplexity: number, minimalComplexity: number, shrinkIterations: number, reduced: boolean }} Shrink outcome.
 */
export function shrinkCase(record, evaluateFn, options = {}) {
  const tier = options.tier ?? "pure_ts";
  const maxShrink = Math.max(0, Math.floor(options.maxShrink ?? 40));
  const originalComplexity = measureCaseComplexity(record);
  const initialEval = evaluateFn(record);

  if (initialEval?.status !== CLASSIFICATION.REAL_DIVERGENCE || !Array.isArray(initialEval.mismatches) || initialEval.mismatches.length === 0) {
    return {
      minimalRecord: cloneRecord(record),
      minimalResult: initialEval,
      originalComplexity,
      minimalComplexity: originalComplexity,
      shrinkIterations: 0,
      reduced: false,
    };
  }

  const targetMismatch = initialEval.mismatches[0];
  const targetFingerprint = options.targetFingerprint ?? fingerprintMismatch(record, targetMismatch, tier);
  const recomputeOracle = typeof options.recomputeOracle === "function" ? options.recomputeOracle : null;
  const allowBroadShrink = Boolean(options.allowBroadShrink || recomputeOracle);

  const budget = { remaining: maxShrink, iterations: 0 };
  let bestRecord = cloneRecord(record);
  let bestResult = initialEval;

  const matchesTarget = (candidate) => {
    const withOracle = recomputeOracle ? recomputeOracle(candidate) : candidate;
    const res = evaluateFn(withOracle);
    if (res?.status !== CLASSIFICATION.REAL_DIVERGENCE || !Array.isArray(res.mismatches)) {
      return false;
    }
    const hit = res.mismatches.some((m) => fingerprintMismatch(withOracle, m, tier) === targetFingerprint);
    if (hit) {
      bestResult = res;
      return true;
    }
    return false;
  };

  const slots = getShrinkableSlots(bestRecord, {
    allowBroadShrink,
    violatedField: targetMismatch.field,
  });

  for (const slot of slots) {
    if (budget.remaining <= 0) break;
    const currentItems = Array.isArray(bestRecord.input?.[slot.key])
      ? bestRecord.input[slot.key]
      : slot.items;
    const reduced = ddminArray(
      bestRecord,
      (nextSlice) => slot.apply(bestRecord, nextSlice),
      currentItems,
      matchesTarget,
      budget,
    );
    bestRecord = reduced;
  }

  const minimalComplexity = measureCaseComplexity(bestRecord);
  return {
    minimalRecord: recomputeOracle ? recomputeOracle(bestRecord) : bestRecord,
    minimalResult: bestResult,
    originalComplexity,
    minimalComplexity,
    shrinkIterations: budget.iterations,
    reduced: minimalComplexity < originalComplexity,
  };
}

/**
 * Generate a ready-to-paste Vitest regression test snippet for a unique real divergence.
 *
 * @param {object} minimalRecord - Shrunk counterexample record.
 * @param {object} mismatch - Triggering mismatch descriptor.
 * @param {string} fingerprint - Canonical root-cause fingerprint.
 * @returns {string} TypeScript Vitest snippet.
 */
export function generateVitestSnippet(minimalRecord, mismatch, fingerprint) {
  const safeTitle = String(fingerprint).replaceAll("`", "'");
  const payload = JSON.stringify(minimalRecord, null, 2)
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
  return [
    `it("regression: ${safeTitle}", async () => {`,
    "  // original_book_verified: false",
    "  const record =",
    `${payload};`,
    "  const result = evaluateCasePureTs(record, globalThis.pf1eNext);",
    '  expect(result.status).toBe("MATCH");',
    `  // Previous failure on ${mismatch.field}: expected ${JSON.stringify(mismatch.expected)}, actual ${JSON.stringify(mismatch.actual)}`,
    "});",
  ].join("\n");
}
