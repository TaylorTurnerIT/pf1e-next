/**
 * @import { MigrationCategory } from "@root/migration/migration-category.mjs"
 */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class MigrationIssuesDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  get category() {
    return this.options.category;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["pf1", "migration-issues"],
    window: {
      icon: "fa-solid fa-bug",
      resizable: true,
      minimizable: false,
    },
    position: {
      width: 620,
    },
    actions: {
      copyUuid: this._onCopyUUID,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/migration-issues.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    return game.i18n.localize("PF1.Migration.Dialog.Issues") + " – " + this.category.label;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(_options) {
    /** @type {MigrationCategory} */
    const category = this.category;

    return {
      errors: category.getErrorEntries(),
      invalid: category.getInvalidEntries(),
    };
  }

  /**
   * Copy UUID
   *
   * @private
   * @this {MigrationIssuesDialog}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCopyUUID(event, target) {
    const { id, uuid } = target.dataset;

    game.clipboard.copyPlainText(uuid || id);
    const type = uuid ? "UUID" : "ID";

    ui.notifications.info("DOCUMENT.IdCopiedClipboard", { format: { label: "", type, id: uuid || id } });
  }

  /**
   * Open Issues Dialog
   *
   * @param {MigrationCategory} category
   * @returns {MigrationIssuesDialog}
   */
  static open(category) {
    const app = new this({ category });
    app.render(true);
    return app;
  }
}
