# JinmoSkin MVP 架构

审计基线：OpenChatGPTSkin `v0.1.0` / commit `9b9e944177e359ee1a4d472f10e5b84e89804957`  
目标域名：`https://codexskin.jinmotech.com`  
目标环境：Google Cloud Linux，1 vCPU / 1 GB RAM，Nginx + systemd + Node.js 22 + SQLite

## 1. 架构决策摘要

- 保留 `.ocskin` ZIP 容器和 Theme Schema v1/v2 → v3 读取迁移；不设计第二套主题格式。
- `@open-chatgpt-skin/theme-schema` 和 `@open-chatgpt-skin/theme-core` 是桌面端与市场服务端共同的信任根，内部 npm scope 暂不更名。
- 保留现有 CDP Runtime、受管理 Codex 身份、loopback-only 端点、DOM 兼容性门、应用后验证及失败回滚。
- 市场网站是 React/Vite 静态站点；Fastify API 只监听 `127.0.0.1:3000`；Nginx 以同域 `/api` 反代。
- `.ocskin` 和 preview 存文件系统，SQLite 只保存元数据、状态、哈希、相对路径和计数，不存 BLOB。
- 下载由 API 原子记数后用 Nginx `X-Accel-Redirect` 发送文件，Node 不缓冲下载内容。
- 第一版只有管理员账号，无普通用户注册、支付、评论、收藏或创作者后台。
- 未来桌面市场客户端由本地 `theme-studio-service` 访问固定 HTTPS 市场；浏览器 UI 继续只访问本地 `/api`，不把 Theme Studio CSP 放宽到任意远端。
- 市场永远不连接 CDP、不控制 Codex；Desktop Runtime 永远不接受服务器下发的 CSS、JavaScript、HTML、DOM selector、CDP URL 或可执行路径。

## 2. 当前仓库架构

根项目使用 npm workspaces：`apps/*`、`packages/*`、`runtime/*`，并通过 TypeScript project references 组合构建。

```mermaid
flowchart TD
  Schema[packages/theme-schema] --> Core[packages/theme-core]
  Schema --> StudioCore[packages/theme-studio-core]
  Schema --> Adapter[packages/cdp-adapter]
  Core --> Adapter
  Schema --> Runtime[runtime/windows]
  Core --> Runtime
  Adapter --> Runtime
  Schema --> Service[runtime/theme-studio-service]
  Core --> Service
  StudioCore --> Service
  Runtime --> Service
  Adapter --> Service
  Schema --> Studio[apps/theme-studio]
  StudioCore --> Studio
  Studio -. local HTTP only .-> Service
```

| 模块 | 入口/职责 | 复用判断 |
|---|---|---|
| `packages/theme-schema` | strict Zod schema、路径规则、v1/v2 → v3 迁移、视觉模型 | 直接复用；格式唯一权威 |
| `packages/theme-core` | 素材验证、catalog、`.ocskin` pack/unpack、不可变 ThemeStore、CLI | 直接复用并先做安全加固 |
| `packages/cdp-adapter` | 固定 surface contract、主题编译、CDP client、apply/verify/remove | 桌面端保留；市场 API 不运行 CDP |
| `packages/theme-studio-core` | 浏览器/本地服务协议、校验、错误码 | 保留；市场协议另行版本化 |
| `apps/theme-studio` | React 19 三栏编辑器和隔离预览 | 保留并选择性改品牌 |
| `runtime/theme-studio-service` | loopback HTTP、一次性 session、草稿/版本、Runtime bridge | 保留；未来增加固定域名 market client |
| `runtime/windows` | 平台中立 Controller + Windows/macOS provider（历史路径） | 保留路径和内部包名，避免无关迁移 |
| `scripts/release` | staging、manifest、Node Runtime、ZIP/DMG/Inno、Acceptance | 可复用，但品牌/平台矩阵高度耦合 |

### 2.1 Theme Studio 入口和构建

- React 入口：`apps/theme-studio/src/main.tsx`，应用壳：`App.tsx`。
- `npm run studio:build` 才会执行 Vite；根 `npm run build` 只是 `tsc -b`，不能替代生产 UI 构建。
- `apps/theme-studio/vite.config.ts` 使用 `vite-plugin-singlefile`，把 JS/CSS 内联为 `dist/index.html`，随后给 inline asset 注入 CSP nonce placeholder。
- 开发模式由 `runtime/theme-studio-service/src/vite-host.ts` 以 Vite middleware/HMR 承载；生产模式由 `production-host.ts` 读取单 HTML 并替换随机 nonce。
- `server.ts` 监听随机 `127.0.0.1` 端口；URL fragment 中的一次性 256-bit token 交换为 `HttpOnly; SameSite=Strict` Cookie；请求还需通过精确 Host/Origin 校验。
- 浏览器不直接访问文件系统、Named Pipe、CDP、PID 或 Codex DOM；它只调用本地 `/api`。

### 2.2 本地数据

Windows：

```text
%LOCALAPPDATA%\OpenChatGPTSkin
├─ runtime\
│  ├─ session.json
│  ├─ pending-probe.json
│  ├─ controller.lock
│  ├─ acceptance-session.json
│  └─ logs\
├─ install\trusted-codex.json
├─ theme-store\themes\<id>\<version>\...
└─ theme-studio\drafts\<uuid>\...
```

macOS 对应 `~/Library/Application Support/OpenChatGPTSkin`。浏览器偏好位于 localStorage 的 `open-chatgpt-skin:studio-preferences:v1`。

现有迁移只支持在新目录不存在时，把 `OpenCodexSkin` 原子改名为 `OpenChatGPTSkin`；不合并、不覆盖、不跟随符号链接。JinmoSkin 更名必须设计 `JinmoSkin > OpenChatGPTSkin > OpenCodexSkin` 的明确优先级，并保留“新目录存在即权威”的规则，不能只替换常量。

## 3. `.ocskin` 格式和安全处理

### 3.1 容器与文档版本

- `.ocskin` 是 ZIP；`manifest.json.schemaVersion=1`。
- 新保存的 `theme.json.schemaVersion=3`；读取 v1/v2 时确定性迁移到 v3。
- 允许顶层：`manifest.json`、`theme.json`、可选 `preview.webp`。
- 其余文件只允许在 `assets/` 或 `fonts/`，引用必须来自 schema 中的本地路径。
- `metadata.homepage` 和 `rights.source` 是不参与加载的来源元数据，不是远程素材。Runtime 不请求这些 URL；市场展示时只允许安全 HTTPS 并按不可信文本处理。

### 3.2 现有校验链

`packages/theme-core/src/archive.ts` 的 `unpackTheme()` 执行：

1. 压缩包不超过 32 MiB；
2. 路径必须 NFC、相对、只用 `/`，禁止盘符、反斜线、空段、`.`、`..`；
3. 精确重复和忽略大小写的冲突均拒绝；
4. 未知顶层和非 `assets/`/`fonts/` 文件拒绝；
5. 展开总量不超过 32 MiB；
6. manifest 文件集合、长度、SHA-256 全部匹配；
7. theme ID/version 与 manifest 匹配；
8. strict schema、素材声明、magic bytes、单文件/总量及 rights 形状校验。

manifest 只证明下载字节内部一致，**不是作者签名或权利证明**。任何人都能重打包并生成一组自洽哈希。

### 3.3 公共市场上线前必须补的门

- `loadThemeDirectory()` 改为复用 `themeAssetPaths()`，修复遗漏独立 `profileAvatar` / `suggestionIcons` 文件，并加回归测试。
- ZIP entry 数量上限（建议 64，最多 128）、文件名长度、`theme.json`/`manifest.json` 独立上限和恶意 archive 测试。
- 对所有图片/preview 完整解码、像素上限、去元数据或确定性重编码；不能只看 magic bytes。
- 对 WOFF2 做真实字体解析。若第一版没有安全解析器，市场可以暂时拒绝“公开发布含自定义字体”的包，但桌面本地导入仍保持格式兼容。
- 上传验证并发固定为 1，并设置超时、临时文件清理和进程内存上限。
- rights 必须进入独立人工审核；`licenseId`/attribution 不能自动转化为发布许可。

## 4. Desktop Runtime 架构

### 4.1 启动与身份链

核心入口为 `runtime/windows/src/controller/production.ts` 和 `runtime-controller.ts`：

1. `discoverCodexInstall()` 验证 Appx identity `OpenAI.Codex`、publisher、App entry、签名、BlockMap 中的 `app/ChatGPT.exe`，并要求运行中/Appx/cache 来源一致。
2. 普通 Codex 已运行时返回 `CODEX_ALREADY_RUNNING_UNMANAGED`；不接管、不关闭。
3. 只向官方入口增加 `--remote-debugging-address=127.0.0.1` 和分配的端口。
4. AUMID 激活可短暂换根，但最终必须收敛到唯一官方根、相同 executable、可信启动时间、正确窗口和同一端口进程树。
5. Windows Named Pipe 的 ACL 只允许当前用户和 SYSTEM；macOS Unix socket 归当前 UID 所有并为 `0600`。

### 4.2 CDP 与 DOM 兼容性

- HTTP/WebSocket URL 必须是同端口 IPv4 `127.0.0.1`，禁止其他 host、凭据和 redirect。
- 只接受允许的 Codex page target；随后 probe main/navigation/composer 等固定能力。
- `compileTheme()` 从已验证数据生成固定 CSS和受控 data URL，最终 payload 上限 2 MiB。
- Adapter 注入受管 marker/style/font/decorations，装饰层必须 `pointer-events:none`，MutationObserver 只重标记固定 surface。
- apply 后立即验证 marker 数、背景、surface、composer 可见性/viewport、无横向溢出和 ShadowRoot 状态。

### 4.3 回滚和恢复

- launch 只有在身份、端点、DOM、apply、verify 全部成功后才提交 `active`。
- switch 先记录 pending operation、清理到已验证官方外观，再应用候选；失败时重载旧精确版本。
- 如果旧主题无法恢复，但官方外观可证明，则进入 `paused-incompatible`；两者都无法证明才进入 `recovery-required`。
- pause/restore 只有官方外观验证通过才落状态；restore 不强杀 Codex，而是等待用户正常退出后清理 PID/start-time/端口会话。
- Controller 崩溃后重新验证官方安装、精确进程和端口，再决定恢复旧主题或安全降级。

这些状态语义属于安全协议，品牌和市场改造不得绕过。

### 4.4 当前需要关闭的 Runtime 风险

- `CurrentCodexAdapter.isAllowedCodexUrl()` 对任意 `app:` URL 过宽；应限制已验证 canonical host/path，并为未知 Codex 版本设置 fail-closed 门。
- `scripts.ts` 为定位账户/avatar 会读取最多 80 字符 `textContent`，设置页探测也读取 heading 文本。虽然结果不返回、不持久化、不联网，但与“不得读取账号信息/聊天内容”的严格字面边界有冲突；JinmoSkin 必须改为只用固定结构属性，宁可不覆盖头像。
- ShadowRoot constructed stylesheet 在后续 attach 抛错时可能尚未登记到全局清理表；需事务式登记/清理和故障注入测试。
- MutationObserver 对大型 DOM 的全量扫描可能造成 CPU/layout thrash；应 debounce 或增量处理。
- ThemeStore 的 staging 残留、多进程安装/删除竞态需要跨进程锁和启动清理。

## 5. 目标网站与 API 架构

```mermaid
flowchart LR
  Browser[Public/Admin browser] -->|HTTPS| Nginx[Nginx :443]
  Nginx -->|static| Web[apps/market-web dist]
  Nginx -->|/api| API[apps/market-api\n127.0.0.1:3000]
  API --> MarketCore[packages/market-core]
  MarketCore --> ThemeCore[theme-core + theme-schema]
  MarketCore --> DB[(SQLite WAL)]
  MarketCore --> FS[(immutable .ocskin / previews)]
  API -. X-Accel-Redirect .-> Nginx
  DesktopService[Desktop local service] -->|fixed HTTPS catalog/download| Nginx
  DesktopService --> LocalCore[unpackTheme + ThemeStore]
  LocalCore --> Runtime[existing Runtime]
```

### 5.1 `apps/market-web`

- React + Vite + TypeScript，CI/开发机预构建；服务器只部署静态 `dist`。
- 公共页：主题列表、主题详情、preview、版本/大小/哈希/许可信息、免费下载、免责声明。
- 管理页：登录、staged/published/unlisted/deleted 列表、上传结果、权利审核、发布、下架、软删除。
- 不使用 SSR，不向浏览器传管理员秘密，不执行主题内容，不在 iframe 中渲染上传 HTML。
- 用户文本按纯文本渲染；不使用 `dangerouslySetInnerHTML`。preview 只显示通过完整解码和市场政策校验的首方 WebP。

### 5.2 `apps/market-api`

- Fastify + TypeScript，单进程、单实例，监听 `127.0.0.1:3000`。
- 设置 JSON 和 multipart/body 限制；上传文件本体最大仍为 32 MiB，Nginx 可为 multipart overhead 设置略高入口限制。
- 统一稳定错误对象：`{ error: { code, message?, requestId } }`；生产响应不返回路径、堆栈、SQL 或内部异常。
- API 只接触市场数据库和市场文件目录，不加载 Desktop Runtime、CDP client、Codex 状态或用户桌面数据。

### 5.3 `packages/market-core`

- 数据模型、迁移、prepared statements、事务、文件存储、发布状态机、下载计数、管理员 session、审计日志。
- `theme-core` adapter 只调用上游公开校验/迁移接口，不复制 schema 或另写 ZIP parser。
- 网站所需的 browser-safe API contract 作为无 Node side effect 的独立 subpath 导出；`market-web` 不导入数据库/文件实现。
- 若需“当前 Runtime 可编译”门，应抽取或隔离调用纯编译校验；市场进程不能实例化 CDP/Runtime。

## 6. API 边界

建议从 `/api/v1` 开始，所有列表都分页并设置上限。

### 公共 API

| 方法 | 路径 | 行为 |
|---|---|---|
| `GET` | `/api/v1/themes?cursor=&limit=&sort=` | 只返回 `published` 主题，默认 limit 24、最大 50 |
| `GET` | `/api/v1/themes/:themeId` | 当前发布版本、preview、rights、哈希、大小、下载数 |
| `GET` | `/api/v1/catalog` | 给未来桌面端的版本化 catalog；支持 ETag，不包含任意远程资源指令 |
| `GET` | `/api/v1/themes/:themeId/versions/:version/download` | 事务记数，再由 Nginx 发送 immutable `.ocskin` |
| `GET` | `/api/v1/health/live` | 仅进程存活 |
| `GET` | `/api/v1/health/ready` | SQLite 可读、迁移版本正确、storage 可访问 |

下载数定义为“API 接受并开始发送的下载请求”，不是唯一用户数或完成传输数。第一版不记录 IP、User-Agent、账号或逐条下载事件，只维护版本总数、主题总数和 UTC 日聚合。

### 管理 API

| 方法 | 路径 | 行为 |
|---|---|---|
| `POST` | `/api/v1/admin/session` | 登录；限速；创建可撤销 server-side session |
| `DELETE` | `/api/v1/admin/session` | 注销当前 session |
| `GET` | `/api/v1/admin/themes?status=` | 管理列表 |
| `POST` | `/api/v1/admin/uploads` | 单个 multipart `.ocskin`，同步进入 staged 或返回稳定校验码 |
| `PUT` | `/api/v1/admin/themes/:id/versions/:version/rights-review` | 保存批准/拒绝及证据摘要 |
| `POST` | `/api/v1/admin/themes/:id/versions/:version/publish` | 事务发布并切换 current version |
| `POST` | `/api/v1/admin/themes/:id/unlist` | 立即从公共列表/下载撤下 |
| `DELETE` | `/api/v1/admin/themes/:id` | 软删除并进入延迟文件回收，不立即丢失审计记录 |

管理写请求必须同时通过 Secure/HttpOnly/SameSite=Strict Cookie、精确 Origin 和 CSRF token。session 只在数据库保存随机 token 的哈希；不使用不可撤销长寿命 JWT。管理员密码使用有参数记录的内存困难哈希并严格限制并发；首个管理员由离线 CLI/部署凭据创建，不提供公开注册。

## 7. SQLite 表设计

以下是逻辑基线；实现时由有序 migration 文件创建，不在运行期使用 ORM 自动同步 schema。

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE schema_migrations (
  version       INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  checksum      TEXT NOT NULL,
  applied_at    TEXT NOT NULL
) STRICT;

CREATE TABLE admins (
  id             INTEGER PRIMARY KEY,
  username       TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  disabled_at    TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
) STRICT;

CREATE TABLE admin_sessions (
  session_hash     TEXT PRIMARY KEY,
  admin_id         INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  csrf_token_hash  TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  expires_at       TEXT NOT NULL,
  last_seen_at     TEXT NOT NULL
) STRICT;

CREATE TABLE themes (
  theme_id         TEXT PRIMARY KEY,
  visibility       TEXT NOT NULL CHECK (visibility IN
                     ('draft','published','unlisted','deleted')),
  total_downloads  INTEGER NOT NULL DEFAULT 0 CHECK (total_downloads >= 0),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  published_at     TEXT,
  deleted_at       TEXT
) STRICT;

CREATE TABLE theme_versions (
  theme_id               TEXT NOT NULL REFERENCES themes(theme_id),
  version                TEXT NOT NULL,
  state                  TEXT NOT NULL CHECK (state IN
                           ('staged','published','withdrawn','deleted')),
  is_current             INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0,1)),
  schema_version         INTEGER NOT NULL,
  name                   TEXT NOT NULL,
  description            TEXT,
  author                 TEXT NOT NULL,
  license_id             TEXT NOT NULL,
  attribution            TEXT NOT NULL,
  source_url             TEXT,
  archive_relpath        TEXT NOT NULL UNIQUE,
  archive_sha256         TEXT NOT NULL CHECK (length(archive_sha256) = 64),
  archive_bytes          INTEGER NOT NULL CHECK (archive_bytes BETWEEN 1 AND 33554432),
  preview_relpath        TEXT NOT NULL UNIQUE,
  preview_sha256         TEXT NOT NULL CHECK (length(preview_sha256) = 64),
  preview_bytes          INTEGER NOT NULL CHECK (preview_bytes BETWEEN 1 AND 2097152),
  validation_report_json TEXT NOT NULL CHECK (json_valid(validation_report_json)),
  download_count         INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  created_at             TEXT NOT NULL,
  published_at           TEXT,
  withdrawn_at           TEXT,
  deleted_at             TEXT,
  PRIMARY KEY (theme_id, version)
) STRICT;

CREATE UNIQUE INDEX theme_versions_one_current
  ON theme_versions(theme_id) WHERE is_current = 1;
CREATE INDEX theme_versions_public
  ON theme_versions(state, published_at DESC);

CREATE TABLE rights_reviews (
  theme_id        TEXT NOT NULL,
  version         TEXT NOT NULL,
  decision        TEXT NOT NULL CHECK (decision IN ('pending','approved','rejected')),
  evidence_json   TEXT NOT NULL CHECK (json_valid(evidence_json)),
  reviewer_id     INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  notes           TEXT,
  reviewed_at     TEXT,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (theme_id, version),
  FOREIGN KEY (theme_id, version)
    REFERENCES theme_versions(theme_id, version) ON DELETE CASCADE
) STRICT;

CREATE TABLE download_daily (
  theme_id    TEXT NOT NULL,
  version     TEXT NOT NULL,
  day_utc     TEXT NOT NULL,
  count       INTEGER NOT NULL CHECK (count >= 0),
  PRIMARY KEY (theme_id, version, day_utc),
  FOREIGN KEY (theme_id, version)
    REFERENCES theme_versions(theme_id, version)
) STRICT;

CREATE TABLE admin_audit_log (
  id            INTEGER PRIMARY KEY,
  admin_id      INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  action        TEXT NOT NULL,
  theme_id      TEXT,
  version       TEXT,
  result        TEXT NOT NULL,
  details_json  TEXT NOT NULL CHECK (json_valid(details_json)),
  created_at    TEXT NOT NULL
) STRICT;
```

约束补充：

- 主题 ID/版本先由 `theme-schema` 校验，再作为查询参数绑定；绝不拼 SQL。
- `archive_relpath` / `preview_relpath` 由服务生成，数据库不保存用户原始绝对路径。
- 发布事务先清除旧 `is_current`，再设置新版本、主题 visibility 和时间。
- 下载事务使用 `BEGIN IMMEDIATE`，原子更新版本、主题和 `download_daily ... ON CONFLICT DO UPDATE`。
- 删除先软删除并停止下载；文件经过保留期、引用复核和审计后再回收。
- migration 在升级前做 SQLite online backup；checksum 变化、未知新版本或 downgrade 均拒绝启动。

## 8. 主题文件存储

```text
/var/lib/jinmoskin/
├─ db/
│  └─ market.sqlite3              # 同目录会有 -wal / -shm
├─ objects/
│  ├─ themes/<id-prefix>/<id>/<version>/<archive-sha256>.ocskin
│  └─ previews/<id-prefix>/<id>/<version>/<preview-sha256>.webp
├─ staging/<random-uuid>.upload
├─ trash/<timestamp>-<random-id>/...
└─ backups/                       # 权限独立并设置轮换/异机备份
```

- 文件名/路径只由校验后的 ID、version、哈希和服务端 UUID 生成。
- staging、DB 和 objects 位于同一文件系统，以便 atomic rename。
- `.ocskin` 对象一旦 staged 成功即不可变；同一 `id@version` 不同哈希返回 conflict。
- Nginx 对 theme objects 使用 `internal` alias；公众不能绕过 API 直接访问文件路径。
- preview 可以由 Nginx 作为 immutable first-party media 提供，但只能来自数据库记录的安全相对路径，并返回准确 `image/webp`、`nosniff`。
- SQLite 不放 archive/preview BLOB，防止 WAL、备份和内存膨胀。

## 9. 上传校验流程

```text
管理员认证 + CSRF + Origin + 限速
  -> Nginx/ Fastify 双层大小限制
  -> 随机 0600 staging 文件，流式计算 SHA-256
  -> 单并发校验 semaphore/隔离 worker
  -> theme-core unpackTheme（路径/展开量/manifest/hash/schema/assets）
  -> 市场加强门（完整媒体解码、像素、字体、kind/localOnly/preview/rights）
  -> id@version 冲突和 archive hash 检查
  -> immutable object 原子发布
  -> SQLite staged 事务 + pending rights review
  -> 清理 staging + 审计日志
```

任一步失败都不得留下可公开访问文件；响应保留稳定错误码，不自动“修复”用户包。管理员点击发布时再次从 immutable object 读取并复验哈希、校验报告和 rights approval，防止 staged 后被替换。

对 public marketplace 的额外政策可以比 `.ocskin` 本地兼容格式更严格，但不能通过放宽 `theme-core` 来接受不安全包。

## 10. 下载与桌面安装流程

### 网站下载

1. API 查询 `published` 主题和精确版本，验证 object 存在且大小/哈希仍匹配记录。
2. 短 SQLite 事务递增三个聚合计数。
3. 返回 `Content-Disposition: attachment`、`.ocskin` MIME、已知长度和 `X-Accel-Redirect`。
4. Nginx 从 internal alias 发送文件；Node 不读取 32 MiB payload。

### 未来桌面市场安装

1. `theme-studio-service` 的专用 client 只访问固定 `https://codexskin.jinmotech.com/api/v1`；主题内容不能覆盖 base URL。
2. catalog 提供 exact `id`、`version`、archive bytes 和 SHA-256。
3. 下载流写入用户数据根的随机临时文件；同时执行 32 MiB 上限和 SHA-256。
4. 调用 `unpackTheme()`；再次核对 expected `id@version`、schema、manifest 和素材。
5. `ThemeStore.install()` 原子安装不可变版本；安装本身不启动 Controller、不连接 CDP。
6. 只有用户明确点击应用，才把 exact `{id, version}` 交给现有 Runtime。
7. apply/verify/rollback 完全沿用当前 Controller；失败不会改官方安装文件。

浏览器端不直接 fetch `.ocskin` 到 Runtime，不把远程 URL 写入主题，也不把本地 PID、路径、Codex 版本、账号、项目或聊天发送到市场。若 Studio 需要远程 preview，由本地服务获取/缓存后通过本地认证 API 提供。

## 11. Nginx 与 systemd

### 11.1 Nginx 结构

概念配置：

```nginx
server {
    listen 443 ssl;
    server_name codexskin.jinmotech.com;
    root /var/www/jinmoskin/current;

    client_max_body_size 34m; # 允许 multipart overhead；API 仍限制文件本体 32 MiB

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Request-Id $request_id;
    }

    location /_protected/themes/ {
        internal;
        alias /var/lib/jinmoskin/objects/themes/;
    }

    location /media/previews/ {
        alias /var/lib/jinmoskin/objects/previews/;
        add_header X-Content-Type-Options nosniff always;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

生产配置还需 TLS/HSTS、静态站 CSP、`frame-ancestors 'none'`、速率限制、压缩、访问日志脱敏/轮换和 `/api/admin` 更严格限制。不要让 preview alias 接受用户路径拼接；只把数据库生成 URL返回给前端。

### 11.2 systemd 结构

```ini
[Service]
User=jinmoskin
Group=jinmoskin
WorkingDirectory=/opt/jinmoskin/current
ExecStart=/usr/bin/node --max-old-space-size=384 apps/market-api/dist/cli.js
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=VIPS_CONCURRENCY=1
Environment=MALLOC_ARENA_MAX=2
EnvironmentFile=/etc/jinmoskin/market-api.env
UMask=0077
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/jinmoskin
MemoryHigh=560M
MemoryMax=700M
TasksMax=128
```

部署时构建静态前端和 API artifact，再上传到版本目录并原子切换 `current` symlink；不要在 1 GB 生产机执行 Vite build 或安装全部 devDependencies。迁移前先在线备份 SQLite，服务健康检查通过后再切流；保留上一版本 artifact 和对应数据库备份供回滚。

## 12. 1 vCPU / 1 GB 内存风险

主要风险不是普通 Fastify/SQLite 查询，而是恶意上传和图像解码：

- 当前 `unpackTheme()` 同时持有完整 archive、展开 Map、JSON 和 Zod 对象；32 + 32 MiB 上限不等于只占 64 MiB。
- 没有 ZIP entry-count 上限时，大量小 entry 会放大对象/回调/GC 成本。
- 80 MP RGBA 解码约需 320 MiB 原始像素，Sharp/libvips 还有额外 native 内存；这些不受 V8 heap 上限完全控制。
- fflate、SHA-256、WebP 编解码都消耗单核；并发两个上传即可拖慢公共请求或 OOM。
- SQLite 只允许一个 writer；长图像事务会阻塞计数和管理操作。

控制措施：

- 上传验证并发 1；公共列表/下载不经过该 semaphore。
- 大图完整解码放到受 systemd cgroup 约束的单 worker/child process；设置 wall-clock timeout，失败即终止 worker。
- 市场像素上限建议不高于约 25 MP；所有图片确定性重编码或完整 decode-to-sink。
- Node heap 约束 384 MiB，systemd 同时限制 native memory；在真实 1 GB 机压测后再调整。
- Nginx 发送下载，API 只做短事务和小 JSON。
- SQLite WAL、短 prepared transaction、busy timeout 和定期 checkpoint；不启多个 Node cluster worker。
- journald/Nginx 日志、staging、trash、backup 设配额和轮换；监控磁盘、RSS、OOM、event-loop lag 和 SQLite busy。
- 首发前升级当前 `sharp@0.34.5` 的高危公告修复版本并回归图片/跨平台发布；不能在面向不可信上传的服务继续使用已知高危解码链。

## 13. 安全与隐私不变量

1. CDP 仅绑定 IPv4 `127.0.0.1`，并验证监听 PID 属于受管理官方 Codex 进程树。
2. 不修改 `WindowsApps`、`Codex.app`、`app.asar`、签名或客户端资源。
3. 不读取或上传账号、Token、API Key、登录认证、聊天内容或项目文件。
4. 当前账户 `textContent` 探测必须在 JinmoSkin 对外声明前移除；服务端和日志也不得接收 Runtime session 中的 PID、端口、绝对路径或命令行。
5. 主题只有结构化数据和本地媒体；无 JS、HTML、任意 CSS、可执行文件、远程素材 URL和用户 selector。
6. 只有已保存、不可变、精确版本可应用；安装不等于应用。
7. 未知官方身份、端点、target、DOM、状态或清理结果全部 fail closed。
8. 市场管理员账号与 Codex/OpenAI 账号完全无关；网站不要求普通用户登录。
9. 下载统计不建立用户画像；如 Nginx 保留 IP 日志，必须在隐私政策中说明并设置最短保留期。
10. `rights.source`/homepage 只作惰性元数据；Runtime 不请求，网站只允许安全 HTTPS 且防止 open redirect/危险 scheme。

## 14. 高风险决策

- Windows Inno `AppId`：保留会把 JinmoSkin 当作 OpenChatGPTSkin 覆盖升级；更换会形成并行安装。必须结合数据迁移和卸载语义一起决定。
- 发行名称、staging 叶目录、launcher、manifest、artifact glob、Acceptance 和 tests 高度耦合，不能全仓字符串替换。
- 当前固定四主题是 release contract；版权审计若排除素材，需同步 catalog、Runtime ID、payload 和 Acceptance fixture，不能只删文件。
- `runtime/windows` 路径、`@open-chatgpt-skin/*`、`.ocskin` MIME、DOM marker、Cookie/localStorage、pipe/socket 和历史 LicenseRef 是兼容标识，不等于用户可见品牌。
- `StudioBootstrap.repositoryUrl` 只允许 `https://github.com/`；市场地址必须新增独立字段，不能把 `codexskin.jinmotech.com` 硬塞入仓库字段。
- README 的 Windows “stable” 与 Runtime 文档“未有真实 acceptance/仍称 Alpha”冲突；自动 payload acceptance、compatibility probe 和真实 Codex 视觉验收必须分开声明。
- macOS 当前未签名、未公证、未完成真实视觉闭环；JinmoSkin 第一版不应沿用上游“组合全平台正式发布”的口径。

## 15. 架构验收原则

进入公开市场前至少满足：

- Foundation 全量验证通过且没有未解释的 flaky 失败；
- 上述 Runtime 五项 P1 安全问题有测试和修复；
- theme-core 恶意 archive、完整媒体、独立 v3 image slots 测试通过；
- current `npm audit` high 风险关闭或有经过批准的不可利用性证明；
- 权利审核为 approved 的主题才可发布；
- 1 vCPU / 1 GB 环境完成单上传、并发下载、SQLite busy、OOM/重启和磁盘满演练；
- DB online backup/restore、软删除/下架、对象丢失、部署回滚演练通过；
- 桌面下载后在离线状态重新校验仍能安装，并通过现有 apply/verify/rollback；
- 网站、API 和桌面端均展示 JinmoSkin 第三方免责声明。
