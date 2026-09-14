# Code Contributions

## General Guidelines

- Avoid generative AI use. Not only is it problematic due to current AI climate, reviewer's duty should not be to clean up AI generated content.
- If you don't understand the code yourself, don't bother.

## Good Practices

Here's some guidelines for longevity of the project.

### Readability

First and foremost, the code must remain readable. Obscure math should be explained what it does and why for example.

Some bullet points here:

- Favor simplicity over novel solutions.
  - Performance critical code is allowed to ignore this. But please document it well.
- Use numeric separators
  - `9_830_400` is much better than `9830400`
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
    - Any code for legacy support.

### Growing API

Low priority, but favor solutions that leave the door open for configurability. This helps support module development and homebrew.

### Misc Notes

Although taking examples from existing project code is fine, you should avoid taking examples from too old code. Even recent code can be badly written.

Foundry ecosystem supports `ES2026`, however _Foundry v14_ uses _Electron 41.3_ which is equivalent of _Chrome 146 (Mar 2026)_ which sets hard limitations. Anything supported by that (and relatively recent Firefox) is good to go.

### Documentation

Function documentation should prefer the following format. Not everything is needed, but the documentation should be fairly uniform how it is presented.

````js
/**
 * Clear Title for Functionality
 *
 * Description
 *
 * @example
 * ```js
 * how to use it
 * ```
 *
 * @remarks
 * - Something weird
 *
 * @hidden
 * @protected
 * @this {InCaseNotObvious}
 * @param {Type} name - Description
 * @param {OtherType} [name2] - Description for optional param
 * @returns {Type} - Description
 * @throws {ErrorType} - Explanation
 */
````

`@hidden` causes typedoc to not print documentation for a thing, best used when overriding core Foundry features so we don't have pointless non-documentation about them.

## Better Options

There's variety of options that have generally better options available.

- Favor `for-loop` over `forEach()`
  - This doesn't matter most of the time, but for-loop is more readable and it is more performant.
- Avoid `mergeObject()` unless you have additional needs.
  - There's likely something else simpler you can use.
    - `{ ...other, foo: true }` for example
    - Simple assignments and `Object.assign()` also.

## Other Recommendations

- Do not use JSdoc `@extends`, it corrupts type inheritance.

  Handle any details you would use it for in `.d.ts` file instead.
- Use `interface` in TS only for augmenting classes.
