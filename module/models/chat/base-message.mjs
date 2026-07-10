import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

export class BaseMessageModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    const nonEmpty = { initial: undefined, blank: false, nullable: false }; // Either undefined or something, not something but nothing
    return {
      subject: new fields.ObjectField(), // Message subject data
      reference: new fields.StringField({ ...nonEmpty }), // UUID reference to whatever prompted this message
      combat: new fields.StringField(), // Combat ID
      notes: new fields.TypedObjectField(
        new fields.ArrayField(
          new fields.SchemaField({
            text: new fields.StringField({ required: false, blank: false }),
            source: new fields.StringField({ required: false, blank: false }),
          }),
        ),
        {
          validateKey: (key) => {
            if (!/^[a-z]{3,}$/i.test(key)) {
              throw new Error("Notes key can only have latin a-z letters.");
            }
          },
        },
      ),
      config: new fields.ObjectField(), // Details about the message use scenario
    };
  }

  /**
   * @internal
   * @category Document
   * @param source
   */
  static pruneData(source) {
    for (const [key, sv] of Object.entries(source.subject ?? {})) {
      if (typeof sv === "object") delete source.subject[key];
    }
    if (foundry.utils.isEmpty(source.subject)) delete source.subject;
    if (!source.reference) delete source.reference;
    if (!source.combat) delete source.combat;
    if (foundry.utils.isEmpty(source.config)) delete source.config;

    if (source.notes) {
      for (const [key, notes] of Object.entries(source.notes)) {
        if (notes?.length) {
          source.notes[key] = notes.filter((p) => {
            if (!p.source) delete p.source;
            return p.text?.length > 0;
          });
        }
        else {
          delete source.notes[key];
        }
      }
    }
  }
}
