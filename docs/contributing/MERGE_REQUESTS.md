# Merge Requests

Merge requests are the most direct way to get ideas or changes implemented into the system and provide a streamlined way to update and share system translations.

See the [Development Environment](docs/contributing/DEV_ENV.md) section for details how to set yourself up.

## Documentation

All user or API consumer impacting changes have to be documented in the [changelog](CHANGELOG.md).
To add your changes to it, run `npm run addlog`.
[Changelogify](https://github.com/wanadev/changelogify) will then prompt you for a message that will appear in the changelog, the type of change, and an issue number that will be used to create a link in the log.
The issue number is optional – if there is no issue your merge request will close, you can leave the number out.
This prompt will create a file in `changelogs/unreleased`, which you will have to commit alongside your changes.

### Changelog

The message in the changelog should be in past tense, the change was done in the past by the time the changelog is generated and user receives it. Present tense makes it sound like a to-do list for things yet to be done.

Avoid unnecessarily duplicating log category name, such as "Fix BAB not being included with CMB.", which should rather be "BAB was not included with CMB." as this would be in "bug fixes" section.

### Commits

For _commit messages_, describe what the commit does in a very short summary in the first line, e.g. "Add BAB to combat tab".
After the first line, reference issues or merge requests the commit relates to, using [keywords](https://docs.gitlab.com/ee/user/project/issues/managing_issues.html#closing-issues-automatically) recognized by GitLab whenever applicable (e.g. "Fixes #123", "Implements #321", "Closes #231", or "Related to #213"). Commit messages should be in present tense.

#### Commit Messages

We use variation of [conventional commits](https://www.conventionalcommits.org/en/v1.0.0/). That means the commit messages should follow a fairly uniform pattern with a prefix.

The format: `prefix[(detail)][!]: message`

The message is expected to be in present tense, the commit is doing what the message describes right now. With bug fixes this can also describe the bug behaviour in which case past tense is allowed.

Prefixes:

| Prefix     | Explanation                                            |
| :--------- | :----------------------------------------------------- |
| `feat`     | New feature or general improvement.                    |
| `fix`      | Bug fix or similar.                                    |
| `refactor` | Refactoring or other restructuring of code or content. |
| `chore`    | Maintenance and other tasks not fitting elsewhere.     |
| `docs`     | Documentation changes.                                 |
| `style`    | Style changes, layout, CSS, and so on.                 |
| `build`    | Tooling and project build changes.                     |
| `test`     | Unit testing changes.                                  |

If a commit contains breaking changes, add exclamation point at the end of it.

Some prefixes can be clarified with extra detail in parens (no space separator).

**Examples:**

- `feat: add more ice cream`
- `fix: cmb was doubled`
- `style(css): change header text color to green`
- `feat(pack): simplify class feature formulas`
- `build: extract packs faster`
- `test: actor poisoning`

Relations with issues, commits and other MRs can be marked in the message body.

| Example           | Explanation                                          |
| :---------------- | :--------------------------------------------------- |
| `Fixes #xyz`      | Fixes an issue. Bug fixes and the like.              |
| `Implements #xyz` | Implements an issue. Generally feature additions.    |
| `Closes #xyz`     | Non-specific solution that makes the issue obsolete. |
| `Related to #xyz` | General references that does not close an issue.     |

General references to past can also be added with a reference line. These are mostly to refer back to previous commits for fixes that introduced whatever is being fixed but can be used for other purposes, such as referring back to a commit the current one depends on. Issue links do not go here.

**Example:** `Refs: c74aee4d, !4300`

---

**Full commit message example:**

```
fix(pack): formula in ninja werewolf's bite max charges

Fixes #1234

Refs: c74aee4d
```

## Opening merge requests

Give the merge request a concise title, referencing issues or explaining the merge request's content in the description.
The description can also contain references to open issues to automatically close upon a successful merge.
This project's CI/ CD will run after opening a merge request and create a result of either "passed" or "failed".
In the latter case, check the job for which error caused it to fail, and correct the issue if possible.

If you encounter any problems at any point during the setup, feel free to message one of the developers via Discord, or leave a message in the `#pf1e` channel of the [FoundryVTT Discord server](https://discord.gg/foundryvtt) or the [PF1 system Discord community server](https://discord.gg/WpaDMqWCwK).

## Merge Conflicts

Please use rebasing (`git rebase`) instead of merge commits when resolving branches that are out of date. Merge commits are source of endless problems even if they are convenient that one time, not to mention they often block automatic rebasing later on if such is necessary.

Similarly `git pull --rebase` can be handy when commits have been added outside of your working copy.

## Reviews

Merge requests are required to pass through review.

This process is generally to eliminate issues, design flaws and bring up the code up to some level of standards with some amount of oversight.

### Resolving Discussions

Besides actual discussion, replies are not required for resolving a review comment.

If you decided to solve a problem differently than suggested, then replying with description of the deviation is good practice.

### Approval

Approval ultimately depends on the reviewer. If the MR fails to adhere to their requirements, rejection of the MR is the only alternative.

Since the MR contents will become part of the system core, maintenance of it moves to the core system dev hands on approval which can influence the process a great deal.
