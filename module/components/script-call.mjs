import { PreparedModel } from "@models/abstract/prepared-model.mjs";
import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";

/**
 * Script Call
 */
export class ItemScriptCall extends ReplaceableSourceMixin(PreparedModel) {
  constructor(data, options) {
    if (options instanceof foundry.abstract.DataModel) {
      foundry.utils.logCompatibilityWarning("ItemScriptCall second constructor parameter is no longer plain parent.", {
        since: "PF1 v11",
        until: "PF1 v12",
      });
      options = { parent: options };
    }
    super(data, options);
  }

  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      _id: new fields.StringField({
        required: true,
        blank: false,
        readonly: true,
        initial: () => foundry.utils.randomID(8),
      }),
      name: new fields.StringField({ required: true, initial: () => game.i18n.localize("PF1.ScriptCalls.NewName") }),
      img: new fields.FilePathField({ required: false, blank: false, categories: ["IMAGE"] }),
      type: new fields.StringField({
        required: true,
        blank: false,
        nullable: false,
        initial: "script",
        choices: ["script", "macro"],
      }),
      value: new fields.StringField({ required: true, nullable: false, blank: true }),
      category: new fields.StringField({ required: false }),
      hidden: new fields.BooleanField({ initial: false, required: false }),
      priority: new fields.NumberField({ initial: 0, required: true, integer: true }),
    };
  }

  static migrateData(source) {
    if (source.type == "macro") {
      source.name = "";
      source.img = "";
    }

    return super.migrateData(source);
  }

  get isMacro() {
    return this.type === "macro";
  }

  /** @deprecated */
  get data() {
    foundry.utils.logCompatibilityWarning(
      "ItemScriptCall.data is deprecated in favor of directly accessing the data.",
      {
        since: "PF1 v11",
        until: "PF1 v12",
      }
    );
    return this;
  }

  /** @deprecated */
  static get defaultData() {
    foundry.utils.logCompatibilityWarning("ItemScriptCall.defaultData is deprecated with no replacement.", {
      since: "PF1 v11",
      until: "PF1 v12",
    });

    return this.schema.getInitialValue();
  }

  prepareData() {
    if (this.type === "macro") {
      const macro = fromUuidSync(this.value);
      this.name = macro?.name || `${game.i18n.localize("PF1.Unknown")} (${game.i18n.localize("DOCUMENT.Macro")})`;
      this.img = macro?.img || "icons/svg/hazard.svg";
    }
  }

  /** @type {string} */
  get id() {
    return this._id;
  }

  /** @type {boolean} */
  get hide() {
    return this.hidden && !game.user.isGM;
  }

  /**
   * Get macro delegate for executing this script call with.
   *
   * @returns {Promise<Macro>} - Actual macro or its delegate
   */
  async getDelegate() {
    if (this.type === "script") {
      return new Macro({
        type: "script",
        command: this.value,
        name: this.name,
      });
    } else {
      return fromUuid(this.value);
    }
  }

  /**
   * Creates a script call.
   *
   * @param {object[]} data - Data to initialize the script call(s) with.
   * @param {object} context - An object containing context information.
   * @param {ItemPF} [context.parent] - The parent entity to create the script call within.
   * @returns {Promise<ItemScriptCall[]>} - The resulting script calls, or an empty array if nothing was created.
   */
  static async create(data, context) {
    const { parent } = context;

    if (!(parent instanceof pf1.documents.item.ItemPF))
      throw new Error("Can not create script calls outside of items.");

    // Prepare data
    data = data.map((dataObj) => new ItemScriptCall(dataObj, { parent }).toObject());
    const newScriptCallData = parent.toObject().system.scriptCalls || [];
    newScriptCallData.push(...data);

    // TODO: Ensure new script calls don't have ID conflicts

    // Update parent
    await parent.update({ "system.scriptCalls": newScriptCallData });

    // Return results
    return data.map((o) => parent.scriptCalls.get(o._id));
  }

  async update(data, options = {}) {
    if (this.parent != null) {
      const idx = this.parent.system.scriptCalls.findIndex((o) => o._id === this.id);
      if (idx >= 0) {
        data = Object.entries(data).reduce((cur, o) => {
          cur[`system.scriptCalls.${idx}.${o[0]}`] = o[1];
          return cur;
        }, {});
        return this.parent.update(data, options);
      }
    }
  }

  /**
   * Delete this script call
   *
   * @param {object} options - Context options to pass to the update call
   * @returns
   */
  async delete(options = {}) {
    if (!this.parent) throw new Error("Can not delete script calls that don't have a parent");

    const item = this.parent;
    let scripts = item.toObject().system.scriptCalls;

    // Remove this script
    scripts = scripts.filter((s) => s._id !== this.id);

    // @experimental API context messaging
    options.pf1 ??= {};
    options.pf1.action = "deleteScriptCall";
    options.pf1.scriptCallId = this.id;

    return item.update({ "system.scriptCalls": scripts }, options);
  }

  // Opens up the editor for this script call
  async edit({ editable = true } = {}) {
    return pf1.applications.ScriptEditor.wait({
      scriptCall: this,
      editable,
    });
  }

  /**
   * Executes the script.
   *
   * @param {object} shared - An object passed between script calls, and which is passed back as a result of ItemPF.executeScriptCalls.
   * @param {object} extraParams - A dictionary containing extra parameters to pass on to the call.
   * @returns {Promise<*>} - Script return value if any
   */
  async execute(shared, extraParams = {}) {
    // Add variables to the evaluation scope
    const item = this.parent;
    const actor = item.actor;
    const action = shared.action ?? null;
    const token = actor?.token?.object ?? actor?.getActiveTokens(false, false)[0];

    const scm = await this.getDelegate();
    if (!scm) return;

    // Create temporary macro for handling execution context and other utility
    return scm.execute({ item, actor, token, shared, action, ...extraParams });
  }
}
