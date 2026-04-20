import { ItemBasePF } from "@item/item-base.mjs";
import { getHighestChanges } from "@documents/actor/utils/apply-changes.mjs";
import { RollPF } from "@dice/roll.mjs";
import { ActionUse } from "@actionUse/action-use.mjs";

/**
 * Item document extension
 *
 * @template Model
 * @extends ItemBasePF<Model>
 * @hideconstructor
 */
export class ItemPF extends ItemBasePF {}
