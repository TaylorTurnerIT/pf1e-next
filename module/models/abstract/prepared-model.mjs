/**
 * DataModel that performs automatic data preparation
 *
 * Calls {@link prepareData()} on initialization and on {@link reset()}
 *
 * @hideconstructor
 */
export class PreparedModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   * @param {object} options - Constructor options
   */
  _initialize(options = {}) {
    super._initialize(options);

    this._safePrepareData();
  }

  /**
   * Safely prepare data
   *
   * @category Document
   * @internal
   */
  _safePrepareData() {
    try {
      this.prepareData();
    } catch (err) {
      console.error(err, this, { parent: this.parent });
    }
  }

  /**
   * Prepare data after initialization or reset.
   *
   * @category Document
   * @abstract
   * @protected
   */
  prepareData() {}
}
