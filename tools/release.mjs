import { execFileSync } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { simpleGit } from "simple-git";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";

export const SYSTEM_MANIFEST = "public/system.json";
export const CHANGELOG_FILE = "CHANGELOG.md";
export const UPSTREAM_CHANGELOG_DIR = "changelogs/unreleased";
export const NEXT_CHANGELOG_DIR = "changelogs/pf1-next-unreleased";
export const NEXT_FRAGMENT_PREFIX = "pf1-next_";
export const DEFAULT_PREID = "alpha";
export const PLACEHOLDER_REPO_URL = "https://github.com/OWNER/pf1e-next";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

const LOG_TYPES = new Set([
  "Bug Fixes",
  "Changelog",
  "Compendium",
  "Localization",
  "API",
  "Known Issues",
]);

const DEV_DIST_MARKERS = [
  "PF1 - Development Mode",
  "./test/unit-tests.mjs",
  "unit-tests.mjs",
];

/**
 * Formats JSON data with two-space indentation and a trailing newline.
 *
 * @param {unknown} data
 * @returns {string}
 */
export function formatJson(data) {
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * Parses a strict SemVer 2.0.0 string into numeric and prerelease components.
 *
 * @param {string} version
 * @returns {{ major: number; minor: number; patch: number; prerelease: string[]; build: string | null }}
 */
export function parseSemver(version) {
  if (typeof version !== "string") {
    throw new Error(`Invalid version: expected string, got ${typeof version}`);
  }
  const match = SEMVER_RE.exec(version.trim());
  if (!match) {
    throw new Error(`Invalid semver version: "${version}"`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
    build: match[5] ?? null,
  };
}

/**
 * Increments a SemVer string for `prerelease`, `patch`, `minor`, or `major`.
 *
 * Rules:
 * - `prerelease`: increments trailing numeric prerelease token (or appends `.1`),
 *   switches prerelease channel if `options.preid` differs, or bumps patch and
 *   starts `-<preid>.1` when given a stable version.
 * - `patch`: promotes a prerelease version to its stable `X.Y.Z` release, or
 *   increments patch for stable versions.
 * - `minor`: increments minor, resets patch to `0`, and clears prerelease.
 * - `major`: increments major, resets minor and patch to `0`, and clears prerelease.
 *
 * @param {string} currentVersion
 * @param {"prerelease" | "patch" | "minor" | "major"} importance
 * @param {{ preid?: string }} [options]
 * @returns {string}
 */
export function bumpVersion(currentVersion, importance, options = {}) {
  const parsed = parseSemver(currentVersion);
  const { major, minor, patch, prerelease } = parsed;
  const hasExplicitPreid = typeof options.preid === "string" && options.preid.length > 0;
  const preid = hasExplicitPreid ? options.preid : DEFAULT_PREID;

  switch (importance) {
    case "prerelease": {
      if (hasExplicitPreid && !/^[0-9A-Za-z-]+$/.test(preid)) {
        throw new Error(`Invalid prerelease identifier: "${preid}"`);
      }
      if (prerelease.length === 0) {
        return `${major}.${minor}.${patch + 1}-${preid}.1`;
      }
      if (hasExplicitPreid && prerelease[0] !== preid) {
        return `${major}.${minor}.${patch}-${preid}.1`;
      }
      const nextPre = [...prerelease];
      const last = nextPre.at(-1);
      if (/^\d+$/.test(last)) {
        nextPre[nextPre.length - 1] = String(Number(last) + 1);
      }
      else {
        nextPre.push("1");
      }
      return `${major}.${minor}.${patch}-${nextPre.join(".")}`;
    }
    case "patch":
      if (prerelease.length > 0) {
        return `${major}.${minor}.${patch}`;
      }
      return `${major}.${minor}.${patch + 1}`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "major":
      return `${major + 1}.0.0`;
    default:
      throw new Error(`Unsupported release bump type: "${importance}"`);
  }
}

/**
 * Normalizes a repository URL by stripping trailing slashes and `.git`.
 *
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeRepoUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new Error("Repository URL must be a non-empty string.");
  }
  const normalized = rawUrl.trim().replace(/\/+$/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+\/[^/\s]+/i.test(normalized)) {
    throw new Error(`Invalid repository URL: "${rawUrl}"`);
  }
  return normalized;
}

/**
 * Resolves the target repository URL from explicit CLI flag or environment variables.
 *
 * @param {string} [explicitRepoUrl]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | null}
 */
export function resolveRepoUrl(explicitRepoUrl, env = process.env) {
  if (explicitRepoUrl) {
    return normalizeRepoUrl(explicitRepoUrl);
  }
  if (env.PF1_NEXT_REPO_URL) {
    return normalizeRepoUrl(env.PF1_NEXT_REPO_URL);
  }
  if (env.GITHUB_REPOSITORY) {
    const serverUrl = (env.GITHUB_SERVER_URL || "https://github.com").replace(/\/+$/, "");
    return normalizeRepoUrl(`${serverUrl}/${env.GITHUB_REPOSITORY}`);
  }
  return null;
}

/**
 * Returns a cloned manifest with stamped version, URL, manifest, download, bugs, and changelog links.
 *
 * @param {Record<string, any>} manifest
 * @param {{ version?: string; repoUrl?: string; tag?: string; branch?: string; env?: Record<string, string | undefined> }} [options]
 * @returns {Record<string, any>}
 */
export function stampManifestUrls(manifest, options = {}) {
  const next = structuredClone(manifest);
  const version = options.version ?? next.version;
  parseSemver(version);

  const tag = options.tag ?? `v${version}`;
  const branch = options.branch ?? "main";
  const resolvedRepo = resolveRepoUrl(options.repoUrl, options.env) ?? (next.url ? normalizeRepoUrl(next.url) : PLACEHOLDER_REPO_URL);
  const zipName = `${next.id || "pf1-next"}-${version}.zip`;

  next.version = version;
  next.url = resolvedRepo;
  next.manifest = `${resolvedRepo}/releases/latest/download/system.json`;
  next.download = `${resolvedRepo}/releases/download/${tag}/${zipName}`;
  next.bugs = `${resolvedRepo}/issues`;
  next.changelog = `${resolvedRepo}/blob/${branch}/CHANGELOG.md`;
  return next;
}

/**
 * Determines whether a changelog fragment belongs to `pf1-next` rather than upstream `pf1`.
 *
 * Upstream `changelogs/unreleased/` holds 548 legacy `pf1` fragments that must never be
 * swallowed into or deleted by a `pf1-next` release.
 *
 * @param {string} fileName
 * @param {Record<string, any>} content
 * @param {{ fromNextDir?: boolean }} [options]
 * @returns {boolean}
 */
export function isPf1NextFragment(fileName, content, options = {}) {
  if (options.fromNextDir) {
    return true;
  }
  if (content && typeof content === "object" && content.system === "pf1-next") {
    return true;
  }
  return typeof fileName === "string" && fileName.startsWith(NEXT_FRAGMENT_PREFIX);
}

/**
 * Validates a `pf1-next` changelog fragment object.
 *
 * @param {Record<string, any>} content
 */
function validateFragment(content) {
  if (!content || typeof content !== "object") {
    throw new Error("Fragment must be a JSON object.");
  }
  if (!content.message) {
    throw new Error('Missing "message" key.');
  }
  if (!content.type) {
    throw new Error('Missing "type" key.');
  }
  if (!LOG_TYPES.has(content.type)) {
    throw new Error(`Unknown changelog type: "${content.type}"`);
  }
}

/**
 * Collects `pf1-next` changelog fragments while ignoring legacy upstream `pf1` fragments.
 *
 * @param {{ upstreamDir?: string; nextDir?: string }} [options]
 * @returns {Promise<{ fragments: Array<{ filePath: string; fileName: string; content: Record<string, any> }>; skippedUpstreamCount: number }>}
 */
export async function collectNextChangelogFragments(options = {}) {
  const upstreamDir = options.upstreamDir ?? UPSTREAM_CHANGELOG_DIR;
  const nextDir = options.nextDir ?? NEXT_CHANGELOG_DIR;

  const fragments = [];
  const errors = [];
  let skippedUpstreamCount = 0;

  if (fsSync.existsSync(nextDir)) {
    const entries = (await fs.readdir(nextDir)).filter((f) => f.endsWith(".json")).sort((a, b) => a.localeCompare(b));
    for (const fileName of entries) {
      const filePath = path.join(nextDir, fileName);
      const raw = await fs.readFile(filePath, "utf8");
      const content = JSON.parse(raw);
      try {
        validateFragment(content);
        fragments.push({ filePath, fileName, content });
      }
      catch (err) {
        errors.push(`${filePath}: ${err.message}`);
      }
    }
  }

  if (fsSync.existsSync(upstreamDir)) {
    const entries = (await fs.readdir(upstreamDir)).filter((f) => f.endsWith(".json")).sort((a, b) => a.localeCompare(b));
    for (const fileName of entries) {
      const filePath = path.join(upstreamDir, fileName);
      let isNext = fileName.startsWith(NEXT_FRAGMENT_PREFIX);
      let content;
      if (isNext) {
        content = JSON.parse(await fs.readFile(filePath, "utf8"));
      }
      else {
        const raw = await fs.readFile(filePath, "utf8");
        try {
          content = JSON.parse(raw);
          isNext = isPf1NextFragment(fileName, content, { fromNextDir: false });
        }
        catch {
          skippedUpstreamCount += 1;
          continue;
        }
      }

      if (!isNext) {
        skippedUpstreamCount += 1;
        continue;
      }

      try {
        validateFragment(content);
        fragments.push({ filePath, fileName, content });
      }
      catch (err) {
        errors.push(`${filePath}: ${err.message}`);
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid pf1-next changelog fragment(s):\n - ${errors.join("\n - ")}`);
  }

  return { fragments, skippedUpstreamCount };
}

/**
 * Formats a `CHANGELOG.md` section for `pf1-next` fragments only.
 *
 * @param {string} version
 * @param {Array<{ content: Record<string, any> }>} fragments
 * @param {{ date?: string; repoUrl?: string | null }} [options]
 * @returns {string}
 */
export function formatChangelogSection(version, fragments, options = {}) {
  const today = new Date();
  const date = options.date ?? `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}-${String(today.getUTCDate()).padStart(2, "0")}`;

  if (fragments.length === 0) {
    return `## ${version} - ${date}\n\n### Changelog\n\n- PF1e-Next release ${version}.\n`;
  }

  const repoUrl = options.repoUrl ?? null;

  const grouped = {};
  for (const { content } of fragments) {
    grouped[content.type] ??= [];
    grouped[content.type].push(content);
  }

  const lines = [`## ${version} - ${date}`];
  for (const logType of LOG_TYPES) {
    const entries = grouped[logType];
    if (!entries?.length) continue;
    lines.push("", `### ${logType}`, "");
    for (const entry of entries) {
      if (typeof entry.issue === "string" && entry.issue.trim().length > 0) {
        const links = entry.issue
          .split(",")
          .map((n) => n.trim())
          .filter(Boolean)
          .map((n) => (repoUrl ? `[#${n}](${repoUrl}/issues/${n})` : `#${n}`))
          .join(", ");
        lines.push(`- ${entry.message} (${links})`);
      }
      else {
        lines.push(`- ${entry.message}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Updates `CHANGELOG.md` using only `pf1-next` fragments and leaves legacy upstream fragments intact.
 *
 * @param {string} newVersion
 * @param {{ changelogFile?: string; upstreamDir?: string; nextDir?: string; repoUrl?: string | null; consume?: boolean }} [options]
 * @returns {Promise<{ section: string; consumedFiles: string[]; skippedUpstreamCount: number }>}
 */
export async function updateNextChangelog(newVersion, options = {}) {
  const changelogFile = options.changelogFile ?? CHANGELOG_FILE;
  const consume = options.consume ?? true;
  const { fragments, skippedUpstreamCount } = await collectNextChangelogFragments({
    upstreamDir: options.upstreamDir,
    nextDir: options.nextDir,
  });

  const section = formatChangelogSection(newVersion, fragments, { repoUrl: options.repoUrl ?? null });

  let prefix = "# Changelog\n\n";
  let rest = "";
  if (fsSync.existsSync(changelogFile)) {
    const existing = await fs.readFile(changelogFile, "utf8");
    const firstHeader = existing.search(/^## /m);
    if (firstHeader >= 0) {
      prefix = existing.slice(0, firstHeader);
      rest = existing.slice(firstHeader);
    }
    else {
      prefix = existing.endsWith("\n") ? `${existing}\n` : `${existing}\n\n`;
    }
  }

  await fs.writeFile(changelogFile, `${prefix}${section}\n${rest}`);

  const consumedFiles = [];
  if (consume) {
    for (const fragment of fragments) {
      await fs.unlink(fragment.filePath);
      consumedFiles.push(fragment.filePath);
    }
  }

  return { section, consumedFiles, skippedUpstreamCount };
}

/**
 * Verifies that `distDir` contains a production `npm run build:ci` output and not a dev build.
 *
 * @param {string} [distDir]
 * @param {string} [expectedVersion]
 * @returns {Promise<{ distDir: string; manifest: Record<string, any> }>}
 */
export async function assertProductionDist(distDir = "dist", expectedVersion) {
  const manifestPath = path.join(distDir, "system.json");
  if (!fsSync.existsSync(manifestPath)) {
    throw new Error(`Missing ${manifestPath}. Run "npm run build:ci" first.`);
  }
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  if (manifest.id !== "pf1-next") {
    throw new Error(`Expected dist/system.json id "pf1-next", got "${manifest.id}".`);
  }
  parseSemver(manifest.version);
  if (expectedVersion && manifest.version !== expectedVersion) {
    throw new Error(
      `dist/system.json version "${manifest.version}" does not match expected version "${expectedVersion}". Run "npm run build:ci" after bumping.`,
    );
  }

  const entryPath = path.join(distDir, "pf1.mjs");
  if (!fsSync.existsSync(entryPath)) {
    throw new Error(`Missing ${entryPath}. Run "npm run build:ci" first.`);
  }
  const entrySource = await fs.readFile(entryPath, "utf8");
  if (entrySource.trim().length === 0) {
    throw new Error(`${entryPath} is empty. Run "npm run build:ci" first.`);
  }
  for (const marker of DEV_DIST_MARKERS) {
    if (entrySource.includes(marker)) {
      throw new Error(
        `Refusing to package dev build: ${entryPath} contains dev marker "${marker}". Run "npm run build:ci" instead of "npm run build".`,
      );
    }
  }

  for (const required of ["packs", "next-overrides/manifest.json", "CREDITS.md", "LICENSE.txt", "OGL.txt"]) {
    const reqPath = path.join(distDir, required);
    if (!fsSync.existsSync(reqPath)) {
      throw new Error(`Missing required release artifact "${reqPath}". Run "npm run build:ci" first.`);
    }
  }

  return { distDir, manifest };
}

/**
 * Packages a verified production `dist/` directory into `release/pf1-next-<version>.zip`
 * and `release/system.json` with stamped manifest URLs.
 *
 * @param {{ distDir?: string; outDir?: string; version?: string; repoUrl?: string; tag?: string; branch?: string; env?: Record<string, string | undefined> }} [options]
 * @returns {Promise<{ version: string; tag: string; zipPath: string; manifestPath: string; manifest: Record<string, any> }>}
 */
export async function packageRelease(options = {}) {
  const distDir = path.resolve(options.distDir ?? "dist");
  const outDir = path.resolve(options.outDir ?? "release");
  const { manifest: distManifest } = await assertProductionDist(distDir, options.version);

  const version = options.version ?? distManifest.version;
  const tag = options.tag ?? `v${version}`;
  const stampedManifest = stampManifestUrls(distManifest, {
    version,
    repoUrl: options.repoUrl,
    tag,
    branch: options.branch,
    env: options.env,
  });

  await fs.mkdir(outDir, { recursive: true });
  const zipName = `${stampedManifest.id}-${version}.zip`;
  const zipPath = path.join(outDir, zipName);
  const manifestPath = path.join(outDir, "system.json");

  if (fsSync.existsSync(zipPath)) {
    await fs.unlink(zipPath);
  }

  const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), "pf1-next-release-"));
  try {
    await fs.cp(distDir, stagingDir, { recursive: true });
    await fs.writeFile(path.join(stagingDir, "system.json"), formatJson(stampedManifest));
    const stagingEntries = (await fs.readdir(stagingDir)).sort((a, b) => a.localeCompare(b));
    if (stagingEntries.length === 0) {
      throw new Error(`Staging directory "${stagingDir}" is empty; refusing to create empty archive.`);
    }
    execFileSync("zip", ["-r", "-q", zipPath, ...stagingEntries], { cwd: stagingDir, stdio: "inherit" });
  }
  finally {
    await fs.rm(stagingDir, { recursive: true, force: true });
  }

  await fs.writeFile(manifestPath, formatJson(stampedManifest));
  return { version, tag, zipPath, manifestPath, manifest: stampedManifest };
}

/**
 * Reads `public/system.json` from disk.
 *
 * @param {string} [manifestPath]
 * @returns {Promise<Record<string, any>>}
 */
async function readManifest(manifestPath = SYSTEM_MANIFEST) {
  return JSON.parse(await fs.readFile(manifestPath, "utf8"));
}

/**
 * Bumps `public/system.json` version, updates `CHANGELOG.md` safely, and optionally commits/tags.
 *
 * @param {"prerelease" | "patch" | "minor" | "major"} importance
 * @param {{ preid?: string; repoUrl?: string; git?: boolean }} [options]
 * @returns {Promise<string>}
 */
async function runBump(importance, options = {}) {
  const manifest = await readManifest();
  const newVersion = bumpVersion(manifest.version, importance, { preid: options.preid });
  const repoUrl = resolveRepoUrl(options.repoUrl);

  const { consumedFiles, skippedUpstreamCount } = await updateNextChangelog(newVersion, { repoUrl });
  const updatedManifest = stampManifestUrls(manifest, {
    version: newVersion,
    repoUrl: repoUrl ?? undefined,
    tag: `v${newVersion}`,
  });

  await fs.writeFile(SYSTEM_MANIFEST, formatJson(updatedManifest));
  console.log(`Updated ${SYSTEM_MANIFEST} to ${newVersion}`);
  console.log(
    `Updated ${CHANGELOG_FILE} using ${consumedFiles.length} pf1-next fragment(s) (ignored ${skippedUpstreamCount} legacy upstream fragment(s)).`,
  );

  if (options.git !== false) {
    const repo = simpleGit();
    const filesToCommit = [SYSTEM_MANIFEST, CHANGELOG_FILE, ...consumedFiles];
    console.log(`Committing release v${newVersion}`);
    await repo.commit(`Release v${newVersion}`, filesToCommit);
    console.log(`Creating annotated tag v${newVersion}`);
    await repo.addAnnotatedTag(`v${newVersion}`, `Release v${newVersion}`);
    console.log(`Release v${newVersion} tagged. Push with: git push --follow-tags`);
  }

  return newVersion;
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  await yargs(hideBin(process.argv))
    .scriptName("release")
    .version(false)
    .demandCommand(1, 1)
    .strict()
    .command(
      "prerelease",
      "Bump version to next prerelease (e.g. 0.1.0-alpha.1 -> 0.1.0-alpha.2)",
      (cmd) => cmd
        .option("preid", { type: "string", describe: "Prerelease identifier (default: alpha)" })
        .option("repo-url", { type: "string", describe: "GitHub repository URL override" })
        .option("git", { type: "boolean", default: true, describe: "Commit and tag the release" }),
      async (argv) => {
        await runBump("prerelease", { preid: argv.preid, repoUrl: argv.repoUrl, git: argv.git });
      },
    )
    .command(
      "patch",
      "Promote prerelease to stable or bump patch version",
      (cmd) => cmd
        .option("repo-url", { type: "string", describe: "GitHub repository URL override" })
        .option("git", { type: "boolean", default: true, describe: "Commit and tag the release" }),
      async (argv) => {
        await runBump("patch", { repoUrl: argv.repoUrl, git: argv.git });
      },
    )
    .command(
      "minor",
      "Bump version to next minor",
      (cmd) => cmd
        .option("repo-url", { type: "string", describe: "GitHub repository URL override" })
        .option("git", { type: "boolean", default: true, describe: "Commit and tag the release" }),
      async (argv) => {
        await runBump("minor", { repoUrl: argv.repoUrl, git: argv.git });
      },
    )
    .command(
      "major",
      "Bump version to next major",
      (cmd) => cmd
        .option("repo-url", { type: "string", describe: "GitHub repository URL override" })
        .option("git", { type: "boolean", default: true, describe: "Commit and tag the release" }),
      async (argv) => {
        await runBump("major", { repoUrl: argv.repoUrl, git: argv.git });
      },
    )
    .command(
      "stamp",
      "Stamp repository URLs and optional version/tag into public/system.json",
      (cmd) => cmd
        .option("repo-url", { type: "string", describe: "GitHub repository URL (or PF1_NEXT_REPO_URL env)" })
        .option("version", { type: "string", describe: "Version override" })
        .option("tag", { type: "string", describe: "Release tag override (default: v<version>)" })
        .option("branch", { type: "string", default: "main", describe: "Branch name for changelog link" })
        .option("write", { type: "boolean", default: false, describe: "Write stamped manifest to public/system.json" }),
      async (argv) => {
        const manifest = await readManifest();
        const stamped = stampManifestUrls(manifest, {
          repoUrl: argv.repoUrl,
          version: argv.version,
          tag: argv.tag,
          branch: argv.branch,
        });
        if (argv.write) {
          await fs.writeFile(SYSTEM_MANIFEST, formatJson(stamped));
          console.log(`Stamped ${SYSTEM_MANIFEST} for ${stamped.url} (${stamped.version})`);
        }
        else {
          process.stdout.write(formatJson({
            version: stamped.version,
            url: stamped.url,
            manifest: stamped.manifest,
            download: stamped.download,
            bugs: stamped.bugs,
            changelog: stamped.changelog,
          }));
        }
      },
    )
    .command(
      ["package", "zip"],
      "Verify production dist/ and produce release/pf1-next-<version>.zip + release/system.json",
      (cmd) => cmd
        .option("dist", { type: "string", default: "dist", describe: "Built distribution directory" })
        .option("out", { type: "string", default: "release", describe: "Output directory for release artifacts" })
        .option("repo-url", { type: "string", describe: "GitHub repository URL (or PF1_NEXT_REPO_URL env)" })
        .option("version", { type: "string", describe: "Expected release version override" })
        .option("tag", { type: "string", describe: "Release tag override (default: v<version>)" })
        .option("branch", { type: "string", default: "main", describe: "Branch name for changelog link" }),
      async (argv) => {
        const result = await packageRelease({
          distDir: argv.dist,
          outDir: argv.out,
          repoUrl: argv.repoUrl,
          version: argv.version,
          tag: argv.tag,
          branch: argv.branch,
        });
        console.log(`Packaged ${result.zipPath}`);
        console.log(`Wrote ${result.manifestPath}`);
      },
    )
    .help()
    .parseAsync();
}
