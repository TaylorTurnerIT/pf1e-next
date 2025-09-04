# Compendium Contributions

## Pack Management

The system provides extra tooling to deal with compendiums, including their compilation to and from serialized individual files.

Source files for all pack entries are stored in `packs`, with each compendium in its own directory.
When `npm run packs:compile` is run – which happens automatically when invoking `npm run build` – the compendiums are compiled into Foundry appropriate compendium database format, which is then stored in `public/packs`.
From there, the actual build process copies the compendium into the `dist` directory.

Compendium content can be edited from within Foundry, which is the preferred method so data format is guaranteed to be correct and other secondary effects of data changes take effect.

To transfer compendium changes to the system's source files to be committed, run `npm run packs:extract` when PF1 isn't loaded in Foundry, either full shutdown or you've returned to setup page.
This will extract the contents of `dist/packs/` into their respective destination directories.
If Foundry's `Data/systems/pf1` is symlinked to `dist`, you can change content in Foundry, close the server, and then run `npm run packs:extract` to immediately see the changes in the source files.

## Content Guidelines

These are not comprehensive, only providing some points that have come under discussion.

### Content

Content should match source content in the physical books as much as possible.

---

Paizo compressed a lot of text to fit into their printing limitations, so improving legibility is allowed.

Such as adding new paragraphs is fine. Especially splitting off the initial fluff text from the rules text is good starting point, if it is distinct from the actual rules.

Similarly prettifying lists, options, or different uses is fine and preferable. Same for unifying styling of descriptions is good goal. However duplicating PDF _features_ is not desired.

### Descriptions

- Link only features, spells, skills, etc. that are mandatory for figuring out how the item functions.
  - Anything just mentioned as examples or hypothetical possibilities are not worth linking. For example, link any instance of "functions like sleep", but do not link instances of "can be dispelled with dispel magic, mage's disjunction, or disintegrate."
  - Linking granted abilities, feats, etc. is desired despite the above.
  - Duplicating PDF hotlinking of everything PDF editors thought of is not something we're aiming for. Consistency and meaningful linking is more important.
- Buffs should not replicate source feature rules text.
  - Instead, they should have a summary on what the buff does (and possibly what it does not if it might be expected) and a content link to the feature or spell that they originate from.

### Enrichers

- **`@UUID` Labels**: Avoid unless needed for formatting. With same label as the source item, it only adds benefit when the link is broken.
- `@Embed[uuid inline=true]` can be used to simplify repeating content in certain descriptions, by embedding description of another item without duplicating it.

### Formulas

- **Proper spacing**: Separate operators from variables and numbers, for readability and to avoid Foundry parsing issues.
  - For example: `@item.level-1` could result in `91` with item level set to `9` since the minus would be part of the variable name with Foundry parsing.
  - Real example:<br>`10+floor((@item.level-1)/7)*10`<br>should instead be as follows:<br>`10 + floor((@item.level - 1) / 7) * 10`

#### Other Data

Minimize excess or problematic data.

As much as the data can be helpful, it ofttimes creates problems long term by being migration resistant.

- Script calls and scripts in general should be kept to a minimum.<br>
  These can not be migrated so if there's issues with them, we can not automate fixing them or replacing them with actual functionality.
- Tags should be kept to minimum.
  - These can however work as temporary solutions for finding things that otherwise can't reasonably be done so with.
- Module configurations. Simply do not. The content should be provided by the modules if they come pre-configured for them.

## Unwanted Content

Following material is unwanted to be added to the system compendiums.

| Material Type | Rationale                                                                                                                       |
| :------------ | :------------------------------------------------------------------------------------------------------------------------------ |
| 3.5 content   | Meant for different game system, even if for the same setting.                                                                  |
| PFS content   | Specific to the organized event and their rules. The event isn't run anymore for PF1 either, so it's only historically notable. |
| Third-party   | Should be shipped separately in module targeting specific third-party.                                                          |
