import type {
  AdminSessionView,
  AdminThemeDetail,
  AdminThemeSummary,
  ApiErrorBody,
  HealthStatus,
  PublicThemeDetail,
  PublicThemeList,
  RightsEvidence,
  RightsStatus,
  UploadResult,
} from "@open-chatgpt-skin/market-core/contracts";
import { PRODUCT_IDENTITY } from "@open-chatgpt-skin/product-identity";

const API_ROOT = "/api";

export const MAX_THEME_ARCHIVE_BYTES = 32 * 1024 * 1024;

export class MarketApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly validationCode: string | null;

  constructor(options: {
    readonly message: string;
    readonly status: number;
    readonly code: string;
    readonly requestId?: string;
    readonly validationCode?: string;
  }) {
    super(options.message);
    this.name = "MarketApiError";
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId ?? null;
    this.validationCode = options.validationCode ?? null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function apiErrorBody(value: unknown): ApiErrorBody | null {
  if (!isRecord(value) || !isRecord(value.error)) return null;
  const error = value.error;
  if (typeof error.code !== "string" || typeof error.message !== "string" ||
    typeof error.requestId !== "string") {
    return null;
  }
  if (error.validationCode !== undefined &&
    typeof error.validationCode !== "string") {
    return null;
  }
  return {
    error: {
      code: error.code,
      message: error.message,
      requestId: error.requestId,
      ...(typeof error.validationCode === "string"
        ? { validationCode: error.validationCode }
        : {}),
    },
  };
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

async function responseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return undefined;
  }
  try {
    return await response.json() as unknown;
  } catch {
    return undefined;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  csrfToken?: string,
  acceptedStatuses: readonly number[] = [],
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (csrfToken) headers.set("X-CSRF-Token", csrfToken);
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      ...options,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new MarketApiError({
      message: `无法连接 ${PRODUCT_IDENTITY.productName} 市场服务，请稍后重试。`,
      status: 0,
      code: "NETWORK_UNAVAILABLE",
    });
  }

  const body = await responseBody(response);
  if (!response.ok && !acceptedStatuses.includes(response.status)) {
    const failure = apiErrorBody(body);
    if ((response.status === 401 || response.status === 403) &&
      path.startsWith("/admin/") && path !== "/admin/login" &&
      path !== "/admin/session" &&
      typeof window !== "undefined") {
      window.dispatchEvent(new Event("jinmoskin:admin-unauthorized"));
    }
    throw new MarketApiError({
      message: failure?.error.message ?? "市场服务暂时无法完成请求。",
      status: response.status,
      code: failure?.error.code ?? `HTTP_${response.status}`,
      ...(failure?.error.requestId
        ? { requestId: failure.error.requestId }
        : {}),
      ...(failure?.error.validationCode
        ? { validationCode: failure.error.validationCode }
        : {}),
    });
  }
  return body as T;
}

function healthStatus(value: unknown): HealthStatus | null {
  if (!isRecord(value) || (value.status !== "ok" && value.status !== "degraded") ||
    typeof value.version !== "string" ||
    (value.database !== "ok" && value.database !== "error") ||
    (value.storage !== "ok" && value.storage !== "error")) {
    return null;
  }
  return {
    status: value.status,
    version: value.version,
    database: value.database,
    storage: value.storage,
  };
}

function jsonBody(value: unknown): string {
  return JSON.stringify(value);
}

export interface UpdateMetadataInput {
  readonly displayName?: string;
  readonly description?: string | null;
}

export interface UpdateRightsInput {
  readonly rightsStatus: RightsStatus;
  readonly evidence?: RightsEvidence | null;
  readonly reviewerNote?: string | null;
}

type AdminThemeListResponse =
  | readonly AdminThemeSummary[]
  | { readonly items: readonly AdminThemeSummary[] };

export const marketApi = {
  async health(): Promise<HealthStatus> {
    const value = await request<unknown>("/health", {}, undefined, [503]);
    const parsed = healthStatus(value);
    if (!parsed) {
      throw new MarketApiError({
        message: "市场服务返回了无法识别的健康状态。",
        status: 502,
        code: "INVALID_HEALTH_RESPONSE",
      });
    }
    return parsed;
  },

  publicThemes(page: number, pageSize: number): Promise<PublicThemeList> {
    const query = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });
    return request<PublicThemeList>(`/themes?${query.toString()}`);
  },

  publicTheme(slug: string): Promise<PublicThemeDetail> {
    return request<PublicThemeDetail>(`/themes/${segment(slug)}`);
  },

  previewUrl(slug: string): string {
    return `${API_ROOT}/themes/${segment(slug)}/preview`;
  },

  downloadUrl(slug: string): string {
    return `${API_ROOT}/themes/${segment(slug)}/download`;
  },

  login(password: string): Promise<AdminSessionView> {
    return request<AdminSessionView>("/admin/login", {
      method: "POST",
      body: jsonBody({ password }),
    });
  },

  logout(csrfToken: string): Promise<void> {
    return request<void>("/admin/logout", { method: "POST" }, csrfToken);
  },

  session(): Promise<AdminSessionView> {
    return request<AdminSessionView>("/admin/session");
  },

  async adminThemes(): Promise<readonly AdminThemeSummary[]> {
    const result = await request<AdminThemeListResponse>("/admin/themes");
    if (Array.isArray(result)) {
      return result as readonly AdminThemeSummary[];
    }
    return (result as { readonly items: readonly AdminThemeSummary[] }).items;
  },

  adminTheme(id: string): Promise<AdminThemeDetail> {
    return request<AdminThemeDetail>(`/admin/themes/${segment(id)}`);
  },

  uploadTheme(file: File, csrfToken: string): Promise<UploadResult> {
    const body = new FormData();
    body.append("file", file, file.name);
    return request<UploadResult>("/admin/themes/upload", {
      method: "POST",
      body,
    }, csrfToken);
  },

  updateMetadata(
    id: string,
    input: UpdateMetadataInput,
    csrfToken: string,
  ): Promise<AdminThemeDetail> {
    return request<AdminThemeDetail>(
      `/admin/themes/${segment(id)}/metadata`,
      { method: "PATCH", body: jsonBody(input) },
      csrfToken,
    );
  },

  updateRights(
    id: string,
    input: UpdateRightsInput,
    csrfToken: string,
  ): Promise<AdminThemeDetail> {
    return request<AdminThemeDetail>(
      `/admin/themes/${segment(id)}/rights`,
      { method: "PATCH", body: jsonBody(input) },
      csrfToken,
    );
  },

  publishTheme(id: string, csrfToken: string): Promise<AdminThemeDetail> {
    return request<AdminThemeDetail>(
      `/admin/themes/${segment(id)}/publish`,
      { method: "POST" },
      csrfToken,
    );
  },

  withdrawTheme(id: string, csrfToken: string): Promise<AdminThemeDetail> {
    return request<AdminThemeDetail>(
      `/admin/themes/${segment(id)}/withdraw`,
      { method: "POST" },
      csrfToken,
    );
  },

  deleteTheme(id: string, csrfToken: string): Promise<void> {
    return request<void>(
      `/admin/themes/${segment(id)}`,
      { method: "DELETE" },
      csrfToken,
    );
  },
};

export function marketErrorMessage(error: unknown): string {
  if (error instanceof MarketApiError) {
    const reference = error.requestId ? `（请求编号：${error.requestId}）` : "";
    return `${error.message}${reference}`;
  }
  return error instanceof Error ? error.message : "发生未知错误。";
}

export function serviceUnavailable(error: unknown): boolean {
  return error instanceof MarketApiError &&
    (error.status === 0 || error.status === 502 || error.status === 503 ||
      error.status === 504);
}
