/**
 * Pathfinder 1e Alt Sheet Note Editor (Foundry VTT v14 ApplicationV2)
 *
 * Original work: foundryvtt-pf1-alt-sheet/apps/note-editor.mjs (GPL-3.0)
 * Copyright (C) 2021 Nico Weichbrodt, Tryss Farron (Fair Strides), and Zenvy
 * Ported to ApplicationV2 for PF1e-Next on 2026-12-07.
 */

import { SYSTEM_PATH } from "../../const.mjs";
import { ALT_SHEET_DEFAULT_THEME } from "./alt-helpers.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class AltNoteEditorPF extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(actor, options = {}) {
    super(options);
    this.actor = actor;
    this.fieldPath = options.fieldPath ?? "";
    this.noteData = String(foundry.utils.getProperty(actor, this.fieldPath) ?? "");
  }

  static DEFAULT_OPTIONS = {
    id: "pf1alt-note-editor",
    classes: ["pf1alt", "app", "note-editor", ALT_SHEET_DEFAULT_THEME],
    tag: "form",
    window: {
      title: "PF1.Notes",
      resizable: true,
    },
    position: {
      width: 420,
      height: 360,
    },
    form: {
      handler: AltNoteEditorPF.#onSubmit,
      closeOnSubmit: true,
      submitOnChange: false,
    },
  };

  static PARTS = {
    body: {
      template: `${SYSTEM_PATH}/templates/actors/alt/apps/alt-note-editor.hbs`,
    },
  };

  async _prepareContext() {
    return {
      noteData: this.noteData,
      altSheet: { theme: ALT_SHEET_DEFAULT_THEME },
    };
  }

  static async #onSubmit(_event, _form, formData) {
    if (!this.actor || !this.fieldPath) return;
    const value = String(formData.object?.noteData ?? "");
    await this.actor.update({ [this.fieldPath]: value });
  }
}
