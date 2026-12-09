/**
 * PF1e-Next Alt Sheet Attack Dialog (Foundry VTT v14 ApplicationV2)
 *
 * Features:
 * - Automatic canvas reach/range check with clear warning when target is out of reach
 * - Automatic PF1e Flanking detection via `evaluateFlanking(...)` + explicit manual override toggle
 * - Quick situational controls (Higher Ground, Charge, Target Prone, Point-Blank Shot, Cover,
 *   Concealment, Active Stances, Misc Attack/Damage) directly inside the attack menu
 * - Live attack & damage preview updated instantaneously before rolling
 */

import { SYSTEM_PATH } from "../../const.mjs";
import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";
import { buildRollOptionsDockViewModel } from "../../ux-next/sheets/roll-options-dock.ts";
import {
  ACTIVE_STANCES_FLAG_KEY,
  buildPipelineBundleFromActor,
  computeAttackDialogPreview,
  evaluateLiveTacticalSituation,
  executeStrikeAttackRoll,
} from "./alt-tactical-bridge.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class AltAttackDialogPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #strikeId;
  #mode;
  #attackIndex;
  #activeStances;
  #gripOverrides;
  #tactical;
  #formState;
  #sheet;

  constructor({ actor, strikeId, mode = "full", attackIndex = 0, activeStances, gripOverrides, sheet } = {}, options = {}) {
    super(options);
    this.actor = actor;
    this.#strikeId = strikeId;
    this.#mode = mode;
    this.#attackIndex = Number.isInteger(attackIndex) ? attackIndex : 0;
    this.#sheet = sheet ?? null;
    this.#gripOverrides = { ...gripOverrides };
    this.#activeStances = new Set(activeStances);

    // Compute initial strike & live tactical state from canvas
    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides);
    const strike = this.#findStrike(bundle.unifiedStrikes);
    this.#tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });

    this.#formState = {
      flanking: Boolean(this.#tactical.autoFlanking),
      higherGround: false,
      charge: false,
      targetProne: Boolean(this.#tactical.targetProneAuto),
      pointBlankShot: (strike?.category === "ranged"
        && this.#tactical.distanceFt !== null
        && this.#tactical.distanceFt <= 30),
      applyRangePenalty: true,
      cover: "none",
      concealmentPercent: Number(this.#tactical.autoConcealmentPercent ?? 0),
      miscAttack: 0,
      miscDamage: 0,
    };
  }

  static DEFAULT_OPTIONS = {
    id: "pf1alt-attack-dialog",
    classes: ["pf1alt", "app", "pf1alt-attack-dialog-window", ALT_SHEET_DEFAULT_THEME],
    window: {
      title: "Attack Options",
      resizable: true,
    },
    position: {
      width: 500,
      height: "auto",
    },
    actions: {
      toggleSituational: AltAttackDialogPF.#onToggleSituational,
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
    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides);
    const strike = this.#findStrike(bundle.unifiedStrikes);
    const modeSuffix = this.#mode === "full" ? "Full Attack" : (this.#mode === "maneuver" ? "Combat Maneuver" : "Attack");
    return `${strike?.label ?? "Strike"} — ${modeSuffix}`;
  }

  #findStrike(unifiedStrikes) {
    return (
      unifiedStrikes.find((s) => s.id === this.#strikeId)
      ?? unifiedStrikes.find((s) => s.sourceItemId === this.#strikeId)
      ?? unifiedStrikes[0]
      ?? null
    );
  }

  async _prepareContext() {
    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides);
    const strike = this.#findStrike(bundle.unifiedStrikes);
    const dockVm = buildRollOptionsDockViewModel(bundle.preparedActor, bundle.ownedStanceItems, "paizo_1pp");
    const ownedStances = dockVm.topBarToggles.filter((t) => !t.isUniversal);

    // Refresh tactical geometry in case tokens moved while dialog was open
    this.#tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });

    const preview = computeAttackDialogPreview({
      strike,
      mode: this.#mode,
      attackIndex: this.#attackIndex,
      tactical: this.#tactical,
      formState: this.#formState,
    });

    const isFull = this.#mode === "full" && preview.previewChips.length > 1;
    let modeLabel = "Single Attack";
    if (this.#mode === "maneuver") modeLabel = "Combat Maneuver";
    else if (isFull) modeLabel = "Full Attack";
    else if (this.#attackIndex > 0) modeLabel = `Iterative Attack #${this.#attackIndex + 1}`;

    const confirmButtonLabel = this.#mode === "maneuver"
      ? `Roll ${strike?.label ?? "Maneuver"} (${preview.attackPreviewSummary})`
      : (isFull ? `Roll Full Attack (${preview.attackPreviewSummary})` : `Roll Attack (${preview.attackPreviewSummary})`);

    const reachOrRangeLabel = strike?.rangeIncrementFt
      ? `Range ${strike.rangeIncrementFt} ft.`
      : (strike?.reachFt ? `Reach ${strike.reachFt} ft.` : null);

    return {
      mode: this.#mode,
      modeLabel,
      confirmButtonLabel,
      reachOrRangeLabel,
      strike,
      tactical: this.#tactical,
      preview,
      formState: this.#formState,
      ownedStances,
      hasOwnedStances: ownedStances.length > 0,
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;

    const coverSelect = root.querySelector('select[name="cover"]');
    if (coverSelect) {
      coverSelect.addEventListener("change", (ev) => {
        this.#formState.cover = String(ev.currentTarget.value || "none");
        this.render({ force: false });
      });
    }

    const concSelect = root.querySelector('select[name="concealmentPercent"]');
    if (concSelect) {
      concSelect.addEventListener("change", (ev) => {
        this.#formState.concealmentPercent = Number(ev.currentTarget.value) || 0;
        this.render({ force: false });
      });
    }

    const miscAtk = root.querySelector('input[name="miscAttack"]');
    if (miscAtk) {
      miscAtk.addEventListener("change", (ev) => {
        this.#formState.miscAttack = Math.trunc(Number(ev.currentTarget.value) || 0);
        this.render({ force: false });
      });
    }

    const miscDmg = root.querySelector('input[name="miscDamage"]');
    if (miscDmg) {
      miscDmg.addEventListener("change", (ev) => {
        this.#formState.miscDamage = Math.trunc(Number(ev.currentTarget.value) || 0);
        this.render({ force: false });
      });
    }
  }

  static #onToggleSituational(_event, target) {
    const field = target.dataset?.field;
    if (!field || !(field in this.#formState)) return;
    this.#formState[field] = !this.#formState[field];
    this.render({ force: false });
  }

  static #onResetFlankingAuto() {
    this.#formState.flanking = Boolean(this.#tactical?.autoFlanking);
    this.render({ force: false });
  }

  static async #onToggleDialogStance(_event, target) {
    const option = target.dataset?.option;
    if (!option) return;
    if (this.#activeStances.has(option)) this.#activeStances.delete(option);
    else this.#activeStances.add(option);

    // Sync stance toggle back to the actor flag & parent sheet immediately
    if (this.actor?.setFlag) {
      await this.actor.setFlag("pf1-next", ACTIVE_STANCES_FLAG_KEY, Array.from(this.#activeStances));
    }
    this.#sheet?.render?.({ parts: ["summary", "combat"] });
    this.render({ force: false });
  }

  static async #onConfirmAttack() {
    const bundle = buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides);
    const strike = this.#findStrike(bundle.unifiedStrikes);
    if (!strike) {
      ui.notifications?.warn?.("No strike available to roll.");
      await this.close();
      return;
    }

    const gmSetting = game?.settings?.get?.("pf1", "showNpcDcAndAc");
    const gmPrivacyMode = !game?.user?.isGM && gmSetting !== "always";

    await executeStrikeAttackRoll({
      actor: this.actor,
      strike,
      mode: this.#mode,
      attackIndex: this.#attackIndex,
      tactical: this.#tactical,
      formState: this.#formState,
      isGM: Boolean(game?.user?.isGM),
      gmPrivacyMode,
    });

    await this.close();
  }

  static #onCancelAttack() {
    this.close();
  }
}
