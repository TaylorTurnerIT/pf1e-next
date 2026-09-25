---
title: Document Subtypes
---

Follow normal Foundry API for adding document subtypes for anything basic.

See:

- <https://foundryvtt.com/article/module-sub-types/>

## Data Preparation

When adding document subtypes, you many need more specific data preparation. The system adds additional datamodel data prep calls after `prepareEmbeddedDocuments()`¹ for this purpose.

1. `actor.system._prepareDependentData()` runs after items are ready.
   - `item.system._prepareDependentData()`
2. `actor.system._prepareIntermediateData()`
3. `actor._prepareChanges()`
   1. `actor._prepareChangeFlags()`

      Collects change flags from items into the actor.
      - `actor.system._prepareChangeFlags()`
   2. `actor._prepareItemFlags()`
   3. `actor.system._prepareChanges()`
   4. `item.system_prepareChanges()`
4. `actor.prepareDerivedData()`¹² finally calls the following
   1. `pf1.utils.changes.applyChanges()`

      Applies changes
   2. `actor.system._preparePostChanges();`

¹ These are Foundry functions.

² According to Foundry's load order, `actor.system.prepareDerivedData()` runs before `actor.prepareDerivedData()`
