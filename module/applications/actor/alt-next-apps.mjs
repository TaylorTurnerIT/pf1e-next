/**
 * PF1e-Next Interactive ApplicationV2 Windows launched from the Alt Sheet:
 *  - `AltInspectorAppPF`: Role-Aware Build Inspector & Stacking/Errata Audit
 *  - `AltBuilderAppPF`: 5-Step Guided Character Builder & Archetype Diff Swapper
 *  - `AltMetamagicAppPF`: Opt-In Spellbook Metamagic Drawer
 *
 * Hardened against every Round-1 audit defect:
 * - Per-actor unique window IDs (`pf1alt-{app}-{actorId}`)
 * - Exact TypeScript contract alignment with `build-inspector.ts`, `character-builder.ts`,
 *   and `metamagic-drawer.ts` (including unwrapping `.state`, exact snake_case BenchpressingMetric
 *   keys, `tn <-> N` alignment mapping, real spellbook casting stats, and real BonusLedger)
 * - Focus-safe debounced feat search and abortable `_onRender` listeners
 * - Honest persistence and zero unescaped HTML construction
 */

import * as PF1CONST from "../../const.mjs";
import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";
import {
  HP_ADJUST_DAMAGE_TYPES,
  formatTrackedHpAuditCard,
  previewTrackedHpAdjustment,
} from "../../combat-next/hp-adjustment.ts";
import { extractActorDefenses } from "../../combat-next/target-defense-adapter.ts";
import {
  ACTIVE_STANCES_FLAG_KEY,
  STANCE_SUBOPTIONS_FLAG_KEY,
  buildPipelineBundleFromActor,
} from "./alt-tactical-bridge.mjs";
import {
  METAMAGIC_ADJUSTMENTS,
  classifyMetamagicRodItem,
  normalizeMetamagicKey,
} from "../../engine/metamagic-resolver.ts";
import { classifySpellProfile } from "./alt-spell-bridge.mjs";
import {
  ensureDefaultCompiledRuleIndex,
  getDefaultCompiledRuleIndex,
  hasDefaultCompiledRuleIndex,
} from "../../rules/compiled-index.ts";
import {
  normalizePrestigeClassId,
} from "../../rules/prestige-and-fractional.ts";
import {
  computeBuilderFeatSpotlight,
} from "../../ux-next/apps/feat-spotlight.ts";
import {
  rollbackLastArchetypeApplication,
} from "../../ux-next/apps/actor-archetype-service.ts";
import {
  applyBuilderCommitToLiveActor,
  rollbackLastBuilderCommit,
} from "../../ux-next/apps/actor-builder-commit-service.ts";
import { resolveBuilderContentItem } from "../../ux-next/apps/content-resolver.ts";
import {
  BUILD_INSPECTOR_TEMPLATE,
  createBuildInspectorState,
  inferBuildInspectorRole,
  openBuildInspector,
  prepareBuildInspectorContext,
  setBuildInspectorRole,
  setBuildInspectorStackingPage,
  setBuildInspectorTab,
  toggleBuildInspectorSection,
} from "../../ux-next/apps/build-inspector.ts";
import {
  CHARACTER_BUILDER_TEMPLATE,
  allocateSkillRanks,
  createCharacterBuilderState,
  finalizeBuilderToActorSpec,
  nextBuilderStep,
  pickFeat,
  prepareCharacterBuilderContext,
  prevBuilderStep,
  resolveChoiceSet,
  selectClass,
  selectRace,
  setAbilityScores,
  setBuilderStep,
  setCharacterIdentity,
  setDrawbackCount,
  setFavoredPrestigeClass,
  setFeatBrowserFilter,
  setPrestigeCastingTarget,
  setPrestigeClassLevel,
  setPrestigiousSpellcasterCount,
  setRulesetVariant,
  setUseFractionalBaseBonuses,
  toggleAlternateRacialTrait,
  toggleArchetype,
  toggleBuilderSpell,
  toggleCharacterTrait,
  unpickFeat,
} from "../../ux-next/apps/character-builder.ts";
import {
  METAMAGIC_DRAWER_TEMPLATE,
  applyMetamagicRod,
  applyMetamagicToggle,
  clearMetamagicOverlay,
  createMetamagicDrawerState,
  prepareMetamagicDrawerContext,
  recallSpellWithPearlOfPower,
  setHeightenTargetLevel,
} from "../../ux-next/apps/metamagic-drawer.ts";
import {
  ILLUSION_BELIEF_STATES,
} from "../../combat-next/figment-manager.ts";
import {
  DISBELIEF_TRACKER_TEMPLATE,
  createDisbeliefTrackerState,
  dispatchDisbeliefTrackerAction,
  openDisbeliefTracker,
  prepareDisbeliefTrackerContext,
} from "../../ux-next/apps/disbelief-tracker.ts";
import { paginateItems } from "../../ux-next/formatters.ts";
import {
  projectFigmentOpacityByUser,
  registerPrivateFigmentPlaceable,
  syncCanvasFigmentOpacities,
} from "../../ux-next/canvas/foundry-figment-bridge.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function sanitizeWindowKey(actor) {
  return String(actor?.uuid ?? actor?.id ?? "actor").replaceAll(/[^a-zA-Z0-9_-]/g, "_");
}

function escapeHtmlBasic(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function persistDocumentField(actor, doc, path, value) {
  if (doc && typeof doc.update === "function") {
    await doc.update({ [path]: value });
    return true;
  }
  if (actor && doc?.id && typeof actor.updateEmbeddedDocuments === "function") {
    await actor.updateEmbeddedDocuments("Item", [{ _id: doc.id, [path]: value }]);
    return true;
  }
  return false;
}

const PF1_TO_BUILDER_ALIGNMENT = Object.freeze({
  lg: "LG",
  ng: "NG",
  cg: "CG",
  ln: "LN",
  tn: "N",
  n: "N",
  cn: "CN",
  le: "LE",
  ne: "NE",
  ce: "CE",
});

const BUILDER_TO_PF1_ALIGNMENT = Object.freeze({
  LG: "lg",
  NG: "ng",
  CG: "cg",
  LN: "ln",
  N: "tn",
  CN: "cn",
  LE: "le",
  NE: "ne",
  CE: "ce",
});

function normalizeBuilderClassTag(rawTag) {
  const trimmed = String(rawTag ?? "").trim().toLowerCase();
  if (!trimmed) return "";
  return trimmed.replaceAll(/[^a-z0-9_]+/g, "_").replaceAll(/^_+|_+$/g, "");
}

function getSlotEntryForLevel(spellsTable, lvl) {
  if (!spellsTable || typeof spellsTable !== "object") return null;
  return spellsTable[String(lvl)] ?? spellsTable[`spell${lvl}`] ?? null;
}

function getSlotEntryMax(slotEntry) {
  if (!slotEntry || typeof slotEntry !== "object") return 0;
  for (const raw of [slotEntry.max, slotEntry.slots?.max, slotEntry.casts?.max, slotEntry.base]) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function collectSpellbookProfiles(actor) {
  const sys = actor?.system ?? {};
  const rawSpellcastingItems = actor?.itemTypes?.spellcasting
    ?? Array.from(actor?.items ?? []).filter((i) => i?.type === "spellcasting");
  const result = Array.from(rawSpellcastingItems, (profile) => {
    const hasLevels = Boolean(profile.system?.levels && typeof profile.system.levels === "object");
    return {
      id: String(profile.id ?? ""),
      identifier: String(profile.system?.identifier ?? profile.system?.tag ?? profile.id ?? ""),
      sourceType: "item",
      slotRootKey: hasLevels ? "levels" : "spells",
      doc: profile,
      ability: String(profile.system?.ability ?? "int"),
      spontaneous: Boolean(
        profile.system?.spontaneous
        || profile.system?.type === "spontaneous"
        || profile.system?.spellPreparationMode === "spontaneous",
      ),
      spells: hasLevels ? profile.system.levels : (profile.system?.spells ?? {}),
    };
  });

  const rawBooks = sys.attributes?.spells?.spellbooks;
  if (rawBooks && typeof rawBooks === "object") {
    for (const [key, book] of Object.entries(rawBooks)) {
      if (!book || typeof book !== "object" || book.inUse === false) continue;
      if (result.some((p) => p.identifier === key || p.id === key)) continue;
      result.push({
        id: key,
        identifier: key,
        sourceType: "actorBook",
        slotRootKey: "spells",
        doc: null,
        ability: String(book.ability ?? "int"),
        spontaneous: Boolean(book.spontaneous || book.spellPreparationMode === "spontaneous"),
        spells: book.spells ?? {},
      });
    }
  }

  return result;
}

function getProfileMaxSlotLevel(spellsTable) {
  if (!spellsTable || typeof spellsTable !== "object") return 0;
  let maxLvl = 0;
  for (let lvl = 1; lvl <= 9; lvl += 1) {
    const slotEntry = getSlotEntryForLevel(spellsTable, lvl);
    if (getSlotEntryMax(slotEntry) > 0) {
      maxLvl = Math.max(maxLvl, lvl);
    }
  }
  return maxLvl;
}

function normalizeSpellSchoolToken(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return "";
  const map = {
    abj: "abj", abjuration: "abj",
    con: "con", conjuration: "con",
    div: "div", divination: "div",
    enc: "enc", enchantment: "enc",
    evo: "evo", evocation: "evo",
    ill: "ill", illusion: "ill",
    nec: "nec", necromancy: "nec",
    trs: "trs", transmutation: "trs",
    uni: "uni", universal: "uni",
  };
  return map[s] ?? s.slice(0, 3);
}

function isExtractSpellbookProfile(profile, actor) {
  const sys = profile?.doc?.system ?? {};
  const mode = String(sys.spellPreparationMode ?? sys.type ?? "").trim().toLowerCase();
  if (mode === "formulae" || mode === "extracts" || sys.isAlchemical === true) return true;
  const cls = String(sys.class ?? profile?.identifier ?? profile?.id ?? "").trim().toLowerCase();
  const name = String(profile?.doc?.name ?? "").trim().toLowerCase();
  if (/\b(?:alchemist|investigator|extract|formula)\b/.test(cls) || /\b(?:alchemist|investigator|extract|formula)\b/.test(name)) {
    return true;
  }
  // If the actor's ONLY casting class is Alchemist/Investigator and the profile is unnamed "primary", exclude extracts (Paizo FAQ 2013)
  if (!cls || cls === "primary") {
    const classItems = Array.from(actor?.items ?? []).filter((i) => i?.type === "class");
    if (
      classItems.length > 0
      && classItems.every((c) => {
        const t = String(c.system?.tag ?? c.name ?? "").trim().toLowerCase();
        return t === "alchemist" || t === "investigator";
      })
    ) {
      return true;
    }
  }
  return false;
}

function extractSpellFocusSchoolBonusMap(actorFeats) {
  const bonusBySchool = new Map();
  for (const feat of actorFeats) {
    const name = String(feat.name ?? "");
    const isGreater = /\bgreater\s+spell\s+focus\b/i.test(name);
    const isBase = !isGreater && /\bspell\s+focus\b/i.test(name);
    if (!isBase && !isGreater) continue;
    const pf1Flags = feat.flags?.["pf1-next"] ?? {};
    const rawSchool
      = pf1Flags.choices?.spellSchool
        ?? pf1Flags.choiceValue
        ?? name.match(/\(([^)]+)\)/)?.[1]
        ?? "";
    const schoolCode = normalizeSpellSchoolToken(rawSchool);
    if (!schoolCode) continue;
    bonusBySchool.set(schoolCode, (bonusBySchool.get(schoolCode) ?? 0) + 1);
  }
  return bonusBySchool;
}

function computeBestPeakSpellDc(actor) {
  const sys = actor?.system ?? {};
  const castingProfiles = collectSpellbookProfiles(actor).filter((p) => !isExtractSpellbookProfile(p, actor));
  if (castingProfiles.length === 0) return null;
  const allSpells = Array.from(actor?.itemTypes?.spell ?? []);
  const actorFeats = Array.from(actor?.items ?? []).filter((i) => i?.type === "feat" && !i.system?.disabled);
  const focusBonusBySchool = extractSpellFocusSchoolBonusMap(actorFeats);

  let peakDc = null;
  for (const profile of castingProfiles) {
    const ablMod = Number(sys.abilities?.[profile.ability]?.mod ?? 0);
    if (!Number.isFinite(ablMod)) continue;
    const matchingSpells = allSpells.filter((sp) => {
      const sb = String(sp.system?.profile ?? sp.system?.spellbook ?? "");
      return !sb || sb === profile.identifier || sb === profile.id;
    });
    for (const sp of matchingSpells) {
      const spLvl = Number(sp.system?.level ?? 0);
      if (!Number.isFinite(spLvl) || spLvl <= 0) continue;
      const schoolCode = normalizeSpellSchoolToken(sp.system?.school);
      const schoolFocus = schoolCode ? (focusBonusBySchool.get(schoolCode) ?? 0) : 0;
      const dc = 10 + spLvl + ablMod + schoolFocus;
      peakDc = peakDc === null ? dc : Math.max(peakDc, dc);
    }
    const highestSlot = getProfileMaxSlotLevel(profile.spells);
    if (highestSlot > 0) {
      // Unassigned spell slots have no school, so only base DC applies unless a matching-school spell was found above
      const baseSlotDc = 10 + highestSlot + ablMod;
      peakDc = peakDc === null ? baseSlotDc : Math.max(peakDc, baseSlotDc);
    }
  }
  return peakDc;
}

/* -------------------------------------------------------------------------- */
/*  1. Role-Aware Build Inspector Window                                      */
/* -------------------------------------------------------------------------- */

export class AltInspectorAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #uiState;

  constructor(actor, options = {}) {
    const uniqueId = `pf1alt-build-inspector-${sanitizeWindowKey(actor)}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.actor = actor;

    const activeFlags = actor?.getFlag?.("pf1-next", ACTIVE_STANCES_FLAG_KEY);
    const subFlags = actor?.getFlag?.("pf1-next", STANCE_SUBOPTIONS_FLAG_KEY) ?? {};
    const activeStances = new Set(Array.isArray(activeFlags) ? activeFlags : []);
    const { preparedActor } = buildPipelineBundleFromActor(actor, activeStances, {}, subFlags);

    // Pass genuine PreparedActorState (NOT a plain classes map!) to inferBuildInspectorRole
    const initialRole = options.role ?? inferBuildInspectorRole(preparedActor);
    this.#uiState = openBuildInspector(
      setBuildInspectorRole(createBuildInspectorState(), initialRole),
      "click",
    );
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1n-app", "is-shell-managed", "pf1-next-drawer-window", "pf1-next-build-inspector-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Build Inspector",
      resizable: true,
    },
    position: {
      width: 880,
      height: "auto",
    },
    actions: {
      selectInspectorRole: AltInspectorAppPF.#onSelectRole,
      switchInspectorTab: AltInspectorAppPF.#onSwitchTab,
      setInspectorStackingPage: AltInspectorAppPF.#onSetStackingPage,
      toggleInspectorSection: AltInspectorAppPF.#onToggleSection,
      closeBuildInspector: AltInspectorAppPF.#onClose,
    },
  };

  static PARTS = {
    body: {
      template: BUILD_INSPECTOR_TEMPLATE,
    },
  };

  get title() {
    return `Build Inspector — ${this.actor?.name ?? "Character"}`;
  }

  async _prepareContext() {
    const actor = this.actor;
    const sys = actor?.system ?? {};
    const activeFlags = actor?.getFlag?.("pf1-next", ACTIVE_STANCES_FLAG_KEY);
    const subFlags = actor?.getFlag?.("pf1-next", STANCE_SUBOPTIONS_FLAG_KEY) ?? {};
    const activeStances = new Set(Array.isArray(activeFlags) ? activeFlags : []);
    const { preparedActor, bonusLedger, unifiedStrikes } = buildPipelineBundleFromActor(actor, activeStances, {}, subFlags);

    // Select highest-bonus non-maneuver strike for attack_bonus benchmark
    const combatStrikes = unifiedStrikes.filter((s) => s.category !== "maneuver");
    let bestStrike = null;
    let bestAttackBonus = -Infinity;
    for (const strike of combatStrikes) {
      const atk = Number(strike.attacks?.[0]?.bonus ?? -Infinity);
      if (atk > bestAttackBonus) {
        bestAttackBonus = atk;
        bestStrike = strike;
      }
    }
    const finiteStat = (raw) => {
      if (raw === null || raw === undefined || raw === "") return;
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    };
    const babNum = finiteStat(sys.attributes?.bab?.total);
    const strModNum = finiteStat(sys.abilities?.str?.mod);
    const dexModNum = finiteStat(sys.abilities?.dex?.mod);
    const fallbackAttack
      = babNum === undefined
        ? undefined
        : babNum + Math.max(strModNum ?? 0, dexModNum ?? 0);
    const attackBonus = Number.isFinite(bestAttackBonus) ? bestAttackBonus : fallbackAttack;
    const isNpcActor = String(actor?.type ?? "").toLowerCase() === "npc";
    const rawDetailLevel = finiteStat(sys.details?.level?.value);
    const rawCrTotal = finiteStat(sys.details?.cr?.total ?? sys.details?.cr?.base);
    const rawLevelSource = isNpcActor && rawCrTotal !== undefined && rawCrTotal >= 1
      ? rawCrTotal
      : (rawDetailLevel ?? rawCrTotal ?? 1);
    const actorLevel = Math.max(1, Math.min(20, Math.round(rawLevelSource)));
    const actorItems = Array.from(actor?.items ?? []);
    const activeItems = actorItems.filter((i) => i && i.system?.disabled !== true);
    const actorClasses = actorItems
      .filter((i) => i?.type === "class")
      .map((c) => String(c.system?.tag ?? c.name ?? "").toLowerCase());
    const hasVivisectionist = activeItems.some((i) => /\bvivisectionist\b/i.test(String(i.name ?? "")));
    const hasBombFeature = !hasVivisectionist && activeItems.some((i) =>
      (i.type === "feat" || i.type === "attack" || i.type === "weapon")
      && /\bbombs?\b/i.test(String(i.name ?? "")),
    );
    const hasNonTouchPrimaryWeapon = Boolean(
      bestStrike
      && bestStrike.sourceType !== "unarmed"
      && bestStrike.isTouch !== true
      && !/\bbomb\b/i.test(String(bestStrike.name ?? "")),
    );
    const isAlchemistBomber = actorClasses.includes("alchemist")
      && hasBombFeature
      && !hasNonTouchPrimaryWeapon;
    const isTouchAttacker = Boolean(
      bestStrike?.isTouch
      || actorClasses.some((c) => c === "gunslinger" || c === "kineticist")
      || isAlchemistBomber,
    );

    // Compute live Expected Damage Value (EDV) against empirical CR Bestiary median AC / Touch AC
    const medianAcByCr = [14, 15, 15, 17, 18, 19, 20, 21, 23, 24, 25, 26, 28, 29, 30, 31, 32, 33, 34, 36];
    const medianTouchAcByCr = [12, 12, 12, 12, 12, 12, 13, 12, 13, 13, 13, 13, 12, 14, 13, 13, 14, 13, 14, 14];
    const targetAc = isTouchAttacker
      ? (medianTouchAcByCr[actorLevel - 1] ?? 13)
      : (medianAcByCr[actorLevel - 1] ?? 20);
    const avgDiceFormula = (formula) => {
      const cleaned = String(formula ?? "").replaceAll(/\s+/g, "");
      let sum = 0;
      const re = /([+-]?)(?:(\d*)d(\d+)|(\d+(?:\.\d+)?))/gi;
      let m;
      while ((m = re.exec(cleaned)) !== null) {
        if (!m[0]) break;
        const sign = m[1] === "-" ? -1 : 1;
        if (m[3]) {
          const cnt = m[2] ? Number(m[2]) : 1;
          const sides = Number(m[3]);
          if (Number.isFinite(cnt) && Number.isFinite(sides) && sides > 0) {
            sum += sign * cnt * ((sides + 1) / 2);
          }
        }
        else if (m[4]) {
          sum += sign * Number(m[4]);
        }
      }
      return sum;
    };
    let computedEdv = null;
    if (bestStrike && Array.isArray(bestStrike.attacks) && bestStrike.attacks.length > 0) {
      let baseAvg = 0;
      let extraNonCritAvg = 0;
      for (const part of bestStrike.damageParts ?? []) {
        const val = avgDiceFormula(part.formula);
        if (part.isPrecision || part.category === "precision" || part.category === "elemental") {
          extraNonCritAvg += val;
        }
        else {
          baseAvg += val;
        }
      }
      if (baseAvg <= 0 && bestStrike.damageSummary) {
        baseAvg = Math.max(1, avgDiceFormula(bestStrike.damageSummary));
      }
      const critThreatMin = Math.max(15, Math.min(20, Number(bestStrike.critThreatMin ?? 20) || 20));
      const critMult = Math.max(2, Number(bestStrike.critMultiplier ?? 2) || 2);
      const confirmBonus = Number(bestStrike.critConfirmBonus ?? 0) || 0;
      const threatProb = (21 - critThreatMin) / 20;
      let totalEdv = 0;
      for (const chip of bestStrike.attacks) {
        const atk = Number(chip?.bonus ?? attackBonus);
        const hitFaces = Math.max(1, Math.min(19, 21 - Math.round(targetAc - atk)));
        const hitProb = hitFaces / 20;
        const confirmFaces = Math.max(1, Math.min(19, 21 - Math.round(targetAc - (atk + confirmBonus))));
        const confirmProb = confirmFaces / 20;
        const critProb = Math.min(hitProb, threatProb) * confirmProb;
        totalEdv += hitProb * (baseAvg + extraNonCritAvg) + critProb * (critMult - 1) * baseAvg;
      }
      computedEdv = Math.round(totalEdv * 10) / 10;
    }

    // Extract active concealment / Mirror Image / Displacement miss chance percentage
    let missChancePct = Number(actor?.getFlag?.("pf1-next", "missChancePct") ?? 0) || 0;
    const activeSources = [
      ...activeItems.filter((i) => i.type === "buff" && i.system?.active !== false),
      ...Array.from(actor?.effects ?? []).filter((e) => e && e.disabled !== true),
    ];
    for (const src of activeSources) {
      const label = String(src?.name ?? src?.label ?? "").toLowerCase();
      if (/\b(?:displacement|blink|greater\s+invisibility|invisibility)\b/.test(label)) {
        missChancePct = Math.max(missChancePct, 50);
      }
      else if (/\b(?:blur|mirror\s+image|entropic\s+shield)\b/.test(label)) {
        missChancePct = Math.max(missChancePct, 20);
      }
    }

    // Estimate sustainable peak combat rounds/day from limited combat resource pools (Rage/Performance/Bombs)
    let sustainablePeakRoundsPerDay;
    const flaggedPeak = Number(actor?.getFlag?.("pf1-next", "sustainablePeakRoundsPerDay"));
    if (Number.isFinite(flaggedPeak) && flaggedPeak >= 0) {
      sustainablePeakRoundsPerDay = Math.trunc(flaggedPeak);
    }
    else {
      const peakPoolItems = activeItems.filter((i) =>
        /\b(?:rage|bloodrage|bardic\s+performance|bombs?|smite\s+evil|judgment|bane|arcane\s+pool)\b/i.test(String(i.name ?? ""))
        && Number(i.system?.uses?.max ?? 0) > 0,
      );
      if (peakPoolItems.length > 0) {
        const poolCaps = peakPoolItems.map((i) => {
          const maxUses = Math.max(0, Math.trunc(Number(i.system?.uses?.max ?? 0)));
          const nameLower = String(i.name ?? "").toLowerCase();
          // Per-combat / 1-minute pools (Smite, Judgment, Arcane Pool) sustain ~4 rounds per use
          return /\b(?:smite|judgment|arcane\s+pool)\b/.test(nameLower) ? maxUses * 4 : maxUses;
        });
        sustainablePeakRoundsPerDay = Math.max(...poolCaps);
      }
    }

    const peakSpellDc = computeBestPeakSpellDc(actor);

    const inspectorStats = {};
    const acVal = finiteStat(sys.attributes?.ac?.normal?.total);
    const touchAcVal = finiteStat(sys.attributes?.ac?.touch?.total);
    const fortVal = finiteStat(sys.attributes?.savingThrows?.fort?.total);
    const refVal = finiteStat(sys.attributes?.savingThrows?.ref?.total);
    const willVal = finiteStat(sys.attributes?.savingThrows?.will?.total);
    const initVal = finiteStat(sys.attributes?.init?.total);
    const hpVal = finiteStat(sys.attributes?.hp?.max);
    if (acVal !== undefined) inspectorStats.ac = acVal;
    if (touchAcVal !== undefined) inspectorStats.touch_ac = touchAcVal;
    if (fortVal !== undefined) inspectorStats.fort = fortVal;
    if (refVal !== undefined) inspectorStats.ref = refVal;
    if (willVal !== undefined) inspectorStats.will = willVal;
    if (attackBonus !== undefined) inspectorStats.attack_bonus = attackBonus;
    if (computedEdv !== null && Number.isFinite(computedEdv)) inspectorStats.edv = computedEdv;
    if (initVal !== undefined) inspectorStats.initiative = initVal;
    if (hpVal !== undefined) inspectorStats.hp = hpVal;
    if (peakSpellDc !== null && Number.isFinite(peakSpellDc)) inspectorStats.spell_dc = peakSpellDc;

    // Exact snake_case `BenchpressingMetric` keys required by `benchpressing-advisor.ts`.
    // Spread into a mutable plain object because Foundry v14 `HandlebarsApplicationMixin` assigns `context.partId`.
    return {
      ...prepareBuildInspectorContext({
        name: String(actor?.name ?? "Character"),
        level: actorLevel,
        preparedActor,
        bonusLedger,
        ...(isTouchAttacker ? { isTouchAttacker: true } : {}),
        ...(missChancePct > 0 ? { missChancePct } : {}),
        ...(sustainablePeakRoundsPerDay === undefined ? {} : { sustainablePeakRoundsPerDay }),
        stats: inspectorStats,
        uiState: this.#uiState,
      }),
    };
  }

  static #onSelectRole(_event, target) {
    const role = target.dataset?.role;
    if (!role) return;
    this.#uiState = setBuildInspectorRole(this.#uiState, role);
    this.render({ force: false });
  }

  static #onSwitchTab(_event, target) {
    const tab = target.dataset?.tab;
    if (tab !== "benchmarks" && tab !== "stacking" && tab !== "bands") return;
    this.#uiState = setBuildInspectorTab(this.#uiState, tab);
    this.render({ force: false });
  }

  static #onSetStackingPage(_event, target) {
    const delta = Number(target.dataset?.delta ?? 0);
    if (!Number.isFinite(delta) || delta === 0) return;
    const current = Number(this.#uiState?.stackingPage ?? 1);
    this.#uiState = setBuildInspectorStackingPage(this.#uiState, Math.max(1, current + Math.trunc(delta)));
    this.render({ force: false });
  }

  static #onToggleSection(event, target) {
    const section = target.dataset?.section;
    if (section !== "stackingAudit" && section !== "tableBands") return;
    event.preventDefault();
    this.#uiState = toggleBuildInspectorSection(this.#uiState, section);
    // Keep tabbed `build-inspector.hbs` synchronized when toggling a section directly
    const targetTab = section === "stackingAudit" ? "stacking" : "bands";
    const isNowExpanded = section === "stackingAudit"
      ? Boolean(this.#uiState.stackingAuditExpanded)
      : Boolean(this.#uiState.tableBandsExpanded);
    this.#uiState = setBuildInspectorTab(this.#uiState, isNowExpanded ? targetTab : "benchmarks");
    this.render({ force: false });
  }

  static #onClose() {
    this.close();
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Guided Character Builder & Archetype Diff Swapper Window               */
/* -------------------------------------------------------------------------- */

const BUILDER_STEP_NUMBER_TO_ID = Object.freeze({
  1: "identity-race",
  2: "class-archetypes",
  3: "abilities-skills",
  4: "feats-choices",
  5: "spells-summary",
});

let _cachedSpellClassMap = null;
let _spellClassMapLoadPromise = null;
let _cachedFeatSummaryMap = null;
let _featSummaryMapLoadPromise = null;

function normalizeLookupSlug(name) {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
}

async function getLiveSpellClassMap() {
  if (_cachedSpellClassMap) return _cachedSpellClassMap;
  if (_spellClassMapLoadPromise) return _spellClassMapLoadPromise;
  const sysId = globalThis.game?.system?.id;
  const pack = sysId ? globalThis.game?.packs?.get?.(`${sysId}.spells`) : null;
  if (!pack || typeof pack.getIndex !== "function") return null;

  _spellClassMapLoadPromise = (async () => {
    try {
      const idx = await pack.getIndex({ fields: ["system.learnedAt.class"] });
      const map = {};
      for (const entry of idx ?? []) {
        const learned = entry?.system?.learnedAt?.class;
        if (!learned || typeof learned !== "object") continue;
        const normalized = {};
        for (const [clsKey, lvl] of Object.entries(learned)) {
          if (typeof lvl === "number" && Number.isFinite(lvl)) {
            normalized[String(clsKey).trim().toLowerCase()] = lvl;
          }
        }
        if (Object.keys(normalized).length === 0) continue;
        const rawName = String(entry?.name ?? "").trim().toLowerCase();
        if (rawName) map[rawName] = normalized;
        const slug = normalizeLookupSlug(rawName);
        if (slug) map[`spell:${slug}`] = normalized;
      }
      _cachedSpellClassMap = map;
      return map;
    }
    catch (err) {
      console.warn("PF1 | Character Builder could not index spell class lists:", err);
      return null;
    }
    finally {
      _spellClassMapLoadPromise = null;
    }
  })();

  return _spellClassMapLoadPromise;
}

async function getLiveFeatSummaryMap() {
  if (_cachedFeatSummaryMap) return _cachedFeatSummaryMap;
  if (_featSummaryMapLoadPromise) return _featSummaryMapLoadPromise;
  const sysId = globalThis.game?.system?.id;
  const pack = sysId ? globalThis.game?.packs?.get?.(`${sysId}.feats`) : null;
  if (!pack || typeof pack.getIndex !== "function") return null;

  _featSummaryMapLoadPromise = (async () => {
    try {
      const idx = await pack.getIndex({ fields: ["system.description.summary"] });
      const map = {};
      for (const entry of idx ?? []) {
        const rawSummary = String(entry?.system?.description?.summary ?? "").replaceAll(/<[^>]+>/g, "").trim();
        if (!rawSummary) continue;
        const slug = normalizeLookupSlug(entry?.name);
        if (slug) map[`feat:${slug}`] = rawSummary;
      }
      _cachedFeatSummaryMap = map;
      return map;
    }
    catch (err) {
      console.warn("PF1 | Character Builder could not index feat summaries:", err);
      return null;
    }
    finally {
      _featSummaryMapLoadPromise = null;
    }
  })();

  return _featSummaryMapLoadPromise;
}

export class AltBuilderAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #state;
  #initialBuilderState;
  #initialAbilityCaps;
  #renderAbort = null;
  #searchTimer = null;
  #pendingSearchFocus = null;
  #spellSearch = "";
  #spellSearchTimer = null;
  #pendingSpellSearchFocus = null;
  #spellLevelFilter = "all";
  #traitCategory = "all";
  #traitSearch = "";
  #traitSearchTimer = null;
  #pendingTraitSearchFocus = null;
  #subTabs = {
    step1: "core",
    step2: "archetypes",
    step3: "abilities",
    step4: "browse",
    step5: "guardrails",
  };

  #pages = {
    art: 1,
    trait: 1,
    arch: 1,
    diff: 1,
    prestige: 1,
    feat: 1,
    spell: 1,
    feature: 1,
  };

  #finalizing = false;

  constructor(actor, options = {}) {
    const uniqueId = `pf1alt-character-builder-${sanitizeWindowKey(actor)}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.actor = actor;
    const sys = actor?.system ?? {};
    const classItems = Array.from(actor?.items ?? []).filter((i) => i.type === "class");
    const classLevels = {};
    let primaryClassTag = "fighter";
    let primaryLevel = Math.max(1, Math.min(20, Number(sys.details?.level?.value ?? 1)));

    const prestigeLevelsFromActor = {};
    for (const cls of classItems) {
      const tag = normalizeBuilderClassTag(cls?.system?.tag || cls?.name || "");
      if (!tag) continue;
      const lvl = Math.max(1, Math.min(20, Number(cls?.system?.level ?? 1)));
      const pId = normalizePrestigeClassId(tag);
      if (pId && (cls?.system?.subType === "prestige" || cls?.flags?.["pf1-next"]?.isPrestige === true || !classLevels[tag])) {
        prestigeLevelsFromActor[pId] = Math.min(10, (prestigeLevelsFromActor[pId] ?? 0) + lvl);
      }
      else {
        classLevels[tag] = (classLevels[tag] ?? 0) + lvl;
      }
    }
    const classEntries = Object.entries(classLevels);
    if (classEntries.length > 0) {
      primaryClassTag = classEntries[0][0];
      primaryLevel = classEntries[0][1];
    }

    const rawAlign = String(sys.details?.alignment ?? "tn").toLowerCase();
    const alignment = PF1_TO_BUILDER_ALIGNMENT[rawAlign] ?? "N";

    const initialAbilities = {
      str: Number(sys.abilities?.str?.value ?? 10),
      dex: Number(sys.abilities?.dex?.value ?? 10),
      con: Number(sys.abilities?.con?.value ?? 10),
      int: Number(sys.abilities?.int?.value ?? 10),
      wis: Number(sys.abilities?.wis?.value ?? 10),
      cha: Number(sys.abilities?.cha?.value ?? 10),
    };
    this.#initialAbilityCaps = {
      str: Math.max(18, initialAbilities.str),
      dex: Math.max(18, initialAbilities.dex),
      con: Math.max(18, initialAbilities.con),
      int: Math.max(18, initialAbilities.int),
      wis: Math.max(18, initialAbilities.wis),
      cha: Math.max(18, initialAbilities.cha),
    };

    const savedPlan = actor?.getFlag?.("pf1-next", "buildPlan") ?? actor?.flags?.["pf1-next"]?.buildPlan ?? null;
    const savedClassLevels = savedPlan?.classLevels && typeof savedPlan.classLevels === "object"
      && Object.keys(savedPlan.classLevels).length > 0
      ? savedPlan.classLevels
      : null;
    const effectiveClassLevels = savedClassLevels ?? (classEntries.length > 0 ? classLevels : null);
    if (savedClassLevels) {
      const savedEntries = Object.entries(savedClassLevels);
      if (savedEntries.length > 0) {
        primaryClassTag = savedEntries[0][0];
        primaryLevel = Math.max(1, Math.min(20, Number(savedEntries[0][1] ?? 1)));
      }
    }

    // Align default rulesetVariant with pf1.rulesetVariant when savedPlan does not pin one
    let worldRuleset = "paizo_1pp";
    try {
      const configured = globalThis.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "rulesetVariant");
      if (configured === "paizo_1pp" || configured === "eitr_2021") {
        worldRuleset = configured;
      }
    }
    catch {
      worldRuleset = "paizo_1pp";
    }
    const rulesetVariant = savedPlan?.rulesetVariant ?? worldRuleset;

    // Restore abilityGenMode / baseAbilities / budget / levelIncreases and detect live ability divergence
    const builderWarnings = [];
    const savedBase = savedPlan?.baseAbilities && typeof savedPlan.baseAbilities === "object"
      ? savedPlan.baseAbilities
      : null;
    let effectiveBaseAbilities = initialAbilities;
    let effectiveAbilityGenMode = savedPlan?.abilityGenMode ?? (actor ? "imported" : "point-buy");
    const effectiveExClassPolicy = savedPlan?.exClassPolicy ?? (actor ? "allow-existing" : "strict");

    if (savedBase) {
      const savedLvlInc = savedPlan?.levelAbilityIncreases && typeof savedPlan.levelAbilityIncreases === "object"
        ? savedPlan.levelAbilityIncreases
        : {};
      const diverged = ["str", "dex", "con", "int", "wis", "cha"].some((ab) => {
        if (savedBase[ab] === undefined) return false;
        const expectedWithLevelInc = Number(savedBase[ab]) + Math.max(0, Math.floor(Number(savedLvlInc[ab] ?? 0) || 0));
        const expectedBaseOnly = Number(savedBase[ab]);
        const liveVal = Number(initialAbilities[ab]);
        return liveVal !== expectedWithLevelInc && liveVal !== expectedBaseOnly;
      });
      if (diverged) {
        effectiveBaseAbilities = initialAbilities;
        effectiveAbilityGenMode = "imported";
        const msg = "Actor base abilities changed outside the builder; loaded live scores in imported mode.";
        builderWarnings.push(msg);
        globalThis.ui?.notifications?.warn?.(msg);
      }
      else {
        effectiveBaseAbilities = {
          str: Number(savedBase.str ?? initialAbilities.str),
          dex: Number(savedBase.dex ?? initialAbilities.dex),
          con: Number(savedBase.con ?? initialAbilities.con),
          int: Number(savedBase.int ?? initialAbilities.int),
          wis: Number(savedBase.wis ?? initialAbilities.wis),
          cha: Number(savedBase.cha ?? initialAbilities.cha),
        };
      }
    }

    // Hydrate live actor items when `savedPlan` is absent so opening Builder on an existing PC never drops items!
    const allLiveItems = Array.from(actor?.items ?? []);
    const hydratedFeats = [];
    const hydratedArtIds = [];
    const hydratedTraitIds = [];
    const hydratedSkillRanks = {};
    const hydratedSpellIds = [];
    const hydratedChoices = {};
    let hydratedArchetypeIds = [];
    if (!savedPlan && actor) {
      const rawActorChoices = actor.getFlag?.("pf1-next", "choices") ?? actor.flags?.["pf1-next"]?.choices;
      if (rawActorChoices && typeof rawActorChoices === "object") {
        for (const [k, v] of Object.entries(rawActorChoices)) {
          if (typeof v === "string" && v.trim()) hydratedChoices[k] = v.trim();
        }
      }
      const rawActorArchs = actor.getFlag?.("pf1-next", "activeArchetypeIds") ?? actor.flags?.["pf1-next"]?.activeArchetypeIds;
      if (Array.isArray(rawActorArchs)) {
        hydratedArchetypeIds = rawActorArchs.map(String).filter(Boolean);
      }
      for (const item of allLiveItems) {
        if (!item) continue;
        const fl = item.flags?.["pf1-next"] ?? {};
        switch (item.type) {
          case "feat": {
            if (fl.archetypeManaged === true) break;
            const sub = String(item.system?.subType ?? "feat").toLowerCase();
            if (fl.traitKind === "alternate_racial_trait" || sub === "racial") {
              const artId = String(fl.sourceId ?? fl.compiledId ?? item.system?.tag ?? "").trim();
              if (artId) hydratedArtIds.push(artId);
              break;
            }
            if (fl.traitKind === "character_trait" || sub === "trait") {
              const trId = String(fl.sourceId ?? fl.compiledId ?? item.system?.tag ?? "").trim();
              if (trId) hydratedTraitIds.push(trId);
              break;
            }
            if (sub && sub !== "feat") break;
            const rawFid = String(fl.compiledId ?? item.system?.tag ?? item.name ?? "").trim();
            if (!rawFid) break;
            const pickId = typeof fl.pickId === "string" && fl.pickId.trim() ? fl.pickId.trim() : undefined;
            const choiceVal = typeof fl.choiceValue === "string" && fl.choiceValue.trim() ? fl.choiceValue.trim() : undefined;
            hydratedFeats.push({
              ...(pickId ? { pickId } : {}),
              featId: rawFid,
              name: String(item.name ?? rawFid),
              takenLevel: 1,
              ...(choiceVal ? { choiceValue: choiceVal } : {}),
            });
            break;
          }
          case "skill": {
            const rk = Math.floor(Number(item.system?.rank ?? 0));
            if (rk > 0) {
              const ident = String(item.system?.identifier ?? item.system?.tag ?? item.name ?? "")
                .trim()
                .toLowerCase()
                .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
                .replaceAll(/[^a-z0-9]+/g, "_")
                .replaceAll(/^_+|_+$/g, "");
              if (ident) hydratedSkillRanks[ident] = rk;
            }
            break;
          }
          case "spell": {
            const spId = String(fl.spellId ?? fl.compiledId ?? item.system?.tag ?? item.name ?? "").trim();
            if (spId) hydratedSpellIds.push(spId);
            break;
          }
          default:
            break;
        }
      }
      if (Object.keys(hydratedSkillRanks).length === 0 && sys.skills && typeof sys.skills === "object") {
        for (const [skKey, skObj] of Object.entries(sys.skills)) {
          if (!skObj || typeof skObj !== "object") continue;
          const normSk = skKey.replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
          const rk = Math.floor(Number(skObj.rank ?? 0));
          if (rk > 0) hydratedSkillRanks[normSk] = rk;
          if (skObj.subSkills && typeof skObj.subSkills === "object") {
            for (const [subKey, subObj] of Object.entries(skObj.subSkills)) {
              const subRk = Math.floor(Number(subObj?.rank ?? 0));
              if (subRk > 0) {
                hydratedSkillRanks[`${normSk}_${subKey.toLowerCase()}`] = subRk;
              }
            }
          }
        }
      }
    }

    const useFractionalBaseBonuses = Boolean(
      savedPlan?.useFractionalBaseBonuses ?? globalThis.pf1?.settings?.fractional ?? false,
    );

    const actorRaceItem = Array.from(actor?.items ?? []).find((i) => i?.type === "race") ?? null;
    const detectedRaceSlug = actorRaceItem
      ? String(actorRaceItem.system?.tag || actorRaceItem.name || "").trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, "_")
      : null;
    const effectiveRaceId = savedPlan?.raceId ?? (detectedRaceSlug || undefined);
    // Existing imported actors without a saved Builder plan already include their racial ability bonus in live scores;
    // pass `racialAbilityBonus: null` so Human +2 STR is never double-applied on Builder open!
    const effectiveRacialAbilityBonus = savedPlan?.racialAbilityBonus === undefined
      ? (actor && effectiveAbilityGenMode === "imported" ? null : undefined)
      : savedPlan.racialAbilityBonus;

    this.#state = createCharacterBuilderState({
      name: String(actor?.name ?? savedPlan?.name ?? "Adventurer"),
      rulesetVariant,
      abilityGenMode: effectiveAbilityGenMode,
      exClassPolicy: effectiveExClassPolicy,
      useFractionalBaseBonuses,
      ...(typeof savedPlan?.pointBuyBudget === "number" ? { pointBuyBudget: savedPlan.pointBuyBudget } : {}),
      ...(savedPlan?.levelAbilityIncreases && typeof savedPlan.levelAbilityIncreases === "object"
        ? { levelAbilityIncreases: savedPlan.levelAbilityIncreases }
        : {}),
      ...(effectiveRaceId ? { raceId: effectiveRaceId } : {}),
      ...(effectiveRacialAbilityBonus === undefined ? {} : { racialAbilityBonus: effectiveRacialAbilityBonus }),
      ...(Array.isArray(savedPlan?.selectedAlternateRacialTraitIds)
        ? { selectedAlternateRacialTraitIds: savedPlan.selectedAlternateRacialTraitIds }
        : (hydratedArtIds.length > 0 ? { selectedAlternateRacialTraitIds: hydratedArtIds } : {})),
      ...(Array.isArray(savedPlan?.selectedCharacterTraitIds)
        ? { selectedCharacterTraitIds: savedPlan.selectedCharacterTraitIds }
        : (hydratedTraitIds.length > 0 ? { selectedCharacterTraitIds: hydratedTraitIds } : {})),
      ...(typeof savedPlan?.drawbackCount === "number" ? { drawbackCount: savedPlan.drawbackCount } : {}),
      ...(savedPlan?.prestigeClassLevels && typeof savedPlan.prestigeClassLevels === "object"
        ? { prestigeClassLevels: savedPlan.prestigeClassLevels }
        : (Object.keys(prestigeLevelsFromActor).length > 0 ? { prestigeClassLevels: prestigeLevelsFromActor } : {})),
      ...(savedPlan?.prestigeCastingTargets && typeof savedPlan.prestigeCastingTargets === "object"
        ? { prestigeCastingTargets: savedPlan.prestigeCastingTargets }
        : {}),
      ...(typeof savedPlan?.favoredPrestigeClassId === "string" || savedPlan?.favoredPrestigeClassId === null
        ? { favoredPrestigeClassId: savedPlan.favoredPrestigeClassId }
        : {}),
      ...(typeof savedPlan?.prestigiousSpellcasterCount === "number"
        ? { prestigiousSpellcasterCount: savedPlan.prestigiousSpellcasterCount }
        : {}),
      ...(typeof savedPlan?.startingClassTag === "string" ? { startingClassTag: savedPlan.startingClassTag } : {}),
      ...(typeof savedPlan?.favoredClassTag === "string" || savedPlan?.favoredClassTag === null
        ? { favoredClassTag: savedPlan.favoredClassTag }
        : {}),
      ...(savedPlan?.favoredClassBonus ? { favoredClassBonus: savedPlan.favoredClassBonus } : {}),
      ...(typeof savedPlan?.useBackgroundSkills === "boolean"
        ? { useBackgroundSkills: savedPlan.useBackgroundSkills }
        : {}),
      ...(savedPlan?.roleOverride ? { roleOverride: savedPlan.roleOverride } : {}),
      primaryClassTag,
      ...(effectiveClassLevels ? { classLevels: effectiveClassLevels } : {}),
      level: primaryLevel,
      alignment,
      baseAbilities: effectiveBaseAbilities,
      ...(Array.isArray(savedPlan?.activeArchetypeIds)
        ? { activeArchetypeIds: savedPlan.activeArchetypeIds }
        : (hydratedArchetypeIds.length > 0 ? { activeArchetypeIds: hydratedArchetypeIds } : {})),
      ...(Array.isArray(savedPlan?.selectedFeats)
        ? { selectedFeats: savedPlan.selectedFeats }
        : (hydratedFeats.length > 0 ? { selectedFeats: hydratedFeats } : {})),
      ...(savedPlan?.choiceSelections && typeof savedPlan.choiceSelections === "object"
        ? { choiceSelections: savedPlan.choiceSelections }
        : (Object.keys(hydratedChoices).length > 0 ? { choiceSelections: hydratedChoices } : {})),
      ...(savedPlan?.skillRanks && typeof savedPlan.skillRanks === "object"
        ? { skillRanks: savedPlan.skillRanks }
        : (Object.keys(hydratedSkillRanks).length > 0 ? { skillRanks: hydratedSkillRanks } : {})),
      ...(Array.isArray(savedPlan?.selectedSpellIds)
        ? { selectedSpellIds: savedPlan.selectedSpellIds }
        : (hydratedSpellIds.length > 0 ? { selectedSpellIds: hydratedSpellIds } : {})),
      ...(builderWarnings.length > 0 ? { warnings: builderWarnings } : {}),
    });
    this.#initialBuilderState = this.#state;
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1n-app", "is-shell-managed", "pf1-next-builder-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Character Builder",
      resizable: true,
    },
    position: {
      width: 1_080,
      height: 760,
    },
    actions: {
      setBuilderStep: AltBuilderAppPF.#onSetStep,
      setBuilderSubTab: AltBuilderAppPF.#onSetSubTab,
      setBuilderPage: AltBuilderAppPF.#onSetPage,
      setBuilderTraitCategory: AltBuilderAppPF.#onSetTraitCategory,
      setBuilderSpellLevel: AltBuilderAppPF.#onSetSpellLevel,
      goToStep: AltBuilderAppPF.#onGoToStep,
      nextBuilderStep: AltBuilderAppPF.#onNextStep,
      prevBuilderStep: AltBuilderAppPF.#onPrevStep,
      setRulesetVariant: AltBuilderAppPF.#onSetRulesetVariant,
      selectRace: AltBuilderAppPF.#onSelectRace,
      selectRacialAbility: AltBuilderAppPF.#onSelectRacialAbility,
      toggleAlternateRacialTrait: AltBuilderAppPF.#onToggleAlternateRacialTrait,
      toggleCharacterTrait: AltBuilderAppPF.#onToggleCharacterTrait,
      setDrawbackCount: AltBuilderAppPF.#onSetDrawbackCount,
      toggleFractionalBaseBonuses: AltBuilderAppPF.#onToggleFractionalBaseBonuses,
      setPrestigeClassLevel: AltBuilderAppPF.#onSetPrestigeClassLevel,
      setPrestigeCastingTarget: AltBuilderAppPF.#onSetPrestigeCastingTarget,
      setFavoredPrestigeClass: AltBuilderAppPF.#onSetFavoredPrestigeClass,
      setPrestigiousSpellcasterCount: AltBuilderAppPF.#onSetPrestigiousSpellcasterCount,
      selectAlignment: AltBuilderAppPF.#onSelectAlignment,
      selectRole: AltBuilderAppPF.#onSelectRole,
      selectClass: AltBuilderAppPF.#onSelectClass,
      adjustClassLevel: AltBuilderAppPF.#onAdjustClassLevel,
      toggleArchetype: AltBuilderAppPF.#onToggleArchetype,
      undoLastArchetype: AltBuilderAppPF.#onUndoLastArchetype,
      undoLastBuilderCommit: AltBuilderAppPF.#onUndoLastBuilderCommit,
      setAbilityGenMode: AltBuilderAppPF.#onSetAbilityGenMode,
      setPointBuyBudget: AltBuilderAppPF.#onSetPointBuyBudget,
      adjustAbility: AltBuilderAppPF.#onAdjustAbility,
      adjustLevelAbilityIncrease: AltBuilderAppPF.#onAdjustLevelAbilityIncrease,
      adjustSkillRank: AltBuilderAppPF.#onAdjustSkillRank,
      filterFeatStatus: AltBuilderAppPF.#onFilterFeatStatus,
      pickFeat: AltBuilderAppPF.#onPickFeat,
      unpickFeat: AltBuilderAppPF.#onUnpickFeat,
      toggleSpell: AltBuilderAppPF.#onToggleSpell,
      finalizeBuilder: AltBuilderAppPF.#onFinalize,
      closeCharacterBuilder: AltBuilderAppPF.#onClose,
    },
  };

  static PARTS = {
    body: {
      template: CHARACTER_BUILDER_TEMPLATE,
    },
  };

  get title() {
    return `Character Builder — ${this.#state?.name ?? this.actor?.name ?? "Adventurer"}`;
  }

  #getCurrentClassLevel() {
    const tag = this.#state.primaryClassTag;
    return Math.max(1, Number(this.#state.classLevels?.[tag] ?? 1));
  }

  #getTotalCharacterLevel() {
    const baseLevels = Object.values(this.#state.classLevels ?? {});
    const prestigeLevels = Object.values(this.#state.prestigeClassLevels ?? {});
    const baseSum = baseLevels.reduce((acc, v) => acc + Math.max(0, Number(v) || 0), 0);
    const prestigeSum = prestigeLevels.reduce((acc, v) => acc + Math.max(0, Number(v) || 0), 0);
    return Math.max(1, baseSum + prestigeSum);
  }

  async _prepareContext() {
    if (!hasDefaultCompiledRuleIndex() && typeof fetch === "function" && typeof game !== "undefined" && game?.system?.id) {
      try {
        await ensureDefaultCompiledRuleIndex(`systems/${game.system.id}/next-overrides`);
      }
      catch (err) {
        console.warn("PF1 | Character Builder could not load compiled rule overlays:", err);
      }
    }
    const [spellClassMap, featSummaryMap] = await Promise.all([
      getLiveSpellClassMap(),
      getLiveFeatSummaryMap(),
    ]);
    const ctx = prepareCharacterBuilderContext(this.#state, undefined, {
      ...(spellClassMap ? { spellClassMap } : {}),
      ...(featSummaryMap ? { featSummaryMap } : {}),
      spellSearch: this.#spellSearch,
      spellLevelFilter: this.#spellLevelFilter,
      traitCategory: this.#traitCategory,
      traitSearch: this.#traitSearch,
      subTabs: this.#subTabs,
      pages: this.#pages,
    });
    const isOwner = this.actor?.isOwner !== false;
    const rawArchHistory = this.actor?.getFlag?.("pf1-next", "archetypeHistory")
      ?? this.actor?.flags?.["pf1-next"]?.archetypeHistory;
    const hasArchetypeUndo = isOwner && Array.isArray(rawArchHistory) && rawArchHistory.length > 0;
    const rawCommitBackup = this.actor?.getFlag?.("pf1-next", "lastBuilderCommitBackup")
      ?? this.actor?.flags?.["pf1-next"]?.lastBuilderCommitBackup;
    const hasBuilderCommitUndo = isOwner && Boolean(rawCommitBackup?.snapshotId);
    const featSpotlight = computeBuilderFeatSpotlight(
      this.actor,
      this.#state,
      getDefaultCompiledRuleIndex(),
      { baselineState: this.#initialBuilderState },
    );
    return {
      ...ctx,
      isOwner,
      hasArchetypeUndo,
      hasBuilderCommitUndo,
      featSpotlight,
      canFinalize: Boolean(ctx.canFinalize && isOwner && !this.#finalizing),
      finalizeLabel: this.actor ? "Save Build Plan" : "Create Character",
      finalizeHint: this.actor
        ? (isOwner
            ? "Commits identity, base abilities, race, classes, feats, ChoiceSets, skill ranks, spells, and archetypes with rollback safety."
            : "Read-only preview (only the GM or owner can save changes to this character).")
        : "",
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const { signal } = this.#renderAbort;

    const root = this.element;
    if (!root) return;

    // Update name in place on input so blur never triggers a full re-render that swallows a button click!
    const nameInput = root.querySelector('input[name="characterName"]');
    if (nameInput) {
      nameInput.addEventListener("input", (ev) => {
        this.#state = setCharacterIdentity(this.#state, { name: ev.currentTarget.value });
        const titleEl = root.closest?.(".application")?.querySelector?.(".window-title");
        if (titleEl) titleEl.textContent = this.title;
      }, { signal });
    }

    const searchInput = root.querySelector('input[name="featSearch"]');
    if (searchInput) {
      if (this.#pendingSearchFocus) {
        searchInput.focus();
        const pos = this.#pendingSearchFocus.pos;
        if (typeof searchInput.setSelectionRange === "function") {
          searchInput.setSelectionRange(pos, pos);
        }
        this.#pendingSearchFocus = null;
      }
      searchInput.addEventListener("input", (ev) => {
        const el = ev.currentTarget;
        const val = el.value;
        const pos = el.selectionStart ?? val.length;
        if (this.#searchTimer) clearTimeout(this.#searchTimer);
        this.#searchTimer = setTimeout(() => {
          this.#searchTimer = null;
          this.#pendingSearchFocus = { pos };
          this.#pages.feat = 1;
          this.#state = setFeatBrowserFilter(this.#state, { search: val });
          this.render({ force: false });
        }, 120);
      }, { signal });
    }

    const spellSearchInput = root.querySelector('input[name="spellSearch"]');
    if (spellSearchInput) {
      if (this.#pendingSpellSearchFocus) {
        spellSearchInput.focus();
        const pos = this.#pendingSpellSearchFocus.pos;
        if (typeof spellSearchInput.setSelectionRange === "function") {
          spellSearchInput.setSelectionRange(pos, pos);
        }
        this.#pendingSpellSearchFocus = null;
      }
      spellSearchInput.addEventListener("input", (ev) => {
        const el = ev.currentTarget;
        const val = el.value;
        const pos = el.selectionStart ?? val.length;
        if (this.#spellSearchTimer) clearTimeout(this.#spellSearchTimer);
        this.#spellSearchTimer = setTimeout(() => {
          this.#spellSearchTimer = null;
          this.#pendingSpellSearchFocus = { pos };
          this.#spellSearch = val;
          this.#pages.spell = 1;
          this.render({ force: false });
        }, 120);
      }, { signal });
    }

    for (const selectEl of root.querySelectorAll('select[data-action="resolveChoiceSet"]')) {
      selectEl.addEventListener("change", (ev) => {
        const el = ev.currentTarget;
        const pickId = el.dataset?.pickId;
        const key = pickId || el.dataset?.featId;
        const flag = el.dataset?.flag;
        if (key) {
          this.#state = resolveChoiceSet(
            this.#state,
            key,
            el.value ?? "",
            { ...(pickId ? { pickId } : {}), ...(flag ? { flag } : {}) },
          );
          this.render({ force: false });
        }
      }, { signal });
    }

    for (const selectEl of root.querySelectorAll('select[data-action="setPrestigeCastingTarget"]')) {
      selectEl.addEventListener("change", (ev) => {
        const el = ev.currentTarget;
        const prestigeId = el.dataset?.prestigeId;
        if (!prestigeId) return;
        const slot = el.dataset?.targetSlot;
        if (slot === "arcane" || slot === "divine") {
          const panel = el.closest?.("[data-prestige-id]") ?? root;
          const arcVal = panel.querySelector?.(`select[data-prestige-id="${prestigeId}"][data-target-slot="arcane"]`)?.value ?? "";
          const divVal = panel.querySelector?.(`select[data-prestige-id="${prestigeId}"][data-target-slot="divine"]`)?.value ?? "";
          const combined = [arcVal, divVal].filter(Boolean).join(",");
          this.#state = setPrestigeCastingTarget(this.#state, prestigeId, combined);
        }
        else {
          this.#state = setPrestigeCastingTarget(this.#state, prestigeId, el.value ?? "");
        }
        this.render({ force: false });
      }, { signal });
    }

    const drawbackInput = root.querySelector('input[name="drawbackCount"]');
    if (drawbackInput) {
      drawbackInput.addEventListener("change", (ev) => {
        const val = Number(ev.currentTarget.value ?? 0);
        this.#state = setDrawbackCount(this.#state, Number.isFinite(val) ? val : 0);
        this.render({ force: false });
      }, { signal });
    }

    const traitSearchInput = root.querySelector('input[name="traitSearch"]');
    if (traitSearchInput) {
      if (this.#pendingTraitSearchFocus) {
        traitSearchInput.focus();
        const pos = this.#pendingTraitSearchFocus.pos;
        if (typeof traitSearchInput.setSelectionRange === "function") {
          traitSearchInput.setSelectionRange(pos, pos);
        }
        this.#pendingTraitSearchFocus = null;
      }
      traitSearchInput.addEventListener("input", (ev) => {
        const el = ev.currentTarget;
        const val = String(el.value ?? "");
        const pos = el.selectionStart ?? val.length;
        if (this.#traitSearchTimer) clearTimeout(this.#traitSearchTimer);
        this.#traitSearchTimer = setTimeout(() => {
          this.#traitSearchTimer = null;
          this.#pendingTraitSearchFocus = { pos };
          this.#traitSearch = val;
          this.#pages.trait = 1;
          this.render({ force: false });
        }, 120);
      }, { signal });
    }
  }

  _onClose(options) {
    if (this.#searchTimer) clearTimeout(this.#searchTimer);
    this.#searchTimer = null;
    if (this.#spellSearchTimer) clearTimeout(this.#spellSearchTimer);
    this.#spellSearchTimer = null;
    if (this.#traitSearchTimer) clearTimeout(this.#traitSearchTimer);
    this.#traitSearchTimer = null;
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    return super._onClose?.(options);
  }

  static #onSetStep(_event, target) {
    const step = target.dataset?.step;
    if (!step) return;
    this.#state = setBuilderStep(this.#state, step);
    this.render({ force: false });
  }

  static #onSetSubTab(_event, target) {
    const group = target.dataset?.group;
    const subtab = target.dataset?.subtab;
    if (!group || !subtab || !(group in this.#subTabs)) return;
    this.#subTabs = { ...this.#subTabs, [group]: subtab };
    this.render({ force: false });
  }

  static #onSetPage(_event, target) {
    const pager = target.dataset?.pager;
    if (!pager || !(pager in this.#pages)) return;
    const current = Number(this.#pages[pager] ?? 1);
    const explicitPage = target.dataset?.page === undefined ? null : Number(target.dataset.page);
    const delta = target.dataset?.delta === undefined ? 0 : Number(target.dataset.delta);
    const next = explicitPage !== null && Number.isFinite(explicitPage)
      ? Math.max(1, Math.trunc(explicitPage))
      : Math.max(1, current + (Number.isFinite(delta) ? Math.trunc(delta) : 0));
    this.#pages = { ...this.#pages, [pager]: next };
    this.render({ force: false });
  }

  static #onSetTraitCategory(_event, target) {
    const category = String(target.dataset?.category ?? "all");
    this.#traitCategory = category || "all";
    this.#pages = { ...this.#pages, trait: 1 };
    this.render({ force: false });
  }

  static #onSetSpellLevel(_event, target) {
    const level = String(target.dataset?.level ?? "all");
    this.#spellLevelFilter = level || "all";
    this.#pages = { ...this.#pages, spell: 1 };
    this.render({ force: false });
  }

  static #onGoToStep(_event, target) {
    const raw = String(target.dataset?.step ?? "").trim();
    if (!raw) return;
    const stepId = BUILDER_STEP_NUMBER_TO_ID[Number(raw)] ?? raw;
    if (stepId === "class-archetypes" && target.dataset?.subtab) {
      this.#subTabs = { ...this.#subTabs, step2: target.dataset.subtab };
    }
    this.#state = setBuilderStep(this.#state, stepId);
    this.render({ force: false });
  }

  static #onNextStep() {
    this.#state = nextBuilderStep(this.#state);
    this.render({ force: false });
  }

  static #onPrevStep() {
    this.#state = prevBuilderStep(this.#state);
    this.render({ force: false });
  }

  static #onSetRulesetVariant(_event, target) {
    const variant = target.dataset?.ruleset;
    if (variant !== "paizo_1pp" && variant !== "eitr_2021") return;
    this.#state = setRulesetVariant(this.#state, variant);
    this.render({ force: false });
  }

  static #onSelectRace(_event, target) {
    const raceId = target.dataset?.raceId;
    if (!raceId) return;
    this.#pages = { ...this.#pages, art: 1 };
    this.#state = selectRace(this.#state, raceId);
    this.render({ force: false });
  }

  static #onSelectRacialAbility(_event, target) {
    const ability = target.dataset?.ability;
    if (!ability) return;
    this.#state = selectRace(this.#state, this.#state.raceId, { flexibleAbility: ability });
    this.render({ force: false });
  }

  static #onToggleAlternateRacialTrait(_event, target) {
    const traitId = target.dataset?.traitId;
    if (!traitId) return;
    this.#state = toggleAlternateRacialTrait(this.#state, traitId);
    this.render({ force: false });
  }

  static #onToggleCharacterTrait(_event, target) {
    const traitId = target.dataset?.traitId;
    if (!traitId) return;
    this.#state = toggleCharacterTrait(this.#state, traitId);
    this.render({ force: false });
  }

  static #onSetDrawbackCount(_event, target) {
    const rawCount = target.dataset?.count;
    const rawDelta = target.dataset?.delta;
    if (rawCount === undefined) {
      if (rawDelta === undefined) {
        if (target.value === undefined) return;
        const next = Number(target.value);
        this.#state = setDrawbackCount(this.#state, Number.isFinite(next) ? next : 0);
      }
      else {
        const delta = Number(rawDelta);
        if (!Number.isFinite(delta) || delta === 0) return;
        const current = Number(this.#state.drawbackCount ?? 0);
        this.#state = setDrawbackCount(this.#state, Math.max(0, Math.min(2, current + Math.trunc(delta))));
      }
    }
    else {
      const next = Number(rawCount);
      this.#state = setDrawbackCount(this.#state, Number.isFinite(next) ? next : 0);
    }
    this.render({ force: false });
  }

  static #onToggleFractionalBaseBonuses() {
    this.#state = setUseFractionalBaseBonuses(this.#state, !this.#state.useFractionalBaseBonuses);
    this.render({ force: false });
  }

  static #onSetPrestigeClassLevel(_event, target) {
    const prestigeId = target.dataset?.prestigeId;
    if (!prestigeId) return;
    const current = Number(this.#state.prestigeClassLevels?.[prestigeId] ?? 0);
    let nextLevel;
    if (target.dataset?.level === undefined) {
      if (target.dataset?.delta === undefined) {
        return;
      }
      const delta = Number(target.dataset.delta);
      if (!Number.isFinite(delta) || delta === 0) return;
      nextLevel = current + Math.trunc(delta);
    }
    else {
      nextLevel = Number(target.dataset.level);
    }
    this.#state = setPrestigeClassLevel(this.#state, prestigeId, Math.max(0, nextLevel));
    this.render({ force: false });
  }

  static #onSetPrestigeCastingTarget(event, target) {
    if (target?.tagName === "SELECT" && event?.type === "click") return;
    const prestigeId = target.dataset?.prestigeId;
    if (!prestigeId) return;
    const slot = target.dataset?.targetSlot;
    if (slot === "arcane" || slot === "divine") {
      const root = this.element;
      const panel = target.closest?.("[data-prestige-id]") ?? root;
      const arcVal = slot === "arcane"
        ? (target.value ?? target.dataset?.targetClass ?? "")
        : (panel?.querySelector?.(`select[data-prestige-id="${prestigeId}"][data-target-slot="arcane"]`)?.value ?? "");
      const divVal = slot === "divine"
        ? (target.value ?? target.dataset?.targetClass ?? "")
        : (panel?.querySelector?.(`select[data-prestige-id="${prestigeId}"][data-target-slot="divine"]`)?.value ?? "");
      const combined = [arcVal, divVal].filter(Boolean).join(",");
      this.#state = setPrestigeCastingTarget(this.#state, prestigeId, combined);
    }
    else {
      const targetClass = target.dataset?.targetClass ?? target.value ?? "";
      this.#state = setPrestigeCastingTarget(this.#state, prestigeId, String(targetClass));
    }
    this.render({ force: false });
  }

  static #onSetFavoredPrestigeClass(_event, target) {
    const prestigeId = target.dataset?.prestigeId ?? "";
    if (prestigeId) {
      const next = this.#state.favoredPrestigeClassId === prestigeId ? null : prestigeId;
      this.#state = setFavoredPrestigeClass(this.#state, next);
    }
    else {
      this.#state = setFavoredPrestigeClass(this.#state, null);
    }
    this.render({ force: false });
  }

  static #onSetPrestigiousSpellcasterCount(_event, target) {
    if (target.dataset?.count === undefined) {
      if (target.dataset?.delta === undefined) {
        return;
      }
      const delta = Number(target.dataset.delta);
      if (!Number.isFinite(delta) || delta === 0) return;
      const current = Number(this.#state.prestigiousSpellcasterCount ?? 0);
      this.#state = setPrestigiousSpellcasterCount(this.#state, Math.max(0, current + Math.trunc(delta)));
    }
    else {
      const next = Number(target.dataset.count);
      this.#state = setPrestigiousSpellcasterCount(this.#state, Number.isFinite(next) ? next : 0);
    }
    this.render({ force: false });
  }

  static #onSelectAlignment(_event, target) {
    const alignment = target.dataset?.alignment;
    if (!alignment) return;
    this.#state = setCharacterIdentity(this.#state, { alignment });
    this.render({ force: false });
  }

  static #onSelectRole(_event, target) {
    const role = target.dataset?.role;
    if (!role) return;
    this.#state = setCharacterIdentity(this.#state, { roleOverride: role });
    this.render({ force: false });
  }

  static #onSelectClass(_event, target) {
    const classTag = target.dataset?.classTag;
    if (!classTag) return;
    this.#pages = { ...this.#pages, arch: 1, diff: 1 };
    const normTag = normalizeBuilderClassTag(classTag);
    const existingClassLevels = this.#state.classLevels ?? {};
    const existingKeys = Object.keys(existingClassLevels);
    const isMulticlass = existingKeys.length > 1;
    const alreadyOwnedLevel = existingClassLevels[normTag];
    if (isMulticlass || alreadyOwnedLevel !== undefined) {
      // Preserve existing multiclass dips (never silently wipe 10 other classes on click!)
      const nextLvl = alreadyOwnedLevel === undefined ? 1 : alreadyOwnedLevel;
      this.#state = selectClass(this.#state, classTag, nextLvl, { mode: "set" });
    }
    else {
      this.#state = selectClass(this.#state, classTag, this.#getCurrentClassLevel());
    }
    this.render({ force: false });
  }

  static #onAdjustClassLevel(_event, target) {
    const delta = Number(target.dataset?.delta ?? 0);
    if (!Number.isFinite(delta) || delta === 0) return;
    const nextLvl = Math.max(1, Math.min(20, this.#getCurrentClassLevel() + delta));
    // Preserve multiclass levels via `{ mode: "set" }` instead of wiping secondary classes
    this.#state = selectClass(this.#state, this.#state.primaryClassTag, nextLvl, { mode: "set" });
    this.render({ force: false });
  }

  static #onToggleArchetype(_event, target) {
    const archetypeId = target.dataset?.archetypeId;
    if (!archetypeId) return;
    this.#state = toggleArchetype(this.#state, archetypeId);
    this.render({ force: false });
  }

  static #onSetAbilityGenMode(_event, target) {
    const mode = target.dataset?.mode;
    if (mode !== "point-buy" && mode !== "rolled" && mode !== "imported") return;
    this.#state = setAbilityScores(this.#state, {}, { abilityGenMode: mode });
    this.render({ force: false });
  }

  static #onSetPointBuyBudget(_event, target) {
    const budget = Number(target.dataset?.budget ?? 0);
    if (!Number.isFinite(budget) || budget < 10 || budget > 40) return;
    this.#state = setAbilityScores(this.#state, {}, { pointBuyBudget: Math.trunc(budget) });
    this.render({ force: false });
  }

  static #onAdjustAbility(_event, target) {
    const ability = target.dataset?.ability;
    const delta = Number(target.dataset?.delta ?? 0);
    if (!ability || !Number.isFinite(delta) || delta === 0) return;
    const current = Number(this.#state.baseAbilities?.[ability] ?? 10);
    const isPointBuy = this.#state.abilityGenMode === "point-buy";
    const minCap = isPointBuy ? 7 : 3;
    const maxCap = isPointBuy
      ? Math.max(18, Number(this.#initialAbilityCaps?.[ability] ?? 18))
      : 25;
    const nextVal = Math.max(minCap, Math.min(maxCap, current + delta));
    this.#state = setAbilityScores(this.#state, { [ability]: nextVal });
    this.render({ force: false });
  }

  static #onAdjustLevelAbilityIncrease(_event, target) {
    const ability = target.dataset?.ability;
    const delta = Number(target.dataset?.delta ?? 0);
    if (!ability || !Number.isFinite(delta) || delta === 0) return;
    const maxTotalInc = Math.floor(this.#getTotalCharacterLevel() / 4);
    const currentMap = this.#state.levelAbilityIncreases ?? {};
    const currentVal = Math.max(0, Math.floor(Number(currentMap[ability] ?? 0)));
    const currentSpent = ["str", "dex", "con", "int", "wis", "cha"].reduce(
      (sum, ab) => sum + Math.max(0, Math.floor(Number(currentMap[ab] ?? 0))),
      0,
    );
    const nextVal = delta > 0
      ? (currentSpent < maxTotalInc ? currentVal + 1 : currentVal)
      : Math.max(0, currentVal + Math.trunc(delta));
    this.#state = setAbilityScores(this.#state, {}, { levelAbilityIncreases: { [ability]: nextVal } });
    this.render({ force: false });
  }

  static #onAdjustSkillRank(_event, target) {
    const skill = target.dataset?.skill;
    const delta = Number(target.dataset?.delta ?? 0);
    if (!skill || !Number.isFinite(delta) || delta === 0) return;
    const current = Number(this.#state.skillRanks?.[skill] ?? 0);
    const maxRank = this.#getTotalCharacterLevel();
    const nextVal = Math.max(0, Math.min(maxRank, current + delta));
    this.#state = allocateSkillRanks(this.#state, { [skill]: nextVal });
    this.render({ force: false });
  }

  static #onFilterFeatStatus(_event, target) {
    const status = target.dataset?.status;
    if (!status) return;
    this.#pages = { ...this.#pages, feat: 1 };
    this.#state = setFeatBrowserFilter(this.#state, { statusFilter: status });
    this.render({ force: false });
  }

  static #onPickFeat(_event, target) {
    const featId = target.dataset?.featId;
    if (!featId) return;
    this.#state = pickFeat(this.#state, featId);
    this.render({ force: false });
  }

  static #onUnpickFeat(_event, target) {
    const key = target.dataset?.pickId || target.dataset?.featId;
    if (!key) return;
    this.#state = unpickFeat(this.#state, key);
    this.render({ force: false });
  }

  static #onToggleSpell(_event, target) {
    const spellId = target.dataset?.spellId;
    if (!spellId) return;
    this.#state = toggleBuilderSpell(this.#state, spellId);
    this.render({ force: false });
  }

  static async #onFinalize() {
    if (this.#finalizing) return;
    if (this.actor?.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can update this character.");
      return;
    }

    const result = finalizeBuilderToActorSpec(this.#state);
    if (!result.legal) {
      const reasons = result.blockingReasons?.length > 0
        ? result.blockingReasons.join("; ")
        : "Resolve highlighted requirements first.";
      ui.notifications?.warn?.(`Cannot apply build: ${reasons}`);
      return;
    }

    this.#finalizing = true;
    const finalizeBtn = this.element?.querySelector?.('[data-action="finalizeBuilder"]');
    if (finalizeBtn) finalizeBtn.disabled = true;

    try {
      if (this.actor && typeof this.actor.update === "function") {
        const pf1Align = BUILDER_TO_PF1_ALIGNMENT[result.alignment] ?? "tn";
        const currentSys = this.actor.system ?? {};
        const changedSummary = [];
        if (String(this.actor.name ?? "") !== result.name) {
          changedSummary.push(`Name: ${escapeHtmlBasic(this.actor.name)} &rarr; ${escapeHtmlBasic(result.name)}`);
        }
        if (String(currentSys.details?.alignment ?? "tn").toLowerCase() !== pf1Align) {
          changedSummary.push(`Alignment: ${escapeHtmlBasic(result.alignment)}`);
        }
        for (const [ab, score] of Object.entries(this.#state.baseAbilities ?? {})) {
          const curVal = Number(currentSys.abilities?.[ab]?.value ?? 10);
          if (curVal !== Number(score)) {
            changedSummary.push(`${ab.toUpperCase()}: ${curVal} &rarr; ${Number(score)}`);
          }
        }

        if (changedSummary.length > 0 && typeof foundry?.applications?.api?.DialogV2?.confirm === "function") {
          const confirmed = await foundry.applications.api.DialogV2.confirm({
            window: { title: "Save Build Plan" },
            content: `<p>Update <strong>${escapeHtmlBasic(this.actor.name)}</strong> with these changes and save the build plan?</p><p>${changedSummary.join(" &middot; ")}</p><p><em>Commits race, classes, feats, ChoiceSets, skill ranks, spells, and archetypes with automatic rollback safety.</em></p>`,
          });
          if (!confirmed) return;
        }

        const buildPlan = {
          name: result.name,
          rulesetVariant: result.rulesetVariant,
          abilityGenMode: this.#state.abilityGenMode,
          exClassPolicy: this.#state.exClassPolicy,
          useFractionalBaseBonuses: this.#state.useFractionalBaseBonuses,
          pointBuyBudget: this.#state.pointBuyBudget,
          baseAbilities: { ...this.#state.baseAbilities },
          levelAbilityIncreases: { ...this.#state.levelAbilityIncreases },
          alignment: result.alignment,
          raceId: result.raceId,
          raceName: result.raceName,
          racialAbilityBonus: this.#state.racialAbilityBonus ?? null,
          selectedAlternateRacialTraitIds: [...(this.#state.selectedAlternateRacialTraitIds ?? [])],
          selectedCharacterTraitIds: [...(this.#state.selectedCharacterTraitIds ?? [])],
          drawbackCount: this.#state.drawbackCount ?? 0,
          prestigeClassLevels: { ...this.#state.prestigeClassLevels },
          prestigeCastingTargets: { ...this.#state.prestigeCastingTargets },
          favoredPrestigeClassId: this.#state.favoredPrestigeClassId ?? null,
          prestigiousSpellcasterCount: this.#state.prestigiousSpellcasterCount ?? 0,
          roleOverride: this.#state.roleOverride ?? null,
          classLevels: { ...this.#state.classLevels },
          activeArchetypeIds: [...this.#state.activeArchetypeIds],
          selectedFeats: this.#state.selectedFeats.map((f) => ({
            pickId: f.pickId,
            featId: f.featId,
            name: f.name,
            takenLevel: f.takenLevel,
            ...(f.choiceValue ? { choiceValue: f.choiceValue } : {}),
          })),
          choiceSelections: { ...this.#state.choiceSelections },
          skillRanks: { ...this.#state.skillRanks },
          selectedSpellIds: [...this.#state.selectedSpellIds],
        };

        const resolveItemPayload = async (req) => {
          const resolved = await resolveBuilderContentItem({
            kind: req.kind,
            id: req.id,
            ...(req.tag ? { slug: req.tag } : {}),
            name: req.name,
            ...(req.uuid ? { uuid: req.uuid } : {}),
            ...(req.level === undefined ? {} : { level: req.level }),
            ...(req.school ? { school: req.school } : {}),
            ...(req.featSpec?.choiceSelections && Object.keys(req.featSpec.choiceSelections).length > 0
              ? { choices: req.featSpec.choiceSelections }
              : {}),
            ...(Array.isArray(req.rules) && req.rules.length > 0 ? { extraRules: req.rules } : {}),
          });
          // Keep exact classDef/raceDef stats (HD/BAB/saves/skillsPerLevel/size) when content-resolver falls back to Tier-3 synthetic
          if (resolved?.syntheticFallback === true && (req.kind === "class" || req.kind === "race")) {
            return null;
          }
          return resolved?.itemData ?? null;
        };

        const commitOutcome = await applyBuilderCommitToLiveActor(this.actor, this.#state, {
          rulesetVariant: result.rulesetVariant,
          finalized: result,
          buildPlan,
          resolveItemPayload,
        });
        if (!commitOutcome.applied) {
          const reason = commitOutcome.errors?.length > 0
            ? commitOutcome.errors.join("; ")
            : "unexpected error";
          const suffix = commitOutcome.rolledBack ? " (changes rolled back)" : "";
          ui.notifications?.warn?.(`Could not save build plan: ${reason}${suffix}`);
          return;
        }

        const s = commitOutcome.summary;
        const details = [];
        if (s.raceCreated > 0) details.push(s.raceReplaced > 0 ? "race replaced" : "race added");
        if (s.classesCreated > 0 || s.classesUpdated > 0) {
          details.push(`classes +${s.classesCreated}/${s.classesUpdated} updated`);
        }
        if (s.featsCreated > 0) details.push(`${s.featsCreated} feat(s) added`);
        if (s.traitsCreated > 0) details.push(`${s.traitsCreated} trait(s) added`);
        if (s.choicesPersisted > 0) details.push(`${s.choicesPersisted} choice(s) saved`);
        if (s.skillsUpdated > 0) details.push(`${s.skillsUpdated} skill(s) updated`);
        if (s.spellsCreated > 0) details.push(`${s.spellsCreated} spell(s) added`);
        if (s.archetypesSynced) {
          details.push(
            `archetypes synced (${s.archetypesSuppressed} replaced, ${s.archetypesDelayed} delayed, ${s.archetypesCreated} granted)`,
          );
        }
        if (this.#state.useFractionalBaseBonuses) {
          details.push("fractional BAB/saves enabled (PU p. 96)");
        }
        const prestigeCount = Object.values(this.#state.prestigeClassLevels ?? {}).filter((v) => Number(v) > 0).length;
        if (prestigeCount > 0) {
          details.push(`${prestigeCount} prestige class(es) saved`);
        }

        const summaryNote = details.length > 0 ? details.join(", ") : "base abilities & build plan synced";
        ui.notifications?.info?.(
          `Saved ${result.name}'s build plan (${result.alignment}; ${summaryNote}).`,
        );
      }
      await this.close();
    }
    catch (err) {
      console.error("pf1-next | Failed to save character build plan:", err);
      ui.notifications?.warn?.(`Could not save build plan: ${err?.message ?? "unexpected error"}`);
    }
    finally {
      this.#finalizing = false;
      if (finalizeBtn) finalizeBtn.disabled = false;
    }
  }

  static async #onUndoLastArchetype() {
    if (!this.actor || this.actor.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can undo archetypes on this actor.");
      return;
    }
    const outcome = await rollbackLastArchetypeApplication(this.actor);
    if (!outcome.restored) {
      ui.notifications?.warn?.(outcome.error ?? "Could not undo last archetype application.");
      return;
    }
    const nextIds = this.actor.getFlag?.("pf1-next", "activeArchetypeIds") ?? [];
    this.#state = { ...this.#state, activeArchetypeIds: Array.isArray(nextIds) ? [...nextIds] : [] };
    ui.notifications?.info?.("Reverted the most recent live archetype application.");
    await this.render({ force: false });
  }

  static async #onUndoLastBuilderCommit() {
    if (!this.actor || this.actor.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can undo the last builder commit on this actor.");
      return;
    }
    const outcome = await rollbackLastBuilderCommit(this.actor);
    if (!outcome.restored) {
      ui.notifications?.warn?.(outcome.error ?? "Could not undo last builder commit.");
      return;
    }
    const nextIds = this.actor.getFlag?.("pf1-next", "activeArchetypeIds") ?? [];
    this.#state = { ...this.#state, activeArchetypeIds: Array.isArray(nextIds) ? [...nextIds] : [] };
    ui.notifications?.info?.("Reverted the most recent character builder commit.");
    await this.render({ force: false });
  }

  static #onClose() {
    this.close();
  }
}

/* -------------------------------------------------------------------------- */
/*  3. Opt-In Spellbook Metamagic Drawer Window                               */
/* -------------------------------------------------------------------------- */

const CANONICAL_METAMAGIC_KEYS = new Set(Object.keys(METAMAGIC_ADJUSTMENTS));
const AUTO_APPLIED_METAMAGIC_KEYS = new Set([
  "empower spell",
  "maximize spell",
  "heighten spell",
  "quicken spell",
  "persistent spell",
  "selective spell",
  "piercing spell",
  "intensified spell",
]);

function formatMetamagicShortName(key) {
  const stem = String(key ?? "").replace(/\s+spell$/i, "").trim();
  if (!stem) return String(key ?? "");
  return stem.replaceAll(/\b\w/g, (ch) => ch.toUpperCase());
}

function extractSpellTraitTarget(itemName) {
  const paren = /\(([^)]+)\)/.exec(itemName);
  if (paren?.[1]) return paren[1].trim().toLowerCase();
  const sep = /(?::|—|–|\s-\s)\s*(.+)$/.exec(itemName);
  if (sep?.[1]) return sep[1].trim().toLowerCase();
  return "";
}

function spellMatchesMetamagicTrait(item, spellName) {
  const targetSpell = String(spellName ?? "").trim().toLowerCase();
  if (!targetSpell) return false;
  const itemName = String(item?.name ?? "");
  const explicitTarget = extractSpellTraitTarget(itemName);
  if (explicitTarget) {
    return explicitTarget === targetSpell || explicitTarget.includes(targetSpell) || targetSpell.includes(explicitTarget);
  }
  const flagSpell = String(item?.getFlag?.("pf1-next", "spellName") ?? item?.flags?.["pf1-next"]?.spellName ?? "").trim().toLowerCase();
  if (flagSpell) return flagSpell === targetSpell;
  return false;
}

function extractActorMetamagicInventory(actor, spellDoc) {
  const sys = actor?.system ?? {};
  const items = Array.from(actor?.items ?? []);

  // Strict canonical metamagic feat matching (never matches unrelated feats like "Lunge" or "Rime"-named gear)
  const ownedMetamagicFeats = [];
  const magicalLineageItems = [];
  const wayangSpellhunterItems = [];
  for (const item of items) {
    if (item.type !== "feat" || item.system?.disabled) continue;
    const rawName = String(item.name ?? "");
    const lowerName = rawName.toLowerCase();
    if (lowerName.includes("magical lineage")) magicalLineageItems.push(item);
    if (lowerName.includes("wayang spellhunter") || lowerName.includes("metamagic master")) {
      wayangSpellhunterItems.push(item);
    }
    const norm = normalizeMetamagicKey(rawName);
    if (CANONICAL_METAMAGIC_KEYS.has(norm)) {
      ownedMetamagicFeats.push(norm);
    }
  }

  // Extract owned Metamagic Rods & Pearl/Runestone of Power using single canonical matcher (L4.3)
  const rods = [];
  const recallItems = [];
  for (const item of items) {
    const name = String(item.name ?? "");
    const lower = name.toLowerCase();
    const classifiedRod = classifyMetamagicRodItem(name);
    if (classifiedRod.isRod && classifiedRod.metamagicKey) {
      const maxCharges = Math.max(1, Number(item.system?.uses?.max ?? 3));
      const remaining = Math.max(0, Number(item.system?.uses?.value ?? maxCharges));
      rods.push({
        id: String(item.id),
        name,
        metamagic: classifiedRod.metamagicKey,
        tier: classifiedRod.tier,
        chargesRemaining: remaining,
        maxCharges,
      });
    }
    else if (lower.includes("pearl of power") || lower.includes("runestone of power")) {
      const lvlMatch = /(\d+)(?:st|nd|rd|th)?/i.exec(name);
      const spellLevel = lvlMatch ? Math.max(1, Math.min(9, Number.parseInt(lvlMatch[1], 10))) : 1;
      const maxCharges = Math.max(1, Number(item.system?.uses?.max ?? 1));
      const remaining = Math.max(0, Number(item.system?.uses?.value ?? maxCharges));
      recallItems.push({
        id: String(item.id),
        name,
        kind: lower.includes("runestone") ? "runestone-of-power" : "pearl-of-power",
        spellLevel,
        chargesRemaining: remaining,
        maxCharges,
      });
    }
  }

  // Match spellbook profile (v12 item-based `system.levels` + `system.profile` OR classic actor spellbooks)
  const profiles = collectSpellbookProfiles(actor);
  const targetBookId = String(spellDoc?.system?.profile ?? "");
  const profile = (targetBookId
    ? profiles.find((p) => p.identifier === targetBookId || p.id === targetBookId)
    : null) ?? profiles[0] ?? null;

  const classification = spellDoc ? classifySpellProfile(spellDoc, actor) : null;
  const casterType = profile?.spontaneous ? "spontaneous" : "prepared";
  const castAblKey = String(profile?.ability ?? "int");
  const castingAbilityScore = Number(sys.abilities?.[castAblKey]?.total ?? sys.abilities?.[castAblKey]?.value ?? 10);

  // L4.3: Derive real max castable spell level from the real spellcasting profile when present
  // (falling back to spell.system.level ONLY when the actor lacks any spellcasting profile/book metadata).
  const maxSlotLvl = getProfileMaxSlotLevel(profile?.spells);
  const hasRealSlotProfile = Boolean(profile?.spells && maxSlotLvl > 0);
  const maxCastableSpellLevel = hasRealSlotProfile
    ? maxSlotLvl
    : Math.max(1, Number(spellDoc?.system?.level ?? 1));
  const spellSlots = {};
  if (profile?.spells && typeof profile.spells === "object") {
    for (let lvl = 1; lvl <= 9; lvl += 1) {
      const slotEntry = getSlotEntryForLevel(profile.spells, lvl);
      const max = getSlotEntryMax(slotEntry);
      if (max > 0) {
        const remaining = Math.max(0, Math.min(max, Number(slotEntry?.value ?? max)));
        spellSlots[lvl] = { level: lvl, max, remaining };
      }
    }
  }

  return {
    ownedMetamagicFeats,
    magicalLineageItems,
    wayangSpellhunterItems,
    rods,
    recallItems,
    casterType,
    castingAbilityScore,
    maxCastableSpellLevel,
    spellSlots,
    profile,
    classification,
  };
}

export class AltMetamagicAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #state;
  #spellDoc;
  #profile;
  #renderAbort = null;
  #busy = false;

  constructor(actor, spellDoc = null, options = {}) {
    const uniqueId = `pf1alt-metamagic-drawer-${sanitizeWindowKey(actor)}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.actor = actor;
    this.#spellDoc = spellDoc;

    const inv = extractActorMetamagicInventory(actor, spellDoc);
    this.#profile = inv.profile;
    const items = Array.from(actor?.items ?? []);
    const spellDocs = spellDoc ? [spellDoc] : items.filter((i) => i.type === "spell");
    const spells = spellDocs.map((sp) => {
      const prepMax = Math.max(0, Number(sp.system?.preparation?.max ?? sp.system?.preparation?.preparedAmount ?? 0));
      const prepRem = Math.max(0, Math.min(prepMax, Number(sp.system?.preparation?.value ?? prepMax)));
      const expendedCount = Math.max(0, prepMax - prepRem);
      const spName = String(sp.name ?? "Spell");
      const hasMagicalLineage = inv.magicalLineageItems.some((tr) => spellMatchesMetamagicTrait(tr, spName));
      const hasWayangSpellhunter = inv.wayangSpellhunterItems.some((tr) => spellMatchesMetamagicTrait(tr, spName));
      const baseLevel = Number(sp.system?.level ?? 1);
      const castMod = Math.floor((Number(inv.castingAbilityScore ?? 10) - 10) / 2);
      const actionDc = typeof sp.defaultAction?.getDC === "function" ? Number(sp.defaultAction.getDC()) : NaN;
      const baseDc = Number.isFinite(actionDc) && actionDc > 0 ? Math.trunc(actionDc) : 10 + baseLevel + castMod;
      return {
        id: String(sp.id),
        name: spName,
        baseLevel,
        baseDc,
        school: String(sp.system?.school ?? "evocation"),
        baseCastingTime: "standard",
        ...(hasMagicalLineage ? { hasMagicalLineage: true } : {}),
        ...(hasWayangSpellhunter ? { hasWayangSpellhunter: true } : {}),
        ...(prepMax > 0 ? { preparedMax: prepMax, preparedRemaining: prepRem, expendedCount } : {}),
      };
    });

    this.#state = createMetamagicDrawerState({
      actorId: String(actor?.id ?? "actor"),
      casterType: inv.casterType,
      maxCastableSpellLevel: inv.maxCastableSpellLevel,
      castingAbilityScore: inv.castingAbilityScore,
      spells,
      selectedSpellId: spellDoc ? String(spellDoc.id) : (spells[0]?.id ?? null),
      ownedMetamagicFeats: inv.ownedMetamagicFeats,
      rods: inv.rods,
      recallItems: inv.recallItems,
      spellSlots: inv.spellSlots,
      open: true,
    });

    // Rehydrate any previously persisted metamagic overlay plan on this spell
    const savedOverlay = spellDoc?.getFlag?.("pf1-next", "metamagicOverlay")
      ?? spellDoc?.flags?.["pf1-next"]?.metamagicOverlay
      ?? null;
    if (savedOverlay && typeof savedOverlay === "object") {
      const savedKeys = Array.isArray(savedOverlay.appliedMetamagicKeys)
        ? savedOverlay.appliedMetamagicKeys
        : (Array.isArray(savedOverlay.appliedMetamagic)
            ? savedOverlay.appliedMetamagic.map((label) => normalizeMetamagicKey(String(label)))
            : []);
      for (const key of savedKeys) {
        if (CANONICAL_METAMAGIC_KEYS.has(key)) {
          const toggleRes = applyMetamagicToggle(this.#state, key);
          if (toggleRes.accepted) this.#state = toggleRes.state;
        }
      }
      if (Number.isInteger(savedOverlay.heightenTargetLevel) && savedOverlay.heightenTargetLevel > 0) {
        const hRes = setHeightenTargetLevel(this.#state, savedOverlay.heightenTargetLevel);
        if (hRes.accepted) this.#state = hRes.state;
      }
      if (savedOverlay.activeRodId && inv.rods.some((r) => r.id === savedOverlay.activeRodId)) {
        const rRes = applyMetamagicRod(this.#state, savedOverlay.activeRodId, { consumeCharge: false });
        if (rRes.accepted) this.#state = rRes.state;
      }
    }
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1n-app", "is-shell-managed", "pf1-next-drawer-window", "pf1-next-metamagic-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Metamagic",
      resizable: true,
    },
    position: {
      width: 780,
      height: "auto",
    },
    actions: {
      toggleMetamagic: AltMetamagicAppPF.#onToggleMetamagic,
      applyMetamagicRod: AltMetamagicAppPF.#onApplyRod,
      recallSpell: AltMetamagicAppPF.#onRecallSpell,
      clearMetamagic: AltMetamagicAppPF.#onClear,
      confirmMetamagic: AltMetamagicAppPF.#onConfirm,
      castMetamagicNow: AltMetamagicAppPF.#onCastNow,
      closeMetamagicDrawer: AltMetamagicAppPF.#onClose,
    },
  };

  static PARTS = {
    body: {
      template: METAMAGIC_DRAWER_TEMPLATE,
    },
  };

  get title() {
    return this.#spellDoc ? `Metamagic — ${this.#spellDoc.name}` : "Metamagic";
  }

  #resolveLiveProfile() {
    const profiles = collectSpellbookProfiles(this.actor);
    const explicitBookId = String(this.#spellDoc?.system?.profile ?? this.#spellDoc?.system?.spellbook ?? "").trim();
    const targetBookId = explicitBookId || String(this.#profile?.identifier ?? this.#profile?.id ?? "").trim();
    if (targetBookId) {
      const live = profiles.find((p) => p.identifier === targetBookId || p.id === targetBookId) ?? null;
      this.#profile = live;
      return live;
    }
    const fallback = profiles[0] ?? null;
    this.#profile = fallback;
    return fallback;
  }

  #syncLiveResourcesToState() {
    const liveProfile = this.#resolveLiveProfile();
    const inv = extractActorMetamagicInventory(this.actor, this.#spellDoc);

    const spellSlots = {};
    if (liveProfile?.spells && typeof liveProfile.spells === "object") {
      for (let lvl = 1; lvl <= 9; lvl += 1) {
        const slotEntry = getSlotEntryForLevel(liveProfile.spells, lvl);
        const max = getSlotEntryMax(slotEntry);
        if (max > 0) {
          const remaining = Math.max(0, Math.min(max, Number(slotEntry?.value ?? max)));
          spellSlots[lvl] = { level: lvl, max, remaining };
        }
      }
    }

    const items = Array.from(this.actor?.items ?? []);
    const liveSpells = (this.#state?.spells ?? []).map((sp) => {
      const doc = this.actor?.items?.get?.(sp.id)
        ?? items.find((i) => String(i.id) === String(sp.id))
        ?? (String(this.#spellDoc?.id) === String(sp.id) ? this.#spellDoc : null);
      if (!doc) return sp;
      const prepMax = Math.max(0, Number(doc.system?.preparation?.max ?? doc.system?.preparation?.preparedAmount ?? 0));
      const prepRem = Math.max(0, Math.min(prepMax, Number(doc.system?.preparation?.value ?? prepMax)));
      const expendedCount = Math.max(0, prepMax - prepRem);
      return {
        ...sp,
        ...(prepMax > 0 ? { preparedMax: prepMax, preparedRemaining: prepRem, expendedCount } : {}),
      };
    });

    const maxSlotLvl = getProfileMaxSlotLevel(liveProfile?.spells);
    const hasRealSlotProfile = Boolean(liveProfile?.spells && maxSlotLvl > 0);
    const maxCastableSpellLevel = hasRealSlotProfile
      ? maxSlotLvl
      : (liveProfile ? Math.max(1, Number(this.#spellDoc?.system?.level ?? 1)) : this.#state.maxCastableSpellLevel);

    this.#state = {
      ...this.#state,
      maxCastableSpellLevel,
      castingAbilityScore: inv.castingAbilityScore,
      ownedMetamagicFeats: inv.ownedMetamagicFeats,
      spells: liveSpells,
      rods: inv.rods,
      recallItems: inv.recallItems,
      spellSlots,
    };
    return liveProfile;
  }

  async _prepareContext() {
    const liveProfile = this.#syncLiveResourcesToState();
    const ctx = prepareMetamagicDrawerContext(this.#state);
    const isOwner = this.actor?.isOwner !== false;
    const usesSpellPoints = Boolean(liveProfile?.doc?.system?.spellPoints?.enabled);
    const isAtWill = Boolean(this.#spellDoc?.system?.atWill);

    let slotBlockedReason = null;
    if (ctx.isSpontaneous && liveProfile && !usesSpellPoints && !isAtWill) {
      const effSlotEntry = getSlotEntryForLevel(liveProfile.spells, ctx.effectiveSlotLevel);
      if (!effSlotEntry) {
        slotBlockedReason = `No ${ctx.effectiveSlotLabel}-level spell slot available in spellbook.`;
      }
      else if (typeof effSlotEntry.value === "number" && effSlotEntry.value <= 0) {
        slotBlockedReason = `No ${ctx.effectiveSlotLabel}-level spell slots remaining.`;
      }
    }

    let castNowBlockedReason = null;
    if (!ctx.isSpontaneous && this.#spellDoc && !usesSpellPoints && !isAtWill) {
      const prepVal = this.#spellDoc.system?.preparation?.value;
      if (typeof prepVal === "number" && prepVal <= 0) {
        castNowBlockedReason = `0 prepared casts of ${this.#spellDoc.name} remaining (you can still Save Prepared Plan).`;
      }
    }

    const activeOverlay = this.#state.selectedSpellId
      ? this.#state.overlaysBySpellId?.[this.#state.selectedSpellId]
      : null;
    const activeRodId = activeOverlay?.activeRodId ?? null;
    if (activeRodId) {
      const rodDoc = this.actor?.items?.get?.(activeRodId)
        ?? Array.from(this.actor?.items ?? []).find((i) => String(i.id) === String(activeRodId));
      if (rodDoc) {
        const liveRodUses = Number(rodDoc.system?.uses?.value ?? rodDoc.system?.uses?.max ?? 0);
        if (liveRodUses <= 0) {
          const rodMsg = `${rodDoc.name} has 0 charges remaining.`;
          if (ctx.isSpontaneous) slotBlockedReason ??= rodMsg;
          else castNowBlockedReason ??= rodMsg;
        }
      }
      else {
        const missingMsg = "Selected metamagic rod is no longer in inventory.";
        slotBlockedReason ??= missingMsg;
        castNowBlockedReason ??= missingMsg;
      }
    }

    const slotLabelSuffix = isAtWill
      ? "At-Will"
      : (usesSpellPoints ? "Spell Points" : `${ctx.effectiveSlotLabel} Slot`);
    const castNowButtonLabel = `Cast Now (${slotLabelSuffix})`;
    const confirmButtonLabel = ctx.isSpontaneous
      ? `Cast (${slotLabelSuffix})`
      : `Save Prepared Plan (${slotLabelSuffix})`;

    const canConfirm = Boolean(ctx.legal && isOwner && !this.#busy && !slotBlockedReason);
    const canCastNow = Boolean(
      this.#spellDoc && typeof this.#spellDoc.use === "function"
      && isOwner && ctx.legal && !this.#busy && !castNowBlockedReason,
    );
    return {
      ...ctx,
      isOwner,
      readOnly: !isOwner || this.#busy,
      slotBlockedReason,
      castNowBlockedReason,
      liveBlockNotice: slotBlockedReason ?? castNowBlockedReason,
      canConfirm,
      canCastNow,
      castNowButtonLabel,
      confirmButtonLabel,
      showCastNowButton: Boolean(!ctx.isSpontaneous && this.#spellDoc && typeof this.#spellDoc.use === "function"),
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const { signal } = this.#renderAbort;

    const selectEl = this.element?.querySelector('select[data-action="setHeightenLevel"]');
    if (selectEl) {
      selectEl.addEventListener("change", (ev) => {
        const lvl = Number(ev.currentTarget.value);
        if (Number.isInteger(lvl)) {
          const res = setHeightenTargetLevel(this.#state, lvl);
          this.#state = res.state;
          if (!res.accepted && res.error?.message) {
            ui.notifications?.warn?.(res.error.message);
          }
          this.render({ force: false });
        }
      }, { signal });
    }
  }

  _onClose(options) {
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    return super._onClose?.(options);
  }

  static #onToggleMetamagic(_event, target) {
    const key = target.dataset?.metamagic;
    if (!key) return;
    // Unwrap `.state` cleanly (fixes P0-3 first-click crash!)
    const res = applyMetamagicToggle(this.#state, key);
    this.#state = res.state;
    const errMsg = res.state?.lastError?.message ?? res.violations?.[0]?.message;
    if (!res.accepted && errMsg) {
      ui.notifications?.warn?.(errMsg);
    }
    this.render({ force: false });
  }

  static #onApplyRod(_event, target) {
    const rodId = target.dataset?.rodId || null;
    // Draft rod selection without consuming charge until cast succeeds
    const res = applyMetamagicRod(this.#state, rodId, { consumeCharge: false });
    this.#state = res.state;
    const errMsg = res.state?.lastError?.message ?? res.violations?.[0]?.message;
    if (!res.accepted && errMsg) {
      ui.notifications?.warn?.(errMsg);
    }
    this.render({ force: false });
  }

  static async #onRecallSpell(_event, target) {
    if (this.#busy) return;
    if (this.actor?.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can recall spell slots for this character.");
      return;
    }

    const itemId = target.dataset?.itemId;
    if (!itemId) return;

    const prevState = this.#state;
    const prevDisabled = Boolean(target && "disabled" in target ? target.disabled : false);
    this.#busy = true;
    if (target && "disabled" in target) target.disabled = true;

    try {
      const liveProfile = this.#syncLiveResourcesToState();
      const res = recallSpellWithPearlOfPower(this.#state, itemId, target.dataset?.spellId);
      const errMsg = res.error?.message ?? res.state?.lastError?.message;
      if (!res.recalled) {
        this.#state = res.state;
        const clickedItem = (this.#state.recallItems ?? []).find((r) => String(r.id) === String(itemId));
        let friendlyWarn = errMsg ?? "Could not recall spell slot.";
        if (clickedItem?.kind === "runestone-of-power" && liveProfile) {
          const curSlot = getSlotEntryForLevel(liveProfile.spells, clickedItem.spellLevel);
          const curSlotVal = Math.max(0, Number(curSlot?.value ?? 0));
          const maxSlots = getSlotEntryMax(curSlot);
          if (maxSlots > 0 && curSlotVal >= maxSlots) {
            friendlyWarn = `Level ${clickedItem.spellLevel} spell slots are already full (${curSlotVal}/${maxSlots}).`;
          }
        }
        else if (clickedItem?.kind === "pearl-of-power") {
          const targetSpellId = target.dataset?.spellId ?? this.#state.selectedSpellId;
          const spDoc = targetSpellId
            ? (this.actor?.items?.get?.(targetSpellId) ?? (String(this.#spellDoc?.id) === String(targetSpellId) ? this.#spellDoc : null))
            : null;
          if (spDoc) {
            const prepMax = Math.max(0, Number(spDoc.system?.preparation?.max ?? spDoc.system?.preparation?.preparedAmount ?? 0));
            const prepVal = Math.max(0, Number(spDoc.system?.preparation?.value ?? 0));
            if (prepMax > 0 && prepVal >= prepMax) {
              friendlyWarn = `${spDoc.name} already has all prepared casts available (${prepVal}/${prepMax}).`;
            }
          }
        }
        ui.notifications?.warn?.(friendlyWarn);
        this.render({ force: false });
        return;
      }

      // Verify BOTH live Foundry documents BEFORE mutating either one so a missing spell/profile
      // never spends a Pearl/Runestone charge without restoring a slot!
      const recallItemDoc = this.actor?.items?.get?.(res.itemId)
        ?? Array.from(this.actor?.items ?? []).find((i) => String(i.id) === String(res.itemId));
      if (!recallItemDoc) {
        ui.notifications?.warn?.("Recall item could not be found on this character.");
        return;
      }
      const curUses = Number(recallItemDoc.system?.uses?.value ?? recallItemDoc.system?.uses?.max ?? 0);
      if (curUses <= 0) {
        ui.notifications?.warn?.(`${recallItemDoc.name} has 0 charges remaining.`);
        return;
      }

      let restoreSlotFn = null;
      if (res.kind === "runestone-of-power") {
        if (!Number.isInteger(res.recalledLevel) || !liveProfile) {
          ui.notifications?.warn?.("Could not find a live spellbook profile to restore that spell slot.");
          return;
        }
        const isLevelsRoot = liveProfile.slotRootKey === "levels";
        const slotKey = isLevelsRoot ? String(res.recalledLevel) : `spell${res.recalledLevel}`;
        const curSlot = getSlotEntryForLevel(liveProfile.spells, res.recalledLevel);
        if (!curSlot) {
          ui.notifications?.warn?.(`No level ${res.recalledLevel} spell slot pool exists in this spellbook.`);
          return;
        }
        const curSlotVal = Math.max(0, Number(curSlot.value ?? 0));
        const maxSlots = getSlotEntryMax(curSlot);
        if (maxSlots <= 0 || curSlotVal >= maxSlots) {
          ui.notifications?.warn?.(`Level ${res.recalledLevel} spell slots are already full (${curSlotVal}/${maxSlots}).`);
          return;
        }
        const nextVal = Math.min(maxSlots, curSlotVal + 1);
        if (liveProfile.sourceType === "item" && liveProfile.doc) {
          restoreSlotFn = () => persistDocumentField(
            this.actor,
            liveProfile.doc,
            `system.${liveProfile.slotRootKey}.${slotKey}.value`,
            nextVal,
          );
        }
        else if (this.actor && typeof this.actor.update === "function") {
          restoreSlotFn = () => this.actor.update({
            [`system.attributes.spells.spellbooks.${liveProfile.identifier}.spells.${slotKey}.value`]: nextVal,
          });
        }
        else {
          ui.notifications?.warn?.("Could not update spontaneous spellbook slots on this actor.");
          return;
        }
      }
      else {
        const recalledSpellDoc = res.spellId
          ? (this.actor?.items?.get?.(res.spellId)
            ?? (String(this.#spellDoc?.id) === String(res.spellId) ? this.#spellDoc : null))
          : null;
        if (!recalledSpellDoc) {
          ui.notifications?.warn?.("Could not find the live spell document to restore its preparation.");
          return;
        }
        const prepMax = Math.max(
          0,
          Number(recalledSpellDoc.system?.preparation?.max ?? recalledSpellDoc.system?.preparation?.preparedAmount ?? 0),
        );
        const prepVal = Math.max(0, Number(recalledSpellDoc.system?.preparation?.value ?? 0));
        if (prepMax <= 0 || prepVal >= prepMax) {
          ui.notifications?.warn?.(`${recalledSpellDoc.name} already has all prepared casts available (${prepVal}/${prepMax}).`);
          return;
        }
        restoreSlotFn = () => persistDocumentField(
          this.actor,
          recalledSpellDoc,
          "system.preparation.value",
          Math.min(prepMax, prepVal + 1),
        );
      }

      // Debit Pearl/Runestone charge and restore slot/preparation; roll back the debit if restoration rejects!
      await persistDocumentField(this.actor, recallItemDoc, "system.uses.value", Math.max(0, curUses - 1));
      try {
        await restoreSlotFn();
      }
      catch (restoreErr) {
        try {
          await persistDocumentField(this.actor, recallItemDoc, "system.uses.value", curUses);
        }
        catch {
          // Best-effort rollback if storage is completely unavailable
        }
        throw restoreErr;
      }

      this.#state = res.state;
      const recalledName = res.state?.lastRecallEvent?.spellName
        ?? (res.recalledLevel ? `level ${res.recalledLevel} spell slot` : "spell slot");
      const itemName = res.state?.lastRecallEvent?.itemName ?? recallItemDoc?.name ?? "Recall item";
      ui.notifications?.info?.(
        `Recalled ${recalledName} with ${itemName} (${res.chargesRemaining ?? 0} charges remaining).`,
      );
      this.render({ force: false });
    }
    catch (err) {
      this.#state = prevState;
      console.error("pf1-next | Failed to recall spell slot:", err);
      ui.notifications?.warn?.(`Could not recall spell slot: ${err?.message ?? "unexpected error"}`);
      this.render({ force: false });
    }
    finally {
      this.#busy = false;
      if (target && "disabled" in target) target.disabled = prevDisabled;
    }
  }

  static #onClear() {
    this.#state = clearMetamagicOverlay(this.#state);
    this.render({ force: false });
  }

  async #commitMetamagic({ castImmediately }) {
    if (this.#busy) return;
    if (this.actor?.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can cast or save metamagic for this character.");
      return;
    }

    const liveProfile = this.#syncLiveResourcesToState();
    const spellClass = this.#spellDoc ? classifySpellProfile(this.#spellDoc, this.actor) : null;
    if (spellClass?.requiresExplicitClassification) {
      ui.notifications?.warn?.(spellClass.ambiguityReason ?? "Spellcasting profile requires explicit classification.");
      return;
    }
    const preSelectedSpellId = this.#state.selectedSpellId;
    const preOverlay = preSelectedSpellId ? this.#state.overlaysBySpellId?.[preSelectedSpellId] : null;
    const hasPendingMetamagic = Boolean(
      (preOverlay?.appliedMetamagicKeys?.length ?? 0) > 0
      || (preOverlay?.appliedMetamagic?.length ?? 0) > 0
      || preOverlay?.activeRodId,
    );
    if (hasPendingMetamagic && (spellClass?.isSpellLike === true || spellClass?.isAlchemyExtract === true)) {
      ui.notifications?.warn?.(
        spellClass.isSpellLike
          ? "Spell-like abilities cannot use standard metamagic feats or metamagic rods."
          : "Alchemist extracts cannot use standard metamagic feats or metamagic rods.",
      );
      return;
    }
    const preRodId = preOverlay?.activeRodId ?? null;
    if (preRodId) {
      const liveRodDoc = this.actor?.items?.get?.(preRodId)
        ?? Array.from(this.actor?.items ?? []).find((i) => String(i.id) === String(preRodId));
      if (!liveRodDoc) {
        ui.notifications?.warn?.("Selected metamagic rod is no longer in inventory.");
        return;
      }
    }

    const vm = prepareMetamagicDrawerContext(this.#state);
    if (!vm.legal) {
      ui.notifications?.warn?.(vm.activeError?.message ?? "Metamagic combination is not legal.");
      return;
    }

    this.#busy = true;
    const actionButtons = Array.from(
      this.element?.querySelectorAll?.('[data-action="confirmMetamagic"], [data-action="castMetamagicNow"]') ?? [],
    );
    const prevDisabled = actionButtons.map((btn) => Boolean(btn.disabled));
    for (const btn of actionButtons) btn.disabled = true;

    try {
      const activeFeatRows = vm.featRows.filter((r) => r.active);
      const activeFeats = activeFeatRows.map((r) => r.shortLabel);
      const activeFeatKeys = activeFeatRows.map((r) => r.key);
      const activeRod = vm.activeRodName;
      const selectedSpellId = this.#state.selectedSpellId;
      const activeOverlay = selectedSpellId ? this.#state.overlaysBySpellId?.[selectedSpellId] : null;
      const activeRodId = activeOverlay?.activeRodId ?? null;
      const heightenTargetLevel = activeOverlay?.heightenTargetLevel ?? null;
      const rodDoc = activeRodId
        ? (this.actor?.items?.get?.(activeRodId) ?? Array.from(this.actor?.items ?? []).find((i) => String(i.id) === String(activeRodId)))
        : null;
      const activeRodState = activeRodId
        ? (this.#state.rods ?? []).find((r) => String(r.id) === String(activeRodId)) ?? null
        : null;

      if (activeRodId && !rodDoc) {
        ui.notifications?.warn?.("Selected metamagic rod is no longer in inventory.");
        return;
      }
      if (castImmediately && activeRodId && rodDoc) {
        const liveRodUses = Number(rodDoc.system?.uses?.value ?? rodDoc.system?.uses?.max ?? 0);
        if (liveRodUses <= 0) {
          ui.notifications?.warn?.(`${rodDoc.name} has 0 charges remaining.`);
          return;
        }
      }

      const effectiveMetamagicKeys = Array.from(new Set([
        ...activeFeatKeys,
        ...(activeRodState?.metamagic ? [normalizeMetamagicKey(activeRodState.metamagic)] : []),
      ]));
      const manualEffects = effectiveMetamagicKeys
        .filter((k) => !AUTO_APPLIED_METAMAGIC_KEYS.has(k))
        .map((k) => formatMetamagicShortName(k));
      const manualNote = manualEffects.length > 0
        ? ` — apply ${manualEffects.join(", ")} ${manualEffects.length === 1 ? "effect" : "effects"} manually`
        : "";

      const mods = [...activeFeats, ...(activeRod ? [String(activeRod)] : [])];
      const spellName = vm.spell?.name ?? "Spell";
      const displayLabel = mods.length > 0 ? `${mods.join(", ")} ${spellName}` : spellName;
      const baseLevel = Number(vm.spell?.baseLevel ?? this.#spellDoc?.system?.level ?? 0);
      const slOffset = vm.effectiveDcSpellLevel - baseLevel;
      const summaryLabel = mods.length > 0
        ? `${mods.join(", ")} (${vm.effectiveSlotLabel} slot, Save DC level ${vm.effectiveDcSpellLevel}, ${vm.castingTimeLabel}${manualNote})`
        : "";
      const pf1NextMetamagic = mods.length > 0
        ? {
            appliedMetamagic: activeFeats,
            appliedMetamagicKeys: effectiveMetamagicKeys,
            manualEffects,
            activeRodId,
            activeRodName: activeRod,
            heightenTargetLevel,
            effectiveSlotLevel: vm.effectiveSlotLevel,
            effectiveDcSpellLevel: vm.effectiveDcSpellLevel,
            castingTimeLabel: vm.castingTimeLabel,
            slOffset,
            summaryLabel,
          }
        : null;

      // Verify spontaneous effective slot OR prepared cast availability BEFORE calling native use()
      const usesSpellPoints = Boolean(liveProfile?.doc?.system?.spellPoints?.enabled);
      const isAtWill = Boolean(this.#spellDoc?.system?.atWill);
      if (castImmediately && this.#state?.casterType === "spontaneous" && liveProfile && !usesSpellPoints && !isAtWill) {
        const effSlotEntry = getSlotEntryForLevel(liveProfile.spells, vm.effectiveSlotLevel);
        if (!effSlotEntry || (typeof effSlotEntry.value === "number" && effSlotEntry.value <= 0)) {
          ui.notifications?.warn?.(`No ${vm.effectiveSlotLabel}-level spell slots remaining to cast ${displayLabel}.`);
          return;
        }
      }
      if (castImmediately && this.#state?.casterType !== "spontaneous" && this.#spellDoc && !usesSpellPoints && !isAtWill) {
        const prepVal = this.#spellDoc.system?.preparation?.value;
        if (typeof prepVal === "number" && prepVal <= 0) {
          ui.notifications?.warn?.(`No prepared casts of ${displayLabel} remaining.`);
          return;
        }
      }

      // Cast path: pass resolved metamagic payload into native `spell.use(...)` so ActionUse applies
      // Save DC `slOffset`, checks/spends the effective spontaneous slot level, and annotates the spell card!
      // Cancel/refusal returns early with NO flag write and NO rod charge debit.
      let castUseRes = null;
      if (castImmediately && this.#spellDoc && typeof this.#spellDoc.use === "function") {
        const useOpts = pf1NextMetamagic
          ? { slOffset: String(slOffset), pf1NextMetamagic, pf1NextSpellCard: true }
          : { pf1NextSpellCard: true };
        castUseRes = await this.#spellDoc.use(useOpts);
        const hasError = Boolean(castUseRes && typeof castUseRes === "object" && (castUseRes.err || castUseRes.error));
        if (castUseRes == null || castUseRes === false || hasError) {
          if (hasError) {
            const reason = typeof castUseRes.err === "string"
              ? castUseRes.err
              : (typeof castUseRes.error === "string" ? castUseRes.error : castUseRes.err?.message ?? castUseRes.error?.message ?? "refused");
            ui.notifications?.warn?.(`Could not cast ${displayLabel}: ${reason}`);
          }
          else {
            ui.notifications?.info?.(`Cancelled casting ${displayLabel}.`);
          }
          return;
        }
      }

      // Persist metamagic overlay plan on the spell (rehydrated automatically when drawer reopens)
      if (this.#spellDoc && typeof this.#spellDoc.setFlag === "function") {
        try {
          await this.#spellDoc.setFlag("pf1-next", "metamagicOverlay", {
            appliedMetamagic: activeFeats,
            appliedMetamagicKeys: activeFeatKeys,
            activeRodId,
            activeRodName: activeRod,
            heightenTargetLevel,
            effectiveSlotLevel: vm.effectiveSlotLevel,
            effectiveDcSpellLevel: vm.effectiveDcSpellLevel,
            castingTimeLabel: vm.castingTimeLabel,
          });
        }
        catch (flagErr) {
          console.error("pf1-next | Failed to persist metamagic overlay flag:", flagErr);
          if (!castImmediately) {
            ui.notifications?.warn?.(`Could not save metamagic plan: ${flagErr?.message ?? "unexpected error"}`);
            return;
          }
          ui.notifications?.warn?.(`Cast ${displayLabel}, but could not save metamagic overlay flag.`);
        }
      }

      let rodChargesNote = "";
      if (castImmediately && rodDoc && mods.length > 0) {
        if (castUseRes?.rodDebited === true) {
          const remaining = Number(castUseRes.rodRemainingUses ?? rodDoc.system?.uses?.value ?? 0);
          rodChargesNote = ` (${rodDoc.name}: ${remaining} charges left)`;
        }
        else {
          const curUses = Number(rodDoc.system?.uses?.value ?? rodDoc.system?.uses?.max ?? 1);
          const nextUses = Math.max(0, curUses - 1);
          try {
            await persistDocumentField(this.actor, rodDoc, "system.uses.value", nextUses);
            rodChargesNote = ` (${rodDoc.name}: ${nextUses} charges left)`;
          }
          catch (rodErr) {
            console.error("pf1-next | Failed to debit metamagic rod charge:", rodErr);
            ui.notifications?.warn?.(`Cast ${displayLabel}, but could not debit ${rodDoc.name} charge.`);
          }
        }
      }

      if (castImmediately && this.#spellDoc && typeof this.#spellDoc.use === "function") {
        if (mods.length > 0) {
          let slotNote;
          if (isAtWill) {
            slotNote = `at-will cast (${vm.effectiveSlotLabel} effective slot)`;
          }
          else if (usesSpellPoints) {
            const observedCost = castUseRes?.shared?.totalChargeCost;
            const rawDefaultCost = typeof this.#spellDoc?.getDefaultChargeCost === "function"
              ? Number(this.#spellDoc.getDefaultChargeCost())
              : NaN;
            const zeroSpCost = observedCost === 0
              || (observedCost === undefined && (
                rawDefaultCost === 0
                || String(this.#spellDoc?.system?.spellPoints?.cost ?? "").trim() === "0"
              ));
            slotNote = zeroSpCost
              ? `0 spell points spent (${vm.effectiveSlotLabel} effective slot)`
              : (typeof observedCost === "number" && observedCost > 0
                  ? `${observedCost} spell ${observedCost === 1 ? "point" : "points"} spent (${vm.effectiveSlotLabel} effective slot)`
                  : `spell points spent (${vm.effectiveSlotLabel} effective slot)`);
          }
          else if (this.#state?.casterType === "spontaneous") {
            slotNote = `${vm.effectiveSlotLabel} slot spent`;
          }
          else {
            slotNote = `prepared cast spent (${vm.effectiveSlotLabel} effective slot)`;
          }
          ui.notifications?.info?.(
            `Cast ${displayLabel} (${slotNote}, Save DC level ${vm.effectiveDcSpellLevel}, ${vm.castingTimeLabel}${manualNote})${rodChargesNote}.`,
          );
        }
        else {
          ui.notifications?.info?.(`Cast ${displayLabel}.`);
        }
      }
      else {
        const rodHint = rodDoc ? " Rod charges are spent when you click Cast Now." : "";
        ui.notifications?.info?.(
          `Saved prepared metamagic plan for ${displayLabel} (${vm.effectiveSlotLabel} slot, Save DC level ${vm.effectiveDcSpellLevel}, ${vm.castingTimeLabel}${manualNote}).${rodHint}`,
        );
      }

      await this.close();
    }
    catch (err) {
      console.error("pf1-next | Metamagic commit failed:", err);
      ui.notifications?.warn?.(`Metamagic action failed: ${err?.message ?? "unexpected error"}`);
    }
    finally {
      this.#busy = false;
      for (let i = 0; i < actionButtons.length; i += 1) {
        actionButtons[i].disabled = prevDisabled[i] ?? false;
      }
    }
  }

  static async #onConfirm() {
    // Prepared casters save the prepared plan WITHOUT calling `use()`; spontaneous casters cast immediately!
    const castImmediately = this.#state?.casterType === "spontaneous";
    await this.#commitMetamagic({ castImmediately });
  }

  static async #onCastNow() {
    await this.#commitMetamagic({ castImmediately: true });
  }

  static #onClose() {
    this.close();
  }
}

/* -------------------------------------------------------------------------- */
/*  GM-Only Illusion Disbelief Tracker (On-Demand Click-to-Open)              */
/* -------------------------------------------------------------------------- */

export class AltDisbeliefTrackerAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #managerState;
  #uiState;
  #markerId;
  #placeableDoc;
  #persistState;
  #rng;
  #busy = false;
  #activeTab = "observers";
  #observerPage = 1;

  constructor(markerId, managerState, options = {}) {
    const safeKey = String(markerId ?? "illusion").replaceAll(/[^a-zA-Z0-9_-]/g, "_");
    super({ ...options, id: options.id ?? `pf1alt-disbelief-tracker-${safeKey}` });
    this.#markerId = String(markerId ?? "");
    this.#managerState = managerState ?? { markers: {}, contingencies: {}, round: 1 };
    this.#placeableDoc = options.placeableDoc ?? null;
    this.#persistState = typeof options.persistState === "function" ? options.persistState : null;
    this.#rng = options.rng;
    const isGm = Boolean(options.isGm ?? globalThis.game?.user?.isGM);
    this.#uiState = openDisbeliefTracker(createDisbeliefTrackerState(), {
      isGm,
      markerId: this.#markerId,
      interaction: "click",
      selectedObserverIds: options.selectedObserverIds ?? [],
    });
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1n-app", "is-shell-managed", "pf1alt-next-window", "pf1alt-disbelief-window", ALT_SHEET_DEFAULT_THEME],
    tag: "div",
    window: {
      title: "Disbelief Tracker",
      resizable: false,
      minimizable: false,
    },
    position: {
      width: 520,
      height: "auto",
    },
    actions: {
      setBeliefState: AltDisbeliefTrackerAppPF.#onSetBeliefState,
      rollObserverDisbelief: AltDisbeliefTrackerAppPF.#onRollObserverDisbelief,
      rollInformedDisbelief: AltDisbeliefTrackerAppPF.#onRollInformedDisbelief,
      applyIncontrovertibleProof: AltDisbeliefTrackerAppPF.#onApplyIncontrovertibleProof,
      rollBatchDisbelief: AltDisbeliefTrackerAppPF.#onRollBatchDisbelief,
      switchDisbeliefTab: AltDisbeliefTrackerAppPF.#onSwitchTab,
      setDisbeliefPage: AltDisbeliefTrackerAppPF.#onSetPage,
      closeDisbeliefTracker: AltDisbeliefTrackerAppPF.#onClose,
    },
  };

  static PARTS = {
    tracker: {
      template: DISBELIEF_TRACKER_TEMPLATE,
    },
  };

  get managerState() {
    return this.#managerState;
  }

  get uiState() {
    return this.#uiState;
  }

  async render(options = {}) {
    const isGm = Boolean(globalThis.game?.user?.isGM);
    if (!isGm) {
      globalThis.ui?.notifications?.warn?.("Disbelief Tracker is GM-only.");
      return this;
    }
    return super.render(options);
  }

  async _prepareContext() {
    const isGm = Boolean(globalThis.game?.user?.isGM);
    const marker = this.#managerState?.markers?.[this.#markerId] ?? null;
    const baseCtx = prepareDisbeliefTrackerContext({
      isGm,
      marker,
      isOpen: this.#uiState.open,
      selectedObserverIds: this.#uiState.selectedObserverIds,
    });
    const pagedObservers = paginateItems(baseCtx.observers ?? [], this.#observerPage, 3, "observers");
    this.#observerPage = pagedObservers.page;
    const activeTab = this.#activeTab === "notes" && baseCtx.hasMetaDetails ? "notes" : "observers";
    // Return a shallow extensible copy so Foundry v14 HandlebarsApplicationMixin can attach `partId`.
    return {
      ...baseCtx,
      pagedObservers,
      activeTab,
      isObserversTab: activeTab === "observers",
      isNotesTab: activeTab === "notes",
    };
  }

  async #commitAction(action) {
    if (this.#busy) return;
    const isGm = Boolean(globalThis.game?.user?.isGM);
    if (!isGm) return;
    this.#busy = true;
    try {
      const next = dispatchDisbeliefTrackerAction(this.#managerState, this.#uiState, true, action);
      if (!next.authorized) return;
      this.#managerState = next.managerState;
      this.#uiState = next.uiState;

      if (!this.#uiState.open) {
        await this.close();
        return;
      }

      if (this.#persistState) {
        await this.#persistState(this.#managerState);
      }

      // Register marker privately for GM HUD without leaking `isFigmentMarker`, `figmentMarkerId`,
      // or other players' `figmentOpacityByObserver` onto public Tile/Token document flags!
      // Sync ONLY a neutral per-user alpha map (`viewerAlpha`) via Foundry `==` force-replace.
      const marker = this.#managerState?.markers?.[this.#markerId];
      if (marker && this.#placeableDoc) {
        registerPrivateFigmentPlaceable(this.#placeableDoc, marker.id);
        if (typeof this.#placeableDoc.update === "function") {
          const users = Array.from(globalThis.game?.users ?? []);
          const opacityByUser = projectFigmentOpacityByUser(marker, users);
          await this.#placeableDoc.update({
            "flags.pf1-next.==viewerAlpha": opacityByUser,
          });
        }
      }
      syncCanvasFigmentOpacities();

      if (this.rendered) {
        await this.render({ force: true });
      }
    }
    finally {
      this.#busy = false;
    }
  }

  static async #onSetBeliefState(_event, target) {
    const observerId = target?.dataset?.observerId;
    const beliefState = target?.dataset?.beliefState;
    if (!observerId || !beliefState) return;
    if (!ILLUSION_BELIEF_STATES.includes(beliefState)) return;
    await this.#commitAction({
      type: "setBeliefState",
      observerId,
      beliefState,
    });
  }

  static async #onRollObserverDisbelief(_event, target) {
    const observerId = target?.dataset?.observerId;
    if (!observerId) return;
    await this.#commitAction({
      type: "rollObserverDisbelief",
      observerId,
      ...(this.#rng === undefined ? {} : { rng: this.#rng }),
    });
  }

  static async #onRollInformedDisbelief(_event, target) {
    const observerId = target?.dataset?.observerId;
    if (!observerId) return;
    await this.#commitAction({
      type: "rollInformedDisbelief",
      observerId,
      ...(this.#rng === undefined ? {} : { rng: this.#rng }),
    });
  }

  static async #onApplyIncontrovertibleProof(_event, target) {
    const observerId = target?.dataset?.observerId;
    if (!observerId) return;
    await this.#commitAction({
      type: "applyIncontrovertibleProof",
      observerId,
    });
  }

  static #onSwitchTab(_event, target) {
    const tab = target?.dataset?.tab;
    if (tab !== "observers" && tab !== "notes") return;
    this.#activeTab = tab;
    this.render({ force: false });
  }

  static #onSetPage(_event, target) {
    const delta = Number(target?.dataset?.delta ?? 0);
    if (!Number.isFinite(delta) || delta === 0) return;
    this.#observerPage = Math.max(1, this.#observerPage + Math.trunc(delta));
    this.render({ force: false });
  }

  static async #onRollBatchDisbelief() {
    const isGm = Boolean(globalThis.game?.user?.isGM);
    const marker = this.#managerState?.markers?.[this.#markerId] ?? null;
    const ctx = prepareDisbeliefTrackerContext({
      isGm,
      marker,
      isOpen: this.#uiState.open,
      selectedObserverIds: this.#uiState.selectedObserverIds,
    });
    if (!ctx.batchTargetIds.length) return;
    await this.#commitAction({
      type: "rollBatchDisbelief",
      observerIds: ctx.batchTargetIds,
      ...(this.#rng === undefined ? {} : { rng: this.#rng }),
    });
  }

  static #onClose() {
    this.close();
  }
}

/* -------------------------------------------------------------------------- */
/*  Tracked Manual Damage & Healing Popover (± HP)                            */
/* -------------------------------------------------------------------------- */

const HP_ADJUST_POPOVER_TEMPLATE = "systems/pf1-next/templates/ux-next/hp-adjust-popover.hbs";

export class AltHpAdjustPopoverPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #actor;
  #mode = "damage";
  #amountInput = "";
  #damageType = "untyped";
  #resolveDefenses = true;
  #isMagicalHealing = true;
  #dualHeal = true;
  #reason = "";
  #busy = false;
  #abortController = null;

  constructor(actor, options = {}) {
    const safeKey = String(actor?.uuid ?? actor?.id ?? "actor").replaceAll(/[^a-zA-Z0-9_-]/g, "_");
    super({ ...options, id: options.id ?? `pf1alt-hp-adjust-${safeKey}` });
    this.#actor = actor;
    const defaultDualHeal = globalThis.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "dualHeal");
    if (typeof defaultDualHeal === "boolean") this.#dualHeal = defaultDualHeal;
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1n-app", "pf1-next-app", "pf1-next-hp-adjust-app"],
    tag: "div",
    window: {
      title: "Adjust Hit Points",
      resizable: false,
      minimizable: false,
    },
    position: { width: 360, height: "auto" },
    actions: {
      setMode: AltHpAdjustPopoverPF.#onSetMode,
      bumpAmount: AltHpAdjustPopoverPF.#onBumpAmount,
      apply: AltHpAdjustPopoverPF.#onApply,
      close: AltHpAdjustPopoverPF.#onClose,
    },
  };

  static PARTS = {
    body: {
      template: HP_ADJUST_POPOVER_TEMPLATE,
    },
  };

  #isPrivateAuditTarget() {
    const actor = this.#actor;
    if (!actor) return true;
    const isNpcType = String(actor.type ?? "").toLowerCase() === "npc";
    const hasPlayerOwner = actor.hasPlayerOwner === true;
    const isHidden = Boolean(
      actor.token?.hidden
      || actor.token?.document?.hidden
      || (typeof actor.getActiveTokens === "function"
        && actor.getActiveTokens().some((t) => Boolean(t?.document?.hidden ?? t?.hidden))),
    );
    return isNpcType || !hasPlayerOwner || isHidden;
  }

  #buildActorSnapshot() {
    const actor = this.#actor;
    const hp = actor?.system?.attributes?.hp ?? {};
    const isNpc = this.#isPrivateAuditTarget();
    const extracted = actor ? extractActorDefenses(actor) : null;
    const defenses = extracted
      ? {
          ...(extracted.dr.length > 0 ? { dr: extracted.dr } : {}),
          ...(extracted.energyResistance.length > 0 ? { energyResistance: extracted.energyResistance } : {}),
          ...(extracted.energyImmunity.length > 0 ? { energyImmunity: extracted.energyImmunity } : {}),
          ...(extracted.energyVulnerability.length > 0 ? { energyVulnerability: extracted.energyVulnerability } : {}),
          ...(extracted.hardness > 0 ? { hardness: extracted.hardness } : {}),
          ...(extracted.isObject ? { isObject: true } : {}),
          ...(extracted.incorporeal ? { incorporeal: true } : {}),
          ...(extracted.swarmSize ? { swarmSize: extracted.swarmSize } : {}),
          ...(extracted.regeneration ? { regeneration: extracted.regeneration } : {}),
          ...(extracted.creatureTypes?.includes("undead") ? { isUndead: true } : {}),
          ...(extracted.creatureTypes?.length > 0 ? { creatureTypes: extracted.creatureTypes } : {}),
          ...(extracted.immunePrecision ? { immunePrecision: true } : {}),
          ...(extracted.immuneCritical ? { immuneCritical: true } : {}),
          ...(extracted.saveFeatures ? { saveFeatures: extracted.saveFeatures } : {}),
        }
      : undefined;

    return {
      actorId: String(actor?.id ?? ""),
      name: String(actor?.name ?? "Actor"),
      isNpc,
      hpCurrent: Number(hp.value ?? 0),
      hpMax: Number(hp.max ?? hp.value ?? 0),
      hpTemp: Number(hp.temp ?? 0),
      hpNonlethal: Number(hp.nonlethal ?? 0),
      isBleeding: Boolean(actor?.statuses?.has?.("bleed")),
      bleedAmount: Number(actor?.flags?.["pf1-next"]?.bleedAmount ?? 0),
      dualHeal: this.#dualHeal,
      defenses,
    };
  }

  #computePreview(snapshot) {
    const parsed = Number.parseInt(String(this.#amountInput ?? "").trim(), 10);
    return previewTrackedHpAdjustment(snapshot, {
      mode: this.#mode,
      amount: parsed,
      damageType: this.#damageType,
      resolveDefenses: this.#mode === "damage" ? this.#resolveDefenses : false,
      isMagicalHealing: this.#isMagicalHealing,
      dualHeal: this.#dualHeal,
      reason: this.#reason,
    });
  }

  async _prepareContext() {
    const snapshot = this.#buildActorSnapshot();
    const preview = this.#computePreview(snapshot);
    const applyLabels = {
      damage: "Apply Damage",
      heal: "Apply Healing",
      nonlethal: "Apply Nonlethal",
      "temp-hp": "Set Temp HP",
    };
    const thresholdBadge = preview.nonlethalTransition.conditionToApply === "unconscious"
      ? "Warning: Nonlethal exceeds HP (Unconscious)"
      : (preview.nonlethalTransition.conditionToApply === "staggered"
          ? "Warning: Nonlethal equals HP (Staggered)"
          : null);

    return {
      actorId: snapshot.actorId,
      actorName: snapshot.name,
      isDamage: this.#mode === "damage",
      isHeal: this.#mode === "heal",
      isNonlethal: this.#mode === "nonlethal",
      isTempHp: this.#mode === "temp-hp",
      showDamageOptions: this.#mode === "damage",
      amountInput: this.#amountInput,
      damageTypes: HP_ADJUST_DAMAGE_TYPES.map((dt) => ({
        ...dt,
        selected: dt.value === this.#damageType,
      })),
      resolveDefenses: this.#resolveDefenses,
      isMagicalHealing: this.#isMagicalHealing,
      dualHeal: this.#dualHeal,
      reason: this.#reason,
      preview,
      showTempPreview: preview.before.temp !== preview.after.temp || preview.after.temp > 0,
      showNonlethalPreview: preview.before.nonlethal !== preview.after.nonlethal || preview.after.nonlethal > 0,
      thresholdBadge,
      applyButtonLabel: applyLabels[this.#mode] ?? "Apply",
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#abortController?.abort();
    this.#abortController = new AbortController();
    const signal = this.#abortController.signal;
    const root = this.element;
    if (!root) return;

    const amountEl = root.querySelector('input[name="amount"]');
    amountEl?.addEventListener("input", (ev) => {
      this.#amountInput = String(ev.target?.value ?? "");
      this.#syncPreviewDom();
    }, { signal });
    amountEl?.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      void AltHpAdjustPopoverPF.#onApply.call(this);
    }, { signal });

    root.querySelector('select[name="damageType"]')?.addEventListener("change", (ev) => {
      this.#damageType = String(ev.target?.value ?? "untyped");
      this.#syncPreviewDom();
    }, { signal });

    root.querySelector('input[name="resolveDefenses"]')?.addEventListener("change", (ev) => {
      this.#resolveDefenses = Boolean(ev.target?.checked);
      this.#syncPreviewDom();
    }, { signal });

    root.querySelector('input[name="isMagicalHealing"]')?.addEventListener("change", (ev) => {
      this.#isMagicalHealing = Boolean(ev.target?.checked);
      this.#syncPreviewDom();
    }, { signal });

    root.querySelector('input[name="dualHeal"]')?.addEventListener("change", (ev) => {
      this.#dualHeal = Boolean(ev.target?.checked);
      this.#syncPreviewDom();
    }, { signal });

    root.querySelector('input[name="reason"]')?.addEventListener("input", (ev) => {
      this.#reason = String(ev.target?.value ?? "");
    }, { signal });
  }

  async close(options) {
    this.#abortController?.abort();
    this.#abortController = null;
    return super.close(options);
  }

  #syncPreviewDom() {
    const root = this.element;
    if (!root) return;
    const snapshot = this.#buildActorSnapshot();
    const preview = this.#computePreview(snapshot);
    const applyBtn = root.querySelector('[data-action="apply"]');
    if (applyBtn) applyBtn.disabled = !preview.valid;
    const previewBox = root.querySelector(".pf1-hp-adjust-preview");
    if (!previewBox) return;
    previewBox.classList.toggle("is-invalid", !preview.valid);
    if (!preview.valid) {
      previewBox.textContent = preview.validationError ?? "Enter a positive whole number.";
      return;
    }
    const parts = [`HP ${preview.before.hp} → ${preview.after.hp} / ${preview.after.max}`];
    if (preview.before.temp !== preview.after.temp || preview.after.temp > 0) {
      parts.push(`Temp ${preview.before.temp} → ${preview.after.temp}`);
    }
    if (preview.before.nonlethal !== preview.after.nonlethal || preview.after.nonlethal > 0) {
      parts.push(`NL ${preview.before.nonlethal} → ${preview.after.nonlethal}`);
    }
    if (preview.defenseSummary) parts.push(preview.defenseSummary);
    if (preview.bleedCleared) parts.push("Stops active Bleed");
    if (preview.nonlethalTransition.conditionToApply === "unconscious") parts.push("Unconscious");
    else if (preview.nonlethalTransition.conditionToApply === "staggered") parts.push("Staggered");
    previewBox.textContent = parts.join(" · ");
  }

  static #onSetMode(_event, target) {
    const mode = target?.dataset?.mode;
    if (mode !== "damage" && mode !== "heal" && mode !== "nonlethal" && mode !== "temp-hp") return;
    this.#mode = mode;
    this.render({ force: true });
  }

  static #onBumpAmount(_event, target) {
    const delta = Math.trunc(Number(target?.dataset?.delta ?? 0));
    if (!Number.isFinite(delta) || delta <= 0) return;
    const cur = Math.trunc(Number(this.#amountInput || 0));
    const next = (Number.isFinite(cur) && cur > 0 ? cur : 0) + delta;
    this.#amountInput = String(next);
    const inputEl = this.element?.querySelector?.('input[name="amount"]');
    if (inputEl) inputEl.value = this.#amountInput;
    this.#syncPreviewDom();
  }

  static async #onApply() {
    if (this.#busy) return;
    const actor = this.#actor;
    const isGM = Boolean(globalThis.game?.user?.isGM);
    if (!actor || (!isGM && actor.isOwner !== true)) {
      globalThis.ui?.notifications?.warn?.("Only the GM or owner can adjust HP for this actor.");
      return;
    }

    const snapshot = this.#buildActorSnapshot();
    const preview = this.#computePreview(snapshot);
    if (!preview.valid) {
      globalThis.ui?.notifications?.warn?.(preview.validationError ?? "Enter a positive whole number.");
      return;
    }

    this.#busy = true;
    try {
      let applyOptionsOut = null;
      switch (preview.mode) {
        case "temp-hp":
          if (preview.tempHpReplaced && typeof actor.update === "function") {
            await actor.update({ "system.attributes.hp.temp": preview.after.temp });
          }
          break;
        case "damage":
          if (typeof actor.applyDamage === "function") {
            applyOptionsOut = {
              resolveDefenses: this.#resolveDefenses,
              damageInstances: [{ amount: preview.rawAmount, damageType: preview.damageType }],
            };
            await actor.applyDamage(preview.rawAmount, applyOptionsOut);
          }
          else if (typeof actor.update === "function") {
            await actor.update({
              "system.attributes.hp.value": preview.after.hp,
              "system.attributes.hp.temp": preview.after.temp,
            });
          }
          break;
        case "heal":
          if (typeof actor.applyDamage === "function") {
            applyOptionsOut = {
              dualHeal: this.#dualHeal,
              mundaneHealing: !this.#isMagicalHealing,
            };
            await actor.applyDamage(-preview.rawAmount, applyOptionsOut);
          }
          else if (typeof actor.update === "function") {
            await actor.update({
              "system.attributes.hp.value": preview.after.hp,
              "system.attributes.hp.nonlethal": preview.after.nonlethal,
            });
          }
          break;
        case "nonlethal":
          if (typeof actor.applyDamage === "function") {
            applyOptionsOut = {
              asNonlethal: true,
              resolveDefenses: false,
            };
            await actor.applyDamage(preview.rawAmount, applyOptionsOut);
          }
          else if (typeof actor.update === "function") {
            await actor.update({
              "system.attributes.hp.value": preview.after.hp,
              "system.attributes.hp.nonlethal": preview.after.nonlethal,
            });
          }
          break;
      }

      // Build the audit card strictly from ACTUAL post-apply actor snapshots so it NEVER diverges from live `applyDamage`!
      const afterSnapshot = this.#buildActorSnapshot();
      const actualAfter = {
        hp: afterSnapshot.hpCurrent,
        max: afterSnapshot.hpMax,
        temp: afterSnapshot.hpTemp,
        nonlethal: afterSnapshot.hpNonlethal,
      };
      const actualTempConsumed = Math.max(0, preview.before.temp - actualAfter.temp);
      const actualHpLoss = Math.max(0, preview.before.hp - actualAfter.hp);
      const actualHpGain = Math.max(0, actualAfter.hp - preview.before.hp);
      const actualNonlethalGain = Math.max(0, actualAfter.nonlethal - preview.before.nonlethal);
      const actualNonlethalHealed = Math.max(0, preview.before.nonlethal - actualAfter.nonlethal);
      let observedEffectiveAmount = Math.max(0, actualAfter.temp - preview.before.temp);
      switch (preview.mode) {
        case "damage":
          observedEffectiveAmount = typeof applyOptionsOut?.defenseBreakdown?.totalDamage === "number"
            ? Math.max(0, Math.floor(applyOptionsOut.defenseBreakdown.totalDamage))
            : actualHpLoss + actualTempConsumed;
          break;
        case "heal":
          observedEffectiveAmount = actualHpGain > 0 ? actualHpGain : actualNonlethalHealed;
          break;
        case "nonlethal":
          observedEffectiveAmount = actualNonlethalGain + actualHpLoss + actualTempConsumed;
          break;
        default:
          break;
      }
      const actualDefenseReduction = preview.mode === "damage" && this.#resolveDefenses
        ? preview.rawAmount - observedEffectiveAmount
        : preview.defenseReduction;
      let actualDefenseSummary = preview.defenseSummary;
      if (preview.mode === "damage" && this.#resolveDefenses) {
        if (actualDefenseReduction > 0) {
          actualDefenseSummary = `Defenses absorbed ${actualDefenseReduction} (${preview.rawAmount} -> ${observedEffectiveAmount})`;
        }
        else if (actualDefenseReduction < 0) {
          actualDefenseSummary = `Vulnerability amplified by +${Math.abs(actualDefenseReduction)} (${preview.rawAmount} -> ${observedEffectiveAmount})`;
        }
        else {
          actualDefenseSummary = null;
        }
      }
      const actualAuditPreview = {
        ...preview,
        effectiveAmount: observedEffectiveAmount,
        defenseReduction: actualDefenseReduction,
        defenseSummary: actualDefenseSummary,
        after: actualAfter,
        tempConsumed: actualTempConsumed,
        nonlethalOverflowLethal: preview.mode === "nonlethal" ? actualHpLoss : preview.nonlethalOverflowLethal,
        nonlethalTransition: applyOptionsOut?.nonlethalTransition ?? preview.nonlethalTransition,
        bleedCleared: typeof applyOptionsOut?.bleedStopped === "boolean"
          ? applyOptionsOut.bleedStopped
          : (preview.bleedCleared && !afterSnapshot.isBleeding),
        tempHpReplaced: preview.mode === "temp-hp" ? actualAfter.temp > preview.before.temp : preview.tempHpReplaced,
      };

      const gmPrivacyMode = globalThis.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "showNpcDcAndAc") !== "always";
      const isPrivateTarget = this.#isPrivateAuditTarget();
      const audit = formatTrackedHpAuditCard(snapshot, actualAuditPreview, { gmPrivacyMode, viewer: "gm" });
      if (typeof ChatMessage !== "undefined" && typeof ChatMessage.create === "function") {
        const mustWhisperGmOnly = Boolean(audit.whisperToGmOnly || (gmPrivacyMode && isPrivateTarget));
        let whisper = [];
        if (mustWhisperGmOnly) {
          if (typeof ChatMessage.getWhisperRecipients === "function") {
            whisper = ChatMessage.getWhisperRecipients("GM").map((u) => (typeof u === "string" ? u : u?.id)).filter(Boolean);
          }
          if (whisper.length === 0) {
            whisper = Array.from(globalThis.game?.users ?? [])
              .filter((u) => Boolean(u?.isGM) && Boolean(u?.id))
              .map((u) => u.id);
          }
          // Fail closed: never leak private NPC / GM-villain / hidden-token HP audit cards into public chat!
          if (whisper.length === 0) {
            await this.close();
            return;
          }
        }
        await ChatMessage.create({
          content: audit.html,
          ...(whisper.length > 0 ? { whisper } : {}),
          flags: {
            "pf1-next": {
              isHpAuditCard: true,
              mode: preview.mode,
              actorId: snapshot.actorId,
            },
          },
        });
      }

      await this.close();
    }
    catch (err) {
      console.error("pf1-next | Tracked HP adjustment failed:", err);
      globalThis.ui?.notifications?.warn?.(`HP adjustment failed: ${err?.message ?? "unexpected error"}`);
    }
    finally {
      this.#busy = false;
    }
  }

  static #onClose() {
    this.close();
  }
}
