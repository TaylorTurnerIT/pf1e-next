export type MaterialData = {
  base?: {
    value?: MaterialTypes;
    custom?: boolean;
  };
  normal?: {
    value?: MaterialTypes;
    custom?: boolean;
  };
  addon?: Array<MaterialTypes>;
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
