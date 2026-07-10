/**
 * Simple Eslint plugin
 */

import noNonprinting from "./eslint-rules/no-nonprinting.mjs";
// import numericSeparators from "./eslint-rules/numeric-separators.mjs";

const pf1rules = {
  meta: {
    name: "pf1-rules",
    version: "1.0.0",
    namespace: "pf1",
  },
  configs: {
    recommended: {
      rules: {
        "pf1/no-nonprinting": "error",
        // "pf1/numeric-separators": "error",
      },
    },
  },
  rules: {
    "no-nonprinting": noNonprinting,
    // "numeric-separators": numericSeparators,
  },
};

export default pf1rules;
