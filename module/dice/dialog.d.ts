export {};

declare module "./module/dice/dialog.mjs" {
  type PromptOptions = Pick<
    pf1.dice.D20RollOptions,
    "bonus" | "dc" | "action" | "actions" | "subject" | "staticRoll" | "flavor" | "speaker"
  > & {
    /**
     * The title of the dialog window.
     *
     * Defaults to D20Roll flavor
     */
    title?: string;

    /**
     * The template used to render the dialog's content.
     *
     * @defaultValue {@link pf1.dice.D20RollPF.DIALOG_TEMPLATE}
     */
    template?: string;

    /**
     * Additional options passed to the dialog's creation.
     *
     * @see {@link https://foundryvtt.com/api/classes/foundry.applications.api.DialogV2.html#constructor}
     */
    dialogOptions?: object;

    /**
     * The mode that is preselected in the dialog
     *
     * @defaultValue `game.settings.get("core", "messageMode")`
     */
    messageMode?: string;

    /**
     * The roll formula to use for the roll.
     *
     * @see {@link https://foundryvtt.com/api/classes/foundry.dice.terms.RollTerm.html#formula}
     */
    rollTermFormula?: string;

    /**
     * Is static roll (e.g. Take 20)
     */
    isStatic?: boolean;

    /**
     * Roll data.
     *
     * @see {@link https://foundryvtt.com/api/classes/foundry.dice.Roll.html#data}
     */
    rollData: object;

    /**
     * Compendium entry associated to this roll.
     */
    compendium?: {
      /**
       * UUID of the compendium entry.
       */
      entry: string;

      /**
       * Document type of the compendium entry.
       */
      type: string;
    };
  };

  type PromptFormData = Pick<PromptOptions, "bonus" | "action" | "messageMode"> & {
    /**
     * Check override of the d20 roll.
     */
    d20?: string;

    /**
     * Value of the DC.
     */
    dc?: string;
  };
}
