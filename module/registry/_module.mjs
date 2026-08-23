/**
 * This module contains all registry classes as well as their entry `DataModel`s.
 * Additionally, it contains the singleton registries for each registry class.
 * The singleton registries are accessible as `pf1.registry.<registryName>` at runtime.
 * Their exports in this module however are empty – they only exist for documentation purposes.
 *
 * @see {@link Hooks.pf1.register.Registry}
 *
 * @example Registering new entry
 * ```js
 * Hooks.on("pf1.register.Materials", (registry, model) => {
 *   // Bronze, as replacement for steel
 *   registry.register("my-module", "bronze", {
 *     name: "Bronze",
 *     baseMaterial: ["steel"],
 *     hardness: 12,
 *     healthPerInch: 40,
 *   });
 * });
 * ```
 *
 * @module
 */
export * from "./base-registry.mjs";
export * from "./damage-types.mjs";
export * from "./materials.mjs";
export * from "./script-call.mjs";
export * from "./conditions.mjs";
export * from "./sources.mjs";

export * as actions from "./actions/_module.mjs";
