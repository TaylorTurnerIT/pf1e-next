import {
  buildCombatantAoOPips,
  isCombatantRound1FlatFooted,
} from "../../ux-next/apps/combat-tracker-state.ts";

/**
 * Combat Tracker Extension
 *
 * Support system's skip dialog functionality with initiative rolls, plus PF1e-Next
 * Round-1 Flat-Footed (`FF`), RAW Delay vs. GM AFK Hold Turn, privacy-safe AoO pips,
 * and GM Compact NPC Spotlight (Phase A3 + B3).
 *
 * @override
 * @hideconstructor
 */
export class CombatTrackerPF extends foundry.applications.sidebar.tabs.CombatTracker {
  /**
   * @override
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    actions: {
      rollAll: this._onRollAll,
      rollNPC: this._onRollNPC,
      rollInitiative: this._onRollInitiative,
      toggleFlatFootedOverride: this._onToggleFlatFootedOverride,
      delayTurn: this._onDelayTurn,
      actFromDelay: this._onActFromDelay,
      readyTurn: this._onReadyTurn,
      holdTurnAfk: this._onHoldTurnAfk,
      runHeldTurn: this._onRunHeldTurn,
      openNpcSpotlight: this._onOpenNpcSpotlight,
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _getEntryContextOptions() {
    const options = super._getEntryContextOptions();

    // HACK: Foundry provides no identifiers for the context menu options
    const reroll = options.find((e) => e.label === "COMBATANT.ACTIONS.Reroll");
    if (!reroll) throw new Error("Could not locate reroll initiative context option");

    // Provide extra data to roll initiative so it behaves like other system rolls.
    reroll.onClick = (event, li) => {
      const combatant = this.viewed.combatants.get(li.dataset.combatantId);
      if (combatant) return this.viewed.rollInitiative([combatant.id], { event, reroll: true });
    };

    return options;
  }

  /**
   * Roll Initiative for All
   *
   * @override
   * @hidden
   * @this {CombatTrackerPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollAll(event, target) {
    target.disabled = true;
    try {
      this.viewed.rollAll({ event });
    }
    finally {
      target.disabled = false;
    }
  }

  /**
   * Roll Initiative for NPCs
   *
   * @override
   * @hidden
   * @this {CombatTrackerPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollNPC(event, target) {
    target.disabled = true;
    try {
      this.viewed.rollNPC({ event });
    }
    finally {
      target.disabled = false;
    }
  }

  /**
   * Per-Combatant Roll Initiative
   *
   * @override
   * @hidden
   * @this {CombatTrackerPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollInitiative(event, target) {
    target.disabled = true;
    try {
      const { combatantId } = target.closest("[data-combatant-id]")?.dataset ?? {};
      const combatant = this.viewed?.combatants.get(combatantId);
      if (!combatant) return;

      return this.viewed.rollInitiative([combatant.id], { event });
    }
    finally {
      target.disabled = false;
    }
  }

  /**
   * Inject PF1e-Next Round-1 FF pill, Delay/Ready/AFK Hold controls, privacy-safe AoO pips,
   * and GM-only NPC Compact Spotlight button into Combat Tracker rows (Phase A3 + B3).
   *
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);
    const combat = this.viewed;
    if (!combat || !this.element) return;

    const isGM = Boolean(game.user?.isGM);
    const activeId = combat.combatant?.id ?? null;

    for (const li of this.element.querySelectorAll("li.combatant[data-combatant-id]")) {
      const combatantId = li.dataset.combatantId;
      const c = combat.combatants.get(combatantId);
      if (!c) continue;

      li.querySelector(".pf1-next-tracker-tactical")?.remove();
      const wrap = document.createElement("span");
      wrap.className = "pf1-next-tracker-tactical";

      const cActor = c.actor;
      const isOwner = Boolean(c.isOwner);
      const hasPlayerOwner = Boolean(cActor?.hasPlayerOwner);
      const hasUncannyDodge = Boolean(
        Array.from(cActor?.items ?? []).some((i) => /uncanny dodge/i.test(String(i?.name ?? ""))),
      );
      const hasCombatReflexes = Boolean(
        Array.from(cActor?.items ?? []).some((i) => /combat reflexes/i.test(String(i?.name ?? ""))),
      );
      const dexMod = Number(cActor?.system?.abilities?.dex?.mod ?? 0) || 0;
      const hasActed = Boolean(c.getFlag?.("pf1-next", "hasActed"));
      const surpriseOverrideCleared = Boolean(c.getFlag?.("pf1-next", "surpriseOverrideCleared"));
      const aoosUsed = Number(c.getFlag?.("pf1-next", "aoosUsed") ?? 0);
      const turnPark = c.getFlag?.("pf1-next", "turnPark") ?? null;

      // 1. Round-1 Flat-Footed pill (privacy-safe)
      const isFF = isCombatantRound1FlatFooted(
        { started: Boolean(combat.started), round: Number(combat.round ?? 0) },
        { hasActed, surpriseOverrideCleared, hasUncannyDodge, isOwner, hasPlayerOwner, defeated: Boolean(c.isDefeated) },
        { privacyMode: isGM ? "gm" : "player" },
      );
      if (isFF) {
        const ffBtn = document.createElement("button");
        ffBtn.type = "button";
        ffBtn.className = "pf1-next-tracker-pill pf1-next-tracker-pill--ff";
        ffBtn.dataset.action = "toggleFlatFootedOverride";
        ffBtn.dataset.combatantId = combatantId;
        ffBtn.textContent = "FF";
        ffBtn.title = "Round 1 Flat-Footed (click to clear)";
        wrap.append(ffBtn);
      }

      // 2. Parked-turn status pills (`Act Now` for Delay/Ready; `Run Held Turn` for GM AFK Hold)
      if (turnPark?.kind === "delay" && (isGM || isOwner)) {
        const actBtn = document.createElement("button");
        actBtn.type = "button";
        actBtn.className = "pf1-next-tracker-pill pf1-next-tracker-pill--delay";
        actBtn.dataset.action = "actFromDelay";
        actBtn.dataset.combatantId = combatantId;
        actBtn.textContent = "Act Now";
        wrap.append(actBtn);
      }
      else if (turnPark?.kind === "hold" && isGM) {
        const runBtn = document.createElement("button");
        runBtn.type = "button";
        runBtn.className = "pf1-next-tracker-pill pf1-next-tracker-pill--hold";
        runBtn.dataset.action = "runHeldTurn";
        runBtn.dataset.combatantId = combatantId;
        runBtn.textContent = `Run Held (R${turnPark.round ?? combat.round})`;
        wrap.append(runBtn);
      }
      else if (turnPark?.kind === "ready" && (isGM || isOwner)) {
        const readyBtn = document.createElement("button");
        readyBtn.type = "button";
        readyBtn.className = "pf1-next-tracker-pill pf1-next-tracker-pill--delay";
        readyBtn.dataset.action = "actFromDelay";
        readyBtn.dataset.combatantId = combatantId;
        readyBtn.textContent = "Trigger Ready";
        wrap.append(readyBtn);
      }
      else if (combat.started && combatantId === activeId) {
        if (isGM || isOwner) {
          const delayBtn = document.createElement("button");
          delayBtn.type = "button";
          delayBtn.className = "pf1-next-tracker-pill";
          delayBtn.dataset.action = "delayTurn";
          delayBtn.dataset.combatantId = combatantId;
          delayBtn.textContent = "Delay";
          wrap.append(delayBtn);

          const readyBtn = document.createElement("button");
          readyBtn.type = "button";
          readyBtn.className = "pf1-next-tracker-pill";
          readyBtn.dataset.action = "readyTurn";
          readyBtn.dataset.combatantId = combatantId;
          readyBtn.textContent = "Ready";
          wrap.append(readyBtn);
        }
        if (isGM) {
          const holdBtn = document.createElement("button");
          holdBtn.type = "button";
          holdBtn.className = "pf1-next-tracker-pill pf1-next-tracker-pill--hold";
          holdBtn.dataset.action = "holdTurnAfk";
          holdBtn.dataset.combatantId = combatantId;
          holdBtn.textContent = "Hold";
          holdBtn.title = "AFK Hold Turn (keeps initiative & buffs intact)";
          wrap.append(holdBtn);
        }
      }

      // 3. Privacy-safe AoO pips (hidden at rest unless spent or owned Combat Reflexes)
      const aooVm = buildCombatantAoOPips(
        { isOwner, hasPlayerOwner, hasCombatReflexes, dexMod, aoosUsed },
        { isGM },
      );
      if (aooVm.visible) {
        const pips = document.createElement("span");
        pips.className = "pf1-next-aoo-pips";
        pips.setAttribute("aria-label", aooVm.redacted ? "AoO used" : `AoOs remaining: ${aooVm.remainingCount}/${aooVm.totalCapacity}`);
        const totalDots = aooVm.redacted ? 1 : Math.min(6, aooVm.totalCapacity ?? 1);
        for (let i = 0; i < totalDots; i += 1) {
          const dot = document.createElement("span");
          dot.className = i < aooVm.usedCount ? "pf1-next-aoo-pip is-spent" : "pf1-next-aoo-pip";
          pips.append(dot);
        }
        wrap.append(pips);
      }

      // 4. GM-only NPC Compact Spotlight button on active NPC row (Phase A3)
      if (isGM && combatantId === activeId && cActor && !hasPlayerOwner) {
        const spotBtn = document.createElement("button");
        spotBtn.type = "button";
        spotBtn.className = "pf1-next-tracker-pill";
        spotBtn.dataset.action = "openNpcSpotlight";
        spotBtn.dataset.combatantId = combatantId;
        spotBtn.innerHTML = '<i class="fa-solid fa-scroll"></i>';
        spotBtn.title = "Open Compact NPC Spotlight";
        wrap.append(spotBtn);
      }

      if (wrap.childElementCount > 0) {
        const controls = li.querySelector(".combatant-controls") ?? li.querySelector(".token-name") ?? li;
        controls.append(wrap);
      }
    }
  }

  /** @this {CombatTrackerPF} */
  static async _onToggleFlatFootedOverride(_event, target) {
    const c = this.viewed?.combatants.get(target?.dataset?.combatantId);
    if (!c || (!c.isOwner && !game.user?.isGM)) return;
    const cur = Boolean(c.getFlag?.("pf1-next", "surpriseOverrideCleared"));
    await c.setFlag("pf1-next", "surpriseOverrideCleared", !cur);
  }

  /** @this {CombatTrackerPF} */
  static async _onDelayTurn(_event, target) {
    return this.viewed?.delayCombatant?.(target?.dataset?.combatantId);
  }

  /** @this {CombatTrackerPF} */
  static async _onActFromDelay(_event, target) {
    const combatantId = target?.dataset?.combatantId;
    const c = this.viewed?.combatants?.get?.(combatantId);
    const parkKind = c?.getFlag?.("pf1-next", "turnPark")?.kind;
    if (parkKind === "ready") {
      return this.viewed?.triggerReady?.(combatantId);
    }
    return this.viewed?.actFromDelay?.(combatantId, "after");
  }

  /** @this {CombatTrackerPF} */
  static async _onReadyTurn(_event, target) {
    return this.viewed?.readyCombatant?.(target?.dataset?.combatantId);
  }

  /** @this {CombatTrackerPF} */
  static async _onHoldTurnAfk(_event, target) {
    return this.viewed?.holdCombatant?.(target?.dataset?.combatantId);
  }

  /** @this {CombatTrackerPF} */
  static async _onRunHeldTurn(_event, target) {
    return this.viewed?.runHeldTurn?.(target?.dataset?.combatantId);
  }

  /** @this {CombatTrackerPF} */
  static _onOpenNpcSpotlight(_event, target) {
    if (!game.user?.isGM) return;
    const c = this.viewed?.combatants.get(target?.dataset?.combatantId);
    const actor = c?.actor;
    if (!actor) return;
    actor.sheet?.render?.(true, { focus: true });
  }
}
