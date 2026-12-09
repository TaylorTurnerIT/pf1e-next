/**
 * Special journal text sheet.
 *
 * @remarks
 * - JournalEntryPageTextSheet is wrong despite looking correct, so we extend prosemirror sheet instead.
 *
 * @hideconstructor
 */
export class JournalTextPageSheetPF extends foundry.applications.sheets.journal.JournalEntryPageProseMirrorSheet {
  /**
   * @override
   * @hidden
   */
  static VIEW_PARTS = {
    content: {
      template: "systems/pf1-next/templates/journals/text-view.hbs",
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

    this._getBreadcrumbs(context, options);
  }

  _getBreadcrumbs(context, options) {
    // Add special header data
    /** @type {JournalEntryPage} */
    const page = this.document;

    /** @type {JournalEntry} */
    const journal = page.parent;
    if (!(journal instanceof JournalEntry)) return;

    const breadcrumbs = [];
    const category = journal.categories.get(page.category);
    context.pf1 = { category, breadcrumbs };

    this._getHeadingBreadcrumbs(context, options);

    // Set category crumb
    if (category) {
      breadcrumbs.unshift({
        name: category.name,
        id: category.id,
        document: category,
        isCategory: true,
        action: "goToCategory",
        dataset: {
          "category-id": category.id,
        },
      });
    }
    else if (journal.categories.size > 0) {
      breadcrumbs.unshift({
        name: _loc("JOURNAL.Uncategorized"),
        placeholder: true,
      });
    }
  }

  _getHeadingBreadcrumbs(context, options) {
    /** @type {JournalEntryPage} */
    const page = this.document;

    /** @type {JournalEntry} */
    const journal = page.parent;

    const { category, breadcrumbs } = context.pf1;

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
        breadcrumbs[maxLevel] = {
          name: npage.name,
          document: npage,
          action: "goToHeading",
          dataset: {
            "page-id": npage.id,
          },
          isPage: true,
        };
        if (maxLevel < 1) break;
      }
    }
  }
}
