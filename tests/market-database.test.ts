import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { stat } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { MarketDatabase } from "@open-chatgpt-skin/market-core";
import { createMarketFixture } from "./helpers/market-fixture.js";

describe("JinmoSkin market database", () => {
  it("applies explicit migrations once and preserves WAL and foreign keys", async () => {
    const fixture = await createMarketFixture();
    try {
      fixture.database.migrate();
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM schema_migrations",
      ).get()?.count).toBe(2);
      expect(fixture.database.journalMode()).toBe("wal");
      expect(fixture.database.foreignKeysEnabled()).toBe(true);
      expect(fixture.database.connection.prepare("PRAGMA synchronous").get()?.synchronous).toBe(2);
      expect(fixture.database.path).toBe(join(fixture.root, "market.sqlite"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rolls back failed transactions", async () => {
    const fixture = await createMarketFixture();
    try {
      expect(() => fixture.database.transaction(() => {
        fixture.database.connection.prepare(`
          INSERT INTO audit_log(action, target_type, target_id, metadata_json, created_at)
          VALUES ('test', 'test', NULL, '{}', '2026-01-01T00:00:00.000Z')
        `).run();
        throw new Error("rollback");
      })).toThrow("rollback");
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM audit_log",
      ).get()?.count).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it("enforces foreign keys and unique theme versions", async () => {
    const fixture = await createMarketFixture();
    try {
      expect(() => fixture.database.connection.prepare(`
        INSERT INTO downloads(theme_version_id, download_date, count)
        VALUES ('missing', '2026-01-01', 1)
      `).run()).toThrow();
      await fixture.service.uploadTheme(fixture.archive);
      await expect(fixture.service.uploadTheme(fixture.archive))
        .rejects.toMatchObject({ code: "THEME_VERSION_EXISTS" });
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects asynchronous transaction callbacks", async () => {
    const fixture = await createMarketFixture();
    try {
      expect(() => fixture.database.transaction(() => Promise.resolve()))
        .toThrowError(expect.objectContaining({ code: "DATABASE_ASYNC_TRANSACTION_FORBIDDEN" }));
    } finally {
      await fixture.cleanup();
    }
  });

  it("returns SQLITE_BUSY after a short timeout and remains writable after lock release", async () => {
    const fixture = await createMarketFixture();
    const busyTimeoutMs = 25;
    const contender = new MarketDatabase({
      path: fixture.database.path,
      busyTimeoutMs,
    });
    let lockHeld = false;
    try {
      expect(contender.connection.prepare("PRAGMA busy_timeout").get()?.timeout)
        .toBe(busyTimeoutMs);

      fixture.database.connection.exec("BEGIN IMMEDIATE");
      lockHeld = true;
      fixture.database.appendAudit(
        "test.lock-holder",
        "test",
        null,
        { result: "pending" },
        "2026-01-01T00:00:00.000Z",
      );

      let busyError: unknown;
      const startedAt = performance.now();
      try {
        contender.transaction(() => {
          contender.appendAudit(
            "test.contended",
            "test",
            null,
            { result: "unexpected" },
            "2026-01-01T00:00:01.000Z",
          );
        });
      } catch (error) {
        busyError = error;
      }
      const elapsedMs = performance.now() - startedAt;

      expect(busyError).toMatchObject({
        code: "ERR_SQLITE_ERROR",
        errcode: 5,
        errstr: "database is locked",
      });
      expect(elapsedMs).toBeGreaterThanOrEqual(busyTimeoutMs / 2);
      expect(elapsedMs).toBeLessThan(1_000);

      fixture.database.connection.exec("COMMIT");
      lockHeld = false;

      contender.transaction(() => {
        contender.appendAudit(
          "test.post-release",
          "test",
          null,
          { result: "committed" },
          "2026-01-01T00:00:02.000Z",
        );
      });
      expect(contender.connection.prepare(
        "SELECT action FROM audit_log ORDER BY id",
      ).all().map((row) => row.action)).toEqual([
        "test.lock-holder",
        "test.post-release",
      ]);
      expect(contender.connection.prepare("PRAGMA integrity_check").get()?.integrity_check)
        .toBe("ok");
      expect(contender.connection.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      if (lockHeld) fixture.database.connection.exec("ROLLBACK");
      contender.close();
      await fixture.cleanup();
    }
  });

  it.skipIf(process.platform === "win32")("keeps the SQLite database owner-only", async () => {
    const fixture = await createMarketFixture();
    try {
      expect((await stat(fixture.database.path)).mode & 0o777).toBe(0o600);
    } finally {
      await fixture.cleanup();
    }
  });
});
