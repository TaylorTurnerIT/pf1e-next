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

  #UUID;
  /**
   * Retrieve UUID
   *
   * Relies on {@link pf1.documents.ItemBasePF.getEmbeddedDocument | Item#getEmbeddedDocument()} override to function with fromUuid() and similar functions.
   *
   * @category Document
   * @type {string}
   */
  get uuid() {
    if (!this.parent) return this.id ? [this.constructor.metadata.name, this.id].join(".") : null;
    this.#UUID ??= [this.document.uuid, this.constructor.metadata.name, this.id].join(".");
    return this.#UUID;
  }

  /**
   * Parent document
   *
   * @category Document
   * @type {pf1.documents.ItemPF | pf1.documents.ActorPF | void}
   */
  get document() {
    const parent = this.parent;
    if (parent instanceof foundry.abstract.TypeDataModel) return parent.parent;
    return parent;
  }
}
