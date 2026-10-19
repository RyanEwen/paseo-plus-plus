import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PASEO_BROWSER_PROFILE_PARTITION } from "./features/browser-profile.js";

// The preload runs inside Electron's sandbox and is tsc-compiled (not bundled), so at
// runtime it may only load Electron's sandbox allowlist. Any other module (local or
// third-party) emits a require() that the sandbox rejects synchronously, aborting the
// preload before contextBridge.exposeInMainWorld runs and leaving window.paseoDesktop
// undefined. That regression (0.1.108, #2103) is what this test guards against.
const SANDBOX_ALLOWLIST = new Set(["electron"]);

const preloadPath = join(dirname(fileURLToPath(import.meta.url)), "preload.ts");

// Collect every module specifier that survives to emitted JavaScript as a runtime load.
// Type-only imports/exports are erased by tsc and are therefore ignored.
function runtimeModuleSpecifiers(source: string): string[] {
  const sourceFile = ts.createSourceFile(
    "preload.ts",
    source,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
  );
  const specifiers: string[] = [];

  const record = (node: ts.Expression | undefined): void => {
    if (node && ts.isStringLiteralLike(node)) {
      specifiers.push(node.text);
    }
  };

  const isTypeOnlyImport = (node: ts.ImportDeclaration): boolean => {
    const clause = node.importClause;
    if (!clause) {
      // Side-effect import: `import "./x.js"` — always a runtime load.
      return false;
    }
    if (clause.isTypeOnly) {
      return true;
    }
    const bindings = clause.namedBindings;
    // `import { type A, type B } from "x"` erases entirely; a default or namespace
    // binding, or any value-named binding, keeps the module at runtime.
    return (
      clause.name === undefined &&
      bindings !== undefined &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length > 0 &&
      bindings.elements.every((element) => element.isTypeOnly)
    );
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      if (!isTypeOnlyImport(node)) {
        record(node.moduleSpecifier);
      }
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) {
      record(node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      record(node.moduleReference.expression);
    } else if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      if (isRequire || isDynamicImport) {
        record(node.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return specifiers;
}

describe("preload sandbox safety", () => {
  it("only loads Electron's sandbox allowlist at runtime", () => {
    const source = readFileSync(preloadPath, "utf8");
    const disallowed = runtimeModuleSpecifiers(source).filter(
      (specifier) => !SANDBOX_ALLOWLIST.has(specifier),
    );
    expect(disallowed).toEqual([]);
  });

  it("inlines the browser profile partition instead of importing it", () => {
    const source = readFileSync(preloadPath, "utf8");
    const match = source.match(/const\s+PASEO_BROWSER_PROFILE_PARTITION\s*=\s*"([^"]+)"/);
    expect(
      match,
      "PASEO_BROWSER_PROFILE_PARTITION not found as a double-quoted string literal in preload.ts",
    ).not.toBeNull();
    expect(match![1]).toBe(PASEO_BROWSER_PROFILE_PARTITION);
  });
});

describe("browser viewport preload boundary", () => {
  it.each([true, false])(
    "notifies viewport resize only for the top frame (isMainFrame=%s)",
    (isMainFrame) => {
      const source = readFileSync(
        join(dirname(preloadPath), "features/browser-keyboard/guest-preload.ts"),
        "utf8",
      );
      expect(runtimeModuleSpecifiers(source)).toEqual(["electron"]);
      const listeners = new Map<string, () => void>();
      const requests: string[] = [];
      const notifications: unknown[][] = [];
      const ipcRenderer = {
        on: () => {},
        send: (channel: string) => requests.push(channel),
        sendToHost: (...args: unknown[]) => notifications.push(args),
      };
      runInNewContext(
        ts.transpileModule(source, {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText,
        {
          exports: {},
          process: { isMainFrame },
          require: () => ({ ipcRenderer }),
          window: {
            addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
          },
        },
      );
      expect(requests).toEqual(["paseo:browser-keyboard-policy-request"]);
      expect(listeners.has("keydown")).toBe(true);
      expect(listeners.has("resize")).toBe(isMainFrame);
      listeners.get("resize")?.();
      expect(notifications).toEqual(isMainFrame ? [["paseo:browser-viewport-resized"]] : []);
    },
  );

  it("exposes the native host zoom getter without an IPC request or mutator", () => {
    let host: { window: { getCurrentWindow(): { getZoomFactor(): number } } } | undefined;
    let zoom = 1.25;
    runInNewContext(
      ts.transpileModule(readFileSync(preloadPath, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText,
      {
        exports: {},
        process: { argv: [], platform: "linux" },
        require: () => ({
          contextBridge: {
            exposeInMainWorld: (_name: string, value: typeof host) => {
              host = value;
            },
          },
          webFrame: { getZoomFactor: () => zoom },
        }),
      },
    );
    expect(host?.window.getCurrentWindow().getZoomFactor()).toBe(1.25);
    zoom = 2;
    expect(host?.window.getCurrentWindow().getZoomFactor()).toBe(2);
    expect(Object.keys(host?.window.getCurrentWindow() ?? {})).not.toContain("setZoomFactor");
  });
});

it("routes desktop profile pin changes and removes the exact invalidation listener", async () => {
  let bridge:
    | {
        browser: {
          extensions: {
            setPinned(id: string, pinned: boolean): Promise<void>;
            onChanged(handler: () => void): () => void;
          };
        };
      }
    | undefined;
  const listeners = new Map<string, () => void>();
  const calls: unknown[][] = [];
  const ipcRenderer = {
    invoke: async (...args: unknown[]) => {
      calls.push(args);
    },
    on: (channel: string, listener: () => void) => listeners.set(channel, listener),
    removeListener: (channel: string, listener: () => void) => {
      expect(listeners.get(channel)).toBe(listener);
      listeners.delete(channel);
    },
  };
  runInNewContext(
    ts.transpileModule(readFileSync(preloadPath, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports: {},
      process: { argv: [], platform: "linux" },
      require: () => ({
        ipcRenderer,
        contextBridge: {
          exposeInMainWorld: (_name: string, value: typeof bridge) => {
            bridge = value;
          },
        },
      }),
    },
  );
  if (!bridge) throw new Error("Expected desktop bridge");
  await bridge.browser.extensions.setPinned("a".repeat(32), true);
  expect(calls).toEqual([
    ["paseo:browser:extensions:set-pinned", { id: "a".repeat(32), pinned: true }],
  ]);
  let changes = 0;
  const unsubscribe = bridge.browser.extensions.onChanged(() => {
    changes += 1;
  });
  listeners.get("paseo:browser:extensions:changed")?.();
  expect(changes).toBe(1);
  unsubscribe();
  expect(listeners.size).toBe(0);
});
