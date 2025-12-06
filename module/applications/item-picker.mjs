/**
 * @deprecated
 * @typedef Widget_ItemPicker_Item
 * @type {object}
 * @property {string} value
 * @property {string} label
 */

export class Widget_ItemPicker {
  #controller = new AbortController();

  #element;

  /**
   * The callback to fire if an item is clicked.
   */
  #callback;

  /**
   * The items in this widget.
   *
   * @type {Widget_ItemPicker_Item[]}
   */
  #items;

  /**
   * The maximum amount of columns shown.
   *
   * @type {number}
   */
  #columns;

  constructor(callback, { items, columns = 3 } = {}) {
    this.#callback = callback;
    this.#items = items;
    this.#columns = columns;

    foundry.utils.logCompatibilityWarning(
      "pf1.applications.Widget_ItemPicker is deprecated in favor of pf1.applications.GridPicker",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
  }

  /**
   * @param {HTMLElement} parentElem
   */
  render(parentElem) {
    // Generate widget
    const rootEl = document.createElement("div");
    rootEl.classList.add("widget", "item-picker");

    // Add rows
    let rowEl;
    for (let a = 0; a < this.#items.length; a++) {
      const item = this.#items[a];
      if (a % this.#columns === 0) {
        rowEl = document.createElement("div");
        rowEl.classList.add("row");
        rootEl.append(rowEl);
      }

      const itemEl = document.createElement("div");
      itemEl.classList.add("item");
      itemEl.dataset.value = item.value;
      itemEl.innerHTML = item.label;

      const widthRate = Math.floor(10_000 / this.#columns) / 100;
      itemEl.style.cssText += `flex: 0 0 calc(${widthRate}% - 4px);`;

      rowEl.append(itemEl);
    }

    // Replace parent element
    rootEl.style.position = "absolute";
    rootEl.style.left = `${parentElem.offsetLeft}px`;
    rootEl.style.top = `${parentElem.offsetBottom}px`;
    parentElem.parentElement.append(rootEl);

    this.#element = rootEl;

    setTimeout(() => {
      this.activateListeners(rootEl);
    }, 10);
  }

  /**
   * @hidden
   * @override
   */
  activateListeners(html) {
    // Click item callback
    html.find(".item").click(this._onClickItem.bind(this));

    // Cancel widget
    document.addEventListener("click", this._onCancel.bind(this), { signal: this.#controller.signal });
  }

  _onCancel(event) {
    event.preventDefault();

    // Don't cancel if this widget was clicked
    const target = event.target;
    let node = target;
    if (node === this.#element) return;
    while (node.parentNode) {
      if (node === this.#element) return;
      node = node.parentNode;
    }

    this.cancel();
  }

  _onClickItem(event) {
    event.preventDefault();

    const a = event.target;

    this.#callback(a.dataset.value);
  }

  cancel() {
    this.#controller.abort();
    this.#controller = null;
    this.#element.remove();
  }
}
