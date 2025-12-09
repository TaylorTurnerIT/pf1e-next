import { PreparedModel } from "@models/abstract/prepared-model.mjs";
import { CompactingMixin } from "../models/mixins/compacting-mixin.mjs";
import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";

/**
 * Script Call
 *
 * @hideconstructor
 */
export class ItemScriptCall extends CompactingMixin(ReplaceableSourceMixin(PreparedModel)) {
  /**
   * @category Document
   * @type {string}
   */
  get documentName() {
    return this.constructor.documentName;
  }

  /**
   * @category Document
   */
  static get documentName() {
    return this.metadata.name;
  }

  /**
   * Metadata mimicking Foundry documents
   *
   * Required by {@link pf1.applications.ScriptEditor}
   *
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    name: "Script",
    label: "PF1.ScriptCalls.Label",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initiall: undefined };

    return {
      _id: new fields.StringField({
        required: true,
        blank: false,
        readonly: true,
        initial: () => foundry.utils.randomID(8),
      }),
      name: new fields.StringField({ required: true, initial: () => game.i18n.localize("PF1.ScriptCalls.NewName") }),
      img: new fields.FilePathField({ ...optional, blank: false, categories: ["IMAGE"] }),
      type: new fields.StringField({ ...optional, blank: false, nullable: false, choices: ["script", "macro"] }),
      value: new fields.StringField({ required: true, nullable: false, blank: true }),
      category: new fields.StringField({ required: false }),
      hidden: new fields.BooleanField({ ...optional }),
      priority: new fields.NumberField({ ...optional, integer: true }),
    };
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    if (source.type === "macro") {
      source.name = "";
      source.img = "";
    }

    return super.migrateData(source);
  }

  /**
   * Retrieve UUID
   *
   * Relies on {@link pf1.documents.item.ItemBasePF.getEmbeddedDocument | Item#getEmbeddedDocument()} override to function with fromUuid() and similar functions.
   *
   * @category Document
   * @type {string}
   */
  get uuid() {
    return this.parent.uuid + `.${this.constructor.metadata.name}.${this.id}`;
  }

  get isMacro() {
    return this.type === "macro";
  }

  /**
   * @category Document
   * @internal
   */
  prepareData() {
    this.priority ??= 0;
    this.hidden ??= false;
    this.type ??= "script";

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
   * @category Document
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

  /**
   * @category Document
   * @param updateData
   * @param options
   */
  async update(updateData, options = {}) {
    if (!this.parent) return;

    const idx = this.parent.system.scriptCalls.findIndex((o) => o._id === this.id);
    if (idx === -1) throw new Error(`Script Call "${this.id}" not found in parent document "${this.parent.name}"`);

    // Check if anything actually changed
    const diff = this.updateSource(updateData, { dryRun: true });
    if (foundry.utils.isEmpty(diff)) return;

    // ItemPF#_preUpdate adds in the rest of the array
    // TODO: Do the actual update here already
    const itemUpdate = {};
    for (const [key, value] of Object.entries(diff)) {
      itemUpdate[`system.scriptCalls.${idx}.${key}`] = value;
    }

    return this.parent.update(itemUpdate, options);
  }

  /**
   * Delete this script call
   *
   * @category Document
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

  /**
   * Opens up the editor for this script call
   *
   * @param {object} [options]
   * @param {boolean} [options.editable=true]
   */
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
    /** @type {ItemPF} */
    const item = this.parent;
    /** @type {ActorPF | undefined} */
    const actor = item.actor;
    /** @type {pf1.components.ItemAction | null} */
    const action = shared.action ?? null;

    /** @type {Scene} */
    const scene = game.scenes.viewed;
    /** @type {Token} */
    const token = scene ? actor?.getDependentTokens({ scenes: [scene] })[0]?.object : null;

    const scm = await this.getDelegate();
    if (!scm) return;

    // Create temporary macro for handling execution context and other utility
    return scm.execute({ item, actor, token, shared, action, ...extraParams });
  }

  /**
   * @category Document
   * @internal
   * @hidden
   * @param source
   */
  static pruneData(source) {
    if (!source.img) delete source.img;
    if (!source.priority) delete source.priority;
    if (source.type === "script") delete source.type;
  }
}
