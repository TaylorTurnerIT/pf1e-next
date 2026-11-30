// -------------------------------- //
// Quench Unit Testing              //
// -------------------------------- //

import { registerActorBasicTests } from "./actor-basics.test.mjs";
import { registerActorConditionsTests } from "./actor-conditions.test.mjs";
import { registerActorItemRaceTests } from "./actor-races.test.mjs";
import { registerActorItemClassTests } from "./actor-classes.test.mjs";
import { registerActorItemAttackTests } from "./actor-attacks.test.mjs";
import { registerAttackIterativesTests } from "./attack-iteratives.test.mjs";
import { registerContainerItemTests } from "./container-items.test.mjs";
import { registerItemWeightTests } from "./item-weight.test.mjs";
import { registerD20RollTests } from "./d20roll.test.mjs";
import { registerFormulaParsingTests } from "./formula.test.mjs";
import { registerSizeRollTests } from "./roll-terminology.test.mjs";
import { registerActorRestTests } from "./actor-rest.test.mjs";
import { registerActorStaticTests } from "./actor-static.test.mjs";
import { registerConfigTests } from "./config.test.mjs";
import { registerCurrencyTests } from "./currency.test.mjs";
import { registerWoundThresholdsTests } from "./wound-thresholds.test.mjs";
import { registerMaterialTests } from "./material.test.mjs";
import { registerSpellSlotTests } from "./spell-slots.test.mjs";
import { registerMigrationTests } from "./migration.test.mjs";
import { registerChatMigrationTests } from "./migrate.chat.test.mjs";
import { registerUnitConversionTests } from "./unit-conversions.test.mjs";
import { registerAppTests } from "./apps.test.mjs";
import { registerActionUseChargeTests, registerActionUseExtraAttackTests } from "./action-use.test.mjs";

// Registers all `Quench` tests
Hooks.on("quenchReady", () => {
  // Config
  registerConfigTests();
  // Rolls (core functionality other things depend on)
  registerD20RollTests();
  registerFormulaParsingTests();
  registerSizeRollTests();
  // Actor
  registerActorStaticTests();
  registerActorBasicTests();
  registerActorConditionsTests();
  registerActorItemRaceTests();
  registerActorItemClassTests();
  registerActorItemAttackTests();
  registerSpellSlotTests();
  // Actor functionality
  registerActorRestTests();
  registerWoundThresholdsTests();
  // Items
  registerAttackIterativesTests();
  registerContainerItemTests();
  registerItemWeightTests();
  registerMaterialTests();
  // Misc
  registerCurrencyTests();
  registerMigrationTests();
  registerChatMigrationTests();
  registerUnitConversionTests();

  registerAppTests();
  registerActionUseExtraAttackTests();
  registerActionUseChargeTests();
});
