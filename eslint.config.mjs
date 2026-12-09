import globals from "globals";
import js from "@eslint/js";
import jsdoc from "eslint-plugin-jsdoc";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import stylistic from "@stylistic/eslint-plugin";
import unicorn from "eslint-plugin-unicorn";

import pf1rules from "./tools/eslint-rules.mjs";

export default [
  pf1rules.configs.recommended,
  {
    ignores: [
      "**/node_modules/*",

      // Potential Foundry files
      "foundry/**/*",

      // Built files
      "dist/",
      "docs/",
      "packs/",
      "help/",

      // Non-scripts
      "public/templates/",
      "public/lang/",
      "css/",
    ],
  },
  stylistic.configs["disable-legacy"],
  {
    plugins: {
      js,
      stylistic,
      pf1: pf1rules,
      jsdoc,
    },
  },
  stylistic.configs.recommended,
  {
    rules: {
      "@stylistic/arrow-parens": ["error", "always"],
      "@stylistic/indent": ["error", 2, { offsetTernaryExpressions: true }],
      "@stylistic/semi": ["error", "always"],
      "@stylistic/semi-spacing": "error",
      "@stylistic/quotes": ["error", "double", { avoidEscape: true, allowTemplateLiterals: "avoidEscape" }],
      "@stylistic/quote-props": ["error", "as-needed"],
      "@stylistic/key-spacing": ["error", { beforeColon: false, afterColon: true }],
      "@stylistic/comma-spacing": ["error", { before: false, after: true }],
      "@stylistic/keyword-spacing": ["error", { before: true }],
      "@stylistic/object-curly-spacing": ["error", "always", { emptyObjects: "never" }],
      "@stylistic/space-before-blocks": "error",
      "@stylistic/padding-line-between-statements": ["error", { blankLine: "never", prev: "block-like", next: "break" }],
    },
  },
  js.configs.recommended,
  {
    rules: {
      "no-fallthrough": "warn",
      // Deny bad code
      // Temporary rule while Foundry has bug with unlinked actors initializing such to null without fail.
      "no-restricted-syntax": [
        "error",
        {
          selector: "ClassDeclaration[id.name='/^ActorPF$/'] PropertyDefinition[static=false]",
          message: "Do not define class fields. Unlinked actors break.",
        },
      ],

      "no-useless-call": "error",
      "no-underscore-dangle": "off",
      "no-var": "error",
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "no-restricted-globals": ["error", "event", "window"],

      // Leniency
      "no-mixed-operators": "off",
      "getter-return": "off",

      // Style
      "prefer-const": ["error", { destructuring: "all" }],
      "dot-notation": "error",
      "no-lone-blocks": "error",

      "linebreak-style": "off", // Moved to stylistic
      "newline-per-chained-call": "off", // Moved to stylistic
    },
  },
  {
    files: ["vite.config.mjs", "tools/**/*.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ["module/**/*.mjs"],
    languageOptions: {
      globals: {
        ...globals.browser,
        Collection: "readonly",
        Hooks: "readonly",
        Application: "readonly",
        FormApplication: "readonly",
        Roll: "readonly",
        Actor: "readonly",
        Combat: "readonly",
        Combatant: "readonly",
        Folder: "readonly",
        Item: "readonly",
        ActiveEffect: "readonly",
        JournalEntry: "readonly",
        Macro: "readonly",
        ChatMessage: "readonly",
        Scene: "readonly",
        RollTable: "readonly",
        User: "readonly",
        Handlebars: "readonly",
        PIXI: "readonly",
        fromUuid: "readonly",
        fromUuidSync: "readonly",
        CONST: "readonly",
        CONFIG: "readonly",
        ui: "readonly",
        canvas: "readonly",
        game: "readonly",
        foundry: "readonly",
        TokenDocument: "readonly",
        DocumentSheet: "readonly",
        getDocumentClass: "readonly",
        quench: "readonly",
        Color: "readonly",
        JournalEntryPage: "readonly",
        pf1: "readonly",
        showdown: "readonly",
        ProseMirror: "readonly",
        _del: "readonly",
        _replace: "readonly",
        _loc: "readonly",
      },
      ecmaVersion: 2026, // eslint-disable-line unicorn/numeric-separators-style
      sourceType: "module",
    },
    settings: {
      jsdoc: {
        mode: "typescript",

        structuredTags: {
          group: {
            type: "text",
          },

          remarks: {
            type: "text",
          },
        },
      },
    },
  },
  // JSDoc
  jsdoc.configs["flat/recommended-typescript-flavor"],
  {
    settings: {
      jsdoc: {
        // extends & augments neither work in typedoc
        // .d.ts solutions should be used instead
        // extends works in vscode at least
        tagNamePreference: {
          augments: "extends",
        },
      },
    },
    rules: {
      "jsdoc/tag-lines": ["error", "any", { startLines: 1 }],
      "jsdoc/check-tag-names": [
        "error",
        { definedTags: ["hidden", "alpha", "experimental", "since", "hooks", "category", "bug", "defaultValue"] },
      ],
      "jsdoc/no-defaults": "off",
      "jsdoc/check-param-names": ["warn", { disableMissingParamChecks: true, enableFixer: true }],
      "jsdoc/require-jsdoc": "off", // ["warn", { enableFixer: false }],
      "jsdoc/no-blank-blocks": ["error", { enableFixer: true }],
      "jsdoc/require-param-description": "off", // Thousands of unhelpful descriptions that repeat param name
      "jsdoc/require-returns-description": "off", // Commonly repeats the function description
      "jsdoc/require-description": [
        "warn",
        { checkConstructors: false, contexts: ["FunctionDeclaration", "ClassDeclaration"] },
      ],
      "jsdoc/check-values": "off", // Too strict
      "jsdoc/check-access": "error",
      "jsdoc/sort-tags": [
        "error",
        {
          alphabetizeExtras: false,
          reportIntraTagGroupSpacing: false,
          reportTagGroupSpacing: false,
          linesBetween: 0,
          tagExceptions: { todo: 1, example: 1 },
          tagSequence: [
            // Replaces everything
            {
              tags: ["inheritDoc"],
            },
            // Description
            {
              tags: ["see", "example", "todo", "bug", "remarks", "hooks"],
            },
            // Header
            {
              tags: [
                "deprecated",
                "experimental",
                "override",
                "hidden",
                "abstract",
                "internal",
                "public",
                "protected",
                "private",
                "category",
                "group",
                "readonly",
              ],
            },
            // Typedefs
            {
              tags: ["typedef", "property"],
            },
            // General metadata about behaviour
            {
              tags: ["this", "template", "param", "throws", "returns", "yields", "type"],
            },
            // Trailing info
            {
              tags: ["defaultValue", "since"],
            },
          ],
        },
      ],
    },
  },
  // Unicorn
  unicorn.configs.unopinionated,
  {
    rules: {
      // Need refactor
      "unicorn/no-negated-comparison": "warn",
      // Customization
      "unicorn/switch-case-braces": ["error", "avoid"],
      "unicorn/numeric-separators-style": ["error", { number: { minimumDigits: 0, fractionGroupLength: 5 }, hexadecimal: { minimumDigits: 8, groupLength: 4 } }],
      "unicorn/number-literal-case": ["error", { hexadecimalValue: "lowercase" }],
      "unicorn/escape-case": ["error", "lowercase"],
      "unicorn/no-nested-ternary": "error",
      "unicorn/consistent-function-scoping": ["warn", { checkArrowFunctions: false }],
      "unicorn/no-static-only-class": "off",
      // Bad rules
      "unicorn/prefer-ternary": "off", // causes unreadable single-liners
      "unicorn/no-lonely-if": "off", // kills readability when conditions become messy
      "unicorn/no-array-sort": "off", // bad rule, devs refuse to make it smarter
      // Too insistent (harm readability or other problems)
      "unicorn/prefer-number-properties": "off",
      "unicorn/catch-error-name": "off",
      "unicorn/prefer-type-error": "off", // arbitrarily insisted
      "unicorn/consistent-compound-words": "off",
      "unicorn/require-css-escape": "off",
      "unicorn/prefer-number-coercion": "off",
      "unicorn/no-nonstandard-builtin-properties": "off", // fails on Foundry extensions
      "unicorn/no-useless-switch-case": "off", // kills clarity in some cases
      "unicorn/prefer-array-flat-map": "off",
      "unicorn/prefer-await": "warn",
      "unicorn/prefer-boolean-return": "off",
      "unicorn/prefer-string-raw": "warn",
      "unicorn/no-top-level-side-effects": "off",
      "unicorn/no-negated-array-predicate": "warn",
      "unicorn/no-abusive-eslint-disable": "off",
      "unicorn/no-new-array": "off",
      "unicorn/no-this-assignment": "off",
      // Broken rules
      "unicorn/prefer-minimal-ternary": "off", // Triggers on things with nothing to change
      "unicorn/prefer-export-from": "off", // somewhat broken rule
      "unicorn/no-array-method-this-argument": "off", // BUG: fires incorrectly
      "unicorn/text-encoding-identifier-case": "off", // Broken, configuration doesn't work
    },
  },
  {
    files: ["module/**/*.d.ts"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        sourceType: "module",
        project: ["./module/tsconfig.json"],
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        pf1: "readonly",
        foundry: "readonly",
      },
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
    },
    rules: {
      // Typescript (subset of recommended)
      "@typescript-eslint/no-duplicate-enum-values": "error",
      "@typescript-eslint/no-empty-object-type": "error",
      "@typescript-eslint/no-wrapper-object-types": "error",
      "no-unused-expressions": "off",
      "@typescript-eslint/no-unused-expressions": "error",
      // Disable problematic rules (false positives in .d.ts-only project)
      "no-undef": "off",
      "@typescript-eslint/no-undef": "off",
      "no-redeclare": "off",
      "@typescript-eslint/no-redeclare": "off",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      // Unicorn interference fixes
      "unicorn/require-module-specifiers": "off",
      // stylistic interference fixes
      "@stylistic/member-delimiter-style": ["error", { multiline: { delimiter: "semi" } }],
    },
  },
  {
    files: ["tools/foundry-harness/**/*.mjs", "tests/e2e-foundry/**/*.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
        Actor: "readonly",
        ChatMessage: "readonly",
        Combat: "readonly",
        CONST: "readonly",
        CONFIG: "readonly",
        Item: "readonly",
        TextEditor: "readonly",
        canvas: "readonly",
        foundry: "readonly",
        game: "readonly",
        pf1: "readonly",
        pf1eNext: "readonly",
        ui: "readonly",
      },
    },
    rules: {
      "unicorn/numeric-separators-style": "off",
      "unicorn/prefer-top-level-await": "off",
      "unicorn/no-process-exit": "off",
      "unicorn/no-exports-in-scripts": "off",
      "unicorn/no-global-object-property-assignment": "off",
      "unicorn/no-unnecessary-global-this": "off",
    },
  },
];
