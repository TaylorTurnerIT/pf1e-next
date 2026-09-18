/**
 * Journal sheet
 *
 * @hideconstructor
 */
export class JournalEntrySheetPF extends foundry.applications.sheets.journal.JournalEntrySheet {
  static DEFAULT_OPTIONS = {
    actions: {
      goToCategory: this.#goToCategory,
    },
  };

  /**
   * Scroll category into view
   *
   * @this {JournalEntrySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #goToCategory(event, target) {
    const { categoryId: cid } = target.dataset;

    this.element
      .querySelector(`nav.toc .category[data-category-id="${cid}"]`)
      .scrollIntoView();
  }
}
