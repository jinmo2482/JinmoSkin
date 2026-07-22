import {
  ArrowRight,
  CheckCircle,
  DownloadSimple,
  Eye,
  Fingerprint,
  HardDrives,
  Palette,
  ShieldCheck,
  Sparkle,
} from "@phosphor-icons/react";
import { PRODUCT_IDENTITY } from "@open-chatgpt-skin/product-identity";
import type { PublicThemeDetail, PublicThemeSummary } from
  "@open-chatgpt-skin/market-core/contracts";
import {
  Link,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  marketApi,
  MarketApiError,
} from "./api.js";
import { jinmoSkinMarkUrl } from "./brand.js";
import {
  EmptyState,
  ErrorState,
  formatBytes,
  formatDate,
  LoadingState,
  MetaItem,
  NotFoundPage,
  PageIntro,
  safeExternalUrl,
  useAsyncResource,
} from "./ui.js";

function ThemePreview({ theme }: { readonly theme: PublicThemeSummary }) {
  return (
    <span className="theme-preview">
      <img
        src={marketApi.previewUrl(theme.slug)}
        alt={`${theme.displayName} 主题预览`}
        loading="lazy"
        decoding="async"
        onError={(event) => {
          event.currentTarget.hidden = true;
        }}
      />
      <span className="preview-fallback" aria-hidden="true">
        <img src={jinmoSkinMarkUrl} alt="" />
      </span>
      <span className="preview-version">v{theme.version}</span>
    </span>
  );
}

export function PublicThemeCard({ theme }: { readonly theme: PublicThemeSummary }) {
  return (
    <article className="theme-card">
      <Link to={`/themes/${encodeURIComponent(theme.slug)}`} aria-label={`查看 ${theme.displayName}`}>
        <ThemePreview theme={theme} />
        <span className="theme-card-copy">
          <span className="theme-card-heading">
            <strong>{theme.displayName}</strong>
            <ArrowRight aria-hidden="true" />
          </span>
          <span className="theme-description">
            {theme.description ?? "这个主题暂时没有补充描述。"}
          </span>
          <span className="theme-card-meta">
            <span>{theme.author}</span>
            <span><DownloadSimple aria-hidden="true" />{theme.downloadCount.toLocaleString("zh-CN")}</span>
          </span>
        </span>
      </Link>
    </article>
  );
}

export function HomePage() {
  const themes = useAsyncResource("home-themes", () => marketApi.publicThemes(1, 6));
  return (
    <>
      <section className="market-hero">
        <div className="hero-glow hero-glow-one" aria-hidden="true" />
        <div className="hero-glow hero-glow-two" aria-hidden="true" />
        <div className="hero-copy">
          <span className="eyebrow"><Sparkle weight="fill" aria-hidden="true" />独立第三方主题市场</span>
          <h1>让每一次创作，<br /><em>拥有自己的界面气质。</em></h1>
          <p>{PRODUCT_IDENTITY.descriptionZh}。浏览经过结构、安全与权利门禁的主题，并以标准 <code>.ocskin</code> 文件免费下载。</p>
          <div className="hero-actions">
            <Link className="button primary large" to="/themes">探索主题市场<ArrowRight aria-hidden="true" /></Link>
            <a className="button ghost large" href={PRODUCT_IDENTITY.repositoryUrl} target="_blank" rel="noreferrer">查看开源项目</a>
          </div>
          <div className="hero-trust-row" aria-label="市场承诺">
            <span><CheckCircle weight="fill" aria-hidden="true" />管理员审核发布</span>
            <span><CheckCircle weight="fill" aria-hidden="true" />固定哈希下载</span>
            <span><CheckCircle weight="fill" aria-hidden="true" />无第三方 CDN</span>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-mark-card">
            <img src={jinmoSkinMarkUrl} alt="" />
            <span>{PRODUCT_IDENTITY.productName}</span>
            <small>Layer your workspace</small>
          </div>
          <div className="floating-chip chip-review"><ShieldCheck />Rights verified</div>
          <div className="floating-chip chip-format"><Fingerprint />SHA-256</div>
        </div>
      </section>

      <section className="page-container home-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Curated themes</span>
            <h2>最近发布</h2>
            <p>只展示已经完成校验、权利审核并正式发布的主题。</p>
          </div>
          <Link className="text-link" to="/themes">查看全部<ArrowRight aria-hidden="true" /></Link>
        </div>
        {themes.status === "loading" ? <LoadingState label="正在读取最新主题…" />
          : themes.status === "error" ? <ErrorState error={themes.error} onRetry={themes.reload} />
          : themes.data.items.length === 0 ? (
            <EmptyState
              title="首批主题正在准备中"
              description="市场已经就绪，管理员审核通过的主题会出现在这里。"
            />
          ) : (
            <div className="theme-grid">
              {themes.data.items.map((theme) => <PublicThemeCard key={theme.slug} theme={theme} />)}
            </div>
          )}
      </section>

      <section className="page-container principles-section">
        <div className="principle-card">
          <Palette weight="duotone" aria-hidden="true" />
          <h3>只展示，不执行</h3>
          <p>主题描述始终按纯文本展示，市场不会执行主题中的 HTML、JavaScript 或任意 CSS。</p>
        </div>
        <div className="principle-card">
          <ShieldCheck weight="duotone" aria-hidden="true" />
          <h3>发布前有明确门禁</h3>
          <p>预览、许可、归属、权利证据与归档哈希缺一不可，上传不等于发布。</p>
        </div>
        <div className="principle-card">
          <HardDrives weight="duotone" aria-hidden="true" />
          <h3>最小化下载统计</h3>
          <p>市场只维护聚合下载次数，不以下载为由长期保存完整 IP、Cookie 或设备身份。</p>
        </div>
      </section>
    </>
  );
}

function positiveInteger(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function ThemeListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = positiveInteger(searchParams.get("page"), 1);
  const pageSize = Math.min(24, positiveInteger(searchParams.get("pageSize"), 12));
  const themes = useAsyncResource(
    `themes:${page}:${pageSize}`,
    () => marketApi.publicThemes(page, pageSize),
  );

  const moveTo = (nextPage: number) => {
    setSearchParams({ page: String(nextPage), pageSize: String(pageSize) });
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="page-container">
      <PageIntro
        eyebrow="Public catalog"
        title="主题市场"
        description="发现由管理员上传并经过完整校验与权利审核的免费主题。所有下载均保留精确版本和 SHA-256 身份。"
      />
      {themes.status === "loading" ? <LoadingState label="正在加载公开主题…" />
        : themes.status === "error" ? <ErrorState error={themes.error} onRetry={themes.reload} />
        : themes.data.items.length === 0 ? (
          <EmptyState
            title={page > 1 ? "这一页没有更多主题" : "暂时还没有已发布主题"}
            description={page > 1 ? "可以返回上一页继续浏览。" : "管理员完成审核并发布后，主题会显示在这里。"}
            action={page > 1
              ? <button type="button" className="button secondary" onClick={() => moveTo(page - 1)}>返回上一页</button>
              : undefined}
          />
        ) : (
          <>
            <div className="catalog-summary" role="status">
              <span>共 <strong>{themes.data.total}</strong> 个已发布主题</span>
              <span>第 {themes.data.page} 页</span>
            </div>
            <div className="theme-grid catalog-grid">
              {themes.data.items.map((theme) => <PublicThemeCard key={theme.slug} theme={theme} />)}
            </div>
            <nav className="pagination" aria-label="主题分页">
              <button
                type="button"
                className="button ghost"
                disabled={page <= 1}
                onClick={() => moveTo(page - 1)}
              >上一页</button>
              <span>第 {page} / {Math.max(1, Math.ceil(themes.data.total / pageSize))} 页</span>
              <button
                type="button"
                className="button ghost"
                disabled={page * pageSize >= themes.data.total}
                onClick={() => moveTo(page + 1)}
              >下一页</button>
            </nav>
          </>
        )}
    </div>
  );
}

function ThemeDetail({ theme }: { readonly theme: PublicThemeDetail }) {
  const sourceUrl = safeExternalUrl(theme.sourceUrl);
  return (
    <article className="theme-detail-layout">
      <div className="detail-preview-panel">
        <div className="detail-preview">
          <img
            src={marketApi.previewUrl(theme.slug)}
            alt={`${theme.displayName} 主题完整预览`}
            decoding="async"
          />
        </div>
        <div className="detail-integrity-note">
          <ShieldCheck weight="duotone" aria-hidden="true" />
          <span><strong>已通过市场发布门禁</strong><small>归档、预览、许可和权利状态均在发布时复核。</small></span>
        </div>
      </div>
      <div className="detail-copy-panel">
        <span className="eyebrow">Published theme · v{theme.version}</span>
        <h1>{theme.displayName}</h1>
        <p className="detail-description">{theme.description ?? "这个主题暂时没有补充描述。"}</p>
        <div className="detail-author-row">
          <span>作者 <strong>{theme.author}</strong></span>
          <span>发布于 <time dateTime={theme.publishedAt}>{formatDate(theme.publishedAt)}</time></span>
        </div>
        <div className="detail-meta-grid">
          <MetaItem label="下载次数" icon={<DownloadSimple aria-hidden="true" />}>{theme.downloadCount.toLocaleString("zh-CN")}</MetaItem>
          <MetaItem label="归档大小" icon={<HardDrives aria-hidden="true" />}>{formatBytes(theme.archiveSize)}</MetaItem>
          <MetaItem label="Schema" icon={<Fingerprint aria-hidden="true" />}>v{theme.schemaVersion}</MetaItem>
          <MetaItem label="许可证" icon={<ShieldCheck aria-hidden="true" />}>{theme.licenseId}</MetaItem>
        </div>
        <div className="detail-actions">
          <Link className="button primary large" to={`/themes/${encodeURIComponent(theme.slug)}/download`}>
            <DownloadSimple weight="bold" aria-hidden="true" />免费下载
          </Link>
          <a className="button ghost large" href={marketApi.previewUrl(theme.slug)} target="_blank" rel="noreferrer">
            <Eye aria-hidden="true" />查看原始预览
          </a>
        </div>
        <dl className="integrity-list">
          <div><dt>主题 ID</dt><dd><code>{theme.themeId}</code></dd></div>
          <div><dt>归档 SHA-256</dt><dd><code>{theme.archiveSha256}</code></dd></div>
          <div><dt>归属说明</dt><dd>{theme.attribution}</dd></div>
          <div><dt>来源链接</dt><dd>{sourceUrl
            ? <a href={sourceUrl} target="_blank" rel="noreferrer">打开 HTTPS 来源</a>
            : "未提供公开来源链接"}</dd></div>
        </dl>
      </div>
    </article>
  );
}

export function ThemeDetailPage() {
  const { slug } = useParams();
  if (!slug) return <NotFoundPage />;
  const theme = useAsyncResource(
    `theme:${slug}`,
    () => marketApi.publicTheme(slug),
  );
  if (theme.status === "loading") {
    return <div className="page-container"><LoadingState label="正在读取主题详情…" /></div>;
  }
  if (theme.status === "error") {
    if (theme.error instanceof MarketApiError && theme.error.status === 404) {
      return <NotFoundPage />;
    }
    return <div className="page-container"><ErrorState error={theme.error} onRetry={theme.reload} /></div>;
  }
  return (
    <div className="page-container detail-page">
      <nav className="breadcrumbs" aria-label="面包屑">
        <Link to="/themes">主题市场</Link><span aria-hidden="true">/</span><span>{theme.data.displayName}</span>
      </nav>
      <ThemeDetail theme={theme.data} />
    </div>
  );
}

export function DownloadPromptPage() {
  const { slug } = useParams();
  if (!slug) return <NotFoundPage />;
  const theme = useAsyncResource(
    `download:${slug}`,
    () => marketApi.publicTheme(slug),
  );
  if (theme.status === "loading") {
    return <div className="page-container narrow-page"><LoadingState label="正在准备安全下载…" /></div>;
  }
  if (theme.status === "error") {
    if (theme.error instanceof MarketApiError && theme.error.status === 404) return <NotFoundPage />;
    return <div className="page-container narrow-page"><ErrorState error={theme.error} onRetry={theme.reload} /></div>;
  }
  return (
    <div className="page-container narrow-page">
      <section className="download-card">
        <span className="download-icon"><DownloadSimple weight="duotone" aria-hidden="true" /></span>
        <span className="eyebrow">Download confirmation</span>
        <h1>下载 {theme.data.displayName}</h1>
        <p>你将下载经过校验的 <code>.ocskin</code> 归档。下载主题不会自动安装、执行或修改 Codex Desktop。</p>
        <dl className="download-summary">
          <div><dt>版本</dt><dd>v{theme.data.version}</dd></div>
          <div><dt>大小</dt><dd>{formatBytes(theme.data.archiveSize)}</dd></div>
          <div><dt>许可证</dt><dd>{theme.data.licenseId}</dd></div>
          <div><dt>SHA-256</dt><dd><code>{theme.data.archiveSha256}</code></dd></div>
        </dl>
        <div className="download-notice">
          <ShieldCheck aria-hidden="true" />
          <p>请保留许可与归属信息。{PRODUCT_IDENTITY.productName} 是独立第三方项目，下载内容不代表 OpenAI 的认可或背书。</p>
        </div>
        <div className="inline-actions download-actions">
          <a className="button primary large" href={marketApi.downloadUrl(theme.data.slug)}>
            <DownloadSimple weight="bold" aria-hidden="true" />确认免费下载
          </a>
          <Link className="button ghost large" to={`/themes/${encodeURIComponent(theme.data.slug)}`}>返回详情</Link>
        </div>
      </section>
    </div>
  );
}
