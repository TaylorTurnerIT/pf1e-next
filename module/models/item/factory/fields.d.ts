export type MaterialData = {
  base?: {
    value?: Materials;
    custom?: boolean;
  };
  normal?: {
    value?: Materials;
    custom?: boolean;
  };
  addon?: Array<Materials>;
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
