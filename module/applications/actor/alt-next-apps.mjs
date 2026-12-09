/**
 * PF1e-Next Interactive ApplicationV2 Windows launched from the Alt Sheet:
 *  - `AltInspectorAppPF`: Role-Aware Build Inspector & Stacking/Errata Audit
 *  - `AltBuilderAppPF`: 5-Step Guided Character Builder & Archetype Diff Swapper
 *  - `AltMetamagicAppPF`: Opt-In Spellbook Metamagic Drawer
 *
 * All three render the canonical PF1e-Next templates in the cool grey/steel-blue `theme-default`.
 */

import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";
import { buildPipelineBundleFromActor } from "./alt-tactical-bridge.mjs";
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

/* -------------------------------------------------------------------------- */
/*  1. Role-Aware Build Inspector Window                                      */
/* -------------------------------------------------------------------------- */

export class AltInspectorAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #uiState;

  constructor(actor, options = {}) {
    super(options);
    this.actor = actor;
    const initialRole = options.role ?? inferBuildInspectorRole(this.#extractActorClasses());
    this.#uiState = openBuildInspector(
      setBuildInspectorRole(createBuildInspectorState(), initialRole),
      "click",
    );
  }

  static DEFAULT_OPTIONS = {
    id: "pf1alt-build-inspector",
    classes: ["pf1alt", "app", "pf1-next-drawer-window", "pf1-next-build-inspector-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Build Inspector",
      resizable: true,
    },
    position: {
      width: 620,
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

  #extractActorClasses() {
    const classes = {};
    for (const item of Array.from(this.actor?.items ?? [])) {
      if (item.type === "class") {
        const tag = String(item.system?.tag || item.name || item.id).toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
        classes[tag] = Number(item.system?.level ?? 1);
      }
    }
    return classes;
  }

  async _prepareContext() {
    const actor = this.actor;
    const sys = actor?.system ?? {};
    const activeFlags = actor?.getFlag?.("pf1-next", "activeStances");
    const activeStances = new Set(Array.isArray(activeFlags) ? activeFlags : []);
    const { preparedActor, unifiedStrikes } = buildPipelineBundleFromActor(actor, activeStances);

    const bestStrike = unifiedStrikes.find((s) => s.category !== "maneuver") ?? null;
    const primaryAttack
      = bestStrike?.attacks?.[0]?.bonus
        ?? (Number(sys.attributes?.bab?.total ?? 0) + Math.max(Number(sys.abilities?.str?.mod ?? 0), Number(sys.abilities?.dex?.mod ?? 0)));

    // Estimate peak spell DC if actor has spellcasting
    let peakSpellDc = null;
    const castingProfiles = Array.from(actor?.itemTypes?.spellcasting ?? []);
    if (castingProfiles.length > 0) {
      const highestSpell = Array.from(actor?.itemTypes?.spell ?? []).reduce(
        (max, sp) => Math.max(max, Number(sp.system?.level ?? 0)),
        0,
      );
      const bestAbility = castingProfiles.reduce((best, prof) => {
        const ablKey = prof.system?.ability ?? "int";
        return Math.max(best, Number(sys.abilities?.[ablKey]?.mod ?? 0));
      }, 0);
      if (highestSpell > 0) {
        peakSpellDc = 10 + highestSpell + bestAbility;
      }
    }

    return prepareBuildInspectorContext({
      name: String(actor?.name ?? "Character"),
      level: Math.max(1, Number(sys.details?.level?.value ?? 1)),
      preparedActor,
      bonusLedger: preparedActor.stage3.ledger,
      stats: {
        ac: Number(sys.attributes?.ac?.normal?.total ?? 10),
        touchAc: Number(sys.attributes?.ac?.touch?.total ?? 10),
        flatFootedAc: Number(sys.attributes?.ac?.flatFooted?.total ?? 10),
        fort: Number(sys.attributes?.savingThrows?.fort?.total ?? 0),
        ref: Number(sys.attributes?.savingThrows?.ref?.total ?? 0),
        will: Number(sys.attributes?.savingThrows?.will?.total ?? 0),
        primaryAttack,
        cmb: Number(sys.attributes?.cmb?.total ?? 0),
        cmd: Number(sys.attributes?.cmd?.total ?? 10),
        initiative: Number(sys.attributes?.init?.total ?? 0),
        hp: Number(sys.attributes?.hp?.max ?? 10),
        ...(peakSpellDc === null ? {} : { spellDc: peakSpellDc }),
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

  constructor(actor, options = {}) {
    super(options);
    this.actor = actor;
    const sys = actor?.system ?? {};
    const classItem = Array.from(actor?.items ?? []).find((i) => i.type === "class");
    const classTag = String(classItem?.system?.tag || classItem?.name || "fighter").toLowerCase().replaceAll(/[^a-z0-9]+/g, "");
    const alignmentRaw = String(sys.details?.alignment ?? "ng").toUpperCase();
    const validAlignments = ["LG", "NG", "CG", "LN", "N", "CN", "LE", "NE", "CE"];
    const alignment = validAlignments.includes(alignmentRaw) ? alignmentRaw : "NG";

    this.#state = createCharacterBuilderState({
      characterName: String(actor?.name ?? "Adventurer"),
      level: Math.max(1, Math.min(20, Number(sys.details?.level?.value ?? 1))),
      alignment,
      classTag,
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
    id: "pf1alt-character-builder",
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
    return `Character Builder — ${this.#state?.characterName ?? this.actor?.name ?? "Adventurer"}`;
  }

  async _prepareContext() {
    return prepareCharacterBuilderContext(this.#state);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;

    const nameInput = root.querySelector('input[name="characterName"]');
    if (nameInput) {
      nameInput.addEventListener("change", (ev) => {
        this.#state = setCharacterIdentity(this.#state, { characterName: ev.currentTarget.value });
        this.render({ force: false });
      });
    }

    const searchInput = root.querySelector('input[name="featSearch"]');
    if (searchInput) {
      searchInput.addEventListener("input", (ev) => {
        this.#state = setFeatBrowserFilter(this.#state, { search: ev.currentTarget.value });
        this.render({ force: false });
      });
    }

    for (const selectEl of root.querySelectorAll('select[data-action="resolveChoiceSet"]')) {
      selectEl.addEventListener("change", (ev) => {
        const el = ev.currentTarget;
        const featId = el.dataset?.featId;
        const flag = el.dataset?.flag;
        if (featId && el.value) {
          this.#state = resolveChoiceSet(this.#state, featId, el.value, flag);
          this.render({ force: false });
        }
      });
    }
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
    this.#state = selectRace(this.#state, this.#state.raceId, ability);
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
    this.#state = setCharacterIdentity(this.#state, { role });
    this.render({ force: false });
  }

  static #onSelectClass(_event, target) {
    const classTag = target.dataset?.classTag;
    if (!classTag) return;
    this.#state = selectClass(this.#state, classTag, this.#state.classLevel);
    this.render({ force: false });
  }

  static #onAdjustClassLevel(_event, target) {
    const delta = Number(target.dataset?.delta ?? 0);
    if (!Number.isFinite(delta) || delta === 0) return;
    const nextLvl = Math.max(1, Math.min(20, Number(this.#state.classLevel ?? 1) + delta));
    this.#state = selectClass(this.#state, this.#state.classTag, nextLvl);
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
    const nextVal = Math.max(7, Math.min(18, current + delta));
    this.#state = setAbilityScores(this.#state, { [ability]: nextVal });
    this.render({ force: false });
  }

  static #onAdjustSkillRank(_event, target) {
    const skill = target.dataset?.skill;
    const delta = Number(target.dataset?.delta ?? 0);
    if (!skill || !Number.isFinite(delta) || delta === 0) return;
    const current = Number(this.#state.skillRanks?.[skill] ?? 0);
    const nextVal = Math.max(0, Math.min(this.#state.classLevel ?? 1, current + delta));
    this.#state = allocateSkillRanks(this.#state, { [skill]: nextVal });
    this.render({ force: false });
  }

  static #onFilterFeatStatus(_event, target) {
    const status = target.dataset?.status;
    if (!status) return;
    this.#state = setFeatBrowserFilter(this.#state, { status });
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
    const result = finalizeBuilderToActorSpec(this.#state);
    if (!result.ok) {
      ui.notifications?.warn?.(`Cannot finalize build: ${result.blockingReasons.join("; ")}`);
      return;
    }

    const spec = result.spec;
    if (this.actor && typeof this.actor.update === "function") {
      const updateData = {
        name: spec.name,
        "system.details.alignment": String(spec.alignment ?? "ng").toLowerCase(),
      };
      for (const [ab, score] of Object.entries(spec.totalAbilities ?? {})) {
        updateData[`system.abilities.${ab}.value`] = Number(score);
      }
      await this.actor.update(updateData);
      ui.notifications?.info?.(`Applied Character Builder plan to ${spec.name} (${spec.classSummary} Lv ${spec.level}).`);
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

export class AltMetamagicAppPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #state;
  #spellDoc;

  constructor(actor, spellDoc = null, options = {}) {
    super(options);
    this.actor = actor;
    this.#spellDoc = spellDoc;

    const items = Array.from(actor?.items ?? []);
    const ownedFeats = items
      .filter((i) => i.type === "feat" && /metamagic|empower|maximize|quicken|extend|persistent|dazing|rime|solid shadows|fleeting|conceal|heighten|selective|reach/i.test(String(i.name ?? "")))
      .map((i) => String(i.name));

    const spells = spellDoc
      ? [
          {
            id: String(spellDoc.id),
            name: String(spellDoc.name ?? "Spell"),
            baseLevel: Number(spellDoc.system?.level ?? 1),
            school: String(spellDoc.system?.school ?? "evocation"),
            baseCastingTime: "standard",
          },
        ]
      : items
          .filter((i) => i.type === "spell")
          .slice(0, 20)
          .map((sp) => ({
            id: String(sp.id),
            name: String(sp.name ?? "Spell"),
            baseLevel: Number(sp.system?.level ?? 1),
            school: String(sp.system?.school ?? "evocation"),
            baseCastingTime: "standard",
          }));

    this.#state = createMetamagicDrawerState({
      spells,
      selectedSpellId: spellDoc ? String(spellDoc.id) : (spells[0]?.id ?? null),
      ownedMetamagicFeats: ownedFeats,
      maxCastableSpellLevel: 9,
      castingAbilityScore: 20,
      open: true,
    });
  }

  static DEFAULT_OPTIONS = {
    id: "pf1alt-metamagic-drawer",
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
    const selectEl = this.element?.querySelector('select[data-action="setHeightenLevel"]');
    if (selectEl) {
      selectEl.addEventListener("change", (ev) => {
        const lvl = Number(ev.currentTarget.value);
        if (Number.isInteger(lvl)) {
          this.#state = setHeightenTargetLevel(this.#state, lvl);
          this.render({ force: false });
        }
      });
    }
  }

  static #onToggleMetamagic(_event, target) {
    const key = target.dataset?.metamagic;
    if (!key) return;
    this.#state = applyMetamagicToggle(this.#state, key);
    this.render({ force: false });
  }

  static #onApplyRod(_event, target) {
    const rodId = target.dataset?.rodId || null;
    this.#state = applyMetamagicRod(this.#state, rodId);
    this.render({ force: false });
  }

  static #onRecallSpell(_event, target) {
    const itemId = target.dataset?.itemId;
    if (!itemId) return;
    this.#state = recallSpellWithPearlOfPower(this.#state, itemId, target.dataset?.spellId);
    this.render({ force: false });
  }

  static #onClear() {
    this.#state = clearMetamagicOverlay(this.#state);
    this.render({ force: false });
  }

  static async #onConfirm() {
    const vm = prepareMetamagicDrawerContext(this.#state);
    if (!vm.legal) {
      ui.notifications?.warn?.(vm.activeError?.message ?? "Metamagic combination is not legal.");
      return;
    }
    const activeFeats = vm.featRows.filter((r) => r.active).map((r) => r.shortLabel);
    const label = activeFeats.length > 0 ? `${activeFeats.join(", ")} ${vm.spell?.name ?? "Spell"}` : (vm.spell?.name ?? "Spell");
    if (this.#spellDoc && typeof this.#spellDoc.use === "function") {
      await this.#spellDoc.use();
    }
    else if (typeof ChatMessage !== "undefined") {
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        content: `<div class="pf1-next-card"><header class="pf1-next-card__header"><div class="pf1-next-card__title-group"><h3 class="pf1-next-card__title">${label}</h3><p class="pf1-next-card__subtitle">${vm.effectiveSlotLabel} Slot · Save DC Level ${vm.effectiveDcSpellLevel} · ${vm.castingTimeLabel}</p></div></header></div>`,
      });
    }
    ui.notifications?.info?.(`Prepared/Cast ${label} (${vm.effectiveSlotLabel} slot).`);
    await this.close();
  }

  static #onClose() {
    this.close();
  }
}
