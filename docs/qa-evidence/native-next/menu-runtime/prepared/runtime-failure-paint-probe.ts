import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

interface FailurePaintOptions {
  artifactDir: string;
  reuseInner: boolean;
  capture(output: string): Promise<void>;
}

/** Exercise the actual guard with real files and an injected screenshot boundary.
 * Historical PNG bytes are test data only. This never opens a display/browser or
 * claims fresh product pixels; the original failed run's image remains untouched.
 */
export async function verifyFailurePaintSelection(out: string, root: string) {
  const fixture: { saveFailurePaint(options: FailurePaintOptions): Promise<string> } = await import(
    pathToFileURL(path.join(root, "packages/desktop/e2e/failure-artifacts.mjs")).href
  );
  const original = path.resolve(
    root,
    "../../docs/qa-evidence/native-next/menu-runtime/native-menu-admission-first/failure.png",
  );
  const png = fs.readFileSync(original);
  const originalHash = createHash("sha256").update(png).digest("hex");
  const cases = [
    { name: "missing", inner: undefined, reuse: true, expectedCaptures: 1 },
    { name: "empty", inner: Buffer.alloc(0), reuse: true, expectedCaptures: 1 },
    { name: "truncated", inner: png.subarray(0, 8), reuse: true, expectedCaptures: 1 },
    { name: "valid", inner: png, reuse: true, expectedCaptures: 0 },
    { name: "opt-out", inner: png, reuse: false, expectedCaptures: 1 },
  ];
  const results = [];
  for (const test of cases) {
    const directory = path.join(out, "failure-paint-guard", test.name);
    fs.mkdirSync(directory, { recursive: true });
    const inner = path.join(directory, "menu-failure-before-cleanup.png");
    const outer = path.join(directory, "failure.png");
    if (test.inner !== undefined) fs.writeFileSync(inner, test.inner);
    fs.writeFileSync(path.join(directory, "failure.html"), "original fixture HTML");
    fs.writeFileSync(path.join(directory, "runtime.txt"), "original fixture error");
    let captures = 0;
    const selected = await fixture.saveFailurePaint({
      artifactDir: directory,
      reuseInner: test.reuse,
      capture: async (output) => {
        assert.equal(output, outer);
        captures++;
        fs.writeFileSync(output, png);
      },
    });
    assert.equal(captures, test.expectedCaptures);
    assert.equal(selected, test.expectedCaptures ? outer : inner);
    assert.equal(fs.existsSync(outer), test.expectedCaptures === 1);
    if (test.inner !== undefined) assert.deepEqual(fs.readFileSync(inner), test.inner);
    assert.equal(
      fs.readFileSync(path.join(directory, "failure.html"), "utf8"),
      "original fixture HTML",
    );
    assert.equal(
      fs.readFileSync(path.join(directory, "runtime.txt"), "utf8"),
      "original fixture error",
    );
    results.push({ name: test.name, captures, selected, innerPreserved: true });
  }
  const captureError = new Error("Controlled outer screenshot failure");
  await assert.rejects(
    () =>
      fixture.saveFailurePaint({
        artifactDir: path.join(out, "failure-paint-guard/missing"),
        reuseInner: true,
        capture: async () => {
          throw captureError;
        },
      }),
    (error) => error === captureError,
  );
  assert.equal(createHash("sha256").update(fs.readFileSync(original)).digest("hex"), originalHash);
  const receipt = {
    cases: results,
    original,
    originalHash,
    originalPreserved: true,
    captureErrorPropagates: true,
    scope:
      "Filesystem guard regression with historical PNG data and injected screenshot callback; no browser/paint proof",
  };
  fs.writeFileSync(
    path.join(out, "failure-paint-guard.json"),
    JSON.stringify(receipt, null, 2) + "\n",
  );
  return receipt;
}
