const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
import { Singleton } from "./mixins/singleton.mjs";

/**
 * @hideconstructor
 */
export class Troubleshooter extends Singleton(HandlebarsApplicationMixin(ApplicationV2)) {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    id: "pf1-troubleshooter",
    tag: "form",
    classes: ["pf1", "troubleshooter"],
    window: {
      title: "PF1.Troubleshooter.Title",
      icon: "fa-solid fa-screwdriver-wrench",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 460,
    },
    actions: {
      migrate: this._runMigration,
      help: this._openHelp,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/troubleshooter.hbs",
    },
  };

  // Are packs to be unlocked?
  unlock = false;

  // Are already migrated documents to be reprocessed?
  reprocess = false;

  // Migration state
  migrating = { world: false, modules: false };

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    return {
      isGM: game.user.isGM,
      unlockPacks: this.unlock,
      reprocess: this.reprocess,
      migrating: this.migrating,
      links: {
        help: `<a data-action='help'>${game.i18n.localize("PF1.Troubleshooter.Steps.HelpLink")}</a>`,
        report: `<a href="https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/issues">${game.i18n.localize(
          "PF1.Troubleshooter.Steps.ReportLinkText"
        )}</a>`,
        foundry: {
          kb: `<a href="https://foundryvtt.com/kb/">${game.i18n.localize("PF1.Troubleshooter.Steps.FoundryLink")}</a>`,
          discord: '<a href="https://discord.gg/foundryvtt">Foundry VTT</a>',
          channel: "#pf1",
        },
        faq: "https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/wikis/FAQs",
        helpmodule: '<a href="https://foundryvtt.com/packages/find-the-culprit">Find the Culprit</a>',
      },
    };
  }

  /* -------------------------------------------- */

  /**
   * @param {Event} event - Triggering event
   * @param {HTMLElement} button - Source button
   */
  static async _runMigration(event, button) {
    const unlock = this.unlock ?? false;
    const fast = !this.reprocess;

    /** @type {HTMLElement} */
    if (button.disabled) return;

    button.classList.remove("finished");
    button.disabled = true;
    button.classList.add("active");

    const target = button.dataset.target;
    const top = button.closest(".window-content").getBoundingClientRect().top + 20;

    switch (target) {
      case "world":
        this.migrating.world = true;
        await pf1.migrations.migrateWorld({ unlock, fast, server: !fast, dialog: { top } });
        this.migrating.world = false;
        break;

      case "modules":
        this.migrating.modules = true;
        await pf1.migrations.migrateModules({ unlock, fast, server: !fast, dialog: { top } });
        this.migrating.modules = false;
        break;

      default:
        throw new Error(`Unrecognized migration target: "${target}"`);
    }

    this.element?.querySelector(".form-body").classList.remove("migrating");
    button.disabled = false;
    button.classList.remove("active");
    button.classList.add("finished");
  }

  /* -------------------------------------------- */

  /**
   * @param {Event} _event - Triggering event
   */
  static _openHelp(_event) {
    pf1.applications.helpBrowser.openUrl("Home");
  }
  /* -------------------------------------------- */

  /**
   * The event handler for changes to form input elements
   *
   * @override
   * @hidden
   * @param {ApplicationFormConfiguration} formConfig - The configuration of the form being changed
   * @param {Event} event - The triggering event
   */
  _onChangeForm(formConfig, event) {
    const target = event.target;

    switch (target.name) {
      case "unlock":
        this.unlock = target.checked;
        break;
      case "reprocess":
        this.reprocess = target.checked;
        break;
    }
  }

  /* -------------------------------------------- */

  #hooks = [];

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    const migrationButtons = this.element.querySelectorAll("button[data-action='migrate']");

    // React to external migration to minimal degree

    const isMigrating = pf1.migrations.check().need;

    // Disable things if it seems like GM might be running migration
    if (isMigrating && !game.user.isActiveGM) {
      this.migrating.world = true;
      this.migrating.modules = true;
      for (const button of migrationButtons) {
        button.disabled = true;
        button.classList.add("active");
      }

      const hid = Hooks.once("pf1MigrationFinished", () => {
        for (const button of migrationButtons) {
          button.disabled = false;
          this.migrating.world = false;
          this.migrating.modules = false;
        }
      });
      this.#hooks.push(["pf1MigrationFinished", hid]);
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    for (const [event, hookId] of this.#hooks) {
      Hooks.off(event, hookId);
    }
  }

  /**
   * Open troubleshooter
   *
   * @category Advanced
   * @returns {Troubleshooter}
   */
  static open() {
    const app = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id) ?? new this();
    app.render(true);
    return app;
  }
}
