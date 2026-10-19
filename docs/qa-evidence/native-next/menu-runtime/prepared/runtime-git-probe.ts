import fs from "node:fs";
import path from "node:path";
import {
  assertFixtureRuntime,
  createFixtureGitEnvironment,
  fixturePath,
  seedFixtureRepository,
  runFixtureGit,
  observeFixtureGit,
  admitFixtureWorkspaces,
} from "../../../../../packages/desktop/e2e/browser-fixture-git.mjs";
import type { RuntimeContext } from "./runtime-types.ts";

/** Accept only a boundary rejection, never an unrelated setup or process error. */
function requireBoundaryRejection(operation: () => unknown): string {
  try {
    operation();
  } catch (error) {
    if (error instanceof Error && /escapes|physical runtime/.test(error.message)) {
      return error.message;
    }
    throw error;
  }
  throw new Error("Unsafe fixture path was not rejected");
}

/** Exercise the actual fixture Git helper without launching any daemon or display.
 * The existing lifecycle probe has already published its child birth and live
 * loopback port. Transport denial must occur before that listener is contacted.
 * Every created file stays in the measured physical runtime and is removed by
 * the existing awaited owner finalizer, including on a failed predicate.
 */
export async function verifyGitContainment(context: RuntimeContext) {
  const { resources, receipt, persist, control } = context;
  const root = resources.runtimeRoot;
  assertFixtureRuntime(root);
  const repository = path.join(root, "git-workspace");
  const nonGit = path.join(root, "non-git-workspace");
  fs.mkdirSync(repository);
  fs.mkdirSync(nonGit);
  const hostileConfig = path.join(root, "hostile.gitconfig");
  fs.writeFileSync(hostileConfig, "[fixture]\n hostile = inherited\n");
  const hostile: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_DIR: path.join(repository, ".git"),
    GIT_COMMON_DIR: path.join(repository, ".git"),
    GIT_WORK_TREE: repository,
    GIT_OBJECT_DIRECTORY: path.join(repository, ".git/objects"),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: "/not-an-admitted-object-directory",
    GIT_INDEX_FILE: path.join(root, "hostile-index"),
    GIT_CONFIG_GLOBAL: hostileConfig,
    GIT_CONFIG_SYSTEM: hostileConfig,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "fixture.hostile",
    GIT_CONFIG_VALUE_0: "injected",
    GIT_ALLOW_PROTOCOL: "http:https:ssh:file",
    GIT_CEILING_DIRECTORIES: "/",
  };
  const env = createFixtureGitEnvironment(hostile, root);
  const admittedKeys = new Set([
    "GIT_CEILING_DIRECTORIES",
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_SYSTEM",
    "GIT_CONFIG_NOSYSTEM",
    "GIT_ALLOW_PROTOCOL",
    "GIT_TERMINAL_PROMPT",
  ]);
  if (Object.keys(env).some((key) => key.startsWith("GIT_") && !admittedKeys.has(key))) {
    throw new Error("Inherited Git configuration survived sanitization");
  }
  if (
    env.GIT_ALLOW_PROTOCOL !== "" ||
    env.GIT_CEILING_DIRECTORIES !== root ||
    env.GIT_CONFIG_GLOBAL !== "/dev/null" ||
    env.GIT_CONFIG_SYSTEM !== "/dev/null" ||
    env.GIT_CONFIG_NOSYSTEM !== "1"
  ) {
    throw new Error("Git boundary environment was not applied");
  }
  seedFixtureRepository(root, repository, hostile);
  const commit = runFixtureGit(root, repository, hostile, ["log", "-1", "--format=%s"]);
  if (commit !== "Seed isolated repository fixture") throw new Error("Real fixture commit missing");
  runFixtureGit(root, repository, hostile, ["status", "--porcelain"]);
  const inherited = observeFixtureGit(root, repository, hostile, [
    "config",
    "--get",
    "fixture.hostile",
  ]);
  if (inherited.status !== 1 || inherited.stdout !== "" || inherited.stderr !== "") {
    throw new Error("Inherited Git configuration was read");
  }
  const worktree = path.join(root, "linked-worktree");
  runFixtureGit(root, repository, hostile, ["worktree", "add", "--detach", worktree]);
  const alias = path.join(root, "non-git-alias");
  fs.symlinkSync(nonGit, alias, "dir");
  const admitted = admitFixtureWorkspaces(
    root,
    [
      { cwd: repository, kind: "git" },
      { cwd: worktree, kind: "git" },
      { cwd: nonGit, kind: "non_git" },
      { cwd: alias, kind: "non_git" },
    ],
    hostile,
  );
  const physicalAliasRejected = requireBoundaryRejection(() =>
    createFixtureGitEnvironment(hostile, alias),
  );
  const escaping = path.join(root, "outside-alias");
  fs.symlinkSync("/", escaping, "dir");
  const escapeRejected = requireBoundaryRejection(() => fixturePath(root, escaping));
  const alternates = path.join(repository, ".git/objects/info/alternates");
  fs.writeFileSync(alternates, "/\n");
  let alternateRejected: string;
  try {
    alternateRejected = requireBoundaryRejection(() =>
      runFixtureGit(root, repository, hostile, ["status", "--porcelain"]),
    );
  } finally {
    fs.unlinkSync(alternates);
  }
  const unsafeWorktree = path.join(root, "unsafe-worktree");
  fs.mkdirSync(unsafeWorktree);
  fs.writeFileSync(path.join(unsafeWorktree, ".git"), "gitdir: /\n");
  const worktreeEscapeRejected = requireBoundaryRejection(() =>
    runFixtureGit(root, unsafeWorktree, hostile, ["rev-parse", "--git-dir"]),
  );
  const checks = {
    physicalRuntime: true,
    hostileEnvironmentRemoved: true,
    globalSystemConfigurationUnread: true,
    actualFixtureCommit: commit,
    localStatusSucceeded: true,
    admitted,
    physicalAliasRejected,
    escapeRejected,
    alternateRejected,
    worktreeEscapeRejected,
  };
  receipt.gitContainment = checks;
  persist("git-local-fixtures-admitted");
  control.throwIfStopped();

  const port = receipt.createdPorts?.find(([name]) => name === "diagnosticPort")?.[1];
  const server = resources.diagnosticServer;
  if (typeof port !== "number" || !server) throw new Error("Owned transport listener unavailable");
  // Settle the earlier baseline connect before measuring this distinct attempt.
  await new Promise<void>((resolve) => setImmediate(resolve));
  let connections = 0;
  const connection = () => {
    connections++;
  };
  server.on("connection", connection);
  try {
    runFixtureGit(root, repository, hostile, ["config", "protocol.http.allow", "always"]);
    persist("git-transport-attempt-starting");
    const rejected = observeFixtureGit(root, repository, hostile, [
      "fetch",
      `http://127.0.0.1:${port}/denied`,
    ]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    control.throwIfStopped();
    if (
      rejected.status !== 128 ||
      !rejected.stderr.includes("transport 'http' not allowed") ||
      connections !== 0
    ) {
      throw new Error("Git transport reached the listener or was not explicitly denied");
    }
    return {
      ...checks,
      transport: {
        status: rejected.status,
        error: rejected.stderr,
        listenerConnections: connections,
        port,
      },
    };
  } finally {
    server.removeListener("connection", connection);
  }
}
