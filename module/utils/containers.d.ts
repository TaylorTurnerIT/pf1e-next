export {};

declare module "./module/utils/containers.mjs" {
  type ContainerTreeEntry = {
    id: string;
    name: string;
    /**
     * Item entry or its index entry
     */
    entry: Item | object;
    children: ContainerTreeEntry[];
    /**
     * All children and their children as flat array
     */
    flat: ContainerTreeEntry[];
  };
}
