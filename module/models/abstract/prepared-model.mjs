/**
 * DataModel that performs automatic data preparation
 *
 * Calls {@link prepareData()} on initialization and on {@link reset()}
 *
 * @remarks
 * - This fails in several scenarios due to how JS class initialization works.
 * - It is preferable to have custom handling than inheriting this, especially if #private fields are in play.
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
   * @hidden
   * @internal
   * @category Document
   */
  _safePrepareData() {
    try {
      this.prepareData();
    }
    catch (err) {
      console.error(err, this, { parent: this.parent });
    }
  }

  /**
   * Prepare data after initialization or reset.
   *
   * @abstract
   * @protected
   * @category Document
   */
  prepareData() {}
}
