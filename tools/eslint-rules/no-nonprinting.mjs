/**
 * Disallow non-printing characters.
 *
 * Notes:
 * - U+0009 is tab, but since indentation is supposed to be spaces...
 *
 * Ignored:
 * - U+000A is skipped since it's LF
 */

// biome-ignore lint/suspicious/noControlCharactersInRegex: the very point of the expression
const NONPRINTING_REGEX = /[\u0000-\u0009\u0010-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

export default {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow non-printing characters",
    },
    messages: {
      unexpected: "Unexpected non-printing character '{{char}}'",
    },
    fixable: "code",
  },
  create(context) {
    return {
      Program(_node) {
        const source = context.getSourceCode().getText();
        let match;
        // biome-ignore lint/suspicious/noAssignInExpressions: too complex otherwise
        while ((match = NONPRINTING_REGEX.exec(source)) !== null) {
          const loc = context.getSourceCode().getLocFromIndex(match.index);
          context.report({
            loc,
            messageId: "unexpected",
            data: {
              char: `U+${match[0].codePointAt(0).toString(16).padStart(4, "0")}`,
            },
            fix(fixer) {
              return fixer.removeRange([match.index, match.index + 1]);
            },
          });
        }
      },
    };
  },
};
