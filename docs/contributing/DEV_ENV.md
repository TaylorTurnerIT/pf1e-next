# Development Environment

For setting up development environment to do merge requests, for code submissions, compendium work, and more.

## Setup

This project uses [Node.js](https://nodejs.org/en) & [Bun](https://bun.sh/) for tool scripting, [npm](https://www.npmjs.com/) as its package manager, [Vite](https://vitejs.dev/) to bundle JS and build all other files, [Lightning CSS](https://lightningcss.dev/) to bundle CSS, and [ESLint](https://eslint.org/), as well as [dprint](https://dprint.dev/) to lint and format data files.

Only Node.js needs to be manually installed of the above before you can start.

To create a development setup:

- Fork the project to create a repository to push changes to.
  - Optionally, you can configure your GitLab repository to mirror changes from this project.
  - This can be set up in the repository's settings, under "Repository" > "Mirroring repositories" and adding "Pull" mirroring.
- Clone the forked repository into a local directory using `git clone` or another git client of your choice.
- Install JavaScript dependencies with `npm ci` in your local project directory.
- In an optional, but recommended step, create a `foundryconfig.json` and insert a configuration similar to the following specific to your setup:

  ```json
  {
    "dataPath": "<path to your home directory>/.local/share/FoundryVTT>",
    "appPath": "<path to your Foundry installation>",
    "routePrefix": "<your routePrefix for Foundry, or leave this out if you do not use one>",
    "openBrowser": true // Open a web browser when running `npm run build:serve`; defaults to false
  }
  ```

### Foundry API

The system's built-in `jsconfig.json` expects you symlink your Foundry app folder to the `foundry` directory in project root folder. The specific folder in question contains contains `client`, `common` and `public` folders. With the linking done, you should get proper typing information from Foundry itself.

This linking is not required, but does make coding much easier with proper autocomplete and intellisense.

## Building

### Initial

To build the system, you now have multiple options:

- Recommended:
  - Run `npm run build:serve`.

    This builds the system _and_ starts a Vite development server, which serves as a proxy for a Foundry server running on port `30000`.
    File changes will either trigger a reload of the browser page, or be hot reloaded (in case of CSS or HBS files).

- Alternative methods:
  - Run `npm run build`.

    This builds the complete, production-ready system into a `dist` directory.
    Copying this directory into your game's `Data/systems/` folder with its name changed to `pf1`, or symlinking the `dist` directory as `pf1` will install the system.

  - Run `npm run build:watch`.

    This builds the system and afterwards watches for changes, rebuilding the system when a change is detected.

> _Note_:
> If you want the build process to skip building packs, you can run `npx vite build`.

### Continued Development

After the system has been built at least once, you can also run `npm run serve` to directly start the development server.
This will not trigger a build and therefore not mirror any changes to compendium, language, or help files, handlebars template files, or any other static content stored in `public`, but does allow rapidly starting an environment to test JavaScript changes.

If you entered a `dataPath` in your `foundryconfig.json` and want to create a symlink from Foundry's `Data/systems/pf1` directory to the generated `dist` directory, run `npm run link dist`.

If `serve` is used in any way and the appropriate proxy address is used, most files are hot reloaded, requiring usually only a simple refresh (F5) or returning to setup screen and relaunching a world to take effect.

The system also includes a git commit hook, which will automatically lint and format files before they are committed.

### Alternatives

The project is nearly fully compatible with [Bun](https://bun.sh/) (since Bun v1.1.36) and you can use that instead of Node.js. Replace all instances of `npm` with `bun` and you're good to go, with exception of `npm ci` which does not have an equivalent currently.

For example, `npm run serve` can be replaced with `bun serve`

## Git Configuration

Please run the following commands in your local repository:

```sh
git config pull.rebase true
git config core.autocrlf false
git config core.ignorecase false
git config core.eol lf
```

These will help ensure the files are correct and desired workflow goes smoothly.

Do NOT use merge commits, they're difficult to work with merge requests.

## Editor Configuration

- We provide `.editorconfig` file for consistent formatting of basic files. In some DE this is automatically used, in others like VScode you need separate extension for it.

## Problems?

### Missing executables

Ensure you are running NodeJS in development mode so dev dependencies get installed and rerun `npm ci`.

Bash

```sh
set NODE_ENV="development"
```

PowerShell

```pwsh
$env:NODE_ENV="development"
```

### Failing pipelines

- Ensure `npm ci` has been run.
  - `husky` is important part here, providing pre-commit handling, formatting and all that.

## Tips

Some helpful tips that don't directly relate to the system but can be incredibly useful.

### VS Code

#### Settings

On Windows at least the following workspace setting may be helpful:

```json
"terminal.integrated.env.windows": {
  "NODE_ENV": "development"
}
```

#### Extensions

The following extensions can smooth out development experience significantly.

- EditorConfig for VS Code
- `i18n Ally`
  Use the following settings or something similar:

  ```yaml
  languageIds:
    - javascript
    - typescript
    - handlebars
    - html

  usageMatchRegex:
    - "game\\.i18n\\.localize\\(['\"`]({key})['\"`]"
    - "game\\.i18n\\.format\\(['\"`]({key})['\"`]"
    - "\\{\\{~?\\s*localize\\s+['\"]({key})['\"]"
    - "\\(localize\\s+['\"]({key})['\"]"
    - "\\.dataset\\.tooltip\\s+=\\s+['\"]({key})['\"]"
    - "\\s+data-tooltip=['\"]({key})['\"]"
    - ' blank=[''"`]({key})[''"`]'
    - ' label=[''"`]({key})[''"`]'
    - "ui\\.notifications\\.\\w+\\(['\"`]({key})['\"`]"

  localePaths:
    - 'lang'

  monopoly: true
  ```

- Eslint
- Dprint Code Formatter

Less useful and alternatives exist to these:

- GitLens
- Error Lens
- Todo Tree
- markdownlint
- Spell Checker
