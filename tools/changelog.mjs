import fs from "node:fs";
import git from "simple-git";
import path from "node:path/posix";

async function importJSON(path) {
  const json = await import(path, { with: { type: "json" } });
  return structuredClone(json.default);
}

/*
 * The following code was written for the changelogify package and modified to this project's needs.
 * The licensing terms of changelogify apply:
 * Copyright (c) 2020, Wanadev <http://www.wanadev.fr/>
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *     * Redistributions of source code must retain the above copyright
 *       notice, this list of conditions and the following disclaimer.
 *     * Redistributions in binary form must reproduce the above copyright
 *       notice, this list of conditions and the following disclaimer in the
 *       documentation and/or other materials provided with the distribution.
 *     * Neither the name of Wanadev nor the
 *       names of its contributors may be used to endorse or promote products
 *       derived from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL WANADEV BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 * SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

/**
 * @typedef {object} ChangelogData
 * @property {Record<"changelogsDir"|"unreleasedChangelogsDir"|"changelog"|"defaultConfig", string>} paths - Various paths
 * @property {string} gitBranch - Current branch
 * @property {number|undefined} branchNumber - Current branch/issue number
 * @property {string} version - System version as per manifest
 * @property {object} config - Changelogify config
 * @property {string} currentDate - Current date
 */

/**
 * Returns common data used for changelog operations.
 *
 * @returns {Promise<ChangelogData>} Changelog data
 */
async function getChangelogData() {
  const changelogsDir = "changelogs";
  const unreleasedChangelogsDir = path.join(changelogsDir, "unreleased");
  const paths = {
    changelogsDir,
    unreleasedChangelogsDir,
    changelog: "CHANGELOG.md",
    defaultConfig: "changelogs/config.json",
  };

  const gitBranch = await git().silent(true).raw(["symbolic-ref", "--short", "HEAD"]);
  const branchNumberRaw = gitBranch.match(/(\d)+/);
  const branchNumber = branchNumberRaw && Number(branchNumberRaw[0]) ? branchNumberRaw[0] : undefined;
  const { version } = await importJSON("public/system.json");

  const config = await importJSON(paths.defaultConfig);

  const today = new Date();
  const currentDate = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;

  return {
    paths,
    gitBranch,
    branchNumber,
    version,
    config,
    currentDate,
  };
}

/**
 * Compiles individual changelog entries into a version's overall changelog.
 *
 * @param {string} newVersion - The version used as header for this changelog
 */
export async function releaseLog(newVersion) {
  try {
    const { paths, version, currentDate, config } = await getChangelogData();
    const date = currentDate;
    const releaseVersion = newVersion ?? version;

    let beginningText;
    let endText = "";
    let changelog;

    if (fs.existsSync(paths.changelog)) {
      changelog = fs.readFileSync(paths.changelog);
      const match = changelog.toString().match(/((.|\s)+?){1}((## (.|\s)+))/);
      beginningText = match[1];
      endText = match[3];
    }

    const hasUnreleasedDir = fs.existsSync(paths.unreleasedChangelogsDir);
    const changelogFiles = hasUnreleasedDir ? fs.readdirSync(paths.unreleasedChangelogsDir) : [];

    const changelogs = [],
      formatErrors = [];

    for (const file of changelogFiles) {
      const content = await importJSON(path.join(paths.unreleasedChangelogsDir, file));
      const error = checkJsonFormat(content, config.types);
      if (error === "") changelogs.push(content);
      else formatErrors.push(`${file}: ${error}`);
    }

    if (formatErrors.length > 0) {
      const errors = formatErrors.join("\n - ");
      throw new Error(`Wrong changelog files format\nIn ${paths.unreleasedChangelogsDir}${errors}`);
    }

    const entries = {};
    for (const { message, type, issue, branch } of changelogs) {
      const issueNumber = issue ?? branch; // retrocompatibility
      entries[type] ??= [];
      entries[type].push({ message, issueNumber });
    }

    const parsedText = [];

    for (const type of config.types) {
      if (!entries[type]) continue;

      parsedText.push(`\n### ${type}\n`);
      for (const { message, issueNumber } of entries[type]) {
        if (issueNumber === "" || issueNumber === undefined || !config.gitIssueTemplate) {
          parsedText.push(`- ${message}`);
        } else {
          const link = issueNumber
            .split(",")
            .filter((n) => !!n)
            .map((number) => config.gitIssueTemplate.replaceAll("NUMBER", number.trim()))
            .join(", ");
          parsedText.push(`- ${message} (${link})`);
        }
      }
    }

    const formattedText = parsedText.join("\n");

    const formattedChangelogs = `## ${releaseVersion} - ${date}\n${formattedText}\n`;

    const text = `${beginningText}${formattedChangelogs}${endText}`;

    fs.writeFileSync(paths.changelog, text);
    console.info(`${formattedChangelogs}\nappended in CHANGELOG.md`);

    // delete JSON changelog files
    for (const file of changelogFiles) {
      const filepath = path.join(paths.unreleasedChangelogsDir, file);
      fs.accessSync(filepath);
      fs.unlinkSync(filepath);
    }
  } catch (error) {
    console.info(error);
    // eslint-disable-next-line unicorn/no-process-exit
    process.exit(1);
  }
}

const checkJsonFormat = (content, types) => {
  if (!content.message && !content.type) return 'missing "message" and "type" keys';
  if (!content.message) return 'missing "message" key';
  if (!content.type) return 'missing "type" key';
  if (!types.includes(content.type)) return "unknown type";
  return "";
};
