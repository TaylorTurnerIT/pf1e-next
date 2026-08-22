export {};

declare module "./compendium.mjs" {
  type IndexEntry = {
    name: string;
    img: string;
    _id: string;
    uuid: string;
    flags?: {
      pf1?: {
        container?: string;
      };
    };
    visible: boolean;
  };

  type TreeLeaf = {
    children: Array<TreeLeaf>;
    entries: Array<IndexEntry>;
    visible: boolean;
  };

  interface CompendiumPF {
    constructor: typeof CompendiumPF;
  }
}
