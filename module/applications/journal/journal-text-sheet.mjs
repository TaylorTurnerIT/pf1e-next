/**
 * Special journal text sheet.
 *
 * @remarks
 * - JournalEntryPageTextSheet is wrong despite looking correct, so we extend prosemirror sheet instead.
 *
 * @hideconstructor
 */
export class JournalTextPageSheetPF1 extends foundry.applications.sheets.journal.JournalEntryPageProseMirrorSheet {
  /**
   * @override
   * @hidden
   */
  static VIEW_PARTS = {
    content: {
      template: "systems/pf1/templates/journals/text-view.hbs",
    },
  };

  /**
   * @override
   * @hidden
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  async _prepareContentContext(context, options) {
    await super._prepareContentContext(context, options);

    // Add special header data
    /** @type {JournalEntryPage} */
    const page = this.document;

    /** @type {JournalEntry} */
    const journal = page.parent;
    if (!(journal instanceof JournalEntry)) return;

    const headers = [];
    const category = journal.categories.get(page.category);
    context.pf1 = { category, headers };

    if (category) headers.push(category);

    // Find parent pages if deeper than level 1 heading
    let maxLevel = page.title.level - 1;
    if (maxLevel <= 0) return;

    /** @type {JournalEntryPage[]} */
    let pages = journal.pages.contents;
    if (category) pages = pages.filter((p) => p.category === category.id);
    pages = pages.sort((a, b) => a.sort - b.sort);

    const idx = pages.indexOf(page);
    if (idx === -1) return;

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

    // Restore category at front
    if (category) headers.unshift(category);
  }
}
