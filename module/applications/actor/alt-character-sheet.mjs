/**
 * Pathfinder 1e Alt Character Sheet (Default PC Sheet in PF1e-Next)
 *
 * Original work: foundryvtt-pf1-alt-sheet (GPL-3.0)
 * Copyright (C) 2021 Nico Weichbrodt, Tryss Farron (Fair Strides), and Zenvy
 * Ported to Foundry VTT v14 AppV2 & integrated with PF1e-Next on 2026-12-07.
 */

import { CharacterSheetPF } from "./character-sheet.mjs";
import { AltSheetMixin } from "./alt-sheet-mixin.mjs";
import { openSubsystemsHub } from "../ux-next/alt-subsystems-hub-app.mjs";

export class AltCharacterSheetPF extends AltSheetMixin(CharacterSheetPF) {
  static SHEET_CONFIG = {
    label: "PF1AS.CharacterSheetLabel",
    types: ["character"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    classes: ["pf1n-app"],
    actions: {
      openSubsystemsHub: AltCharacterSheetPF.#onOpenSubsystemsHub,
    },
  };

  static async #onOpenSubsystemsHub() {
    if (!this.actor?.isOwner && !globalThis.game?.user?.isGM) {
      ui.notifications?.warn?.("Only the GM or owner can open the Subsystems Hub.");
      return;
    }
    globalThis.Hooks?.callAll?.("pf1NextOpenSubsystemsHub", this.actor);
    return openSubsystemsHub(this.actor);
  }
}
