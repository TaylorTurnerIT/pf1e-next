import {
  LAST_PREPARED_SPELLS_FLAG,
  PF1_NEXT_FLAG_SCOPE,
  buildNonClobberingPreparedSpellsFlagUpdate,
  buildSmartRestSummary,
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

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: ActorRestDialog._rest,
      submitOnChange: false,
      closeOnSubmit: true,
    },
    classes: ["pf1", "pf1n-app", "actor-rest", "standard-form"],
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
    footer: {
      template: "templates/generic/form-footer.hbs",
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
   * @override
   * @hidden
   */
  async _prepareContext(_options) {
    const smartRest = this._getSmartRestSummary(8);
    return {
      buttons: [{ type: "submit", label: "PF1.Rest.Verb", icon: "fa-solid fa-bed" }],
      smartRest,
      keepYesterdaysPreparations: false,
    };
  }

  /**
   * Enhance the rendered form with Smart Rest defaults, expiring-buff preview,
   * and the optional Keep Yesterday's Preparations toggle.
   *
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const root = this.element;
    if (!root || typeof root.querySelector !== "function" || typeof document === "undefined") return;

    this.#restController?.abort();
    this.#restController = new AbortController();

    const smartRest = context?.smartRest ?? this._getSmartRestSummary(8);
    const healthInput = root.querySelector('input[name="restoreHealth"]');
    const dailyInput = root.querySelector('input[name="restoreDailyUses"]');
    const hoursInput = root.querySelector('input[name="hours"]');

    if (!this.#initializedDefaults) {
      this.#initializedDefaults = true;
      if (healthInput) healthInput.checked = Boolean(smartRest.recommendedOptions.restoreHealth);
      if (dailyInput) dailyInput.checked = Boolean(smartRest.recommendedOptions.restoreDailyUses);
    }

    const body = root.querySelector(".form-body");
    if (!body) return;

    let keepChecked = Boolean(context?.keepYesterdaysPreparations);

    const renderPanel = (summary) => {
      const existing = body.querySelector("[data-pf1-next-smart-rest]");
      const existingToggle = existing?.querySelector?.('input[name="keepYesterdaysPreparations"]');
      if (existingToggle) keepChecked = Boolean(existingToggle.checked);
      existing?.remove();

      const panel = document.createElement("div");
      panel.dataset.pf1NextSmartRest = "true";
      panel.className = "pf1-next-smart-rest";

      const optionsWrap = document.createElement("div");
      optionsWrap.className = "options";
      const keepLabel = document.createElement("label");
      keepLabel.className = "checkbox";
      const keepCheckbox = document.createElement("input");
      keepCheckbox.type = "checkbox";
      keepCheckbox.name = "keepYesterdaysPreparations";
      keepCheckbox.checked = keepChecked;
      keepCheckbox.disabled = !summary.hasSavedPreparations && !summary.hasCurrentPreparations;
      keepCheckbox.addEventListener?.("change", () => {
        keepChecked = Boolean(keepCheckbox.checked);
      }, { signal: this.#restController.signal });
      keepLabel.append(keepCheckbox);
      const keepText = summary.hasSavedPreparations
        ? ` Keep Yesterday's Preparations (${summary.savedPreparationsCount})`
        : " Keep Yesterday's Preparations";
      keepLabel.append(document.createTextNode(keepText));
      optionsWrap.append(keepLabel);
      panel.append(optionsWrap);

      if (summary.expiringBuffs.length > 0) {
        const buffNote = document.createElement("p");
        buffNote.className = "hint";
        const names = summary.expiringBuffs.map((b) => `${b.name} (${b.shortLabel})`).join(", ");
        buffNote.textContent = `Expiring during ${summary.hours}h rest: ${names}`;
        panel.append(buffNote);
      }

      if (summary.nonRecoverableNotes.length > 0) {
        const warnNote = document.createElement("p");
        warnNote.className = "hint";
        warnNote.textContent = summary.nonRecoverableNotes.join(" ");
        panel.append(warnNote);
      }

      body.append(panel);
    };

    renderPanel(smartRest);

    if (hoursInput && typeof hoursInput.addEventListener === "function") {
      hoursInput.addEventListener("input", () => {
        const nextHours = Number(hoursInput.value);
        renderPanel(this._getSmartRestSummary(Number.isFinite(nextHours) ? nextHours : 8));
      }, { signal: this.#restController.signal });
    }
  }

  /**
   * @override
   * @hidden
   */
  async _onClose(options) {
    this.#restController?.abort();
    this.#restController = null;
    this.#initializedDefaults = false;
    return super._onClose?.(options);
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
    delete rawOptions.keepYesterdaysPreparations;

    const canMutateActor = Boolean(globalThis.game?.user?.isGM || this.actor?.isOwner);
    const existingFlag = this.actor?.getFlag?.(PF1_NEXT_FLAG_SCOPE, LAST_PREPARED_SPELLS_FLAG)
      ?? this.actor?.flags?.[PF1_NEXT_FLAG_SCOPE]?.[LAST_PREPARED_SPELLS_FLAG];
    const currentSnapshot = snapshotPreparedSpells(this.actor);

    // Non-clobbering save of prepared spells before rest resets preparation counters:
    // - Never overwrite an existing snapshot with null/empty.
    // - When current prepared spells exist, update the snapshot (even on Day 2 evening with Keep checked)
    //   and prefer currentSnapshot so stale Day 1 snapshots never overwrite today's loadout.
    const flagUpdate = buildNonClobberingPreparedSpellsFlagUpdate(existingFlag, currentSnapshot, {
      preserveExisting: !currentSnapshot,
    });

    await this.actor.performRest(rawOptions);

    if (!canMutateActor) return;

    if (keepYesterdaysPreparations) {
      const snapshotToRestore = currentSnapshot ?? existingFlag;
      const plan = planKeepYesterdaysPreparations(snapshotToRestore, this.actor);
      if (plan.ok && plan.itemUpdates.length > 0 && typeof this.actor.updateEmbeddedDocuments === "function") {
        await this.actor.updateEmbeddedDocuments("Item", [...plan.itemUpdates]);
      }
    }

    if (flagUpdate && typeof this.actor.setFlag === "function") {
      await this.actor.setFlag(flagUpdate.flagScope, flagUpdate.flagKey, flagUpdate.value);
    }
  }
}
