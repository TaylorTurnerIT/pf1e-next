export {};

declare module "./config.mjs" {
  type TokenSize = {
    /**
     * Width, in cells
     *
     * @defaultValue 1
     */
    w: number;
    /**
     * Height, in cells
     *
     * @defaultValue 1
     */
    h: number;
    /**
     * Scale ratio
     *
     * @defaultValue 1
     */
    scale: number;
  };
}
