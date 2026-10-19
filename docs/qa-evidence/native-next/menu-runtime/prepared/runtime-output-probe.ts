import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createPrivateOutputEnvironment,
  admitPrivateOutputEnvironment,
} from "./private-output-paths.cjs";
import type { RuntimeContext } from "./runtime-types.ts";

/** Require the intended admission rejection; unrelated IO/setup errors still fail.
 * No rejected path is used for a subsequent mkdir, write, server or process.
 */
function rejected(name: string, operation: () => unknown, expected: RegExp) {
  try {
    operation();
  } catch (error) {
    if (error instanceof Error && expected.test(error.message))
      return { name, error: error.message };
    throw error;
  }
  throw new Error(`Unsafe private output was admitted: ${name}`);
}

/** Exercise only new owned directories through the existing wrapper. This probe
 * never loads Metro/Expo/config, touches a shared cache, or treats historical JSON
 * as authority. Alias/inode/UID faults are fixture data, not foreign-host controls.
 */
export function verifyPrivateOutputs(context: RuntimeContext) {
  const { resources, receipt, persist, control } = context;
  const root = resources.runtimeRoot;
  const env = createPrivateOutputEnvironment(root, resources.runtimeDirectoryIdentity);
  const admitted = admitPrivateOutputEnvironment(env);
  const failures = [];
  const names = Object.keys(admitted.directories).filter((name) => name in env);
  assert.equal(names.length, 15);
  for (const name of names) {
    const missing = { ...env };
    delete missing[name];
    failures.push(
      rejected(
        `missing-${name}`,
        () => admitPrivateOutputEnvironment(missing),
        /Explicit canonical private output required/,
      ),
    );
    failures.push(
      rejected(
        `outside-${name}`,
        () => admitPrivateOutputEnvironment({ ...env, [name]: root + "-not-owned" }),
        /escapes its one physical root/,
      ),
    );
  }
  for (const name of ["CI", "EXPO_OFFLINE", "EXPO_NO_TYPESCRIPT_SETUP"]) {
    failures.push(
      rejected(
        `missing-recipe-${name}`,
        () => admitPrivateOutputEnvironment({ ...env, [name]: undefined }),
        /Private output recipe prerequisites changed/,
      ),
    );
  }
  failures.push(
    rejected(
      "root-is-not-child",
      () => admitPrivateOutputEnvironment({ ...env, TMPDIR: root }),
      /escapes its one physical root/,
    ),
  );
  failures.push(
    rejected(
      "noncanonical-child",
      () => admitPrivateOutputEnvironment({ ...env, TMPDIR: root + "/../not-owned" }),
      /Explicit canonical private output required/,
    ),
  );
  failures.push(
    rejected(
      "missing-root-metadata",
      () => admitPrivateOutputEnvironment({ ...env, PASEO_QA_PRIVATE_OUTPUT_IDENTITY: undefined }),
      /Wrapper private output identity required/,
    ),
  );
  const metadata = admitted.identity;
  for (const [name, changed] of Object.entries({
    ino: metadata.ino + 1,
    uid: metadata.uid + 1,
    mode: 0o755,
  })) {
    failures.push(
      rejected(
        `changed-${name}`,
        () =>
          admitPrivateOutputEnvironment({
            ...env,
            PASEO_QA_PRIVATE_OUTPUT_IDENTITY: JSON.stringify({ ...metadata, [name]: changed }),
          }),
        /Private output root identity changed/,
      ),
    );
  }
  failures.push(
    rejected(
      "unknown-metadata-version",
      () =>
        admitPrivateOutputEnvironment({
          ...env,
          PASEO_QA_PRIVATE_OUTPUT_IDENTITY: JSON.stringify({ ...metadata, version: 2 }),
        }),
      /Invalid private output identity/,
    ),
  );
  failures.push(
    rejected(
      "different-runtime-root",
      () =>
        admitPrivateOutputEnvironment({
          ...env,
          PASEO_DESKTOP_BROWSER_E2E_RUNTIME_ROOT: root + "-other",
        }),
      /Private runtime\/output roots differ/,
    ),
  );

  const alias = path.join(root, "output-root-alias");
  fs.symlinkSync(root, alias, "dir");
  failures.push(
    rejected(
      "root-alias",
      () => createPrivateOutputEnvironment(alias, resources.runtimeDirectoryIdentity),
      /physical with no alias/,
    ),
  );
  const childAlias = path.join(root, "output-child-alias");
  fs.symlinkSync("/", childAlias, "dir");
  failures.push(
    rejected(
      "child-alias",
      () =>
        admitPrivateOutputEnvironment({
          ...env,
          PASEO_METRO_CACHE_ROOT: path.join(childAlias, "cache"),
        }),
      /unowned directory or alias/,
    ),
  );
  const file = path.join(root, "output-parent-file");
  fs.writeFileSync(file, "owned fixture only\n");
  failures.push(
    rejected(
      "file-as-directory",
      () => admitPrivateOutputEnvironment({ ...env, TMPDIR: path.join(file, "tmp") }),
      /unowned directory or alias/,
    ),
  );

  const replaceable = path.join(root, "replaceable-output-root");
  fs.mkdirSync(replaceable, { mode: 0o700 });
  const originalIdentity = fs.lstatSync(replaceable);
  const old = createPrivateOutputEnvironment(replaceable, originalIdentity);
  fs.renameSync(replaceable, path.join(root, "retired-output-root"));
  fs.mkdirSync(replaceable, { mode: 0o700 });
  failures.push(
    rejected(
      "replaced-root",
      () => admitPrivateOutputEnvironment(old),
      /Private output root identity changed/,
    ),
  );
  const current = createPrivateOutputEnvironment(replaceable, fs.lstatSync(replaceable));
  try {
    fs.chmodSync(replaceable, 0o755);
    failures.push(
      rejected(
        "actual-mode-change",
        () => admitPrivateOutputEnvironment(current),
        /UID or mode mismatch/,
      ),
    );
  } finally {
    fs.chmodSync(replaceable, 0o700);
  }

  // Every successful output, including both derived Metro stores, is a real file
  // below the same physical owner root. Duplicated TMP/TEMP aliases remain data
  // paths, not filesystem symlinks. HOME and dependency/source paths are untouched.
  for (const [name, directory] of Object.entries<string>(admitted.directories)) {
    control.throwIfStopped();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const marker = path.join(directory, "private-output.marker");
    fs.writeFileSync(marker, name);
    assert(fs.realpathSync(marker).startsWith(root + path.sep));
    assert.equal(fs.readFileSync(marker, "utf8"), name);
  }
  const result = {
    root,
    identity: admitted.identity,
    outputVariables: names,
    derivedMetroDirectories: [
      admitted.directories.metroFileMap,
      admitted.directories.metroTransform,
    ],
    rejections: failures,
    actualOwnedMarkerWrites: Object.keys(admitted.directories).length,
    scope:
      "New owned filesystem data only; no Metro/daemon/display/Electron/shared cache/config load or arbitrary-command sandbox claim",
  };
  receipt.privateOutputProbe = result;
  persist("private-output-proof-complete");
  control.throwIfStopped();
  return result;
}
