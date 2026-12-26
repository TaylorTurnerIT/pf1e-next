/**
 * PF1e-Next Alt Sheet Attack Dialog (Foundry VTT v14 ApplicationV2)
 *
 * Hardened state & UX invariants:
 * - Per-actor unique window ID (`pf1alt-attack-dialog-{actorId}`) with cached `title`
 * - Tri-state flanking override (`null` = live auto, `true` = manual ON, `false` = manual OFF)
 * - Live canvas hooks (`targetToken`, `updateToken`, `controlToken`) cleaned up on close
 * - Recomputes live tactical geometry AND reads live input values inside `#onConfirmAttack`
 * - In-place preview patching on `input` (never re-renders on blur to swallow Roll clicks)
 * - Draft stance toggles with RAW mutual exclusivity (Cancel discards; Confirm commits)
 * - Shared defaults with Shift+Click fast-roll (`buildDefaultAttackFormState`)
 */

import { SYSTEM_PATH } from "../../const.mjs";
import * as PF1CONST from "../../const.mjs";
import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";
import { buildRollOptionsDockViewModel } from "../../ux-next/sheets/roll-options-dock.ts";
import {
  buildReachPivotChip,
  evaluateZeroAmmoContinuity,
  filterStancesForStrike,
  prepareAttackSubmissionPlan,
} from "../../ux-next/sheets/friction-helpers.ts";
import {
  ACTIVE_STANCES_FLAG_KEY,
  STANCE_SUBOPTIONS_FLAG_KEY,
  buildDefaultAttackFormState,
  buildPipelineBundleFromActor,
  computeAttackDialogPreview,
  computeCombinedRoutinePreview,
  evaluateLiveTacticalSituation,
  executeCombinedRoutineRoll,
  executeStrikeAttackRoll,
  findActorCompatibleAmmo,
  hasTrackedMagazine,
  refreshAutoAttackFormState,
  toggleStanceWithExclusivity,
} from "./alt-tactical-bridge.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function sanitizeWindowKey(actor) {
  return String(actor?.uuid ?? actor?.id ?? "actor").replaceAll(/[^a-zA-Z0-9_-]/g, "_");
}

function isRelevantTokenUpdate(changes) {
  if (!changes || typeof changes !== "object") return true;
  const tacticalKeys = ["x", "y", "elevation", "level", "width", "height", "hidden", "disposition", "light", "detectionModes"];
  for (const key of tacticalKeys) {
    if (key in changes) return true;
  }
  const delta = changes.delta;
  if (delta && typeof delta === "object") {
    if ("effects" in delta || "items" in delta) return true;
    const sys = delta.system;
    if (sys && typeof sys === "object") {
      if (sys.attributes?.conditions || sys.attributes?.ac || sys.traits) return true;
    }
  }
  return false;
}

export class AltAttackDialogPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #strikeId;
  #strikeLabel;
  #strikeAvailable = true;
  #mode;
  #attackIndex;
  #activeStances;
  #stancesDirty = false;
  #stanceSuboptions;
  #gripOverrides;
  #tactical;
  #formState;
  #sheet;
  #renderAbort = null;
  #hookIds = [];
  #liveRenderTimer = null;
  #pendingFocus = null;
  #rolling = false;
  #closing = false;

  constructor({ actor, strikeId, mode = "full", attackIndex = 0, activeStances, gripOverrides, sheet } = {}, options = {}) {
    const uniqueId = `pf1alt-attack-dialog-${sanitizeWindowKey(actor)}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.actor = actor;
    this.#strikeId = strikeId;
    this.#mode = mode;
    this.#attackIndex = Number.isInteger(attackIndex) ? attackIndex : 0;
    this.#sheet = sheet ?? null;
    this.#gripOverrides = { ...gripOverrides };
    this.#activeStances = new Set(activeStances);
    this.#stanceSuboptions = { ...actor?.getFlag?.("pf1-next", STANCE_SUBOPTIONS_FLAG_KEY) };

    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides, this.#stanceSuboptions);
    const routine = this.#findRoutine(bundle);
    const strike = routine ? routine.primaryStrike : this.#findStrike(bundle.unifiedStrikes);
    this.#strikeAvailable = this.#isCombinedRoutineMode() ? Boolean(routine) : Boolean(strike);
    this.#strikeLabel = routine ? routine.label : (strike?.label ?? "Weapon Unavailable");
    this.#tactical = evaluateLiveTacticalSituation({
      actor: this.actor,
      strike,
      activeStances: this.#activeStances,
    });
    this.#formState = buildDefaultAttackFormState(this.#tactical, strike, this.actor, this.#activeStances);
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1n-app", "is-shell-managed", "pf1alt-attack-dialog-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Attack Options",
      resizable: true,
    },
    position: {
      width: 560,
      height: "auto",
    },
    actions: {
      toggleSituational: AltAttackDialogPF.#onToggleSituational,
      toggleFlankingOverride: AltAttackDialogPF.#onToggleFlankingOverride,
      resetFlankingAuto: AltAttackDialogPF.#onResetFlankingAuto,
      toggleDialogStance: AltAttackDialogPF.#onToggleDialogStance,
      pivotReachStrike: AltAttackDialogPF.#onPivotReachStrike,
      enableLungePivot: AltAttackDialogPF.#onEnableLungePivot,
      quickTargetToken: AltAttackDialogPF.#onQuickTargetToken,
      confirmAttack: AltAttackDialogPF.#onConfirmAttack,
      cancelAttack: AltAttackDialogPF.#onCancelAttack,
    },
  };

  static PARTS = {
    body: {
      template: `${SYSTEM_PATH}/templates/actors/alt/apps/alt-attack-dialog.hbs`,
    },
  };

  get title() {
    if (!this.#strikeAvailable) return "Attack — Weapon Unavailable";
    if (this.#mode === "combined-natural" || this.#mode === "combined-mixed") {
      return this.#strikeLabel;
    }
    let modeSuffix = "Attack";
    if (this.#mode === "full") modeSuffix = "Full Attack";
    else if (this.#mode === "maneuver") modeSuffix = "Combat Maneuver";
    return `${this.#strikeLabel} — ${modeSuffix}`;
  }

  #isCombinedRoutineMode() {
    return this.#mode === "combined-natural" || this.#mode === "combined-mixed";
  }

  #findRoutine(bundle) {
    if (this.#mode === "combined-natural") return bundle?.naturalRoutine ?? null;
    if (this.#mode === "combined-mixed") return bundle?.mixedRoutine ?? null;
    return null;
  }

  #hasSavageCharge() {
    return Array.from(this.actor?.items ?? []).some(
      (i) => !i.system?.disabled && /\bsavage\s+charge\b/i.test(String(i.name ?? "")),
    );
  }

  #planAndRebuild({ baseBundle, baseStrike, tactical }) {
    const strikeCategory = this.#isCombinedRoutineMode()
      ? "melee"
      : (baseStrike?.category === "ranged" ? "ranged" : "melee");
    const planMode = (this.#mode === "full" || this.#isCombinedRoutineMode()) ? "full" : "single";
    const strikeSourceId = baseStrike?.sourceItemId ?? baseStrike?.itemId ?? null;
    const sourceItem = strikeSourceId ? this.actor?.items?.get?.(strikeSourceId) : null;
    const rawGroups = sourceItem?.system?.weaponGroups?.total ?? sourceItem?.system?.weaponGroups?.value ?? [];
    const weaponGroups = Array.isArray(rawGroups)
      ? rawGroups
      : (rawGroups instanceof Set ? Array.from(rawGroups) : []);
    const stanceTargets = this.actor?.getFlag?.("pf1-next", "stanceTargets")
      ?? this.actor?.flags?.["pf1-next"]?.stanceTargets
      ?? {};
    const plan = prepareAttackSubmissionPlan({
      category: strikeCategory,
      mode: planMode,
      statuses: this.actor?.statuses ?? [],
      weapon: {
        label: baseStrike?.label,
        tag: sourceItem?.system?.tag,
        weaponGroups,
        weaponGrip: baseStrike?.grip ?? baseStrike?.weaponGrip,
      },
      activeStances: Array.from(this.#activeStances),
      stanceTargets,
      currentTargetUuid: tactical?.targetToken?.document?.uuid ?? tactical?.targetToken?.id ?? null,
      charge: Boolean(this.#formState?.charge),
      rulesetVariant: baseBundle?.rulesetVariant ?? "paizo_1pp",
      hasSavageCharge: this.#hasSavageCharge(),
    });
    const effectiveStances = new Set(plan.effectiveStances);
    const rebuiltBundle = buildPipelineBundleFromActor(
      this.actor,
      effectiveStances,
      this.#gripOverrides,
      this.#stanceSuboptions,
      { actionModeTag: plan.actionModeTag },
    );
    const rebuiltRoutine = this.#findRoutine(rebuiltBundle);
    const rebuiltStrike = rebuiltRoutine
      ? rebuiltRoutine.primaryStrike
      : (this.#findStrike(rebuiltBundle.unifiedStrikes) ?? baseStrike);
    return {
      plan,
      effectiveStances,
      sourceItem,
      strikeCategory,
      bundle: rebuiltBundle,
      routine: rebuiltRoutine,
      strike: rebuiltStrike,
    };
  }

  #findStrike(unifiedStrikes) {
    return (
      unifiedStrikes.find((s) => s.id === this.#strikeId)
      ?? unifiedStrikes.find((s) => s.sourceItemId === this.#strikeId)
      ?? null
    );
  }

  #captureFocusedField() {
    const root = this.element;
    if (!root || typeof document === "undefined") return;
    const active = document.activeElement;
    if (!active || typeof root.contains !== "function" || !root.contains(active)) return;
    const name = active.getAttribute?.("name");
    if (!name) return;
    this.#pendingFocus = {
      name,
      selectionStart: typeof active.selectionStart === "number" ? active.selectionStart : null,
      selectionEnd: typeof active.selectionEnd === "number" ? active.selectionEnd : null,
    };
  }

  #scheduleLiveRefresh() {
    if (this.#closing || !this.rendered || this.#rolling) return;
    if (this.#liveRenderTimer !== null) clearTimeout(this.#liveRenderTimer);
    this.#liveRenderTimer = setTimeout(() => {
      this.#liveRenderTimer = null;
      if (this.#closing || !this.rendered || this.#rolling) return;
      this.#syncLiveDomInputs();
      this.#captureFocusedField();
      this.render({ force: false });
    }, 60);
  }

  #registerLiveHooks() {
    if (this.#hookIds.length > 0 || typeof Hooks?.on !== "function") return;
    const onCanvasRefresh = () => this.#scheduleLiveRefresh();
    const onUpdateToken = (_doc, changes) => {
      if (!isRelevantTokenUpdate(changes)) return;
      this.#scheduleLiveRefresh();
    };
    const matchesActorIdentity = (candidate, reference) => {
      if (!candidate || !reference) return false;
      if (candidate.uuid && reference.uuid) return candidate.uuid === reference.uuid;
      return candidate.id !== undefined && candidate.id === reference.id;
    };
    const onUpdateActor = (updatedActor, changes) => {
      const targetActor = this.#tactical?.targetToken?.actor;
      if (!matchesActorIdentity(updatedActor, this.actor) && !matchesActorIdentity(updatedActor, targetActor)) return;
      if (changes && typeof changes === "object") {
        const sys = changes.system;
        if (sys && typeof sys === "object") {
          const relevant = Boolean(
            sys.attributes?.conditions
            || sys.attributes?.ac
            || sys.attributes?.hp
            || sys.traits,
          );
          if (!relevant) return;
        }
      }
      this.#scheduleLiveRefresh();
    };
    const onActiveEffectChange = (effect) => {
      const parentActor = effect?.target
        ?? (effect?.parent?.documentName === "Actor" ? effect.parent : effect?.parent?.parent)
        ?? effect?.parent;
      const targetActor = this.#tactical?.targetToken?.actor;
      if (!matchesActorIdentity(parentActor, this.actor) && !matchesActorIdentity(parentActor, targetActor)) return;
      this.#scheduleLiveRefresh();
    };
    const onItemChange = (item) => {
      if (!matchesActorIdentity(item?.parent, this.actor)) return;
      this.#scheduleLiveRefresh();
    };
    this.#hookIds.push(
      ["targetToken", Hooks.on("targetToken", onCanvasRefresh)],
      ["updateToken", Hooks.on("updateToken", onUpdateToken)],
      ["controlToken", Hooks.on("controlToken", onCanvasRefresh)],
      ["createToken", Hooks.on("createToken", onCanvasRefresh)],
      ["deleteToken", Hooks.on("deleteToken", onCanvasRefresh)],
      ["updateActor", Hooks.on("updateActor", onUpdateActor)],
      ["updateCombatant", Hooks.on("updateCombatant", onCanvasRefresh)],
      ["createActiveEffect", Hooks.on("createActiveEffect", onActiveEffectChange)],
      ["updateActiveEffect", Hooks.on("updateActiveEffect", onActiveEffectChange)],
      ["deleteActiveEffect", Hooks.on("deleteActiveEffect", onActiveEffectChange)],
      ["createItem", Hooks.on("createItem", onItemChange)],
      ["updateItem", Hooks.on("updateItem", onItemChange)],
      ["deleteItem", Hooks.on("deleteItem", onItemChange)],
    );
  }

  #unregisterLiveHooks() {
    if (this.#liveRenderTimer !== null) {
      clearTimeout(this.#liveRenderTimer);
      this.#liveRenderTimer = null;
    }
    if (typeof Hooks?.off === "function") {
      for (const [hookName, id] of this.#hookIds) {
        Hooks.off(hookName, id);
      }
    }
    this.#hookIds = [];
  }

  #syncLiveDomInputs() {
    const root = this.element;
    if (!root) return;
    const coverEl = root.querySelector('select[name="cover"]');
    if (coverEl) this.#formState.cover = String(coverEl.value || "none");

    const concEl = root.querySelector('select[name="concealmentPercent"]');
    if (concEl) {
      const nextConc = Number(concEl.value) || 0;
      if (nextConc !== this.#formState.concealmentPercent) {
        this.#formState.concealmentPercent = nextConc;
        this.#formState.concealmentTouched = true;
      }
    }

    const miscAtkEl = root.querySelector('input[name="miscAttack"]');
    if (miscAtkEl) this.#formState.miscAttack = Math.trunc(Number(miscAtkEl.value) || 0);

    const miscDmgEl = root.querySelector('input[name="miscDamage"]');
    if (miscDmgEl) this.#formState.miscDamage = Math.trunc(Number(miscDmgEl.value) || 0);
  }

  #patchPreviewInPlace() {
    const root = this.element;
    if (!root) return;
    const baseBundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides, this.#stanceSuboptions);
    const baseRoutine = this.#findRoutine(baseBundle);
    const baseStrike = baseRoutine ? baseRoutine.primaryStrike : this.#findStrike(baseBundle.unifiedStrikes);
    if (!baseStrike) return;

    const { effectiveStances, strike, routine } = this.#planAndRebuild({
      baseBundle,
      baseStrike,
      tactical: this.#tactical,
    });

    const preview = this.#isCombinedRoutineMode()
      ? computeCombinedRoutinePreview({
          routine,
          tactical: this.#tactical,
          formState: this.#formState,
          activeStances: effectiveStances,
          actor: this.actor,
        })
      : computeAttackDialogPreview({
          strike,
          mode: this.#mode,
          attackIndex: this.#attackIndex,
          tactical: this.#tactical,
          formState: this.#formState,
          activeStances: effectiveStances,
          actor: this.actor,
        });

    const valEl = root.querySelector(".pf1alt-atk-preview-val");
    if (valEl) valEl.textContent = preview.attackPreviewSummary;

    const dmgEl = root.querySelector(".pf1alt-atk-preview-dmg");
    if (dmgEl) dmgEl.textContent = preview.damagePreviewSummary;

    const tagsEl = root.querySelector(".pf1alt-atk-tags");
    if (tagsEl) {
      tagsEl.hidden = preview.modifierTags.length === 0;
      if (typeof document !== "undefined" && typeof tagsEl.replaceChildren === "function") {
        const nodes = preview.modifierTags.map((tag) => {
          const span = document.createElement("span");
          span.className = "pf1alt-atk-tag";
          span.textContent = tag;
          return span;
        });
        tagsEl.replaceChildren(...nodes);
      }
      else {
        tagsEl.textContent = preview.modifierTags.join(" · ");
      }
    }

    const confirmBtn = root.querySelector('[data-action="confirmAttack"]');
    const btnText = root.querySelector('[data-action="confirmAttack"] span');
    const blockedByMeleeReach = Boolean(this.#tactical?.noMeleeEnemyInReach && !this.#formState.manualRangeOverride);
    const blockedByAmmo = Boolean(preview.ammoBlocked);
    if (confirmBtn && "disabled" in confirmBtn) {
      confirmBtn.disabled = this.actor?.isOwner === false || this.#rolling || blockedByMeleeReach || blockedByAmmo;
    }
    if (btnText) {
      const effectiveAttackCount = preview.ammoBlocked
        ? preview.previewChips.length
        : (preview.fittedAttackCount ?? preview.previewChips.length);
      const isFull = this.#mode === "full" && effectiveAttackCount > 1;
      let label = `Roll Attack (${preview.attackPreviewSummary})`;
      if (blockedByMeleeReach) label = "Cannot Attack (No Enemy in Reach)";
      else if (blockedByAmmo) {
        label = preview.ammoBlockReason === "reload-required"
          ? "Cannot Attack (Reload Required)"
          : "Cannot Attack (Out of Ammo)";
      }
      else if (this.#mode === "maneuver") label = `Roll ${strike.label} (${preview.attackPreviewSummary})`;
      else if (isFull) label = `Roll Full Attack (${preview.attackPreviewSummary})`;
      btnText.textContent = label;
    }
  }

  async _prepareContext() {
    const baseBundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides, this.#stanceSuboptions);
    const baseRoutine = this.#findRoutine(baseBundle);
    const baseStrike = baseRoutine ? baseRoutine.primaryStrike : this.#findStrike(baseBundle.unifiedStrikes);
    const isCombinedMode = this.#isCombinedRoutineMode();

    this.#tactical = evaluateLiveTacticalSituation({
      actor: this.actor,
      strike: baseStrike,
      activeStances: this.#activeStances,
    });
    refreshAutoAttackFormState(this.#formState, this.#tactical, baseStrike, this.actor, this.#activeStances);

    // Run `prepareAttackSubmissionPlan` BEFORE building final strike/routine so paused stances
    // (Rapid Shot/Manyshot on single attack, Vital Strike on full attack, wrong-target Smite Evil)
    // and action mode tags NEVER bake into the previewed or rolled strike!
    const {
      plan: sharedPlan,
      effectiveStances: effectiveStancesForPreview,
      sourceItem,
      strikeCategory,
      bundle,
      routine,
      strike,
    } = this.#planAndRebuild({ baseBundle, baseStrike, tactical: this.#tactical });

    this.#strikeAvailable = isCombinedMode ? Boolean(routine) : Boolean(strike);
    this.#strikeLabel = routine ? routine.label : (strike ? strike.label : "Weapon Unavailable");

    const dockVm = buildRollOptionsDockViewModel(baseBundle.preparedActor, baseBundle.ownedStanceItems, baseBundle.rulesetVariant, {
      activeToggles: Object.fromEntries(
        Array.from(this.#activeStances, (opt) => [opt, this.#stanceSuboptions[opt] ?? true]),
      ),
    });
    const rawOwnedStances = dockVm.topBarToggles.filter((t) => !t.isUniversal);
    const filteredMeta = filterStancesForStrike(
      rawOwnedStances.map((t) => ({ id: t.option, label: t.label, active: Boolean(t.active) })),
      {
        category: strikeCategory,
        mode: (this.#mode === "full" || isCombinedMode) ? "full" : "single",
        charge: Boolean(this.#formState.charge),
        rulesetVariant: baseBundle.rulesetVariant,
        hasSavageCharge: this.#hasSavageCharge(),
      },
    );
    const filteredById = new Map(filteredMeta.map((f) => [f.id, f]));
    const ownedStances = rawOwnedStances
      .filter((t) => filteredById.has(t.option))
      .map((t) => {
        const meta = filteredById.get(t.option);
        return { ...t, paused: Boolean(meta?.paused), pauseReason: meta?.pauseReason ?? null };
      });

    const condGates = sharedPlan.conditionGates;
    if (condGates.autoConcealmentPercent > 0 && !this.#formState.concealmentTouched) {
      this.#formState.concealmentPercent = Math.max(Number(this.#formState.concealmentPercent || 0), condGates.autoConcealmentPercent);
    }

    // Single inline reach pivot chip (`Switch to <Backup>` or `Enable Lunge`) when in reach dead-zone or out of reach
    let reachRangeStatus = "in-reach";
    if (this.#tactical?.hasTargetToken && !this.#tactical?.inRange) {
      const minReach = Number(strike?.minReachFt ?? 0);
      const distFt = Number(this.#tactical?.distanceFt ?? 0);
      reachRangeStatus = minReach > 5 && distFt > 0 && distFt < minReach ? "reach-dead-zone" : "out-of-reach";
    }
    const backupWeapons = bundle.unifiedStrikes
      .filter((s) => s.id !== strike?.id && s.category === "melee")
      .map((s) => ({
        id: s.id,
        name: s.label,
        minReachFt: Number(s.minReachFt ?? 5),
        maxReachFt: Number(s.reachFt ?? 5),
      }));
    const hasLungeFeat = rawOwnedStances.some((t) => t.option === "self:mode:lunge");
    const reachPivotChip = strikeCategory === "melee" && this.#tactical?.hasTargetToken
      ? buildReachPivotChip({
          rangeStatus: reachRangeStatus,
          targetDistanceFt: Number(this.#tactical?.distanceFt ?? 0),
          backupWeapons,
          hasLunge: hasLungeFeat,
          lungeActive: this.#activeStances.has("self:mode:lunge"),
          currentMaxReachFt: Number(strike?.reachFt ?? 5),
        })
      : null;

    const preview = isCombinedMode
      ? computeCombinedRoutinePreview({
          routine,
          tactical: this.#tactical,
          formState: this.#formState,
          activeStances: effectiveStancesForPreview,
          actor: this.actor,
        })
      : computeAttackDialogPreview({
          strike,
          mode: this.#mode,
          attackIndex: this.#attackIndex,
          tactical: this.#tactical,
          formState: this.#formState,
          activeStances: effectiveStancesForPreview,
          actor: this.actor,
        });
    if (condGates.blocks.length > 0 || sharedPlan.pausedModes.length > 0) {
      const extraAdvisories = [
        ...condGates.blocks.map((b) => b.reason),
        ...sharedPlan.pausedModes.map((m) => `Paused ${m.replace("self:mode:", "")} (unavailable for this strike/target).`),
      ];
      preview.advisoryWarnings = [...(preview.advisoryWarnings ?? []), ...extraAdvisories];
    }

    const effectiveAttackCount = preview.ammoBlocked
      ? preview.previewChips.length
      : (preview.fittedAttackCount ?? preview.previewChips.length);
    const isFull = (this.#mode === "full" || isCombinedMode) && effectiveAttackCount > 1;
    let modeLabel = "Single Attack";
    if (!this.#strikeAvailable) modeLabel = "Weapon Unavailable";
    else if (isCombinedMode) modeLabel = routine?.label ?? "Combined Full Attack";
    else if (this.#mode === "maneuver") modeLabel = "Combat Maneuver";
    else if (isFull) modeLabel = "Full Attack";
    else if (this.#attackIndex > 0) modeLabel = `Iterative Attack #${this.#attackIndex + 1}`;

    const strikeWords = String(strike?.label ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    let strikeMonogram = "NA";
    if (strikeWords.length >= 2) {
      strikeMonogram = `${strikeWords[0].charAt(0)}${strikeWords[1].charAt(0)}`.toUpperCase();
    }
    else if (strikeWords.length === 1) {
      strikeMonogram = strikeWords[0].slice(0, 2).toUpperCase();
    }

    const blockedByMeleeReach = Boolean(this.#tactical.noMeleeEnemyInReach && !this.#formState.manualRangeOverride);
    const blockedByAmmo = Boolean(preview.ammoBlocked);
    let zeroAmmoAction = null;
    if (blockedByAmmo && sourceItem) {
      const foundAmmo = findActorCompatibleAmmo(this.actor, sourceItem);
      const compatStacks = (foundAmmo?.stacks ?? []).map((st) => ({
        id: String(st.id ?? ""),
        name: String(st.name ?? "Ammo"),
        quantity: Number(st.system?.quantity ?? 0),
        isSpecialMaterial: Boolean(st.system?.material?.normal?.value && st.system.material.normal.value !== "steel"),
      }));
      const hasRapidReload = Array.from(this.actor?.items ?? []).some(
        (i) => i.type === "feat" && /rapid\s+reload/i.test(String(i.name ?? "")),
      );
      zeroAmmoAction = evaluateZeroAmmoContinuity({
        remainingAmmo: 0,
        hasTrackedMagazine: hasTrackedMagazine(sourceItem),
        hasRapidReload,
        compatibleStacks: compatStacks,
      });
    }
    let confirmButtonLabel = `Roll Attack (${preview.attackPreviewSummary})`;
    if (!strike) confirmButtonLabel = "Weapon Unavailable";
    else if (blockedByMeleeReach) confirmButtonLabel = "Cannot Attack (No Enemy in Reach)";
    else if (blockedByAmmo) {
      confirmButtonLabel = zeroAmmoAction
        ? `Cannot Attack (${zeroAmmoAction.label})`
        : (preview.ammoBlockReason === "reload-required"
            ? "Cannot Attack (Reload Required)"
            : "Cannot Attack (Out of Ammo)");
    }
    else if (this.#mode === "maneuver") confirmButtonLabel = `Roll ${strike.label} (${preview.attackPreviewSummary})`;
    else if (isFull) confirmButtonLabel = `Roll Full Attack (${preview.attackPreviewSummary})`;

    const reachOrRangeLabel = strike?.rangeIncrementFt
      ? `Range ${strike.rangeIncrementFt} ft.`
      : (strike?.reachFt ? `Reach ${strike.reachFt} ft.` : null);

    const isOwner = this.actor?.isOwner !== false;

    return {
      mode: this.#mode,
      modeLabel,
      confirmButtonLabel,
      reachOrRangeLabel,
      strike,
      strikeMonogram,
      strikeAvailable: Boolean(strike),
      canRoll: Boolean(strike) && isOwner && !this.#rolling && !blockedByMeleeReach && !blockedByAmmo,
      isOwner,
      showManualRangeOverride: Boolean(this.#tactical.noMeleeEnemyInReach || (this.#tactical.hasTargetToken && !this.#tactical.inRange)),
      quickTargetCandidates: this.#tactical.noMeleeEnemyInReach && Array.isArray(this.#tactical.quickTargetCandidates)
        ? this.#tactical.quickTargetCandidates
        : [],
      tactical: this.#tactical,
      preview,
      formState: this.#formState,
      ownedStances,
      hasOwnedStances: ownedStances.length > 0,
      reachPivotChip,
      showPointBlankShot: !preview.isMelee && this.#formState.ownsPointBlankShot && !this.#formState.pbsAlreadyOnDock,
    };
  }

  render(options = {}, _options = {}) {
    const isForced = options === true || Boolean(options?.force);
    if (isForced) {
      this.#closing = false;
    }
    else if (this.#closing) {
      return Promise.resolve(this);
    }
    return super.render(options, _options);
  }

  _updatePosition(position) {
    if (this.#closing || !this.element || !this.element.isConnected) return position;
    return super._updatePosition(position);
  }

  async close(options = {}) {
    this.#closing = true;
    this.#unregisterLiveHooks();
    return super.close(options);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    if (this.#closing) return;
    this.#registerLiveHooks();

    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const { signal } = this.#renderAbort;

    const root = this.element;
    if (!root) return;

    const coverSelect = root.querySelector('select[name="cover"]');
    if (coverSelect) {
      coverSelect.addEventListener("change", (ev) => {
        this.#formState.cover = String(ev.currentTarget.value || "none");
        this.render({ force: false });
      }, { signal });
    }

    const concSelect = root.querySelector('select[name="concealmentPercent"]');
    if (concSelect) {
      concSelect.addEventListener("change", (ev) => {
        this.#formState.concealmentPercent = Number(ev.currentTarget.value) || 0;
        this.#formState.concealmentTouched = true;
        this.render({ force: false });
      }, { signal });
    }

    // Update numeric inputs IN PLACE without triggering a full re-render that could swallow a Roll click!
    for (const fieldName of ["miscAttack", "miscDamage"]) {
      const inputEl = root.querySelector(`input[name="${fieldName}"]`);
      if (!inputEl) continue;
      inputEl.addEventListener("input", (ev) => {
        this.#formState[fieldName] = Math.trunc(Number(ev.currentTarget.value) || 0);
        this.#patchPreviewInPlace();
      }, { signal });
    }

    if (this.#pendingFocus?.name) {
      const saved = this.#pendingFocus;
      this.#pendingFocus = null;
      const focusTarget = root.querySelector(`[name="${saved.name}"]`);
      if (focusTarget && typeof focusTarget.focus === "function") {
        focusTarget.focus();
        if (saved.selectionStart !== null && typeof focusTarget.setSelectionRange === "function") {
          try {
            focusTarget.setSelectionRange(saved.selectionStart, saved.selectionEnd ?? saved.selectionStart);
          }
          catch {
            // Number inputs do not support setSelectionRange in all browsers.
          }
        }
      }
    }
  }

  _onClose(options) {
    this.#closing = true;
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    this.#pendingFocus = null;
    this.#unregisterLiveHooks();
    return super._onClose?.(options);
  }

  static #onToggleSituational(_event, target) {
    const field = target.dataset?.field;
    if (!field || !(field in this.#formState)) return;
    this.#syncLiveDomInputs();
    this.#formState[field] = !this.#formState[field];
    if (field === "targetProne") this.#formState.targetProneTouched = true;
    if (field === "pointBlankShot") this.#formState.pointBlankShotTouched = true;
    this.render({ force: false });
  }

  static #onToggleFlankingOverride() {
    this.#syncLiveDomInputs();
    const currentEffective = this.#formState.flankingOverride === null
      ? Boolean(this.#tactical?.autoFlanking)
      : Boolean(this.#formState.flankingOverride);
    const nextValue = !currentEffective;
    // If toggling back to match live auto-detection, return cleanly to `null` (Auto)
    this.#formState.flankingOverride = nextValue === Boolean(this.#tactical?.autoFlanking) ? null : nextValue;
    this.render({ force: false });
  }

  static #onResetFlankingAuto() {
    this.#syncLiveDomInputs();
    this.#formState.flankingOverride = null;
    this.render({ force: false });
  }

  static #onToggleDialogStance(_event, target) {
    const option = target.dataset?.option;
    if (!option) return;
    this.#syncLiveDomInputs();
    const { nextStances, blocked, message } = toggleStanceWithExclusivity(this.#activeStances, option, this.actor);
    if (blocked) {
      ui.notifications?.warn?.(message || `Cannot activate ${option}.`);
      return;
    }
    this.#activeStances = nextStances;
    this.#stancesDirty = true;
    this.render({ force: false });
  }

  static #onPivotReachStrike(_event, target) {
    const backupId = target.dataset?.backupId;
    if (!backupId) return;
    this.#syncLiveDomInputs();
    this.#strikeId = backupId;
    this.render({ force: false });
  }

  static #onEnableLungePivot() {
    this.#syncLiveDomInputs();
    const { nextStances } = toggleStanceWithExclusivity(this.#activeStances, "self:mode:lunge");
    this.#activeStances = nextStances;
    this.#stancesDirty = true;
    this.render({ force: false });
  }

  static #onQuickTargetToken(_event, target) {
    const tokenId = String(target?.dataset?.tokenId ?? "").trim();
    if (!tokenId) return;
    const placeables = Array.from(canvas?.tokens?.placeables ?? []);
    const tok = canvas?.tokens?.get?.(tokenId)
      ?? placeables.find((t) => String(t?.id ?? t?.document?.id ?? "") === tokenId)
      ?? null;
    if (!tok) return;
    if (typeof tok.setTarget === "function") {
      tok.setTarget(true, { user: game?.user, releaseOthers: true, groupSelection: false });
    }
    else if (typeof game?.user?.updateTokenTargets === "function") {
      game.user.updateTokenTargets([tokenId]);
    }
    this.#syncLiveDomInputs();
    this.render({ force: false });
  }

  static async #onConfirmAttack() {
    if (this.#rolling) return;
    if (this.actor?.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can roll attacks for this actor.");
      return;
    }

    this.#rolling = true;
    let rerenderedAfterBlock = false;
    const confirmBtn = this.element?.querySelector?.('[data-action="confirmAttack"]');
    if (confirmBtn) confirmBtn.disabled = true;

    try {
      this.#syncLiveDomInputs();
      const baseBundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides, this.#stanceSuboptions);
      const baseRoutine = this.#findRoutine(baseBundle);
      const baseStrike = baseRoutine ? baseRoutine.primaryStrike : this.#findStrike(baseBundle.unifiedStrikes);
      if (!baseStrike || (this.#isCombinedRoutineMode() && !baseRoutine)) {
        ui.notifications?.warn?.("That weapon or strike is no longer available on this character.");
        await this.close();
        return;
      }

      // Recompute live geometry & shared attack preparation BEFORE rebuilding final strike/routine
      // so paused stances & action mode tags NEVER leak into executed attacks!
      this.#tactical = evaluateLiveTacticalSituation({
        actor: this.actor,
        strike: baseStrike,
        activeStances: this.#activeStances,
      });
      refreshAutoAttackFormState(this.#formState, this.#tactical, baseStrike, this.actor, this.#activeStances);

      const {
        plan: submitPlan,
        effectiveStances: effectiveStancesForSubmit,
        strike,
        routine,
      } = this.#planAndRebuild({ baseBundle, baseStrike, tactical: this.#tactical });

      if (submitPlan.conditionGates.autoConcealmentPercent > 0 && !this.#formState.concealmentTouched) {
        this.#formState.concealmentPercent = Math.max(
          Number(this.#formState.concealmentPercent || 0),
          submitPlan.conditionGates.autoConcealmentPercent,
        );
      }

      if (submitPlan.blockedWithoutOverride) {
        const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
        if (typeof DialogV2?.confirm === "function") {
          const reasonList = submitPlan.conditionGates.blocks.map((b) => `<li>${b.reason}</li>`).join("");
          const overrideOk = await DialogV2.confirm({
            window: { title: "Condition Restriction — Override Attack?" },
            content: `<p>Current conditions restrict this attack:</p><ul>${reasonList}</ul><p>Roll anyway as a table override?</p>`,
          });
          if (!overrideOk) {
            return;
          }
        }
        else {
          ui.notifications?.warn?.(submitPlan.conditionGates.blocks[0]?.reason ?? "Attack blocked by active condition.");
          return;
        }
      }

      const gmSetting = typeof game === "undefined" ? "gm-only" : game.settings?.get?.(PF1CONST.SYSTEM_ID, "showNpcDcAndAc");
      const gmPrivacyMode = gmSetting !== "always";

      const result = this.#isCombinedRoutineMode()
        ? await executeCombinedRoutineRoll({
            actor: this.actor,
            routine,
            tactical: this.#tactical,
            formState: this.#formState,
            activeStances: effectiveStancesForSubmit,
            isGM: Boolean(typeof game !== "undefined" && game.user?.isGM),
            gmPrivacyMode,
          })
        : await executeStrikeAttackRoll({
            actor: this.actor,
            strike,
            mode: this.#mode,
            attackIndex: this.#attackIndex,
            tactical: this.#tactical,
            formState: this.#formState,
            activeStances: effectiveStancesForSubmit,
            isGM: Boolean(typeof game !== "undefined" && game.user?.isGM),
            gmPrivacyMode,
          });

      if (result?.blocked) {
        // Clear `#rolling` BEFORE re-rendering so `_prepareContext()` computes the exact fresh `canRoll` state!
        this.#rolling = false;
        rerenderedAfterBlock = true;
        await this.render({ force: false });
      }
      else {
        // Commit drafted stance changes ONLY after the attack actually succeeds (Cancel or blocked rolls leave actor flags clean!)
        // Isolate flag write failure so an already-posted attack roll still closes the dialog cleanly without risking a duplicate roll.
        if (this.#stancesDirty && this.actor?.isOwner !== false && typeof this.actor?.setFlag === "function") {
          try {
            await this.actor.setFlag("pf1-next", ACTIVE_STANCES_FLAG_KEY, Array.from(this.#activeStances));
            this.#stancesDirty = false;
            this.#sheet?.render?.({ parts: ["summary", "combat"] });
          }
          catch (flagErr) {
            console.error("pf1-next | AltAttackDialogPF failed to persist stances after roll:", flagErr);
            ui.notifications?.warn?.("Attack rolled, but could not save active stance changes.");
          }
        }
        await this.close();
      }
    }
    catch (err) {
      console.error("pf1-next | AltAttackDialogPF confirm failed:", err);
      ui.notifications?.warn?.(`Attack roll failed: ${err?.message ?? "unexpected error"}`);
    }
    finally {
      this.#rolling = false;
      if (!rerenderedAfterBlock && confirmBtn) confirmBtn.disabled = false;
    }
  }

  static #onCancelAttack() {
    this.close();
  }
}
