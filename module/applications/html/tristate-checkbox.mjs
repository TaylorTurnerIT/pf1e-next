/**
 * Tristate Checkbox
 *
 * Usage:
 * ```html
 * <input is="pf1-tristate" name="some.path" value="{{some.path}}">
 * ```
 *
 * Value must be `true`, `false`, or `null`. Missing value is defaulted to null.
 *
 * @hideconstructor
 */
export class TristateCheckbox extends HTMLInputElement {
  #controller;

  /**
   * @hidden
   * @internal
   */
  state;

  /**
   * @hidden
   * @internal
   */
  values = [null, true, false];
  /**
   * @hidden
   * @internal
   */
  states = { null: 0, true: 1, false: 2 };

  constructor() {
    super();
    this.state = 0; // Initial indeterminate state
    this.type = "checkbox";
  }

  /**
   * @override
   * @hidden
   */
  connectedCallback() {
    // Initialize
    const initial = this.getAttribute("value");
    this.state = this.states[initial] || 0;

    this.#controller?.abort();
    this.#controller = new AbortController();

    // Cycle with left click
    this.addEventListener(
      "click",
      () => {
        this.state = (this.state + 1) % this.values.length;
        this.value = this.values[this.state];

        this.updateVisualState();
      },
      { signal: this.#controller.signal, passive: true },
    );

    // HACK: FormDataExtended doesn't like custom elements
    const form = this.closest("form");
    form?.addEventListener(
      "formdata",
      (e) => {
        e.formData.set(this.name, this.getValue());
      },
      { signal: this.#controller.signal, passive: true },
    );

    // Initialize value
    this.value = this.values[this.state];
    this.updateVisualState();
  }

  /**
   * @override
   * @hidden
   */
  disconnectedCallback() {
    this.#controller?.abort();
    this.#controller = null;
  }

  /**
   * Proper tristate value.
   *
   * @hidden
   * @internal
   * @returns {boolean | null}
   */
  getValue() {
    return this.values[this.state];
  }

  /**
   * Update visual state of the checkbox
   *
   * @hidden
   * @internal
   */
  updateVisualState() {
    this.checked = this.state === 1;
    this.indeterminate = this.state === 0;
  }
}

console.debug("PF1 | Registering tristate checkbox element");
customElements.define("pf1-tristate", TristateCheckbox, { extends: "input" });
