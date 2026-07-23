export type ThemeStatus = "draft" | "published" | "withdrawn";
export type VersionStatus = "draft" | "published" | "withdrawn";
export type RightsStatus = "pending" | "verified" | "rejected";

export interface ValidationCheck {
  readonly name: string;
  readonly status: "passed";
  readonly detail?: string;
}

export interface ValidationSummary {
  readonly valid: true;
  readonly themeId: string;
  readonly version: string;
  readonly archiveSha256: string;
  readonly archiveSize: number;
  readonly previewSha256: string;
  readonly previewSize: number;
  readonly checks: readonly ValidationCheck[];
}

export interface RightsEvidence {
  readonly basis: "original" | "licensed" | "public-domain";
  readonly creator: string;
  readonly sourceUrl?: string;
  readonly licenseDocument?: string;
  readonly notes?: string;
}

export interface PublicThemeSummary {
  readonly slug: string;
  readonly displayName: string;
  readonly description: string | null;
  readonly author: string;
  readonly version: string;
  readonly previewUrl: string;
  readonly downloadCount: number;
  readonly publishedAt: string;
}

export interface PublicThemeDetail extends PublicThemeSummary {
  readonly themeId: string;
  readonly schemaVersion: number;
  readonly archiveSha256: string;
  readonly archiveSize: number;
  readonly licenseId: string;
  readonly attribution: string;
  readonly sourceUrl: string | null;
  readonly downloadUrl: string;
}

export interface PublicThemeList {
  readonly items: readonly PublicThemeSummary[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface AdminAuditEntry {
  readonly id: number;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface AdminThemeVersion {
  readonly id: string;
  readonly version: string;
  readonly status: VersionStatus;
  readonly schemaVersion: number;
  readonly archiveSha256: string;
  readonly archiveSize: number;
  readonly previewSha256: string;
  readonly previewSize: number;
  readonly licenseId: string;
  readonly attribution: string;
  readonly sourceUrl: string | null;
  readonly rightsStatus: RightsStatus;
  readonly rightsEvidence: RightsEvidence | null;
  readonly reviewerNote: string | null;
  readonly validationSummary: ValidationSummary;
  readonly createdAt: string;
  readonly publishedAt: string | null;
}

export interface AdminThemeSummary {
  readonly id: string;
  readonly themeId: string;
  readonly slug: string;
  readonly displayName: string;
  readonly description: string | null;
  readonly author: string;
  readonly status: ThemeStatus;
  readonly latestVersion: string;
  readonly latestRightsStatus: RightsStatus;
  readonly currentVersion: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
  readonly withdrawnAt: string | null;
}

export interface AdminThemeDetail extends Omit<AdminThemeSummary, "latestVersion" | "latestRightsStatus"> {
  readonly versions: readonly AdminThemeVersion[];
  readonly auditLog: readonly AdminAuditEntry[];
}

export interface UploadResult {
  readonly theme: AdminThemeDetail;
  readonly validation: ValidationSummary;
}

export interface AdminSessionView {
  readonly authenticated: true;
  readonly csrfToken: string;
  readonly expiresAt: string;
}

export interface HealthStatus {
  readonly status: "ok" | "degraded";
  readonly version: string;
  readonly database: "ok" | "error";
  readonly storage: "ok" | "error";
}

export interface ApiErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId: string;
    readonly validationCode?: string;
  };
}
