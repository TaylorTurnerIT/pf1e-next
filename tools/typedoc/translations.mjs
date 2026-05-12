/**
 * Automatically translate strings for generated documentation instead of displaying i18n keys.
 */

import * as TypeDoc from "typedoc";
import translations from "../../lang/en.json" with { type: "json" };
import { getProperty } from "../utils.mjs";

/**
 * Attempt Translation of a value
 *
 * @param {TypeDoc.Reflection} reflection
 */
function translateValue(reflection) {
  const original = reflection?.type?.value;
  if (typeof original !== "string") return;

  const translated = getProperty(translations, original);
  if (typeof translated === "string") {
    reflection.type.value = translated;
  }
}

/**
 * Determine if reflection is potential translatable entry
 *
 * @param {TypeDoc.Context} context
 * @param {TypeDoc.Reflection} reflection
 */
function handleReflection(context, reflection) {
  if (!reflection) return;

  // Ignore completely some reflection types
  switch (reflection.constructor.name) {
    case "SignatureReflection":
      return;
    case "ReferenceReflection":
      return;
  }

  translateValue(reflection);

  const children = reflection.children ?? [];
  if (children.length === 0) return;

  for (const child of children) {
    if (child.type?.isReference) continue;
    if (child.type?.isSignature) continue;

    handleReflection(child);
  }
}

export function load(app) {
  app.converter.on(TypeDoc.Converter.EVENT_RESOLVE, handleReflection);
}
