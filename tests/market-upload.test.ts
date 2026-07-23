import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { loadThemeDirectory, packTheme } from "@open-chatgpt-skin/theme-core";
import {
  createMarketFixture,
  createTestArchive,
  jinmoFiles,
  jinmoThemeValue,
  MARKET_TEST_REPOSITORY_ROOT,
} from "./helpers/market-fixture.js";

describe("JinmoSkin secure market uploads", () => {
  it("uploads a valid Jinmo Midnight package as an unpublished pending draft", async () => {
    const fixture = await createMarketFixture();
    try {
      const result = await fixture.service.uploadTheme(fixture.archive);
      expect(result.validation).toMatchObject({
        valid: true,
        themeId: "jinmo-midnight",
        version: "1.0.0",
      });
      expect(result.theme.status).toBe("draft");
      expect(result.theme.versions[0]).toMatchObject({
        status: "draft",
        rightsStatus: "pending",
        licenseId: "MIT",
      });
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
      expect((await readdir(fixture.storage.themesRoot, { recursive: true }))
        .some((path) => path.endsWith(`${result.validation.archiveSha256}.ocskin`))).toBe(true);
      expect((await readdir(fixture.storage.previewsRoot, { recursive: true }))
        .some((path) => path.endsWith(`${result.validation.previewSha256}.webp`))).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects missing previews, invalid ZIPs, unknown fields, and bad media", async () => {
    const fixture = await createMarketFixture();
    try {
      const theme = await jinmoThemeValue();
      const files = await jinmoFiles();
      const withoutPreview = { "assets/background.webp": files["assets/background.webp"]! };
      await expect(fixture.service.uploadTheme(createTestArchive(theme, withoutPreview)))
        .rejects.toMatchObject({ validationCode: "MARKET_PREVIEW_REQUIRED" });
      await expect(fixture.service.uploadTheme(strToU8("not a ZIP")))
        .rejects.toMatchObject({ code: "THEME_VALIDATION_FAILED" });
      await expect(fixture.service.uploadTheme(createTestArchive({ ...theme, unexpected: true }, files)))
        .rejects.toMatchObject({ validationCode: "THEME_SCHEMA_INVALID" });
      await expect(fixture.service.uploadTheme(createTestArchive(theme, {
        ...files,
        "assets/background.webp": strToU8("RIFFxxxxWEBPbroken"),
      }))).rejects.toMatchObject({ validationCode: "MARKET_MEDIA_INVALID" });
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("preserves theme-core entry, path, and manifest security errors", async () => {
    const fixture = await createMarketFixture();
    try {
      const flood = Object.fromEntries(Array.from(
        { length: 65 },
        (_, index) => [`assets/tiny-${index}.png`, Uint8Array.of(index)],
      ));
      await expect(fixture.service.uploadTheme(zipSync(flood)))
        .rejects.toMatchObject({ validationCode: "ARCHIVE_ENTRY_COUNT_EXCEEDED" });
      await expect(fixture.service.uploadTheme(zipSync({
        "../escape.png": Uint8Array.of(1),
      }))).rejects.toMatchObject({ validationCode: "ARCHIVE_ENTRY_UNSAFE" });

      const theme = await jinmoThemeValue();
      await expect(fixture.service.uploadTheme(createTestArchive(
        theme,
        await jinmoFiles(),
        { corruptManifestHash: true },
      ))).rejects.toMatchObject({ validationCode: "ARCHIVE_HASH_MISMATCH" });
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects an archive larger than 32 MiB before parsing and cleans staging", async () => {
    const fixture = await createMarketFixture();
    try {
      await expect(fixture.service.uploadTheme(new Uint8Array(32 * 1024 * 1024 + 1)))
        .rejects.toMatchObject({ code: "UPLOAD_TOO_LARGE", statusCode: 413 });
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects known non-distributable fixture assets", async () => {
    const fixture = await createMarketFixture();
    try {
      const blockedBundle = await loadThemeDirectory(
        resolve(MARKET_TEST_REPOSITORY_ROOT, "themes/builtin/mountain-mist"),
      );
      await expect(fixture.service.uploadTheme(packTheme(blockedBundle)))
        .rejects.toMatchObject({ validationCode: "MARKET_ASSET_BLOCKED" });

      // Keep the exact blocked upstream theme.json while replacing every
      // image with approved bytes. The complete archive-entry hash gate must
      // still reject the non-distributable JSON, not merely its old artwork.
      const replacementFiles = new Map(Object.entries(await jinmoFiles()));
      await expect(fixture.service.uploadTheme(packTheme({
        ...blockedBundle,
        files: replacementFiles,
      })))
        .rejects.toMatchObject({ validationCode: "MARKET_ASSET_BLOCKED" });
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects overlong versions before using them as storage path segments", async () => {
    const fixture = await createMarketFixture();
    try {
      const archive = packTheme({
        ...fixture.bundle,
        theme: {
          ...fixture.bundle.theme,
          version: `1.0.${"9".repeat(300)}`,
        },
      });
      await expect(fixture.service.uploadTheme(archive)).rejects.toMatchObject({
        code: "MARKET_VERSION_INVALID",
        statusCode: 422,
        validationCode: "MARKET_VERSION_INVALID",
      });
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rolls back final objects when the database write fails", async () => {
    const fixture = await createMarketFixture({
      serviceHooks: {
        beforeUploadDatabaseWrite() {
          throw new Error("injected database failure");
        },
      },
    });
    try {
      await expect(fixture.service.uploadTheme(fixture.archive))
        .rejects.toMatchObject({ code: "UPLOAD_FAILED" });
      expect(fixture.database.connection.prepare("SELECT COUNT(*) AS count FROM themes").get()?.count)
        .toBe(0);
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
      expect((await readdir(fixture.storage.themesRoot, { recursive: true }))
        .some((path) => path.endsWith(".ocskin"))).toBe(false);
      expect((await readdir(fixture.storage.previewsRoot, { recursive: true }))
        .some((path) => path.endsWith(".webp"))).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rolls back the archive when the preview move fails", async () => {
    const fixture = await createMarketFixture({
      storageHooks: {
        beforeMove(kind) {
          if (kind === "preview") throw new Error("injected preview move failure");
        },
      },
    });
    try {
      await expect(fixture.service.uploadTheme(fixture.archive))
        .rejects.toMatchObject({ code: "UPLOAD_FAILED" });
      expect(fixture.database.connection.prepare("SELECT COUNT(*) AS count FROM themes").get()?.count)
        .toBe(0);
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
      expect((await readdir(fixture.storage.themesRoot, { recursive: true }))
        .some((path) => path.endsWith(".ocskin"))).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  it("fails closed and cleans durable state after an ENOSPC storage move failure", async () => {
    const noSpace = Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    const fixture = await createMarketFixture({
      storageHooks: {
        beforeMove(kind) {
          if (kind === "preview") throw noSpace;
        },
      },
    });
    try {
      await expect(fixture.service.uploadTheme(fixture.archive))
        .rejects.toMatchObject({ code: "UPLOAD_FAILED", statusCode: 500 });
      expect(fixture.database.connection.prepare("SELECT COUNT(*) AS count FROM themes").get()?.count)
        .toBe(0);
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM file_operations",
      ).get()?.count).toBe(0);
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
      expect((await readdir(fixture.storage.themesRoot, { recursive: true }))
        .filter((path) => path.endsWith(".ocskin"))).toEqual([]);
      expect((await readdir(fixture.storage.previewsRoot, { recursive: true }))
        .filter((path) => path.endsWith(".webp"))).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("fails closed on staging cleanup errors and clears them during startup recovery", async () => {
    let rejectCleanup = true;
    const fixture = await createMarketFixture({
      storageHooks: {
        beforeCleanupStaging() {
          if (rejectCleanup) throw new Error("injected staging cleanup failure");
        },
      },
    });
    try {
      await expect(fixture.service.uploadTheme(fixture.archive))
        .rejects.toMatchObject({ code: "STAGING_CLEANUP_FAILED" });
      expect(fixture.database.connection.prepare("SELECT COUNT(*) AS count FROM themes").get()?.count)
        .toBe(1);
      expect(await readdir(fixture.storage.stagingRoot)).toHaveLength(1);

      rejectCleanup = false;
      await fixture.service.initialize();
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });
});
