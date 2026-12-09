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

function sanitizeWindowKey(actor) {
  return String(actor?.uuid ?? actor?.id ?? "actor").replaceAll(/[^a-zA-Z0-9_-]/g, "_");
}

export class AltSettingsEditorPF extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(sheet, options = {}) {
    const uniqueId = `pf1alt-settings-editor-${sanitizeWindowKey(sheet?.actor)}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.sheet = sheet;
  }

  static DEFAULT_OPTIONS = {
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
      isOwner: this.sheet?.actor?.isOwner !== false,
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
    if (this.sheet?.actor?.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can reset sheet settings.");
      return;
    }
    await this.sheet.resetAltSheetConfig();
    ui.notifications?.info?.("Alt Sheet settings reset to defaults.");
    await this.close();
  }

  static async #onSubmit(_event, _form, formData) {
    if (this.sheet?.actor?.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can edit sheet settings.");
      return;
    }
    const data = foundry.utils.expandObject(formData.object ?? {});
    const altPatch = data.altSheet ?? {};
    const mergedAlt = foundry.utils.mergeObject(
      this.sheet.getAltSheetConfig(),
      {
        headerSidebar: altPatch.headerSidebar === "true" || altPatch.headerSidebar === true ? "true" : "false",
        links: { mode: altPatch.links?.mode === "familiar" ? "familiar" : "none" },
      },
      { inplace: false },
    );

    // Single atomic actor update combining Alt Sheet config flag and system.config changes
    const updatePayload = {
      "flags.pf1-next.altSheetConfig": mergedAlt,
    };
    if (data.system) {
      updatePayload.system = data.system;
    }
    await this.sheet.actor.update(updatePayload);
    ui.notifications?.info?.("Saved Alt Sheet settings.");
  }
}
