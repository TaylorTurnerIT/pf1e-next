export {};

declare module "./actor-sheet.mjs" {
  type SourceGroup = {
    sources: Array<pf1.components.SourceInfo>;
    label?: string;
    subHeader?: string;
    untyped?: boolean;
    decimals?: number;
  };
  type SourceDetail = {
    key: string;
    value: string | number;
    left?: boolean;
  };

  type SourcePath = {
    key: string;
    value: string | number;
  };

  type SourceTooltipContext = {
    header: string;
    subHeader: string;
    details: Array<SourceDetail>;
    paths: Array<SourcePath>;
    sources: Array<pf1.components.SourceInfo>;
    notes: Array<string>;
  };

  interface ActorSheetPF {
    constructor: typeof ActorSheetPF;
  }
}
