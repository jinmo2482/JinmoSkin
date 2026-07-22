import { createHash, randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { MarketService } from "@open-chatgpt-skin/market-core";
import { createMarketFixture } from "./helpers/market-fixture.js";

describe("JinmoSkin durable file operation recovery", () => {
  it("removes final upload objects left before their database transaction", async () => {
    const fixture = await createMarketFixture();
    try {
      const staged = await fixture.storage.stageUpload(fixture.archive);
      const preview = fixture.bundle.files.get("preview.webp");
      if (!preview) throw new Error("fixture preview is missing");
      const stagedPreview = await fixture.storage.writeStagedPreview(staged.directory, preview);
      const archivePath = fixture.storage.archiveRelativePath(
        "jinmo-midnight",
        "1.0.0",
        staged.sha256,
      );
      const previewHash = createHash("sha256")
        .update(preview).digest("hex");
      const previewPath = fixture.storage.previewRelativePath(
        "jinmo-midnight",
        "1.0.0",
        previewHash,
      );
      const operationId = randomUUID();
      fixture.database.createFileOperation(
        operationId,
        "upload",
        null,
        { archivePath, previewPath },
        new Date().toISOString(),
      );
      await fixture.storage.moveFromStaging(staged.archivePath, archivePath, "archive");
      await fixture.storage.moveFromStaging(stagedPreview, previewPath, "preview");

      const recovered = new MarketService({
        repository: fixture.repository,
        storage: fixture.storage,
      });
      await recovered.initialize();
      expect(await fixture.storage.fileSize(archivePath)).toBeNull();
      expect(await fixture.storage.fileSize(previewPath)).toBeNull();
      expect(fixture.database.listFileOperations()).toEqual([]);
      expect(await readdir(fixture.storage.stagingRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("restores trash objects when the draft database record still exists", async () => {
    const fixture = await createMarketFixture();
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      const version = fixture.repository.versions(uploaded.theme.id)[0]!;
      const trashId = randomUUID();
      const mappings = [version.archivePath, version.previewPath].map((objectPath) => ({
        objectPath,
        trashPath: fixture.storage.trashRelativePath(objectPath, trashId),
      }));
      fixture.database.createFileOperation(
        randomUUID(),
        "delete",
        uploaded.theme.id,
        { trashId, mappings },
        new Date().toISOString(),
      );
      for (const mapping of mappings) {
        await fixture.storage.moveObjectToTrash(mapping.objectPath, trashId);
      }

      const recovered = new MarketService({
        repository: fixture.repository,
        storage: fixture.storage,
      });
      await recovered.initialize();
      expect(fixture.repository.findThemeById(uploaded.theme.id)).not.toBeNull();
      expect(await fixture.storage.fileSize(version.archivePath)).toBe(version.archiveSize);
      expect(await fixture.storage.fileSize(version.previewPath)).toBe(version.previewSize);
      expect(fixture.database.listFileOperations()).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });

  it("finishes trash cleanup when the draft database deletion already committed", async () => {
    const fixture = await createMarketFixture();
    try {
      const uploaded = await fixture.service.uploadTheme(fixture.archive);
      const versions = fixture.repository.versions(uploaded.theme.id);
      const trashId = randomUUID();
      const mappings = versions.flatMap((version) => [version.archivePath, version.previewPath])
        .map((objectPath) => ({
          objectPath,
          trashPath: fixture.storage.trashRelativePath(objectPath, trashId),
        }));
      fixture.database.createFileOperation(
        randomUUID(),
        "delete",
        uploaded.theme.id,
        { trashId, mappings },
        new Date().toISOString(),
      );
      for (const mapping of mappings) {
        await fixture.storage.moveObjectToTrash(mapping.objectPath, trashId);
      }
      fixture.repository.deleteDraftRecord(
        uploaded.theme.id,
        versions.map((version) => version.id),
        new Date().toISOString(),
      );

      const recovered = new MarketService({
        repository: fixture.repository,
        storage: fixture.storage,
      });
      await recovered.initialize();
      expect(fixture.repository.findThemeById(uploaded.theme.id)).toBeNull();
      expect(fixture.database.listFileOperations()).toEqual([]);
      expect(await readdir(fixture.storage.trashRoot)).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  });
});
