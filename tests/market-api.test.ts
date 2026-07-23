import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
  AdminSessionManager,
  MarketError,
  hashAdminPassword,
} from "@open-chatgpt-skin/market-core";
import {
  createMarketApp,
  loadConfig,
  type MarketApiConfig,
} from "@open-chatgpt-skin/market-api";
import { createMarketFixture } from "./helpers/market-fixture.js";

function config(overrides: Partial<MarketApiConfig> = {}): MarketApiConfig {
  return {
    environment: "test",
    host: "127.0.0.1",
    port: 3000,
    trustProxy: false,
    publicOrigin: "https://market.test",
    databasePath: ":memory:",
    storagePath: "unused-by-injected-service",
    commercialAssetsPath: "config/commercial-assets.json",
    adminPasswordHash: "injected-session-manager",
    sessionSecret: "test-session-secret-with-at-least-32-bytes",
    sessionTtlMs: 12 * 60 * 60 * 1_000,
    sessionCleanupIntervalMs: 60_000,
    secureCookies: true,
    useXAccelRedirect: true,
    databaseBusyTimeoutMs: 5_000,
    logLevel: "silent",
    version: "0.1.0",
    ...overrides,
  };
}

function multipartArchive(
  archive: Uint8Array,
  fileName = "theme.ocskin",
  contentType = "application/vnd.open-chatgpt-skin+zip",
) {
  const boundary = "----JinmoSkinMarketTestBoundary";
  const prefix = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    payload: Buffer.concat([prefix, Buffer.from(archive), suffix]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

function multipartArchivePair(archive: Uint8Array) {
  const boundary = "----JinmoSkinMarketTwoFilesBoundary";
  const part = (name: string) => Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${name}"\r\n` +
      "Content-Type: application/vnd.open-chatgpt-skin+zip\r\n\r\n",
      "utf8",
    ),
    Buffer.from(archive),
    Buffer.from("\r\n", "utf8"),
  ]);
  return {
    payload: Buffer.concat([
      part("first.ocskin"),
      part("second.ocskin"),
      Buffer.from(`--${boundary}--\r\n`, "utf8"),
    ]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

function cookiePair(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) throw new Error("login response did not set a cookie");
  return value.split(";", 1)[0]!;
}

describe("JinmoSkin market API", () => {
  it("validates production configuration without accepting real secrets from files", async () => {
    const passwordHash = await hashAdminPassword("correct horse battery staple");
    const parsed = loadConfig({
      NODE_ENV: "production",
      JINMOSKIN_PUBLIC_ORIGIN: "https://codexskin.jinmotech.com",
      JINMOSKIN_ADMIN_PASSWORD_HASH: passwordHash,
      JINMOSKIN_SESSION_SECRET: "deployment-session-secret-with-32-bytes",
    }, "C:/market-test");
    expect(parsed).toMatchObject({
      host: "127.0.0.1",
      port: 3000,
      secureCookies: true,
      useXAccelRedirect: true,
    });
    expect(() => loadConfig({
      NODE_ENV: "production",
      JINMOSKIN_PUBLIC_ORIGIN: "http://codexskin.jinmotech.com",
      JINMOSKIN_ADMIN_PASSWORD_HASH: passwordHash,
      JINMOSKIN_SESSION_SECRET: "deployment-session-secret-with-32-bytes",
    })).toThrow(/must use HTTPS/);
    expect(() => loadConfig({
      NODE_ENV: "production",
      JINMOSKIN_PUBLIC_ORIGIN: "https://codexskin.jinmotech.com",
      JINMOSKIN_DATABASE_PATH: ":memory:",
      JINMOSKIN_ADMIN_PASSWORD_HASH: passwordHash,
      JINMOSKIN_SESSION_SECRET: "deployment-session-secret-with-32-bytes",
    })).toThrow(/persistent filesystem path/);
    for (const unsafe of [
      { JINMOSKIN_API_HOST: "0.0.0.0" },
      { JINMOSKIN_SECURE_COOKIES: "false" },
      { JINMOSKIN_TRUST_PROXY: "true" },
    ]) {
      expect(() => loadConfig({
        NODE_ENV: "production",
        JINMOSKIN_PUBLIC_ORIGIN: "https://codexskin.jinmotech.com",
        JINMOSKIN_ADMIN_PASSWORD_HASH: passwordHash,
        JINMOSKIN_SESSION_SECRET: "deployment-session-secret-with-32-bytes",
        ...unsafe,
      })).toThrow();
    }
  });

  it("allows HTTP only for an explicitly isolated production loopback staging profile", () => {
    const stagingEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      JINMOSKIN_LOOPBACK_STAGING: "true",
      JINMOSKIN_PUBLIC_ORIGIN: "http://127.0.0.1:18080",
      JINMOSKIN_API_HOST: "127.0.0.1",
      JINMOSKIN_DATABASE_PATH: "/var/lib/jinmoskin/data/jinmoskin.sqlite",
      JINMOSKIN_STORAGE_PATH: "/var/lib/jinmoskin/storage",
      JINMOSKIN_COMMERCIAL_ASSETS_PATH: "/opt/jinmoskin/current/config/commercial-assets.json",
      JINMOSKIN_TRUST_PROXY: "127.0.0.1",
      JINMOSKIN_SECURE_COOKIES: "false",
      JINMOSKIN_X_ACCEL_REDIRECT: "true",
      JINMOSKIN_ADMIN_PASSWORD_HASH: "test-only-password-hash",
      JINMOSKIN_SESSION_SECRET: "test-only-session-secret-with-32-bytes",
    };

    expect(loadConfig(stagingEnv, "C:/market-staging-test")).toMatchObject({
      environment: "production",
      host: "127.0.0.1",
      trustProxy: "127.0.0.1",
      publicOrigin: "http://127.0.0.1:18080",
      secureCookies: false,
      useXAccelRedirect: true,
    });

    for (const publicOrigin of [
      "http://localhost:18080",
      "http://[::1]:18080",
      "https://127.0.0.1:18080",
      "http://192.0.2.10:18080",
      "http://2130706433:18080",
      "http://127.0.0.1",
      "http://127.0.0.1:80",
    ]) {
      expect(() => loadConfig({
        ...stagingEnv,
        JINMOSKIN_PUBLIC_ORIGIN: publicOrigin,
      })).toThrow(/JINMOSKIN_PUBLIC_ORIGIN/);
    }

    for (const nodeEnvironment of ["development", "test"]) {
      expect(() => loadConfig({
        ...stagingEnv,
        NODE_ENV: nodeEnvironment,
      })).toThrow(/JINMOSKIN_LOOPBACK_STAGING.*only when NODE_ENV is production/);
    }

    for (const unsafe of [
      { JINMOSKIN_API_HOST: "localhost" },
      { JINMOSKIN_API_HOST: "0.0.0.0" },
      { JINMOSKIN_TRUST_PROXY: "true" },
      { JINMOSKIN_TRUST_PROXY: "1" },
      { JINMOSKIN_SECURE_COOKIES: "true" },
      { JINMOSKIN_X_ACCEL_REDIRECT: "false" },
      { JINMOSKIN_API_PORT: "3100" },
      { JINMOSKIN_DATABASE_PATH: "/var/lib/jinmoskin/storage/market.sqlite" },
      { JINMOSKIN_STORAGE_PATH: "/var/lib/jinmoskin/data/storage" },
      { JINMOSKIN_COMMERCIAL_ASSETS_PATH: "/tmp/commercial-assets.json" },
    ]) {
      expect(() => loadConfig({
        ...stagingEnv,
        ...unsafe,
      })).toThrow();
    }

    const { JINMOSKIN_LOOPBACK_STAGING: _flag, ...withoutOptIn } = stagingEnv;
    expect(() => loadConfig({
      ...withoutOptIn,
      JINMOSKIN_SECURE_COOKIES: "true",
    })).toThrow(/must use HTTPS in production/);
    expect(() => loadConfig(withoutOptIn)).toThrow(/must be true in production/);
  });

  it("returns bounded health data and security headers", async () => {
    const fixture = await createMarketFixture();
    const sessions = new AdminSessionManager(fixture.database, {
      passwordHash: await hashAdminPassword("correct horse battery staple"),
      sessionSecret: "test-session-secret-with-at-least-32-bytes",
    });
    const app = createMarketApp({ config: config(), service: fixture.service, sessions, logger: false });
    try {
      const response = await app.inject({ method: "GET", url: "/api/health" });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: "ok",
        version: "0.1.0",
        database: "ok",
        storage: "ok",
      });
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(response.headers["x-request-id"]).toBeTruthy();
      expect(response.body).not.toContain(fixture.root);
      const unauthenticated = await app.inject({ method: "GET", url: "/api/admin/themes" });
      expect(unauthenticated.statusCode).toBe(401);
      expect(unauthenticated.json().error.code).toBe("ADMIN_AUTH_REQUIRED");
      const oversizedPage = await app.inject({
        method: "GET",
        url: "/api/themes?page=1&pageSize=51",
      });
      expect(oversizedPage.statusCode).toBe(400);
      expect(oversizedPage.json().error.validationCode).toBe("PUBLIC_THEME_QUERY_INVALID");
      const unknownPublicQuery = await app.inject({
        method: "GET",
        url: "/api/themes/not-a-theme?token=must-not-be-accepted",
      });
      expect(unknownPublicQuery.statusCode).toBe(400);
      expect(unknownPublicQuery.json().error.validationCode).toBe("REQUEST_QUERY_INVALID");

      const oversizedJson = await app.inject({
        method: "POST",
        url: "/api/admin/login",
        headers: {
          origin: "https://market.test",
          "content-type": "application/json",
        },
        payload: JSON.stringify({ password: "x".repeat(70 * 1024) }),
      });
      expect(oversizedJson.statusCode).toBe(413);
      expect(oversizedJson.json().error.code).toBe("REQUEST_BODY_TOO_LARGE");

      const unsupportedBody = await app.inject({
        method: "POST",
        url: "/api/admin/login",
        headers: {
          origin: "https://market.test",
          "content-type": "application/xml",
        },
        payload: "<password>secret</password>",
      });
      expect(unsupportedBody.statusCode).toBe(415);
      expect(unsupportedBody.json().error.code).toBe("REQUEST_CONTENT_TYPE_UNSUPPORTED");

      const failingService = new Proxy(fixture.service, {
        get(target, property, receiver) {
          if (property === "health") {
            return async () => {
              throw new MarketError(
                "DATABASE_ROW_INVALID",
                `C:\\private\\${fixture.root}\\rights-evidence`,
                500,
                "SECRET_VALIDATION_CODE",
              );
            };
          }
          const value: unknown = Reflect.get(target, property, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const failingApp = createMarketApp({
        config: config(),
        service: failingService,
        sessions,
        logger: false,
      });
      try {
        const internalError = await failingApp.inject({ method: "GET", url: "/api/health" });
        expect(internalError.statusCode).toBe(500);
        expect(internalError.json()).toMatchObject({
          error: { code: "INTERNAL_ERROR", message: "internal server error" },
        });
        expect(internalError.body).not.toContain("DATABASE_ROW_INVALID");
        expect(internalError.body).not.toContain("SECRET_VALIDATION_CODE");
        expect(internalError.body).not.toContain(fixture.root);
      } finally {
        await failingApp.close();
      }
    } finally {
      await app.close();
      await fixture.cleanup();
    }
  });

  it("enforces exact Origin, login throttling, secure Cookie attributes, session, and CSRF", async () => {
    const fixture = await createMarketFixture();
    const sessions = new AdminSessionManager(fixture.database, {
      passwordHash: await hashAdminPassword("correct horse battery staple"),
      sessionSecret: "test-session-secret-with-at-least-32-bytes",
    });
    const app = createMarketApp({ config: config(), service: fixture.service, sessions, logger: false });
    try {
      for (const attempt of [
        {
          method: "POST" as const,
          url: "/api/admin/login?password=must-not-be-accepted",
          headers: { origin: "https://market.test" },
          payload: { password: "correct horse battery staple" },
        },
        { method: "GET" as const, url: "/api/admin/session?session=must-not-be-accepted" },
        { method: "GET" as const, url: "/api/admin/themes?csrf=must-not-be-accepted" },
      ]) {
        const response = await app.inject(attempt);
        expect(response.statusCode).toBe(400);
        expect(response.json().error.validationCode).toBe("ADMIN_QUERY_INVALID");
      }
      expect(fixture.database.connection.prepare(
        "SELECT COUNT(*) AS count FROM admin_sessions",
      ).get()?.count).toBe(0);

      const badOrigin = await app.inject({
        method: "POST",
        url: "/api/admin/login",
        headers: { origin: "https://attacker.test" },
        payload: { password: "correct horse battery staple" },
      });
      expect(badOrigin.statusCode).toBe(403);

      const login = await app.inject({
        method: "POST",
        url: "/api/admin/login",
        headers: { origin: "https://market.test" },
        payload: { password: "correct horse battery staple" },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers["set-cookie"];
      const setCookieText = Array.isArray(setCookie) ? setCookie.join(";") : String(setCookie);
      expect(setCookieText).toMatch(/HttpOnly/i);
      expect(setCookieText).toMatch(/Secure/i);
      expect(setCookieText).toMatch(/SameSite=Strict/i);
      expect(setCookieText).toMatch(/Path=\/api\/admin(?:;|$)/i);
      const cookie = cookiePair(setCookie);
      const csrfToken = login.json().csrfToken as string;
      expect(JSON.stringify(fixture.database.connection.prepare(
        "SELECT * FROM admin_sessions",
      ).get())).not.toContain(cookie.split("=", 2)[1]);

      const session = await app.inject({
        method: "GET",
        url: "/api/admin/session",
        headers: { cookie },
      });
      expect(session.statusCode).toBe(200);
      expect(session.json()).toMatchObject({ authenticated: true, csrfToken });

      const missingCsrf = await app.inject({
        method: "PATCH",
        url: "/api/admin/themes/ebc1776c-9f79-48f1-8965-53cab775f190/metadata",
        headers: { cookie, origin: "https://market.test" },
        payload: { displayName: "Safe" },
      });
      expect(missingCsrf.statusCode).toBe(403);
      expect(missingCsrf.json().error.code).toBe("CSRF_INVALID");

      const unknownField = await app.inject({
        method: "PATCH",
        url: "/api/admin/themes/ebc1776c-9f79-48f1-8965-53cab775f190/metadata",
        headers: {
          cookie,
          origin: "https://market.test",
          "x-csrf-token": csrfToken,
        },
        payload: { displayName: "Safe", unexpected: true },
      });
      expect(unknownField.statusCode).toBe(400);
      expect(unknownField.json().error.validationCode).toBe("THEME_METADATA_INVALID");
    } finally {
      await app.close();
      await fixture.cleanup();
    }

    const rateFixture = await createMarketFixture();
    const rateSessions = new AdminSessionManager(rateFixture.database, {
      passwordHash: await hashAdminPassword("correct horse battery staple"),
      sessionSecret: "test-session-secret-with-at-least-32-bytes",
    });
    const rateApp = createMarketApp({
      config: config(),
      service: rateFixture.service,
      sessions: rateSessions,
      logger: false,
    });
    try {
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 7; attempt += 1) {
        const response = await rateApp.inject({
          method: "POST",
          url: "/api/admin/login",
          headers: { origin: "https://market.test" },
          payload: { password: "incorrect password" },
        });
        statuses.push(response.statusCode);
      }
      expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
      expect(statuses.slice(5)).toEqual([429, 429]);
    } finally {
      await rateApp.close();
      await rateFixture.cleanup();
    }
  });

  it("runs upload, review, publish, X-Accel download, fallback download, and withdrawal", async () => {
    const fixture = await createMarketFixture();
    const sessions = new AdminSessionManager(fixture.database, {
      passwordHash: await hashAdminPassword("correct horse battery staple"),
      sessionSecret: "test-session-secret-with-at-least-32-bytes",
    });
    const productionApp = createMarketApp({
      config: config({ secureCookies: false, publicOrigin: "http://127.0.0.1:5173" }),
      service: fixture.service,
      sessions,
      logger: false,
    });
    try {
      const login = await productionApp.inject({
        method: "POST",
        url: "/api/admin/login",
        headers: { origin: "http://127.0.0.1:5173" },
        payload: { password: "correct horse battery staple" },
      });
      const cookie = cookiePair(login.headers["set-cookie"]);
      const csrf = login.json().csrfToken as string;
      const adminHeaders = {
        cookie,
        origin: "http://127.0.0.1:5173",
        "x-csrf-token": csrf,
      };
      const multipart = multipartArchive(fixture.archive);
      const invalidMime = multipartArchive(fixture.archive, "theme.ocskin", "text/plain");
      const invalidMimeResponse = await productionApp.inject({
        method: "POST",
        url: "/api/admin/themes/upload",
        headers: { ...adminHeaders, ...invalidMime.headers },
        payload: invalidMime.payload,
      });
      expect(invalidMimeResponse.statusCode).toBe(415);
      expect(invalidMimeResponse.json().error.code).toBe("UPLOAD_CONTENT_TYPE_INVALID");

      const duplicateParts = multipartArchivePair(fixture.archive);
      const duplicatePartsResponse = await productionApp.inject({
        method: "POST",
        url: "/api/admin/themes/upload",
        headers: { ...adminHeaders, ...duplicateParts.headers },
        payload: duplicateParts.payload,
      });
      expect(duplicatePartsResponse.statusCode).toBe(400);
      expect(duplicatePartsResponse.json().error.code).toBe("UPLOAD_MULTIPART_INVALID");

      const upload = await productionApp.inject({
        method: "POST",
        url: "/api/admin/themes/upload",
        headers: { ...adminHeaders, ...multipart.headers },
        payload: multipart.payload,
      });
      expect(upload.statusCode).toBe(201);
      const themeId = upload.json().theme.id as string;

      const pendingPublish = await productionApp.inject({
        method: "POST",
        url: `/api/admin/themes/${themeId}/publish`,
        headers: adminHeaders,
      });
      expect(pendingPublish.statusCode).toBe(409);

      const rights = await productionApp.inject({
        method: "PATCH",
        url: `/api/admin/themes/${themeId}/rights`,
        headers: adminHeaders,
        payload: {
          rightsStatus: "verified",
          evidence: {
            basis: "original",
            creator: "JinmoSkin Contributors",
            sourceUrl: "https://github.com/jinmo2482/JinmoSkin",
          },
          reviewerNote: "local review fixture",
        },
      });
      expect(rights.statusCode).toBe(200);

      const publish = await productionApp.inject({
        method: "POST",
        url: `/api/admin/themes/${themeId}/publish`,
        headers: adminHeaders,
      });
      expect(publish.statusCode).toBe(200);
      expect(publish.json().status).toBe("published");
      expect((await productionApp.inject({ method: "GET", url: "/api/themes" })).json().total).toBe(1);

      const accelerated = await productionApp.inject({
        method: "GET",
        url: "/api/themes/jinmo-midnight/download",
      });
      expect(accelerated.statusCode).toBe(200);
      expect(accelerated.headers["x-accel-redirect"]).toMatch(
        /^\/_protected\/themes\/jinmo-midnight\/1\.0\.0\/[0-9a-f]{64}\.ocskin$/,
      );
      expect(accelerated.headers["content-disposition"]).toBe(
        "attachment; filename=\"jinmo-midnight-1.0.0.ocskin\"",
      );
      expect(JSON.stringify(accelerated.headers)).not.toContain(fixture.root);

      for (let request = 1; request < 60; request += 1) {
        expect((await productionApp.inject({
          method: "GET",
          url: "/api/themes/jinmo-midnight/download",
        })).statusCode).toBe(200);
      }
      const throttledDownload = await productionApp.inject({
        method: "GET",
        url: "/api/themes/jinmo-midnight/download",
      });
      expect(throttledDownload.statusCode).toBe(429);

      const fallbackApp = createMarketApp({
        config: config({
          secureCookies: false,
          publicOrigin: "http://127.0.0.1:5173",
          useXAccelRedirect: false,
        }),
        service: fixture.service,
        sessions,
        logger: false,
      });
      try {
        const fallback = await fallbackApp.inject({
          method: "GET",
          url: "/api/themes/jinmo-midnight/download",
        });
        expect(fallback.statusCode).toBe(200);
        expect(fallback.rawPayload).toEqual(Buffer.from(fixture.archive));
        expect(fallback.headers["x-accel-redirect"]).toBeUndefined();
      } finally {
        await fallbackApp.close();
      }

      const deletePublished = await productionApp.inject({
        method: "DELETE",
        url: `/api/admin/themes/${themeId}`,
        headers: adminHeaders,
      });
      expect(deletePublished.statusCode).toBe(409);
      const withdraw = await productionApp.inject({
        method: "POST",
        url: `/api/admin/themes/${themeId}/withdraw`,
        headers: adminHeaders,
      });
      expect(withdraw.statusCode).toBe(200);
      expect((await productionApp.inject({
        method: "GET",
        url: "/api/themes/jinmo-midnight",
      })).statusCode).toBe(404);
      expect(fixture.database.connection.prepare("SELECT SUM(count) AS count FROM downloads").get()?.count)
        .toBe(61);
    } finally {
      await productionApp.close();
      await fixture.cleanup();
    }
  });
});
