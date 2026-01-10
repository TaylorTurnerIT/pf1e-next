import { Activation } from "@models/fields/factory/fields";

export {};

declare module "./subaction.mjs" {
  interface SubAction {
    /**
     * The action ID for the sub-action.
     */
    action: string;
    activation: Activation;

    /**
     * The base DC if any.
     */
    baseDC?: string;

    /**
     * The image to show for the ActionUse if any.
     */
    img?: string;

    /**
     * Relevant journal entry shown on dialog.
     */
    journal?: string;
  }
}
