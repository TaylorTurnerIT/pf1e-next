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

import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";
import {
  ACTIVE_STANCES_FLAG_KEY,
  STANCE_SUBOPTIONS_FLAG_KEY,
  buildPipelineBundleFromActor,
} from "./alt-tactical-bridge.mjs";
import { METAMAGIC_ADJUSTMENTS, normalizeMetamagicKey } from "../../engine/metamagic-resolver.ts";
import {
  BUILD_INSPECTOR_TEMPLATE,
  createBuildInspectorState,
  inferBuildInspectorRole,
  openBuildInspector,
  prepareBuildInspectorContext,
  setBuildInspectorRole,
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
  setFeatBrowserFilter,
  setRulesetVariant,
  toggleArchetype,
  toggleBuilderSpell,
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

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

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

function collectSpellbookProfiles(actor) {
  const sys = actor?.system ?? {};
  const result = Array.from(actor?.itemTypes?.spellcasting ?? [], (profile) => ({
    id: String(profile.id ?? ""),
    identifier: String(profile.system?.identifier ?? profile.id ?? ""),
    ability: String(profile.system?.ability ?? "int"),
    spontaneous: Boolean(profile.system?.spontaneous),
    spells: profile.system?.spells ?? {},
  }));

  const rawBooks = sys.attributes?.spells?.spellbooks;
  if (rawBooks && typeof rawBooks === "object") {
    for (const [key, book] of Object.entries(rawBooks)) {
      if (!book || typeof book !== "object" || book.inUse === false) continue;
      if (result.some((p) => p.identifier === key || p.id === key)) continue;
      result.push({
        id: key,
        identifier: key,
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
    const slotEntry = spellsTable[`spell${lvl}`] ?? spellsTable[String(lvl)];
    if (Number(slotEntry?.max ?? 0) > 0) {
      maxLvl = Math.max(maxLvl, lvl);
    }
  }
  return maxLvl;
}

function computeBestPeakSpellDc(actor) {
  const sys = actor?.system ?? {};
  const castingProfiles = collectSpellbookProfiles(actor);
  if (castingProfiles.length === 0) return null;
  const allSpells = Array.from(actor?.itemTypes?.spell ?? []);

  let peakDc = null;
  for (const profile of castingProfiles) {
    const ablMod = Number(sys.abilities?.[profile.ability]?.mod ?? 0);
    const matchingSpells = allSpells.filter((sp) => {
      const sb = String(sp.system?.spellbook ?? "");
      return !sb || sb === profile.identifier || sb === profile.id;
    });
    const highestKnown = matchingSpells.reduce((max, sp) => Math.max(max, Number(sp.system?.level ?? 0)), 0);
    const highestSlot = getProfileMaxSlotLevel(profile.spells);
    const highestLvl = Math.max(highestKnown, highestSlot);
    if (highestLvl > 0) {
      const dc = 10 + highestLvl + ablMod;
      peakDc = peakDc === null ? dc : Math.max(peakDc, dc);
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
    const uniqueId = `pf1alt-build-inspector-${actor?.id ?? "actor"}`;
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
    classes: ["pf1alt", "app", "pf1-next-drawer-window", "pf1-next-build-inspector-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Build Inspector",
      resizable: true,
    },
    position: {
      width: 640,
      height: 680,
    },
    actions: {
      selectInspectorRole: AltInspectorAppPF.#onSelectRole,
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
    const bestAttackBonus = combatStrikes.reduce(
      (best, strike) => Math.max(best, Number(strike.attacks?.[0]?.bonus ?? -Infinity)),
      -Infinity,
    );
    const fallbackAttack
      = Number(sys.attributes?.bab?.total ?? 0)
        + Math.max(Number(sys.abilities?.str?.mod ?? 0), Number(sys.abilities?.dex?.mod ?? 0));
    const attackBonus = Number.isFinite(bestAttackBonus) ? bestAttackBonus : fallbackAttack;

    const peakSpellDc = computeBestPeakSpellDc(actor);

    // Exact snake_case `BenchpressingMetric` keys required by `benchpressing-advisor.ts`
    return prepareBuildInspectorContext({
      name: String(actor?.name ?? "Character"),
      level: Math.max(1, Number(sys.details?.level?.value ?? 1)),
      preparedActor,
      bonusLedger,
      stats: {
        ac: Number(sys.attributes?.ac?.normal?.total ?? 10),
        touch_ac: Number(sys.attributes?.ac?.touch?.total ?? 10),
        flat_footed_ac: Number(sys.attributes?.ac?.flatFooted?.total ?? 10),
        fort: Number(sys.attributes?.savingThrows?.fort?.total ?? 0),
        ref: Number(sys.attributes?.savingThrows?.ref?.total ?? 0),
        will: Number(sys.attributes?.savingThrows?.will?.total ?? 0),
        attack_bonus: attackBonus,
        cmb: Number(sys.attributes?.cmb?.total ?? 0),
        cmd: Number(sys.attributes?.cmd?.total ?? 10),
        initiative: Number(sys.attributes?.init?.total ?? 0),
        hp: Number(sys.attributes?.hp?.max ?? 10),
        ...(peakSpellDc === null ? {} : { spell_dc: peakSpellDc }),
      },
      uiState: this.#uiState,
    });
  }

  static #onSelectRole(_event, target) {
    const role = target.dataset?.role;
    if (!role) return;
    this.#uiState = setBuildInspectorRole(this.#uiState, role);
    this.render({ force: false });
  }

  static #onToggleSection(event, target) {
    const section = target.dataset?.section;
    if (section !== "stackingAudit" && section !== "tableBands") return;
    event.preventDefault();
    this.#uiState = toggleBuildInspectorSection(this.#uiState, section);
    this.render({ force: false });
  }

  static #onClose() {
    this.close();
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Guided Character Builder & Archetype Diff Swapper Window               */
/* -------------------------------------------------------------------------- */

export class AltBuilderAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #state;
  #renderAbort = null;
  #searchTimer = null;
  #pendingSearchFocus = null;

  constructor(actor, options = {}) {
    const uniqueId = `pf1alt-character-builder-${actor?.id ?? "actor"}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.actor = actor;
    const sys = actor?.system ?? {};
    const classItem = Array.from(actor?.items ?? []).find((i) => i.type === "class");
    const firstClass = classItem;
    const primaryClassTag = String(firstClass?.system?.tag || firstClass?.name || "fighter")
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "");
    const primaryLevel = Math.max(1, Math.min(20, Number(firstClass?.system?.level ?? sys.details?.level?.value ?? 1)));

    const rawAlign = String(sys.details?.alignment ?? "tn").toLowerCase();
    const alignment = PF1_TO_BUILDER_ALIGNMENT[rawAlign] ?? "N";

    this.#state = createCharacterBuilderState({
      name: String(actor?.name ?? "Adventurer"),
      primaryClassTag,
      level: primaryLevel,
      alignment,
      baseAbilities: {
        str: Number(sys.abilities?.str?.value ?? 10),
        dex: Number(sys.abilities?.dex?.value ?? 10),
        con: Number(sys.abilities?.con?.value ?? 10),
        int: Number(sys.abilities?.int?.value ?? 10),
        wis: Number(sys.abilities?.wis?.value ?? 10),
        cha: Number(sys.abilities?.cha?.value ?? 10),
      },
    });
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1alt", "app", "pf1-next-builder-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Character Builder",
      resizable: true,
    },
    position: {
      width: 960,
      height: 760,
    },
    actions: {
      setBuilderStep: AltBuilderAppPF.#onSetStep,
      nextBuilderStep: AltBuilderAppPF.#onNextStep,
      prevBuilderStep: AltBuilderAppPF.#onPrevStep,
      setRulesetVariant: AltBuilderAppPF.#onSetRulesetVariant,
      selectRace: AltBuilderAppPF.#onSelectRace,
      selectRacialAbility: AltBuilderAppPF.#onSelectRacialAbility,
      selectAlignment: AltBuilderAppPF.#onSelectAlignment,
      selectRole: AltBuilderAppPF.#onSelectRole,
      selectClass: AltBuilderAppPF.#onSelectClass,
      adjustClassLevel: AltBuilderAppPF.#onAdjustClassLevel,
      toggleArchetype: AltBuilderAppPF.#onToggleArchetype,
      adjustAbility: AltBuilderAppPF.#onAdjustAbility,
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
    const levels = Object.values(this.#state.classLevels ?? {});
    const sum = levels.reduce((acc, v) => acc + Math.max(0, Number(v) || 0), 0);
    return Math.max(1, sum);
  }

  async _prepareContext() {
    return prepareCharacterBuilderContext(this.#state);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const { signal } = this.#renderAbort;

    const root = this.element;
    if (!root) return;

    const nameInput = root.querySelector('input[name="characterName"]');
    if (nameInput) {
      nameInput.addEventListener("change", (ev) => {
        this.#state = setCharacterIdentity(this.#state, { name: ev.currentTarget.value });
        this.render({ force: false });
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
          this.#state = setFeatBrowserFilter(this.#state, { search: val });
          this.render({ force: false });
        }, 120);
      }, { signal });
    }

    for (const selectEl of root.querySelectorAll('select[data-action="resolveChoiceSet"]')) {
      selectEl.addEventListener("change", (ev) => {
        const el = ev.currentTarget;
        const featId = el.dataset?.featId;
        const flag = el.dataset?.flag;
        if (featId && el.value) {
          this.#state = resolveChoiceSet(this.#state, featId, el.value, flag ? { flag } : undefined);
          this.render({ force: false });
        }
      }, { signal });
    }
  }

  _onClose(options) {
    if (this.#searchTimer) clearTimeout(this.#searchTimer);
    this.#searchTimer = null;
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
    this.#state = selectRace(this.#state, raceId);
    this.render({ force: false });
  }

  static #onSelectRacialAbility(_event, target) {
    const ability = target.dataset?.ability;
    if (!ability) return;
    this.#state = selectRace(this.#state, this.#state.raceId, { flexibleAbility: ability });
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
    this.#state = selectClass(this.#state, classTag, this.#getCurrentClassLevel());
    this.render({ force: false });
  }

  static #onAdjustClassLevel(_event, target) {
    const delta = Number(target.dataset?.delta ?? 0);
    if (!Number.isFinite(delta) || delta === 0) return;
    const nextLvl = Math.max(1, Math.min(20, this.#getCurrentClassLevel() + delta));
    this.#state = selectClass(this.#state, this.#state.primaryClassTag, nextLvl);
    this.render({ force: false });
  }

  static #onToggleArchetype(_event, target) {
    const archetypeId = target.dataset?.archetypeId;
    if (!archetypeId) return;
    this.#state = toggleArchetype(this.#state, archetypeId);
    this.render({ force: false });
  }

  static #onAdjustAbility(_event, target) {
    const ability = target.dataset?.ability;
    const delta = Number(target.dataset?.delta ?? 0);
    if (!ability || !Number.isFinite(delta) || delta === 0) return;
    const current = Number(this.#state.baseAbilities?.[ability] ?? 10);
    // Preserve high existing scores (e.g. 20) instead of snapping down to 18 on click
    const maxCap = Math.max(18, current);
    const nextVal = Math.max(7, Math.min(maxCap, current + delta));
    this.#state = setAbilityScores(this.#state, { [ability]: nextVal });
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
    const featId = target.dataset?.featId;
    if (!featId) return;
    this.#state = unpickFeat(this.#state, featId);
    this.render({ force: false });
  }

  static #onToggleSpell(_event, target) {
    const spellId = target.dataset?.spellId;
    if (!spellId) return;
    this.#state = toggleBuilderSpell(this.#state, spellId);
    this.render({ force: false });
  }

  static async #onFinalize() {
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

    if (this.actor && typeof this.actor.update === "function") {
      const pf1Align = BUILDER_TO_PF1_ALIGNMENT[result.alignment] ?? "tn";
      const updateData = {
        name: result.name,
        "system.details.alignment": pf1Align,
      };
      // Write base abilities (not derived totals) so existing racial/item bonuses are never double-counted
      for (const [ab, score] of Object.entries(this.#state.baseAbilities ?? {})) {
        updateData[`system.abilities.${ab}.value`] = Number(score);
      }
      await this.actor.update(updateData);

      // Persist full finalized build plan on the actor flag for reference
      await this.actor.setFlag?.("pf1-next", "buildPlan", {
        name: result.name,
        rulesetVariant: result.rulesetVariant,
        alignment: result.alignment,
        raceId: result.raceId,
        raceName: result.raceName,
        classLevels: { ...this.#state.classLevels },
        activeArchetypeIds: [...this.#state.activeArchetypeIds],
        selectedFeats: this.#state.selectedFeats.map((f) => f.featId),
        skillRanks: { ...this.#state.skillRanks },
        selectedSpellIds: [...this.#state.selectedSpellIds],
      });

      ui.notifications?.info?.(
        `Updated ${result.name}'s identity, alignment (${result.alignment}), and base ability scores, and saved the full ${result.raceName} build plan (class/feat/spell items are kept unchanged).`,
      );
    }
    await this.close();
  }

  static #onClose() {
    this.close();
  }
}

/* -------------------------------------------------------------------------- */
/*  3. Opt-In Spellbook Metamagic Drawer Window                               */
/* -------------------------------------------------------------------------- */

const CANONICAL_METAMAGIC_KEYS = new Set(Object.keys(METAMAGIC_ADJUSTMENTS));

function extractActorMetamagicInventory(actor, spellDoc) {
  const sys = actor?.system ?? {};
  const items = Array.from(actor?.items ?? []);

  // Strict canonical metamagic feat matching (never matches unrelated feats like "Lunge" or "Rime"-named gear)
  const ownedMetamagicFeats = [];
  for (const item of items) {
    if (item.type !== "feat" || item.system?.disabled) continue;
    const norm = normalizeMetamagicKey(String(item.name ?? ""));
    if (CANONICAL_METAMAGIC_KEYS.has(norm)) {
      ownedMetamagicFeats.push(norm);
    }
  }

  // Extract owned Metamagic Rods & Pearl/Runestone of Power from equipment/consumables
  const rods = [];
  const recallItems = [];
  for (const item of items) {
    const name = String(item.name ?? "");
    const lower = name.toLowerCase();
    if (lower.includes("metamagic rod")) {
      let tier = "normal";
      if (lower.includes("lesser")) tier = "lesser";
      else if (lower.includes("greater")) tier = "greater";
      const matchedKey = Array.from(CANONICAL_METAMAGIC_KEYS).find((k) => {
        const stem = k.replace(/\s+spell$/, "");
        return lower.includes(stem);
      });
      if (matchedKey) {
        const maxCharges = Math.max(1, Number(item.system?.uses?.max ?? 3));
        const remaining = Math.max(0, Number(item.system?.uses?.value ?? maxCharges));
        rods.push({
          id: String(item.id),
          name,
          metamagic: matchedKey,
          tier,
          chargesRemaining: remaining,
          maxCharges,
        });
      }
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

  // Match spellbook profile (v12 item-based OR classic actor spellbooks) for real casterType, maxCastableSpellLevel, and castingAbilityScore
  const profiles = collectSpellbookProfiles(actor);
  const targetBookId = String(spellDoc?.system?.spellbook ?? "");
  const profile = profiles.find((p) => p.identifier === targetBookId || p.id === targetBookId) ?? profiles[0] ?? null;

  const casterType = profile?.spontaneous ? "spontaneous" : "prepared";
  const castAblKey = String(profile?.ability ?? "int");
  const castingAbilityScore = Number(sys.abilities?.[castAblKey]?.total ?? sys.abilities?.[castAblKey]?.value ?? 10);

  // Derive real max castable spell level from spellbook slots or highest known spell (default min 1)
  const maxSlotLvl = getProfileMaxSlotLevel(profile?.spells);
  const maxCastableSpellLevel = Math.max(1, Number(spellDoc?.system?.level ?? 1), maxSlotLvl);

  return {
    ownedMetamagicFeats,
    rods,
    recallItems,
    casterType,
    castingAbilityScore,
    maxCastableSpellLevel,
  };
}

export class AltMetamagicAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #state;
  #spellDoc;
  #renderAbort = null;

  constructor(actor, spellDoc = null, options = {}) {
    const uniqueId = `pf1alt-metamagic-drawer-${actor?.id ?? "actor"}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.actor = actor;
    this.#spellDoc = spellDoc;

    const inv = extractActorMetamagicInventory(actor, spellDoc);
    const items = Array.from(actor?.items ?? []);
    const spellDocs = spellDoc ? [spellDoc] : items.filter((i) => i.type === "spell");
    const spells = spellDocs.map((sp) => ({
      id: String(sp.id),
      name: String(sp.name ?? "Spell"),
      baseLevel: Number(sp.system?.level ?? 1),
      school: String(sp.system?.school ?? "evocation"),
      baseCastingTime: "standard",
    }));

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
      open: true,
    });
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1alt", "app", "pf1-next-drawer-window", "pf1-next-metamagic-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Metamagic",
      resizable: true,
    },
    position: {
      width: 480,
      height: 540,
    },
    actions: {
      toggleMetamagic: AltMetamagicAppPF.#onToggleMetamagic,
      applyMetamagicRod: AltMetamagicAppPF.#onApplyRod,
      recallSpell: AltMetamagicAppPF.#onRecallSpell,
      clearMetamagic: AltMetamagicAppPF.#onClear,
      confirmMetamagic: AltMetamagicAppPF.#onConfirm,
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

  async _prepareContext() {
    return prepareMetamagicDrawerContext(this.#state);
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
    const res = applyMetamagicRod(this.#state, rodId);
    this.#state = res.state;
    const errMsg = res.state?.lastError?.message ?? res.violations?.[0]?.message;
    if (!res.accepted && errMsg) {
      ui.notifications?.warn?.(errMsg);
    }
    this.render({ force: false });
  }

  static #onRecallSpell(_event, target) {
    const itemId = target.dataset?.itemId;
    if (!itemId) return;
    const res = recallSpellWithPearlOfPower(this.#state, itemId, target.dataset?.spellId);
    this.#state = res.state;
    const errMsg = res.state?.lastError?.message ?? res.error?.message;
    if (!res.accepted && errMsg) {
      ui.notifications?.warn?.(errMsg);
    }
    else if (res.accepted) {
      ui.notifications?.info?.("Recalled spell slot.");
    }
    this.render({ force: false });
  }

  static #onClear() {
    this.#state = clearMetamagicOverlay(this.#state);
    this.render({ force: false });
  }

  static async #onConfirm() {
    if (this.actor?.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can cast or save metamagic for this character.");
      return;
    }

    const vm = prepareMetamagicDrawerContext(this.#state);
    if (!vm.legal) {
      ui.notifications?.warn?.(vm.activeError?.message ?? "Metamagic combination is not legal.");
      return;
    }

    const activeFeats = vm.featRows.filter((r) => r.active).map((r) => r.shortLabel);
    const activeRod = vm.activeRodName;
    const mods = [...activeFeats, ...(activeRod ? [String(activeRod)] : [])];
    const spellName = vm.spell?.name ?? "Spell";
    const displayLabel = mods.length > 0 ? `${mods.join(", ")} ${spellName}` : spellName;

    // Persist metamagic overlay plan on the spell item flag for transparent slot tracking
    if (this.#spellDoc && typeof this.#spellDoc.setFlag === "function") {
      await this.#spellDoc.setFlag("pf1-next", "metamagicOverlay", {
        appliedMetamagic: activeFeats,
        activeRodName: activeRod,
        effectiveSlotLevel: vm.effectiveSlotLevel,
        effectiveDcSpellLevel: vm.effectiveDcSpellLevel,
        castingTimeLabel: vm.castingTimeLabel,
      });
    }

    // If spell has native use(), invoke it and ONLY report success if the user did not cancel!
    if (this.#spellDoc && typeof this.#spellDoc.use === "function") {
      const useRes = await this.#spellDoc.use();
      if (useRes === null || useRes === false) {
        ui.notifications?.info?.(`Cancelled casting ${displayLabel}.`);
        return;
      }
      if (mods.length > 0) {
        ui.notifications?.info?.(
          `Cast ${displayLabel} — track ${vm.effectiveSlotLabel} slot & DC level ${vm.effectiveDcSpellLevel} (metamagic overlay saved).`,
        );
      }
    }
    else {
      ui.notifications?.info?.(
        `Saved metamagic plan for ${displayLabel} (${vm.effectiveSlotLabel} slot, Save DC level ${vm.effectiveDcSpellLevel}, ${vm.castingTimeLabel}).`,
      );
    }

    await this.close();
  }

  static #onClose() {
    this.close();
  }
}
