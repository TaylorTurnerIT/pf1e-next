/**
 * Resource interface.
 *
 * @internal
 */
export class Resource {
  /** @type {string} */
  get id() {
    return this._id;
  }

  /** @type {WeakRef<pf1.documents.ItemPF>} */
  #item;
  get item() {
    return this.#item.deref();
  }

  /**
   * @param {number} value Value to add to the charges.
   * @returns {ReturnType<pf1.documents.ItemPF["update"]>} Update promise
   */
  async add(value) {
    return this.item.addCharges(value);
  }

  constructor(item) {
    this.#item = new WeakRef(item);
    const tag = item.system.tag;

    Object.defineProperties(this, {
      value: {
        get() {
          return this.item.charges;
        },
        enumerable: true,
      },
      max: {
        get() {
          return this.item.maxCharges;
        },
        enumerable: true,
      },
      _id: {
        value: item.id,
        enumerable: true,
      },
      tag: {
        value: tag,
        enumerable: true,
      },
    });
  }
}
