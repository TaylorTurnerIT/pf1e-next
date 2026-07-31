export {};

declare module "./script-call.mjs" {
  interface ScriptCall extends foundry.abstract.DataModel<ScriptData> {
    /**
     * @hidden
     */
    constructor: typeof ScriptCall;

    /**
     * Internal ID.
     */
    _id?: string;
    /**
     * Script name. If type is macro, this is overwritten by the macro name.
     */
    name?: string;
    /**
     * Script image. If type is macro, this is overwritten by the macro image.
     */
    img?: string;
    type: "script" | "macro";
    /**
     * If type is script, this is the script body.
     * If type is macro, this is the UUID to the macro.
     */
    value: string;
    category: string;
    /**
     * Hidden from normal user, even document owner.
     */
    hidden?: boolean;

    parent: pf1.models.item.abstract.BaseItemModel;
  }

  type ScriptData = Partial<{
    /**
     * @defaultValue random ID
     */
    _id: string;
    /**
     * @remarks
     * - Name is required when type is script
     */
    name: string;
    img: string;
    type: "script" | "macro";
    /**
     * @remarks
     * - If type is macro, value must be UUID
     * - If type is script, value must be the JS script code
     */
    value: string;
    category: string;
    /**
     * @defaultValue `false`
     */
    hidden: boolean;
    /**
     * @defaultValue `0`
     */
    priority: number;
  }>;
}
