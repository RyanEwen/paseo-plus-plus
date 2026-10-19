import fs from "node:fs";
import path from "node:path";

interface Resolution {
  route: string;
  moduleName: string;
  origin: string;
  resolved: string[];
}

/** Validate actual Metro decisions independently of Node's package resolution. */
export function readResolverObservations(root: string, out: string) {
  const directory = path.join(out, "resolver");
  const records = fs
    .readdirSync(directory)
    .filter((name) => /^resolver-\d+\.jsonl$/.test(name))
    .flatMap((name) => fs.readFileSync(path.join(directory, name), "utf8").trim().split("\n"))
    .filter(Boolean)
    .map((line) => parseResolution(JSON.parse(line)));
  const react = fs.realpathSync(path.join(root, "node_modules/react"));
  const reactDom = fs.realpathSync(path.join(root, "node_modules/react-dom"));
  const markdown = fs.realpathSync(path.join(root, "node_modules/markdown-it"));
  const legacy = fs.realpathSync(
    path.join(markdown, "node_modules/entities/lib/maps/entities.json"),
  );
  const observedRoutes: Record<string, string[]> = {};
  for (const record of records) {
    validateResolution(record, { root, react, reactDom, markdown, legacy });
    const { route, moduleName } = record;
    (observedRoutes[route] ??= []).push(moduleName);
  }
  if (!observedRoutes["markdown-nested-entities"]?.length)
    throw new Error("No actual nested entities decision");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const names = [...manifest.workspaces, "plugin-examples/modal-ui"].map(
    (relative: string) =>
      JSON.parse(fs.readFileSync(path.join(root, relative, "package.json"), "utf8")).name as string,
  );
  const workspaceObserved = new Set(
    (observedRoutes["staged-workspace"] ?? []).map((name) => name.split("/").slice(0, 2).join("/")),
  );
  return {
    resolutionRecords: records.length,
    observedRoutes: Object.fromEntries(
      Object.entries(observedRoutes).map(([route, routeNames]) => [
        route,
        [...new Set(routeNames)],
      ]),
    ),
    unobservedReactEntries: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
    ].filter((name) => !(observedRoutes["react-explicit"] ?? []).includes(name)),
    unobservedWorkspaceNames: names.filter((name: string) => !workspaceObserved.has(name)),
  };
}

/** Verify each emitted route against independently resolved immutable identities. */
function validateResolution(
  record: Resolution,
  identities: { root: string; react: string; reactDom: string; markdown: string; legacy: string },
) {
  const { root, react, reactDom, markdown, legacy } = identities;
  const { route, moduleName, origin, resolved } = record;
  let expected: string;
  if (route === "markdown-nested-entities") {
    if (
      moduleName !== "entities/lib/maps/entities.json" ||
      !inside(origin, markdown) ||
      resolved.length !== 1 ||
      resolved[0] !== legacy
    )
      throw new Error("Wrong nested entities route");
    expected = path.dirname(legacy);
  } else if (route === "react-explicit" || route === "react-subpath") {
    if (!/^(react|react-dom)(\/|$)/.test(moduleName)) throw new Error("Invalid React route");
    expected = moduleName === "react-dom" || moduleName.startsWith("react-dom/") ? reactDom : react;
  } else if (route === "staged-workspace") {
    if (!moduleName.startsWith("@getpaseo/")) throw new Error("Invalid workspace route");
    const name = moduleName.split("/").slice(0, 2).join("/");
    expected = fs.realpathSync(path.join(root, "node_modules", name));
    if (!inside(expected, root)) throw new Error("Workspace resolved outside staged source");
  } else throw new Error(`Unexpected resolver route: ${route}`);
  if (!resolved.length || resolved.some((file) => !inside(fs.realpathSync(file), expected)))
    throw new Error(`Resolved path escaped admitted identity: ${moduleName}`);
}

function inside(file: string, directory: string) {
  return file === directory || file.startsWith(directory + path.sep);
}

/** Reject malformed evidence rather than treating a missing decision as success. */
function parseResolution(value: unknown): Resolution {
  if (!value || typeof value !== "object") throw new Error("Invalid resolver record");
  const record = value as Record<string, unknown>;
  if (
    typeof record.route !== "string" ||
    typeof record.moduleName !== "string" ||
    typeof record.origin !== "string" ||
    !Array.isArray(record.resolved) ||
    !record.resolved.every((file: unknown) => typeof file === "string")
  ) {
    throw new Error("Invalid resolver record fields");
  }
  return {
    route: record.route,
    moduleName: record.moduleName,
    origin: record.origin,
    resolved: record.resolved,
  };
}
