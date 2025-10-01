export {};

declare module "./performance.mjs" {
  interface PerformanceConfigModel {
    /**
     * Maximum distance in number of cells
     */
    reachLimit: number;
  }
}
