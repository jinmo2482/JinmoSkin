// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type {
  AdminSessionView,
  AdminThemeDetail,
  HealthStatus,
  PublicThemeList,
} from "@open-chatgpt-skin/market-core/contracts";
import { MarketApp } from "../apps/market-web/src/App.js";
import { marketApi } from "../apps/market-web/src/api.js";
import { AuthProvider } from "../apps/market-web/src/auth.js";

const NOW = "2026-07-23T00:00:00.000Z";
const SESSION: AdminSessionView = {
  authenticated: true,
  csrfToken: "csrf-test-token",
  expiresAt: "2100-01-01T00:00:00.000Z",
};
const HEALTH: HealthStatus = {
  status: "ok",
  version: "0.1.0",
  database: "ok",
  storage: "ok",
};

function json(value: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function unauthorized(): Response {
  return json({
    error: {
      code: "ADMIN_AUTH_REQUIRED",
      message: "administrator authentication is required",
      requestId: "request-test",
    },
  }, 401);
}

function adminDetail(options: {
  readonly themeStatus?: "draft" | "published";
  readonly versionStatus?: "draft" | "published";
  readonly rightsStatus?: "pending" | "verified";
  readonly version?: string;
} = {}): AdminThemeDetail {
  const version = options.version ?? "1.0.0";
  const rightsStatus = options.rightsStatus ?? "pending";
  return {
    id: "ebc1776c-9f79-48f1-8965-53cab775f190",
    themeId: "jinmo-midnight",
    slug: "jinmo-midnight",
    displayName: "Jinmo Midnight",
    description: "Safe theme",
    author: "JinmoSkin Contributors",
    status: options.themeStatus ?? "draft",
    currentVersion: options.themeStatus === "published" ? "1.0.0" : null,
    createdAt: NOW,
    updatedAt: NOW,
    publishedAt: options.themeStatus === "published" ? NOW : null,
    withdrawnAt: null,
    versions: [{
      id: "14f7602f-2cb9-4575-8dfa-7496fa9f219d",
      version,
      status: options.versionStatus ?? "draft",
      schemaVersion: 3,
      archiveSha256: "a".repeat(64),
      archiveSize: 1024,
      previewSha256: "b".repeat(64),
      previewSize: 512,
      licenseId: "MIT",
      attribution: "JinmoSkin Contributors",
      sourceUrl: "https://github.com/jinmo2482/JinmoSkin",
      rightsStatus,
      rightsEvidence: rightsStatus === "verified"
        ? { basis: "original", creator: "JinmoSkin Contributors" }
        : null,
      reviewerNote: null,
      validationSummary: {
        valid: true,
        themeId: "jinmo-midnight",
        version,
        archiveSha256: "a".repeat(64),
        archiveSize: 1024,
        previewSha256: "b".repeat(64),
        previewSize: 512,
        checks: [{ name: "archive", status: "passed" }],
      },
      createdAt: NOW,
      publishedAt: options.versionStatus === "published" ? NOW : null,
    }],
    auditLog: [],
  };
}

function renderMarket(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <MarketApp />
      </AuthProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn());
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("JinmoSkin market web", () => {
  it("renders only public API data as text and shows the third-party disclaimer", async () => {
    const themes: PublicThemeList = {
      items: [{
        slug: "jinmo-midnight",
        displayName: "Jinmo Midnight",
        description: "<script>alert('not executed')</script>",
        author: "JinmoSkin Contributors",
        version: "1.0.0",
        previewUrl: "/api/themes/jinmo-midnight/preview",
        downloadCount: 7,
        publishedAt: NOW,
      }],
      page: 1,
      pageSize: 12,
      total: 1,
    };
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "/api/admin/session") return unauthorized();
      if (url === "/api/health") return json(HEALTH);
      if (url.startsWith("/api/themes?")) return json(themes);
      throw new Error(`unexpected request: ${url}`);
    }));

    renderMarket("/themes");
    expect(await screen.findByText("Jinmo Midnight")).toBeInTheDocument();
    expect(screen.getByText("<script>alert('not executed')</script>")).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText(/not affiliated with or endorsed by OpenAI/)).toBeInTheDocument();
  });

  it("completes administrator login without browser storage", async () => {
    let authenticated = false;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/health") return json(HEALTH);
      if (url === "/api/admin/session") return authenticated ? json(SESSION) : unauthorized();
      if (url === "/api/admin/login") {
        expect(init?.method).toBe("POST");
        expect(init?.credentials).toBe("same-origin");
        authenticated = true;
        return json(SESSION);
      }
      if (url === "/api/admin/themes") return json([]);
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderMarket("/admin/login");
    await user.type(await screen.findByLabelText("管理员密码"), "development-password");
    await user.click(screen.getByRole("button", { name: "安全登录" }));
    expect(await screen.findByRole("heading", { name: "主题管理" })).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/login",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });

  it("does not let a stale initial session response overwrite a successful login", async () => {
    let releaseSession!: (response: Response) => void;
    const delayedSession = new Promise<Response>((resolve) => {
      releaseSession = resolve;
    });
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "/api/health") return json(HEALTH);
      if (url === "/api/admin/session") return delayedSession;
      if (url === "/api/admin/login") return json(SESSION);
      if (url === "/api/admin/themes") return json([]);
      throw new Error(`unexpected request: ${url}`);
    }));
    const user = userEvent.setup();
    renderMarket("/admin/login");
    await user.type(screen.getByLabelText("管理员密码"), "development-password");
    await user.click(screen.getByRole("button", { name: "安全登录" }));
    expect(await screen.findByRole("heading", { name: "主题管理" })).toBeInTheDocument();
    releaseSession(unauthorized());
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(screen.getByRole("heading", { name: "主题管理" })).toBeInTheDocument();
  });

  it("clears a revoked in-memory session when an admin request returns unauthorized", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "/api/health") return json(HEALTH);
      if (url === "/api/admin/session") return json(SESSION);
      if (url === "/api/admin/themes") return unauthorized();
      throw new Error(`unexpected request: ${url}`);
    }));
    renderMarket("/admin/themes");
    expect(await screen.findByRole("heading", { name: "管理员登录" })).toBeInTheDocument();
  });

  it("turns an HTML proxy health failure into a controlled API error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>unavailable</html>", {
      status: 503,
      headers: { "content-type": "text/html" },
    })));
    await expect(marketApi.health()).rejects.toMatchObject({
      code: "INVALID_HEALTH_RESPONSE",
      status: 502,
    });
  });

  it("provides a labelled bounded upload form", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "/api/admin/session") return json(SESSION);
      if (url === "/api/health") return json(HEALTH);
      throw new Error(`unexpected request: ${url}`);
    }));
    const user = userEvent.setup();
    renderMarket("/admin/themes/upload");
    await screen.findByRole("heading", { name: "上传主题" });
    const input = document.querySelector<HTMLInputElement>("#theme-archive");
    expect(input).not.toBeNull();
    expect(input).toHaveAttribute("accept", expect.stringContaining(".ocskin"));
    const submit = screen.getByRole("button", { name: "上传并开始校验" });
    expect(submit).toBeDisabled();
    await user.upload(input!, new File([new Uint8Array([1, 2, 3])], "theme.ocskin", {
      type: "application/vnd.open-chatgpt-skin+zip",
    }));
    expect(submit).toBeEnabled();
    expect(screen.getByText(/浏览器不会解压或渲染主题内容/)).toBeInTheDocument();
  });

  it("keeps publish disabled while rights evidence is pending", async () => {
    const detail = adminDetail();
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "/api/admin/session") return json(SESSION);
      if (url === "/api/health") return json(HEALTH);
      if (url === `/api/admin/themes/${detail.id}`) return json(detail);
      throw new Error(`unexpected request: ${url}`);
    }));

    renderMarket(`/admin/themes/${detail.id}`);
    expect(await screen.findByText("尚未满足发布条件")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "发布主题" })).toBeDisabled();
  });

  it("allows a verified draft update to replace a currently published version", async () => {
    const detail = adminDetail({
      themeStatus: "published",
      versionStatus: "draft",
      rightsStatus: "verified",
      version: "1.1.0",
    });
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "/api/admin/session") return json(SESSION);
      if (url === "/api/health") return json(HEALTH);
      if (url === `/api/admin/themes/${detail.id}`) return json(detail);
      throw new Error(`unexpected request: ${url}`);
    }));
    renderMarket(`/admin/themes/${detail.id}`);
    expect(await screen.findByRole("button", { name: "发布主题" })).toBeEnabled();
  });
});
