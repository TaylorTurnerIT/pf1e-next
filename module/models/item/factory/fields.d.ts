export type MaterialData = {
  base?: {
    value?: string;
    custom?: boolean;
  };
  normal?: {
    value?: string;
    custom?: boolean;
  };
};

export type AmmoData = {
  type?: string;
  default?: string;
  capacity?: number;
  misfire?: number;
  explode?: number;
};

export type ResourceData = {
  value?: number;
  per?: string;
  autoDeductChargesCost?: string;
  maxFormula?: string;
  rechargeFormula?: string;
  source?: string;
};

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
