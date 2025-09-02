import globals from "globals";
import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import jsdoc from "eslint-plugin-jsdoc";

export default [
  js.configs.recommended,
  eslintConfigPrettier,
  jsdoc.configs["flat/recommended-typescript-flavor"],
  {
    ignores: [
      "**/node_modules",

      // Potential Foundry files
      "foundry.js",
      "foundry/",
      "common/",
      "client/",
      "client-esm/",

      // Built files
      "dist/",
      "docs/",
      "packs/",
      "help/",

      // Non-scripts
      "public/templates/",
      "public/lang/",
      "less/",
    ],
  },
  {
    files: ["vite.config.mjs", "tools/**/*.mjs", "getChangelog.js"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    languageOptions: {
      globals: {
        ...globals.jquery,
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
        MeasuredTemplateDocument: "readonly",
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
      },

      ecmaVersion: 2025,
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

    rules: {
      // Temporary rule while Foundry has bug with unlinked actors initializing such to null without fail.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ClassDeclaration[id.name='/^(ActorBasePF|ActorPF|ActorNPCPF|ActorCharacterPF|BaseCharacterPF)$/'] PropertyDefinition[static=false]",
          message: "Do not define class fields. Unlinked actors break.",
        },
      ],

      "no-useless-call": "error",
      "no-underscore-dangle": "off",
      "import/extensions": "off",
      "class-methods-use-this": "off",
      "linebreak-style": "off",
      "no-mixed-operators": "off",
      "no-param-reassign": "off",
      "no-continue": "off",
      "no-console": "off",

      "getter-return": "off",

      "prefer-const": [
        "error",
        {
          destructuring: "all",
        },
      ],

      "no-var": "error",

      "no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
        },
      ],

      "no-restricted-globals": ["error", "event", "window"],

      "newline-per-chained-call": "off",
      "no-plusplus": "off",

      "jsdoc/tag-lines": [
        "error",
        "any",
        {
          startLines: 1,
        },
      ],

      "jsdoc/check-tag-names": [
        "warn",
        {
          definedTags: ["hidden", "alpha", "experimental", "since", "hooks"],
        },
      ],

      "jsdoc/no-defaults": ["off"],

      "jsdoc/require-jsdoc": [
        "warn",
        {
          enableFixer: false,
        },
      ],

      "jsdoc/no-blank-blocks": [
        "error",
        {
          enableFixer: true,
        },
      ],
    },
  },
];
