import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

/**
 * Source entry datamodel
 *
 * Related to {@link pf1.registry.Source}
 *
 * @remarks
 * - Can not be used for the item model datafield due to upstream issues with arrays: https://github.com/foundryvtt/foundryvtt/issues/13211
 */
export class SourceModel extends CompactingMixin(foundry.abstract.DataModel) {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      title: new fields.StringField({ required: false, blank: false, nullable: false }),
      id: new fields.StringField({ required: false, blank: false, nullable: false }),
      pages: new fields.StringField({ required: false, blank: false, nullable: false }),
      edition: new fields.NumberField({ integer: true, required: false, nullable: false }),
      errata: new fields.StringField({ required: false, blank: false, nullable: false }),
      url: new fields.StringField({ required: false, blank: false, nullable: false }),
      release: new fields.StringField({ required: false, blank: false, nullable: false }),
      publisher: new fields.StringField({ required: false, blank: false, nullable: false }),
    };
  }

  /**
   * @internal
   * @todo Move this to data prep?
   * @returns {object}
   */
  getFullInfo() {
    const r = this.getRegistry() ?? {};

    const info = {
      __proto__: null,
      registry: r,
      ...this,
      isbn: r?.isbn,
      abbr: r?.abbr,
      tieIn: r?.tieIn,
      legacy: r?.legacy,
      type: r?.type,
    };

    info.title ||= r?.name;
    info.publisher ||= r?.publisher;
    info.date ||= r?.date;

    info.datestamp = Date.parse(info.date);

    return info;
  }

  /**
   * @returns {pf1.registry.Source|undefined}
   */
  getRegistry() {
    return pf1.registry.sources.get(this.id);
  }

  /** @inheritDoc */
  static pruneData(data) {
    if (!data.title) delete data.title;
    if (!data.id) delete data.id;
    if (!data.pages?.length) delete data.pages;
    if (!data.edition) delete data.edition;
    if (!data.errata) delete data.errata;
    if (!data.url) delete data.url;
    if (!data.release) delete data.release;
    if (!data.publisher) delete data.publisher;
  }
}
