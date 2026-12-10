import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "module");

export const PF1_VITEST_ALIASES = {
  "@root": MODULE_ROOT,
  "@actor": path.join(MODULE_ROOT, "documents/actor"),
  "@item": path.join(MODULE_ROOT, "documents/item"),
  "@components": path.join(MODULE_ROOT, "components"),
  "@documents": path.join(MODULE_ROOT, "documents"),
  "@datafields": path.join(MODULE_ROOT, "models/fields"),
  "@models": path.join(MODULE_ROOT, "models"),
  "@app": path.join(MODULE_ROOT, "applications"),
  "@dice": path.join(MODULE_ROOT, "dice"),
  "@utils": path.join(MODULE_ROOT, "utils"),
} as const;
