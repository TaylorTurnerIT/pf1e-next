import { PreparedModel } from "./prepared-model.mjs";

import { IDField } from "@datafields/id-field.mjs";

/**
 * DataModel to mimic basic document-like behaviour.
 *
 * Calls {@link prepareData()} on initialization and on {@link reset()}
 *
 * Also handles `_id` nicely.
 *
 * @hideconstructor
 */
export class DocumentLikeModel extends PreparedModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema(options) {
    const { fields } = foundry.data;

    return {
      _id: new IDField(),
      name: new fields.StringField({
        required: true,
        blank: false,
        nullable: false,
        initial: options.name,
      }),
    };
  }

  /**
   * Internal ID
   *
   * @category Document
   * @type {string}
   */
  get id() {
    return this._id;
  }
}
