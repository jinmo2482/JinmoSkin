import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowClockwise,
  ArrowRight,
  CheckCircle,
  Clock,
  Info,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { PRODUCT_IDENTITY } from "@open-chatgpt-skin/product-identity";
import {
  Link,
  NavLink,
  Outlet,
} from "react-router-dom";
import type { HealthStatus, RightsStatus, ThemeStatus } from
  "@open-chatgpt-skin/market-core/contracts";
import {
  marketApi,
  marketErrorMessage,
  serviceUnavailable,
} from "./api.js";
import { useAuth } from "./auth.js";
import { jinmoSkinMarkUrl } from "./brand.js";

type AsyncState<T> =
  | { readonly status: "loading" }
  | { readonly status: "success"; readonly data: T }
  | { readonly status: "error"; readonly error: unknown };

export function useAsyncResource<T>(
  key: string,
  loader: () => Promise<T>,
): AsyncState<T> & { readonly reload: () => void } {
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<AsyncState<T>>({ status: "loading" });

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void loaderRef.current().then(
      (data) => {
        if (active) setState({ status: "success", data });
      },
      (error: unknown) => {
        if (active) setState({ status: "error", error });
      },
    );
    return () => {
      active = false;
    };
  }, [key, revision]);

  const reload = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);
  return { ...state, reload };
}

export function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MiB`;
}

export function safeExternalUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function SiteHeader() {
  const auth = useAuth();
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link className="site-brand" to="/" aria-label={`${PRODUCT_IDENTITY.productName} 首页`}>
          <span className="brand-mark-wrap">
            <img src={jinmoSkinMarkUrl} alt="" />
          </span>
          <span>
            <strong>{PRODUCT_IDENTITY.productName}</strong>
            <small>Theme Market</small>
          </span>
        </Link>
        <nav className="site-nav" aria-label="主导航">
          <NavLink to="/" end>首页</NavLink>
          <NavLink to="/themes">主题市场</NavLink>
          <NavLink to="/admin/themes">
            {auth.status === "authenticated" ? "管理控制台" : "管理员登录"}
          </NavLink>
        </nav>
      </div>
    </header>
  );
}

function HealthNotice() {
  const health = useAsyncResource<HealthStatus>("site-health", () => marketApi.health());
  if (health.status === "loading") return null;
  if (health.status === "success" && health.data.status === "ok") return null;
  return (
    <div className="service-banner" role="status">
      <WarningCircle weight="fill" aria-hidden="true" />
      <span>
        {health.status === "success"
          ? "市场服务当前处于降级状态，部分功能可能不可用。"
          : "暂时无法连接市场服务。"}
      </span>
      <Link to="/service-unavailable">查看状态</Link>
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-grid">
        <div>
          <span className="footer-brand">
            <img src={jinmoSkinMarkUrl} alt="" />
            <strong>{PRODUCT_IDENTITY.productName}</strong>
          </span>
          <p>{PRODUCT_IDENTITY.descriptionZh}</p>
        </div>
        <div className="footer-links">
          <a href={PRODUCT_IDENTITY.repositoryUrl} target="_blank" rel="noreferrer">项目仓库</a>
          <a href={PRODUCT_IDENTITY.supportUrl} target="_blank" rel="noreferrer">问题与支持</a>
        </div>
      </div>
      <div className="identity-disclaimer">
        <ShieldCheck aria-hidden="true" />
        <p>
          {PRODUCT_IDENTITY.disclaimer}<br />
          JinmoSkin 是独立第三方项目，与 OpenAI 不存在隶属关系，也未获得 OpenAI 背书。
        </p>
      </div>
    </footer>
  );
}

export function SiteShell() {
  return (
    <div className="site-shell">
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <SiteHeader />
      <HealthNotice />
      <main id="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}

export function PageIntro({
  eyebrow,
  title,
  description,
  actions,
}: {
  readonly eyebrow: string;
  readonly title: string;
  readonly description: string;
  readonly actions?: ReactNode;
}) {
  return (
    <header className="page-intro">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function LoadingState({ label = "正在加载…" }: { readonly label?: string }) {
  return (
    <div className="state-panel loading-panel" role="status" aria-live="polite">
      <span className="loading-orbit" aria-hidden="true" />
      <strong>{label}</strong>
      <span>请稍候，正在安全读取市场数据。</span>
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
  title,
}: {
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly title?: string;
}) {
  const unavailable = serviceUnavailable(error);
  return (
    <section className="state-panel error-panel" role="alert">
      <WarningCircle weight="duotone" aria-hidden="true" />
      <h2>{title ?? (unavailable ? "市场服务暂不可用" : "未能完成请求")}</h2>
      <p>{marketErrorMessage(error)}</p>
      <div className="inline-actions">
        <button type="button" className="button secondary" onClick={onRetry}>
          <ArrowClockwise aria-hidden="true" />重新尝试
        </button>
        {unavailable ? <Link className="text-link" to="/service-unavailable">查看服务状态</Link> : null}
      </div>
    </section>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}) {
  return (
    <section className="state-panel empty-panel">
      <Info weight="duotone" aria-hidden="true" />
      <h2>{title}</h2>
      <p>{description}</p>
      {action ? <div className="inline-actions">{action}</div> : null}
    </section>
  );
}

export function ServiceUnavailablePage() {
  const health = useAsyncResource<HealthStatus>("service-page-health", () => marketApi.health());
  const healthy = health.status === "success" && health.data.status === "ok";
  return (
    <div className="page-container narrow-page">
      <section className={`service-status-card${healthy ? " healthy" : ""}`}>
        {healthy
          ? <CheckCircle weight="duotone" aria-hidden="true" />
          : <WarningCircle weight="duotone" aria-hidden="true" />}
        <span className="eyebrow">Service status</span>
        <h1>{healthy ? "市场服务已恢复" : "市场服务暂不可用"}</h1>
        <p>
          {healthy
            ? "数据库与主题存储均可用，你可以继续浏览或返回刚才的操作。"
            : health.status === "success"
            ? "服务仍在运行，但数据库或主题存储处于降级状态。我们不会在状态不完整时继续发布或下载操作。"
            : "无法建立到同域 API 的连接。你的管理员凭据和主题文件没有被发送到其他站点。"}
        </p>
        {health.status === "success" ? (
          <dl className="health-grid">
            <div><dt>API</dt><dd>{health.data.status}</dd></div>
            <div><dt>数据库</dt><dd>{health.data.database}</dd></div>
            <div><dt>文件存储</dt><dd>{health.data.storage}</dd></div>
            <div><dt>版本</dt><dd>{health.data.version}</dd></div>
          </dl>
        ) : health.status === "loading" ? <LoadingState label="正在检查服务状态…" /> : (
          <p className="form-error" role="alert">{marketErrorMessage(health.error)}</p>
        )}
        <div className="inline-actions">
          <button type="button" className="button primary" onClick={health.reload}>
            <ArrowClockwise aria-hidden="true" />重新检查
          </button>
          <Link className="button ghost" to="/themes">返回主题市场</Link>
        </div>
      </section>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="page-container narrow-page">
      <section className="not-found-card">
        <span className="error-number">404</span>
        <span className="eyebrow">Page not found</span>
        <h1>这里还没有这层皮肤</h1>
        <p>你访问的页面不存在、已下架，或链接已经发生变化。</p>
        <div className="inline-actions">
          <Link className="button primary" to="/themes">浏览公开主题<ArrowRight aria-hidden="true" /></Link>
          <Link className="button ghost" to="/">返回首页</Link>
        </div>
      </section>
    </div>
  );
}

const STATUS_LABELS: Record<ThemeStatus | RightsStatus, string> = {
  draft: "草稿",
  published: "已发布",
  withdrawn: "已下架",
  pending: "待审核",
  verified: "已核验",
  rejected: "已拒绝",
};

export function StatusBadge({
  status,
}: {
  readonly status: ThemeStatus | RightsStatus;
}) {
  return <span className={`status-badge status-${status}`}>{STATUS_LABELS[status]}</span>;
}

export function MetaItem({
  icon,
  label,
  children,
}: {
  readonly icon?: ReactNode;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="meta-item">
      {icon ?? <Clock aria-hidden="true" />}
      <span><small>{label}</small><strong>{children}</strong></span>
    </div>
  );
}
