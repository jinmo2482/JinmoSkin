import { describe, expect, it } from "vitest";
import {
  inspectThemeMedia,
  validateThemeBundle,
} from "@open-chatgpt-skin/theme-core";
import { DEFAULT_LAYOUT_MODULES } from "@open-chatgpt-skin/theme-schema";

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
const webp = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
]);
const woff2 = Uint8Array.from([0x77, 0x4f, 0x46, 0x32]);

const theme = {
  schemaVersion: 1,
  kind: "theme",
  id: "media-inspection",
  name: "Media Inspection",
  version: "1.0.0",
  author: "test",
  assets: { background: "assets/background.webp" },
  colors: {
    accent: "#112233",
    secondary: "#223344",
    text: "#ffffff",
    muted: "#aabbcc",
    panel: "#101010",
    border: "#333333",
    success: "#228855",
    warning: "#bb7711",
    danger: "#cc3344",
    info: "#3388cc",
  },
  typography: {
    uiFamily: "Segoe UI",
    codeFamily: "Cascadia Code",
    scale: 1,
    uiSize: 14,
    codeSize: 13,
    uiWeight: 500,
    codeWeight: 400,
    lineHeight: 1.5,
  },
  background: {
    positionX: 0.5,
    positionY: 0.5,
    scale: 1,
    blur: 0,
    brightness: 1,
    overlay: 0.2,
  },
  decorations: [],
  layout: {
    heroHeight: 320,
    cardColumns: 4,
    composerWidth: 0.7,
    sidebarDensity: "comfortable",
    moduleGap: 16,
    modules: DEFAULT_LAYOUT_MODULES,
  },
  rights: { licenseId: "test", attribution: "test", localOnly: false },
};

describe("theme media signature inspection", () => {
  it.each([
    ["asset.png", png, ".png", "image/png"],
    ["asset.jpg", jpeg, ".jpg", "image/jpeg"],
    ["asset.jpeg", jpeg, ".jpeg", "image/jpeg"],
    ["asset.webp", webp, ".webp", "image/webp"],
    ["asset.woff2", woff2, ".woff2", "font/woff2"],
  ] as const)("distinguishes extension and detected MIME for %s", (
    name,
    bytes,
    extension,
    mime,
  ) => {
    expect(inspectThemeMedia(name, bytes)).toEqual({
      extension,
      expectedMime: mime,
      actualMime: mime,
      matches: true,
    });
  });

  it("reports unknown extensions and unknown byte signatures independently", () => {
    expect(inspectThemeMedia("asset.bin", png)).toEqual({
      extension: null,
      expectedMime: null,
      actualMime: "image/png",
      matches: false,
    });
    expect(inspectThemeMedia("asset.webp", Uint8Array.of(1, 2, 3))).toEqual({
      extension: ".webp",
      expectedMime: "image/webp",
      actualMime: null,
      matches: false,
    });
  });

  it.each([
    ["JPEG", jpeg, "image/jpeg"],
    ["PNG", png, "image/png"],
  ] as const)("rejects a .webp file containing actual %s bytes", (
    _label,
    bytes,
    actualMime,
  ) => {
    expect(() => validateThemeBundle(theme, new Map([
      ["assets/background.webp", bytes],
    ]))).toThrow(expect.objectContaining({
      code: "ASSET_SIGNATURE_INVALID",
      message: expect.stringContaining(actualMime),
    }));
  });

  it("rejects a preview whose extension and actual MIME disagree", () => {
    expect(() => validateThemeBundle(theme, new Map([
      ["assets/background.webp", webp],
      ["preview.webp", jpeg],
    ]))).toThrow(expect.objectContaining({
      code: "ASSET_SIGNATURE_INVALID",
      message: expect.stringContaining("image/jpeg"),
    }));
  });
});
