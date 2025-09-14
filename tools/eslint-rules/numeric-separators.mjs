/**
 * Enforce numeric separators
 *
 * Grabbed and altered from https://github.com/RateGravity/eslint-plugin-use-numeric-separator/blob/main/src/decimal.ts
 * Original is MIT licensed
 *
 * Remove once https://github.com/sindresorhus/eslint-plugin-unicorn/issues/2283 is implemented and use the unicorn rule instead
 */
export default {
  meta: {
    type: "suggestion",
    docs: {
      description: "Numeric separators",
    },
    messages: {
      invalid: "Long decimal {{number}} should use separators and be {{correct}}",
    },
    fixable: "code",
  },
  create(context) {
    return {
      Literal(node) {
        const { raw, value } = node;

        if (
          typeof value !== "number" ||
          raw === undefined ||
          raw.startsWith("0x") ||
          raw.startsWith("0o") ||
          raw.startsWith("0b") ||
          raw.includes("e+") ||
          raw.includes("e-")
        ) {
          return;
        }

        let [int, fraction] = raw.split(".");
        // Remove pre-existing separators
        int = int.replaceAll("_", "");
        fraction = fraction?.replaceAll("_", "");

        if (!(int.length >= 4 || fraction?.length >= 5)) return;

        const correctParts = [];

        int = int.split(/(?=(?:.{3})*$)/).join("_");
        correctParts.push(int);

        if (fraction?.length > 0) {
          fraction = fraction.match(/.{1,5}/g)?.join("_") ?? fraction;
          correctParts.push(fraction);
        }

        const correction = correctParts.join(".");
        if (raw === correction) return;

        context.report({
          loc: node.loc,
          node,
          messageId: "invalid",
          data: {
            number: raw,
            correct: correction,
          },
          fix(fixer) {
            return fixer.replaceText(node, correction);
          },
        });
      },
    };
  },
};
