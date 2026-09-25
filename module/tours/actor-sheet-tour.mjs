import { PF1Tour } from "./abstract/base-tour.mjs";

export class PF1ActorSheetTour extends PF1Tour {
  /**
   * @type {Application | foundry.applications.api.ApplicationV2}
   */
  activeSheet = null;

  /**
   * Opens the sheet of the actor used for the tour and assigns it to `this.activeSheet`.
   *
   * @param {object} [options={}] - Options to pass to the render function.
   *
   * @returns {Promise<pf1.applications.actor.abstract.ActorSheetPF>} The opened sheet.
   */
  async openSheet(options = {}) {
    console.debug(`PF1 | Tour | ${this._preStep.name} | Opening character sheet for overview`);

    /** @type {pf1.documents.ActorPF} */
    const actor = await fromUuid(this.config.actor);
    if (!actor) throw new Error(`Actor "${this.config.actor}" not found!`);

    /** @type {foundry.applications.sheets.ActorSheet | undefined} */
    const sheet = actor.sheet;
    await sheet.render({ ...options, force: true, focus: true });

    this.activeSheet = sheet;

    // Add sheet to apps
    this.apps.set(sheet.id, sheet);
    return sheet;
  }

  /** @override */
  async previous() {
    const rollback = this.currentStep?.rollback;
    if (rollback) {
      if (rollback?.closeSheet)
        await this.activeSheet?.close();

      if (rollback?.closeCompendium)
        await this.closeCompendium(this.config.pack);
    }

    await super.previous();
  }

  /** @override */
  async _preStep() {
    if (this.currentStep.sidebar) {
      const { tab, group } = this.currentStep.sidebar;
      ui.sidebar.changeTab(tab, group);
    }

    // Based on the current step index we'll know if the character sheet needs to be opened
    // From HIGHLIGHT_SHEET onwards we'll be overseeing the character sheet
    if (this.stepIndex >= this.steps.findIndex((step) => step.openSheet)) {
      await this.openSheet();
    }

    if (this.currentStep?.openSheet)
      await this.openSheet();

    if (this.currentStep?.openCompendium) await this.openCompendium(this.config.pack);
    if (this.currentStep?.openFolder) this.expandCompendiumFolder(this.config.pack);

    if (this.currentStep.tabs && this.activeSheet) {
      let tabs = this.currentStep.tabs;
      if (!Array.isArray(tabs)) tabs = [tabs];
      for (const tab of tabs) {
        console.debug(`PF1 | Tour | _preStep | Activating tab: ${tab.id} (${tab.group})`);
        this.activeSheet.changeTab(tab.id, tab.group);
      }
    }

    await super._preStep();
  }

  /** @override */
  async _postStep() {
    await super._postStep();

    if (this.currentStep?.closeCompendium) await this.closeCompendium(this.config.pack);
  }
}
