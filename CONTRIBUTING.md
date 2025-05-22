# Contributing

All manner of contributions to the project are welcome:

- Opening issues for bugs or feature requests
- Creating or maintaining translations
- Contributing code to fix bugs or add features
- Helping out in any way

We really appreciate it.

## Issues

Issues are a valuable part of this project.

**Before creating a new issue, search already existing ones for possible keywords to avoid creating duplicates.**

When creating a new issue, the following information is especially appreciated:

- Clear reproduction steps, i.e. the fewest amount of steps from “installing a new world” to “this is where it breaks”.
  - If you cannot reproduce the problem reliably, provide an estimation of how often you encounter the issue, and under which conditions.
- Describe the expected behavior and contrast it with the one observed.
  - Screenshots are useful if the problem in question is a visual one, e.g. if something is rendered incorrectly.
- Feature requests should not only contain a summary of the desired feature, but ideally examples for which this feature would be necessary or useful.
  - If the change in question includes matters of design or layout, attaching mock-ups is a valuable tool to make sure all contributors can visualize it.

## Localization

Translations of `lang` files are managed using [Weblate](https://weblate.vtthub.de/projects/pf1/), a web-based translation platform.
Editing translations on Weblate is the preferred way to contribute translations.

The contents of the help browser are written in Markdown and managed separately.
To contribute translations for those files, create and/or edit files in the [`help`](help) directory, following the directory structure of the [English files](help/en).
To merge changes to markdown files into `lang` files and check them within Foundry, run `npm run lang`.

## Merge Requests

Merge requests are the most direct way to get ideas or changes implemented into the system and provide a streamlined way to update and share system translations.

See the [Development Environment](#development-environment) section for details how to set yourself up.

### Compendium Changes

The system provides extra tooling to deal with compendiums, including their compilation to and from serialized individual files.

Source files for all pack entries are stored in `packs`, with each compendium in its own directory.
When `npm run packs:compile` is run – which happens automatically when invoking `npm run build` – the compendiums are compiled into Foundry appropriate compendium database format, which is then stored in `public/packs`.
From there, the actual build process copies the compendium into the `dist` directory.

Compendium content can be edited from within Foundry, which is the preferred method so data format is guaranteed to be correct and other secondary effects of data changes take effect.

To transfer compendium changes to the system's source files to be committed, run `npm run packs:extract` when PF1 isn't loaded in Foundry, either full shutdown or you've returned to setup page.
This will extract the contents of `dist/packs/` into their respective destination directories.
If Foundry's `Data/systems/pf1` is symlinked to `dist`, you can change content in Foundry, close the server, and then run `npm run packs:extract` to immediately see the changes in the source files.

#### Content Guidelines

These are not comprehensive, only providing some points that have come under discussion.

- Content should match source content in the physical books as much as possible.
  - Paizo compressed a lot of text to fit into their printing limitations, so improving legibility is allowed.
  - Such as adding new paragraphs is fine. Especially splitting off the initial fluff text from the rules text is good starting point, if it is distinct from the actual rules.
  - Similarly prettifying lists, options, or different uses is fine and preferable.
  - Unifying styling of descriptions is good goal.
  - Duplicating PDF features is not desired.
- Link only features, spells, skills, etc. that are mandatory for figuring out how the item functions.
  - Anything just mentioned as examples or hypothetical possibilities are not worth linking. For example, link any instance of "functions like sleep", but do not link instances of "can be dispelled with dispel magic, mage's disjunction, or disintegrate."
  - Linking granted abilities, feats, etc. is desired despite the above.
  - Duplicating PDF hotlinking of everything PDF editors thought of is not something we're aiming for. Consistency and meaningful linking is more important.
- Script calls and scripts in general should be kept to minimum.
  These can not be migrated so if there's issues with them, we can not automate fixing them.
- Tags should be kept to minimum.
  - These can however work as temporary solutions for finding things that otherwise can't reasonably be done so with.
- About enrichers
  - `@UUID` labels should be avoided unless needed for formatting. With same label as the source item, it only adds benefit when the link is broken.
- Buffs should not replicate source feature rules text.
  - Instead, they should have a summary on what the buff does (and possibly what it does not if it might be expected) and a content link to the feature or spell that they originate from.

### Documentation

All user or API consumer impacting changes have to be documented in the [changelog](CHANGELOG.md).
To add your changes to it, run `npm run addlog`.
[Changelogify](https://github.com/wanadev/changelogify) will then prompt you for a message that will appear in the changelog, the type of change, and an issue number that will be used to create a link in the log.
The issue number is optional – if there is no issue your merge request will close, you can leave the number out.
This prompt will create a file in `changelogs/unreleased`, which you will have to commit alongside your changes.

For changelog entries avoid unnecessarily duplicating log category name, such as "Fix BAB not being included with CMB.", which should rather be "BAB was not included with CMB." as this would be in "bug fixes" section. The message in the changelog should be in past tense.

For _commit messages_, describe what the commit does in a very short summary in the first line, e.g. "Add BAB to combat tab".
After the first line, reference issues or merge requests the commit relates to, using [keywords](https://docs.gitlab.com/ee/user/project/issues/managing_issues.html#closing-issues-automatically) recognized by GitLab whenever applicable (e.g. "Fixes #123", "Implements #321", "Closes #231", or "Related to #213"). Commit messages should be in present tense.

### Opening merge requests

Give the merge request a concise title, referencing issues or explaining the merge request's content in the description.
The description can also contain references to open issues to automatically close upon a successful merge.
This project's CI/ CD will run after opening a merge request and create a result of either "passed" or "failed".
In the latter case, check the job for which error caused it to fail, and correct the issue if possible.

If you encounter any problems at any point during the setup, feel free to message one of the developers via Discord, or leave a message in the `#pf1e` channel of the [FoundryVTT Discord server](https://discord.gg/foundryvtt) or the [PF1 system Discord community server](https://discord.gg/WpaDMqWCwK).

### Merge Conflicts

Please use rebasing (`git rebase`) instead of merge commits when resolving branches that are out of date. Merge commits are source of endless problems even if they are convenient that one time.

## Development Environment

For setting up development environment to do merge requests, for code submissions, compendium work, and more.

### Setup

This project uses [Node.js](https://nodejs.org/en) for tool scripting, [npm](https://www.npmjs.com/) as its package manager, [less](http://lesscss.org/) to create CSS files, [Vite](https://vitejs.dev/) to bundle JS and build all other files, and [ESLint](https://eslint.org/) as well as [Prettier](https://prettier.io/) to lint and format code.

Only Node.js needs to be manually installed of the above before you can start.

To create a development setup:

- Fork the project to create a repository to push changes to.
  - Optionally, you can configure your GitLab repository to mirror changes from this project.
  - This can be set up in the repository's settings, under "Repository" > "Mirroring repositories" and adding "Pull" mirroring.
- Clone the forked repository into a local directory using `git clone` or another git client of your choice.
- Install JavaScript dependencies with `npm ci` in your local project directory.
- In an optional, but recommended step, create a `foundryconfig.json` and insert a configuration similar to the following specific to your setup:

  ```json5
  {
    dataPath: "<path to your home directory>/.local/share/FoundryVTT>",
    appPath: "<path to your Foundry installation>",
    routePrefix: "<your routePrefix for Foundry, or leave this out if you do not use one>",
    openBrowser: true, // Open a web browser when running `npm run build:serve`; defaults to false
  }
  ```

#### Foundry API

The system's built-in `jsconfig.json` expects you symlink your Foundry app folder to the `foundry` directory in project root folder. The specific folder in question contains contains `client`, `common` and `public` folders. With the linking done, you should get proper typing information from Foundry itself.

This linking is not required, but does make coding much easier with proper autocomplete and intellisense.

### Building

#### Initial

To build the system, you now have multiple options:

- Recommended:

  - Run `npm run build:serve`.

    This builds the system _and_ starts a Vite development server, which serves as a proxy for a Foundry server running on port `30000`.
    File changes will either trigger a reload of the browser page, or be hot reloaded (in case of less or handlebars files).

- Alternative methods:

  - Run `npm run build`.

    This builds the complete, production-ready system into a `dist` directory.
    Copying this directory into your game's `Data/systems/` folder with its name changed to `pf1`, or symlinking the `dist` directory as `pf1` will install the system.

  - Run `npm run build:watch`.

    This builds the system and afterwards watches for changes, rebuilding the system when a change is detected.

> _Note_:
> If you want the build process to skip building packs, you can run `npx vite build`.

#### Continued Development

After the system has been built at least once, you can also run `npm run serve` to directly start the development server.
This will not trigger a build and therefore not mirror any changes to compendium, language, or help files, handlebars template files, or any other static content stored in `public`, but does allow rapidly starting an environment to test JavaScript changes.

If you entered a `dataPath` in your `foundryconfig.json` and want to create a symlink from Foundry's `Data/systems/pf1` directory to the generated `dist` directory, run `npm run link dist`.

If `serve` is used in any way and the appropriate proxy adress is used, most files are hot reloaded, requiring usually only a simple refresh (F5) or returning to setup screen and relaunching a world to take effect.

The system also includes a git commit hook, which will automatically lint and format files before they are committed.

#### Alternatives

The project is nearly fully compatible with [Bun](https://bun.sh/) (since Bun v1.1.36) and you can use that instead of Node.js. Replace all instances of `npm` with `bun` and you're good to go, with exception of `npm ci` which does not have an equivalent currently.

For example, `npm run serve` can be replaced with `bun serve`

#### Git Configuration

Please run the following commands in your local repository:

```sh
git config pull.rebase true
git config core.autocrlf false
git config core.ignorecase false
git config core.eol lf
```

These will help ensure the files are correct and desired workflow goes smoothly.

Do NOT use merge commits, they're difficult to work with with merge requests.

## Good Code Practices

Here's some guidelines for longevity of the project.

- Favor simplicity over novel solutions.
  - Simple code is easier to read and maintain.
  - Performance critical code is allowed to ignore this.
- Favor descriptive variables
  - We do code minification, you minifying doesn't serve a purpose. Though on the flipside, avoid overtly descriptive variables as well (as in, avoid extremes).
  - `data` for example is one of the least useful names for anything, everything is data, though this is unavoidable at times.
  - `o` is similarly obtuse in its simplicity and at most serves as shorthand for `obj` or `object`.
  - One-liners can ignore this partially, such as in `someArray.map(o => o.bob)` the `o` does not need to be verbose.
- Comment the workflow as much as possible, mostly on the Why something is done when not immediately obvious, not on what it is doing unless the code is obtuse.
  - Example cases where comments are especially welcome:
    - Complex math
    - Data juggling
    - Actions that seem to have no effect in context (e.g. because it has side effects elsewhere)
- Favor solutions that leave the door open for configurability
  - This helps support module development and homebrew.

Although taking examples is fine, you should avoid taking examples from too old code.

Note: Foundry specifically requires ES2022 support. Anything that can be done better with newer standards up to that should be.
