# Text Enrichers

Common input format: `@Command[key;options]{label}`

Options format: `key=value` pairs separated with semicolon (`;`)

Label adds a prefix to the button, for example `@Ability[str]{Flex}` would show up as `Flex: Strength`. Some enrichers deviate from this however.

Roll data is drawn from the card speaker by default.

## Common Options

| Option    | Example                                   | Explanation                                                                                                                                                                                                   |
| :-------- | :---------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `speaker` | `@Use[Cure Light Wounds;speaker]`         | Limit activation to card speaker. Alias of `as=speaker`.                                                                                                                                                      |
| `as`      | `@Use[Cure Light Wounds;as=speaker]`      | Limit or guide activation.<br>`speaker`, `sheet`, and `auto` are the only valid options for now. Speaker is for chat cards, sheet is for sheets, and auto tries to automatically choose either of the former. |
| `bonus`   | `@Skill[perception;bonus=15]`             | Bonus to the roll.                                                                                                                                                                                            |
| `roll`    | `@Skill[diplomacy;roll=10]`               | Roll replacement, e.g. for Take 10 or fortune effect.                                                                                                                                                         |
| `vars`    | `@Heal[@attributes.hd.total;vars=target]` | Roll data is pulled from something else than speaker.<br>`target` is only valid option for now.                                                                                                               |

## Button Enrichers

These enrichers provide buttons you may press.

### `@Ability`

Roll ability check.

> Format: `@Ability[ability key]`

#### Examples

| Input           | Explanation                         |
| :-------------- | :---------------------------------- |
| `@Ability[str]` | Roll strength with any valid actor. |

### `@Action`

Use action from same item as the card is for.

> Format: `@Action[action name;options]`

Meant as a shorthand for `@Use` when you don't need to refer to different items.

#### Examples

| Input                     | Explanation                           |
| :------------------------ | :------------------------------------ |
| `@Action[Grab]{Followup}` | Trigger Grab action on the same item. |

### `@Apply`

Apply defined buff (by UUID or name) to actors. The buff is set to active state automatically.

> Format: `@Apply[name or uuid]`

If the item is found, displays the item name as default label.

If name is defined instead of UUID, item is searched from items directory and compendiums.

#### Examples

| Input                                                              | Explanation                                                         |
| :----------------------------------------------------------------- | :------------------------------------------------------------------ |
| `@Apply[Special Mood]`                                             | Add custom buff with level untouched.                               |
| `@Apply[Compendium.pf1.commonbuffs.Item.IlO0CNpAIKZtNYu8;level=5]` | Add Mage Armor with buff level set to 5.                            |
| `@Apply[Rage;level=3]`                                             | Add Rage with buff level set to 3.                                  |
| `@Apply[Shield;level=@cl]`                                         | Add Shield at caster level as defined by action at time of casting. |

#### Special Options

- `level` for setting buff level.

### `@Toggle`

Toggle existing buff or other item by defined name on selected actors.

> Format: `@Toggle[name;options]`

#### Examples

| Input                                     | Explanation                                                                       |
| :---------------------------------------- | :-------------------------------------------------------------------------------- |
| `@Toggle[Mage Armor;level=@cl;type=buff]` | Toggle existing Mage Armor buff and set its level to `@cl` if it's being enabled. |
| `@Toggle[Rage;type=buff;disable]`         | Toggle off Rage buff.                                                             |
| `@Toggle[Bless;enable;level=5;type=buff]` | Toggle on Bless buff with level of 5.                                             |

#### Special Options

- `level` for setting buff level.
- `type` item type to toggle

### `@Browse`

Open specified compendium browser.

> Format: `@Browse[browser id;options]`

Currently only supports raw IDs as they appear in `pf1.applications.compendiums`.

Unlike other enrichers, custom label replaces the text entirely.

Built-in compendium browsers:

| ID         | Description                          |
| :--------- | :----------------------------------- |
| `bestiary` | Bestiary; Actor compendiums.         |
| `buffs`    | Buff item compendiums.               |
| `classes`  | Class-type item compendiums.         |
| `feats`    | Feature-type item compendiums.       |
| `items`    | All physical item compendiums.       |
| `races`    | Playable race-type item compendiums. |
| `spells`   | Spell-type item compendiums.         |

#### Special Options

- `tag` for a tag to filter by. Can be repeated for multiple tags.

#### Examples

| Input                                             | Explanation                                                             |
| :------------------------------------------------ | :---------------------------------------------------------------------- |
| `@Browse[feats]`                                  | Open feats browser.                                                     |
| `@Browse[items;tag=Mundane]`                      | Open items browser for mundane items.                                   |
| `@Browse[feats;tag=Sneak Attack;tag=Ninja Trick]` | Open feats browser for sneak attack talents that are also ninja tricks. |

### `@Condition`

Add, remove or toggle conditions. Or link their compendium entry.

> Format: `@Condition[condition id;options]`

If toggle or removal is not defined, the condition is added.

Label replaces the entire text unlike with most enrichers.

#### Examples

| Input                               | Explanation                            |
| :---------------------------------- | :------------------------------------- |
| `@Condition[nauseated]`             | Add nauseated condition.               |
| `@Condition[grappled;toggle]`       | Toggle grappled condition.             |
| `@Condition[dazed;disable]{Undaze}` | Remove dazed condition.                |
| `@Condition[sleep;info]`            | Link sleep condition compendium entry. |
| `@Condition[fatigued;duration=10m]` | Add fatigued condition for 10 minutes. |
| `@Condition[blind;duration=3d6]`    | Add blinded condition for 3d6 rounds.  |

#### Special Options

- `toggle` – Toggle condition.
- `remove` – Remove condition.
- `disable` – Alias for remove.
- `info` – Link compendium entry as defined in the condition registry.
- `duration` - Simple duration (e.g. 15s) or duration formula. Formula result is always treated as rounds.

### `@Damage`

Damage selected tokens by defined amount.

> Format: `@Damage[formula;options]`

The key is damage formula instead.

#### Examples

| Input                            | Explanation                                           |
| :------------------------------- | :---------------------------------------------------- |
| `@Damage[2d4]`                   | Rolls 2d4 and damages the actors by that much.        |
| `@Damage[6;nonlethal]`           | Causes 6 nonlethal damage.                            |
| `@Damage[1d6;wounds]`            | Causes 2d4 wounds.                                    |
| `@Damage[1d6;fire]`              | Causes 1d6 fire damage.                               |
| `@Damage[1d8;slashing;piercing]` | Causes 1d8 slashing and piercing damage.              |
| `@Damage[1d8;types=s,p,b]`       | Causes 1d8 slashing, piercing and bludgeoning damage. |

#### Special Options

- `nonlethal` - Adds nonlethal damage.
- `wounds` - Causes damage to wounds. Without this damage is applied to vigor. Does not work with `nonlethal`.
- `card` - Generates a card for use instead of applying directly. No targeting is required.
- `types=type,list` - Causes damage to be of specified type(s). Supports partial matching based on translated name
  as well as keys (e.g. `s` for `Slashing`). If applied, individual damage type declarations are ignored.
- `fire`, `cold`, `electric`, `acid`, `sonic`, `force`, `slashing`, `piercing`, `bludgeoning`, `negative`, `positive`
  and `precision` - Causes damage to be of specified type(s). Does not work with `card`.

### `@Draw`

Draws an entry from the given Roll Table.

> Format: `@Draw[table name or uuid]`

#### Examples

| Input                                                          | Explanation                                                                 |
| :------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| `@Draw[Your Roll Table]`                                       | Draws from the tabled named "Your Roll Table" within your world.            |
| `@Draw[Compendium.pf1.roll-tables.RollTable.NQ3T7rnXC5agjl6D]` | Draws from the system's Confusion table.                                    |
| `@Draw[Your Roll Table]{Displayed Name}`                       | Draws from "Your Roll Table" but the button shows "Displayed Name" instead. |

### `@Heal`

Heal selected tokens by defined amount.

> Format: `@Heal[formula;options]`

The key is heal formula instead.

**Note!** Label replaces formula display instead of becoming a prefix.

#### Examples

| Input                | Explanation                                  |
| :------------------- | :------------------------------------------- |
| `@Heal[3d6]`         | Rolls 3d6 and heals the actors by that much. |
| `@Heal[6;nonlethal]` | Heals 6 nonlethal damage.                    |
| `@Heal[17;dual]`     | Heals 17 health _and_ nonlethal damage.      |
| `@Heal[3;wounds]`    | Heals 3 wounds.                              |

#### Special Options

- `nonlethal` - Heals nonlethal damage.
- `dual` - Heals both normal health and nonlethal.
- `wounds` - Heal wounds. Without this heals vigor. Does not work with `nonlethal`.
- `card` - Generates a card for use instead of applying directly. No targeting is required.
- `types=type,list` - Causes healing to be of specified type(s). Supports partial matching based on translated name
  as well as keys (e.g. `pos` for `Positive`). If applied, individual healing type declarations are ignored.
- `negative`, `positive` - Causes healing to be of specified type(s). Does not work with `card`.
- `nl` - Alias for `nonlethal`

### `@Save`

Roll saving throw.

> Format: `@Save[save key;options]`

#### Examples

| Input                       | Explanation                                                               |
| :-------------------------- | :------------------------------------------------------------------------ |
| `@Save[ref]{Dodge!}`        | Roll reflex saving throw with any valid actor.                            |
| `@Save[fort;dc=15]{Resist}` | Roll fortitude save, displaying DC 15 as additional detail in the button. |

#### Special Options

- `dc` - Defines DC for the roll. Only used for display.

### `@Skill`

Roll skill or link skill information.

> Format: `@Skill[skill key#action;options]`

#### Examples

| Input                                          | Explanation                                                                                  |
| :--------------------------------------------- | :------------------------------------------------------------------------------------------- |
| `@Skill[acrobatics]`                           | Roll acrobatics with any valid actor.                                                        |
| `@Skill[intimidate#demoralize;dc=15]`          | Roll DC 15 Intimidate (Demoralize) check.                                                    |
| `@Skill[acrobatics;bonus=15;roll=10]{Take 10}` | Roll acrobatics with Take 10, +15 bonus, and with extra Take 10 label, with any valid actor. |
| `@Skill[acrobatics;speaker]`                   | Roll acrobatics as card's speaker.                                                           |
| `@Skill[perception;info]`                      | Link to perception's compendium entry.                                                       |
| `@Skill[heal;dc=15]`                           | Roll Heal, display DC 15 threshold.                                                          |

#### Special Options

- `info` - Button instead links to the compendium entry
- `dc` - Defines DC for the roll. Only used for display.

#### Limitations

- Subskills and custom skills are not supported.

### `@Use`

Use an item, either generally or activating specific action on them.

> Format: `@Use[item name;options]`

#### Examples

| Input                                              | Explanation                                                                                             |
| :------------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| `@Use[Hero Points]`                                | Use hero points item's default action as any valid actor.                                               |
| `@Use[Fireball#cast;type=spell;speaker]{Cast}`     | Use Fireball spell's cast action as card's speaker.                                                     |
| `@Use[Fireball#tag:cast;type=spell;speaker]{Cast}` | Use Fireball spell's cast action with card's speaker, using action tag instead of name to match action. |
| `@Use[Fireball#id:abcdef]`                         | Use Fireball's action with specific ID                                                                  |

#### Special Options

| Option     | Description                                     |
| :--------- | :---------------------------------------------- |
| `type`     | Item type                                       |
| `#tag:TAG` | Action tag, needs to be part of the item name.  |
| `#id:ID`   | Action ID, needs to be part of the item name.   |
| `#name`    | Action name, needs to be part of the item name. |

## Information Enrichers

These enhance provided information.

### `@Distance`

Informational distance conversion and display.

> Format: `@Distance[value;options]`

Value parameter can either be a formula, or a number with `ft`, `m`, `mi`, `km`, `in` or `cm` unit.

Default unit is imperial feet unless otherwise specified.

#### Examples

Examples outputs are with imperial unit system enabled.

| Input                       | Explanation                                                                  | Output           |
| :-------------------------- | :--------------------------------------------------------------------------- | :--------------- |
| `@Distance[100]`            | Convert and display 100 feet.                                                | `100 ft`         |
| `@Distance[1.6 km]`         | Convert and display 1.6 kilometers to miles.                                 | `1 mi`           |
| `@Distance[9 * 4;metric]`   | Convert and display result of 9×4, treating the math result to be in meters. | `120 ft`         |
| `@Distance[30 ft;dual]`     | Convert and display 30 feet in both imperial and metric.                     | `30 ft (9 m)`    |
| `@Distance[30 ft;dual;sci]` | Convert with exact values instead of PF1's rounded values.                   | `30 ft (9.14 m)` |
| `@Distance[9m;s]`           | Same as above.                                                               | `29.53 ft`       |

#### Special Options

| Options    | Description                                                                                                 |
| :--------- | :---------------------------------------------------------------------------------------------------------- |
| `dual`     | Displays both imperial and metric distances.                                                                |
| `metric`   | Treats provided distance as meters.                                                                         |
| `imperial` | Treats provided distance as feet.                                                                           |
| `sci`      | Treat distances as real "scientific" distances (1.5m = 4.92 ft) instead of PF1's rounded ones (1.5m = 5ft). |
| `m`        | Alias for `metric`                                                                                          |
| `i`        | Alias for `imperial`                                                                                        |
| `s`        | Alias for `sci`                                                                                             |

### `@Source`

Source book display.

> Format: `@Source[book id or abbreviation;options]`

#### Examples

| Input                        | Explanation                            | Output                     |
| :--------------------------- | :------------------------------------- | :------------------------- |
| `@Source[CRB]`               | Book abbreviation.                     | `Core Rulebook`            |
| `@Source[CRB;pages=198-201]` | Book abbreviation with page reference. | `Core Rulebook p. 198-201` |
| `@Source[PZO1135;pages=182]` | Book ID with page reference.           | `Horror Adventures p. 182` |

#### Special Options

| Options | Description                                                        |
| :------ | :----------------------------------------------------------------- |
| `pages` | Display pages alongside source name. Has no special functionality. |

### `@Weight`

Informational weight conversion and display.

> Format: `@Weight[value;options]`

Value parameter can either be a formula, or a number with or without `lbs` or `kg` unit attached.

Default unit is imperial pounds unless otherwise specified.

#### Examples

Examples outputs are with imperial unit system enabled.

| Input                   | Explanation                                                                     | Output           |
| :---------------------- | :------------------------------------------------------------------------------ | :--------------- |
| `@Weight[100]`          | Convert and display 100 lbs.                                                    | `100 lbs`        |
| `@Weight[3 * 5;metric]` | Convert and display result of 3×5, treating the math result to be in kilograms. | `30 lbs`         |
| `@Weight[30 lbs;dual]`  | Convert and display 30 lbs in both imperial and metric.                         | `30 lbs (15 kg)` |

#### Special Options

| Options    | Description                                |
| :--------- | :----------------------------------------- |
| `dual`     | Displays both imperial and metric weights. |
| `metric`   | Treats provided weight as kilograms.       |
| `imperial` | Treats provided weight as pounds.          |
