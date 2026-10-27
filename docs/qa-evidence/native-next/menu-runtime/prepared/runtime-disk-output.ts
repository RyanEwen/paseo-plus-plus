import path from "node:path";

/** Numeric totals remain usable only when every requested root is represented.
 * This mirrors the qualified Python disk_sample policy, extended to the existing
 * multi-root invocation. Diagnostics are checked lexically, never stat/resolved.
 */
export function parseAllocatedResult(
  code: number | null,
  signal: NodeJS.Signals | null,
  stdout: string,
  stderr: string,
  directories: string[],
): { bytes: number; vanishedPaths: string[] } {
  const roots = new Set(directories);
  if (
    !roots.size ||
    roots.size !== directories.length ||
    directories.some(
      (root) => !path.isAbsolute(root) || path.normalize(root) !== root || root === "/",
    )
  )
    throw new Error("Normalized unique allocation roots required");
  const fail = () =>
    new Error(`du failed: code=${code}, signal=${signal}, ${stderr.slice(0, 2048)}`);
  if (signal || (code !== 0 && code !== 1)) throw fail();
  if (code === 0) {
    if (stderr) throw fail();
  } else if (!stderr) {
    throw fail();
  }
  const lines = stderr.endsWith("\n") ? stderr.slice(0, -1).split("\n") : stderr.split("\n");
  const vanishedPaths =
    code === 0
      ? []
      : lines.map((line) => {
          const match = /^du: cannot access '([^']+)': No such file or directory$/.exec(line);
          const name = match?.[1];
          if (
            !name ||
            path.normalize(name) !== name ||
            !directories.some((root) => name.startsWith(root + path.sep))
          )
            throw fail();
          return name;
        });
  const rows = stdout.endsWith("\n") ? stdout.slice(0, -1).split("\n") : stdout.split("\n");
  if (rows.length !== roots.size) throw new Error("Malformed du output");
  let bytes = 0;
  for (const row of rows) {
    const match = /^(\d+)\t(.+)$/.exec(row);
    if (!match || !roots.delete(match[2])) throw new Error("Malformed du output");
    const value = Number(match[1]);
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(bytes + value)) {
      throw new Error("Unsafe du allocation total");
    }
    bytes += value;
  }
  return { bytes, vanishedPaths };
}
