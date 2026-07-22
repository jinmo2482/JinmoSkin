import type {
  AdminAuditEntry,
  AdminThemeDetail,
  AdminThemeSummary,
  AdminThemeVersion,
  PublicThemeDetail,
  PublicThemeList,
  RightsEvidence,
  RightsStatus,
  ThemeStatus,
  ValidationSummary,
  VersionStatus,
} from "./contracts.js";
import { MarketDatabase } from "./database.js";
import { MarketError } from "./errors.js";

export const MARKET_MAX_VERSIONS_PER_THEME = 32;

export interface ThemeRow {
  readonly id: string;
  readonly themeId: string;
  readonly slug: string;
  readonly displayName: string;
  readonly description: string | null;
  readonly author: string;
  readonly status: ThemeStatus;
  readonly currentVersionId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
  readonly withdrawnAt: string | null;
}

export interface VersionRow {
  readonly id: string;
  readonly themeFk: string;
  readonly version: string;
  readonly status: VersionStatus;
  readonly schemaVersion: number;
  readonly archivePath: string;
  readonly archiveSha256: string;
  readonly archiveSize: number;
  readonly previewPath: string;
  readonly previewSha256: string;
  readonly previewSize: number;
  readonly manifestJson: string;
  readonly themeJson: string;
  readonly licenseId: string;
  readonly attribution: string;
  readonly sourceUrl: string | null;
  readonly rightsStatus: RightsStatus;
  readonly rightsEvidenceJson: string | null;
  readonly reviewerNote: string | null;
  readonly validationSummaryJson: string;
  readonly createdAt: string;
  readonly publishedAt: string | null;
  readonly withdrawnAt: string | null;
}

export interface InsertUploadRecord {
  readonly themeInternalId: string;
  readonly versionInternalId: string;
  readonly themeId: string;
  readonly slug: string;
  readonly displayName: string;
  readonly description: string | null;
  readonly author: string;
  readonly version: string;
  readonly schemaVersion: number;
  readonly archivePath: string;
  readonly archiveSha256: string;
  readonly archiveSize: number;
  readonly previewPath: string;
  readonly previewSha256: string;
  readonly previewSize: number;
  readonly manifestJson: string;
  readonly themeJson: string;
  readonly licenseId: string;
  readonly attribution: string;
  readonly sourceUrl: string | null;
  readonly validationSummaryJson: string;
  readonly now: string;
}

export interface DownloadRecord {
  readonly theme: ThemeRow;
  readonly version: VersionRow;
}

function stringValue(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new MarketError("DATABASE_ROW_INVALID", `invalid database field: ${field}`, 500);
  }
  return value;
}

function nullableString(value: unknown, field: string): string | null {
  return value === null ? null : stringValue(value, field);
}

function integerValue(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new MarketError("DATABASE_ROW_INVALID", `invalid database field: ${field}`, 500);
  }
  return value;
}

function parseJson<T>(value: string, field: string): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new MarketError("DATABASE_ROW_INVALID", `invalid JSON database field: ${field}`, 500);
  }
}

function themeRow(row: Record<string, unknown>): ThemeRow {
  return {
    id: stringValue(row.id, "themes.id"),
    themeId: stringValue(row.theme_id, "themes.theme_id"),
    slug: stringValue(row.slug, "themes.slug"),
    displayName: stringValue(row.display_name, "themes.display_name"),
    description: nullableString(row.description, "themes.description"),
    author: stringValue(row.author, "themes.author"),
    status: stringValue(row.status, "themes.status") as ThemeStatus,
    currentVersionId: nullableString(row.current_version_id, "themes.current_version_id"),
    createdAt: stringValue(row.created_at, "themes.created_at"),
    updatedAt: stringValue(row.updated_at, "themes.updated_at"),
    publishedAt: nullableString(row.published_at, "themes.published_at"),
    withdrawnAt: nullableString(row.withdrawn_at, "themes.withdrawn_at"),
  };
}

function versionRow(row: Record<string, unknown>): VersionRow {
  return {
    id: stringValue(row.id, "theme_versions.id"),
    themeFk: stringValue(row.theme_fk, "theme_versions.theme_fk"),
    version: stringValue(row.version, "theme_versions.version"),
    status: stringValue(row.status, "theme_versions.status") as VersionStatus,
    schemaVersion: integerValue(row.schema_version, "theme_versions.schema_version"),
    archivePath: stringValue(row.archive_path, "theme_versions.archive_path"),
    archiveSha256: stringValue(row.archive_sha256, "theme_versions.archive_sha256"),
    archiveSize: integerValue(row.archive_size, "theme_versions.archive_size"),
    previewPath: stringValue(row.preview_path, "theme_versions.preview_path"),
    previewSha256: stringValue(row.preview_sha256, "theme_versions.preview_sha256"),
    previewSize: integerValue(row.preview_size, "theme_versions.preview_size"),
    manifestJson: stringValue(row.manifest_json, "theme_versions.manifest_json"),
    themeJson: stringValue(row.theme_json, "theme_versions.theme_json"),
    licenseId: stringValue(row.license_id, "theme_versions.license_id"),
    attribution: stringValue(row.attribution, "theme_versions.attribution"),
    sourceUrl: nullableString(row.source_url, "theme_versions.source_url"),
    rightsStatus: stringValue(row.rights_status, "theme_versions.rights_status") as RightsStatus,
    rightsEvidenceJson: nullableString(row.rights_evidence_json, "theme_versions.rights_evidence_json"),
    reviewerNote: nullableString(row.reviewer_note, "theme_versions.reviewer_note"),
    validationSummaryJson: stringValue(row.validation_summary_json, "theme_versions.validation_summary_json"),
    createdAt: stringValue(row.created_at, "theme_versions.created_at"),
    publishedAt: nullableString(row.published_at, "theme_versions.published_at"),
    withdrawnAt: nullableString(row.withdrawn_at, "theme_versions.withdrawn_at"),
  };
}

function adminVersion(row: VersionRow): AdminThemeVersion {
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    schemaVersion: row.schemaVersion,
    archiveSha256: row.archiveSha256,
    archiveSize: row.archiveSize,
    previewSha256: row.previewSha256,
    previewSize: row.previewSize,
    licenseId: row.licenseId,
    attribution: row.attribution,
    sourceUrl: row.sourceUrl,
    rightsStatus: row.rightsStatus,
    rightsEvidence: row.rightsEvidenceJson ? parseJson<RightsEvidence>(row.rightsEvidenceJson, "rights_evidence_json") : null,
    reviewerNote: row.reviewerNote,
    validationSummary: parseJson<ValidationSummary>(row.validationSummaryJson, "validation_summary_json"),
    createdAt: row.createdAt,
    publishedAt: row.publishedAt,
  };
}

export class MarketRepository {
  constructor(public readonly database: MarketDatabase) {}

  findThemeById(id: string): ThemeRow | null {
    const row = this.database.connection.prepare("SELECT * FROM themes WHERE id = ?").get(id);
    return row ? themeRow(row) : null;
  }

  findThemeByThemeId(themeId: string): ThemeRow | null {
    const row = this.database.connection.prepare("SELECT * FROM themes WHERE theme_id = ?").get(themeId);
    return row ? themeRow(row) : null;
  }

  findThemeBySlug(slug: string): ThemeRow | null {
    const row = this.database.connection.prepare("SELECT * FROM themes WHERE slug = ?").get(slug);
    return row ? themeRow(row) : null;
  }

  findVersionById(id: string): VersionRow | null {
    const row = this.database.connection.prepare("SELECT * FROM theme_versions WHERE id = ?").get(id);
    return row ? versionRow(row) : null;
  }

  findVersionByIdentity(themeFk: string, version: string): VersionRow | null {
    const row = this.database.connection.prepare(
      "SELECT * FROM theme_versions WHERE theme_fk = ? AND version = ?",
    ).get(themeFk, version);
    return row ? versionRow(row) : null;
  }

  findVersionByArchiveHash(hash: string): VersionRow | null {
    const row = this.database.connection.prepare(
      "SELECT * FROM theme_versions WHERE archive_sha256 = ?",
    ).get(hash);
    return row ? versionRow(row) : null;
  }

  latestVersion(themeFk: string): VersionRow | null {
    const row = this.database.connection.prepare(`
      SELECT * FROM theme_versions WHERE theme_fk = ?
      ORDER BY created_at DESC, rowid DESC LIMIT 1
    `).get(themeFk);
    return row ? versionRow(row) : null;
  }

  versions(themeFk: string): readonly VersionRow[] {
    return this.database.connection.prepare(`
      SELECT * FROM theme_versions WHERE theme_fk = ?
      ORDER BY created_at DESC, rowid DESC
    `).all(themeFk).map(versionRow);
  }

  insertUpload(record: InsertUploadRecord, operationId: string): string {
    return this.database.transaction(() => {
      let theme = this.findThemeByThemeId(record.themeId);
      if (!theme) {
        this.database.connection.prepare(`
          INSERT INTO themes(
            id, theme_id, slug, display_name, description, author, status,
            current_version_id, created_at, updated_at, published_at, withdrawn_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?, NULL, NULL)
        `).run(
          record.themeInternalId,
          record.themeId,
          record.slug,
          record.displayName,
          record.description,
          record.author,
          record.now,
          record.now,
        );
        theme = this.findThemeById(record.themeInternalId);
      }
      if (!theme) throw new MarketError("DATABASE_WRITE_FAILED", "failed to create theme", 500);
      if (this.findVersionByIdentity(theme.id, record.version)) {
        throw new MarketError("THEME_VERSION_EXISTS", "theme version already exists", 409);
      }
      if (this.findVersionByArchiveHash(record.archiveSha256)) {
        throw new MarketError("THEME_ARCHIVE_EXISTS", "theme archive already exists", 409);
      }
      const versionCount = integerValue(this.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM theme_versions WHERE theme_fk = ?",
      ).get(theme.id)?.count, "theme_versions.count");
      if (versionCount >= MARKET_MAX_VERSIONS_PER_THEME) {
        throw new MarketError(
          "THEME_VERSION_LIMIT",
          `a theme may contain at most ${MARKET_MAX_VERSIONS_PER_THEME} versions`,
          409,
        );
      }
      this.database.connection.prepare(`
        INSERT INTO theme_versions(
          id, theme_fk, version, status, schema_version,
          archive_path, archive_sha256, archive_size,
          preview_path, preview_sha256, preview_size,
          manifest_json, theme_json, license_id, attribution, source_url,
          rights_status, rights_evidence_json, reviewer_note,
          validation_summary_json, created_at, published_at, withdrawn_at
        ) VALUES (
          ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          'pending', NULL, NULL, ?, ?, NULL, NULL
        )
      `).run(
        record.versionInternalId,
        theme.id,
        record.version,
        record.schemaVersion,
        record.archivePath,
        record.archiveSha256,
        record.archiveSize,
        record.previewPath,
        record.previewSha256,
        record.previewSize,
        record.manifestJson,
        record.themeJson,
        record.licenseId,
        record.attribution,
        record.sourceUrl,
        record.validationSummaryJson,
        record.now,
      );
      this.database.connection.prepare(
        "UPDATE themes SET updated_at = ? WHERE id = ?",
      ).run(record.now, theme.id);
      this.database.appendAudit(
        "theme.upload",
        "theme",
        theme.id,
        {
          version: record.version,
          validation: "passed",
          archiveSha256: record.archiveSha256,
          archiveSize: record.archiveSize,
        },
        record.now,
      );
      const cleared = this.database.connection.prepare(
        "DELETE FROM file_operations WHERE id = ? AND kind = 'upload'",
      ).run(operationId);
      if (Number(cleared.changes) !== 1) {
        throw new MarketError(
          "FILE_OPERATION_INTENT_MISSING",
          "upload file operation intent is missing",
          500,
        );
      }
      return theme.id;
    });
  }

  listAdminThemes(): readonly AdminThemeSummary[] {
    const rows = this.database.connection.prepare(`
      SELECT t.*,
        lv.version AS latest_version,
        lv.rights_status AS latest_rights_status,
        cv.version AS current_version
      FROM themes t
      JOIN theme_versions lv ON lv.id = (
        SELECT id FROM theme_versions
        WHERE theme_fk = t.id ORDER BY created_at DESC, rowid DESC LIMIT 1
      )
      LEFT JOIN theme_versions cv ON cv.id = t.current_version_id
      ORDER BY t.updated_at DESC, t.id
    `).all();
    return rows.map((row) => {
      const theme = themeRow(row);
      return {
        id: theme.id,
        themeId: theme.themeId,
        slug: theme.slug,
        displayName: theme.displayName,
        description: theme.description,
        author: theme.author,
        status: theme.status,
        latestVersion: stringValue(row.latest_version, "latest_version"),
        latestRightsStatus: stringValue(row.latest_rights_status, "latest_rights_status") as RightsStatus,
        currentVersion: nullableString(row.current_version, "current_version"),
        createdAt: theme.createdAt,
        updatedAt: theme.updatedAt,
        publishedAt: theme.publishedAt,
        withdrawnAt: theme.withdrawnAt,
      };
    });
  }

  adminThemeDetail(id: string): AdminThemeDetail | null {
    const theme = this.findThemeById(id);
    if (!theme) return null;
    const versions = this.versions(id);
    const auditLog: AdminAuditEntry[] = this.database.listAudit("theme", id).map((entry) => ({
      id: entry.id,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      metadata: parseJson<Record<string, unknown>>(entry.metadataJson, "metadata_json"),
      createdAt: entry.createdAt,
    }));
    return {
      id: theme.id,
      themeId: theme.themeId,
      slug: theme.slug,
      displayName: theme.displayName,
      description: theme.description,
      author: theme.author,
      status: theme.status,
      currentVersion: theme.currentVersionId
        ? this.findVersionById(theme.currentVersionId)?.version ?? null
        : null,
      createdAt: theme.createdAt,
      updatedAt: theme.updatedAt,
      publishedAt: theme.publishedAt,
      withdrawnAt: theme.withdrawnAt,
      versions: versions.map(adminVersion),
      auditLog,
    };
  }

  updateMetadata(
    id: string,
    values: { readonly displayName?: string; readonly description?: string | null },
    now: string,
  ): void {
    this.database.transaction(() => {
      const theme = this.findThemeById(id);
      if (!theme) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
      this.database.connection.prepare(`
        UPDATE themes SET display_name = ?, description = ?, updated_at = ? WHERE id = ?
      `).run(
        values.displayName ?? theme.displayName,
        values.description === undefined ? theme.description : values.description,
        now,
        id,
      );
      this.database.appendAudit(
        "theme.metadata.update",
        "theme",
        id,
        { fields: Object.keys(values).sort() },
        now,
      );
    });
  }

  updateRights(
    id: string,
    rightsStatus: RightsStatus,
    evidence: RightsEvidence | null,
    reviewerNote: string | null,
    now: string,
  ): void {
    this.database.transaction(() => {
      const theme = this.findThemeById(id);
      if (!theme) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
      const version = this.latestVersion(id);
      if (!version) throw new MarketError("THEME_VERSION_NOT_FOUND", "theme version was not found", 404);
      if (version.status !== "draft") {
        throw new MarketError("RIGHTS_REVIEW_LOCKED", "published rights review is immutable", 409);
      }
      this.database.connection.prepare(`
        UPDATE theme_versions
        SET rights_status = ?, rights_evidence_json = ?, reviewer_note = ?
        WHERE id = ?
      `).run(rightsStatus, evidence ? JSON.stringify(evidence) : null, reviewerNote, version.id);
      this.database.connection.prepare("UPDATE themes SET updated_at = ? WHERE id = ?").run(now, id);
      this.database.appendAudit(
        "theme.rights.review",
        "theme",
        id,
        {
          version: version.version,
          rightsStatus,
          evidenceFields: evidence ? Object.keys(evidence).sort() : [],
          reviewerNotePresent: Boolean(reviewerNote),
        },
        now,
      );
    });
  }

  publishCandidate(id: string): VersionRow {
    const theme = this.findThemeById(id);
    if (!theme) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
    const latest = this.latestVersion(id);
    if (!latest) throw new MarketError("THEME_VERSION_NOT_FOUND", "theme version was not found", 404);
    if (latest.status === "draft" || latest.status === "withdrawn") return latest;
    if (theme.currentVersionId) {
      const current = this.findVersionById(theme.currentVersionId);
      if (current) return current;
    }
    return latest;
  }

  publish(id: string, candidateId: string, now: string): boolean {
    return this.database.transaction(() => {
      const theme = this.findThemeById(id);
      const candidate = this.findVersionById(candidateId);
      if (!theme || !candidate || candidate.themeFk !== id) {
        throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
      }
      if (theme.status === "published" && theme.currentVersionId === candidate.id &&
        candidate.status === "published") {
        this.database.appendAudit(
          "theme.publish",
          "theme",
          id,
          { version: candidate.version, result: "noop" },
          now,
        );
        return false;
      }
      const latest = this.latestVersion(id);
      if (!latest || latest.id !== candidate.id) {
        throw new MarketError("THEME_VERSION_CHANGED", "publish candidate changed", 409);
      }
      if (candidate.rightsStatus !== "verified" || !candidate.rightsEvidenceJson) {
        throw new MarketError("PUBLISH_RIGHTS_REQUIRED", "verified rights evidence is required", 409);
      }
      if (theme.currentVersionId && theme.currentVersionId !== candidate.id) {
        this.database.connection.prepare(`
          UPDATE theme_versions
          SET status = 'withdrawn', withdrawn_at = ?
          WHERE id = ? AND status = 'published'
        `).run(now, theme.currentVersionId);
      }
      this.database.connection.prepare(`
        UPDATE theme_versions
        SET status = 'published', published_at = COALESCE(published_at, ?), withdrawn_at = NULL
        WHERE id = ?
      `).run(now, candidate.id);
      this.database.connection.prepare(`
        UPDATE themes SET
          status = 'published', current_version_id = ?, updated_at = ?,
          published_at = COALESCE(published_at, ?), withdrawn_at = NULL
        WHERE id = ?
      `).run(candidate.id, now, now, id);
      this.database.appendAudit(
        "theme.publish",
        "theme",
        id,
        { version: candidate.version, result: "published" },
        now,
      );
      return true;
    });
  }

  withdraw(id: string, now: string): boolean {
    return this.database.transaction(() => {
      const theme = this.findThemeById(id);
      if (!theme) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
      if (theme.status === "withdrawn") {
        this.database.appendAudit("theme.withdraw", "theme", id, { result: "noop" }, now);
        return false;
      }
      if (theme.status !== "published" || !theme.currentVersionId) {
        throw new MarketError("THEME_NOT_PUBLISHED", "only a published theme can be withdrawn", 409);
      }
      const current = this.findVersionById(theme.currentVersionId);
      this.database.connection.prepare(`
        UPDATE theme_versions SET status = 'withdrawn', withdrawn_at = ? WHERE id = ?
      `).run(now, theme.currentVersionId);
      this.database.connection.prepare(`
        UPDATE themes SET status = 'withdrawn', updated_at = ?, withdrawn_at = ? WHERE id = ?
      `).run(now, now, id);
      this.database.appendAudit(
        "theme.withdraw",
        "theme",
        id,
        { version: current?.version ?? null, result: "withdrawn" },
        now,
      );
      return true;
    });
  }

  deletableTheme(id: string): { readonly theme: ThemeRow; readonly versions: readonly VersionRow[] } {
    const theme = this.findThemeById(id);
    if (!theme) throw new MarketError("THEME_NOT_FOUND", "theme was not found", 404);
    const versions = this.versions(id);
    if (theme.status !== "draft" || theme.publishedAt !== null ||
      versions.some((version) => version.publishedAt !== null || version.status !== "draft")) {
      throw new MarketError(
        "THEME_DELETE_FORBIDDEN",
        "a theme that has been published cannot be physically deleted",
        409,
      );
    }
    return { theme, versions };
  }

  deleteDraftRecord(id: string, expectedVersionIds: readonly string[], now: string): void {
    this.database.transaction(() => {
      const current = this.deletableTheme(id);
      const actualIds = current.versions.map((version) => version.id).sort();
      const expectedIds = [...expectedVersionIds].sort();
      if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
        throw new MarketError(
          "THEME_VERSION_CHANGED",
          "theme versions changed while the draft was being deleted",
          409,
        );
      }
      this.database.connection.prepare("DELETE FROM themes WHERE id = ?").run(id);
      this.database.appendAudit(
        "theme.delete",
        "theme",
        id,
        { result: "deleted-draft" },
        now,
      );
    });
  }

  listPublicThemes(page: number, pageSize: number): PublicThemeList {
    const totalRow = this.database.connection.prepare(
      "SELECT COUNT(*) AS count FROM themes WHERE status = 'published'",
    ).get();
    const total = integerValue(totalRow?.count, "public_theme_count");
    const rows = this.database.connection.prepare(`
      SELECT t.slug, t.display_name, t.description, t.author, t.published_at,
        v.version,
        COALESCE((SELECT SUM(d.count) FROM downloads d WHERE d.theme_version_id = v.id), 0) AS download_count
      FROM themes t
      JOIN theme_versions v ON v.id = t.current_version_id
      WHERE t.status = 'published' AND v.status = 'published'
      ORDER BY t.published_at DESC, t.id
      LIMIT ? OFFSET ?
    `).all(pageSize, (page - 1) * pageSize);
    return {
      items: rows.map((row) => ({
        slug: stringValue(row.slug, "themes.slug"),
        displayName: stringValue(row.display_name, "themes.display_name"),
        description: nullableString(row.description, "themes.description"),
        author: stringValue(row.author, "themes.author"),
        version: stringValue(row.version, "theme_versions.version"),
        previewUrl: `/api/themes/${encodeURIComponent(stringValue(row.slug, "themes.slug"))}/preview`,
        downloadCount: integerValue(row.download_count, "download_count"),
        publishedAt: stringValue(row.published_at, "themes.published_at"),
      })),
      page,
      pageSize,
      total,
    };
  }

  publicTheme(slug: string): PublicThemeDetail | null {
    const row = this.database.connection.prepare(`
      SELECT t.theme_id, t.slug, t.display_name, t.description, t.author, t.published_at,
        v.version, v.schema_version, v.archive_sha256, v.archive_size,
        v.license_id, v.attribution, v.source_url,
        COALESCE((SELECT SUM(d.count) FROM downloads d WHERE d.theme_version_id = v.id), 0) AS download_count
      FROM themes t
      JOIN theme_versions v ON v.id = t.current_version_id
      WHERE t.slug = ? AND t.status = 'published' AND v.status = 'published'
    `).get(slug);
    if (!row) return null;
    const safeSlug = stringValue(row.slug, "themes.slug");
    return {
      themeId: stringValue(row.theme_id, "themes.theme_id"),
      slug: safeSlug,
      displayName: stringValue(row.display_name, "themes.display_name"),
      description: nullableString(row.description, "themes.description"),
      author: stringValue(row.author, "themes.author"),
      version: stringValue(row.version, "theme_versions.version"),
      schemaVersion: integerValue(row.schema_version, "theme_versions.schema_version"),
      archiveSha256: stringValue(row.archive_sha256, "theme_versions.archive_sha256"),
      archiveSize: integerValue(row.archive_size, "theme_versions.archive_size"),
      licenseId: stringValue(row.license_id, "theme_versions.license_id"),
      attribution: stringValue(row.attribution, "theme_versions.attribution"),
      sourceUrl: nullableString(row.source_url, "theme_versions.source_url"),
      previewUrl: `/api/themes/${encodeURIComponent(safeSlug)}/preview`,
      downloadUrl: `/api/themes/${encodeURIComponent(safeSlug)}/download`,
      downloadCount: integerValue(row.download_count, "download_count"),
      publishedAt: stringValue(row.published_at, "themes.published_at"),
    };
  }

  downloadableTheme(slug: string): DownloadRecord | null {
    const row = this.database.connection.prepare(`
      SELECT v.id AS version_id
      FROM themes t JOIN theme_versions v ON v.id = t.current_version_id
      WHERE t.slug = ? AND t.status = 'published' AND v.status = 'published'
    `).get(slug);
    if (!row) return null;
    const theme = this.findThemeBySlug(slug);
    const version = this.findVersionById(stringValue(row.version_id, "version_id"));
    return theme && version ? { theme, version } : null;
  }

  recordDownload(versionId: string, date: string): number {
    return this.database.transaction(() => {
      this.database.connection.prepare(`
        INSERT INTO downloads(theme_version_id, download_date, count)
        VALUES (?, ?, 1)
        ON CONFLICT(theme_version_id, download_date)
        DO UPDATE SET count = count + 1
      `).run(versionId, date);
      const row = this.database.connection.prepare(
        "SELECT SUM(count) AS count FROM downloads WHERE theme_version_id = ?",
      ).get(versionId);
      return integerValue(row?.count, "download_count");
    });
  }
}
