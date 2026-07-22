import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  FileArrowUp,
  ListChecks,
  LockKey,
  NotePencil,
  Plus,
  Prohibit,
  ShieldCheck,
  SignOut,
  Trash,
  UploadSimple,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { PRODUCT_IDENTITY } from "@open-chatgpt-skin/product-identity";
import type {
  AdminThemeDetail,
  AdminThemeVersion,
  RightsEvidence,
  RightsStatus,
  ValidationSummary,
} from "@open-chatgpt-skin/market-core/contracts";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import {
  marketApi,
  marketErrorMessage,
  MarketApiError,
  MAX_THEME_ARCHIVE_BYTES,
} from "./api.js";
import { useAuth } from "./auth.js";
import {
  EmptyState,
  ErrorState,
  formatBytes,
  formatDate,
  formatDateTime,
  LoadingState,
  PageIntro,
  StatusBadge,
  useAsyncResource,
} from "./ui.js";

export function ProtectedAdminRoute() {
  const auth = useAuth();
  const location = useLocation();
  if (auth.status === "checking") {
    return <div className="page-container narrow-page"><LoadingState label="正在恢复管理员会话…" /></div>;
  }
  if (auth.status === "unavailable") {
    return (
      <div className="page-container narrow-page">
        <section className="state-panel error-panel" role="alert">
          <WarningCircle weight="duotone" aria-hidden="true" />
          <h1>无法核验管理员会话</h1>
          <p>市场 API 当前不可用。为避免误判登录状态，管理操作已暂停。</p>
          <button type="button" className="button primary" onClick={() => void auth.refresh()}>重新检查</button>
        </section>
      </div>
    );
  }
  if (auth.status !== "authenticated") {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }
  return <Outlet />;
}

export function AdminLayout() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const logout = async () => {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await auth.logout();
      navigate("/admin/login", { replace: true });
    } catch (error) {
      setLogoutError(marketErrorMessage(error));
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="admin-page">
      <div className="admin-shell">
        <aside className="admin-sidebar">
          <div>
            <span className="eyebrow"><ShieldCheck weight="fill" aria-hidden="true" />Administrator</span>
            <h2>市场管理</h2>
            <p>上传、核验和发布主题。上传本身不会公开内容。</p>
          </div>
          <nav aria-label="管理员导航">
            <NavLink to="/admin/themes" end><ListChecks aria-hidden="true" />主题管理</NavLink>
            <NavLink to="/admin/themes/upload"><UploadSimple aria-hidden="true" />上传主题</NavLink>
          </nav>
          <div className="admin-session-summary">
            <LockKey aria-hidden="true" />
            <span><strong>安全会话有效</strong><small>到期 {formatDateTime(auth.session?.expiresAt ?? null)}</small></span>
          </div>
          <button type="button" className="admin-logout" disabled={loggingOut} onClick={() => void logout()}>
            <SignOut aria-hidden="true" />{loggingOut ? "正在退出…" : "退出管理"}
          </button>
          {logoutError ? <p className="form-error compact" role="alert">{logoutError}</p> : null}
        </aside>
        <section className="admin-content">
          <Outlet />
        </section>
      </div>
    </div>
  );
}

export function AdminLoginPage() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = location.state as { readonly from?: unknown } | null;
  const destination = typeof state?.from === "string" && state.from.startsWith("/admin/")
    ? state.from
    : "/admin/themes";

  if (auth.status === "authenticated") {
    return <Navigate to={destination} replace />;
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password) return;
    setSubmitting(true);
    setError(null);
    try {
      await auth.login(password);
      setPassword("");
      navigate(destination, { replace: true });
    } catch (failure) {
      setPassword("");
      setError(marketErrorMessage(failure));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page-container login-page">
      <section className="login-context">
        <span className="eyebrow">Admin publishing console</span>
        <h1>管理员制主题市场</h1>
        <p>第一版只允许受信任管理员上传和发布。这里没有普通用户注册，也不会使用 Codex 或 OpenAI 账号登录。</p>
        <ul className="check-list">
          <li><Check aria-hidden="true" />上传后默认保持草稿</li>
          <li><Check aria-hidden="true" />发布前必须完成权利核验</li>
          <li><Check aria-hidden="true" />所有写操作记录审计信息</li>
        </ul>
      </section>
      <section className="login-card">
        <span className="login-icon"><LockKey weight="duotone" aria-hidden="true" /></span>
        <h2>管理员登录</h2>
        <p>密码只发送到同域 API 进行哈希比对，不会存入浏览器存储。</p>
        <form onSubmit={(event) => void submit(event)} aria-busy={submitting}>
          <label htmlFor="admin-password">管理员密码</label>
          <input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
            disabled={submitting}
            required
            autoFocus
          />
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          {auth.status === "unavailable" ? (
            <p className="form-warning" role="status">会话恢复接口暂时不可用；你仍可重新尝试登录。</p>
          ) : null}
          <button type="submit" className="button primary full-width" disabled={submitting || !password}>
            <LockKey aria-hidden="true" />{submitting ? "正在验证…" : "安全登录"}
          </button>
        </form>
      </section>
    </div>
  );
}

export function AdminThemeListPage() {
  const themes = useAsyncResource("admin-theme-list", () => marketApi.adminThemes());
  return (
    <>
      <PageIntro
        eyebrow="Publishing workflow"
        title="主题管理"
        description="集中查看草稿、已发布与已下架主题。进入详情后可检查校验结果、权利证据和审计记录。"
        actions={<Link className="button primary" to="/admin/themes/upload"><Plus aria-hidden="true" />上传主题</Link>}
      />
      {themes.status === "loading" ? <LoadingState label="正在加载管理列表…" />
        : themes.status === "error" ? <ErrorState error={themes.error} onRetry={themes.reload} />
        : themes.data.length === 0 ? (
          <EmptyState
            title="还没有上传记录"
            description="上传第一个经过准备的 .ocskin 文件，系统会先在隔离 staging 中完成校验。"
            action={<Link className="button primary" to="/admin/themes/upload"><UploadSimple aria-hidden="true" />上传主题</Link>}
          />
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <caption className="visually-hidden">管理员主题列表</caption>
              <thead>
                <tr><th>主题</th><th>状态</th><th>权利</th><th>当前版本</th><th>更新时间</th><th><span className="visually-hidden">操作</span></th></tr>
              </thead>
              <tbody>
                {themes.data.map((theme) => (
                  <tr key={theme.id}>
                    <td data-label="主题">
                      <strong>{theme.displayName}</strong>
                      <small>{theme.themeId} · {theme.slug}</small>
                    </td>
                    <td data-label="状态"><StatusBadge status={theme.status} /></td>
                    <td data-label="权利"><StatusBadge status={theme.latestRightsStatus} /></td>
                    <td data-label="当前版本">{theme.currentVersion ? `v${theme.currentVersion}` : `草稿 v${theme.latestVersion}`}</td>
                    <td data-label="更新时间"><time dateTime={theme.updatedAt}>{formatDate(theme.updatedAt)}</time></td>
                    <td><Link className="row-link" to={`/admin/themes/${encodeURIComponent(theme.id)}`}>审核详情<ArrowRight aria-hidden="true" /></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </>
  );
}

export function AdminUploadPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationCode, setValidationCode] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file || !auth.csrfToken) return;
    if (!file.name.toLowerCase().endsWith(".ocskin")) {
      setError("请选择扩展名为 .ocskin 的主题归档。");
      return;
    }
    if (file.size <= 0 || file.size > MAX_THEME_ARCHIVE_BYTES) {
      setError(`主题归档必须大于 0 B 且不超过 ${formatBytes(MAX_THEME_ARCHIVE_BYTES)}。`);
      return;
    }
    setSubmitting(true);
    setError(null);
    setValidationCode(null);
    try {
      const result = await marketApi.uploadTheme(file, auth.csrfToken);
      navigate(`/admin/themes/${encodeURIComponent(result.theme.id)}/validation`, {
        state: { justUploaded: true },
      });
    } catch (failure) {
      if (failure instanceof MarketApiError) {
        setValidationCode(failure.validationCode);
        if (failure.status === 401 || failure.status === 403) auth.clear();
      }
      setError(marketErrorMessage(failure));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageIntro
        eyebrow="Controlled upload"
        title="上传主题"
        description="归档会先写入随机 staging 目录，再调用既有 theme-core 完整解析。成功上传只会创建草稿，不会自动公开。"
        actions={<Link className="button ghost" to="/admin/themes"><ArrowLeft aria-hidden="true" />返回列表</Link>}
      />
      <div className="upload-layout">
        <form className="upload-card" onSubmit={(event) => void submit(event)} aria-busy={submitting}>
          <label className={`file-drop${file ? " has-file" : ""}`} htmlFor="theme-archive">
            <span className="file-drop-icon"><FileArrowUp weight="duotone" aria-hidden="true" /></span>
            <strong>{file ? file.name : "选择 .ocskin 主题归档"}</strong>
            <span>{file ? `${formatBytes(file.size)} · 点击可重新选择` : `单个文件，上限 ${formatBytes(MAX_THEME_ARCHIVE_BYTES)}`}</span>
            <input
              id="theme-archive"
              type="file"
              accept=".ocskin,application/vnd.open-chatgpt-skin+zip"
              disabled={submitting}
              required
              onChange={(event) => {
                setFile(event.currentTarget.files?.[0] ?? null);
                setError(null);
                setValidationCode(null);
              }}
            />
          </label>
          {error ? (
            <div className="form-error" role="alert">
              <strong>{validationCode ? `校验代码：${validationCode}` : "上传未完成"}</strong>
              <span>{error}</span>
            </div>
          ) : null}
          <button type="submit" className="button primary full-width" disabled={!file || submitting || !auth.csrfToken}>
            <UploadSimple aria-hidden="true" />{submitting ? "正在上传并校验…" : "上传并开始校验"}
          </button>
        </form>
        <aside className="upload-checklist">
          <h2>上传前检查</h2>
          <ul className="check-list detailed">
            <li><CheckCircle aria-hidden="true" /><span><strong>本地素材</strong><small>主题不得依赖远程图片、字体或 CDN。</small></span></li>
            <li><CheckCircle aria-hidden="true" /><span><strong>完整 preview.webp</strong><small>市场发布必须有经过校验的 WebP 预览。</small></span></li>
            <li><CheckCircle aria-hidden="true" /><span><strong>许可与归属</strong><small>licenseId 和 attribution 不能为空，但仍需人工权利审核。</small></span></li>
            <li><CheckCircle aria-hidden="true" /><span><strong>精确版本</strong><small>同一 theme ID 与 version 不能重复上传。</small></span></li>
          </ul>
          <p><ShieldCheck aria-hidden="true" />浏览器不会解压或渲染主题内容；所有信任判断都由服务端执行。</p>
        </aside>
      </div>
    </>
  );
}

function newestVersion(detail: AdminThemeDetail): AdminThemeVersion | null {
  return [...detail.versions].sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt)
  )[0] ?? null;
}

export function ValidationPanel({ validation }: { readonly validation: ValidationSummary }) {
  return (
    <section className="admin-panel validation-panel">
      <div className="panel-heading">
        <span className="panel-icon success"><CheckCircle weight="duotone" aria-hidden="true" /></span>
        <div><span className="eyebrow">Validation passed</span><h2>主题归档校验通过</h2><p>{validation.themeId}@{validation.version}</p></div>
      </div>
      <div className="validation-metrics">
        <div><small>归档大小</small><strong>{formatBytes(validation.archiveSize)}</strong></div>
        <div><small>预览大小</small><strong>{formatBytes(validation.previewSize)}</strong></div>
        <div><small>检查项</small><strong>{validation.checks.length}</strong></div>
      </div>
      <dl className="hash-list">
        <div><dt>Archive SHA-256</dt><dd><code>{validation.archiveSha256}</code></dd></div>
        <div><dt>Preview SHA-256</dt><dd><code>{validation.previewSha256}</code></dd></div>
      </dl>
      <ul className="validation-checks">
        {validation.checks.map((check) => (
          <li key={check.name}>
            <CheckCircle weight="fill" aria-hidden="true" />
            <span><strong>{check.name}</strong>{check.detail ? <small>{check.detail}</small> : null}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AdminValidationPage() {
  const { id } = useParams();
  const location = useLocation();
  if (!id) return <Navigate to="/admin/themes" replace />;
  const theme = useAsyncResource(`admin-validation:${id}`, () => marketApi.adminTheme(id));
  if (theme.status === "loading") return <LoadingState label="正在读取校验结果…" />;
  if (theme.status === "error") return <ErrorState error={theme.error} onRetry={theme.reload} />;
  const version = newestVersion(theme.data);
  return (
    <>
      <PageIntro
        eyebrow="Upload result"
        title={location.state && (location.state as { justUploaded?: boolean }).justUploaded
          ? "上传和校验已完成"
          : "校验结果"}
        description="技术校验通过并不等于已获得发布权。下一步仍需填写和审核权利证据。"
        actions={<Link className="button primary" to={`/admin/themes/${encodeURIComponent(theme.data.id)}`}>继续审核<ArrowRight aria-hidden="true" /></Link>}
      />
      {version ? <ValidationPanel validation={version.validationSummary} /> : (
        <EmptyState title="没有可显示的版本" description="该主题尚未形成有效版本记录。" />
      )}
    </>
  );
}

function MetadataForm({
  theme,
  csrfToken,
  onSaved,
  onUnauthorized,
}: {
  readonly theme: AdminThemeDetail;
  readonly csrfToken: string;
  readonly onSaved: () => void;
  readonly onUnauthorized: () => void;
}) {
  const [displayName, setDisplayName] = useState(theme.displayName);
  const [description, setDescription] = useState(theme.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await marketApi.updateMetadata(theme.id, {
        displayName: displayName.trim(),
        description: description.trim() || null,
      }, csrfToken);
      setNotice("展示信息已保存。");
      onSaved();
    } catch (failure) {
      if (failure instanceof MarketApiError &&
        (failure.status === 401 || failure.status === 403)) onUnauthorized();
      setError(marketErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="admin-panel">
      <div className="panel-heading compact-heading">
        <span className="panel-icon"><NotePencil aria-hidden="true" /></span>
        <div><h2>展示信息</h2><p>公开页会将这些内容按纯文本渲染。</p></div>
      </div>
      <form className="stack-form" onSubmit={(event) => void submit(event)} aria-busy={saving}>
        <label htmlFor="theme-display-name">展示名称</label>
        <input id="theme-display-name" value={displayName} maxLength={120} required disabled={saving} onChange={(event) => setDisplayName(event.currentTarget.value)} />
        <label htmlFor="theme-description">主题描述</label>
        <textarea id="theme-description" value={description} maxLength={4000} rows={5} disabled={saving} onChange={(event) => setDescription(event.currentTarget.value)} />
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {notice ? <p className="form-success" role="status">{notice}</p> : null}
        <button type="submit" className="button secondary" disabled={saving || !displayName.trim()}>{saving ? "正在保存…" : "保存展示信息"}</button>
      </form>
    </section>
  );
}

type EvidenceBasis = RightsEvidence["basis"];

function RightsForm({
  theme,
  version,
  csrfToken,
  onSaved,
  onUnauthorized,
}: {
  readonly theme: AdminThemeDetail;
  readonly version: AdminThemeVersion;
  readonly csrfToken: string;
  readonly onSaved: () => void;
  readonly onUnauthorized: () => void;
}) {
  const evidence = version.rightsEvidence;
  const [rightsStatus, setRightsStatus] = useState<RightsStatus>(version.rightsStatus);
  const [basis, setBasis] = useState<EvidenceBasis>(evidence?.basis ?? "original");
  const [creator, setCreator] = useState(evidence?.creator ?? "");
  const [sourceUrl, setSourceUrl] = useState(evidence?.sourceUrl ?? "");
  const [licenseDocument, setLicenseDocument] = useState(evidence?.licenseDocument ?? "");
  const [notes, setNotes] = useState(evidence?.notes ?? "");
  const [reviewerNote, setReviewerNote] = useState(version.reviewerNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (rightsStatus === "verified" && !creator.trim()) {
      setError("核验通过前必须填写创作者或权利主体。");
      return;
    }
    if (sourceUrl.trim()) {
      try {
        const parsed = new URL(sourceUrl.trim());
        if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
          setError("证据来源必须是无账号信息的 HTTPS URL。");
          return;
        }
      } catch {
        setError("证据来源 URL 格式不正确。");
        return;
      }
    }
    const normalizedEvidence = creator.trim()
      ? {
          basis,
          creator: creator.trim(),
          ...(sourceUrl.trim() ? { sourceUrl: sourceUrl.trim() } : {}),
          ...(licenseDocument.trim() ? { licenseDocument: licenseDocument.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        } satisfies RightsEvidence
      : undefined;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await marketApi.updateRights(theme.id, {
        rightsStatus,
        evidence: normalizedEvidence ?? null,
        reviewerNote: reviewerNote.trim() || null,
      }, csrfToken);
      setNotice("权利审核结论已保存。");
      onSaved();
    } catch (failure) {
      if (failure instanceof MarketApiError &&
        (failure.status === 401 || failure.status === 403)) onUnauthorized();
      setError(marketErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="admin-panel rights-panel">
      <div className="panel-heading compact-heading">
        <span className="panel-icon"><ShieldCheck aria-hidden="true" /></span>
        <div><h2>权利审核</h2><p>审核版本 v{version.version}；技术校验不能替代人工权利判断。</p></div>
      </div>
      <form className="stack-form two-column-form" onSubmit={(event) => void submit(event)} aria-busy={saving}>
        <div className="field-group">
          <label htmlFor="rights-status">审核状态</label>
          <select id="rights-status" value={rightsStatus} disabled={saving} onChange={(event) => setRightsStatus(event.currentTarget.value as RightsStatus)}>
            <option value="pending">待审核</option>
            <option value="verified">核验通过</option>
            <option value="rejected">拒绝发布</option>
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="rights-basis">权利基础</label>
          <select id="rights-basis" value={basis} disabled={saving} onChange={(event) => setBasis(event.currentTarget.value as EvidenceBasis)}>
            <option value="original">原创</option>
            <option value="licensed">已获许可</option>
            <option value="public-domain">公有领域</option>
          </select>
        </div>
        <div className="field-group full-field">
          <label htmlFor="rights-creator">创作者或权利主体</label>
          <input id="rights-creator" value={creator} maxLength={200} required={rightsStatus === "verified"} disabled={saving} onChange={(event) => setCreator(event.currentTarget.value)} />
        </div>
        <div className="field-group full-field">
          <label htmlFor="rights-source-url">证据来源 URL（仅 HTTPS）</label>
          <input id="rights-source-url" type="url" inputMode="url" placeholder="https://" maxLength={2048} value={sourceUrl} disabled={saving} onChange={(event) => setSourceUrl(event.currentTarget.value)} />
        </div>
        <div className="field-group full-field">
          <label htmlFor="rights-license-document">许可文件或归档引用</label>
          <textarea id="rights-license-document" rows={3} maxLength={2048} value={licenseDocument} disabled={saving} onChange={(event) => setLicenseDocument(event.currentTarget.value)} />
        </div>
        <div className="field-group full-field">
          <label htmlFor="rights-notes">证据说明</label>
          <textarea id="rights-notes" rows={4} maxLength={4000} value={notes} disabled={saving} onChange={(event) => setNotes(event.currentTarget.value)} />
        </div>
        <div className="field-group full-field">
          <label htmlFor="reviewer-note">审核人备注</label>
          <textarea id="reviewer-note" rows={3} maxLength={2000} value={reviewerNote} disabled={saving} onChange={(event) => setReviewerNote(event.currentTarget.value)} />
        </div>
        {error ? <p className="form-error full-field" role="alert">{error}</p> : null}
        {notice ? <p className="form-success full-field" role="status">{notice}</p> : null}
        <button type="submit" className="button secondary full-field" disabled={saving}>{saving ? "正在保存审核…" : "保存权利审核"}</button>
      </form>
    </section>
  );
}

function PublishingActions({
  theme,
  version,
  csrfToken,
  onChanged,
  onDeleted,
  onUnauthorized,
}: {
  readonly theme: AdminThemeDetail;
  readonly version: AdminThemeVersion | null;
  readonly csrfToken: string;
  readonly onChanged: () => void;
  readonly onDeleted: () => void;
  readonly onUnauthorized: () => void;
}) {
  const [action, setAction] = useState<"publish" | "withdraw" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const publishReady = version?.rightsStatus === "verified" &&
    version.rightsEvidence !== null && version.validationSummary.valid;

  const run = async (
    nextAction: "publish" | "withdraw" | "delete",
    confirmation: string,
  ) => {
    if (!window.confirm(confirmation)) return;
    setAction(nextAction);
    setError(null);
    try {
      if (nextAction === "publish") await marketApi.publishTheme(theme.id, csrfToken);
      else if (nextAction === "withdraw") await marketApi.withdrawTheme(theme.id, csrfToken);
      else await marketApi.deleteTheme(theme.id, csrfToken);
      if (nextAction === "delete") onDeleted();
      else onChanged();
    } catch (failure) {
      if (failure instanceof MarketApiError &&
        (failure.status === 401 || failure.status === 403)) onUnauthorized();
      setError(marketErrorMessage(failure));
    } finally {
      setAction(null);
    }
  };

  return (
    <section className="admin-panel publishing-panel">
      <div className="panel-heading compact-heading">
        <span className="panel-icon"><ListChecks aria-hidden="true" /></span>
        <div><h2>发布控制</h2><p>服务端会在事务中再次执行发布门校验。</p></div>
      </div>
      {!publishReady && version?.status !== "published" ? (
        <div className="gate-warning"><WarningCircle aria-hidden="true" /><span><strong>尚未满足发布条件</strong><small>需要有效校验、verified 权利状态和非空证据。</small></span></div>
      ) : null}
      <div className="publishing-actions">
        <button
          type="button"
          className="button primary"
          disabled={action !== null || version?.status === "published" || !publishReady}
          onClick={() => void run("publish", `确认发布“${theme.displayName}”吗？发布后将立即出现在公共市场。`)}
        ><CheckCircle aria-hidden="true" />{action === "publish" ? "正在发布…" : "发布主题"}</button>
        <button
          type="button"
          className="button warning"
          disabled={action !== null || theme.status !== "published"}
          onClick={() => void run("withdraw", `确认下架“${theme.displayName}”吗？公共列表和下载将立即停止提供。`)}
        ><Prohibit aria-hidden="true" />{action === "withdraw" ? "正在下架…" : "下架主题"}</button>
        <button
          type="button"
          className="button danger"
          disabled={action !== null || theme.status !== "draft"}
          onClick={() => void run("delete", `确认永久删除从未发布的草稿“${theme.displayName}”吗？此操作不可撤销。`)}
        ><Trash aria-hidden="true" />{action === "delete" ? "正在删除…" : "删除草稿"}</button>
      </div>
      {theme.status !== "draft" ? <p className="panel-footnote">已发布过的主题不能物理删除，只能下架以保留审计与恢复能力。</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </section>
  );
}

function VersionHistory({ detail }: { readonly detail: AdminThemeDetail }) {
  return (
    <section className="admin-panel">
      <div className="panel-heading compact-heading">
        <span className="panel-icon"><ClockCounterClockwise aria-hidden="true" /></span>
        <div><h2>版本记录</h2><p>{detail.versions.length} 个不可变版本</p></div>
      </div>
      <div className="version-list">
        {detail.versions.map((version) => (
          <article key={version.id}>
            <div><strong>v{version.version}</strong><StatusBadge status={version.status} /><StatusBadge status={version.rightsStatus} /></div>
            <dl>
              <div><dt>归档</dt><dd>{formatBytes(version.archiveSize)}</dd></div>
              <div><dt>Schema</dt><dd>v{version.schemaVersion}</dd></div>
              <div><dt>创建</dt><dd>{formatDateTime(version.createdAt)}</dd></div>
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}

function AuditLog({ detail }: { readonly detail: AdminThemeDetail }) {
  return (
    <section className="admin-panel audit-panel">
      <div className="panel-heading compact-heading">
        <span className="panel-icon"><ShieldCheck aria-hidden="true" /></span>
        <div><h2>审计信息</h2><p>仅显示服务端允许记录的非敏感摘要。</p></div>
      </div>
      {detail.auditLog.length === 0 ? <p className="panel-footnote">还没有审计记录。</p> : (
        <ol className="audit-list">
          {detail.auditLog.map((entry) => (
            <li key={entry.id}>
              <span className="audit-dot" aria-hidden="true" />
              <div>
                <strong>{entry.action}</strong>
                <small>{entry.targetType}{entry.targetId ? ` · ${entry.targetId}` : ""}</small>
                {Object.keys(entry.metadata).length > 0
                  ? <code>{JSON.stringify(entry.metadata)}</code>
                  : null}
              </div>
              <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function AdminThemeWorkspace({ detail, onReload }: {
  readonly detail: AdminThemeDetail;
  readonly onReload: () => void;
}) {
  const auth = useAuth();
  const navigate = useNavigate();
  const version = useMemo(() => newestVersion(detail), [detail]);

  if (!auth.csrfToken) return <Navigate to="/admin/login" replace />;
  return (
    <>
      <div className="admin-theme-overview">
        <div>
          <Link className="back-link" to="/admin/themes"><ArrowLeft aria-hidden="true" />返回主题列表</Link>
          <span className="eyebrow">{detail.themeId}</span>
          <h1>{detail.displayName}</h1>
          <p>{detail.description ?? "这个主题还没有展示描述。"}</p>
        </div>
        <div className="overview-status">
          <StatusBadge status={detail.status} />
          {version ? <StatusBadge status={version.rightsStatus} /> : null}
          <span>{detail.currentVersion ? `当前 v${detail.currentVersion}` : "尚未发布"}</span>
        </div>
      </div>

      <div className="admin-detail-grid">
        <div className="admin-detail-main">
          {version ? <ValidationPanel validation={version.validationSummary} /> : null}
          <MetadataForm
            key={`metadata:${detail.updatedAt}`}
            theme={detail}
            csrfToken={auth.csrfToken}
            onSaved={onReload}
            onUnauthorized={auth.clear}
          />
          {version ? (
            <RightsForm
              key={`rights:${version.id}:${version.rightsStatus}`}
              theme={detail}
              version={version}
              csrfToken={auth.csrfToken}
              onSaved={onReload}
              onUnauthorized={auth.clear}
            />
          ) : null}
        </div>
        <aside className="admin-detail-aside">
          <PublishingActions
            theme={detail}
            version={version}
            csrfToken={auth.csrfToken}
            onChanged={onReload}
            onDeleted={() => navigate("/admin/themes", { replace: true })}
            onUnauthorized={auth.clear}
          />
          <VersionHistory detail={detail} />
        </aside>
      </div>
      <AuditLog detail={detail} />
    </>
  );
}

export function AdminThemeDetailPage() {
  const { id } = useParams();
  if (!id) return <Navigate to="/admin/themes" replace />;
  const theme = useAsyncResource(`admin-theme:${id}`, () => marketApi.adminTheme(id));
  useEffect(() => {
    document.title = theme.status === "success"
      ? `${theme.data.displayName} · ${PRODUCT_IDENTITY.productName} Market Admin`
      : `${PRODUCT_IDENTITY.productName} Market Admin`;
    return () => {
      document.title = `${PRODUCT_IDENTITY.productName} Theme Market`;
    };
  }, [theme]);
  if (theme.status === "loading") return <LoadingState label="正在读取主题审核详情…" />;
  if (theme.status === "error") {
    if (theme.error instanceof MarketApiError && theme.error.status === 404) {
      return <EmptyState title="没有找到该主题" description="记录可能已删除，或链接中的 ID 不正确。" action={<Link className="button secondary" to="/admin/themes">返回列表</Link>} />;
    }
    return <ErrorState error={theme.error} onRetry={theme.reload} />;
  }
  return <AdminThemeWorkspace detail={theme.data} onReload={theme.reload} />;
}
