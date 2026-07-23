import { chmod, readdir, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { packTheme } from "@open-chatgpt-skin/theme-core";
import { MarketService } from "@open-chatgpt-skin/market-core";
import { createMarketFixture } from "./helpers/market-fixture.js";

const EVIDENCE = {
  basis: "original" as const,
  creator: "JinmoSkin Contributors",
  sourceUrl: "https://github.com/jinmo2482/JinmoSkin",
};

async function posixMode(path: string): Promise<number> {
  return (await stat(path)).mode & 0o7777;
}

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
      expect((await fixture.service.withdrawTheme(uploaded.theme.id)).status).toBe("withdrawn");
      expect((await fixture.service.withdrawTheme(uploaded.theme.id)).status).toBe("withdrawn");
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

  it.skipIf(process.platform === "win32")(
    "keeps previews and drafts private and reconciles only the current published archive",
    async () => {
      const fixture = await createMarketFixture();
      try {
        expect(await posixMode(fixture.storage.previewsRoot)).toBe(0o700);
        const previousUmask = process.umask(0o077);
        let uploaded: Awaited<ReturnType<typeof fixture.service.uploadTheme>>;
        try {
          uploaded = await fixture.service.uploadTheme(fixture.archive);
        } finally {
          process.umask(previousUmask);
        }
        const first = fixture.repository.versions(uploaded.theme.id)[0]!;
        const firstArchive = fixture.storage.resolveObjectPath(first.archivePath);
        const firstPreview = fixture.storage.resolveObjectPath(first.previewPath);
        expect(await posixMode(dirname(firstArchive))).toBe(0o2750);
        expect(await posixMode(dirname(dirname(firstArchive)))).toBe(0o2750);
        expect(await posixMode(dirname(firstPreview))).toBe(0o700);
        expect(await posixMode(firstArchive)).toBe(0o600);
        expect(await posixMode(firstPreview)).toBe(0o600);

        fixture.service.reviewRights(uploaded.theme.id, "verified", EVIDENCE, null);
        await fixture.service.publishTheme(uploaded.theme.id);
        expect(await posixMode(firstArchive)).toBe(0o640);
        expect(await posixMode(firstPreview)).toBe(0o600);
        await fixture.service.withdrawTheme(uploaded.theme.id);
        expect(await posixMode(firstArchive)).toBe(0o600);
        expect(await posixMode(firstPreview)).toBe(0o600);
        await fixture.service.publishTheme(uploaded.theme.id);
        expect(await posixMode(firstArchive)).toBe(0o640);

        await fixture.service.uploadTheme(packTheme({
          ...fixture.bundle,
          theme: { ...fixture.bundle.theme, version: "1.0.1" },
        }));
        const versions = fixture.repository.versions(uploaded.theme.id);
        const draft = versions.find((version) => version.status === "draft")!;
        const draftArchive = fixture.storage.resolveObjectPath(draft.archivePath);
        const draftPreview = fixture.storage.resolveObjectPath(draft.previewPath);

        // Simulate stale/over-broad modes from an older release. Startup first
        // revokes every object, then grants group read only to the DB current archive.
        await Promise.all([
          chmod(firstArchive, 0o600),
          chmod(draftArchive, 0o640),
          chmod(draftPreview, 0o640),
          chmod(fixture.storage.previewsRoot, 0o2750),
        ]);
        await fixture.service.initialize();
        expect(await posixMode(fixture.storage.previewsRoot)).toBe(0o700);
        expect(await posixMode(firstArchive)).toBe(0o640);
        expect(await posixMode(firstPreview)).toBe(0o600);
        expect(await posixMode(draftArchive)).toBe(0o600);
        expect(await posixMode(draftPreview)).toBe(0o600);

        // A reconciliation error must leave the published archive unavailable
        // to the shared group; the next healthy startup can converge it again.
        await rm(firstPreview);
        await expect(fixture.service.initialize()).rejects.toMatchObject({
          code: "STORAGE_PERMISSION_RECONCILE_FAILED",
        });
        expect(await posixMode(firstArchive)).toBe(0o600);
      } finally {
        await fixture.cleanup();
      }
    },
  );

  it("serializes concurrent publish revalidation", async () => {
    const fixture = await createMarketFixture();
    let releaseFirstRead: (() => void) | undefined;
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      fixture.service.reviewRights(uploaded.theme.id, "verified", EVIDENCE, null);

      const originalReadObject = fixture.storage.readObject.bind(fixture.storage);
      let reads = 0;
      let activeReads = 0;
      let maximumActiveReads = 0;
      let firstReadReached!: () => void;
      const reached = new Promise<void>((resolve) => {
        firstReadReached = resolve;
      });
      const blocked = new Promise<void>((resolve) => {
        releaseFirstRead = resolve;
      });
      fixture.storage.readObject = async (relativePath: string): Promise<Uint8Array> => {
        reads += 1;
        activeReads += 1;
        maximumActiveReads = Math.max(maximumActiveReads, activeReads);
        try {
          if (reads === 1) {
            firstReadReached();
            await blocked;
          }
          return await originalReadObject(relativePath);
        } finally {
          activeReads -= 1;
        }
      };

      const firstPublish = fixture.service.publishTheme(uploaded.theme.id);
      await reached;
      const secondPublish = fixture.service.publishTheme(uploaded.theme.id);
      await new Promise<void>((resolve) => setTimeout(resolve, 75));
      expect(reads).toBe(1);
      expect(maximumActiveReads).toBe(1);

      releaseFirstRead?.();
      await Promise.all([firstPublish, secondPublish]);
      expect(reads).toBe(2);
      expect(maximumActiveReads).toBe(1);
    } finally {
      releaseFirstRead?.();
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
