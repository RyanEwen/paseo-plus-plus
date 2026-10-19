import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getExtensionPopupUrl,
  getExtensionToolbarMetadata,
  readExtensionToolbarIcon,
} from "./manifest.js";

const id = "abcdefghijklmnopabcdefghijklmnop";

describe("extension toolbar popup", () => {
  it.each(["action", "browser_action", "page_action"])("resolves %s packaged popup", (kind) => {
    expect(getExtensionPopupUrl(id, { [kind]: { default_popup: "popup/index.html" } })).toBe(
      `chrome-extension://${id}/popup/index.html`,
    );
  });

  it.each([
    "https://example.com/",
    "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/",
    "//example.com/a",
    "http://[invalid",
  ])("rejects popup outside the extension: %s", (default_popup) => {
    expect(getExtensionPopupUrl(id, { action: { default_popup } })).toBeNull();
  });

  it("does not invent a popup for background-only extensions", () => {
    expect(getExtensionPopupUrl(id, { action: {} })).toBeNull();
    expect(getExtensionPopupUrl(id, {})).toBeNull();
  });
});

describe("extension toolbar metadata", () => {
  it("uses the action title/icon, selects a suitable raster size and falls back to manifest icons", () => {
    expect(
      getExtensionToolbarMetadata(
        {
          action: {
            default_title: "Open fixture",
            default_icon: { 16: "small.png", 32: "toolbar.png", 128: "large.png" },
          },
        },
        "Fixture",
      ),
    ).toEqual({ title: "Open fixture", iconPath: "toolbar.png" });
    expect(
      getExtensionToolbarMetadata(
        { browser_action: { default_title: "__MSG_title__" }, icons: { 16: "icon.png" } },
        "Localized name",
      ),
    ).toEqual({ title: "Localized name", iconPath: "icon.png" });
    expect(
      getExtensionToolbarMetadata({ action: { default_icon: "icon.png" } }, "Fixture"),
    ).toEqual({ title: "Fixture", iconPath: "icon.png" });
    expect(
      getExtensionPopupUrl(id, { action: { default_popup: "popup.html", default_icon: 42 } }),
    ).toBe(`chrome-extension://${id}/popup.html`);
  });
});

const iconDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(
    iconDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});
it("reads only bounded real icon files inside the extension package", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "paseo-extension-icon-"));
  iconDirectories.push(directory);
  const extension = path.join(directory, "extension");
  await mkdir(extension);
  await writeFile(path.join(extension, "icon.png"), "packaged icon");
  await writeFile(path.join(directory, "outside.png"), "outside");
  await symlink(path.join(directory, "outside.png"), path.join(extension, "linked.png"));
  await writeFile(path.join(extension, "oversized.png"), Buffer.alloc(1024 * 1024 + 1));
  expect((await readExtensionToolbarIcon(extension, "/icon.png"))?.toString()).toBe(
    "packaged icon",
  );
  expect(await readExtensionToolbarIcon(extension, "linked.png")).toBeNull();
  expect(await readExtensionToolbarIcon(extension, "oversized.png")).toBeNull();
  expect(await readExtensionToolbarIcon(extension, "https://example.com/icon.png")).toBeNull();
  expect(await readExtensionToolbarIcon(extension, "../outside.png")).toBeNull();
  expect(await readExtensionToolbarIcon(extension, "missing.png")).toBeNull();
});
