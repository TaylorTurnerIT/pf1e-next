type MaterialData = Partial<{
  base: {
    value: Materials;
    custom: boolean;
  };

  normal: {
    value: Materials;
    custom: boolean;
  };

  addon: Array<Materials>;
}>;
