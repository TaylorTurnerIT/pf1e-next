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

function sanitizeWindowKey(actor) {
  return String(actor?.uuid ?? actor?.id ?? "actor").replaceAll(/[^a-zA-Z0-9_-]/g, "_");
}

export class AltNoteEditorPF extends HandlebarsApplicationMixin(ApplicationV2) {
  #initialSnapshot;

  constructor(actor, options = {}) {
    const fieldSlug = String(options.fieldPath ?? "notes").replaceAll(/[^a-z0-9]+/gi, "-");
    const uniqueId = `pf1alt-note-editor-${sanitizeWindowKey(actor)}-${fieldSlug}`;
    super({ ...options, id: options.id ?? uniqueId });
    this.actor = actor;
    this.fieldPath = options.fieldPath ?? "";
    this.noteData = String(foundry.utils.getProperty(actor, this.fieldPath) ?? "");
    this.#initialSnapshot = this.noteData;
  }

  static DEFAULT_OPTIONS = {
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
      closeOnSubmit: false,
      submitOnChange: false,
    },
  };

  static PARTS = {
    body: {
      template: `${SYSTEM_PATH}/templates/actors/alt/apps/alt-note-editor.hbs`,
    },
  };

  async _prepareContext() {
    const liveVal = String(foundry.utils.getProperty(this.actor, this.fieldPath) ?? "");
    return {
      noteData: liveVal,
      isOwner: this.actor?.isOwner !== false,
      altSheet: { theme: ALT_SHEET_DEFAULT_THEME },
    };
  }

  static async #onSubmit(_event, _form, formData) {
    if (!this.actor || !this.fieldPath) return;
    if (this.actor.isOwner === false) {
      ui.notifications?.warn?.("Only the GM or owner can edit notes on this character.");
      return;
    }
    const value = String(formData.object?.noteData ?? "");
    const liveVal = String(foundry.utils.getProperty(this.actor, this.fieldPath) ?? "");
    if (liveVal !== this.#initialSnapshot && value === this.#initialSnapshot) {
      ui.notifications?.info?.("Note unchanged; kept newer concurrent edit.");
      await this.close();
      return;
    }
    if (liveVal !== this.#initialSnapshot && value !== liveVal) {
      // Both remote and local copies changed — warn cleanly and require a second Save to overwrite!
      this.#initialSnapshot = liveVal;
      ui.notifications?.warn?.(
        "Another user updated this note while you were editing. Review your text and click Save again to overwrite.",
      );
      return;
    }
    await this.actor.update({ [this.fieldPath]: value });
    this.#initialSnapshot = value;
    await this.close();
  }
}
