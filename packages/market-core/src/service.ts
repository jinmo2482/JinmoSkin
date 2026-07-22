import { randomUUID } from "node:crypto";
import {
  OCSKIN_MAX_ARCHIVE_BYTES,
  ThemeValidationError,
  unpackTheme,
} from "@open-chatgpt-skin/theme-core";
import type { ValidatedThemeBundle } from "@open-chatgpt-skin/theme-core";
import type {
  AdminThemeDetail,
  AdminThemeSummary,
  PublicThemeDetail,
  PublicThemeList,
  RightsEvidence,
  RightsStatus,
  UploadResult,
} from "./contracts.js";
import { MarketError } from "./errors.js";
import { validateMarketBundle, type MarketPolicyOptions } from "./policy.js";
import { MarketRepository } from "./repository.js";
import { MarketStorage } from "./storage.js";

export interface MarketServiceHooks {
  readonly beforeUploadDatabaseWrite?: () => void | Promise<void>;
  readonly beforeDeleteDatabaseWrite?: () => void | Promise<void>;
}

export interface MarketServiceOptions extends MarketPolicyOptions {
  readonly repository: MarketRepository;
  readonly storage: MarketStorage;
  readonly now?: () => Date;
  readonly hooks?: MarketServiceHooks;
}

export interface DownloadDescriptor {
  readonly relativePath: string;
  readonly fileName: string;
  readonly size: number;
  readonly contentType: "application/vnd.open-chatgpt-skin+zip";
  readonly totalDownloads: number;
}

export interface PreviewDescriptor {
  readonly relativePath: string;
  readonly size: number;
  readonly contentType: "image/webp";
}

function safeSlug(themeId: string): string {
  const value = themeId.toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 80) {
    throw new MarketError("THEME_SLUG_INVALID", "validated theme ID cannot form a safe slug", 500);
  }
  return value;
}

function uploadValidationError(error: unknown): MarketError {
  if (error instanceof MarketError) return error;
  if (error instanceof ThemeValidationError) {
    return new MarketError(
      "THEME_VALIDATION_FAILED",
      "theme archive failed validation",
      422,
      error.code,
    );
  }
  return new MarketError(
    "THEME_VALIDATION_FAILED",
    "theme archive failed validation",
    422,
    "ARCHIVE_INVALID",
  );
}

export class MarketService {
  public readonly repository: MarketRepository;
  public readonly storage: MarketStorage;
  readonly #now: () => Date;
  readonly #hooks: MarketServiceHooks;
  readonly #policy: MarketPolicyOptions;
  #uploadTail: Promise<void> = Promise.resolve();

  constructor(options: MarketServiceOptions) {
    this.repository = options.repository;
    this.storage = options.storage;
    this.#now = options.now ?? (() => new Date());
    this.#hooks = options.hooks ?? {};
    this.#policy = options.forbiddenAssetHashes
      ? { forbiddenAssetHashes: options.forbiddenAssetHashes }
      : {};
  }

  async initialize(): Promise<void> {
    this.repository.database.migrate(this.#now().toISOString());
    await this.storage.initialize();
  }

  async uploadTheme(input: Uint8Array | AsyncIterable<Uint8Array>): Promise<UploadResult> {
    const preceding = this.#uploadTail;
    let release!: () => void;
    this.#uploadTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await preceding;
    try {
      return await this.performUpload(input);
    } finally {
      release();
    }
  }

  private async performUpload(input: Uint8Array | AsyncIterable<Uint8Array>): Promise<UploadResult> {
    const upload = await this.storage.stageUpload(input);
    let archiveRelative: string | null = null;
    let previewRelative: string | null = null;
    let archiveMoved = false;
    let previewMoved = false;
    let databaseCommitted = false;
    try {
      const archiveBytes = await this.storage.readStagedArchive(upload);
      if (archiveBytes.byteLength > OCSKIN_MAX_ARCHIVE_BYTES) {
        throw new MarketError("UPLOAD_TOO_LARGE", "theme archive exceeds 32 MiB", 413);
      }
      let bundle: ValidatedThemeBundle;
      try {
        bundle = await unpackTheme(archiveBytes);
      } catch (error) {
        throw uploadValidationError(error);
      }
      const validation = await validateMarketBundle(
        bundle,
        upload.sha256,
        upload.size,
        this.#policy,
      );

      const existingTheme = this.repository.findThemeByThemeId(bundle.theme.id);
      if (existingTheme && this.repository.findVersionByIdentity(existingTheme.id, bundle.theme.version)) {
        throw new MarketError("THEME_VERSION_EXISTS", "theme version already exists", 409);
      }
      if (this.repository.findVersionByArchiveHash(upload.sha256)) {
        throw new MarketError("THEME_ARCHIVE_EXISTS", "theme archive already exists", 409);
      }

      archiveRelative = this.storage.archiveRelativePath(
        bundle.theme.id,
        bundle.theme.version,
        upload.sha256,
      );
      previewRelative = this.storage.previewRelativePath(
        bundle.theme.id,
        bundle.theme.version,
        validation.previewSha256,
      );
      if (await this.storage.fileSize(archiveRelative) !== null ||
        await this.storage.fileSize(previewRelative) !== null) {
        throw new MarketError("THEME_OBJECT_EXISTS", "theme object already exists", 409);
      }

      const stagedPreview = await this.storage.writeStagedPreview(upload.directory, validation.preview);
      await this.storage.moveFromStaging(upload.archivePath, archiveRelative, "archive");
      archiveMoved = true;
      try {
        await this.storage.moveFromStaging(stagedPreview, previewRelative, "preview");
        previewMoved = true;
      } catch (error) {
        await this.storage.removeObject(archiveRelative).catch(() => undefined);
        archiveMoved = false;
        throw error;
      }

      await this.#hooks.beforeUploadDatabaseWrite?.();
      const now = this.#now().toISOString();
      const themeInternalId = existingTheme?.id ?? randomUUID();
      const storedThemeId = this.repository.insertUpload({
        themeInternalId,
        versionInternalId: randomUUID(),
        themeId: bundle.theme.id,
        slug: existingTheme?.slug ?? safeSlug(bundle.theme.id),
        displayName: bundle.theme.name,
        description: bundle.theme.description ?? null,
        author: bundle.theme.author,
        version: bundle.theme.version,
        schemaVersion: bundle.theme.schemaVersion,
        archivePath: archiveRelative,
        archiveSha256: upload.sha256,
        archiveSize: upload.size,
        previewPath: previewRelative,
        previewSha256: validation.previewSha256,
        previewSize: validation.preview.byteLength,
        manifestJson: validation.normalizedManifestJson,
        themeJson: validation.themeJson,
        licenseId: bundle.theme.rights.licenseId,
        attribution: bundle.theme.rights.attribution ?? "",
        sourceUrl: bundle.theme.rights.source ?? null,
        validationSummaryJson: JSON.stringify(validation.summary),
        now,
      });
      databaseCommitted = true;
      const detail = this.repository.adminThemeDetail(storedThemeId);
      if (!detail) throw new MarketError("DATABASE_WRITE_FAILED", "uploaded theme was not persisted", 500);
      return { theme: detail, validation: validation.summary };
    } catch (error) {
      if (databaseCommitted) {
        throw error instanceof MarketError
          ? error
          : new MarketError("UPLOAD_RESPONSE_FAILED", "uploaded theme could not be read back", 500);
      }
      const cleanupErrors: unknown[] = [];
      if (previewMoved && previewRelative) {
        await this.storage.removeObject(previewRelative).catch((cleanupError) => cleanupErrors.push(cleanupError));
      }
      if (archiveMoved && archiveRelative) {
        await this.storage.removeObject(archiveRelative).catch((cleanupError) => cleanupErrors.push(cleanupError));
      }
      if (cleanupErrors.length > 0) {
        throw new MarketError(
          "UPLOAD_ROLLBACK_FAILED",
          "upload failed and object cleanup did not complete",
          500,
        );
      }
      if (error instanceof MarketError) throw error;
      throw new MarketError("UPLOAD_FAILED", "theme upload could not be completed", 500);
    } finally {
      await this.storage.cleanupStaging(upload.directory).catch(() => undefined);
    }
  }

  listAdminThemes(): readonly AdminThemeSummary[] {
    return this.repository.listAdminThemes();
  }

  adminTheme(id: string): AdminThemeDetail {
    const detail = this.repository.adminThemeDetail(id);
    if (!detail) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
    return detail;
  }

  updateMetadata(
    id: string,
    values: { readonly displayName?: string; readonly description?: string | null },
  ): AdminThemeDetail {
    this.repository.updateMetadata(id, values, this.#now().toISOString());
    return this.adminTheme(id);
  }

  reviewRights(
    id: string,
    rightsStatus: RightsStatus,
    evidence: RightsEvidence | null,
    reviewerNote: string | null,
  ): AdminThemeDetail {
    if (rightsStatus === "verified" && !evidence) {
      throw new MarketError("RIGHTS_EVIDENCE_REQUIRED", "verified review requires evidence", 400);
    }
    if (rightsStatus !== "verified" && evidence && rightsStatus === "pending") {
      throw new MarketError("RIGHTS_EVIDENCE_UNEXPECTED", "pending review cannot include evidence", 400);
    }
    this.repository.updateRights(
      id,
      rightsStatus,
      evidence,
      reviewerNote,
      this.#now().toISOString(),
    );
    return this.adminTheme(id);
  }

  async publishTheme(id: string): Promise<AdminThemeDetail> {
    const candidate = this.repository.publishCandidate(id);
    if (!candidate.licenseId.trim() || !candidate.attribution.trim()) {
      throw new MarketError("PUBLISH_RIGHTS_DECLARATION_REQUIRED", "license and attribution are required", 409);
    }
    if (candidate.rightsStatus !== "verified" || !candidate.rightsEvidenceJson) {
      throw new MarketError("PUBLISH_RIGHTS_REQUIRED", "verified rights evidence is required", 409);
    }
    const [archiveVerification, previewVerification] = await Promise.all([
      this.storage.verifyObject(candidate.archivePath, candidate.archiveSize, candidate.archiveSha256),
      this.storage.verifyObject(candidate.previewPath, candidate.previewSize, candidate.previewSha256),
    ]);
    if (!archiveVerification.exists || !archiveVerification.sizeMatches || !archiveVerification.hashMatches ||
      !previewVerification.exists || !previewVerification.sizeMatches || !previewVerification.hashMatches) {
      throw new MarketError("PUBLISH_OBJECT_INVALID", "theme archive or preview failed integrity checks", 409);
    }

    let bundle: ValidatedThemeBundle;
    try {
      bundle = await unpackTheme(await this.storage.readObject(candidate.archivePath));
    } catch (error) {
      throw uploadValidationError(error);
    }
    const revalidation = await validateMarketBundle(
      bundle,
      candidate.archiveSha256,
      candidate.archiveSize,
      this.#policy,
    );
    if (bundle.theme.version !== candidate.version ||
      revalidation.previewSha256 !== candidate.previewSha256) {
      throw new MarketError("PUBLISH_OBJECT_INVALID", "published object identity does not match its record", 409);
    }
    this.repository.publish(id, candidate.id, this.#now().toISOString());
    return this.adminTheme(id);
  }

  withdrawTheme(id: string): AdminThemeDetail {
    this.repository.withdraw(id, this.#now().toISOString());
    return this.adminTheme(id);
  }

  async deleteDraft(id: string): Promise<void> {
    const { versions } = this.repository.deletableTheme(id);
    const trashId = randomUUID();
    const moved: Array<{ readonly objectPath: string; readonly trashPath: string }> = [];
    try {
      for (const version of versions) {
        for (const objectPath of [version.archivePath, version.previewPath]) {
          const trashPath = await this.storage.moveObjectToTrash(objectPath, trashId);
          moved.push({ objectPath, trashPath });
        }
      }
      await this.#hooks.beforeDeleteDatabaseWrite?.();
      this.repository.deleteDraftRecord(id, this.#now().toISOString());
    } catch (error) {
      const restoreErrors: unknown[] = [];
      for (const item of [...moved].reverse()) {
        await this.storage.restoreFromTrash(item.trashPath, item.objectPath)
          .catch((restoreError) => restoreErrors.push(restoreError));
      }
      if (restoreErrors.length > 0) {
        throw new MarketError(
          "DELETE_ROLLBACK_FAILED",
          "draft deletion failed and object restoration did not complete",
          500,
        );
      }
      throw error;
    }
    await this.storage.removeTrash(trashId).catch(() => undefined);
  }

  listPublicThemes(page: number, requestedPageSize: number): PublicThemeList {
    const pageSize = Math.max(1, Math.min(requestedPageSize, 50));
    return this.repository.listPublicThemes(Math.max(1, page), pageSize);
  }

  publicTheme(slug: string): PublicThemeDetail {
    const theme = this.repository.publicTheme(slug);
    if (!theme) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
    return theme;
  }

  async prepareDownload(slug: string): Promise<DownloadDescriptor> {
    const downloadable = this.repository.downloadableTheme(slug);
    if (!downloadable) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
    const size = await this.storage.fileSize(downloadable.version.archivePath);
    if (size === null || size !== downloadable.version.archiveSize) {
      throw new MarketError("DOWNLOAD_UNAVAILABLE", "theme download is unavailable", 503);
    }
    const totalDownloads = this.repository.recordDownload(
      downloadable.version.id,
      this.#now().toISOString().slice(0, 10),
    );
    return {
      relativePath: downloadable.version.archivePath,
      fileName: `${downloadable.theme.slug}-${downloadable.version.version}.ocskin`,
      size,
      contentType: "application/vnd.open-chatgpt-skin+zip",
      totalDownloads,
    };
  }

  async preparePreview(slug: string): Promise<PreviewDescriptor> {
    const downloadable = this.repository.downloadableTheme(slug);
    if (!downloadable) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
    const size = await this.storage.fileSize(downloadable.version.previewPath);
    if (size === null || size !== downloadable.version.previewSize) {
      throw new MarketError("PREVIEW_UNAVAILABLE", "theme preview is unavailable", 503);
    }
    return {
      relativePath: downloadable.version.previewPath,
      size,
      contentType: "image/webp",
    };
  }

  async health(): Promise<{ readonly database: boolean; readonly storage: boolean }> {
    const [storage] = await Promise.all([this.storage.isReady()]);
    return { database: this.repository.database.isReady(), storage };
  }
}
