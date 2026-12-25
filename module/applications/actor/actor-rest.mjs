import {
  LAST_PREPARED_SPELLS_FLAG,
  PF1_NEXT_FLAG_SCOPE,
  buildNonClobberingPreparedSpellsFlagUpdate,
  buildSmartRestSummary,
  computeRawRestRecoveryPlan,
  planKeepYesterdaysPreparations,
  snapshotPreparedSpells,
} from "../../ux-next/apps/smart-rest-helpers.ts";

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An application that renders a form to configure the resting behavior of an Actor
 *
 * Provenance: original_book_verified: false.
 */
export class ActorRestDialog extends HandlebarsApplicationMixin(DocumentSheetV2) {
  #restController = null;
  #initializedDefaults = false;
  #hours = 8;
  #restoreHealth = null;
  #restoreDailyUses = null;
  #longTermCare = false;
  #keepYesterdaysPreparations = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: ActorRestDialog._rest,
      submitOnChange: false,
      closeOnSubmit: true,
    },
    actions: {
      cancel: ActorRestDialog._onCancel,
    },
    classes: ["pf1", "pf1n-app", "is-shell-managed", "actor-rest", "standard-form"],
    window: {
      icon: "fa-solid fa-bed",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 500,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/actor-rest.hbs",
    },
  };

  /**
   * Build the Smart Rest summary for this actor without mutating legacy rest behavior.
   *
   * @param {number} [hours=8]
   * @returns {import("../../ux-next/apps/smart-rest-helpers.ts").SmartRestSummary}
   */
  _getSmartRestSummary(hours = 8) {
    const worldTime = Number(globalThis.game?.time?.worldTime ?? 0) || 0;
    return buildSmartRestSummary(this.actor, { hours, currentWorldTimeSeconds: worldTime });
  }

  /**
   * Build the declarative Smart Rest view model consumed by `actor-rest.hbs`.
   *
   * @param {number} [hours=8]
   * @param {boolean} [keepChecked=false]
   * @returns {{
   *   smartRest: import("../../ux-next/apps/smart-rest-helpers.ts").SmartRestSummary,
   *   keepYesterdaysPreparations: boolean,
   *   canKeepPreparations: boolean,
   *   keepDisabled: boolean,
   *   keepLabel: string,
   *   keepDisabledReason: string,
   *   hasExpiringBuffs: boolean,
   *   expiringBuffsText: string,
   *   hasNonRecoverableNotes: boolean,
   *   nonRecoverableText: string,
   * }}
   */
  _buildSmartRestView(hours = 8, keepChecked = false) {
    const safeHours = Number.isFinite(hours) && hours >= 0 ? Math.floor(hours) : 8;
    const smartRest = this._getSmartRestSummary(safeHours);
    const hasPreparations = Boolean(smartRest.hasSavedPreparations || smartRest.hasCurrentPreparations);
    const canKeepPreparations = smartRest.isFullRest && hasPreparations;
    const keepLabel = smartRest.hasSavedPreparations
      ? `Keep Yesterday's Preparations (${smartRest.savedPreparationsCount})`
      : "Keep Yesterday's Preparations";
    let keepDisabledReason = "";
    if (!hasPreparations) {
      keepDisabledReason = "No prepared spells or saved preparation snapshot available for this actor.";
    }
    else if (!smartRest.isFullRest) {
      keepDisabledReason = "Requires at least 8 hours of rest to restore spell preparations.";
    }
    const expiringBuffsText = smartRest.expiringBuffs.length > 0
      ? `Expiring during ${smartRest.hours}h rest: ${smartRest.expiringBuffs.map((b) => `${b.name} (${b.shortLabel})`).join(", ")}`
      : "";
    const nonRecoverableText = smartRest.nonRecoverableNotes.length > 0
      ? smartRest.nonRecoverableNotes.join(" ")
      : "";

    return {
      smartRest,
      keepYesterdaysPreparations: canKeepPreparations && keepChecked,
      canKeepPreparations,
      keepDisabled: !canKeepPreparations,
      keepLabel,
      keepDisabledReason,
      hasExpiringBuffs: smartRest.expiringBuffs.length > 0,
      expiringBuffsText,
      hasNonRecoverableNotes: smartRest.nonRecoverableNotes.length > 0,
      nonRecoverableText,
    };
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(_options) {
    const smartRestView = this._buildSmartRestView(this.#hours, this.#keepYesterdaysPreparations);
    const restoreHealth = this.#restoreHealth ?? Boolean(smartRestView.smartRest.recommendedOptions.restoreHealth);
    const restoreDailyUses = this.#restoreDailyUses
      ?? Boolean(smartRestView.smartRest.recommendedOptions.restoreDailyUses);
    const actorKey = String(this.actor?.id ?? this.actor?.uuid ?? "actor").replaceAll(/[^a-zA-Z0-9_-]/g, "");

    return {
      buttons: [
        {
          type: "submit",
          label: "PF1.Rest.Verb",
          icon: "fa-solid fa-bed",
          cssClass: "pf1n-btn pf1n-btn--primary",
        },
        {
          type: "button",
          action: "cancel",
          label: "PF1.Cancel",
          cssClass: "pf1n-btn pf1n-btn--ghost",
        },
      ],
      durationInputId: `pf1n-rest-hours-${actorKey || "actor"}`,
      restoreHealth,
      restoreDailyUses,
      longTermCare: this.#longTermCare,
      ...smartRestView,
    };
  }

  /**
   * Keep the declaratively rendered Smart Rest preview in sync when the user edits
   * the rest duration without replacing DOM nodes or losing focus.
   *
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const root = this.element;
    if (!root || typeof root.querySelector !== "function") return;

    this.#restController?.abort();
    this.#restController = new AbortController();
    const { signal } = this.#restController;

    const smartRestView = context?.smartRest
      ? {
          smartRest: context.smartRest,
          keepYesterdaysPreparations: Boolean(context.keepYesterdaysPreparations),
          canKeepPreparations: Boolean(
            context.canKeepPreparations
            ?? (context.smartRest.hasSavedPreparations || context.smartRest.hasCurrentPreparations),
          ),
          keepDisabled: Boolean(
            context.keepDisabled
            ?? !(context.smartRest.hasSavedPreparations || context.smartRest.hasCurrentPreparations),
          ),
          keepLabel: context.keepLabel
            ?? (context.smartRest.hasSavedPreparations
              ? `Keep Yesterday's Preparations (${context.smartRest.savedPreparationsCount})`
              : "Keep Yesterday's Preparations"),
          keepDisabledReason: context.keepDisabledReason ?? "",
          hasExpiringBuffs: Boolean(context.hasExpiringBuffs ?? context.smartRest.expiringBuffs.length > 0),
          expiringBuffsText: context.expiringBuffsText ?? "",
          hasNonRecoverableNotes: Boolean(
            context.hasNonRecoverableNotes ?? context.smartRest.nonRecoverableNotes.length > 0,
          ),
          nonRecoverableText: context.nonRecoverableText ?? "",
        }
      : this._buildSmartRestView(this.#hours, this.#keepYesterdaysPreparations);

    const healthInput = root.querySelector('input[name="restoreHealth"]');
    const dailyInput = root.querySelector('input[name="restoreDailyUses"]');
    const careInput = root.querySelector('input[name="longTermCare"]');
    const hoursInput = root.querySelector('input[name="hours"]');
    const keepInput = root.querySelector('input[name="keepYesterdaysPreparations"]');
    const keepRow = root.querySelector("[data-smart-rest-keep-row]");
    const keepLabelEl = root.querySelector("[data-smart-rest-keep-label]");
    const keepHintEl = root.querySelector("[data-smart-rest-keep-hint]");
    const expiringEl = root.querySelector("[data-smart-rest-expiring]");
    const nonRecoverableEl = root.querySelector("[data-smart-rest-non-recoverable]");

    if (!this.#initializedDefaults) {
      this.#initializedDefaults = true;
      this.#hours = smartRestView.smartRest.hours;
      this.#restoreHealth = Boolean(smartRestView.smartRest.recommendedOptions.restoreHealth);
      this.#restoreDailyUses = Boolean(smartRestView.smartRest.recommendedOptions.restoreDailyUses);
      this.#longTermCare = Boolean(careInput?.checked);
      this.#keepYesterdaysPreparations = Boolean(smartRestView.keepYesterdaysPreparations);
      if (healthInput) healthInput.checked = this.#restoreHealth;
      if (dailyInput) dailyInput.checked = this.#restoreDailyUses;
      if (keepInput) keepInput.checked = this.#keepYesterdaysPreparations;
    }

    const syncSmartRestDom = (view, preserveKeepChecked) => {
      const isFull = Boolean(view.smartRest?.isFullRest);
      if (dailyInput) {
        dailyInput.disabled = !isFull;
        if (!isFull) {
          dailyInput.checked = false;
          this.#restoreDailyUses = false;
        }
      }
      if (careInput) {
        careInput.disabled = !isFull;
        if (!isFull) {
          careInput.checked = false;
          this.#longTermCare = false;
        }
      }
      if (keepInput) {
        const nextChecked = preserveKeepChecked
          ? Boolean(keepInput.checked)
          : Boolean(view.keepYesterdaysPreparations);
        keepInput.disabled = view.keepDisabled;
        keepInput.checked = view.keepDisabled ? false : nextChecked;
        this.#keepYesterdaysPreparations = Boolean(keepInput.checked);
      }
      if (keepLabelEl) keepLabelEl.textContent = view.keepLabel;
      if (keepRow) {
        keepRow.classList?.toggle?.("is-disabled", view.keepDisabled);
        if (view.keepDisabledReason) {
          keepRow.setAttribute?.("data-tooltip", view.keepDisabledReason);
        }
        else {
          keepRow.removeAttribute?.("data-tooltip");
        }
      }
      if (keepHintEl) {
        keepHintEl.hidden = !view.keepDisabledReason;
        keepHintEl.textContent = view.keepDisabledReason;
      }
      if (expiringEl) {
        expiringEl.hidden = !view.hasExpiringBuffs;
        expiringEl.textContent = view.expiringBuffsText;
      }
      if (nonRecoverableEl) {
        nonRecoverableEl.hidden = !view.hasNonRecoverableNotes;
        nonRecoverableEl.textContent = view.nonRecoverableText;
      }
    };

    syncSmartRestDom(smartRestView, Boolean(keepInput?.checked));

    healthInput?.addEventListener?.("change", () => {
      this.#restoreHealth = Boolean(healthInput.checked);
    }, { signal });

    dailyInput?.addEventListener?.("change", () => {
      this.#restoreDailyUses = Boolean(dailyInput.checked);
    }, { signal });

    careInput?.addEventListener?.("change", () => {
      this.#longTermCare = Boolean(careInput.checked);
    }, { signal });

    keepInput?.addEventListener?.("change", () => {
      this.#keepYesterdaysPreparations = Boolean(keepInput.checked);
    }, { signal });

    hoursInput?.addEventListener?.("input", () => {
      const nextHours = Number(hoursInput.value);
      this.#hours = Number.isFinite(nextHours) && nextHours >= 0 ? Math.floor(nextHours) : 8;
      const keepChecked = Boolean(keepInput?.checked ?? this.#keepYesterdaysPreparations);
      syncSmartRestDom(this._buildSmartRestView(this.#hours, keepChecked), true);
    }, { signal });
  }

  /**
   * @override
   * @hidden
   */
  async _onClose(options) {
    this.#restController?.abort();
    this.#restController = null;
    this.#initializedDefaults = false;
    this.#hours = 8;
    this.#restoreHealth = null;
    this.#restoreDailyUses = null;
    this.#longTermCare = false;
    this.#keepYesterdaysPreparations = false;
    return super._onClose?.(options);
  }

  /**
   * Close the rest dialog without applying rest changes.
   *
   * @hidden
   * @this {ActorRestDialog}
   * @returns {Promise<ActorRestDialog>}
   */
  static _onCancel() {
    return this.close?.();
  }

  /**
   * Alias the document property to actor
   *
   * @hidden
   * @type {pf1.documents.ActorPF}
   */
  get actor() {
    return this.document;
  }

  /**
   * Configure the title of the actor rest window to include the Actor name
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${_loc("PF1.Rest.Verb")}: ${this.actor.name}`;
  }

  /**
   * Trigger the actor rest with the provided form input as options.
   *
   * @hidden
   * @internal
   * @this {ActorRestDialog}
   * @param {SubmitEvent} event                                     The originating form submission event
   * @param {HTMLFormElement} form                                  The form element that was submitted
   * @param {FormDataExtended} formData                             Processed data for the submitted form
   * @param {Partial<ActorRestOptions> & { keepYesterdaysPreparations?: boolean }} formData.object The resting configuration
   * @returns {Promise<void>}
   */
  static async _rest(event, form, formData) {
    const rawOptions = { ...formData?.object };
    const keepYesterdaysPreparations = Boolean(rawOptions.keepYesterdaysPreparations);
    const advanceWorldTime = Boolean(rawOptions.advanceWorldTime);
    const expireBuffsOnRest = Boolean(rawOptions.expireBuffs ?? advanceWorldTime);
    delete rawOptions.keepYesterdaysPreparations;
    delete rawOptions.advanceWorldTime;
    delete rawOptions.expireBuffs;

    const hours = Math.max(0, Math.floor(Number(rawOptions.hours ?? 8) || 0));
    const worldTime = Number(globalThis.game?.time?.worldTime ?? 0) || 0;
    const summaryBeforeRest = buildSmartRestSummary(this.actor, { hours, currentWorldTimeSeconds: worldTime });
    const recoveryPlan = computeRawRestRecoveryPlan(this.actor, {
      hours,
      restoreHealth: rawOptions.restoreHealth !== false && Boolean(rawOptions.restoreHealth),
      restoreDailyUses: Boolean(rawOptions.restoreDailyUses),
      longTermCare: Boolean(rawOptions.longTermCare),
      keepYesterdaysPreparations,
    });

    const canMutateActor = Boolean(globalThis.game?.user?.isGM || this.actor?.isOwner);
    const existingFlag = this.actor?.getFlag?.(PF1_NEXT_FLAG_SCOPE, LAST_PREPARED_SPELLS_FLAG)
      ?? this.actor?.flags?.[PF1_NEXT_FLAG_SCOPE]?.[LAST_PREPARED_SPELLS_FLAG];
    const currentSnapshot = snapshotPreparedSpells(this.actor);

    // Non-clobbering save of prepared spells before rest resets preparation counters:
    // - Never overwrite an existing snapshot with null/empty.
    // - When current prepared spells exist, update the snapshot (even on Day 2 evening with Keep checked)
    //   and prefer currentSnapshot so stale Day 1 snapshots never overwrite today's loadout.
    const flagUpdate = recoveryPlan.isFullRest
      ? buildNonClobberingPreparedSpellsFlagUpdate(existingFlag, currentSnapshot, {
          preserveExisting: !currentSnapshot,
        })
      : null;

    if (recoveryPlan.isFullRest) {
      // Full night's rest (hours >= 8)
      const restOptionsForPerform = {
        ...rawOptions,
        hours,
        ...(recoveryPlan.isNonLiving ? { restoreHealth: false } : {}),
      };
      await this.actor.performRest(restOptionsForPerform);

      if (canMutateActor && typeof this.actor?.update === "function") {
        const postPatch = {};
        // Multi-day complete bed rest scaling (`floor(hours / 24)` beyond upstream 1-day cap)
        if (recoveryPlan.effectiveRestoreHealth && recoveryPlan.extraBedRestHp > 0) {
          const curHp = Number(this.actor.system?.attributes?.hp?.value ?? 0);
          const maxHp = Number(this.actor.system?.attributes?.hp?.max ?? curHp);
          const nextHp = Math.min(maxHp, curHp + recoveryPlan.extraBedRestHp);
          if (nextHp > curHp) postPatch["system.attributes.hp.value"] = nextHp;
        }
        if (recoveryPlan.effectiveRestoreHealth && recoveryPlan.extraBedRestAbilityDamage > 0) {
          const abilities = this.actor.system?.abilities ?? {};
          for (const [k, abil] of Object.entries(abilities)) {
            const dmg = Number(abil?.damage ?? 0);
            if (dmg > 0) {
              postPatch[`system.abilities.${k}.damage`] = Math.max(0, dmg - recoveryPlan.extraBedRestAbilityDamage);
            }
          }
        }
        // OA p. 11: Full 8h rest clears ALL Kineticist Burn nonlethal (even >= 9 burn) and resets burn count to 0
        if (recoveryPlan.clearKineticistBurn) {
          postPatch["system.attributes.hp.nonlethal"] = recoveryPlan.nextNonlethalHp;
          if (this.actor.flags?.[PF1_NEXT_FLAG_SCOPE]?.kineticist?.burn !== undefined) {
            postPatch[`flags.${PF1_NEXT_FLAG_SCOPE}.kineticist.burn`] = 0;
          }
          if (this.actor.flags?.[PF1_NEXT_FLAG_SCOPE]?.burn !== undefined) {
            postPatch[`flags.${PF1_NEXT_FLAG_SCOPE}.burn`] = 0;
          }
          if (this.actor.system?.resources?.burn?.value !== undefined) {
            postPatch["system.resources.burn.value"] = 0;
          }
          if (this.actor.system?.attributes?.burn?.value !== undefined) {
            postPatch["system.attributes.burn.value"] = 0;
          }
        }
        if (Object.keys(postPatch).length > 0) {
          await this.actor.update(postPatch);
        }
      }
    }
    else {
      // CRB pp. 191, 218-220 & OA p. 11: Rests under 8 hours NEVER heal lethal HP, ability damage,
      // Long-Term Care, daily spells/uses, or Kineticist Burn nonlethal damage.
      // Only ordinary nonlethal damage heals at 1/HD per hour.
      if (canMutateActor && recoveryPlan.ordinaryNonlethalHealed > 0 && typeof this.actor?.update === "function") {
        await this.actor.update({
          "system.attributes.hp.nonlethal": recoveryPlan.nextNonlethalHp,
        });
      }
      if (typeof this.actor?.performRest === "function") {
        const shortRestOpts = {
          ...rawOptions,
          hours,
          restoreHealth: false,
          restoreDailyUses: false,
        };
        if (rawOptions.longTermCare !== undefined) shortRestOpts.longTermCare = false;
        await this.actor.performRest(shortRestOpts);
      }
    }

    if (!canMutateActor) return;

    // Gate Keep Yesterday's Preparations strictly on hours >= 8 AND restoreDailyUses === true
    if (recoveryPlan.effectiveKeepPreparations) {
      const snapshotToRestore = currentSnapshot ?? existingFlag;
      const plan = planKeepYesterdaysPreparations(snapshotToRestore, this.actor);
      if (plan.ok && plan.itemUpdates.length > 0 && typeof this.actor.updateEmbeddedDocuments === "function") {
        await this.actor.updateEmbeddedDocuments("Item", [...plan.itemUpdates]);
      }
    }

    if (flagUpdate && typeof this.actor.setFlag === "function") {
      await this.actor.setFlag(flagUpdate.flagScope, flagUpdate.flagKey, flagUpdate.value);
    }

    // Optional world-time advancement and expiring buff cleanup on rest
    const activeGame = typeof game === "undefined" ? null : game;
    if (advanceWorldTime && hours > 0 && activeGame?.user?.isGM && typeof activeGame?.time?.advance === "function") {
      await activeGame.time.advance(hours * 3_600);
    }
    if (expireBuffsOnRest && hours > 0 && summaryBeforeRest.expiringBuffs.length > 0) {
      const buffUpdates = summaryBeforeRest.expiringBuffs
        .filter((b) => b.source === "actor-buff-item")
        .map((b) => ({ _id: b.id, "system.active": false }));
      if (buffUpdates.length > 0 && typeof this.actor.updateEmbeddedDocuments === "function") {
        await this.actor.updateEmbeddedDocuments("Item", buffUpdates);
      }
    }
  }
}
