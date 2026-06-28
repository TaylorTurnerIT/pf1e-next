type MaterialData = Partial<{
  base: {
    value: MaterialTypes;
    custom: boolean;
  };

  normal: {
    value: MaterialTypes;
    custom: boolean;
  };

  addon: Array<MaterialTypes>;
  countAs: Array<MaterialTypes>;
}>;

type MaterialInfo = {
  base: {
    value: MaterialTypes;
    custom: boolean;
  };
  normal: {
    value: MaterialTypes;
    custom: boolean;
  };
  addon: Set<String>;
  countAs: Set<String>;
};
