import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import cookie from "@fastify/cookie";
import multipart, { type Multipart, type MultipartFile } from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import {
  MarketError,
  type AdminSessionView,
  type AdminThemeDetail,
  type AdminThemeSummary,
  type AuthenticatedAdminSession,
  type CreatedAdminSession,
  type DownloadDescriptor,
  type HealthStatus,
  type PreviewDescriptor,
  type PublicThemeDetail,
  type PublicThemeList,
  type RightsEvidence,
  type RightsStatus,
  type UploadResult,
} from "@open-chatgpt-skin/market-core";
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import type { MarketApiConfig, MarketTrustProxy } from "./config.js";
import {
  adminIdParamsSchema,
  asRightsEvidence,
  emptyObjectSchema,
  loginBodySchema,
  metadataBodySchema,
  parseInput,
  publicListQuerySchema,
  rightsBodySchema,
  slugParamsSchema,
} from "./schemas.js";

export const SESSION_COOKIE_NAME = "jinmoskin_admin_session";
export const UPLOAD_FIELD_NAME = "file";
export const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;
const MULTIPART_BODY_LIMIT = MAX_UPLOAD_BYTES + 256 * 1024;
const JSON_BODY_LIMIT = 64 * 1024;
const INTERNAL_THEME_PREFIX = "/_protected/themes/";

export interface MarketApiStorage {
  createObjectReadStream(relativePath: string): Readable;
}

export interface MarketApiService {
  readonly storage: MarketApiStorage;
  health(): Promise<{ readonly database: boolean; readonly storage: boolean }>;
  listPublicThemes(page: number, requestedPageSize: number): PublicThemeList;
  publicTheme(slug: string): PublicThemeDetail;
  preparePreview(slug: string): Promise<PreviewDescriptor>;
  prepareDownload(slug: string): Promise<DownloadDescriptor>;
  listAdminThemes(): readonly AdminThemeSummary[];
  adminTheme(id: string): AdminThemeDetail;
  uploadTheme(input: AsyncIterable<Uint8Array>): Promise<UploadResult>;
  updateMetadata(
    id: string,
    values: { readonly displayName?: string; readonly description?: string | null },
  ): AdminThemeDetail;
  reviewRights(
    id: string,
    rightsStatus: RightsStatus,
    evidence: RightsEvidence | null,
    reviewerNote: string | null,
  ): AdminThemeDetail;
  publishTheme(id: string): Promise<AdminThemeDetail>;
  withdrawTheme(id: string): Promise<AdminThemeDetail>;
  deleteDraft(id: string): Promise<void>;
}

export interface MarketApiSessions {
  login(password: string): Promise<CreatedAdminSession | null>;
  authenticate(token: string | undefined): AuthenticatedAdminSession | null;
  assertCsrf(session: AuthenticatedAdminSession, supplied: string | undefined): void;
  logout(token: string | undefined): void;
  cleanupExpired(): number;
}

export interface CreateMarketAppOptions {
  readonly config: MarketApiConfig;
  readonly service: MarketApiService;
  readonly sessions: MarketApiSessions;
  readonly logger?: boolean;
  readonly onClose?: () => void | Promise<void>;
}

interface Errorish extends Error {
  readonly code?: string;
  readonly statusCode?: number;
}

function mutableTrustProxy(value: MarketTrustProxy): boolean | number | string | string[] {
  return Array.isArray(value) ? [...value] : value as boolean | number | string;
}

function loggerOptions(config: MarketApiConfig) {
  if (config.logLevel === "silent") return false;
  return {
    level: config.logLevel,
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "req.headers.x-csrf-token",
        "res.headers.set-cookie",
        "password",
        "sessionToken",
        "csrfToken",
      ],
      censor: "[REDACTED]",
    },
    serializers: {
      req(request: { readonly method?: unknown; readonly url?: unknown }): Record<string, unknown> {
        return {
          method: typeof request.method === "string" ? request.method : undefined,
          url: typeof request.url === "string" ? request.url.split("?", 1)[0] : undefined,
        };
      },
      res(response: { readonly statusCode?: unknown }): Record<string, unknown> {
        return {
          statusCode: typeof response.statusCode === "number" ? response.statusCode : undefined,
        };
      },
    },
  };
}

async function secureHeaders(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  reply.header("X-Request-Id", String(request.id));
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header(
    "Content-Security-Policy",
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  reply.header(
    "Permissions-Policy",
    "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  );
  reply.header("X-Frame-Options", "DENY");
  reply.header("Cross-Origin-Resource-Policy", "same-origin");
  reply.header("Cache-Control", "no-store");
}

function apiError(
  code: string,
  message: string,
  requestId: string,
  validationCode?: string,
): { readonly error: {
  readonly code: string;
  readonly message: string;
  readonly requestId: string;
  readonly validationCode?: string;
} } {
  return {
    error: {
      code,
      message,
      requestId,
      ...(validationCode === undefined ? {} : { validationCode }),
    },
  };
}

function boundedStatus(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isInteger(value) && value >= 400 && value <= 599
    ? value
    : fallback;
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("statusCode" in error)) return undefined;
  return typeof error.statusCode === "number" ? error.statusCode : undefined;
}

function multipartError(
  error: unknown,
  requestBodyIsMultipart: boolean = true,
): { readonly status: number; readonly code: string } | null {
  const code = errorCode(error);
  if (code === "FST_REQ_FILE_TOO_LARGE" ||
    (requestBodyIsMultipart && code === "FST_ERR_CTP_BODY_TOO_LARGE")) {
    return { status: 413, code: "UPLOAD_TOO_LARGE" };
  }
  if (code === "FST_FILES_LIMIT" || code === "FST_FIELDS_LIMIT" || code === "FST_PARTS_LIMIT" ||
    code === "FST_INVALID_MULTIPART_CONTENT_TYPE") {
    return { status: 400, code: "UPLOAD_MULTIPART_INVALID" };
  }
  return null;
}

function normalizeMultipartStreamError(error: unknown): MarketError {
  if (error instanceof MarketError) return error;
  const failure = multipartError(error);
  if (failure) {
    return new MarketError(
      failure.code,
      failure.status === 413 ? "theme upload exceeds the size limit" : "multipart upload is invalid",
      failure.status,
    );
  }
  return new MarketError("UPLOAD_MULTIPART_INVALID", "multipart upload is invalid", 400);
}

function setErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).send(apiError(
      "ROUTE_NOT_FOUND",
      "route was not found",
      String(request.id),
    ));
  });

  app.setErrorHandler((error: Errorish, request, reply) => {
    if (reply.sent) {
      request.log.error({ requestId: request.id, errorName: error.name }, "response stream failed");
      return;
    }

    if (error instanceof MarketError) {
      const status = boundedStatus(error.statusCode, 500);
      if (status >= 500) {
        request.log.error(
          { requestId: request.id, errorCode: error.code, errorName: error.name },
          "market request failed",
        );
        void reply.code(status).send(apiError(
          "INTERNAL_ERROR",
          "internal server error",
          String(request.id),
        ));
        return;
      }
      void reply.code(status).send(apiError(
        error.code,
        error.message,
        String(request.id),
        error.validationCode,
      ));
      return;
    }

    const multipartFailure = multipartError(
      error,
      typeof request.isMultipart === "function" && request.isMultipart(),
    );
    if (multipartFailure) {
      void reply.code(multipartFailure.status).send(apiError(
        multipartFailure.code,
        multipartFailure.status === 413 ? "theme upload exceeds the size limit" : "multipart upload is invalid",
        String(request.id),
      ));
      return;
    }

    const status = boundedStatus(errorStatus(error), 500);
    if (errorCode(error) === "FST_ERR_CTP_BODY_TOO_LARGE" || status === 413) {
      void reply.code(413).send(apiError(
        "REQUEST_BODY_TOO_LARGE",
        "request body exceeds the size limit",
        String(request.id),
      ));
      return;
    }
    if (status === 429) {
      void reply.code(429).send(apiError(
        "RATE_LIMITED",
        "request rate limit exceeded",
        String(request.id),
      ));
      return;
    }
    if (errorCode(error) === "FST_ERR_CTP_INVALID_MEDIA_TYPE" || status === 415) {
      void reply.code(415).send(apiError(
        "REQUEST_CONTENT_TYPE_UNSUPPORTED",
        "request content type is unsupported",
        String(request.id),
      ));
      return;
    }
    if (status === 400 || errorCode(error) === "FST_ERR_CTP_INVALID_JSON_BODY") {
      void reply.code(400).send(apiError(
        "REQUEST_BODY_INVALID",
        "request body is invalid",
        String(request.id),
        "REQUEST_BODY_INVALID",
      ));
      return;
    }
    if (status >= 400 && status < 500) {
      void reply.code(status).send(apiError(
        "REQUEST_REJECTED",
        "request was rejected",
        String(request.id),
      ));
      return;
    }

    request.log.error(
      { requestId: request.id, errorCode: errorCode(error), errorName: error.name },
      "unhandled market request error",
    );
    void reply.code(500).send(apiError(
      "INTERNAL_ERROR",
      "internal server error",
      String(request.id),
    ));
  });
}

function assertExactOrigin(request: FastifyRequest, publicOrigin: string): void {
  if (request.headers.origin !== publicOrigin) {
    throw new MarketError("ORIGIN_INVALID", "request origin validation failed", 403);
  }
}

function csrfHeader(request: FastifyRequest): string | undefined {
  const value = request.headers["x-csrf-token"];
  return typeof value === "string" ? value : undefined;
}

function cookieOptions(secure: boolean): {
  readonly httpOnly: true;
  readonly sameSite: "strict";
  readonly secure: boolean;
  readonly path: "/api/admin";
} {
  return { httpOnly: true, sameSite: "strict", secure, path: "/api/admin" };
}

function safeContentDisposition(fileName: string): string {
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 180);
  return `attachment; filename="${safeName || "theme.ocskin"}"`;
}

function xAccelThemePath(relativePath: string): string {
  if (!relativePath.startsWith("themes/") || relativePath.includes("\\") ||
    relativePath.includes("\0")) {
    throw new MarketError("DOWNLOAD_PATH_INVALID", "download object path is invalid", 500);
  }
  const segments = relativePath.slice("themes/".length).split("/");
  if (segments.length < 3 || segments.some((segment) =>
    !segment || segment === "." || segment === ".." || segment.length > 255 ||
    !/^[A-Za-z0-9.-]+$/.test(segment))) {
    throw new MarketError("DOWNLOAD_PATH_INVALID", "download object path is invalid", 500);
  }
  return INTERNAL_THEME_PREFIX + segments.map(encodeURIComponent).join("/");
}

async function* uploadBytes(
  stream: Readable & { readonly truncated?: boolean },
  remainingParts: AsyncIterator<Multipart>,
): AsyncIterable<Uint8Array> {
  try {
    for await (const chunk of stream as AsyncIterable<unknown>) {
      if (!(chunk instanceof Uint8Array)) {
        throw new MarketError("UPLOAD_INVALID", "upload stream returned invalid bytes", 400);
      }
      yield chunk;
    }
    if (stream.truncated) {
      throw new MarketError("UPLOAD_TOO_LARGE", "theme archive exceeds 32 MiB", 413);
    }

    const extraPart = await remainingParts.next();
    if (!extraPart.done) {
      if (extraPart.value.type === "file") extraPart.value.file.resume();
      throw new MarketError(
        "UPLOAD_MULTIPART_INVALID",
        "exactly one multipart file is required",
        400,
      );
    }
  } catch (error) {
    throw normalizeMultipartStreamError(error);
  }
}

function validateUploadPart(part: {
  readonly fieldname: string;
  readonly filename: string;
  readonly mimetype: string;
}): void {
  if (part.fieldname !== UPLOAD_FIELD_NAME) {
    throw new MarketError("UPLOAD_FIELD_INVALID", "multipart file field is invalid", 400);
  }
  if (!part.filename || part.filename.length > 255 || part.filename.includes("\0") ||
    !part.filename.toLowerCase().endsWith(".ocskin")) {
    throw new MarketError("UPLOAD_FILENAME_INVALID", "uploaded file name is invalid", 400);
  }
  const mime = part.mimetype.toLowerCase();
  if (mime !== "application/vnd.open-chatgpt-skin+zip" && mime !== "application/zip" &&
    mime !== "application/octet-stream") {
    throw new MarketError("UPLOAD_CONTENT_TYPE_INVALID", "uploaded file content type is invalid", 415);
  }
}

export function createMarketApp(options: CreateMarketAppOptions): FastifyInstance {
  const { config, service, sessions } = options;
  const app = Fastify({
    logger: options.logger === false ? false : loggerOptions(config),
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: mutableTrustProxy(config.trustProxy),
    bodyLimit: JSON_BODY_LIMIT,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    exposeHeadRoutes: false,
    routerOptions: {
      maxParamLength: 128,
    },
    onProtoPoisoning: "error",
    onConstructorPoisoning: "error",
  });

  app.addHook("onRequest", secureHeaders);
  app.addHook("onResponse", (request, reply, done) => {
    request.log.info({
      requestId: request.id,
      method: request.method,
      route: request.routeOptions.url,
      statusCode: reply.statusCode,
      responseTimeMs: Math.round(reply.elapsedTime),
    }, "request completed");
    done();
  });

  app.register(cookie);
  app.register(multipart, {
    attachFieldsToBody: false,
    throwFileSizeLimit: true,
    limits: {
      fieldNameSize: 64,
      fieldSize: 1,
      fields: 0,
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
      headerPairs: 32,
      parts: 1,
    },
  });
  app.register(rateLimit, {
    global: false,
    cache: 1_000,
    skipOnError: false,
  });

  setErrorHandling(app);

  // Route-level rate limits are installed by the plugin's onRoute hook. Defer
  // route registration until all preceding plugins have finished booting.
  app.after(() => {
  const authenticatedSessions = new WeakMap<FastifyRequest, AuthenticatedAdminSession>();
  const requireOrigin = async (request: FastifyRequest): Promise<void> => {
    assertExactOrigin(request, config.publicOrigin);
  };
  const requireAdmin = async (request: FastifyRequest): Promise<void> => {
    const token = request.cookies[SESSION_COOKIE_NAME];
    const session = sessions.authenticate(token);
    if (!session) throw new MarketError("ADMIN_AUTH_REQUIRED", "administrator authentication is required", 401);
    authenticatedSessions.set(request, session);
  };
  const requireCsrf = async (request: FastifyRequest): Promise<void> => {
    const session = authenticatedSessions.get(request);
    if (!session) throw new MarketError("ADMIN_AUTH_REQUIRED", "administrator authentication is required", 401);
    sessions.assertCsrf(session, csrfHeader(request));
  };
  const sessionFor = (request: FastifyRequest): AuthenticatedAdminSession => {
    const session = authenticatedSessions.get(request);
    if (!session) throw new MarketError("ADMIN_AUTH_REQUIRED", "administrator authentication is required", 401);
    return session;
  };
  const writeGuards = [requireOrigin, requireAdmin, requireCsrf];

  app.addHook("preValidation", async (request) => {
    const route = request.routeOptions.url;
    if (!route?.startsWith("/api/") || route === "/api/themes") return;
    parseInput(
      emptyObjectSchema,
      request.query,
      route.startsWith("/api/admin") ? "ADMIN_QUERY_INVALID" : "REQUEST_QUERY_INVALID",
    );
  });

  app.get("/api/health", async (_request, reply): Promise<HealthStatus> => {
    const health = await service.health();
    const ready = health.database && health.storage;
    void reply.code(ready ? 200 : 503);
    return {
      status: ready ? "ok" : "degraded",
      version: config.version,
      database: health.database ? "ok" : "error",
      storage: health.storage ? "ok" : "error",
    };
  });

  app.get("/api/themes", async (request): Promise<PublicThemeList> => {
    const query = parseInput(publicListQuerySchema, request.query, "PUBLIC_THEME_QUERY_INVALID");
    return service.listPublicThemes(query.page, query.pageSize);
  });

  app.get("/api/themes/:slug", async (request): Promise<PublicThemeDetail> => {
    const { slug } = parseInput(slugParamsSchema, request.params, "THEME_SLUG_INVALID");
    return service.publicTheme(slug);
  });

  app.get("/api/themes/:slug/preview", {
    config: {
      rateLimit: {
        max: 60,
        timeWindow: "1 minute",
      },
    },
  }, async (request, reply) => {
    const { slug } = parseInput(slugParamsSchema, request.params, "THEME_SLUG_INVALID");
    const descriptor = await service.preparePreview(slug);
    const stream = service.storage.createObjectReadStream(descriptor.relativePath);
    void reply
      .type(descriptor.contentType)
      .header("Content-Length", String(descriptor.size))
      .header("Cache-Control", "public, max-age=300, must-revalidate")
      .header("Accept-Ranges", "none");
    return reply.send(stream);
  });

  app.get("/api/themes/:slug/download", {
    config: {
      // This route performs a durable SQLite counter write before Nginx serves
      // the object. Bound those writes per client as well as the response rate.
      rateLimit: {
        max: 60,
        timeWindow: "1 minute",
      },
    },
  }, async (request, reply) => {
    const { slug } = parseInput(slugParamsSchema, request.params, "THEME_SLUG_INVALID");
    const descriptor = await service.prepareDownload(slug);
    void reply
      .type(descriptor.contentType)
      .header("Content-Disposition", safeContentDisposition(descriptor.fileName))
      .header("Cache-Control", "no-store")
      .header("Accept-Ranges", "none");
    if (config.useXAccelRedirect) {
      void reply.header("X-Accel-Redirect", xAccelThemePath(descriptor.relativePath));
      return reply.send();
    }
    void reply.header("Content-Length", String(descriptor.size));
    return reply.send(service.storage.createObjectReadStream(descriptor.relativePath));
  });

  let loginInFlight = false;
  app.post("/api/admin/login", {
    preHandler: requireOrigin,
    config: {
      rateLimit: {
        max: 5,
        timeWindow: "1 minute",
      },
    },
  }, async (request, reply): Promise<AdminSessionView> => {
    const body = parseInput(loginBodySchema, request.body, "ADMIN_LOGIN_BODY_INVALID");
    if (loginInFlight) {
      throw new MarketError("ADMIN_LOGIN_BUSY", "administrator login is temporarily unavailable", 429);
    }
    loginInFlight = true;
    try {
      const created = await sessions.login(body.password);
      if (!created) {
        throw new MarketError("ADMIN_LOGIN_FAILED", "invalid administrator credentials", 401);
      }
      void reply.setCookie(SESSION_COOKIE_NAME, created.token, {
        ...cookieOptions(config.secureCookies),
        expires: new Date(created.expiresAt),
      });
      return {
        authenticated: true,
        csrfToken: created.csrfToken,
        expiresAt: created.expiresAt,
      };
    } finally {
      loginInFlight = false;
    }
  });

  app.post("/api/admin/logout", {
    preHandler: writeGuards,
  }, async (request, reply) => {
    parseInput(emptyObjectSchema, request.body, "EMPTY_BODY_REQUIRED");
    sessions.logout(request.cookies[SESSION_COOKIE_NAME]);
    void reply.clearCookie(SESSION_COOKIE_NAME, cookieOptions(config.secureCookies));
    return reply.code(204).send();
  });

  app.get("/api/admin/session", {
    preHandler: requireAdmin,
  }, async (request): Promise<AdminSessionView> => {
    const session = sessionFor(request);
    return {
      authenticated: true,
      csrfToken: session.csrfToken,
      expiresAt: session.record.expiresAt,
    };
  });

  app.get("/api/admin/themes", {
    preHandler: requireAdmin,
  }, async (request): Promise<readonly AdminThemeSummary[]> => {
    parseInput(emptyObjectSchema, request.query, "ADMIN_THEME_QUERY_INVALID");
    return service.listAdminThemes();
  });

  app.get("/api/admin/themes/:id", {
    preHandler: requireAdmin,
  }, async (request): Promise<AdminThemeDetail> => {
    const { id } = parseInput(adminIdParamsSchema, request.params, "ADMIN_THEME_ID_INVALID");
    return service.adminTheme(id);
  });

  app.post("/api/admin/themes/upload", {
    preHandler: writeGuards,
    bodyLimit: MULTIPART_BODY_LIMIT,
  }, async (request, reply): Promise<UploadResult> => {
    if (!request.isMultipart()) {
      throw new MarketError("UPLOAD_CONTENT_TYPE_INVALID", "multipart/form-data is required", 415);
    }
    const parts = request.parts({
      limits: {
        fieldNameSize: 64,
        fieldSize: 1,
        fields: 0,
        fileSize: MAX_UPLOAD_BYTES,
        files: 1,
        headerPairs: 32,
        parts: 1,
      },
    });
    let firstPart: IteratorResult<Multipart>;
    try {
      firstPart = await parts.next();
    } catch (error) {
      throw normalizeMultipartStreamError(error);
    }
    if (firstPart.done) {
      throw new MarketError("UPLOAD_FILE_REQUIRED", "theme archive file is required", 400);
    }
    if (firstPart.value.type !== "file") {
      throw new MarketError("UPLOAD_MULTIPART_INVALID", "multipart fields are not allowed", 400);
    }
    const part: MultipartFile = firstPart.value;
    validateUploadPart(part);
    const result = await service.uploadTheme(uploadBytes(part.file, parts));
    void reply.code(201);
    return result;
  });

  app.patch("/api/admin/themes/:id/metadata", {
    preHandler: writeGuards,
  }, async (request): Promise<AdminThemeDetail> => {
    const { id } = parseInput(adminIdParamsSchema, request.params, "ADMIN_THEME_ID_INVALID");
    const body = parseInput(metadataBodySchema, request.body, "THEME_METADATA_INVALID");
    return service.updateMetadata(id, {
      ...(body.displayName === undefined ? {} : { displayName: body.displayName }),
      ...(body.description === undefined ? {} : { description: body.description }),
    });
  });

  app.patch("/api/admin/themes/:id/rights", {
    preHandler: writeGuards,
  }, async (request): Promise<AdminThemeDetail> => {
    const { id } = parseInput(adminIdParamsSchema, request.params, "ADMIN_THEME_ID_INVALID");
    const body = parseInput(rightsBodySchema, request.body, "THEME_RIGHTS_REVIEW_INVALID");
    const evidence = body.evidence ? asRightsEvidence(body.evidence) : null;
    return service.reviewRights(
      id,
      body.rightsStatus,
      evidence,
      body.reviewerNote ?? null,
    );
  });

  app.post("/api/admin/themes/:id/publish", {
    preHandler: writeGuards,
  }, async (request): Promise<AdminThemeDetail> => {
    const { id } = parseInput(adminIdParamsSchema, request.params, "ADMIN_THEME_ID_INVALID");
    parseInput(emptyObjectSchema, request.body, "EMPTY_BODY_REQUIRED");
    return service.publishTheme(id);
  });

  app.post("/api/admin/themes/:id/withdraw", {
    preHandler: writeGuards,
  }, async (request): Promise<AdminThemeDetail> => {
    const { id } = parseInput(adminIdParamsSchema, request.params, "ADMIN_THEME_ID_INVALID");
    parseInput(emptyObjectSchema, request.body, "EMPTY_BODY_REQUIRED");
    return service.withdrawTheme(id);
  });

  app.delete("/api/admin/themes/:id", {
    preHandler: writeGuards,
  }, async (request, reply) => {
    const { id } = parseInput(adminIdParamsSchema, request.params, "ADMIN_THEME_ID_INVALID");
    parseInput(emptyObjectSchema, request.body, "EMPTY_BODY_REQUIRED");
    await service.deleteDraft(id);
    return reply.code(204).send();
  });

  const cleanupTimer = setInterval(() => {
    try {
      const removed = sessions.cleanupExpired();
      if (removed > 0) app.log.info({ expiredSessionsRemoved: removed }, "expired sessions cleaned");
    } catch (error) {
      app.log.error(
        { errorName: error instanceof Error ? error.name : "UnknownError" },
        "expired session cleanup failed",
      );
    }
  }, config.sessionCleanupIntervalMs);
  cleanupTimer.unref();

  app.addHook("onClose", async () => {
    clearInterval(cleanupTimer);
    await options.onClose?.();
  });
  });

  return app;
}

export const createApp = createMarketApp;
export const buildApp = createMarketApp;
