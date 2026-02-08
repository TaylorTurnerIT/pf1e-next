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
  cost?: number;
  type: ActivationType;
  unchained?: {
    cost?: number;
    type: ActivationTypeUnchained;
  };
};
