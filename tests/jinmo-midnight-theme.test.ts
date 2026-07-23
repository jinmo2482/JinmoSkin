import { createHash } from "node:crypto";
import { resolve } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { compileTheme } from "@open-chatgpt-skin/cdp-adapter";
import {
  createOcskinFiles,
  inspectThemeMedia,
  loadThemeDirectory,
  packTheme,
  unpackTheme,
} from "@open-chatgpt-skin/theme-core";
import { validateStudioDraft } from "@open-chatgpt-skin/theme-studio-core";

const directory = resolve("themes/builtin/jinmo-midnight");

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("Jinmo Midnight distributable theme", () => {
  it("passes schema, media, hash, archive, and Runtime compilation", async () => {
    const bundle = await loadThemeDirectory(directory);
    expect(bundle.theme).toMatchObject({
      schemaVersion: 3,
      kind: "theme",
      id: "jinmo-midnight",
      version: "1.0.0",
      rights: { licenseId: "MIT", localOnly: false },
    });
    expect(validateStudioDraft(bundle.theme).filter((issue) => issue.severity === "error"))
      .toEqual([]);
    for (const [path, bytes] of bundle.files) {
      expect(inspectThemeMedia(path, bytes), path).toMatchObject({
        expectedMime: "image/webp",
        actualMime: "image/webp",
        matches: true,
      });
    }

    const archive = packTheme(bundle);
    expect(sha256(packTheme(bundle))).toBe(sha256(archive));
    const unpacked = await unpackTheme(archive);
    expect(unpacked.theme).toEqual(bundle.theme);
    expect([...createOcskinFiles(unpacked).keys()]).toEqual([
      "theme.json",
      "assets/background.webp",
      "preview.webp",
      "manifest.json",
    ]);
    const compiled = compileTheme(unpacked);
    expect(compiled.themeCss).toContain("data-open-chatgpt-skin");
    expect(compiled.totalBytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it("fully decodes the committed background and preview", async () => {
    const backgroundPath = resolve(directory, "assets/background.webp");
    const previewPath = resolve(directory, "preview.webp");
    const [background, preview] = await Promise.all([
      sharp(backgroundPath).metadata(),
      sharp(previewPath).metadata(),
    ]);
    expect(background).toMatchObject({ format: "webp", width: 2400, height: 1350 });
    expect(preview).toMatchObject({ format: "webp", width: 1200, height: 675 });

    const [decodedBackground, decodedPreview] = await Promise.all([
      sharp(backgroundPath, {
        animated: false,
        failOn: "error",
        limitInputPixels: 25_000_000,
        sequentialRead: true,
      }).raw().toBuffer({ resolveWithObject: true }),
      sharp(previewPath, {
        animated: false,
        failOn: "error",
        limitInputPixels: 25_000_000,
        sequentialRead: true,
      }).raw().toBuffer({ resolveWithObject: true }),
    ]);
    expect(decodedBackground.info).toMatchObject({
      width: 2400,
      height: 1350,
      channels: 3,
    });
    expect(decodedBackground.data.byteLength).toBe(2400 * 1350 * 3);
    expect(decodedPreview.info).toMatchObject({
      width: 1200,
      height: 675,
      channels: 3,
    });
    expect(decodedPreview.data.byteLength).toBe(1200 * 675 * 3);
  });
});
