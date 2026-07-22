import { readdir, rm } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { packTheme } from "@open-chatgpt-skin/theme-core";
import { MarketService } from "@open-chatgpt-skin/market-core";
import { createMarketFixture } from "./helpers/market-fixture.js";

const EVIDENCE = {
  basis: "original" as const,
  creator: "JinmoSkin Contributors",
  sourceUrl: "https://github.com/jinmo2482/JinmoSkin",
};

describe("JinmoSkin rights review and publishing workflow", () => {
  it("reports storage as degraded when the recovery trash tree is unavailable", async () => {
    const fixture = await createMarketFixture();
    try {
      await rm(fixture.storage.trashRoot, { recursive: true, force: true });
      await expect(fixture.service.health()).resolves.toEqual({ database: true, storage: false });
    } finally {
      await fixture.cleanup();
    }
  });

  it("caps draft version history so durable deletion intents remain bounded", async () => {
    const fixture = await createMarketFixture();
    try {
      for (let patch = 0; patch < 32; patch += 1) {
        await fixture.service.uploadTheme(packTheme({
          ...fixture.bundle,
          theme: { ...fixture.bundle.theme, version: `2.0.${patch}` },
        }));
      }
      await expect(fixture.service.uploadTheme(packTheme({
        ...fixture.bundle,
        theme: { ...fixture.bundle.theme, version: "2.0.32" },
      }))).rejects.toMatchObject({ code: "THEME_VERSION_LIMIT", statusCode: 409 });
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM theme_versions",
      ).get()?.count).toBe(32);
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM file_operations",
      ).get()?.count).toBe(0);
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("enforces rights gates, publishes, counts downloads, and withdraws", async () => {
    const fixture = await createMarketFixture();
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      await expect(fixture.service.publishTheme(uploaded.theme.id))
        .rejects.toMatchObject({ code: "PUBLISH_RIGHTS_REQUIRED" });
      fixture.service.reviewRights(uploaded.theme.id, "rejected", null, "evidence incomplete");
      await expect(fixture.service.publishTheme(uploaded.theme.id))
        .rejects.toMatchObject({ code: "PUBLISH_RIGHTS_REQUIRED" });
      expect(() => fixture.service.reviewRights(uploaded.theme.id, "verified", null, null))
        .toThrowError(expect.objectContaining({ code: "RIGHTS_EVIDENCE_REQUIRED" }));

      fixture.service.reviewRights(uploaded.theme.id, "verified", EVIDENCE, "reviewed locally");
      const published = await fixture.service.publishTheme(uploaded.theme.id);
      expect(published.status).toBe("published");
      expect(fixture.service.listPublicThemes(1, 500)).toMatchObject({ total: 1, pageSize: 50 });
      expect(fixture.service.publicTheme(published.slug)).toMatchObject({
        slug: "jinmo-midnight",
        licenseId: "MIT",
        sourceUrl: expect.stringMatching(/^https:\/\//),
      });

      await fixture.service.prepareDownload(published.slug);
      const second = await fixture.service.prepareDownload(published.slug);
      expect(second.totalDownloads).toBe(2);
      const downloadRows = fixture.database.connection.prepare("SELECT * FROM downloads").all();
      expect(downloadRows).toHaveLength(1);
      expect(downloadRows[0]?.count).toBe(2);

      const idempotentPublish = await fixture.service.publishTheme(uploaded.theme.id);
      expect(idempotentPublish.status).toBe("published");
      expect(fixture.service.withdrawTheme(uploaded.theme.id).status).toBe("withdrawn");
      expect(fixture.service.withdrawTheme(uploaded.theme.id).status).toBe("withdrawn");
      expect(fixture.service.listPublicThemes(1, 24).total).toBe(0);
      expect(() => fixture.service.publicTheme(published.slug))
        .toThrowError(expect.objectContaining({ code: "THEME_NOT_FOUND" }));
      await expect(fixture.service.deleteDraft(uploaded.theme.id))
        .rejects.toMatchObject({ code: "THEME_DELETE_FORBIDDEN" });

      const actions = fixture.database.connection.prepare(
        "SELECT action FROM audit_log ORDER BY id",
      ).all().map((row) => row.action);
      expect(actions).toEqual(expect.arrayContaining([
        "theme.upload",
        "theme.rights.review",
        "theme.publish",
        "theme.withdraw",
      ]));
    } finally {
      await fixture.cleanup();
    }
  });

  it("allows physical deletion only for a never-published draft", async () => {
    const fixture = await createMarketFixture();
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      await fixture.service.deleteDraft(uploaded.theme.id);
      expect(fixture.repository.findThemeById(uploaded.theme.id)).toBeNull();
      expect((await readdir(fixture.storage.themesRoot, { recursive: true }))
        .some((path) => path.endsWith(".ocskin"))).toBe(false);
      expect((await readdir(fixture.storage.previewsRoot, { recursive: true }))
        .some((path) => path.endsWith(".webp"))).toBe(false);
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM audit_log WHERE action = 'theme.delete'",
      ).get()?.count).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it("restores draft objects when deletion cannot commit", async () => {
    const fixture = await createMarketFixture({
      serviceHooks: {
        beforeDeleteDatabaseWrite() {
          throw new Error("injected delete database failure");
        },
      },
    });
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      await expect(fixture.service.deleteDraft(uploaded.theme.id)).rejects.toThrow(
        "injected delete database failure",
      );
      expect(fixture.repository.findThemeById(uploaded.theme.id)).not.toBeNull();
      expect((await readdir(fixture.storage.themesRoot, { recursive: true }))
        .some((path) => path.endsWith(`${uploaded.validation.archiveSha256}.ocskin`))).toBe(true);
      expect((await readdir(fixture.storage.previewsRoot, { recursive: true }))
        .some((path) => path.endsWith(`${uploaded.validation.previewSha256}.webp`))).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });

  it("updates safe display metadata without changing package identity", async () => {
    const fixture = await createMarketFixture();
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      const updated = fixture.service.updateMetadata(uploaded.theme.id, {
        displayName: "Midnight — reviewed",
        description: null,
      });
      expect(updated.displayName).toBe("Midnight — reviewed");
      expect(updated.description).toBeNull();
      expect(updated.themeId).toBe("jinmo-midnight");
      expect(updated.versions[0]?.version).toBe("1.0.0");
    } finally {
      await fixture.cleanup();
    }
  });

  it("restores the deletion snapshot when another service uploads a new version", async () => {
    let reachedDeleteCommit!: () => void;
    let releaseDeleteCommit!: () => void;
    const deleteCommitReached = new Promise<void>((resolve) => {
      reachedDeleteCommit = resolve;
    });
    const deleteCommitReleased = new Promise<void>((resolve) => {
      releaseDeleteCommit = resolve;
    });
    const fixture = await createMarketFixture({
      serviceHooks: {
        async beforeDeleteDatabaseWrite() {
          reachedDeleteCommit();
          await deleteCommitReleased;
        },
      },
    });
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      const deletionOutcome = fixture.service.deleteDraft(uploaded.theme.id)
        .then(() => null, (error: unknown) => error);
      await deleteCommitReached;

      const secondService = new MarketService({
        repository: fixture.repository,
        storage: fixture.storage,
      });
      const nextArchive = packTheme({
        ...fixture.bundle,
        theme: { ...fixture.bundle.theme, version: "1.0.1" },
      });
      const nextVersion = await secondService.uploadTheme(nextArchive);
      releaseDeleteCommit();

      await expect(deletionOutcome).resolves.toMatchObject({ code: "THEME_VERSION_CHANGED" });
      const detail = fixture.service.adminTheme(uploaded.theme.id);
      expect(detail.versions.map((version) => version.version).sort())
        .toEqual(["1.0.0", "1.0.1"]);
      expect(nextVersion.theme.id).toBe(uploaded.theme.id);
      expect(fixture.database.connection.prepare("SELECT COUNT(*) AS count FROM themes").get()?.count)
        .toBe(1);
      expect((await readdir(fixture.storage.themesRoot, { recursive: true }))
        .filter((path) => path.endsWith(".ocskin"))).toHaveLength(2);
      expect((await readdir(fixture.storage.previewsRoot, { recursive: true }))
        .filter((path) => path.endsWith(".webp"))).toHaveLength(2);
    } finally {
      releaseDeleteCommit?.();
      await fixture.cleanup();
    }
  });
});
