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
import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";
import { buildRollOptionsDockViewModel } from "../../ux-next/sheets/roll-options-dock.ts";
import {
  ACTIVE_STANCES_FLAG_KEY,
  STANCE_SUBOPTIONS_FLAG_KEY,
  buildDefaultAttackFormState,
  buildPipelineBundleFromActor,
  computeAttackDialogPreview,
  evaluateLiveTacticalSituation,
  executeStrikeAttackRoll,
  toggleStanceWithExclusivity,
} from "./alt-tactical-bridge.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class AltAttackDialogPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #strikeId;
  #strikeLabel;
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

  constructor({ actor, strikeId, mode = "full", attackIndex = 0, activeStances, gripOverrides, sheet } = {}, options = {}) {
    const uniqueId = `pf1alt-attack-dialog-${actor?.id ?? "actor"}`;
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
    const strike = this.#findStrike(bundle.unifiedStrikes);
    this.#strikeLabel = strike?.label ?? "Strike";
    this.#tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });
    this.#formState = buildDefaultAttackFormState(this.#tactical, strike, this.actor, this.#activeStances);
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1alt", "app", "pf1alt-attack-dialog-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Attack Options",
      resizable: true,
    },
    position: {
      width: 510,
      height: "auto",
    },
    actions: {
      toggleSituational: AltAttackDialogPF.#onToggleSituational,
      toggleFlankingOverride: AltAttackDialogPF.#onToggleFlankingOverride,
      resetFlankingAuto: AltAttackDialogPF.#onResetFlankingAuto,
      toggleDialogStance: AltAttackDialogPF.#onToggleDialogStance,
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
    let modeSuffix = "Attack";
    if (this.#mode === "full") modeSuffix = "Full Attack";
    else if (this.#mode === "maneuver") modeSuffix = "Combat Maneuver";
    return `${this.#strikeLabel} — ${modeSuffix}`;
  }

  #findStrike(unifiedStrikes) {
    return (
      unifiedStrikes.find((s) => s.id === this.#strikeId)
      ?? unifiedStrikes.find((s) => s.sourceItemId === this.#strikeId)
      ?? null
    );
  }

  #registerLiveHooks() {
    if (this.#hookIds.length > 0 || typeof Hooks?.on !== "function") return;
    const refresh = () => {
      if (this.rendered) this.render({ force: false });
    };
    for (const hookName of ["targetToken", "updateToken", "controlToken"]) {
      const id = Hooks.on(hookName, refresh);
      this.#hookIds.push([hookName, id]);
    }
  }

  #unregisterLiveHooks() {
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
    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides, this.#stanceSuboptions);
    const strike = this.#findStrike(bundle.unifiedStrikes);
    if (!strike) return;

    const preview = computeAttackDialogPreview({
      strike,
      mode: this.#mode,
      attackIndex: this.#attackIndex,
      tactical: this.#tactical,
      formState: this.#formState,
      activeStances: this.#activeStances,
    });

    const valEl = root.querySelector(".pf1alt-atk-preview-val");
    if (valEl) valEl.textContent = preview.attackPreviewSummary;

    const dmgEl = root.querySelector(".pf1alt-atk-preview-dmg");
    if (dmgEl) dmgEl.textContent = preview.damagePreviewSummary;

    const btnText = root.querySelector('[data-action="confirmAttack"] span');
    if (btnText) {
      const isFull = this.#mode === "full" && preview.previewChips.length > 1;
      let label = `Roll Attack (${preview.attackPreviewSummary})`;
      if (this.#mode === "maneuver") label = `Roll ${strike.label} (${preview.attackPreviewSummary})`;
      else if (isFull) label = `Roll Full Attack (${preview.attackPreviewSummary})`;
      btnText.textContent = label;
    }
  }

  async _prepareContext() {
    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides, this.#stanceSuboptions);
    const strike = this.#findStrike(bundle.unifiedStrikes);
    if (strike) this.#strikeLabel = strike.label;

    const dockVm = buildRollOptionsDockViewModel(bundle.preparedActor, bundle.ownedStanceItems, bundle.rulesetVariant);
    const ownedStances = dockVm.topBarToggles.filter((t) => !t.isUniversal);

    this.#tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });
    if (!this.#formState.concealmentTouched) {
      this.#formState.concealmentPercent = Number(this.#tactical.autoConcealmentPercent ?? 0);
    }

    const preview = computeAttackDialogPreview({
      strike,
      mode: this.#mode,
      attackIndex: this.#attackIndex,
      tactical: this.#tactical,
      formState: this.#formState,
      activeStances: this.#activeStances,
    });

    const isFull = this.#mode === "full" && preview.previewChips.length > 1;
    let modeLabel = "Single Attack";
    if (this.#mode === "maneuver") modeLabel = "Combat Maneuver";
    else if (isFull) modeLabel = "Full Attack";
    else if (this.#attackIndex > 0) modeLabel = `Iterative Attack #${this.#attackIndex + 1}`;

    let confirmButtonLabel = `Roll Attack (${preview.attackPreviewSummary})`;
    if (this.#mode === "maneuver") confirmButtonLabel = `Roll ${strike?.label ?? "Maneuver"} (${preview.attackPreviewSummary})`;
    else if (isFull) confirmButtonLabel = `Roll Full Attack (${preview.attackPreviewSummary})`;

    const reachOrRangeLabel = strike?.rangeIncrementFt
      ? `Range ${strike.rangeIncrementFt} ft.`
      : (strike?.reachFt ? `Reach ${strike.reachFt} ft.` : null);

    return {
      mode: this.#mode,
      modeLabel,
      confirmButtonLabel,
      reachOrRangeLabel,
      strike,
      strikeAvailable: Boolean(strike),
      tactical: this.#tactical,
      preview,
      formState: this.#formState,
      ownedStances,
      hasOwnedStances: ownedStances.length > 0,
      showPointBlankShot: !preview.isMelee && this.#formState.ownsPointBlankShot && !this.#formState.pbsAlreadyOnDock,
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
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
  }

  _onClose(options) {
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    this.#unregisterLiveHooks();
    return super._onClose?.(options);
  }

  static #onToggleSituational(_event, target) {
    const field = target.dataset?.field;
    if (!field || !(field in this.#formState)) return;
    this.#syncLiveDomInputs();
    this.#formState[field] = !this.#formState[field];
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
    const { nextStances } = toggleStanceWithExclusivity(this.#activeStances, option);
    this.#activeStances = nextStances;
    this.#stancesDirty = true;
    this.render({ force: false });
  }

  static async #onConfirmAttack() {
    this.#syncLiveDomInputs();
    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides, this.#stanceSuboptions);
    const strike = this.#findStrike(bundle.unifiedStrikes);
    if (!strike) {
      ui.notifications?.warn?.("That weapon or strike is no longer available on this character.");
      await this.close();
      return;
    }

    // Recompute live geometry at confirmation time so token movement or retargeting is never stale!
    this.#tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });

    // Commit drafted stance changes on Confirm (Cancel discards drafts cleanly)
    if (this.#stancesDirty && this.actor?.isOwner !== false && typeof this.actor?.setFlag === "function") {
      await this.actor.setFlag("pf1-next", ACTIVE_STANCES_FLAG_KEY, Array.from(this.#activeStances));
      this.#sheet?.render?.({ parts: ["summary", "combat"] });
    }

    const gmSetting = typeof game === "undefined" ? "gm-only" : game.settings?.get?.("pf1", "showNpcDcAndAc");
    const gmPrivacyMode = gmSetting !== "always";

    await executeStrikeAttackRoll({
      actor: this.actor,
      strike,
      mode: this.#mode,
      attackIndex: this.#attackIndex,
      tactical: this.#tactical,
      formState: this.#formState,
      activeStances: this.#activeStances,
      isGM: Boolean(typeof game !== "undefined" && game.user?.isGM),
      gmPrivacyMode,
    });

    await this.close();
  }

  static #onCancelAttack() {
    this.close();
  }
}
