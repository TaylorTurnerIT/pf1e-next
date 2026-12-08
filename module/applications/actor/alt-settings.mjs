/**
 * Pathfinder 1e Alt Sheet Settings Editor (Foundry VTT v14 ApplicationV2)
 *
 * Original work: foundryvtt-pf1-alt-sheet/apps/settings.mjs (GPL-3.0)
 * Copyright (C) 2021 Nico Weichbrodt, Tryss Farron (Fair Strides), and Zenvy
 * Ported to ApplicationV2 for PF1e-Next on 2026-12-07 (grey/blue theme-default only).
 */

import { SYSTEM_PATH } from "../../const.mjs";
import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class AltSettingsEditorPF extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(sheet, options = {}) {
    super(options);
    this.sheet = sheet;
  }

  static DEFAULT_OPTIONS = {
    id: "pf1alt-settings-editor",
    classes: ["pf1alt", "app", "settings-editor", ALT_SHEET_DEFAULT_THEME],
    tag: "form",
    window: {
      title: "PF1AS.Config.SheetSettings",
      resizable: true,
    },
    position: {
      width: 480,
      height: 380,
    },
    form: {
      handler: AltSettingsEditorPF.#onSubmit,
      closeOnSubmit: true,
      submitOnChange: false,
    },
    actions: {
      resetAltConfig: AltSettingsEditorPF.#onResetConfig,
    },
  };

  static PARTS = {
    body: {
      template: `${SYSTEM_PATH}/templates/actors/alt/apps/alt-settings.hbs`,
    },
  };

  async _prepareContext() {
    const config = this.sheet.getAltSheetConfig();
    return {
      system: this.sheet.actor.system,
      altSheet: {
        ...config,
        sidebarOptions: {
          false: game.i18n.localize("PF1.No"),
          true: game.i18n.localize("PF1.Yes"),
        },
        links: {
          ...config.links,
          options: {
            none: game.i18n.localize("PF1AS.Links.ModeNone"),
            familiar: game.i18n.localize("PF1AS.Links.ModeFamiliar"),
          },
        },
      },
    };
  }

  static async #onResetConfig() {
    await this.sheet.resetAltSheetConfig();
    await this.close();
  }

  static async #onSubmit(_event, _form, formData) {
    const data = foundry.utils.expandObject(formData.object ?? {});
    const altPatch = data.altSheet ?? {};
    await this.sheet.setAltSheetConfig({
      headerSidebar: altPatch.headerSidebar === "true" || altPatch.headerSidebar === true ? "true" : "false",
      links: { mode: altPatch.links?.mode === "familiar" ? "familiar" : "none" },
    });

    if (data.system) {
      await this.sheet.actor.update({ system: data.system });
    }
  }
}
