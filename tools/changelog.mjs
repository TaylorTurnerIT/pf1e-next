import fs from "node:fs";
import { simpleGit } from "simple-git";
import path from "node:path/posix";
import process from "node:process";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import * as inquirer from "@inquirer/prompts";

const SOURCE_DIR = "changelogs/unreleased/";
const OUTPUT_FILE = "CHANGELOG.md";
const ISSUE_TEMPLATE
  = "[{NUMBER}](https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/issues/{NUMBER})";

const LOG_TYPES = {
  "Bug Fixes": { description: "Corrects a detrimental issue." },
  Changelog: { description: "New or improved feature." },
  Compendium: { description: "Compendium additions, improvements and removals." },
  Localization: { description: "Significant localization change." },
  API: { description: "New not user visible API feature or breaking change." },
  "Known Issues": { description: "New problem users mght face that is not a resolvable bug." },
};

async function importJSON(path) {
  const json = await import("../" + path, { with: { type: "json" } });
  return structuredClone(json.default);
}

async function getGitData() {
  const git = simpleGit();
  const branches = await git.branchLocal();
  const branch = branches.current;

  return { branch };
}

/**
 * Compiles individual changelog entries into a version's overall changelog.
 *
 * @param {string} newVersion - The version used as header for this changelog
 * @param {boolean} release - Is this a release? If yes, clear unreleased entries. For testing purposes.
 */
export async function releaseLog(newVersion, release = true) {
  try {
    const today = new Date();
    const date = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;

    if (!newVersion) {
      const { version } = await importJSON("public/system.json");
      newVersion = version; // FIXME: This is suspicious
    }

    let beginningText;
    let endText = "";
    let changelog;

    if (fs.existsSync(OUTPUT_FILE)) {
      changelog = fs.readFileSync(OUTPUT_FILE);
      const match = changelog.toString().match(/((.|\s)+?)((## (.|\s)+))/);
      beginningText = match[1];
      endText = match[3];
    }

    const changelogFiles = fs.readdirSync(SOURCE_DIR);

    const changelogs = [],
      formatErrors = [];

    for (const file of changelogFiles) {
      const content = await importJSON(path.join(SOURCE_DIR, file));
      try {
        validateLogFormat(content);
        changelogs.push(content);
      }
      catch (err) {
        formatErrors.push(`${file}: ${err.message}`);
      }
    }

    if (formatErrors.length > 0) {
      const errors = formatErrors.join("\n - ");
      throw new Error(`Wrong changelog entry format\nIn ${SOURCE_DIR}${errors}`);
    }

    const entries = {};
    for (const { message, type, issue, branch } of changelogs) {
      entries[type] ??= [];
      entries[type].push({ message, issueNumber: issue });
    }

    const parsedText = [];

    for (const logType of Object.keys(LOG_TYPES)) {
      if (!entries[logType]) continue;

      parsedText.push(`\n### ${logType}\n`);
      for (const { message, issueNumber } of entries[logType]) {
        if (issueNumber?.length) {
          const link = issueNumber
            .split(",")
            .filter((n) => n?.length)
            .map((number) => ISSUE_TEMPLATE.replaceAll("{NUMBER}", number.trim()))
            .join(", ");
          parsedText.push(`- ${message} (${link})`);
        }
        else {
          parsedText.push(`- ${message}`);
        }
      }
    }

    const formattedText = parsedText.join("\n");

    const formattedChangelogs = `## ${newVersion} - ${date}\n${formattedText}\n`;

    const text = `${beginningText}${formattedChangelogs}${endText}`;

    fs.writeFileSync(OUTPUT_FILE, text);
    console.info(`${formattedChangelogs}\nAdded in ${OUTPUT_FILE}`);

    // delete JSON changelog files
    for (const file of changelogFiles) {
      const filepath = path.join(SOURCE_DIR, file);
      fs.accessSync(filepath);
      fs.unlinkSync(filepath);
    }
  }
  catch (error) {
    console.info(error);
    // eslint-disable-next-line unicorn/no-process-exit
    process.exit(1);
  }
}

const validateLogFormat = (content, types) => {
  if (!content.message && !content.type) throw new Error('missing "message" and "type" keys');
  if (!content.message) throw new Error('missing "message" key');
  if (!content.type) throw new Error('missing "type" key');
  if (!(content.type in LOG_TYPES)) throw new Error("unknown type");
};

function checkEntryExists(name) {
  const vfn = name + ".json";
  return fs.existsSync(path.join(SOURCE_DIR, vfn));
}

function initLogs() {
  fs.mkdirSync("changelogs/unreleased", { recursive: true });
}

async function addEntry() {
  initLogs(); // Init here, too, just because

  const { branch } = await getGitData();

  let n = 1;
  function getName() {
    return `${branch}_${n++}`;
  }

  // Get filename
  let defaultName = getName();
  while (checkEntryExists(defaultName)) defaultName = getName();

  const fileName = await inquirer.input({
    message: "Log file:",
    default: defaultName,
    prefill: "editable",
    validate: (value) => {
      if (!(value?.length > 6)) return "Name too short!";
      if (!/^[a-z0-9_-]+$/i.test(value)) return "Invalid characters!";
      if (checkEntryExists(value)) return "Already exists!";
      if (/^master_\d+$/.test(value)) return "No non-descriptive master branch names!";
      return true;
    },
  });

  const type = await inquirer.select({
    message: "Type:",
    choices: Object.entries(LOG_TYPES).map(([k, v]) => ({ ...v, name: k, value: k })),
  });

  const message = await inquirer.input({
    message: "Message:",
    required: true,
    validate: (value) => {
      if (value.length < 10) return "Too short!";
      if (/[<>]/.test(value)) return "No HTML allowed!";
      if ((value.split('"').length - 1) % 2 !== 0) return "Unclosed quotes!";
      if ((value.split("`").length - 1) % 2 !== 0) return "Unclosed code blocks!";
      if (/[[\]]/.test(value)) return "No square brackets allowed!";
      if (/\s\s/.test(value)) return "Excess spacing!";
      return true;
    },
  });

  // Get linked issues.
  const issue = /\d+/.exec(branch)?.[0];
  const issueNumbers = await inquirer.input({
    message: "Issue number(s):",
    default: issue,
    validate: (value) => {
      if (value?.length === 0) return true;
      if (
        value
          .split(",")
          .map((n) => Number(n.trim()))
          .some((n) => !(Number.isFinite(n) && n > 0))
      ) {
        return "Issue numbers must be valid positive numbers.";
      }
      const nums = value.split(",").map((n) => Number(n.trim()));
      if (new Set(nums).size !== nums.length) return "Duplicate issue numbers not allowed!";
      if (!/^[\d,\s]+$/.test(value)) return "Invalid format, expected: 123,345";
      return true;
    },
  });

  const breaking = await inquirer.confirm({ message: "Is this breaking change?", default: false });

  function formatMessage(msg) {
    msg = msg.trim();
    if (breaking) msg = `⚠️ ${msg}`;
    return msg;
  }

  const logEntry = {
    issue: issueNumbers
      .split(",")
      .filter((n) => n.length)
      .map((n) => parseInt(n))
      .sort((a, b) => a - b) // lowest to highest
      .join(","),
    type,
    message: formatMessage(message),
  };

  fs.writeFileSync(path.join(SOURCE_DIR, fileName + ".json"), JSON.stringify(logEntry, null, 2) + "\n");
  console.log(`💾 Wrote ${fileName}.json`);
}

if (import.meta.main) {
  yargs(hideBin(process.argv))
    .demandCommand(1, 1, "You must specify a valid command")
    .strict()
    .command({
      command: "init",
      describe: "Initialize changelog structure",
      handler: async (argv) => {
        await initLogs();
      },
    })
    .command({
      command: "add",
      describe: "Add changelog entry.",
      handler: async (argv) => {
        try {
          await addEntry();
        }
        catch (error) {
          if (error.name === "ExitPromptError") {
            console.log("Cancelled!");
          }
          else {
            throw error;
          }
        }
      },
    })
    .command({
      command: "test",
      describe: "Test compile changelogs.",
      handler: async () => {
        releaseLog("test", false);
      },
    })
    .help()
    .parse();
}
