export {};

declare module "./source-info.mjs" {
  type SourceInfoOptions = Partial<{
    name: string;
    positive: boolean;
    type: string;
    item: ItemPF;
    itemId: string;
    raw: number;
    ignoreNull: boolean;
    builtIn: boolean;
  }>;
}
