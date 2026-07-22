# JinmoSkin Theme Market 安全基线

状态：管理员制 Theme Market MVP，可部署验证但暂不公开上线。本文是工程安全基线，不是法律意见，也不代表已经配置真实域名、Cloudflare、证书或生产 secret。

## 1. 信任边界

```text
公众/管理员浏览器
        │ HTTPS，同域 /api
        ▼
Nginx（静态 dist、34m 入口、security headers）
        │ loopback 127.0.0.1:3000
        ▼
Fastify API（认证、CSRF、schema、rate limit、错误收敛）
        │
        ├─ market-core ─ node:sqlite ─ /var/lib/jinmoskin/data
        └─ theme-core + Sharp ──────── /var/lib/jinmoskin/storage

已发布下载：API 记数并授权 → X-Accel-Redirect
             → Nginx internal alias → .ocskin
```

核心假设：

- TLS 在 Nginx/origin 终止；API 只监听 IPv4 loopback，不能被公网绕过。
- Nginx 覆盖 proxy headers 后，API 只信任直接 loopback proxy（`JINMOSKIN_TRUST_PROXY=127.0.0.1`），不使用无边界的 `true`。
- release/config 由 root 管理且只读；API 是非 root，只能写 `/var/lib/jinmoskin`。
- Nginx 只凭共享组读取 final object tree，不能读取 DB、staging、trash、secret file 或 source。
- 市场 API 不导入 Desktop Runtime/CDP，不读取 Codex 账号、Token、聊天、项目、PID 或本地桌面数据。
- 主题中的 source/homepage 只是惰性元数据；验证过程不发起网络请求。

## 2. 主要威胁

需要 fail closed 的场景包括：

- 未认证上传、密码猜测、session 窃取、CSRF、伪造 Origin/proxy header；
- ZIP 路径穿越、entry flood、压缩炸弹、错误 manifest/hash、未知文件、symlink、媒体伪装和解码资源耗尽；
- 未经权利审核发布、blocked 素材换路径、draft/withdrawn 主题被公共 API 或直链访问；
- slug/文件名/数据库相对路径被当作任意磁盘路径，或 SQL/HTML 注入；
- 日志、health、错误响应、备份或环境文件泄露 secret/绝对路径/rights evidence；
- SQLite migration 篡改、活动 WAL 的错误复制、DB/对象跨边界不一致；
- 1 GB 主机被图片 native memory、并发上传、Node buffer、日志或磁盘满拖垮。

安全失败的默认动作是拒绝上传/发布/下载、保留审计和已知良好对象，而不是放宽 parser、大小、路径、权利或认证限制。

## 3. Node 与依赖基线

市场总最低版本为 **Node.js 22.18.0**，因为 `market-core` 直接使用内置 `node:sqlite`。没有第三方 SQLite npm driver，也没有 ORM 自动建表。生产应使用满足下限、仍获安全维护并通过 Node 22/24 门禁的最新 LTS 安全补丁版本；`22.18.0` 仅是 engine floor。

每个 artifact 必须从 lockfile 重建并通过：

```text
npm ci
npm run verify:foundation
npm run verify:commercial-assets
npm run market:test
npm run market:build
npm run market:verify
npm audit
```

还需从最终 Linux payload 生成 SBOM/许可证清单，覆盖 Node、Sharp/libvips、可选 native 包和浏览器 bundle。`npm audit 0` 不是未知漏洞保证；Node、Fastify、Sharp、Nginx 和 OS security updates 需要持续维护。

## 4. 管理员认证与 session

第一版只有一个由环境变量配置的管理员密码，不建公开用户表、不提供注册/找回密码。规则：

- `npm run market:hash-password` 离线生成带参数 scrypt hash；明文密码不进入环境、数据库、命令参数或日志。
- 当前 scrypt 使用独立随机 salt、`N=32768,r=8,p=1` 和常量时间比较；密码最少 12 字符。
- `JINMOSKIN_SESSION_SECRET` 至少 32 随机字节，与密码 hash 分开生成和轮换。
- 登录成功生成 32-byte 高熵随机 token；数据库只保存带上下文 HMAC/hash，不保存原始 session 或 CSRF token。
- Cookie 在生产必须是 `HttpOnly; Secure; SameSite=Strict; Path=/`，有明确 expiry；不使用 localStorage JWT。
- 管理写请求同时要求有效 server-side session、精确可信 Origin 和 `X-CSRF-Token`；凭据不能出现在 query string。
- 登录有速率限制和统一失败信息，不能区分“接近正确”的密码；并发 scrypt 也必须受限以保护 1 GB 主机。
- logout 删除数据库 session；过期 session 定期清理。凭据事件时轮换 hash/secret并撤销全部 session。

EnvironmentFile 必须 root-owned `0600`，不进入 artifact/Git/backup manifest。systemd 可以在降权前读取它；不要用 debug dump、进程环境查看命令或支持包收集其值。

## 5. 请求与浏览器边界

- CORS 默认关闭；前端只调用同域 `/api`。
- Nginx 总入口为 `34m`，只覆盖 32 MiB archive 加少量 multipart overhead；Fastify multipart/file/body 与 market-core 仍各自限额。
- 所有 JSON/body/path/query 使用 strict schema，拒绝未知字段；ID/slug 经验证和参数绑定，不拼 SQL或文件路径。
- 生产错误统一为稳定 code/message/request ID，不返回 stack、SQL、绝对路径、环境或内部 exception。
- health 只返回 status/version/database/storage 摘要。
- API 忽略客户端 request-ID header，并为每个请求生成 UUID；响应和结构化日志使用同一个值。
- 管理页不得被第三方 iframe；用户/主题文本按纯文本渲染，不使用 `dangerouslySetInnerHTML`，不执行上传包内容。

Nginx 至少设置：

```text
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
X-Frame-Options: DENY
Content-Security-Policy（含 frame-ancestors 'none'，不含 unsafe-eval）
Permissions-Policy
Strict-Transport-Security（仅已验证 HTTPS）
```

Nginx 必须用 `$remote_addr` 覆盖客户端 `X-Forwarded-For`，不能用 `$proxy_add_x_forwarded_for` 保留用户输入；否则 Fastify 的登录、preview 和 download rate-limit IP key 可被伪造。API 对下载授权设为每 IP 每分钟 60 次，避免每次授权产生的持久 SQLite 计数写被滥用；Nginx 示例另有 API 突发限制和下载并发门。公开上线仍应在受信代理/CDN 做全站容量与滥用防护。若 Cloudflare 后续启用，应使用严格 origin TLS，并只有在 Nginx `set_real_ip_from` 精确使用官方当前代理网段时才接受 `CF-Connecting-IP` 来重写 `$remote_addr`。API 仍只信任 loopback Nginx；本阶段不写死会过期的网段，也不修改 Cloudflare。

## 6. 不可信 `.ocskin` 上传

上传按以下顺序处理：

1. 管理员 session、Origin、CSRF、速率与大小门；
2. 随机 `0700` staging 目录、`0600` 文件，流式计算 archive SHA-256；不使用客户端文件名作路径；
3. `theme-core` 执行现有唯一 ZIP/manifest/schema/parser：32 MiB 压缩与展开上限、64 entries、路径/重复/类型/大小、manifest/hash、theme ID/version 和声明素材；
4. 市场门要求 non-local theme、`preview.webp`、license/attribution、HTTPS source（若有），并拒绝首版自定义字体；
5. 所有图片/preview 用 Sharp 完整单帧解码，像素不超过 25,000,000；Sharp concurrency 1、cache 受限；
6. 对照 `config/commercial-assets.json` 扫描规范化归档的全部 entry（包括 theme/manifest），拒绝 blocked、upstream-fixture、development-demo 的已知内容 hash；
7. 检查 `theme_id + version`、archive hash 和对象路径冲突；市场 version 路径段最多 64 bytes，每个主题最多保留 32 个版本，使路径和 delete recovery intent 始终有界；
8. 先持久化 `file_operations` 意图，再把已 fsync 的 archive/preview 原子移动到服务端生成的 hash 路径，并在 Linux fsync rename 两侧目录；短数据库事务建立 `draft` + `pending`、审计并清除意图；
9. 任一步失败都回滚已移动对象并清理 staging；若进程在文件/DB 边界被强杀，下一次启动会先重放持久意图，再清理 staging，不留下半记录或孤儿公开文件。

上传验证与存储 mutation 在当前单 API 进程内串行化，但 Sharp/native memory 不完全受 V8 heap 限制。这是 1 GB 部署的剩余风险：公开上线前必须在目标 Linux 规格上做恶意像素、超时、强杀、掉电/目录 fsync、OOM 和公共请求延迟演练；压力异常时先关闭管理员上传。首版不支持多 API 实例或 cluster。

主题不得包含 JavaScript、HTML、任意 CSS、可执行文件、远程素材 URL或用户 DOM selector。市场校验不能复制/分叉 `.ocskin` parser，也不能为兼容而放宽 theme-core。

## 7. 权利审核与发布门

`.ocskin` 的 `licenseId`、attribution 和自洽 hash 只是声明，不是权利证明。上传默认 `draft` / `pending`。发布前机器再次强制：

- archive/preview 存在，size/hash 与 DB 一致；
- archive 重新经 theme-core 和市场政策完整校验；
- license、attribution 非空；rights status 为 `verified` 且证据非空；
- ID/version 唯一，没有 blocked 内容、远程资源、未知文件或首版字体；
- 状态变更与 audit 在事务中完成。

`pending`/`rejected` 不能发布。已发布主题只能 withdraw，不能物理删除；withdraw 后所有公共列表/详情/preview/download 均不可见，但 archive 与 audit 保留。只有从未发布的 draft 才允许删除，文件先移到受控 trash，DB失败时移回。

## 8. SQLite 安全

`MarketDatabase` 在连接时启用：

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = FULL;
PRAGMA trusted_schema = OFF;
```

Node `DatabaseSync` 禁止加载 extension、禁用 double-quoted string literals，并只使用 prepared statements/短同步事务。migration 有有序 version、name 和 SHA-256 checksum；未知新 migration 或历史内容变化会拒绝启动。第二个 migration 增加 `file_operations`，作为 upload/delete 跨文件系统与数据库事务边界的持久恢复日志；它不是普通审计表，禁止手工编辑或清空。

DB 目录为 `0700`，主 DB 由 core 显式维持 `0600`；WAL/SHM 只能留在该不可遍历目录并受 unit 的 `UMask=0027` 约束。Nginx shared group不能穿过 data 目录。在线备份必须使用 SQLite backup API；完整恢复点还要配对 themes/previews。备份 root-only、加密、带 hash、异机保存并定期真实恢复。不要在 live DB 上复制单文件、删除 WAL或执行未经设计的 down migration。

下载只保存 UTC 日聚合的**授权尝试**计数，不保存逐次 IP、Cookie、User-Agent 或个人身份；X-Accel 实际传输完成与否不回写 SQLite。审计 metadata 有敏感 key 拦截和 4 KiB 上限，不得放入完整 rights evidence、文件内容或 secret。

## 9. 文件系统与 X-Accel

- `/var/lib/jinmoskin/storage`、themes/previews 和最终对象父目录：`jinmoskin:jinmoskin-download`、setgid `2750`。
- final archive/preview：`0640`；staging/trash：`0700`。
- Nginx worker 加入 `jinmoskin-download` 只读组；systemd API 以 `User=jinmoskin, Group=jinmoskin-download, UMask=0027` 运行。
- `/var/lib/jinmoskin/data` 为 `0700`，DB 为 `0600`；即使 group 名相同也无 group access。
- Nginx `/_protected/themes/` 使用 `internal` + 精确 alias。公众不能直接浏览或猜路径，API 只为当前 published 版本返回 X-Accel URI。
- download 响应使用固定 `.ocskin` MIME、安全生成的 Content-Disposition、已知 Content-Length；不返回绝对磁盘路径。

共享组意味着 Nginx 进程被攻陷后可读取 final object tree，虽然不能读 DB/secret。首版以 internal authorization 和最小 OS group 缓解；更高隔离需求应把 published objects 分离到独立只读树，而不是扩大 Nginx 权限。

## 10. systemd 与主机加固

示例 unit 使用非 root、`ProtectSystem=strict`、`ProtectHome`、`PrivateTmp`、`PrivateDevices`、`NoNewPrivileges`、空 capability bounding set，并仅 `ReadWritePaths=/var/lib/jinmoskin`。release 和 config 不能被 API 修改。

资源起点：

- V8 heap 384 MiB；
- `MemoryHigh=560M`、`MemoryMax=700M`；
- `VIPS_CONCURRENCY=1`、`UV_THREADPOOL_SIZE=2`；
- `TasksMax=128`、`LimitNOFILE=4096`；
- 单 API 进程，不使用 cluster。

没有启用 `MemoryDenyWriteExecute`，因为 V8 JIT 需要可执行内存；不能为了表面 hardening 加入会导致 Node 启动/运行失败的选项。网络层还应由主机防火墙限制只有 Nginx 对外暴露 80/443，3000 不监听外网。服务不应具备主题验证所需之外的出站访问。

MemoryMax 是最后保护而非容量规划。必须监控 RSS/cgroup memory、OOM、event-loop lag、SQLite busy、磁盘/inode、WAL、staging/trash、日志和 backup 总量。

## 11. 日志与隐私

允许：request ID、规范 route、HTTP status、耗时、动作类型、内部 theme ID、无敏感的稳定错误码。

禁止：

- 管理员密码或 hash；
- Cookie、session/CSRF token；
- 环境变量/secret；
- 完整上传文件或解压内容；
- 绝对数据库/storage 路径、SQL/stack；
- 完整 rights evidence；
- 长期明文 IP 或下载用户画像。

Nginx 若为滥用防护短期处理 IP，必须定义目的、访问控制和最短保留期。日志导出前再次脱敏；request ID 不是身份标识。

## 12. 事件响应

- 可疑主题：走管理员 withdraw，验证公共 API/下载均 404，保留 archive/audit，不直接删文件。
- 凭据泄露：阻断 admin、轮换 password hash + session secret、清空 `admin_sessions`、重启并验证旧 Cookie 失效。
- 对象缺失/hash 异常：fail closed 停止该下载/发布，从配对 recovery set 恢复，不修改 DB hash 迁就文件。
- DB corruption/migration 失败：停 API，保留事故副本，从已验证 online backup + storage set 恢复匹配 artifact。
- OOM/CPU：关闭 admin upload，保持 Nginx 静态和 internal download，收集无敏感日志/cgroup 指标后在 staging 重放。
- Nginx/API compromise：隔离主机、撤销 secret/session、保留磁盘和 audit 证据、轮换证书/凭据并从干净 artifact/recovery set 重建。

## 13. 公开上线前检查表

- [ ] Node 是受支持、安全补丁版本且 `>=22.18.0`；精确 artifact/SBOM/notices 已审核。
- [ ] API 只监听 `127.0.0.1:3000`；防火墙不能直达；proxy trust 有明确边界。
- [ ] Secure/HttpOnly/SameSite=Strict、Origin、CSRF、login rate limit 和 session 撤销测试通过。
- [ ] Nginx 34m、SPA fallback、CSP/security headers、internal alias 和 direct 404 测试通过。
- [ ] Nginx 可读 final archive 但不可读 DB/staging/trash/EnvironmentFile；API 不可写 source/release/config。
- [ ] 恶意 ZIP、32 MiB、64 entries、25 MP、错误媒体、font、blocked hash 和 staging cleanup 测试通过。
- [ ] pending/rejected 不可发布；verified 再校验；withdraw 后完全不可见；已发布不可物理删除。
- [ ] health/error/log 不泄露 path、SQL、stack、secret 或个人数据。
- [ ] 1 vCPU / 1 GB 完成上传峰值、并发下载、DB busy、磁盘满、OOM/restart 演练。
- [ ] online DB backup、配对 storage backup、异机副本、完整 restore 和 migration rollback 均有近期成功记录。
- [ ] 没有普通用户上传、真实生产连接、真实 secret 提交或 Cloudflare 自动变更。

任何检查未完成都应维持“可部署验证、暂不公开上线”。

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
