export class PF1Tour extends foundry.nue.Tour {
  /**
   * {@link Application}s that are currently open.
   *
   * This needs manual tracking from the classes that inherit from `PF1Tour` and
   * render the applications themselves.
   *
   * @type {Map<Application | ApplicationV2>}
   */
  apps = new Map();

  /**
   * Given the ID of a step, returns the step index associated with it.
   *
   * @param {string} id The ID of the step.
   * @returns {number} The step index with the given ID (-1 if not found).
   */
  getStepIndexById(id) {
    return this.steps.findIndex((step) => step.id === id);
  }

  /**
   * Open compendium collection
   *
   * @param {string} compendium - The compendium to open.
   * @param {object} [options={}] - Additional options to pass to the render function.
   * @returns {Promise<foundry.documents.collections.CompendiumCollection>} The opened compendium.
   */
  async openCompendium(compendium, options = {}) {
    /** @type {foundry.documents.collections.CompendiumCollection} */
    const comp = game.packs.get(compendium, { strict: true });

    const app = comp.apps.find((app) => app instanceof comp.applicationClass);

    await app.render({ ...options, force: true });

    this.apps.set(app.id, app);
    return comp;
  }

  /**
   * Closes the currently opened {@link pf1.applications.compendiumBrowser.CompendiumBrowser} or {@link Compendium} either
   * by referencing the variable or checking if the active window is the compendium.
   *
   * @see {@link openCompendiumBrowser}
   * @see {@link Application.close}
   *
   * @param {string} compendium
   * @returns {Promise<void>}
   */
  async closeCompendium(compendium) {
    const compApps = this.apps
      .values()
      .filter(
        (app) => app instanceof foundry.applications.sidebar.apps.Compendium && app.collection.metadata.id === compendium,
      );

    for (const app of compApps) {
      console.debug(`PF1 | Tour | Closing \`${app.constructor.name}\` ${app.id}`);
      this.apps.delete(app.id);
      await app.close();
    }
  }

  /**
   * Expands a compendium folder and parent folders if found in the Compendium tab.
   * Ultimately returns the direct compendium folder.
   *
   * @param {string} pack - The name of the compendium from which to get the folder.
   *
   * @returns {Folder | void} The actors folder.
   */
  expandCompendiumFolder(pack) {
    const compendium = game.packs.get(pack, { strict: true });
    const folder = compendium.folder;

    if (!folder) {
      console.debug(`PF1 | Tour | Folder could not be found for pack "${pack}"`);
      return;
    }

    /**
     * Given a folder it removes the `collapse` tag expanding it and searches for a parent folder in order to to the same.
     *
     * @param {Folder} folder - The folder to expand.
     */
    const clickFolder = (folder) => {
      if (!folder.expanded) {
        document
          .querySelector(`li.directory-item.folder[data-uuid="Folder.${folder.id}"]`)
          ?.querySelector("[data-action='toggleFolder']")
          ?.click();
      }

      // Open parent folders also
      if (folder.folder) clickFolder(folder.folder);
    };

    clickFolder(folder);

    return folder;
  }

  /** @override */
  exit() {
    this.closeApps();
    return super.exit();
  }

  /** @override */
  async complete() {
    this.closeApps();
    return super.complete();
  }

  /**
   * Close any apps opened by this tour.
   */
  closeApps() {
    for (const app of this.apps.values()) {
      app.close();
    }

    this.apps.clear();
  }
}
