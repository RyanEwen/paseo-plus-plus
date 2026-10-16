import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/** Resolve an existing fixture path, rejecting symlinks that escape its real root. */
export function fixturePath(root, candidate) {
  const realRoot = fs.realpathSync(root);
  const resolved = fs.realpathSync(candidate);
  const relative = path.relative(realRoot, resolved);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("Git fixture path escapes its physical runtime");
  }
  return resolved;
}

/** Admit a physical temporary root before any Git command can discover a parent. */
export function assertFixtureRuntime(root) {
  const resolved = fs.realpathSync(root);
  if (resolved !== path.resolve(root) || fs.lstatSync(root).isSymbolicLink()) {
    throw new Error("Git fixture requires a physical runtime, not a short-path alias");
  }
  for (let parent = resolved; ; parent = path.dirname(parent)) {
    if (fs.existsSync(path.join(parent, ".git"))) {
      throw new Error("Git fixture runtime has a repository ancestor");
    }
    if (parent === path.dirname(parent)) break;
  }
  return resolved;
}

/** Preserve non-Git environment entries; admit no inherited Git path or config.
 * Local Git operations remain real. Every transport is denied, including the
 * inert origin URL used by UI tests. This is not an arbitrary-command sandbox.
 */
export function createFixtureGitEnvironment(environment, root) {
  const ceiling = assertFixtureRuntime(root);
  const clean = Object.fromEntries(
    Object.entries(environment).filter(([key]) => !key.startsWith("GIT_")),
  );
  return {
    ...clean,
    GIT_CEILING_DIRECTORIES: ceiling,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "",
    GIT_TERMINAL_PROMPT: "0",
  };
}

/** Check Git's on-disk indirections before letting even rev-parse read metadata. */
function admitMetadata(root, directory, visited = new Set()) {
  const metadata = fixturePath(root, directory);
  if (visited.has(metadata)) return;
  visited.add(metadata);
  if (!fs.statSync(metadata).isDirectory()) throw new Error("Git metadata is not a directory");
  const common = path.join(metadata, "commondir");
  if (fs.existsSync(common)) {
    fixturePath(root, common);
    admitMetadata(root, path.resolve(metadata, fs.readFileSync(common, "utf8").trim()), visited);
  }
  const backlink = path.join(metadata, "gitdir");
  if (fs.existsSync(backlink)) {
    fixturePath(root, backlink);
    fixturePath(root, path.resolve(metadata, fs.readFileSync(backlink, "utf8").trim()));
  }
  const objects = path.join(metadata, "objects");
  if (fs.existsSync(objects)) fixturePath(root, objects);
  const alternates = path.join(objects, "info/alternates");
  if (fs.existsSync(alternates)) {
    fixturePath(root, alternates);
    for (const alternate of fs.readFileSync(alternates, "utf8").split("\n").filter(Boolean)) {
      fixturePath(root, path.resolve(objects, alternate));
    }
  }
  const worktrees = path.join(metadata, "worktrees");
  if (fs.existsSync(worktrees)) {
    fixturePath(root, worktrees);
    for (const entry of fs.readdirSync(worktrees))
      admitMetadata(root, path.join(worktrees, entry), visited);
  }
}

/** Discover metadata only within the fixture ceiling, without invoking Git first. */
function admitCwdMetadata(root, cwd) {
  const ceiling = fs.realpathSync(root);
  for (let directory = cwd; ; directory = path.dirname(directory)) {
    const dotGit = path.join(directory, ".git");
    if (fs.existsSync(dotGit)) {
      fixturePath(root, dotGit);
      if (fs.statSync(dotGit).isDirectory()) admitMetadata(root, dotGit);
      else {
        const match = /^gitdir: (.+)\n?$/.exec(fs.readFileSync(dotGit, "utf8"));
        if (!match) throw new Error("Malformed fixture worktree link");
        admitMetadata(root, path.resolve(directory, match[1]));
      }
      return;
    }
    if (directory === ceiling) return;
    if (directory === path.dirname(directory)) throw new Error("Fixture ceiling was not reached");
  }
}

/** Run one bounded local Git command only after physical cwd and environment checks.
 * Return nonzero results to callers that deliberately test discovery/transport
 * rejection. Spawning and timeout errors are always failures, not rejections.
 */
export function observeFixtureGit(root, cwd, environment, args) {
  const directory = fixturePath(root, cwd);
  const env = createFixtureGitEnvironment(environment, root);
  admitCwdMetadata(root, directory);
  const result = spawnSync("git", args, {
    cwd: directory,
    env: { ...env, LC_ALL: "C" },
    encoding: "utf8",
    timeout: 2000,
    maxBuffer: 64 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw result.error;
  if (result.signal || result.status === null) throw new Error("Git fixture command did not exit");
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

/** Require success without emitting environment values or credential-bearing URLs. */
export function runFixtureGit(root, cwd, environment, args) {
  const result = observeFixtureGit(root, cwd, environment, args);
  if (result.status !== 0) {
    throw new Error(`Local fixture Git command failed: ${args[0]} (${result.status})`);
  }
  return result.stdout;
}

/** Seed the same real local commit and inert UI origin used by the native journey. */
export function seedFixtureRepository(root, cwd, environment) {
  runFixtureGit(root, cwd, environment, ["init", "--initial-branch=main"]);
  runFixtureGit(root, cwd, environment, [
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgSign=false",
    "-c",
    `core.hooksPath=${path.join(cwd, ".git", "fixture-hooks")}`,
    "commit",
    "--allow-empty",
    "-m",
    "Seed isolated repository fixture",
  ]);
  runFixtureGit(root, cwd, environment, [
    "remote",
    "add",
    "origin",
    "https://github.com/acme/workspace-links.git",
  ]);
}

/** Verify actual local repository ownership and every non-Git nested directory.
 * Common dirs, worktree backlinks and object alternates must stay inside the
 * admitted runtime. No command below runs against the source repository.
 */
export function admitFixtureWorkspaces(root, workspaces, environment) {
  return workspaces.map(({ cwd, kind }) => {
    const directory = fixturePath(root, cwd);
    const nested = path.join(directory, "fixture-discovery-check");
    fs.mkdirSync(nested, { recursive: true });
    if (kind === "non_git") {
      for (const candidate of [directory, nested]) {
        const result = observeFixtureGit(root, candidate, environment, ["rev-parse", "--git-dir"]);
        if (result.status !== 128 || !result.stderr.includes("not a git repository")) {
          throw new Error("Non-Git fixture unexpectedly discovered a repository");
        }
      }
      return { cwd: directory, kind, nestedDiscoveryRejected: true };
    }
    if (kind !== "git") throw new Error("Unknown Git fixture workspace kind");
    const top = runFixtureGit(root, directory, environment, ["rev-parse", "--show-toplevel"]);
    if (fs.realpathSync(top) !== directory)
      throw new Error("Git fixture resolved a parent repository");
    const gitDir = fixturePath(
      root,
      runFixtureGit(root, directory, environment, ["rev-parse", "--absolute-git-dir"]),
    );
    const commonDir = fixturePath(
      root,
      path.resolve(
        directory,
        runFixtureGit(root, directory, environment, ["rev-parse", "--git-common-dir"]),
      ),
    );
    for (const metadata of [gitDir, commonDir]) {
      for (const file of ["commondir", "gitdir"]) {
        const link = path.join(metadata, file);
        if (fs.existsSync(link))
          fixturePath(root, path.resolve(metadata, fs.readFileSync(link, "utf8").trim()));
      }
      const objects = path.join(metadata, "objects");
      const alternates = path.join(objects, "info/alternates");
      if (fs.existsSync(alternates)) {
        for (const alternate of fs.readFileSync(alternates, "utf8").split("\n").filter(Boolean)) {
          fixturePath(root, path.resolve(objects, alternate));
        }
      }
    }
    const worktrees = runFixtureGit(root, directory, environment, [
      "worktree",
      "list",
      "--porcelain",
    ]);
    for (const line of worktrees.split("\n")) {
      if (line.startsWith("worktree ")) fixturePath(root, line.slice(9));
    }
    return { cwd: directory, kind, top, gitDir, commonDir, worktreesContained: true };
  });
}
