import { describe, expect, it } from "vitest";
import {
  AdminSessionManager,
  hashAdminPassword,
  verifyAdminPassword,
} from "@open-chatgpt-skin/market-core";
import { createMarketFixture } from "./helpers/market-fixture.js";

describe("JinmoSkin market administrator authentication", () => {
  it("hashes and verifies passwords with scrypt", async () => {
    const hash = await hashAdminPassword("correct horse battery staple");
    expect(hash).toMatch(/^scrypt\$v=1\$/);
    await expect(verifyAdminPassword("correct horse battery staple", hash)).resolves.toBe(true);
    await expect(verifyAdminPassword("wrong password", hash)).resolves.toBe(false);
    expect(hash).not.toContain("correct horse battery staple");
  });

  it("stores only keyed session and CSRF hashes", async () => {
    const fixture = await createMarketFixture();
    try {
      const manager = new AdminSessionManager(fixture.database, {
        passwordHash: await hashAdminPassword("correct horse battery staple"),
        sessionSecret: "test-session-secret-with-at-least-32-bytes",
      });
      const created = await manager.login("correct horse battery staple");
      expect(created).not.toBeNull();
      if (!created) return;
      const row = fixture.database.connection.prepare("SELECT * FROM admin_sessions").get();
      expect(row?.session_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row?.csrf_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(created.token);
      expect(JSON.stringify(row)).not.toContain(created.csrfToken);
      const authenticated = manager.authenticate(created.token);
      expect(authenticated?.csrfToken).toBe(created.csrfToken);
      expect(() => authenticated && manager.assertCsrf(authenticated, "wrong"))
        .toThrowError(expect.objectContaining({ code: "CSRF_INVALID" }));
      expect(() => authenticated && manager.assertCsrf(authenticated, created.csrfToken))
        .not.toThrow();
      manager.logout(created.token);
      expect(manager.authenticate(created.token)).toBeNull();
    } finally {
      await fixture.cleanup();
    }
  });

  it("expires sessions and rejects incorrect login without creating records", async () => {
    let now = new Date("2026-01-01T00:00:00.000Z");
    const fixture = await createMarketFixture({ now: () => now });
    try {
      const manager = new AdminSessionManager(fixture.database, {
        passwordHash: await hashAdminPassword("correct horse battery staple"),
        sessionSecret: "test-session-secret-with-at-least-32-bytes",
        sessionTtlMs: 60_000,
        now: () => now,
      });
      await expect(manager.login("incorrect password")).resolves.toBeNull();
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM admin_sessions",
      ).get()?.count).toBe(0);
      const created = await manager.login("correct horse battery staple");
      expect(created).not.toBeNull();
      now = new Date("2026-01-01T00:02:00.000Z");
      expect(manager.authenticate(created?.token)).toBeNull();
      expect(manager.cleanupExpired()).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });
});
