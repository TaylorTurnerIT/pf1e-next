export {};

declare module "./actor-base.mjs" {
  type MovementType = "walk" | "fly" | "prone" | "burrow" | "crawl";

  interface MovementInfo {
    speed: number;
    run: boolean;
  }
}
