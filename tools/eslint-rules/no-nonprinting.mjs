/**
 * Disallow non-printing characters.
 *
 * Notes:
 * - U+0009 is tab, but since indentation is supposed to be spaces...
 *
 * Ignored:
 * - U+000A is skipped since it's LF
 */

// eslint-disable-next-line no-control-regex
const NONPRINTING_REGEX = /[\u{0}-\u{9}\u{10}-\u{1f}\u{7f}\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{206f}\u{feff}]/gu;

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
        const source = context.sourceCode.getText();
        let match;
        while ((match = NONPRINTING_REGEX.exec(source)) !== null) {
          const loc = context.sourceCode.getLocFromIndex(match.index);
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
