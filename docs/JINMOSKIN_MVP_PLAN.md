# JinmoSkin MVP 实施计划

计划日期：2026-07-22  
上游基线：`u2bo/OpenChatGPTSkin` `v0.1.0`，commit `9b9e944177e359ee1a4d472f10e5b84e89804957`

## 1. 产品定义

产品名：**JinmoSkin**  
网站：`https://codexskin.jinmotech.com`  
英文副标题：**Independent themes for Codex Desktop**  
定位：独立第三方 Codex Desktop 主题和皮肤平台。

固定免责声明：

> JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.

### 1.1 第一版范围

- 保留并选择性改造现有 Theme Studio；
- 保留现有 Desktop Runtime 及其安全状态机；
- 保持 `.ocskin`、Theme Schema 和已有导入包兼容；
- 新增公开主题市场：列表、详情、preview、免费下载、下载次数；
- 新增管理员登录、上传、权利审核、发布、下架和删除；
- 网站使用 React/Vite 静态构建；API 使用 Node.js 22 + Fastify + SQLite；
- Nginx 静态托管并以同域 `/api` 反代 `127.0.0.1:3000`；
- 为后续桌面端浏览、下载、校验、安装市场主题预留版本化接口。

### 1.2 暂不实现

- 在线支付、普通用户注册、会员；
- 评论、收藏、创作者入驻；
- 广告、AI 生成主题；
- Next.js SSR、Docker、MySQL、PostgreSQL、Redis、Elasticsearch；
- 自动更新、Codex 插件市场安装；
- macOS 商业发布或未经真实设备验收的兼容性承诺。

## 2. 不可破坏的安全边界

1. 不设计第二种主题格式，不改变 `.ocskin` 容器和既有 schema 语义。
2. `theme-schema` 和 `theme-core` 继续作为唯一格式/校验实现。
3. CDP 仅允许 IPv4 `127.0.0.1`，并校验端口归属受管理的官方 Codex 进程树。
4. 只管理 Runtime 自己启动的 Codex；不接管、不强杀普通实例。
5. 保留官方包/签名/入口身份、DOM 兼容性 probe、应用后 verify、失败回滚和恢复状态。
6. 不修改 `WindowsApps`、`Codex.app`、`app.asar`、官方签名或客户端资源。
7. 不读取或上传账号、Token、API Key、登录认证、聊天内容、项目文件；本轮审计发现的账户 `textContent` 探测必须先消除。
8. 主题不包含 JavaScript、HTML、任意 CSS、可执行文件、远程素材 URL或用户 DOM selector；来源 URL 只能是惰性元数据，Runtime 不请求。
9. 草稿不能直接应用；只应用已保存到受控 ThemeStore 的不可变精确 `{id, version}`。
10. 不通过放宽路径、素材、身份、DOM 或恢复校验解决兼容问题。
11. 不删除现有测试；安全边界变更必须先增加失败用例。
12. 暂时保留 `@open-chatgpt-skin/*`、`.ocskin` MIME、内部 marker/error code 等兼容标识；不做全仓品牌字符串替换。

## 3. 当前仓库基线

### 3.1 Git 与工具链

| 项目 | 结果 |
|---|---|
| 当前目录 | `E:\JinmoSkin` |
| 分支 | `main`，跟踪 `origin/main` |
| HEAD | `9b9e944177e359ee1a4d472f10e5b84e89804957` / `v0.1.0` |
| origin | `https://github.com/u2bo/OpenChatGPTSkin.git`（fetch/push） |
| Node.js | `v24.14.0` |
| npm | `11.9.0` |
| Git | `2.45.1.windows.1` |
| Node engine | 根 `package.json` 要求 `>=22.0.0`，当前满足；上游 CI 固定 `22.18.0` |

克隆前已通过 `Get-ChildItem -Force` 确认当前目录 0 个条目；随后按要求执行 `git clone https://github.com/u2bo/OpenChatGPTSkin.git .`。README、LICENSE、package.json、apps、packages 均存在，初始工作区干净。

### 3.2 依赖和验证结果

| 命令 | 结果 | 备注 |
|---|---|---|
| `npm ci` | 通过 | 安装 236 packages，审计 244 packages；1 moderate、2 high |
| `npm run verify:foundation`（第一次） | 失败 | 390 passed、2 skipped、1 failed；`release-acceptance` 清理临时 `runtime/node.exe` 时遇到 Windows `EBUSY unlink` |
| `npm run typecheck` | 通过 | `tsc -b --pretty false` |
| `npm run test` | 通过 | 48 test files passed、1 platform file skipped；391 tests passed、2 platform tests skipped |
| `npm run build` | 通过 | 根 `tsc -b` |
| `npm run verify:foundation`（第二次） | 通过 | catalog、build、391 tests、typecheck、四主题校验全部完成 |
| `npm run studio:build` | 通过 | Vite 变换 4598 modules；单 HTML 477.24 kB / gzip 131.56 kB |
| `npm audit --json` | 非零 | 当前真实依赖风险，未自动 fix |

第一次失败不是业务断言失败：测试复制当前 Node 为 staging `runtime/node.exe`，Windows 清理时发生瞬时文件锁；没有发现遗留 staging Node 进程，随后独立 test 和完整 foundation 都通过。它应记录为 Windows 清理竞态/flaky 基线，不能简单忽略或通过删除测试解决。

两个 skip 符合当前 Windows 环境：macOS `0600` Unix socket 测试，以及依赖原生 macOS 工具链的 ICNS 测试。它们必须继续由 macOS CI 运行。

### 3.3 当前依赖安全风险

`npm audit` 报告：

- `vite@6.1.0`：high，包含 Windows/path traversal/任意文件读取类开发服务器公告；审计给出的修复版本为 `6.4.3`；
- `esbuild`（Vite 的间接依赖）：moderate；
- `sharp@0.34.5`：high，继承 libvips 2026 年多个 CVE；审计给出的修复为 `0.35.3`，属于 semver-major 升级。

Vite 主要影响开发服务器，但不能因此保留已知 high；Sharp 会处理用户上传图片，是市场上线前的直接阻断项。升级必须在后续独立提交中完成 Windows/macOS 图片、Theme Studio 和 release acceptance 回归，本阶段不使用 `--force` 自动改锁文件。

### 3.4 额外基线发现

- `npm run build` 不生成 Theme Studio 生产 HTML；CI 另跑 `studio:build`，后续验收不能只报 root build。
- `studio:build` 警告 `styles.css` 中硬编码的 `mountain-mist@1.2.2` preview URL无法在构建期解析；当前内置版本为 `1.3.0`，该 sidebar 装饰请求可能 404，应改为数据驱动并加测试。
- `loadThemeDirectory()` 未读取 Theme Schema v3 的独立 `profileAvatar` 和 `suggestionIcons` 文件；当前内置主题复用 background，掩盖了该问题。
- ZIP 有 32 MiB 压缩/展开上限，但没有 entry-count 和 manifest/theme JSON 独立上限，并会把 archive 与全部展开文件驻留内存。
- 图片/WOFF2 只检查 magic bytes；面向公共不可信上传时还需完整解码/结构验证。
- `isAllowedCodexUrl()` 对任意 `app:` target 过宽。
- Adapter 为定位账户/avatar 会本地读取按钮 `textContent`；虽不持久化/联网，仍与 JinmoSkin 的严格隐私边界冲突。
- ShadowRoot 多 host 应用在中途异常时存在已采用 stylesheet 未登记、难以彻底清理的窗口。
- README 把 Windows `v0.1.0` 称为 stable，但 Runtime 文档同时说明没有真实 `runtime:acceptance` 证据且后文仍称 Alpha。仓库只有 compatibility probe evidence，三类证据口径需要统一。
- 现有视觉素材的商业权利不足，详见 `JINMOSKIN_ASSET_AUDIT.md`。

## 4. 仓库结构和可复用模块

```text
apps/theme-studio/              React/Vite Theme Studio
packages/theme-schema/          Theme Schema v3、迁移、视觉模型
packages/theme-core/            validate/catalog/archive/storage/CLI
packages/cdp-adapter/           固定 Codex surface、编译、apply/verify/remove
packages/theme-studio-core/     Studio contract、validation、error code
runtime/windows/                Controller、identity、CDP、recovery、平台 provider
runtime/theme-studio-service/   本地 loopback API、workspace、Runtime bridge
themes/builtin/                 四主题及来源记录
scripts/release/                staging、portable、Inno、DMG、acceptance
.github/workflows/release.yml   Windows/macOS 分平台构建门
tests/                           393 个测试（当前 Windows 391 pass / 2 skip）
docs/                            用户、Runtime、格式和发布文档
```

### 可直接复用

- strict Theme Schema、v1/v2 读取迁移和安全 visual model；
- `.ocskin` manifest/hash/path/大小校验与稳定错误码；
- ThemeStore 不可变精确版本语义；
- Theme Studio 编辑、隔离预览、草稿、版本、导入导出；
- 本地 loopback Host、一次性 token、Cookie、Host/Origin/CSP；
- 官方 Codex 身份、受管理进程、loopback CDP、固定 surface Adapter；
- apply 后 verify、switch rollback、pause/resume/restore 和 crash recovery；
- Release manifest、依赖裁剪、Node 下载校验、portable/installer acceptance；
- 原子数据目录迁移模式；
- 固定版本/tag/多平台 CI 门。

### 不应直接复用到市场服务端

- Desktop `ThemeStore` 作为市场数据库；
- Desktop Runtime/CDP/Windows provider；
- Theme Studio 本地认证协议作为互联网管理员认证；
- 当前只检查 magic bytes 的上传准入；
- 当前内置主题的权利声明作为自动发布许可。

## 5. 高风险改造模块

| 模块 | 风险 | 原则 |
|---|---|---|
| `packages/theme-core` | 格式兼容与公共上传信任根 | 先补恶意输入测试；只收紧，不另写 parser |
| `packages/cdp-adapter` | DOM 变更、敏感文本读取、残留 style | fail closed；固定契约；故障注入；不允许用户 selector |
| `runtime/windows/src/controller` | 进程身份、状态、回滚 | 状态机提交点和恢复语义不可简化 |
| `runtime/windows/src/paths.ts` | 多代数据迁移/数据丢失 | 新目录优先、不合并、不覆盖、可回滚 |
| Inno `AppId` | 保留意味着覆盖旧产品，更换意味着并行安装 | 结合产品升级策略显式决定 |
| `scripts/release` / workflow | staging、文件名、manifest、globs、测试高度耦合 | 选择性改用户可见身份，保持内部兼容 ID |
| 四个内置主题 | 固定 catalog/Runtime/release contract，但权利未清 | 不得仅删图；以新合规 fixture 同步替换完整链 |
| SQLite migration/object store | DB 与文件跨边界一致性 | 先 durable object、短事务、软删、在线备份/恢复演练 |
| Sharp/ZIP upload | 1 GB 环境 OOM/CPU、已知 high CVE | 单并发、像素/entry 上限、隔离 worker、升级依赖 |

## 6. 分阶段实施计划

以下阶段均应在从 `main` 新建的聚焦分支完成，不改写主分支历史；每个提交只覆盖一个可回滚主题。本文只给建议，不代表已自动提交。

### 阶段 0：克隆、基线和审计（本阶段）

范围：

- 原位克隆、工具链/依赖/测试；
- 完整架构、素材、发布与安全审计；
- 仅新增三份 `docs/JINMOSKIN_*.md`。

目录：`docs/`。

验收：

```powershell
npm ci
npm run verify:foundation
npm run studio:build
git diff --check
git status
```

提交建议：`docs: add JinmoSkin baseline architecture and asset audits`

回滚：只删除本次新增的三份文档；不触碰源码、锁文件或 Git 历史。

### 阶段 1：Foundation 安全与商业准入门

这是进入产品功能前的强制阶段。

工作：

- 修复 directory v3 image slots 并增加独立 avatar/card fixture；
- 增加 ZIP entry/JSON/路径长度限制和攻击测试；
- 加入完整图片/preview 解码、像素上限和 WOFF2 策略；
- 升级 Vite/esbuild 和 Sharp/libvips，关闭 high audit；
- 收紧 canonical Codex target/未知版本策略；
- 去除账户/用户文本读取；
- 修复 ShadowRoot 事务清理并增加第二次 attach 故障测试；
- 处理 stale `mountain-mist@1.2.2` URL；
- 建立第三方 notices/SBOM；
- 确定新 Logo、首发主题、截图的权利路径，现有高风险素材进入排除清单。

目录：

- `packages/theme-core/`
- `packages/theme-schema/`（只有必要的兼容测试，不改格式）
- `packages/cdp-adapter/`
- `apps/theme-studio/`
- `tests/`
- `package.json`、`package-lock.json`
- 新的合规 notices/素材登记文件

验收：

```powershell
npm ci
npm run test -- tests/directory.test.ts tests/archive.test.ts tests/assets.test.ts tests/runtime-adapter.test.ts tests/runtime-cdp-client.test.ts
npm run verify:foundation
npm run studio:build
npm audit --audit-level=high
```

另需 Windows 真实 compatibility/visual gate；macOS 相关变更由原生 CI 验证，但第一版不作商业发布声明。

提交建议拆分：

- `fix(theme-core): validate all schema v3 assets and hostile archives`
- `fix(runtime): tighten target identity and transactional cleanup`
- `fix(runtime): remove account text inspection`
- `chore(deps): update image and development toolchains`
- `docs(legal): add third-party notices and asset provenance policy`

回滚：每项独立 revert；绝不回退到放宽校验的实现。依赖升级若回滚，市场上传功能保持禁用而不是继续使用已知高危版本。

### 阶段 2：`packages/market-core`

工作：

- SQLite migration runner、prepared repositories 和 transaction helpers；
- 主题/version/rights review/管理员 session/audit/download aggregate 模型；
- immutable object store、staging、trash、reconcile/cleanup；
- `theme-core` adapter 和市场额外 policy；
- 下载计数原子事务；
- 临时 SQLite/文件系统的单元与故障恢复测试。

目录：

- `packages/market-core/`
- `tests/market-core*.test.ts` 或该 workspace 自有 tests
- 根 workspace/project references/lockfile

验收（新增 workspace 后）：

```powershell
npm run test -w @open-chatgpt-skin/market-core
npm run typecheck
npm run build
npm run verify:foundation
```

还需 migration up、重复 migration、未知新 schema、DB busy、对象缺失、staging crash、backup/restore 测试。

提交建议：

- `feat(market-core): add transactional catalog storage`
- `feat(market-core): validate and stage immutable ocskin objects`
- `test(market-core): cover migrations and crash recovery`

回滚：关闭 market feature；恢复 migration 前 online backup；已写 object 保持不可变并由 reconciler 清理无引用项，不直接递归删除数据根。

### 阶段 3：`apps/market-api` 和管理员流程

工作：

- Fastify server、`127.0.0.1:3000`、public/admin v1 routes；
- server-side admin session、CSRF、Origin、rate limit；
- 单上传、单并发验证、稳定错误码；
- publish/unlist/soft-delete 和审计日志；
- `X-Accel-Redirect` 下载响应、health/readiness；
- 不含敏感值的结构化日志。

目录：

- `apps/market-api/`
- `packages/market-core/`
- API integration/security tests
- workspace/project references/lockfile

验收：

```powershell
npm run test -w @open-chatgpt-skin/market-api
npm run test -w @open-chatgpt-skin/market-core
npm run typecheck
npm run build
npm run verify:foundation
```

集成测试必须覆盖未认证、过期 session、CSRF/Origin、超限/损坏/Zip Slip/哈希错误、同版本冲突、未审核发布、下架后 404、计数并发和 Node 不缓冲下载。

提交建议：

- `feat(market-api): add public catalog and counted downloads`
- `feat(market-api): add secured admin publishing workflow`

回滚：Nginx 暂停 `/api/admin/uploads`/发布入口；已发布主题可一键 unlist；恢复上一 API artifact 和兼容数据库，绝不自动降级 schema。

### 阶段 4：`apps/market-web`

工作：

- JinmoSkin 品牌首页、主题列表/详情/preview/download；
- 管理员登录、上传结果、rights review、发布/下架/删除 UI；
- 响应式与无障碍；
- 首方静态资源、CSP、免责声明、隐私/许可证页；
- 不渲染主题 HTML/CSS，不加载主题远程资源。

目录：

- `apps/market-web/`
- 合规的新 `assets/`
- web tests、workspace/project references/lockfile

验收：

```powershell
npm run test -w @open-chatgpt-skin/market-web
npm run build -w @open-chatgpt-skin/market-web
npm run typecheck
npm run verify:foundation
```

另做键盘/屏幕阅读器、窄屏、空状态、API 失败、CSP、XSS 文本、错误 MIME 和 404 视觉验收。

提交建议：

- `feat(market-web): add public JinmoSkin catalog`
- `feat(market-web): add admin publishing console`
- `docs(web): add privacy disclaimer and licenses`

回滚：原子切换 Nginx 静态 `current` symlink 到上一构建；API 可保持向后兼容。

### 阶段 5：选择性桌面品牌和 Windows 发行身份

在市场 MVP 和新素材权利完成后再做，禁止全仓替换。

工作：

- 用户可见 JinmoSkin 名称、副标题、网站、免责声明；
- 新 Logo、安装器/开始菜单/launcher/artifact 的明确命名；
- 决定新 Inno `AppId` 与升级/并行安装策略；
- 新 `%LOCALAPPDATA%\JinmoSkin` 数据根和多代原子迁移；
- 保留 `@open-chatgpt-skin/*`、`.ocskin`、marker、稳定错误码和必要兼容 env/pipe；
- 更新 release generators、payload manifest、Acceptance 和 Windows CI；
- 第一版发布矩阵不宣称 macOS 商业正式版。

目录：

- `apps/theme-studio/`
- `runtime/theme-studio-service/`
- `runtime/windows/src/paths.ts` 及控制通道兼容层
- `scripts/release/`
- `.github/workflows/`
- README/docs/tests
- 经权利审核的新视觉素材

验收：

```powershell
npm run verify:foundation
npm run studio:build
npm run release:version
```

CI 还必须完成 Windows x64 staging、portable archive、Setup 首装/覆盖/卸载、旧数据迁移、默认保留数据、显式删除数据和 checksums。真实 Codex compatibility probe 与视觉验收必须单独记录，不能用 payload acceptance 代替。

提交建议拆分：

- `feat(brand): add JinmoSkin user-facing identity`
- `feat(storage): migrate desktop data to JinmoSkin safely`
- `build(windows): produce JinmoSkin portable and setup artifacts`
- `test(release): verify upgrade uninstall and data retention`

回滚：保留上一安装包和数据备份；迁移采用一次性原子 rename，新目录存在时绝不回写/合并旧目录。安装产品身份决策一旦发布不能随意来回更换。

### 阶段 6：Google Cloud Linux 部署

工作：

- 创建非登录 `jinmoskin` 用户、受限目录和 secret provisioning；
- 部署预构建 web/API artifact，不在 1 GB 主机执行 Vite build；
- Nginx TLS/static/API/internal download；
- systemd sandbox、内存上限、单 worker；
- SQLite WAL、backup、checkpoint、restore；
- 日志轮换、磁盘/RSS/OOM/health 告警；
- 原子版本目录/symlink 部署和回滚 runbook。

目录（未来仓库）：

- `deploy/nginx/`
- `deploy/systemd/`
- `deploy/scripts/`（非破坏、显式路径）
- 运维文档

验收（测试服务器）：

```bash
nginx -t
systemd-analyze verify jinmoskin-market.service
curl --fail https://codexskin.jinmotech.com/api/v1/health/live
curl --fail https://codexskin.jinmotech.com/api/v1/health/ready
sqlite3 /var/lib/jinmoskin/db/market.sqlite3 'PRAGMA integrity_check;'
```

还需上传 OOM/超时、并发下载、DB busy、磁盘满、服务重启、备份恢复、证书续期和上一版本回切演练。

提交建议：`ops: add hardened nginx systemd and rollback runbooks`

回滚：切回上一 artifact symlink；数据库只从升级前在线备份恢复；对象目录不可变，避免与代码一起回滚删除。

### 阶段 7：桌面市场下载和安装（后续）

工作：

- `theme-studio-service` 固定域名 market client；
- catalog ETag/cache、preview 本地代理；
- 有上限的临时下载、API SHA-256、`unpackTheme()` 二次验证；
- `ThemeStore.install()` 后由用户显式 apply；
- UI 只访问本地 `/api`，不放宽到任意远程 CSP；
- 无遥测，不上传 Runtime/账号/项目/聊天数据。

目录：

- `runtime/theme-studio-service/src/market/`
- `packages/theme-studio-core` 新的本地 market contract
- `apps/theme-studio` 市场页面
- `packages/theme-core`（只复用/加固，不改格式）
- tests

验收：

- 固定 fake HTTPS market 的离线集成测试；
- 截断、超限、错误 hash、错误 id/version、损坏 archive、断点残留、同版本冲突；
- 安装不启动 Controller；用户应用后运行现有完整 apply/verify/rollback；
- 恶意主题不能改变市场域名、CDP endpoint 或本地路径。

提交建议：

- `feat(studio): browse the fixed JinmoSkin market endpoint`
- `feat(desktop): verify and install downloaded ocskin archives`

回滚：关闭 market capability，不影响本地 Theme Studio/Runtime；已安装主题仍是标准 `.ocskin` 精确版本，可由现有 ThemeStore 管理。

## 7. Git 和发布纪律

- 不在 `main` 直接堆叠跨领域改动；从当前固定 commit 建立聚焦分支。
- 不使用 rebase/force push 改写已发布历史。
- 先测试后实现，每个安全不变量配一个能在弱化时失败的测试。
- 一个提交只做一个可独立 revert 的主题；依赖锁文件只随相应依赖提交。
- 不把品牌替换、数据迁移、installer identity、主题素材和市场功能放进同一个提交。
- Release 由显式 tag/CI gate 构建；不手工拼包，不由开发任务自动 push、建 tag 或创建 PR。
- 本次审计没有自动 commit、push 或 Pull Request。

## 8. 风险与回滚总表

| 风险 | 进入条件 | 回滚 |
|---|---|---|
| `.ocskin` 兼容破坏 | golden v1/v2/v3 package、pack/unpack/hash tests | revert 实现，保留 schema 读取兼容；不得分叉格式 |
| 公共恶意上传 | P1 archive/media/rights 门、单并发、OOM 演练 | 关闭上传/发布，已发布一键 unlist |
| CDP/DOM 更新 | canonical target、package-version gate、fixture、真实 probe | fail closed 到官方外观，不加任意 selector/CSS |
| 数据根更名 | 多代优先级、原子迁移、冲突/符号链接/断电 tests | 新目录权威；从备份人工恢复，不自动合并 |
| Installer AppId | 发布前确定覆盖升级或并行安装 | 不在已发布后反复更换；保留旧卸载/迁移路径 |
| SQLite migration | checksum、backup/restore、forward-only | 停服并恢复升级前在线 backup + 匹配 artifact |
| DB/对象不一致 | durable object → transaction、startup reconciler | unlist、重建索引、从 immutable object/backup 恢复 |
| 1 GB OOM | 单上传 worker、内存/像素/entry/timeout、压测 | systemd 隔离重启；临时禁上传，公共下载仍由 Nginx |
| 视觉素材侵权 | 书面权利证据和人工 review | 下架、删除 preview、保留审计；以新素材替换 |
| 品牌误替换内部协议 | 品牌分类表和 targeted tests | revert 用户可见层，不迁动 package/marker/MIME |

## 9. 进入下一阶段的判断

当前代码基线最终通过了全部适用的 Windows 自动验证，架构具有可复用价值；但审计发现了依赖 high、公共上传加固、账户文本读取、canonical target、ShadowRoot 清理和素材权利等真实门槛。

因此结论是：

- **可以进入阶段 1（Foundation 安全与商业准入门）**；
- **暂不可以直接进入公开上传、生产市场上线或 JinmoSkin 商业发行**；
- 阶段 1 的 P1 安全项、high 依赖和素材权利策略关闭后，才能进入市场功能实现。
