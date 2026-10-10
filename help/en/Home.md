# Pathfinder 1 Knowledge Base

## Implementation Notes

- [Core rules](Help/Rules)
- [Optional rules](Help/Rules/Optional)
- [Homebrew, 3P, and house rules](Help/Rules/Homebrew)

## Actors

| Type                               | ID          | Description                                                                              |
| :--------------------------------- | :---------- | :--------------------------------------------------------------------------------------- |
| [Character](Help/Actors/Character) | `character` | Player character.                                                                        |
| [NPC](Help/Actors/NPC)             | `npc`       | Non-Player Character. Has CR and XP reward, no weapon or armor proficiencies by default. |
| [Haunt](Help/Actors/Haunt)         | `haunt`     | Haunts                                                                                   |
| [Trap](Help/Actors/Trap)           | `trap`      | Pit traps, arrow traps, etc.                                                             |
| [Vehicle](Help/Actors/Vehicle)     | `vehicle`   | Carriages, boats, airships, etc.                                                         |

## Items

### Types

| Type                                 | ID             | Description                                                                                                  |
| :----------------------------------- | :------------- | :----------------------------------------------------------------------------------------------------------- |
| Ammo                                 | `ammo`         | All ammunition types.                                                                                        |
| [Attack](Help/Items/Attacks)         | `attack`       | Natural attacks, and all kinds of other special attack forms that don't fit into any other item type better. |
| Buffs                                | `buff`         | Buffs, debuffs, aand other special effects, everything with a duration affecting the character who has it.   |
| [Class](Help/Items/Classes)          | `class`        | Base, NPC, and prestige classes, Racial HD, and mythic paths.                                                |
| [Consumable](Help/Items/Consumables) | `consumable`   | Equipment with limited uses, usually becoming completely unusable after being depleted.                      |
| [Container](Help/Items/Containers)   | `container`    | Backpacks, chests, bags, etc. that hold other items in them.                                                 |
| [Equipment](Help/Items/Equipment)    | `equipment`    | Armor, shields, wondrouds items, clothing, and others.                                                       |
| Feature                              | `feat`         | Class features, feats, templates, etc.                                                                       |
| Implant                              | `implant`      | Cybernetic implants.                                                                                         |
| [Loot](Help/Items/Loot)              | `loot`         | Various miscellaneous items from treasure to adventuring gear that don't fit into other categories better.   |
| Race                                 | `race`         | Race entry.                                                                                                  |
| Skill                                | `skill`        | Skill entry.                                                                                                 |
| Spell                                | `spell`        | Spell entry.                                                                                                 |
| Spellcasting Profile                 | `spellcasting` | Character's spellcasting ability instance.                                                                   |
| [Weapon](Help/Items/Weapons)         | `weapon`       | Swords, bows, guns, etc.                                                                                     |

### Concepts

- [Description](Help/Items/Description)
- [Changes](Help/Items/Changes)
- [Actions](Help/Items/Actions)
- [Flags](Help/Items/Flags)
- [Script Calls](Help/Items/Script-Calls)

## Special

- [Formulas](Help/Formulas)
- [Enrichers](Help/Enrichers)
