/**
 * Special journal text sheet.
 *
 * @remarks
 * - JournalEntryPageTextSheet is wrong despite looking correct, so we extend prosemirror sheet instead.
 */
export class JournalTextPageSheetPF1 extends foundry.applications.sheets.journal.JournalEntryPageProseMirrorSheet {
  /** @override */
  static VIEW_PARTS = {
    content: {
      template: "systems/pf1/templates/journals/text-view.hbs",
    },
  };

  /**
   * @hidden
   * @override
   */
  async _prepareContentContext(context, options) {
    await super._prepareContentContext(context, options);

    // Add special header data
    /** @type {JournalEntryPage} */
    const page = this.document;

    // Find parent pages if deeper than level 1 heading
    let maxLevel = page.title.level - 1;
    if (maxLevel <= 0) return;

    /** @type {JournalEntry} */
    const parent = page.parent;
    if (!(parent instanceof JournalEntry)) return;

    /** @type {JournalEntryPage[]} */
    const pages = parent.pages.contents.sort((a, b) => a.sort - b.sort);

    const idx = pages.indexOf(page);
    if (idx <= 0) return;

    const headers = [];
    // Traverse backwards
    for (let i = idx - 1; i >= 0; i--) {
      const npage = pages[i];
      const nlevel = npage.title.level;
      if (nlevel <= maxLevel) {
        maxLevel = nlevel - 1;
        headers[maxLevel] = npage;
        if (maxLevel < 1) break;
      }
    }

    context.pf1 = { headers };

    return context;
  }
}
