export {};

declare module "./actor-sheet.mjs" {
  enum SheetMode {
    PLAY = "play",
    EDIT = "edit",
    VIEW = "view",
    LOCKED = "locked",
  }

  type SectionConfig = {
    label: string;
    filters: SectionFilter[];
    interface: {
      create: boolean;
      actions: boolean;
      equip: boolean | Function;
      slots: boolean;
      types: boolean;
    };
    browse: {
      category: string;
      type: string;
    };
    create?: object;
    sort: number;
  };

  type SheetCategory = {
    key: string;
    sections: SectionConfig[];
  };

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
    /**
     * @hidden
     * @category Foundry API
     */
    readonly actor: pf1.documents.ActorPF;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly document: pf1.documents.ActorPF;
  }
}
