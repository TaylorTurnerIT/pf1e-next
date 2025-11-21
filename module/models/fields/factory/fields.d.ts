export type ResistanceEntry = {
  /**
   * Types
   */
  types?: Array<string>;
  /**
   * Formula
   */
  formula?: string;
  /**
   * Evaluated value
   */
  value?: number;
};

/**
 * Activation cost and type.
 */
export type Activation = {
  activation: {
    cost?: number;
    type: AbilityActivationTypes;
    unchained?: {
      cost?: number;
      type: AbilityActivationTypesUnchained;
    };
  };
};
