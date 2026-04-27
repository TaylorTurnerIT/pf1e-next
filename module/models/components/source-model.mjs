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

    const defaults = { required: false, nullable: false };
    const string = { ...defaults, blank: false };

    return {
      title: new fields.StringField({ ...string }),
      id: new fields.StringField({ ...string }),
      pages: new fields.StringField({ ...string }),
      edition: new fields.NumberField({ ...defaults, integer: true }),
      errata: new fields.StringField({ ...string }),
      url: new fields.StringField({ ...string }),
      release: new fields.StringField({ ...string }),
      publisher: new fields.StringField({ ...string }),
    };
  }

  /**
   * @todo Move this to data prep?
   *
   * @internal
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
