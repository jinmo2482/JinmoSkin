import { join } from "node:path";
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

  it.skipIf(process.platform === "win32")("keeps the SQLite database owner-only", async () => {
    const fixture = await createMarketFixture();
    try {
      expect((await stat(fixture.database.path)).mode & 0o777).toBe(0o600);
    } finally {
      await fixture.cleanup();
    }
  });
});
