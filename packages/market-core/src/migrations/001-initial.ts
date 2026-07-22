export const INITIAL_MARKET_MIGRATION = {
  version: 1,
  name: "initial_market_schema",
  sql: `
CREATE TABLE themes (
  id TEXT PRIMARY KEY,
  theme_id TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  description TEXT,
  author TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'withdrawn')),
  current_version_id TEXT REFERENCES theme_versions(id) DEFERRABLE INITIALLY DEFERRED,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  withdrawn_at TEXT
) STRICT;

CREATE TABLE theme_versions (
  id TEXT PRIMARY KEY,
  theme_fk TEXT NOT NULL REFERENCES themes(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'withdrawn')),
  schema_version INTEGER NOT NULL,
  archive_path TEXT NOT NULL UNIQUE,
  archive_sha256 TEXT NOT NULL UNIQUE CHECK (length(archive_sha256) = 64),
  archive_size INTEGER NOT NULL CHECK (archive_size BETWEEN 1 AND 33554432),
  preview_path TEXT NOT NULL UNIQUE,
  preview_sha256 TEXT NOT NULL CHECK (length(preview_sha256) = 64),
  preview_size INTEGER NOT NULL CHECK (preview_size BETWEEN 1 AND 2097152),
  manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
  theme_json TEXT NOT NULL CHECK (json_valid(theme_json)),
  license_id TEXT NOT NULL,
  attribution TEXT NOT NULL,
  source_url TEXT,
  rights_status TEXT NOT NULL CHECK (rights_status IN ('pending', 'verified', 'rejected')),
  rights_evidence_json TEXT CHECK (rights_evidence_json IS NULL OR json_valid(rights_evidence_json)),
  reviewer_note TEXT,
  validation_summary_json TEXT NOT NULL CHECK (json_valid(validation_summary_json)),
  created_at TEXT NOT NULL,
  published_at TEXT,
  withdrawn_at TEXT,
  UNIQUE (theme_fk, version)
) STRICT;

CREATE INDEX theme_versions_theme_created
  ON theme_versions(theme_fk, created_at DESC);
CREATE INDEX themes_public
  ON themes(status, published_at DESC);

CREATE TABLE downloads (
  theme_version_id TEXT NOT NULL REFERENCES theme_versions(id) ON DELETE CASCADE,
  download_date TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  PRIMARY KEY (theme_version_id, download_date)
) STRICT;

CREATE TABLE admin_sessions (
  session_hash TEXT PRIMARY KEY CHECK (length(session_hash) = 64),
  csrf_hash TEXT NOT NULL CHECK (length(csrf_hash) = 64),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
) STRICT;

CREATE INDEX admin_sessions_expiry ON admin_sessions(expires_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX audit_log_target
  ON audit_log(target_type, target_id, created_at DESC);
`,
} as const;
