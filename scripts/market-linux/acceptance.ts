#!/usr/bin/env node

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants as fsConstants, type Stats } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadThemeDirectory,
  packTheme,
  type ValidatedThemeBundle,
} from "@open-chatgpt-skin/theme-core";

const LOOPBACK_HOST = "127.0.0.1";
const SESSION_COOKIE_NAME = "jinmoskin_admin_session";
const MAX_PASSWORD_FILE_BYTES = 1_026;
const MAX_PASSWORD_BYTES = 1_024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 120_000;
const CLEANUP_TIMEOUT_MS = 5_000;
const MIN_REQUEST_INTERVAL_MS = 140;
const PAUSE_TIMEOUT_MS = 30 * 60_000;
const PAUSE_POLL_MS = 500;
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

export const ACCEPTANCE_PHASES = [
  "health-security",
  "origin-auth",
  "cookie-csrf",
  "upload-pending",
  "draft-delete",
  "rights-gates",
  "publish-idempotency",
  "published-delete-denial",
  "public-read",
  "pause-inspection",
  "download-integrity",
  "direct-path-denial",
  "withdraw-invisibility",
  "audit",
  "logout",
] as const;

type AcceptancePhase = typeof ACCEPTANCE_PHASES[number];

export interface AcceptanceArguments {
  readonly baseUrl: string;
  readonly passwordFile: string;
  readonly pauseDirectory?: string;
}

interface ArchiveFixture {
  readonly id: string;
  readonly version: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly size: number;
}

export interface AcceptanceArchiveSet {
  readonly main: ArchiveFixture;
  readonly deleteProbe: ArchiveFixture;
  readonly previewSha256: string;
  readonly previewSize: number;
  readonly rights: {
    readonly licenseId: string;
    readonly attribution: string;
    readonly sourceUrl: string;
  };
}

interface JsonResponse<T> {
  readonly response: Response;
  readonly value: T;
}

interface AdminSession {
  readonly cookie: string;
  readonly csrfToken: string;
}

interface HeaderSummary {
  readonly contentType: string;
  readonly cacheControl?: string;
  readonly contentLength?: string;
  readonly contentDisposition?: string;
  readonly xContentTypeOptions?: string;
  readonly referrerPolicy?: string;
  readonly xFrameOptions?: string;
  readonly contentSecurityPolicy?: string;
  readonly permissionsPolicy?: string;
  readonly crossOriginResourcePolicy?: string;
}

interface PauseReadyState {
  readonly schemaVersion: 1;
  readonly status: "ready";
  readonly phase: "published";
  readonly theme: {
    readonly id: string;
    readonly slug: string;
    readonly version: string;
    readonly archiveSha256: string;
    readonly archiveSize: number;
    readonly previewSha256: string;
    readonly previewSize: number;
    readonly archiveRelativePath: string;
    readonly previewRelativePath: string;
  };
  readonly headers: {
    readonly health: HeaderSummary;
    readonly preview: HeaderSummary;
  };
  readonly continueFile: "continue";
  readonly timeoutSeconds: number;
}

let activeStage = "arguments";

class AcceptanceFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AcceptanceFailure";
  }
}

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new AcceptanceFailure(message);
}

function setStage(stage: string): void {
  activeStage = stage;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size;
}

export function parseLoopbackBaseUrl(value: string): string {
  ensure(value === value.trim(), "--base-url must not contain surrounding whitespace");
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/?$/.exec(value);
  ensure(match, "--base-url must be an explicit IPv4 loopback HTTP origin");
  const port = Number(match[1]);
  ensure(Number.isInteger(port) && port >= 1_024 && port <= 65_535,
    "--base-url port is outside the allowed range");
  const parsed = new URL(value);
  ensure(parsed.protocol === "http:" && parsed.hostname === LOOPBACK_HOST && parsed.port === String(port) &&
    parsed.username === "" && parsed.password === "" && parsed.pathname === "/" &&
    parsed.search === "" && parsed.hash === "",
  "--base-url is not a loopback origin");
  return `http://${LOOPBACK_HOST}:${port}`;
}

export function parseAcceptanceArguments(
  argv: readonly string[],
  platform: NodeJS.Platform = process.platform,
): AcceptanceArguments {
  ensure(platform === "win32", "Linux staging acceptance must run from Windows");
  const allowed = new Set(["--base-url", "--password-file", "--pause-directory"]);
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const option = argv[index];
    const value = argv[index + 1];
    ensure(option !== undefined && allowed.has(option) && value !== undefined && value.length > 0,
      "acceptance arguments are invalid");
    ensure(!values.has(option), "acceptance arguments must not be repeated");
    values.set(option, value);
  }
  ensure(values.size * 2 === argv.length, "acceptance arguments must be option/value pairs");
  const baseUrl = values.get("--base-url");
  const passwordFile = values.get("--password-file");
  ensure(baseUrl !== undefined && passwordFile !== undefined,
    "--base-url and --password-file are required");
  const pauseDirectory = values.get("--pause-directory");
  return {
    baseUrl: parseLoopbackBaseUrl(baseUrl),
    passwordFile: resolve(passwordFile),
    ...(pauseDirectory === undefined ? {} : { pauseDirectory: resolve(pauseDirectory) }),
  };
}

export async function readAcceptancePassword(path: string): Promise<string> {
  const before = await lstat(path);
  ensure(before.isFile() && !before.isSymbolicLink(),
    "password file must be a regular non-symbolic-link file");
  ensure(before.size >= 1 && before.size <= MAX_PASSWORD_FILE_BYTES,
    "password file size is invalid");

  const handle = await open(path, fsConstants.O_RDONLY);
  try {
    const opened = await handle.stat();
    ensure(opened.isFile() && sameFile(before, opened),
      "password file changed while it was being opened");
    const bytes = await handle.readFile();
    const after = await handle.stat();
    ensure(sameFile(opened, after) && bytes.byteLength === after.size,
      "password file changed while it was being read");
    let password: string;
    try {
      password = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new AcceptanceFailure("password file is not valid UTF-8");
    }
    if (password.endsWith("\r\n")) password = password.slice(0, -2);
    else if (password.endsWith("\n")) password = password.slice(0, -1);
    ensure(password.length > 0 && byteLength(password) <= MAX_PASSWORD_BYTES &&
      !password.includes("\0") && !/[\r\n]/.test(password),
    "password file content is invalid");
    return password;
  } finally {
    await handle.close();
  }
}

function hasAbsoluteDiskPath(value: string): boolean {
  const trimmed = value.trimStart();
  if (/^(?:[a-z]:[\\/]|\\\\[^\\]|file:\/\/)/i.test(trimmed)) return true;
  if (trimmed.startsWith("/") && !/^\/api(?:\/|$|\?)/.test(trimmed)) return true;
  return /[\s"'(](?:[a-z]:[\\/]|\\\\[^\\]|\/(?!api(?:\/|$|\?))|file:\/\/)/i.test(value);
}

const FORBIDDEN_RESPONSE_KEYS = /^(?:archivepath|config|configuration|databasepath|env|environment|manifest|manifestjson|previewpath|stack|stacktrace|storagepath)$/i;

export function assertSafeApiJson(value: unknown): void {
  let visited = 0;
  const visit = (candidate: unknown, depth: number): void => {
    visited += 1;
    ensure(visited <= 50_000 && depth <= 32, "API JSON exceeds the inspection bound");
    if (typeof candidate === "string") {
      ensure(!hasAbsoluteDiskPath(candidate), "API JSON exposed an absolute disk path");
      return;
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item, depth + 1);
      return;
    }
    if (!record(candidate)) return;
    const keys = Object.keys(candidate);
    ensure(!keys.some((key) => FORBIDDEN_RESPONSE_KEYS.test(key)),
      "API JSON exposed an internal diagnostic field");
    const looksLikeFullManifest = keys.includes("schemaVersion") && keys.includes("themeId") &&
      keys.includes("themeVersion") && keys.includes("files");
    ensure(!looksLikeFullManifest, "API JSON exposed a complete archive manifest");
    for (const [key, item] of Object.entries(candidate)) {
      ensure(!hasAbsoluteDiskPath(key), "API JSON exposed an unsafe key");
      visit(item, depth + 1);
    }
  };
  visit(value, 0);
}

function declaredResponseSize(response: Response): number | undefined {
  const header = response.headers.get("content-length");
  if (header === null) return undefined;
  ensure(/^(?:0|[1-9]\d*)$/.test(header), "response Content-Length is invalid");
  const size = Number(header);
  ensure(Number.isSafeInteger(size), "response Content-Length is invalid");
  return size;
}

export async function readBoundedResponseBody(
  response: Response,
  maximumBytes: number,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Uint8Array> {
  ensure(Number.isSafeInteger(maximumBytes) && maximumBytes >= 0,
    "response body bound is invalid");
  ensure(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= REQUEST_TIMEOUT_MS,
    "response body timeout is invalid");
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let completed = false;
  try {
    const declared = declaredResponseSize(response);
    ensure(declared === undefined || declared <= maximumBytes,
      "response Content-Length exceeds its bound");
    if (response.body === null) return new Uint8Array();
    reader = response.body.getReader();
    const timeoutFailure = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        const failure = new AcceptanceFailure("response body read timed out");
        reject(failure);
        void reader?.cancel(failure).catch(() => undefined);
      }, timeoutMs);
    });
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const item = await Promise.race([reader.read(), timeoutFailure]);
      if (item.done) break;
      ensure(item.value instanceof Uint8Array, "response body returned an invalid chunk");
      total += item.value.byteLength;
      ensure(Number.isSafeInteger(total) && total <= maximumBytes,
        "response body exceeds its bound");
      chunks.push(item.value);
    }
    const output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    completed = true;
    return output;
  } catch (error) {
    if (reader !== undefined) void reader.cancel().catch(() => undefined);
    else void response.body?.cancel().catch(() => undefined);
    throw error;
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    if (completed) reader?.releaseLock();
  }
}

async function readBoundedResponseText(
  response: Response,
  maximumBytes: number,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<string> {
  const bytes = await readBoundedResponseBody(response, maximumBytes, timeoutMs);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AcceptanceFailure("response body is not valid UTF-8");
  }
}

function assertSafeResponseHeaders(response: Response): void {
  response.headers.forEach((value, key) => {
    ensure(!hasAbsoluteDiskPath(key) && !hasAbsoluteDiskPath(value),
      "response headers exposed an absolute disk path");
  });
}

function fixtureBundle(
  source: ValidatedThemeBundle,
  id: string,
  version: string,
  name: string,
): ValidatedThemeBundle {
  return {
    ...source,
    theme: {
      ...source.theme,
      id,
      version,
      name,
    },
  };
}

export async function createAcceptanceArchives(options: {
  readonly nowMs?: number;
  readonly suffix?: string;
  readonly sourceDirectory?: string;
} = {}): Promise<AcceptanceArchiveSet> {
  const nowMs = options.nowMs ?? Date.now();
  const suffix = options.suffix ?? randomBytes(6).toString("hex");
  ensure(Number.isSafeInteger(nowMs) && nowMs > 0 && /^[a-f0-9]{6,24}$/.test(suffix),
    "acceptance archive identity input is invalid");
  const stamp = nowMs.toString(36);
  const mainId = `jinmo-staging-${stamp}-${suffix}`;
  const deleteId = `jinmo-staging-delete-${stamp}-${suffix}`;
  const mainVersion = `0.0.${nowMs}`;
  const deleteVersion = `0.0.${nowMs + 1}`;
  const source = await loadThemeDirectory(
    options.sourceDirectory ?? resolve(repositoryRoot, "themes/builtin/jinmo-midnight"),
  );
  const sourceUrl = source.theme.rights.source;
  const licenseId = source.theme.rights.licenseId;
  const attribution = source.theme.rights.attribution;
  ensure(typeof sourceUrl === "string" && sourceUrl.startsWith("https://") &&
    typeof licenseId === "string" && licenseId.trim().length > 0 &&
    typeof attribution === "string" && attribution.trim().length > 0,
  "Jinmo Midnight rights metadata is incomplete");
  const preview = source.files.get("preview.webp");
  ensure(preview !== undefined, "Jinmo Midnight preview is missing");

  const mainBytes = packTheme(fixtureBundle(
    source,
    mainId,
    mainVersion,
    "Jinmo Midnight Staging Acceptance",
  ));
  const deleteBytes = packTheme(fixtureBundle(
    source,
    deleteId,
    deleteVersion,
    "Jinmo Midnight Staging Delete Probe",
  ));
  return {
    main: {
      id: mainId,
      version: mainVersion,
      bytes: mainBytes,
      sha256: sha256(mainBytes),
      size: mainBytes.byteLength,
    },
    deleteProbe: {
      id: deleteId,
      version: deleteVersion,
      bytes: deleteBytes,
      sha256: sha256(deleteBytes),
      size: deleteBytes.byteLength,
    },
    previewSha256: sha256(preview),
    previewSize: preview.byteLength,
    rights: {
      licenseId,
      attribution,
      sourceUrl,
    },
  };
}

function abortableDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new AcceptanceFailure("acceptance was interrupted"));
  return new Promise((resolveDelay, rejectDelay) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolveDelay();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      rejectDelay(new AcceptanceFailure("acceptance was interrupted"));
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

function requestSignal(runSignal: AbortSignal, timeoutMs: number): AbortSignal {
  ensure(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= REQUEST_TIMEOUT_MS,
    "request timeout is invalid");
  return AbortSignal.any([runSignal, AbortSignal.timeout(timeoutMs)]);
}

class AcceptanceHttp {
  #lastRequestAt = 0;

  constructor(
    readonly baseUrl: string,
    readonly runSignal: AbortSignal,
  ) {}

  private async pace(): Promise<void> {
    const wait = this.#lastRequestAt + MIN_REQUEST_INTERVAL_MS - Date.now();
    if (wait > 0) await abortableDelay(wait, this.runSignal);
    this.#lastRequestAt = Date.now();
  }

  private url(path: string): URL {
    ensure(path.startsWith("/") && !path.startsWith("//"),
      "acceptance request path is invalid");
    const url = new URL(path, this.baseUrl);
    ensure(url.origin === this.baseUrl && url.protocol === "http:" &&
      url.hostname === LOOPBACK_HOST,
    "acceptance request escaped the loopback origin");
    return url;
  }

  async request(
    path: string,
    expectedStatus: number,
    init: RequestInit = {},
    timeoutMs: number = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    await this.pace();
    const response = await fetch(this.url(path), {
      ...init,
      redirect: "error",
      // The signal remains attached after headers arrive, so the deadline also
      // aborts a body that stalls while the caller is consuming it.
      signal: requestSignal(this.runSignal, timeoutMs),
    });
    try {
      assertSafeResponseHeaders(response);
      ensure(response.status === expectedStatus,
        "acceptance endpoint returned an unexpected HTTP status");
    } catch (error) {
      await response.body?.cancel().catch(() => undefined);
      throw error;
    }
    return response;
  }

  async json<T>(
    path: string,
    expectedStatus: number,
    init: RequestInit = {},
  ): Promise<JsonResponse<T>> {
    const response = await this.request(path, expectedStatus, init);
    ensure(response.headers.get("content-type")?.toLowerCase()
      .startsWith("application/json"), "acceptance endpoint did not return JSON");
    const text = await readBoundedResponseText(response, MAX_JSON_BYTES);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new AcceptanceFailure("acceptance endpoint returned invalid JSON");
    }
    assertSafeApiJson(value);
    return { response, value: value as T };
  }
}

function jsonHeaders(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return { "content-type": "application/json", ...extra };
}

function wrongLoopbackOrigin(baseUrl: string): string {
  const port = Number(new URL(baseUrl).port);
  const wrongPort = port === 65_535 ? 65_534 : port + 1;
  return `http://${LOOPBACK_HOST}:${wrongPort}`;
}

function multipartArchive(archive: Uint8Array, fileName: string): {
  readonly body: ArrayBuffer;
  readonly contentType: string;
} {
  const boundary = `----JinmoSkinLinuxAcceptance${randomBytes(12).toString("hex")}`;
  const prefix = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
    "Content-Type: application/vnd.open-chatgpt-skin+zip\r\n\r\n",
    "utf8",
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  const payload = Buffer.concat([prefix, Buffer.from(archive), suffix]);
  const body = new ArrayBuffer(payload.byteLength);
  new Uint8Array(body).set(payload);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

function apiErrorCode(value: unknown): string | undefined {
  if (!record(value) || !record(value.error)) return undefined;
  return typeof value.error.code === "string" ? value.error.code : undefined;
}

async function expectApiError(
  http: AcceptanceHttp,
  path: string,
  status: number,
  code: string,
  init: RequestInit,
): Promise<void> {
  const result = await http.json<unknown>(path, status, init);
  ensure(apiErrorCode(result.value) === code, "acceptance endpoint returned an unexpected API error");
}

function requiredString(owner: Record<string, unknown>, key: string): string {
  const value = owner[key];
  ensure(typeof value === "string" && value.length > 0,
    "acceptance response is missing a required string");
  return value;
}

function requiredNumber(owner: Record<string, unknown>, key: string): number {
  const value = owner[key];
  ensure(typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
    "acceptance response is missing a required number");
  return value;
}

function extractSession(response: Response, value: unknown): AdminSession {
  ensure(record(value), "login response is malformed");
  const csrfToken = requiredString(value, "csrfToken");
  ensure(csrfToken.length >= 32, "login response CSRF token is invalid");
  const setCookie = response.headers.get("set-cookie");
  ensure(typeof setCookie === "string" &&
    new RegExp(`^${SESSION_COOKIE_NAME}=`, "i").test(setCookie),
  "login response session cookie is invalid");
  ensure(/(?:^|;\s*)HttpOnly(?:;|$)/i.test(setCookie),
    "login response cookie is missing HttpOnly");
  ensure(/(?:^|;\s*)SameSite=Strict(?:;|$)/i.test(setCookie),
    "login response cookie is missing SameSite=Strict");
  ensure(/(?:^|;\s*)Path=\/api\/admin(?:;|$)/i.test(setCookie),
    "login response cookie path is invalid");
  ensure(!/(?:^|;\s*)Secure(?:;|$)/i.test(setCookie),
    "loopback HTTP session cookie unexpectedly uses Secure");
  const separator = setCookie.indexOf(";");
  ensure(separator > SESSION_COOKIE_NAME.length + 1, "login response cookie is malformed");
  return { cookie: setCookie.slice(0, separator), csrfToken };
}

function securityHeaderSummary(response: Response): HeaderSummary {
  const contentType = response.headers.get("content-type") ?? "";
  const cacheControl = response.headers.get("cache-control") ?? "";
  const xContentTypeOptions = response.headers.get("x-content-type-options") ?? "";
  const referrerPolicy = response.headers.get("referrer-policy") ?? "";
  const xFrameOptions = response.headers.get("x-frame-options") ?? "";
  const contentSecurityPolicy = response.headers.get("content-security-policy") ?? "";
  const permissionsPolicy = response.headers.get("permissions-policy") ?? "";
  const crossOriginResourcePolicy = response.headers.get("cross-origin-resource-policy") ?? "";
  ensure(contentType.toLowerCase().startsWith("application/json") &&
    xContentTypeOptions.toLowerCase().includes("nosniff") &&
    referrerPolicy.toLowerCase().includes("no-referrer") &&
    xFrameOptions.toUpperCase().includes("DENY") &&
    contentSecurityPolicy.includes("default-src") &&
    contentSecurityPolicy.includes("frame-ancestors 'none'") &&
    !contentSecurityPolicy.includes("'unsafe-eval'") &&
    permissionsPolicy.includes("camera=()") &&
    cacheControl.toLowerCase().includes("no-store") &&
    crossOriginResourcePolicy.toLowerCase().includes("same-origin"),
  "health response security headers are incomplete");
  return {
    contentType,
    cacheControl,
    xContentTypeOptions,
    referrerPolicy,
    xFrameOptions,
    contentSecurityPolicy,
    permissionsPolicy,
    crossOriginResourcePolicy,
  };
}

function binaryHeaderSummary(response: Response): HeaderSummary {
  const contentType = response.headers.get("content-type") ?? "";
  const cacheControl = response.headers.get("cache-control") ?? undefined;
  const contentLength = response.headers.get("content-length") ?? undefined;
  const contentDisposition = response.headers.get("content-disposition") ?? undefined;
  return {
    contentType,
    ...(cacheControl === undefined ? {} : { cacheControl }),
    ...(contentLength === undefined ? {} : { contentLength }),
    ...(contentDisposition === undefined ? {} : { contentDisposition }),
  };
}

function assertUpload(
  value: unknown,
  fixture: ArchiveFixture,
): { readonly internalId: string; readonly previewSha256: string; readonly previewSize: number } {
  ensure(record(value) && record(value.theme) && record(value.validation),
    "upload response is malformed");
  ensure(value.theme.status === "draft" && value.theme.themeId === fixture.id,
    "upload response draft identity is invalid");
  const internalId = requiredString(value.theme, "id");
  ensure(Array.isArray(value.theme.versions) && record(value.theme.versions[0]) &&
    value.theme.versions[0].version === fixture.version &&
    value.theme.versions[0].rightsStatus === "pending",
  "upload response version is not pending");
  ensure(value.validation.valid === true && value.validation.themeId === fixture.id &&
    value.validation.version === fixture.version &&
    value.validation.archiveSha256 === fixture.sha256 &&
    value.validation.archiveSize === fixture.size,
  "upload validation identity is invalid");
  const previewSha256 = requiredString(value.validation, "previewSha256");
  const previewSize = requiredNumber(value.validation, "previewSize");
  ensure(/^[a-f0-9]{64}$/.test(previewSha256) && previewSize > 0,
    "upload validation preview digest is invalid");
  ensure(Array.isArray(value.validation.checks) && value.validation.checks.length > 0 &&
    value.validation.checks.every((check) => record(check) && check.status === "passed"),
  "upload validation checks did not pass");
  return { internalId, previewSha256, previewSize };
}

function assertAdminStatus(value: unknown, status: string): Record<string, unknown> {
  ensure(record(value) && value.status === status && Array.isArray(value.versions),
    "administrator theme response has an unexpected status");
  return value;
}

function publicListContains(value: unknown, id: string, version: string): boolean {
  ensure(record(value) && Array.isArray(value.items) &&
    typeof value.total === "number" && typeof value.page === "number" &&
    typeof value.pageSize === "number", "public list response is malformed");
  return value.items.some((item) => record(item) && item.slug === id && item.version === version);
}

function assertPublicDetail(
  value: unknown,
  fixture: ArchiveFixture,
  rights: AcceptanceArchiveSet["rights"],
): Record<string, unknown> {
  ensure(record(value) && value.slug === fixture.id && value.themeId === fixture.id &&
    value.version === fixture.version && value.archiveSha256 === fixture.sha256 &&
    value.archiveSize === fixture.size && value.licenseId === rights.licenseId &&
    value.attribution === rights.attribution && value.sourceUrl === rights.sourceUrl &&
    value.previewUrl === `/api/themes/${fixture.id}/preview` &&
    value.downloadUrl === `/api/themes/${fixture.id}/download`,
  "public theme detail is malformed");
  requiredNumber(value, "downloadCount");
  return value;
}

export function createPauseReadyState(
  archives: AcceptanceArchiveSet,
  healthHeaders: HeaderSummary,
  previewHeaders: HeaderSummary,
): PauseReadyState {
  return {
    schemaVersion: 1,
    status: "ready",
    phase: "published",
    theme: {
      id: archives.main.id,
      slug: archives.main.id,
      version: archives.main.version,
      archiveSha256: archives.main.sha256,
      archiveSize: archives.main.size,
      previewSha256: archives.previewSha256,
      previewSize: archives.previewSize,
      archiveRelativePath:
        `themes/${archives.main.id}/${archives.main.version}/${archives.main.sha256}.ocskin`,
      previewRelativePath:
        `previews/${archives.main.id}/${archives.main.version}/${archives.previewSha256}.webp`,
    },
    headers: { health: healthHeaders, preview: previewHeaders },
    continueFile: "continue",
    timeoutSeconds: PAUSE_TIMEOUT_MS / 1_000,
  };
}

async function pathState(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (record(error) && error.code === "ENOENT") return null;
    throw error;
  }
}

async function pauseForInspection(
  directory: string,
  state: PauseReadyState,
  signal: AbortSignal,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  const directoryInfo = await lstat(directory);
  ensure(directoryInfo.isDirectory() && !directoryInfo.isSymbolicLink(),
    "pause directory must be a regular directory");
  const readyPath = resolve(directory, "ready.json");
  const continuePath = resolve(directory, "continue");
  ensure(await pathState(readyPath) === null && await pathState(continuePath) === null,
    "pause directory contains stale coordination files");
  const temporaryPath = resolve(directory, `.ready-${randomBytes(8).toString("hex")}.tmp`);
  try {
    await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    await rename(temporaryPath, readyPath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }

  const deadline = Date.now() + PAUSE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (signal.aborted) throw new AcceptanceFailure("acceptance was interrupted");
    const marker = await pathState(continuePath);
    if (marker !== null) {
      ensure(marker.isFile() && !marker.isSymbolicLink() && marker.size <= 64,
        "pause continuation marker is invalid");
      return;
    }
    await abortableDelay(PAUSE_POLL_MS, signal);
  }
  throw new AcceptanceFailure("pause inspection timed out");
}

async function bestEffortCleanupTheme(
  baseUrl: string,
  internalId: string | undefined,
  themeId: string,
  session: AdminSession | undefined,
): Promise<void> {
  if (!session) return;
  const headers = {
    origin: baseUrl,
    cookie: session.cookie,
    "x-csrf-token": session.csrfToken,
  };
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!internalId) {
        const list = await fetch(`${baseUrl}/api/admin/themes`, {
          redirect: "error",
          headers: { cookie: session.cookie },
          signal: AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
        });
        if (list.status === 200) {
          const text = await readBoundedResponseText(
            list,
            MAX_JSON_BYTES,
            CLEANUP_TIMEOUT_MS,
          );
          const value: unknown = JSON.parse(text);
          if (Array.isArray(value)) {
            const match = value.find((item) => record(item) && item.themeId === themeId);
            if (record(match) && typeof match.id === "string") internalId = match.id;
          }
        } else {
          await list.body?.cancel();
        }
      }
      if (!internalId) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
        continue;
      }

      const detail = await fetch(`${baseUrl}/api/admin/themes/${encodeURIComponent(internalId)}`, {
        redirect: "error",
        headers: { cookie: session.cookie },
        signal: AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
      });
      if (detail.status === 404) return;
      if (detail.status !== 200) {
        await detail.body?.cancel();
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
        continue;
      }
      const text = await readBoundedResponseText(
        detail,
        MAX_JSON_BYTES,
        CLEANUP_TIMEOUT_MS,
      );
      const value: unknown = JSON.parse(text);
      if (!record(value) || value.status === "withdrawn") return;
      const response = value.status === "published"
        ? await fetch(`${baseUrl}/api/admin/themes/${encodeURIComponent(internalId)}/withdraw`, {
          method: "POST",
          redirect: "error",
          headers: jsonHeaders(headers),
          body: "{}",
          signal: AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
        })
        : value.status === "draft"
          ? await fetch(`${baseUrl}/api/admin/themes/${encodeURIComponent(internalId)}`, {
            method: "DELETE",
            redirect: "error",
            headers: jsonHeaders(headers),
            body: "{}",
            signal: AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
          })
          : undefined;
      if (!response) return;
      await response.body?.cancel();
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }
  } catch {
    // Cleanup is deliberately best-effort; the final result remains redacted.
  }
}

async function uploadFixture(
  http: AcceptanceHttp,
  fixture: ArchiveFixture,
  headers: Readonly<Record<string, string>>,
): Promise<unknown> {
  const multipart = multipartArchive(fixture.bytes, `${fixture.id}-${fixture.version}.ocskin`);
  return (await http.json<unknown>("/api/admin/themes/upload", 201, {
    method: "POST",
    headers: { ...headers, "content-type": multipart.contentType },
    body: multipart.body,
  })).value;
}

async function main(): Promise<void> {
  const completed: AcceptancePhase[] = [];
  const runController = new AbortController();
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    runController.abort();
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);

  let arguments_: AcceptanceArguments | undefined;
  let session: AdminSession | undefined;
  let mainInternalId: string | undefined;
  let deleteInternalId: string | undefined;
  let archives: AcceptanceArchiveSet | undefined;
  let healthHeaders: HeaderSummary | undefined;
  let previewHeaders: HeaderSummary | undefined;
  let downloadHeaders: HeaderSummary | undefined;
  try {
    setStage("arguments");
    arguments_ = parseAcceptanceArguments(process.argv.slice(2));
    setStage("password-file");
    let password = await readAcceptancePassword(arguments_.passwordFile);
    setStage("archive-package");
    archives = await createAcceptanceArchives();
    const http = new AcceptanceHttp(arguments_.baseUrl, runController.signal);

    setStage("health-security");
    const health = await http.json<unknown>("/api/health", 200);
    ensure(record(health.value) && health.value.status === "ok" &&
      health.value.database === "ok" && health.value.storage === "ok",
    "Linux staging health is not ready");
    healthHeaders = securityHeaderSummary(health.response);
    completed.push("health-security");

    setStage("origin-auth");
    const wrongPassword = randomBytes(32).toString("base64url");
    await expectApiError(http, "/api/admin/login", 403, "ORIGIN_INVALID", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ password: wrongPassword }),
    });
    await expectApiError(http, "/api/admin/login", 403, "ORIGIN_INVALID", {
      method: "POST",
      headers: jsonHeaders({ origin: wrongLoopbackOrigin(arguments_.baseUrl) }),
      body: JSON.stringify({ password: wrongPassword }),
    });
    await expectApiError(http, "/api/admin/login", 401, "ADMIN_LOGIN_FAILED", {
      method: "POST",
      headers: jsonHeaders({ origin: arguments_.baseUrl }),
      body: JSON.stringify({ password: wrongPassword }),
    });
    const login = await http.json<unknown>("/api/admin/login", 200, {
      method: "POST",
      headers: jsonHeaders({ origin: arguments_.baseUrl }),
      body: JSON.stringify({ password }),
    });
    ensure(!JSON.stringify(login.value).includes(password),
      "login response reflected the administrator password");
    password = "";
    session = extractSession(login.response, login.value);
    completed.push("origin-auth");

    setStage("cookie-csrf");
    const csrfProbeId = randomUUID();
    const csrfProbeBody = JSON.stringify({ displayName: "Linux staging CSRF probe" });
    const baseAdminHeaders = { origin: arguments_.baseUrl, cookie: session.cookie };
    await expectApiError(
      http,
      `/api/admin/themes/${csrfProbeId}/metadata`,
      403,
      "CSRF_INVALID",
      {
        method: "PATCH",
        headers: jsonHeaders(baseAdminHeaders),
        body: csrfProbeBody,
      },
    );
    await expectApiError(
      http,
      `/api/admin/themes/${csrfProbeId}/metadata`,
      403,
      "CSRF_INVALID",
      {
        method: "PATCH",
        headers: jsonHeaders({
          ...baseAdminHeaders,
          "x-csrf-token": randomBytes(32).toString("base64url"),
        }),
        body: csrfProbeBody,
      },
    );
    const adminHeaders = {
      ...baseAdminHeaders,
      "x-csrf-token": session.csrfToken,
    };
    completed.push("cookie-csrf");

    setStage("upload-pending");
    const uploaded = assertUpload(
      await uploadFixture(http, archives.main, adminHeaders),
      archives.main,
    );
    mainInternalId = uploaded.internalId;
    ensure(uploaded.previewSha256 === archives.previewSha256 &&
      uploaded.previewSize === archives.previewSize,
    "uploaded preview digest does not match the source theme");
    await expectApiError(
      http,
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/publish`,
      409,
      "PUBLISH_RIGHTS_REQUIRED",
      { method: "POST", headers: jsonHeaders(adminHeaders), body: "{}" },
    );
    completed.push("upload-pending");

    setStage("draft-delete");
    const deleteUpload = assertUpload(
      await uploadFixture(http, archives.deleteProbe, adminHeaders),
      archives.deleteProbe,
    );
    deleteInternalId = deleteUpload.internalId;
    const deletedDraft = await http.request(
      `/api/admin/themes/${encodeURIComponent(deleteInternalId)}`,
      204,
      {
        method: "DELETE",
        headers: jsonHeaders(adminHeaders),
        body: "{}",
      },
    );
    await deletedDraft.body?.cancel();
    await expectApiError(
      http,
      `/api/admin/themes/${encodeURIComponent(deleteInternalId)}`,
      404,
      "THEME_NOT_FOUND",
      { headers: { cookie: session.cookie } },
    );
    deleteInternalId = undefined;
    completed.push("draft-delete");

    setStage("rights-gates");
    await expectApiError(
      http,
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/rights`,
      400,
      "RIGHTS_EVIDENCE_REQUIRED",
      {
        method: "PATCH",
        headers: jsonHeaders(adminHeaders),
        body: JSON.stringify({ rightsStatus: "verified" }),
      },
    );
    const rejected = await http.json<unknown>(
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/rights`,
      200,
      {
        method: "PATCH",
        headers: jsonHeaders(adminHeaders),
        body: JSON.stringify({
          rightsStatus: "rejected",
          evidence: null,
          reviewerNote: "Linux staging rejection gate probe",
        }),
      },
    );
    const rejectedTheme = assertAdminStatus(rejected.value, "draft");
    ensure(record((rejectedTheme.versions as unknown[])[0]) &&
      (rejectedTheme.versions as Record<string, unknown>[])[0]?.rightsStatus === "rejected",
    "rejected rights review was not persisted");
    await expectApiError(
      http,
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/publish`,
      409,
      "PUBLISH_RIGHTS_REQUIRED",
      { method: "POST", headers: jsonHeaders(adminHeaders), body: "{}" },
    );
    const reviewed = await http.json<unknown>(
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/rights`,
      200,
      {
        method: "PATCH",
        headers: jsonHeaders(adminHeaders),
        body: JSON.stringify({
          rightsStatus: "verified",
          evidence: {
            basis: "original",
            creator: "JinmoSkin Contributors",
            sourceUrl: archives.rights.sourceUrl,
            licenseDocument: "themes/builtin/jinmo-midnight/LICENSE.md",
            notes: "Original Jinmo Midnight source used by isolated Linux staging acceptance",
          },
          reviewerNote: "Complete original-work evidence verified by Linux staging acceptance",
        }),
      },
    );
    const reviewedTheme = assertAdminStatus(reviewed.value, "draft");
    const reviewedVersion = (reviewedTheme.versions as unknown[])[0];
    ensure(record(reviewedVersion) && reviewedVersion.rightsStatus === "verified" &&
      record(reviewedVersion.rightsEvidence) &&
      reviewedVersion.rightsEvidence.basis === "original" &&
      reviewedVersion.rightsEvidence.sourceUrl === archives.rights.sourceUrl &&
      typeof reviewedVersion.rightsEvidence.licenseDocument === "string" &&
      typeof reviewedVersion.rightsEvidence.notes === "string",
    "complete original rights evidence was not persisted");
    completed.push("rights-gates");

    setStage("publish-idempotency");
    const firstPublish = await http.json<unknown>(
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/publish`,
      200,
      { method: "POST", headers: jsonHeaders(adminHeaders), body: "{}" },
    );
    const firstPublished = assertAdminStatus(firstPublish.value, "published");
    const firstPublishedAt = requiredString(firstPublished, "publishedAt");
    const secondPublish = await http.json<unknown>(
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/publish`,
      200,
      { method: "POST", headers: jsonHeaders(adminHeaders), body: "{}" },
    );
    const secondPublished = assertAdminStatus(secondPublish.value, "published");
    ensure(secondPublished.publishedAt === firstPublishedAt &&
      secondPublished.currentVersion === archives.main.version,
    "repeat publish was not idempotent");
    completed.push("publish-idempotency");

    setStage("published-delete-denial");
    await expectApiError(
      http,
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}`,
      409,
      "THEME_DELETE_FORBIDDEN",
      { method: "DELETE", headers: jsonHeaders(adminHeaders), body: "{}" },
    );
    completed.push("published-delete-denial");

    setStage("public-read");
    const publicList = await http.json<unknown>("/api/themes?page=1&pageSize=50", 200);
    ensure(publicListContains(publicList.value, archives.main.id, archives.main.version),
      "published theme is missing from the public list");
    const publicDetailResponse = await http.json<unknown>(
      `/api/themes/${encodeURIComponent(archives.main.id)}`,
      200,
    );
    assertPublicDetail(publicDetailResponse.value, archives.main, archives.rights);
    const previewResponse = await http.request(
      `/api/themes/${encodeURIComponent(archives.main.id)}/preview`,
      200,
    );
    ensure(previewResponse.headers.get("content-type")?.toLowerCase().startsWith("image/webp"),
      "public preview content type is invalid");
    const previewBytes = await readBoundedResponseBody(previewResponse, archives.previewSize);
    ensure(previewBytes.byteLength === archives.previewSize &&
      sha256(previewBytes) === archives.previewSha256,
    "public preview digest is invalid");
    previewHeaders = binaryHeaderSummary(previewResponse);
    completed.push("public-read");

    if (arguments_.pauseDirectory !== undefined) {
      setStage("pause-inspection");
      await pauseForInspection(
        arguments_.pauseDirectory,
        createPauseReadyState(archives, healthHeaders, previewHeaders),
        runController.signal,
      );
      completed.push("pause-inspection");
    }

    setStage("download-integrity");
    const beforeDownload = assertPublicDetail(
      (await http.json<unknown>(`/api/themes/${encodeURIComponent(archives.main.id)}`, 200)).value,
      archives.main,
      archives.rights,
    );
    const priorDownloads = requiredNumber(beforeDownload, "downloadCount");
    const download = await http.request(
      `/api/themes/${encodeURIComponent(archives.main.id)}/download`,
      200,
    );
    ensure(download.headers.get("content-type")?.toLowerCase()
      .startsWith("application/vnd.open-chatgpt-skin+zip"),
    "download content type is invalid");
    ensure(download.headers.get("content-disposition") ===
      `attachment; filename="${archives.main.id}-${archives.main.version}.ocskin"`,
    "download content disposition is invalid");
    ensure(download.headers.get("x-accel-redirect") === null,
      "Nginx exposed its internal acceleration header");
    const downloadedBytes = await readBoundedResponseBody(download, archives.main.size);
    ensure(downloadedBytes.byteLength === archives.main.size &&
      sha256(downloadedBytes) === archives.main.sha256,
    "downloaded archive digest is invalid");
    downloadHeaders = binaryHeaderSummary(download);
    const afterDownload = assertPublicDetail(
      (await http.json<unknown>(`/api/themes/${encodeURIComponent(archives.main.id)}`, 200)).value,
      archives.main,
      archives.rights,
    );
    ensure(requiredNumber(afterDownload, "downloadCount") === priorDownloads + 1,
      "download counter did not increment exactly once");
    completed.push("download-integrity");

    setStage("direct-path-denial");
    for (const path of [
      `/_protected/themes/${archives.main.id}/${archives.main.version}/${archives.main.sha256}.ocskin`,
      `/storage/themes/${archives.main.id}/${archives.main.version}/${archives.main.sha256}.ocskin`,
      "/data/jinmoskin.sqlite",
      "/.env",
      "/.git/config",
    ]) {
      const response = await http.request(path, 404);
      await response.body?.cancel();
    }
    completed.push("direct-path-denial");

    setStage("withdraw-invisibility");
    const withdrawn = await http.json<unknown>(
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}/withdraw`,
      200,
      { method: "POST", headers: jsonHeaders(adminHeaders), body: "{}" },
    );
    assertAdminStatus(withdrawn.value, "withdrawn");
    const afterWithdrawList = await http.json<unknown>("/api/themes?page=1&pageSize=50", 200);
    ensure(!publicListContains(afterWithdrawList.value, archives.main.id, archives.main.version),
      "withdrawn theme remains in the public list");
    for (const path of [
      `/api/themes/${encodeURIComponent(archives.main.id)}`,
      `/api/themes/${encodeURIComponent(archives.main.id)}/preview`,
      `/api/themes/${encodeURIComponent(archives.main.id)}/download`,
    ]) {
      await expectApiError(http, path, 404, "THEME_NOT_FOUND", {});
    }
    completed.push("withdraw-invisibility");

    setStage("audit");
    const auditDetail = await http.json<unknown>(
      `/api/admin/themes/${encodeURIComponent(mainInternalId)}`,
      200,
      { headers: { cookie: session.cookie } },
    );
    const audited = assertAdminStatus(auditDetail.value, "withdrawn");
    ensure(Array.isArray(audited.auditLog), "administrator audit log is missing");
    const auditEntries = (audited.auditLog as unknown[]).filter(record);
    const actions = auditEntries.map((entry) => entry.action);
    ensure(actions.includes("theme.upload") && actions.includes("theme.rights.review") &&
      actions.filter((action) => action === "theme.publish").length >= 2 &&
      actions.includes("theme.withdraw"),
    "administrator audit actions are incomplete");
    const publishResults = auditEntries
      .filter((entry) => entry.action === "theme.publish" && record(entry.metadata))
      .map((entry) => (entry.metadata as Record<string, unknown>).result);
    ensure(publishResults.includes("published") && publishResults.includes("noop"),
      "publish audit does not prove idempotency");
    completed.push("audit");

    setStage("logout");
    const logout = await http.request("/api/admin/logout", 204, {
      method: "POST",
      headers: jsonHeaders(adminHeaders),
      body: "{}",
    });
    await logout.body?.cancel();
    completed.push("logout");
    session = undefined;

    ensure(healthHeaders !== undefined && previewHeaders !== undefined &&
      downloadHeaders !== undefined, "acceptance header summary is incomplete");
    process.stdout.write(`${JSON.stringify({
      acceptance: "passed",
      theme: {
        id: archives.main.id,
        version: archives.main.version,
        archiveSha256: archives.main.sha256,
        archiveSize: archives.main.size,
        previewSha256: archives.previewSha256,
        previewSize: archives.previewSize,
      },
      phases: completed,
      headers: {
        health: healthHeaders,
        preview: previewHeaders,
        download: downloadHeaders,
      },
    })}\n`);
  } finally {
    if (arguments_ !== undefined && session !== undefined) {
      if (archives !== undefined) {
        await bestEffortCleanupTheme(
          arguments_.baseUrl,
          deleteInternalId,
          archives.deleteProbe.id,
          session,
        );
        await bestEffortCleanupTheme(
          arguments_.baseUrl,
          mainInternalId,
          archives.main.id,
          session,
        );
      }
    }
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    if (interrupted) process.exitCode = 130;
  }
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const failure = process.exitCode === 130
      ? "interrupted"
      : error instanceof AcceptanceFailure
        ? "assertion"
        : "unexpected";
    process.stderr.write(`${JSON.stringify({
      acceptance: "failed",
      phase: activeStage,
      failure,
    })}\n`);
    if (process.exitCode !== 130) process.exitCode = 1;
  });
}
