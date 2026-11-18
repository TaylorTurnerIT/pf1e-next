# Changes Tab

## Enabled Flags

These are toggles for special rules. They apply while an item with the flag is active. Some grant abilities, while others remove a restriction or change how an attack is handled.

### Ability scores

These flags mean that the actor has no score in the selected ability, rather than a score of 0. The score is removed from derived calculations, including its ability modifier.

- **No [Ability] Score**: Used for Strength, Constituion, Dexterity, Intelligence, Wisdom, or Charisma.

### Attack options

These flags apply the effects associated with the corresponding feat or combat option. When applicable, the option is enabled by default in the attack dialog and can be toggled off if desired.

- **Deadly Aim**: Applies the Deadly Aim attack penalty and bonus damage to a qualifying ranged attack.
- **Double Slice**: Applies the full Strength modifier to off-hand weapon damage instead of half the Strength modifier.
- **Haste**: Adds one extra attack at the highest attack bonus when making a full attack.
- **Manyshot**: Adds a Manyshot damage entry to a full attack. The first attack roll represents the arrows fired together, and the additional arrow's damage is included without a separate attack roll.
- **Piranha Strike**: Applies the Piranha Strike attack penalty and bonus damage to a qualifying finesseable melee attack. This is the Dexterity-oriented alternative to Power Attack.
- **Point-Blank Shot**: Adds +1 to ranged attack and damage rolls. Enable it when the attack meets the feat's range requirement; the flag is a manual toggle and does not determine range on its own.
- **Power Attack**: Applies the Power Attack attack penalty and bonus damage to a qualifying melee attack. The bonus scales with base attack bonus and uses the action's handedness and damage multiplier.
- **Rapid Shot**: Adds one extra attack to a full attack, with a -2 penalty applied to the attacks.
- **Weapon Finesse**: Allows Dexterity to replace Strength for attacks with finesseable or light melee weapons. The system uses Dexterity when it is the better modifier.

### Defenses

- **Immune to Morale Effects**: Prevents morale bonuses and penalties from affecting the actor.
- **Lose Dex to AC**: Removes a positive Dexterity modifier from normal and touch AC and ignores dodge bonuses to AC. This is the flag used by conditions such as being flat-footed.

### Encumbrance

- **Full Speed in Medium Armor**: Prevents medium armor from reducing the actor's movement speed.
- **Full Speed in Heavy Armor**: Prevents heavy armor from reducing the actor's movement speed.
- **Unaffected by Medium Encumbrance**: Prevents a medium load from reducing the actor's movement speed or max dex bonus.
- **Unaffected by Heavy Encumbrance**: Prevents a heavy load from reducing the actor's movement speed or max dex bonus.

### Senses

- **Low-light vision**: Grants low-light vision, allowing the actor to see twice as far in dim light (subject to the system's lighting settings).
- **See in darkness**: Grants the ability to see normally in darkness, including magical darkness.
- **See invisibility**: Allows the actor to see invisible creatures.

## Changes

This is a list of changes which affect the actor owning the item directly.

- **Operator**: The operators are Adjust or Set. Adjust adds to a value, while Set override the value to the result of the formula.
- **Target**: The attribute or attribute set to alter with this change.
- **Type**: The bonus type of this change, relevant for rules regarding stacking and geting the greatest bonus.
- **Priority**: The priority of this change. Changes with lower priorities will be processed later. In rare cases, a lower priority is necessary. Usually this is best left untouched.
- **Formula**: The formula by which to affect this particular change. The way this alters an actor's attribute depends on the operator.

## Context Notes

This a list of contextual notes, which are shown in appropriate situations.

- **Text**: The text to show in appropriate situations. The contents are enriched so inline rolls and enrichers work in these.
- **Target**: The context in which the text is to be provided in.

## Granted Traits

These are various traits the item grants to the character.
