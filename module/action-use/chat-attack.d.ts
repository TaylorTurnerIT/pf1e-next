export {};

declare module "./chat-attack.mjs" {
  type AmmoUsage = {
    /**
     * Ammo ID
     */
    id: string;
    /**
     * Item image
     */
    img: string;
    /**
     * Item name
     */
    name: string;
    /**
     * Was this a misfire?
     */
    misfire: boolean;
  };
}
