# JinmoSkin Market Windows 本地端到端验收报告

- 验收日期：2026-07-23
- 分支：`feat/jinmoskin-local-e2e`
- 结论：**允许进入隔离 Linux staging 继续验证；不允许公开上线或连接生产环境。**

本次验收只使用 loopback、一次性本地凭据和 Git 忽略的隔离目录。没有连接 Google Cloud、修改 Cloudflare/DNS、使用生产域名或复用生产凭据。本文不记录管理员明文密码、Cookie、session/CSRF token、session secret、权利证据全文或绝对生产路径。

## 1. 环境与隔离边界

| 项目 | 实际值 |
|---|---|
| 操作系统 | Windows 11 专业版，64-bit，build 26200 |
| Node.js | `v24.14.0` |
| npm | `11.9.0` |
| SQLite CLI（仅备份/恢复） | `3.45.3` |
| API | `127.0.0.1:3000` |
| Web | `127.0.0.1:5173` |
| 数据库/storage | `.local/market-e2e/` 内的隔离目录 |
| Cookie | 本地 HTTP 明确 `Secure=false`；生产规则未改变 |
| proxy / download | `trust proxy=false`、`X-Accel-Redirect=false` |

隔离结构如下；`.local/`、`.env` 和 `.env.*` 均由 Git 忽略：

```text
.local/market-e2e/
  data/
  storage/
  logs/
  temp/
  restore/
```

管理员密码与 session secret 均由系统加密随机源临时生成。密码通过仓库现有 `npm run market:hash-password` 生成 scrypt hash；数据库只保存 session/CSRF 的 keyed hash。验收结束后明文、环境文件、数据库、storage、恢复集和日志全部删除。

## 2. 实际执行命令

主要联调命令：

```powershell
npm run market:hash-password
npm run market:migrate
npm run market:migrate
npm run market:dev
node packages/theme-core/dist/cli.js validate --dir themes/builtin/jinmo-midnight
node packages/theme-core/dist/cli.js pack --dir themes/builtin/jinmo-midnight --out <isolated-output>
node packages/theme-core/dist/cli.js unpack --file <isolated-archive> --out <isolated-output>
npm run market:smoke
```

最终门禁按任务要求执行：

```powershell
npm ci
npm run verify:foundation
npm run verify:commercial-assets
npm run typecheck
npm run test
npm run build
npm run studio:build
npm run market:test
npm run market:build
npm run market:verify
npm run market:smoke
npm audit
git diff --check
git status
git log --oneline -10
```

## 3. Migration、数据库和 health

- 首次 migration 成功；第二次执行成功且没有重复 schema，幂等通过。
- 应用连接实测：`journal_mode=wal`、`foreign_keys=1`、`synchronous=2 (FULL)`、`busy_timeout=5000`、`trusted_schema=0`。
- migration 为 `1:initial_market_schema`、`2:durable_file_operation_intents`。
- 业务表 `themes`、`theme_versions`、`downloads`、`admin_sessions`、`audit_log`、`file_operations` 均存在；初始 `file_operations=0`。
- `PRAGMA integrity_check` 返回 `ok`。
- `/api/health` 返回且仅返回 `status`、`version`、`database`、`storage` 摘要；数据库与 storage 均为 `ok`，没有绝对路径、SQL、环境或 secret。
- API 与 Web 只监听 `127.0.0.1`，Vite 同源 `/api` 代理正常，未发现端口冲突。

## 4. 管理员认证、安全边界与日志

真实 loopback HTTP 验证结果：

- 未登录访问管理员 API：`401`。
- 两个不同错误密码：同为统一的 `ADMIN_LOGIN_FAILED` 响应，不泄露“接近正确”信息。
- 正确登录成功；Cookie 具有 `HttpOnly`、`SameSite=Strict`、`Path=/`，本地配置下不含 `Secure`。
- session API 返回认证状态；前端只在内存保存 CSRF token。
- 缺少 CSRF 的写请求：`403 CSRF_INVALID`。
- 错误 Origin：`403 ORIGIN_INVALID`。
- 正常 Origin + session + CSRF 写请求成功。
- logout 后旧 session 立即 `401`；人为到期的真实 session 同样被拒绝且对应数据库行被删除。
- 登录第 6 次/分钟进入 `429` 限速；真实限速生效。
- `admin_sessions` 中只有 64 字节十六进制 session/CSRF hash，不含原 token。
- API 结构化日志检查只含 request ID、规范 route、status 和耗时等允许字段；未发现密码、Cookie、session、CSRF 或明文 secret。

## 5. Jinmo Midnight 1.0.0 归档

使用现有 theme-core CLI 完成目录校验、打包、归档解包和解包目录复验，没有手工创建 ZIP。

| 项目 | 结果 |
|---|---|
| 主题 | `jinmo-midnight@1.0.0` |
| archive SHA-256 | `17cce6ef87b8b140e21693873a408fb9a728bbbaeabe7762864db1842cd8d542` |
| archive 大小 | `314787` bytes |
| preview | `preview.webp` 存在并完整解码 |
| 归档条目 | `theme.json`、`manifest.json`、`preview.webp`、`assets/background.webp` |

生成归档通过 schema、manifest、逐文件 hash、媒体签名、完整 Sharp 解码和 archive 约束。背景完整解码为 `2400×1350×3`（9,720,000 bytes），preview 为 `1200×675×3`（2,430,000 bytes）。归档只包含商业 allowlist 中标记为 `jinmoskin-distributable` 的 JinmoSkin 原创主题字节；没有 blocked、upstream fixture、字体或远程资源。

## 6. 完整业务链路

### 上传与删除草稿

- 真实 HTTP multipart 上传返回 `201` 和 8 项结构化通过结果。
- 初始状态为 `draft` / `pending`。
- archive 与 preview 落入服务端生成的受控 final 路径；staging 为空，`file_operations=0`。
- `audit_log` 有 `theme.upload`；API 响应不暴露磁盘路径。
- 相同 `theme_id + version` 重复上传被 `409 THEME_VERSION_EXISTS` 拒绝。
- 从未发布的 draft 可物理删除；数据库、archive、preview、trash 和 durable intent 均清理。随后重新上传同一归档完成正式链路。

### 发布门与权利审核

以下发布尝试均真实失败：

- `pending` 直接发布；
- `verified` 但缺少 evidence；
- `rejected` 发布；
- final archive 临时缺失；
- final archive 同大小但 SHA-256 不匹配；
- 重复主题版本上传。

缺失和 hash 错误使用统一的 `PUBLISH_OBJECT_INVALID` 收敛。恢复原始对象后，完整原创 evidence 与 `verified` 状态写入成功，发布成功并产生 `published_at` 和审计记录。第二次 publish 返回相同 published 状态并记录明确 noop，幂等通过。

### 公开页面与下载

- 首页、主题列表和详情均显示 Jinmo Midnight；preview 可加载。
- 详情中的 version、schema、license、attribution、HTTPS source、archive hash/size 正确。
- 页面包含中英文 JinmoSkin 独立第三方免责声明。
- 公共响应不含内部 UUID、磁盘路径、完整 manifest 或权利 evidence。
- 下载 `Content-Type` 与安全 `Content-Disposition` 正确，无 `X-Accel-Redirect` 本地依赖。
- 两次真实下载的字节 SHA-256 均与上传归档完全一致；下载计数从 0 聚合到 2，数据库只保存 UTC 日聚合 count，不保存身份字段。
- fallback 使用 `createReadStream()`；生产仍要求 Nginx internal X-Accel。

### 下架与物理删除规则

- withdraw 成功；第二次 withdraw 返回 withdrawn 并记录 noop，幂等通过。
- 下架后公共列表为 0，详情、preview、download 均为 `404`。
- archive 仍保留，审计中存在两条 withdraw（执行 + noop）。
- 已经发布后再 withdraw 的主题物理删除返回 `409 THEME_DELETE_FORBIDDEN`。

## 7. SQLite 备份与恢复演练

先在 API 运行时使用文档推荐的 SQLite `.backup` 创建 online backup，`integrity_check=ok`，再停 API 制作配对 DB/storage recovery set。创建 recovery set 前确认：

- `file_operations=0`；
- staging/trash 为空；
- DB、archive、preview 都写入 SHA-256 manifest。

恢复目标使用新的隔离目录，没有覆盖原始联调数据库。恢复前基线与恢复后结果一致：

| 数据 | 备份前 | 恢复后启动前 |
|---|---:|---:|
| themes | 1 | 1 |
| theme_versions | 1 | 1 |
| audit_log | 8 | 8 |
| downloads | 3 | 3 |
| final objects | 2 | 2 |

恢复 DB `integrity_check=ok`，所有 recovery manifest hash 通过。恢复 API 只监听 `127.0.0.1:3100`，health、公开列表、详情、preview 和下载均成功；恢复实例下载 SHA-256 与原归档一致，计数按预期从 3 增加到 4。原始联调数据库和 storage 未被覆盖。

## 8. Durable file transaction 与故障恢复

自动化故障演练全部使用临时 SQLite/storage：

- staging cleanup 失败后 fail closed，下一次 initialize 清理残留；
- upload intent 已写、archive/preview 已 rename、DB 事务尚未提交时，initialize 删除 final 孤儿并清 intent；
- preview rename/模拟 `ENOSPC` 失败时，已移动 archive 回滚，staging、final 和 `file_operations` 全空；
- upload DB 写入失败时 final 对象回滚；
- draft 已移入 trash、DB 行仍存在时，initialize 把对象恢复到 final；
- draft DB 删除已提交时，initialize 完成 trash 清理；
- 两个真实 SQLite 连接验证 25 ms busy timeout、`SQLITE_BUSY`、锁释放后可写、`integrity_check=ok` 和无 FK 错误；
- 恢复后没有重复版本、孤儿 archive/preview 或未完成 intent。

上传的“DB 提交后、intent 清理前”不是独立 crash 窗口：业务写入、审计和 upload intent 删除位于同一个 SQLite 事务，不能出现只提交前两者的持久状态。Windows 没有伪造目录 fsync、POSIX mode/setgid 或真实掉电/强杀通过；这些保留到 Linux staging。

## 9. 前端验收

在真实 Chrome + Vite 开发服务完成：

- 1440×900 桌面和 390×844 手机详情布局；没有水平溢出；
- 首页、列表、详情、preview、免责声明与下载信息；
- 键盘 Tab 顺序和 3 px 可见 focus outline；
- 登录表单 label、禁用状态、错误密码 alert 与正确登录；
- 管理列表、发布状态、8 项校验摘要、rights verified 状态、审计摘要；
- 已发布主题的 publish/delete 按钮禁用，下架按钮会触发原生 confirm；
- 应用资源均来自 loopback/Vite 或本地构建资产；浏览器扩展自身注入脚本不属于应用载荷；
- 自动边界验证确认无 `dangerouslySetInnerHTML`、无 local/session storage 认证、无远程字体/CDN/图片、无 `unsafe-eval`。

浏览器自动化仍有两个明确限制，均未伪报为通过：

1. Chrome 扩展未启用 “Allow access to file URLs”，因此真实 UI 文件选择被浏览器拒绝；同一归档的真实 HTTP 上传与服务端流程已通过。
2. 原生 withdraw confirm 阻塞了扩展控制通道；确认框存在已验证，下架动作改由真实管理员 API 完成。该阻塞也使本轮未能继续做真实浏览器 404、API 断开和过期 session 页面截图；对应 API 行为和自动前端测试均通过。

开发 Vite 不提供生产 CSP。`market:build` 与 `market:verify` 证明构建产物不依赖 `unsafe-eval` 或外部资源，但 Nginx CSP、SPA deep link、headers 和 internal location 仍必须在 Linux staging 实测。

## 10. Windows 资源参考

这些数字只反映本机 Windows，不能用于宣称 1 GB Linux 生产规格已通过：

| 指标 | 观测值 |
|---|---:|
| API 空闲 working set | 81–84 MiB |
| 成功业务链路进程 peak working set | 116.70 MiB |
| 独立上传完整校验观测 peak | 113.14 MiB |
| 上传校验瞬时 CPU（Windows 多核口径） | 约 190% |
| 成功 smoke 上传耗时 | 67.7 ms（单次样本） |
| 成功 smoke 下载耗时 | 8.1 ms（单次样本） |
| 恢复实例下载耗时 | 35 ms（单次样本） |
| published DB | 106,496 bytes |
| published WAL | 444,992 bytes |
| SHM | 32,768 bytes |
| final storage | 416,077 bytes |

图片 decode 峰值无法从整条上传 RSS 中单独归因，因为当前实现没有 Sharp 阶段 telemetry。实现确认 `sharp.concurrency(1)`、受限 cache、没有常驻图片 worker；本地 preview/download 使用 stream，生产下载使用 X-Accel。

## 11. 自动 smoke 与最终门禁

新增 `npm run market:smoke`。它使用 OS temp、动态 loopback 端口、内存随机凭据和正常 `createMarketApi` runtime，以真实 HTTP 完成 health、登录、Cookie、上传、权利审核、发布、公开详情、下载 SHA-256、下架和公共不可见，然后先停 API、再删除所有临时文件。它不依赖互联网、固定端口、正式 data/storage 或 Nginx，也不输出凭据/token。

最终结果：

- 根 Vitest：65 files passed、1 file skipped；512 tests passed、3 platform skips。
- Market Vitest：9 files passed；42 tests passed、1 Windows permission skip。
- `npm ci`、Foundation、commercial assets、typecheck、root build、Studio build、Market build/verify/smoke 全部通过。
- `npm audit`：0 vulnerabilities。
- smoke archive：`17cce6ef87b8b140e21693873a408fb9a728bbbaeabe7762864db1842cd8d542`，314787 bytes。
- smoke cleanup：complete；没有 `jinmoskin-market-smoke-*` 临时目录残留。

## 12. 未解决问题与 Linux staging 门禁

以下项目在 Windows 未完成或不能形成 Linux 结论：

- 自动创建隐藏 Console 后注入 Ctrl+C 的夹具会先终止控制器，无法可靠证明 npm/launcher/API/Vite 都接收 Ctrl+C；每次失败产生的进程树已明确判失败并由 PID 树完整清理。需要在真实交互式终端和 Linux systemd 的 SIGINT/SIGTERM 下复测。
- Linux 目录 fsync、rename 掉电语义、POSIX owner/mode/setgid、Nginx 共享组隔离。
- Nginx `internal` X-Accel、生产 CSP/security headers、SPA deep link 和直连 protected path 404。
- 1 vCPU / 1 GB 的恶意像素、并发下载、真实磁盘满、OOM/kill/restart、WAL/备份压力和延迟。
- systemd hardening、MemoryHigh/MemoryMax、目标 Linux sharp/libvips 原生依赖与 artifact import。
- Chrome 文件 URL 权限开启后的完整 UI 上传 loading/error，以及被原生 confirm 阻塞的剩余浏览器状态页复测。

因此可以把当前分支带入**隔离、无生产凭据、无生产域名、不可公开访问的 Linux staging**，专门关闭上述门禁；在这些门禁通过前，不得公开站点或管理员上传入口，也不得据此宣称 1 GB Linux 生产环境已通过。

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
