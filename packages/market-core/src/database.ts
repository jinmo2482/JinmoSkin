import { createHash } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MarketError } from "./errors.js";
import { MARKET_MIGRATIONS } from "./migrations/index.js";

export interface MarketDatabaseOptions {
  readonly path: string;
  readonly busyTimeoutMs?: number;
}

export interface AdminSessionRecord {
  readonly sessionHash: string;
  readonly csrfHash: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly lastSeenAt: string;
}

export interface AuditRecord {
  readonly id: number;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string | null;
  readonly metadataJson: string;
  readonly createdAt: string;
}

export interface FileOperationRecord {
  readonly id: string;
  readonly kind: "upload" | "delete";
  readonly targetId: string | null;
  readonly payloadJson: string;
  readonly createdAt: string;
}

interface MigrationRow {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new MarketError("DATABASE_ROW_INVALID", `invalid database field: ${field}`, 500);
  }
  return value;
}

function nullableText(value: unknown, field: string): string | null {
  if (value === null) return null;
  return text(value, field);
}

function integer(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new MarketError("DATABASE_ROW_INVALID", `invalid database field: ${field}`, 500);
  }
  return value;
}

function migrationChecksum(sql: string): string {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}

function assertSafeAuditMetadata(metadata: Readonly<Record<string, unknown>>): string {
  const forbiddenKey = /password|cookie|session|csrf|(?:^|_)token|secret|environment|file_?content|rights_?evidence/i;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (forbiddenKey.test(key)) {
        throw new MarketError("AUDIT_METADATA_UNSAFE", "audit metadata contains a forbidden field", 500);
      }
      visit(child);
    }
  };
  visit(metadata);
  const json = JSON.stringify(metadata);
  if (Buffer.byteLength(json, "utf8") > 4096) {
    throw new MarketError("AUDIT_METADATA_TOO_LARGE", "audit metadata is too large", 500);
  }
  return json;
}

export class MarketDatabase {
  public readonly path: string;
  public readonly connection: DatabaseSync;

  constructor(options: MarketDatabaseOptions) {
    this.path = options.path === ":memory:" ? options.path : resolve(options.path);
    if (this.path !== ":memory:") {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      chmodSync(dirname(this.path), 0o700);
    }
    this.connection = new DatabaseSync(this.path, {
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
      enableForeignKeyConstraints: true,
      timeout: options.busyTimeoutMs ?? 5_000,
    });
    if (this.path !== ":memory:") chmodSync(this.path, 0o600);
    this.connection.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = ${Math.max(1, Math.min(options.busyTimeoutMs ?? 5_000, 60_000))};
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA trusted_schema = OFF;
    `);
  }

  migrate(now: string = new Date().toISOString()): void {
    this.connection.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL CHECK (length(checksum) = 64),
        applied_at TEXT NOT NULL
      ) STRICT;
    `);
    const rows = this.connection.prepare(
      "SELECT version, name, checksum FROM schema_migrations ORDER BY version",
    ).all().map((row): MigrationRow => ({
      version: integer(row.version, "schema_migrations.version"),
      name: text(row.name, "schema_migrations.name"),
      checksum: text(row.checksum, "schema_migrations.checksum"),
    }));
    const knownVersions = new Set(MARKET_MIGRATIONS.map((migration) => migration.version));
    for (const row of rows) {
      const migration = MARKET_MIGRATIONS.find((item) => item.version === row.version);
      if (!migration || !knownVersions.has(row.version)) {
        throw new MarketError(
          "DATABASE_SCHEMA_NEWER",
          `database migration ${row.version} is not supported by this build`,
          500,
        );
      }
      if (migration.name !== row.name || migrationChecksum(migration.sql) !== row.checksum) {
        throw new MarketError(
          "DATABASE_MIGRATION_CHANGED",
          `database migration ${row.version} checksum does not match`,
          500,
        );
      }
    }
    for (const migration of MARKET_MIGRATIONS) {
      if (rows.some((row) => row.version === migration.version)) continue;
      this.transaction(() => {
        this.connection.exec(migration.sql);
        this.connection.prepare(
          "INSERT INTO schema_migrations(version, name, checksum, applied_at) VALUES (?, ?, ?, ?)",
        ).run(migration.version, migration.name, migrationChecksum(migration.sql), now);
      });
    }
  }

  transaction<T>(operation: () => T): T {
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      if (result instanceof Promise) {
        throw new MarketError(
          "DATABASE_ASYNC_TRANSACTION_FORBIDDEN",
          "database transactions must not contain asynchronous work",
          500,
        );
      }
      this.connection.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.connection.exec("ROLLBACK");
      } catch {
        // Preserve the operation error; a failed rollback makes the connection
        // unusable and will be caught by readiness checks.
      }
      throw error;
    }
  }

  createSession(record: AdminSessionRecord): void {
    this.connection.prepare(`
      INSERT INTO admin_sessions(
        session_hash, csrf_hash, created_at, expires_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?)
    `).run(
      record.sessionHash,
      record.csrfHash,
      record.createdAt,
      record.expiresAt,
      record.lastSeenAt,
    );
  }

  getSession(sessionHash: string): AdminSessionRecord | null {
    const row = this.connection.prepare(`
      SELECT session_hash, csrf_hash, created_at, expires_at, last_seen_at
      FROM admin_sessions WHERE session_hash = ?
    `).get(sessionHash);
    if (!row) return null;
    return {
      sessionHash: text(row.session_hash, "admin_sessions.session_hash"),
      csrfHash: text(row.csrf_hash, "admin_sessions.csrf_hash"),
      createdAt: text(row.created_at, "admin_sessions.created_at"),
      expiresAt: text(row.expires_at, "admin_sessions.expires_at"),
      lastSeenAt: text(row.last_seen_at, "admin_sessions.last_seen_at"),
    };
  }

  touchSession(sessionHash: string, lastSeenAt: string): void {
    this.connection.prepare(
      "UPDATE admin_sessions SET last_seen_at = ? WHERE session_hash = ?",
    ).run(lastSeenAt, sessionHash);
  }

  deleteSession(sessionHash: string): void {
    this.connection.prepare("DELETE FROM admin_sessions WHERE session_hash = ?").run(sessionHash);
  }

  cleanupExpiredSessions(now: string): number {
    return Number(this.connection.prepare(
      "DELETE FROM admin_sessions WHERE expires_at <= ?",
    ).run(now).changes);
  }

  appendAudit(
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Readonly<Record<string, unknown>>,
    createdAt: string,
  ): number {
    const result = this.connection.prepare(`
      INSERT INTO audit_log(action, target_type, target_id, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(action, targetType, targetId, assertSafeAuditMetadata(metadata), createdAt);
    return Number(result.lastInsertRowid);
  }

  createFileOperation(
    id: string,
    kind: "upload" | "delete",
    targetId: string | null,
    payload: Readonly<Record<string, unknown>>,
    createdAt: string,
  ): void {
    const payloadJson = JSON.stringify(payload);
    if (Buffer.byteLength(payloadJson, "utf8") > 64 * 1024) {
      throw new MarketError("FILE_OPERATION_INTENT_TOO_LARGE", "file operation intent is too large", 500);
    }
    this.transaction(() => {
      this.connection.prepare(`
        INSERT INTO file_operations(id, kind, target_id, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, kind, targetId, payloadJson, createdAt);
    });
  }

  deleteFileOperation(id: string): void {
    this.connection.prepare("DELETE FROM file_operations WHERE id = ?").run(id);
  }

  listFileOperations(): readonly FileOperationRecord[] {
    return this.connection.prepare(`
      SELECT id, kind, target_id, payload_json, created_at
      FROM file_operations ORDER BY created_at, id
    `).all().map((row) => {
      const kind = text(row.kind, "file_operations.kind");
      if (kind !== "upload" && kind !== "delete") {
        throw new MarketError("DATABASE_ROW_INVALID", "invalid database field: file_operations.kind", 500);
      }
      return {
        id: text(row.id, "file_operations.id"),
        kind,
        targetId: nullableText(row.target_id, "file_operations.target_id"),
        payloadJson: text(row.payload_json, "file_operations.payload_json"),
        createdAt: text(row.created_at, "file_operations.created_at"),
      };
    });
  }

  listAudit(targetType: string, targetId: string, limit: number = 50): readonly AuditRecord[] {
    return this.connection.prepare(`
      SELECT id, action, target_type, target_id, metadata_json, created_at
      FROM audit_log
      WHERE target_type = ? AND target_id = ?
      ORDER BY id DESC LIMIT ?
    `).all(targetType, targetId, Math.max(1, Math.min(limit, 100))).map((row) => ({
      id: integer(row.id, "audit_log.id"),
      action: text(row.action, "audit_log.action"),
      targetType: text(row.target_type, "audit_log.target_type"),
      targetId: nullableText(row.target_id, "audit_log.target_id"),
      metadataJson: text(row.metadata_json, "audit_log.metadata_json"),
      createdAt: text(row.created_at, "audit_log.created_at"),
    }));
  }

  isReady(): boolean {
    try {
      const row = this.connection.prepare("SELECT 1 AS ok").get();
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  journalMode(): string {
    const row = this.connection.prepare("PRAGMA journal_mode").get();
    return text(row?.journal_mode, "journal_mode");
  }

  foreignKeysEnabled(): boolean {
    const row = this.connection.prepare("PRAGMA foreign_keys").get();
    return row?.foreign_keys === 1;
  }

  close(): void {
    this.connection.close();
  }
}
