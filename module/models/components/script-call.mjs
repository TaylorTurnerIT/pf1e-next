import { PreparedModel } from "@models/abstract/prepared-model.mjs";
import { CompactingMixin } from "../mixins/compacting-mixin.mjs";
import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";

/**
 * Script Call
 *
 * @hideconstructor
 * @extends foundry.abstract.DataModel<ScriptData>
 */
export class ScriptCall extends CompactingMixin(ReplaceableSourceMixin(PreparedModel)) {
  /**
   * @category Document
   * @type {string}
   */
  get documentName() {
    return this.constructor.documentName;
  }

  /**
   * @category Document
   * @returns {typeof this.metadata.name}
   */
  static get documentName() {
    return this.metadata.name;
  }

  /**
   * Metadata mimicking Foundry documents
   *
   * Required by {@link pf1.applications.ScriptEditor}
   *
   * @internal
   * @category Document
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

    const optional = { required: false, initial: undefined };

    return {
      _id: new fields.StringField({
        required: true,
        blank: false,
        readonly: true,
        initial: () => foundry.utils.randomID(8),
      }),
      name: new fields.StringField({ required: true, initial: () => game.i18n.localize("PF1.ScriptCall.NewName") }),
      img: new fields.FilePathField({ ...optional, blank: false, categories: ["IMAGE"] }),
      type: new fields.StringField({ ...optional, blank: false, nullable: false, choices: ["script", "macro"] }),
      value: new fields.StringField({ required: true, nullable: false, blank: true }),
      category: new fields.StringField({ required: false }),
      hidden: new fields.BooleanField({ ...optional }),
      priority: new fields.NumberField({ ...optional, integer: true }),
    };
  }

  /**
   * @override
   * @hidden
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
   * Relies on {@link pf1.documents.ItemBasePF.getEmbeddedDocument | Item#getEmbeddedDocument()} override to function with fromUuid() and similar functions.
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
   * Parent document
   *
   * @category Document
   * @type {ItemPF | undefined}
   */
  get document() {
    const parent = this.parent;
    if (parent instanceof foundry.abstract.TypeDataModel) return parent.parent;
    return parent;
  }

  /**
   * @internal
   * @category Document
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
   * @param {ScriptData | ScriptData[]} data - Data to initialize the script call(s) with.
   * @param {object} context - An object containing context information.
   * @param {pf1.documents.ItemPF} [context.parent] - The parent entity to create the script call within.
   * @returns {Promise<ScriptCall[]>} - The resulting script calls, or an empty array if nothing was created.
   */
  static async create(data, context) {
    const { parent } = context;

    if (!(parent instanceof Item)) throw new Error("Can not create script calls outside of items.");

    if (!Array.isArray(data)) data = [data];

    // Prepare data
    data = data.map((dataObj) => ScriptCall.cleanData(dataObj));

    // Ensure unique IDs
    for (const sc of data) {
      while (sc._id in parent.system.scriptCalls) {
        sc._id = foundry.utils.randomID();
      }
    }

    // Update parent
    const updateData = { system: { scriptCalls: {} } };
    for (const sc of data) {
      updateData.system.scriptCalls[sc._id] = sc;
    }

    await parent.update(updateData);

    // Return results
    return data.map((o) => parent.scriptCalls.get(o._id)).filter(Boolean);
  }

  /**
   * @category Document
   * @param {object} updateData - Changed data
   * @param {object} context
   * @throws {Error} - With no parent
   * @returns {Item | void} - Updated document if update was done, undefined if nothing was updated
   */
  async update(updateData, context = {}) {
    if (!this.parent) throw new Error("Can not update script calls that don't have a parent");

    // Check if anything actually changed
    // FIXME: Probably unnecessary with TOF conversion
    const diff = this.updateSource(updateData, { dryRun: true });
    if (foundry.utils.isEmpty(diff)) return;

    // @experimental API context messaging
    context.pf1 = { action: "updateScript", scriptId: this.id };

    // Update parent item
    const itemUpdate = { system: { scriptCalls: { [this.id]: diff } } };

    return this.parent.update(itemUpdate, context);
  }

  /**
   * Delete this script call
   *
   * @category Document
   * @param {object} context - Context options to pass to the update call
   * @throws {Error} - With no parent
   * @returns {Item | void} - Updated item or undefined if no update was done.
   */
  async delete(context = {}) {
    if (!this.parent) throw new Error("Can not delete script calls that don't have a parent");

    // @experimental API context messaging
    context.pf1 = { action: "deleteScript", scriptId: this.id };

    // Update parent item
    const itemUpdate = { system: { scriptCalls: { [`-=${this.id}`]: null } } };

    return this.parent.parent.update(itemUpdate, context);
  }

  /**
   * Opens up the editor for this script call
   *
   * @param {object} [options]
   * @param {boolean} [options.editable=true]
   * @returns {Promise<ReturnType<typeof pf1.applications.ScriptEditor.wait>>}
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
   * @param {object} shared - An object passed between script calls, and which is passed back as a result of {@link ItemPF._executeScriptCalls}.
   * @param {pf1.documents.ActorPF} [shared.actor] - Actor
   * @param {pf1.documents.ItemPF} shared.item - Item
   * @param {pf1.models.components.Action} [shared.action] - Action
   * @param {object} extraParams - A dictionary containing extra parameters to pass on to the call.
   * @returns {Promise<*>} - Script return value if any
   */
  async execute(shared, extraParams = {}) {
    // Add variables to the evaluation scope
    const item = shared.item ?? this.document ?? null;
    const actor = shared.actor ?? item.actor ?? null;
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
   * @hidden
   * @internal
   * @category Document
   * @param source
   */
  static pruneData(source) {
    if (!source.img) delete source.img;
    if (!source.priority) delete source.priority;
    if (source.type === "script") delete source.type;
  }
}
