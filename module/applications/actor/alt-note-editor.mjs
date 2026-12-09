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
  #conflictRemoteText = null;
  #draftText = null;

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
      width: 440,
      height: 380,
    },
    actions: {
      loadRemoteNote: AltNoteEditorPF.#onLoadRemoteNote,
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
    const hasConflict = this.#conflictRemoteText !== null;
    return {
      noteData: hasConflict ? (this.#draftText ?? liveVal) : liveVal,
      isOwner: this.actor?.isOwner !== false,
      hasConflict,
      conflictRemoteText: this.#conflictRemoteText,
      saveButtonLabel: hasConflict ? "Overwrite & Save" : null,
      altSheet: { theme: ALT_SHEET_DEFAULT_THEME },
    };
  }

  static #onLoadRemoteNote() {
    const liveVal = String(foundry.utils.getProperty(this.actor, this.fieldPath) ?? "");
    this.#initialSnapshot = liveVal;
    this.#conflictRemoteText = null;
    this.#draftText = null;
    this.noteData = liveVal;
    ui.notifications?.info?.("Loaded the latest saved note text.");
    this.render({ force: false });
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
      // Both remote and local copies changed — display remote text inside the dialog so user can compare!
      this.#initialSnapshot = liveVal;
      this.#conflictRemoteText = liveVal;
      this.#draftText = value;
      ui.notifications?.warn?.(
        "Another user updated this note while you were editing. Compare the remote text shown above, then click Load Remote Text or Overwrite & Save.",
      );
      this.render({ force: false });
      return;
    }
    await this.actor.update({ [this.fieldPath]: value });
    this.#initialSnapshot = value;
    this.#conflictRemoteText = null;
    this.#draftText = null;
    await this.close();
  }
}
