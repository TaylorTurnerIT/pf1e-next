import { BaseItemModel } from "./base-item-model.mjs";

/**
 * Basic Item model with actions and related data
 */
export class ActionItemModel extends BaseItemModel {
  static defineSchema(initialData) {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(initialData),
      showInQuickbar: new fields.BooleanField({ ...optional }),
      showInCombat: new fields.BooleanField({ ...optional }),
      // TODO: Convert to notes.effect and notes.footer
      effectNotes: new fields.ArrayField(new fields.HTMLField({ required: false, initial: undefined }), {
        required: false,
        initial: undefined,
      }),
      attackNotes: new fields.ArrayField(new fields.HTMLField({ required: false, initial: undefined }), {
        required: false,
        initial: undefined,
      }),
      // TODO: Convert to TOF
      actions: new fields.ArrayField(new fields.EmbeddedDataField(pf1.components.ItemAction), { required: false }),
    };

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.actions ??= [];
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (source.showInCombat === false) delete source.showInCombat;

    // Actions
    if (source.actions?.length) {
      for (const act of source.actions) {
        pf1.components.ItemAction.pruneData(act);
      }
    } else {
      delete source.actions;
    }

    if (!source.effectNotes?.length) delete source.effectNotes;
    if (!source.attackNotes?.length) delete source.attackNotes;
  }
}
