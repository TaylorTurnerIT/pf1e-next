import { PF1Tour } from "./base-tours.mjs";

export class PF1ActorSheetTour extends PF1Tour {
  /**
   * @type {Application|foundry.applications.api.ApplicationV2}
   */
  activeSheet = null;

  /**
   * Opens the sheet of the actor used for the tour and assigns it to `this.activeSheet`.
   *
   * @param {object} [options={}] - Options to pass to the render function.
   *
   * @returns {Promise<ActorSheet>} The opened sheet.
   */
  async openSheet(options = {}) {
    const comp = game.packs.get(this.config.compendiumId, { strict: true });

    /** @type {pf1.documents.actor.ActorPF | undefined} */
    const actor = await comp.getDocument(this.config.actorId);
    if (!actor) {
      throw new Error(`Actor with ID ${this.config.actorId} not found in compendium ${this.config.compendiumId}`);
    }

    /** @type {ActorSheet | undefined} */
    const sheet = actor.sheet;
    if (sheet instanceof foundry.applications.api.ApplicationV2) {
      await sheet.render({ ...options, force: true, focus: true });
    } else {
      await sheet._render(true, { focus: true, ...options });
    }

    this.activeSheet = sheet;

    // Add sheet to apps
    this.apps.set(sheet.id, sheet);
    return sheet;
  }

  /** @override */
  async start() {
    ui.sidebar.activateTab("compendium"); // Deprecated in v13
    //ui.sidebar.changeTab("compendium"); // New method, doesn't work in v12

    await super.start();
  }

  /** @override */
  async previous() {
    switch (this.previousStep?.id) {
      // Returning to the Compendium tab after opening the compendium
      case this.StepsEnum.GO_TO_BASIC_MONSTERS:
        this._debug(`(previous) Closing Basic Monsters compendium to return to the compendium tab`);
        await this.closeCompendium();
        // FIXME: Tear down sticky instructions. Seems like a Foundry bug.
        await this._postStep();
        break;
      case this.StepsEnum.HIGHLIGHT_STREET_MAGICIAN_IN_COMPENDIUM:
        this._debug(`(previous) Closing sheet to return to the compendium`);
        await this.activeSheet?.close();
        break;
      default:
        if (!this.previousStep) {
          this._warn(`(previous) The previous step to ${this.currentStep?.id} doesn't seem exist.`);
        }
        break;
    }

    await super.previous();
  }

  /** @override */
  async _preStep() {
    // Based on the current step index we'll know if the character sheet needs to be opened
    // From HIGHLIGHT_SHEET onwards we'll be overseeing the character sheet
    if (this.stepIndex >= this.getStepIndexById(this.StepsEnum.HIGHLIGHT_SHEET)) {
      this._debug(`(${this._preStep.name}) Opening character sheet for overview`);
      await this.openSheet(this.config.actorId);
    }

    if (this.currentStep.tabs) {
      let tabs = this.currentStep.tabs;
      if (!Array.isArray(this.currentStep.tabs)) tabs = [tabs];
      const sheet = this.activeSheet;
      if (sheet) {
        for (const tab of tabs) {
          if (tab.setting && !game.settings.get("pf1", tab.setting)) continue;
          this._debug(`(_preStep) Activating ${tab.id} (${tab.group}) tab`);
          sheet.activateTab(tab.id, { group: tab.group });
        }
      }
    }

    // Actions for *specific* steps
    switch (this.currentStep?.id) {
      case this.StepsEnum.GO_TO_BASIC_MONSTERS:
        // We need to expand the Actors folder for the selector of this step to work
        this._debug(`(_preStep) Expanding Actors folder`);
        this.expandCompendiumFolder(this.config.compendiumId);
        break;
      case this.StepsEnum.HIGHLIGHT_STREET_MAGICIAN_IN_COMPENDIUM:
        // We need to open the Basic Monsters compendium
        this._debug(`(_preStep) Rendering Basic Monsters compendium`);
        await this.openCompendium(this.config.compendiumId);
        break;
      case this.StepsEnum.SPELLBOOKS_CONFIGURATION:
        // Expand the Configuration section
        this._debug(`(_preStep) Opening primary spellbook configuration`);
        // At this point we don't have a targetElement so we need to find it by selector
        document.querySelector(this.currentStep?.selector)?.click();
        break;
      default:
        if (!this.currentStep?.id) {
          this._warn(`(_preStep) The current step doesn't seem to have an ID.`);
          return;
        }
        break;
    }

    await super._preStep();
  }

  /** @override */
  async _postStep() {
    await super._postStep();

    switch (this.currentStep?.id) {
      // After highlighting the entry in the compendium, we need to open the sheet
      case this.StepsEnum.HIGHLIGHT_STREET_MAGICIAN_IN_COMPENDIUM:
        this._debug(`(_postStep) Closing Basic Monsters compendium`);
        this.closeCompendium(); // TODO: Make this more general and controlled by base tours
        break;
      case this.StepsEnum.SPELLBOOKS_CONFIGURATION:
        this._debug(`(_postStep) Closing primary spellbook configuration`);
        this.targetElement?.click();
        break;
      default:
        if (!this.currentStep?.id) {
          this._warn(`(_postStep) The current step doesn't seem to have an ID.`);
          return;
        }
        break;
    }
  }
}
