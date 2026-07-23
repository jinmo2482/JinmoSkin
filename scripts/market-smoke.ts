import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  createMarketApi,
  loadConfig,
  SESSION_COOKIE_NAME,
  type CreatedMarketApi,
} from "@open-chatgpt-skin/market-api";
import {
  hashAdminPassword,
  type AdminSessionView,
  type AdminThemeDetail,
  type HealthStatus,
  type PublicThemeDetail,
  type PublicThemeList,
  type UploadResult,
} from "@open-chatgpt-skin/market-core";
import { loadThemeDirectory, packTheme } from "@open-chatgpt-skin/theme-core";

const LOOPBACK_HOST = "127.0.0.1";
const REQUEST_TIMEOUT_MS = 60_000;
const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

let activeStage = "initialization";

class SmokeFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SmokeFailure";
  }
}

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SmokeFailure(message);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAddressInUse(error: unknown): boolean {
  return isRecord(error) && error.code === "EADDRINUSE";
}

async function reserveLoopbackPort(): Promise<number> {
  const server = createServer();
  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen({ host: LOOPBACK_HOST, port: 0, exclusive: true }, () => {
        server.off("error", rejectListen);
        resolveListen();
      });
    });
    const address = server.address();
    ensure(address !== null && typeof address === "object" && address.port > 0,
      "failed to reserve an ephemeral loopback port");
    return address.port;
  } finally {
    if (server.listening) {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => error ? rejectClose(error) : resolveClose());
      });
    }
  }
}

function loopbackUrl(baseUrl: string, path: string): URL {
  ensure(path.startsWith("/"), "smoke request path must be absolute");
  const url = new URL(path, baseUrl);
  ensure(url.protocol === "http:" && url.hostname === LOOPBACK_HOST,
    "smoke requests must remain on the loopback interface");
  return url;
}

async function request(
  baseUrl: string,
  path: string,
  expectedStatus: number,
  init: RequestInit = {},
): Promise<Response> {
  const response = await fetch(loopbackUrl(baseUrl, path), {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  ensure(response.status === expectedStatus,
    `${activeStage} returned an unexpected HTTP status`);
  return response;
}

async function jsonRequest<T>(
  baseUrl: string,
  path: string,
  expectedStatus: number,
  init: RequestInit = {},
): Promise<T> {
  const response = await request(baseUrl, path, expectedStatus, init);
  ensure(response.headers.get("content-type")?.startsWith("application/json"),
    `${activeStage} did not return JSON`);
  try {
    return await response.json() as T;
  } catch {
    throw new SmokeFailure(`${activeStage} returned invalid JSON`);
  }
}

function jsonHeaders(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return { "content-type": "application/json", ...extra };
}

function multipartArchive(archive: Uint8Array): {
  readonly body: ArrayBuffer;
  readonly contentType: string;
} {
  const boundary = `----JinmoSkinMarketSmoke${randomBytes(12).toString("hex")}`;
  const prefix = Buffer.from(
    `--${boundary}\r\n` +
    "Content-Disposition: form-data; name=\"file\"; filename=\"jinmo-midnight-1.0.0.ocskin\"\r\n" +
    "Content-Type: application/vnd.open-chatgpt-skin+zip\r\n\r\n",
    "utf8",
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  const payload = Buffer.concat([prefix, Buffer.from(archive), suffix]);
  const body = new ArrayBuffer(payload.byteLength);
  new Uint8Array(body).set(payload);
  return {
    body,
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function extractLocalSession(response: Response, body: AdminSessionView): {
  readonly cookie: string;
  readonly csrfToken: string;
} {
  const setCookie = response.headers.get("set-cookie");
  ensure(typeof setCookie === "string" && setCookie.length > 0,
    "login did not issue a session cookie");
  ensure(new RegExp(`^${SESSION_COOKIE_NAME}=`, "i").test(setCookie),
    "login issued an unexpected session cookie");
  ensure(/(?:^|;\s*)HttpOnly(?:;|$)/i.test(setCookie),
    "local session cookie is missing HttpOnly");
  ensure(/(?:^|;\s*)SameSite=Strict(?:;|$)/i.test(setCookie),
    "local session cookie is missing SameSite=Strict");
  ensure(/(?:^|;\s*)Path=\/api\/admin(?:;|$)/i.test(setCookie),
    "local session cookie has an unexpected path");
  ensure(!/(?:^|;\s*)Secure(?:;|$)/i.test(setCookie),
    "local session cookie must not use Secure over loopback HTTP");
  const separator = setCookie.indexOf(";");
  ensure(separator > SESSION_COOKIE_NAME.length + 1,
    "login issued an invalid session cookie");
  ensure(typeof body.csrfToken === "string" && body.csrfToken.length >= 32,
    "login did not issue a valid CSRF token");
  return { cookie: setCookie.slice(0, separator), csrfToken: body.csrfToken };
}

function assertUpload(upload: UploadResult, archiveSha256: string, archiveSize: number): string {
  ensure(isRecord(upload) && isRecord(upload.theme) && isRecord(upload.validation),
    "upload response is malformed");
  ensure(upload.theme.status === "draft", "uploaded theme is not a draft");
  ensure(upload.theme.themeId === "jinmo-midnight", "uploaded theme identity is incorrect");
  ensure(typeof upload.theme.id === "string" && upload.theme.id.length > 0,
    "upload response is missing the internal theme identifier");
  ensure(upload.validation.valid === true, "upload validation did not pass");
  ensure(upload.validation.themeId === "jinmo-midnight" && upload.validation.version === "1.0.0",
    "upload validation identity is incorrect");
  ensure(upload.validation.archiveSha256 === archiveSha256 &&
    upload.validation.archiveSize === archiveSize,
  "upload validation archive digest is incorrect");
  ensure(Array.isArray(upload.validation.checks) && upload.validation.checks.length > 0 &&
    upload.validation.checks.every((check) => check.status === "passed"),
  "upload validation checks did not all pass");
  const latest = upload.theme.versions[0];
  ensure(latest?.rightsStatus === "pending", "uploaded theme rights status is not pending");
  return upload.theme.id;
}

function assertReviewed(theme: AdminThemeDetail): void {
  ensure(isRecord(theme) && Array.isArray(theme.versions), "rights response is malformed");
  const latest = theme.versions[0];
  ensure(latest?.rightsStatus === "verified" && latest.rightsEvidence?.basis === "original",
    "rights review was not persisted");
}

function assertPublished(theme: AdminThemeDetail): void {
  ensure(isRecord(theme) && theme.status === "published",
    "published theme has an unexpected status");
  ensure(typeof theme.publishedAt === "string" && theme.publishedAt.length > 0,
    "published theme is missing its publication timestamp");
}

function assertPublicList(list: PublicThemeList, expectedTotal: number): void {
  ensure(isRecord(list) && Array.isArray(list.items) && list.total === expectedTotal,
    "public theme list has an unexpected shape or total");
  const containsJinmoMidnight = list.items.some((theme) => theme.slug === "jinmo-midnight");
  ensure(containsJinmoMidnight === (expectedTotal === 1),
    "public theme visibility is incorrect");
}

function assertPublicDetail(
  detail: PublicThemeDetail,
  archiveSha256: string,
  archiveSize: number,
  expectedDownloads: number,
): void {
  ensure(isRecord(detail) && detail.slug === "jinmo-midnight" &&
    detail.themeId === "jinmo-midnight" && detail.version === "1.0.0",
  "public theme detail identity is incorrect");
  ensure(detail.archiveSha256 === archiveSha256 && detail.archiveSize === archiveSize,
    "public theme detail archive digest is incorrect");
  ensure(detail.downloadCount === expectedDownloads,
    "public theme detail download count is incorrect");
  ensure(typeof detail.licenseId === "string" && detail.licenseId.length > 0 &&
    typeof detail.attribution === "string" && detail.attribution.length > 0,
  "public theme detail is missing rights metadata");
}

async function assertDurableStorageState(api: CreatedMarketApi): Promise<void> {
  const operationRow = api.runtime.database.connection.prepare(
    "SELECT COUNT(*) AS count FROM file_operations",
  ).get() as { readonly count?: unknown } | undefined;
  ensure(operationRow?.count === 0, "durable file operations were left incomplete");

  const [staging, trash, themeObjects, previewObjects] = await Promise.all([
    readdir(api.runtime.storage.stagingRoot),
    readdir(api.runtime.storage.trashRoot),
    readdir(api.runtime.storage.themesRoot, { recursive: true }),
    readdir(api.runtime.storage.previewsRoot, { recursive: true }),
  ]);
  ensure(staging.length === 0, "upload staging was not cleaned");
  ensure(trash.length === 0, "storage trash was not cleaned");
  ensure(themeObjects.filter((path) => path.endsWith(".ocskin")).length === 1,
    "controlled theme storage contains an unexpected archive set");
  ensure(previewObjects.filter((path) => path.endsWith(".webp")).length === 1,
    "controlled preview storage contains an unexpected object set");
}

async function cleanup(api: CreatedMarketApi | undefined, temporaryRoot: string): Promise<void> {
  let failed = false;
  if (api) {
    try {
      await api.app.close();
    } catch {
      failed = true;
    }
  }
  try {
    await rm(temporaryRoot, { recursive: true, force: true });
    await stat(temporaryRoot);
    failed = true;
  } catch (error) {
    if (!isRecord(error) || error.code !== "ENOENT") failed = true;
  }
  if (failed) throw new SmokeFailure("smoke cleanup did not complete");
}

async function main(): Promise<void> {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "jinmoskin-market-smoke-"));
  let api: CreatedMarketApi | undefined;
  let summary: Readonly<Record<string, unknown>> | undefined;
  try {
    activeStage = "prepare isolated runtime";
    const dataRoot = join(temporaryRoot, "data");
    const storageRoot = join(temporaryRoot, "storage");
    const archiveRoot = join(temporaryRoot, "temp");
    const archivePath = join(archiveRoot, "jinmo-midnight-1.0.0.ocskin");
    await mkdir(dataRoot, { recursive: true });
    await mkdir(archiveRoot, { recursive: true });

    const bundle = await loadThemeDirectory(resolve(repositoryRoot, "themes/builtin/jinmo-midnight"));
    ensure(bundle.theme.id === "jinmo-midnight" && bundle.theme.version === "1.0.0",
      "Jinmo Midnight source identity is incorrect");
    await writeFile(archivePath, packTheme(bundle));
    const archive = await readFile(archivePath);
    const archiveDigest = sha256(archive);
    const archiveSize = archive.byteLength;

    const password = randomBytes(32).toString("base64url");
    const passwordHash = await hashAdminPassword(password);
    const sessionSecret = randomBytes(48).toString("base64url");
    const port = await reserveLoopbackPort();
    const publicOrigin = `http://${LOOPBACK_HOST}:${port}`;
    const config = loadConfig({
      NODE_ENV: "development",
      JINMOSKIN_ADMIN_PASSWORD_HASH: passwordHash,
      JINMOSKIN_SESSION_SECRET: sessionSecret,
      JINMOSKIN_DATABASE_PATH: join(dataRoot, "jinmoskin.sqlite"),
      JINMOSKIN_STORAGE_PATH: storageRoot,
      JINMOSKIN_PUBLIC_ORIGIN: publicOrigin,
      JINMOSKIN_API_HOST: LOOPBACK_HOST,
      JINMOSKIN_API_PORT: String(port),
      JINMOSKIN_TRUST_PROXY: "false",
      JINMOSKIN_SECURE_COOKIES: "false",
      JINMOSKIN_X_ACCEL_REDIRECT: "false",
      JINMOSKIN_COMMERCIAL_ASSETS_PATH: resolve(repositoryRoot, "config/commercial-assets.json"),
      JINMOSKIN_SESSION_TTL_SECONDS: "3600",
      JINMOSKIN_SESSION_CLEANUP_SECONDS: "30",
      JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS: "5000",
      JINMOSKIN_LOG_LEVEL: "silent",
    }, repositoryRoot);

    activeStage = "start API";
    api = await createMarketApi(config, { logger: false });
    try {
      await api.app.listen({ host: config.host, port: config.port });
    } catch (error) {
      if (isAddressInUse(error)) {
        throw new SmokeFailure("ephemeral loopback port became unavailable");
      }
      throw error;
    }
    const baseUrl = publicOrigin;

    activeStage = "health";
    const health = await jsonRequest<HealthStatus>(baseUrl, "/api/health", 200);
    ensure(health.status === "ok" && health.database === "ok" && health.storage === "ok",
      "isolated API health is not ready");

    activeStage = "login";
    const loginResponse = await request(baseUrl, "/api/admin/login", 200, {
      method: "POST",
      headers: jsonHeaders({ origin: publicOrigin }),
      body: JSON.stringify({ password }),
    });
    let loginBody: AdminSessionView;
    try {
      loginBody = await loginResponse.json() as AdminSessionView;
    } catch {
      throw new SmokeFailure("login returned invalid JSON");
    }
    const session = extractLocalSession(loginResponse, loginBody);
    const adminHeaders = {
      origin: publicOrigin,
      cookie: session.cookie,
      "x-csrf-token": session.csrfToken,
    };

    activeStage = "upload";
    const multipart = multipartArchive(archive);
    const uploadStartedAt = performance.now();
    const upload = await jsonRequest<UploadResult>(baseUrl, "/api/admin/themes/upload", 201, {
      method: "POST",
      headers: { ...adminHeaders, "content-type": multipart.contentType },
      body: multipart.body,
    });
    const uploadElapsedMs = performance.now() - uploadStartedAt;
    const themeId = assertUpload(upload, archiveDigest, archiveSize);

    activeStage = "upload durability";
    await assertDurableStorageState(api);

    activeStage = "rights review";
    const reviewed = await jsonRequest<AdminThemeDetail>(
      baseUrl,
      `/api/admin/themes/${encodeURIComponent(themeId)}/rights`,
      200,
      {
        method: "PATCH",
        headers: jsonHeaders(adminHeaders),
        body: JSON.stringify({
          rightsStatus: "verified",
          evidence: {
            basis: "original",
            creator: "JinmoSkin Contributors",
            notes: "isolated local smoke review",
          },
          reviewerNote: "validated by the isolated Market smoke runner",
        }),
      },
    );
    assertReviewed(reviewed);

    activeStage = "publish";
    const published = await jsonRequest<AdminThemeDetail>(
      baseUrl,
      `/api/admin/themes/${encodeURIComponent(themeId)}/publish`,
      200,
      {
        method: "POST",
        headers: jsonHeaders(adminHeaders),
        body: JSON.stringify({}),
      },
    );
    assertPublished(published);

    activeStage = "public list";
    assertPublicList(await jsonRequest<PublicThemeList>(baseUrl, "/api/themes", 200), 1);

    activeStage = "public detail";
    assertPublicDetail(
      await jsonRequest<PublicThemeDetail>(baseUrl, "/api/themes/jinmo-midnight", 200),
      archiveDigest,
      archiveSize,
      0,
    );

    activeStage = "download";
    const downloadStartedAt = performance.now();
    const download = await request(baseUrl, "/api/themes/jinmo-midnight/download", 200);
    ensure(download.headers.get("content-type")?.startsWith(
      "application/vnd.open-chatgpt-skin+zip",
    ), "download content type is incorrect");
    ensure(download.headers.get("content-disposition") ===
      "attachment; filename=\"jinmo-midnight-1.0.0.ocskin\"",
    "download content disposition is incorrect");
    ensure(download.headers.get("x-accel-redirect") === null,
      "local download unexpectedly depends on X-Accel-Redirect");
    let storagePathExposed = false;
    download.headers.forEach((value) => {
      if (value.includes(temporaryRoot)) storagePathExposed = true;
    });
    ensure(!storagePathExposed, "download headers exposed the isolated storage path");
    const downloadedBytes = new Uint8Array(await download.arrayBuffer());
    const downloadElapsedMs = performance.now() - downloadStartedAt;
    ensure(downloadedBytes.byteLength === archiveSize && sha256(downloadedBytes) === archiveDigest,
      "downloaded archive does not match the uploaded archive SHA-256");

    activeStage = "download count";
    assertPublicDetail(
      await jsonRequest<PublicThemeDetail>(baseUrl, "/api/themes/jinmo-midnight", 200),
      archiveDigest,
      archiveSize,
      1,
    );

    activeStage = "withdraw";
    const withdrawn = await jsonRequest<AdminThemeDetail>(
      baseUrl,
      `/api/admin/themes/${encodeURIComponent(themeId)}/withdraw`,
      200,
      {
        method: "POST",
        headers: jsonHeaders(adminHeaders),
        body: JSON.stringify({}),
      },
    );
    ensure(withdrawn.status === "withdrawn", "withdrawn theme has an unexpected status");
    await assertDurableStorageState(api);

    activeStage = "public invisibility";
    assertPublicList(await jsonRequest<PublicThemeList>(baseUrl, "/api/themes", 200), 0);
    await request(baseUrl, "/api/themes/jinmo-midnight", 404);
    await request(baseUrl, "/api/themes/jinmo-midnight/download", 404);

    summary = {
      smoke: "passed",
      network: "loopback",
      runtime: "isolated-temporary",
      theme: {
        id: bundle.theme.id,
        version: bundle.theme.version,
        archiveSha256: archiveDigest,
        archiveSize,
      },
      lifecycle: [
        "health",
        "login",
        "upload",
        "durable-storage-clean",
        "rights-review",
        "publish",
        "public-detail",
        "download-sha256",
        "withdraw",
        "public-invisibility",
      ],
      timingsMs: {
        upload: Math.round(uploadElapsedMs * 10) / 10,
        download: Math.round(downloadElapsedMs * 10) / 10,
      },
      cleanup: "pending",
    };
  } finally {
    const stageBeforeCleanup = activeStage;
    activeStage = "cleanup";
    await cleanup(api, temporaryRoot);
    if (summary === undefined) activeStage = stageBeforeCleanup;
  }

  ensure(summary !== undefined, "smoke summary was not produced");
  process.stdout.write(`${JSON.stringify({ ...summary, cleanup: "complete" })}\n`);
}

try {
  await main();
} catch (error) {
  const failureKind = error instanceof SmokeFailure ? "assertion" : "unexpected";
  process.stderr.write(`${JSON.stringify({
    smoke: "failed",
    stage: activeStage,
    failure: failureKind,
  })}\n`);
  process.exitCode = 1;
}
