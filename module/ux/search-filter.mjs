/**
 * Search Filter subclass that does not debounce on bind.
 *
 * Synced with Foundry v13.351
 *
 * @internal
 * @hideconstructor
 */
export class SearchFilterPF1 extends foundry.applications.ux.SearchFilter {
  #content;
  #bound = false;
  #contentSelector;

  /**
   * @override
   * @hidden
   */
  constructor(config) {
    super(config);

    this.#contentSelector = config.contentSelector;
  }

  /**
   * @override
   * @hidden
   */
  bind(html) {
    if (this.#bound) this.#bound = false; // rebinding

    // Copy of base implementation due to #private usage
    if (html.matches(this.#contentSelector)) this.#content = html;
    else this.#content = html.querySelector(this.#contentSelector);

    super.bind(html);
    this.#bound = true;
  }

  /**
   * @override
   * @hidden
   */
  filter(event, query) {
    // Normal behaviour if already bound
    if (this.#bound) return super.filter(event, query);

    // Skip debounce if not yet bound
    if (this._input) this._input.value = query;
    this.query = SearchFilterPF1.cleanQuery(query);
    this.rgx = new RegExp(RegExp.escape(this.query), "i");

    this.callback(event, this.query, this.rgx, this.#content);
  }
}
