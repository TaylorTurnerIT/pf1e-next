## Preamble

This documentation covers the system additions to the JS API available within Foundry. [Foundry API](https://foundryvtt.com/api/) is not documented

Most system related functionality can be found via the [pf1](modules/pf1.html) global. The documentation is largely structured around what is accessible through that global.

## API Visibility, Stability & Conventions

Values, functions, and other things _starting with an underscore_ are intended to be only accessed by whatever owns them, not anything external. They are not protected more thoroughly since JS does not have concept for that while maintaining inheritance.

Parts marked `@internal` or `@experimental` are not guaranteed to be stable, no deprecation periods will be provided.

Some conventions are inherited from _Foundry_, such as application click actions being static functions. These are not intended to be called externally despite being static.

## Points of Interest

- [Config](modules/pf1.config.html) [pf1.config]
- [Registry](modules/pf1.registry.html) [pf1.registry]
- [Utility](modules/pf1.utils.html) [pf1.utils]
- [Hooks](modules/hookEvents.html)

## Extensions, DataModels and system components

- [Documents](modules/pf1.documents.html) [pf1.documents]
- [Models](modules/pf1.models.html) [pf1.models]
- [Components](modules/pf1.components.html) [pf1.components]

## Module Development

Never ever import any of the system JS files.

### Document Subtypes

See [Subtypes](Subtypes).

### Type Inheritance

Module developers may want to setup type inheritance. Easiest way to do that is with following:

1. Symlink the system project root (cloned git repository) to `pf1` folder in your own project.
2. In your `jsconfig.json` or `tsconfig.json` add the following:

   ```json
   "include": ["pf1/module/**/*.d.ts"],
   "references": [ { "path": "./pf1/" } ]
   ```

## Additional Help

Our Discord server has channels for macro writing and module development where you can receive assistance with the system API.

Problems with the API documentation, be it incorrect funtion signatures, missing info or bad examples, can be reported in our [issue tracker](https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/work_items).

## Additional Reading

- [Contribution Guidelines](https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/blob/master/CONTRIBUTING.md) – may have helpful info for working with the system API.

External:

- [Foundry API](https://foundryvtt.com/api/)
- [Javascript on MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
