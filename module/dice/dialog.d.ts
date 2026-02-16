interface PromptOptions
  extends Pick<D20RollConstructorOptions, "bonus" | "dc" | "action" | "actions" | "subject" | "staticRoll"> {
  /**
   * The title of the dialog window.
   *
   * @defaultValue {@link D20RollConstructorOptions.flavor}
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
   * The rollMode that is preselected in the dialog
   *
   * @defaultValue `game.settings.get("core", "rollMode")`
   */
  rollMode?: string;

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
}

interface PromptFormData extends Pick<PromptOptions, "bonus" | "action" | "rollMode"> {
  d20?: string;
  dc?: string;
}
