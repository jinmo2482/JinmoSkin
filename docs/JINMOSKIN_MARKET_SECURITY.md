# JinmoSkin Theme Market 安全基线

状态：管理员制 Theme Market MVP，当前新增的是**隔离 Linux staging**能力，不是正式生产上线。本文是工程安全基线，不是法律意见，也不代表已经连接服务器、配置真实域名/Cloudflare/证书/secret 或完成任何一次验收。

## 1. 两套配置、两个信任边界

仓库保留的正式域名/TLS 模板与本阶段 staging 模板必须清楚分开：

| 项目 | 隔离 Linux staging | 正式域名/TLS 模板 |
| --- | --- | --- |
| Nginx | `jinmoskin-market-staging.conf.example` | `jinmoskin-market.conf.example` |
| systemd | `jinmoskin-market-staging.service.example` | `jinmoskin-market.service.example` |
| 浏览器 Origin | `http://127.0.0.1:18080` | `https://codexskin.jinmotech.com` |
| Nginx listener | `127.0.0.1:8080` | 模板中的 80/443 + TLS |
| API listener | `127.0.0.1:3000` | `127.0.0.1:3000` |
| Cookie | staging 专用 opt-in 下 `Secure=false` | `Secure=true` |
| 访问入口 | 本机 SSH tunnel | 经独立授权的正式 HTTPS 入口 |

staging 链路：

```text
浏览器 http://127.0.0.1:18080
        │ localhost listener + SSH tunnel
        ▼
Linux Nginx 127.0.0.1:8080
        │ Host 保留浏览器 origin；XFF 覆盖为 $remote_addr
        ▼
Fastify API 127.0.0.1:3000
        │
        ├─ market-core ─ node:sqlite ─ /var/lib/jinmoskin/data
        └─ theme-core + Sharp ──────── /var/lib/jinmoskin/storage

published download：API 授权/记数 → X-Accel-Redirect
                    → Nginx internal alias → 当前 published .ocskin
```

核心假设：

- 3000 和 8080 只有 IPv4 loopback listener；不得有 `0.0.0.0`、`[::]` 或公网 80/443 staging listener。
- SSH tunnel 的本地端也只绑定 loopback。SSH 保护隧道传输段，不会把浏览器所见 HTTP origin 变成 HTTPS；同机恶意进程仍是剩余风险。
- API 只信任直接 loopback Nginx（`JINMOSKIN_TRUST_PROXY=127.0.0.1`）。Nginx 用 `$remote_addr` **覆盖**客户端 `X-Forwarded-For`，不能追加不可信值。
- release/runtime/config 由 root 管理且 API 只读；API 是非 root，只能写精确的 data/storage 子树。
- Nginx 只能凭共享组读取当前 published archive，不能读取 DB、preview、draft/withdrawn/旧 archive、staging、trash、recovery、环境文件或 source。
- 市场 API 不导入 Desktop Runtime/CDP，不读取 Codex 账号、Token、聊天、项目、PID 或本地桌面数据。
- 主题中的 source/homepage 只是惰性元数据；验证过程不发起网络请求。

隔离 staging 不得通过加 wildcard listener、配置域名、复用正式凭据或关闭安全检查来变成公开服务。正式模板只有在新的明确授权下才能使用。

## 2. `JINMOSKIN_LOOPBACK_STAGING` 是严格 opt-in

staging unit 同时设置：

```ini
Environment=NODE_ENV=production
Environment=JINMOSKIN_LOOPBACK_STAGING=true
```

配置解析器对这一组合实施额外约束：

- flag 只能在 `NODE_ENV=production` 中启用；
- public origin 必须精确匹配 `http://127.0.0.1:<1024-65535>`，当前模板为端口 `18080`；
- API host 必须为 `127.0.0.1`、API port 必须为 `3000`；
- trust proxy 必须精确为 `127.0.0.1`；
- secure cookies 必须为 `false`；
- X-Accel 必须为 `true`；
- DB、storage 和 commercial-assets 必须是 staging 固定绝对路径。

只设置其中一部分不能形成合法 staging 配置。特别是：

- 普通 production 模式下 `JINMOSKIN_SECURE_COOKIES=false` 会被拒绝；
- staging opt-in 下 `JINMOSKIN_SECURE_COOKIES=true` 也会被拒绝，因为浏览器 origin 是 HTTP，不能制造“看似 Secure、实际无法登录”的配置；
- 正式 HTTPS 模式必须移除 `JINMOSKIN_LOOPBACK_STAGING`，恢复 `Secure=true`，不能保留 staging 例外。

staging Cookie 仍必须是 `HttpOnly; SameSite=Strict; Path=/api/admin` 且有明确 expiry。缺少 `Secure` 是回环 HTTP 验收的受限例外，不是一般安全建议。Cookie 按 host 而不是端口隔离，因此同一台 Windows 上的其他 `127.0.0.1` HTTP 服务仍是剩余风险；验收应使用专用浏览器 profile、避免同时运行不受信本机服务，并在结束时 logout、清除该 origin 的站点数据和关闭 tunnel。CORS 仍默认关闭，管理写请求仍必须同时满足 server-side session、精确 Origin 和 CSRF token。

## 3. 主要威胁与 fail-closed 原则

需要 fail closed 的场景包括：

- 未认证上传、密码猜测、session 窃取、CSRF、伪造 Origin/Host/proxy header；
- tunnel 误绑公网、Nginx/API wildcard listener、正式与 staging 配置混用；
- ZIP 路径穿越、entry flood、压缩炸弹、错误 manifest/hash、未知文件、symlink、媒体伪装和解码资源耗尽；
- storage symlink/rename race、路径逃逸、目录 fsync 失败、错误 chmod 使 private archive 被 Nginx 读取；
- 未经权利审核发布、blocked 素材换路径、draft/withdrawn/旧版本被公共 API 或直链访问；
- release/archive/manifest 被替换，跨平台 native dependency 混入，或不受信 Node runtime 被 systemd 执行；
- SQLite migration 篡改、活动 WAL 错误复制、DB/object 备份不配对、恢复覆盖 live 数据；
- 日志、health、错误响应、backup 或环境文件泄露 secret/绝对路径/rights evidence；
- 1 GB 主机被 Sharp native memory、并发上传、Node buffer、日志、WAL、backup 或磁盘满拖垮；
- release rollback、restore、reboot 或测试清理误伤无关服务/数据。

安全失败的默认动作是拒绝上传/发布/下载或切换、保持服务停止、保留审计与已知良好对象，而不是放宽 parser、路径、权限、大小、权利、认证、manifest 或 listener 限制。

## 4. Linux release 与供应链边界

市场 engine floor 为 Node.js `22.18.0`，因为 `market-core` 直接使用内置 `node:sqlite`。staging runtime installer 代码当前 allowlist `22.23.1` 和 `24.18.0`，但本阶段部署固定使用已完成本地门禁的 `22.23.1 x64`，绝对路径为 `/opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node`。代码 allowlist 不等于本次变更授权；替换 runtime 版本必须重新完成供应链、本地与目标 Linux 门禁。不要覆盖主机其他项目的 Node。

`deploy/scripts/install-node-runtime.sh`：

- 只从 Node.js 官方 HTTPS 发布目录下载 archive 与 `SHASUMS256.txt`；
- 要求 checksum 文件中有唯一精确 archive 条目，并以 SHA-256 校验；
- 不使用 `curl | bash`，不执行来源不明的安装器；
- 安装到 `/opt/jinmoskin/runtime/node-v<version>-linux-<arch>`，root-owned 且不可由非 root 修改；
- systemd 必须使用该目录下 `bin/node` 的绝对路径。

`npm run market:release` 构建固定 `linux/x64/glibc` artifact。builder 在临时 lockfile install tree 中只安装 production + optional dependencies，显式请求 Linux x64 glibc，并要求相应 Sharp/libvips 包存在、排除其他平台 native 包。它运行 `verify:commercial-assets`，复制编译产物、migrations、web dist、许可证、staging 模板和必要脚本，同时排除 tests/fixtures/devDependencies/source maps/data/storage/secret/Git/SSH 材料与非规则文件。

外部交付物只能是：

```text
jinmoskin-market-linux-<version>.tar.gz
jinmoskin-market-linux-<version>.sha256
jinmoskin-market-linux-<version>.manifest.json
```

manifest 绑定 artifact 名称/大小/SHA-256、target、commit、Node、时间及每个 payload 文件的路径/大小/SHA-256。传输后必须再次验证 checksum；服务器 installer 还会拒绝路径穿越、重复 entry、link/device/socket/pipe、禁止路径、多余/缺失 payload 和 manifest 不一致。

安装目标 `/opt/jinmoskin/releases/<release-id>` 是不可变 release：root-owned，目录 `0555`、文件 `0444`，API 用户不可写。外置 manifest 最终成为 root `release-manifest.json`；每次升级使用新目录，不覆盖 current release。

artifact manifest、official Node checksum、依赖审计、SBOM/notices 和目标 Linux native import/health 是不同安全层，不能以其中一个替代其他层。三文件之外不得附带 `.env`、secret、数据库、storage、backup、日志或 SSH material。

## 5. 管理员认证、session 与 secret

第一版只有一个由环境变量配置的管理员密码，不建公开用户表、不提供注册/找回密码：

- `npm run market:hash-password` 通过受控 stdin 离线生成带参数 scrypt hash；明文密码不进入环境、数据库、命令参数、Git 或日志。
- scrypt 使用独立随机 salt、`N=32768,r=8,p=1` 和常量时间比较；密码最少 12 字符。
- `JINMOSKIN_SESSION_SECRET` 至少 32 个随机字节，与 password hash 分开生成和轮换；staging 不复用正式凭据。
- 登录生成 32-byte 高熵 token；数据库只保存带上下文 HMAC/hash，不保存原始 session/CSRF token。
- 凭据不得出现在 query string。登录有统一失败信息、IP rate limit 和受限并发 scrypt。
- logout 删除数据库 session；过期 session 由应用清理。凭据事件时轮换 hash/secret 并撤销全部 session。

staging `/etc/jinmoskin/market.env` 必须精确为 `root:root 0600`，不接受组读例外；Nginx 用户不得读取。它不进入 artifact、Git、backup manifest 或 restore copy。systemd manager 可在降权前读 EnvironmentFile；禁止通过环境 dump、`systemctl show ... Environment`、support bundle 或 debug 日志收集其值。

## 6. 请求、浏览器与 Nginx 边界

- staging Nginx 只监听 `127.0.0.1:8080`，server block 不含生产域名、TLS、HSTS、Cloudflare 或 IPv6 wildcard。
- `proxy_set_header Host $http_host` 与 `X-Forwarded-Host $http_host` 保留浏览器所见 `127.0.0.1:18080`；`X-Forwarded-Proto` 固定为 `http`。
- Nginx 用 `$remote_addr` 覆盖 XFF；API 只信 loopback hop。不得使用 `$proxy_add_x_forwarded_for` 或无边界 `trust proxy=true`。
- CORS 默认关闭；前端只调用同域 `/api`。
- Nginx 总入口 `34m` 只覆盖 32 MiB archive 和少量 multipart overhead；Fastify multipart/body 与 market-core 继续独立限额。
- JSON/body/path/query 使用 strict schema；ID/slug 验证后参数绑定，不拼 SQL 或磁盘路径。
- production error 只返回稳定 code/message/request ID，不返回 stack、SQL、绝对路径、环境或内部 exception。
- API 忽略客户端 request-ID 并生成 UUID；response 与结构化日志使用同一值。
- 管理页不得被第三方 iframe；用户文本按纯文本渲染，不执行上传内容。

staging Nginx 至少设置：

```text
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
X-Frame-Options: DENY
Content-Security-Policy（含 frame-ancestors 'none'，不含 unsafe-eval）
Permissions-Policy
Cache-Control: no-store
```

HSTS 只属于已验证 HTTPS 的正式模板，不能放进回环 HTTP staging。正式环境若日后使用 Cloudflare，必须独立配置严格 origin TLS，并只有在 Nginx 精确维护官方当前 proxy ranges 时才接受 `CF-Connecting-IP` 重写 `$remote_addr`；API 仍只信 loopback Nginx。本阶段不写死服务器地址或易过期代理网段，也不修改 Cloudflare。

## 7. 不可信 `.ocskin` 上传

上传按以下顺序处理：

1. 管理员 session、精确 Origin、CSRF、速率与大小门；
2. 随机 `0700` staging 目录、`0600` 文件，流式计算 archive SHA-256；不使用客户端文件名作路径；
3. `theme-core` 执行唯一 ZIP/manifest/parser：32 MiB 压缩与展开上限、64 entries、路径/重复/type/size、manifest/hash、theme ID/version 和声明素材；
4. 市场门要求 non-local theme、`preview.webp`、license/attribution、HTTPS source（若有），并拒绝首版自定义字体；
5. 图片/preview 用 Sharp 完整单帧解码，像素不超过 25,000,000；Sharp concurrency 1、cache 受限；
6. 对照 `config/commercial-assets.json` 扫描规范化归档全部 entry，拒绝 blocked/upstream-fixture/development-demo 已知 hash；
7. 检查 `theme_id + version`、archive hash 和对象路径冲突；version 路径段最多 64 bytes，每主题最多 32 版本；
8. 先持久化 `file_operations`，再把 fsync 后的 archive/preview 原子 rename 到 server-generated hash 路径；Linux 上 fsync rename 两侧目录；
9. 以短事务建立 `draft/pending`、audit 并清 intent；失败时回滚对象和 staging，进程强杀时由下次 startup recovery 重放。

storage 在 Linux 上校验真实目录祖先、拒绝 symlink 和危险类型，以 `O_NOFOLLOW`/file identity/realpath 约束打开对象。目录 fsync 失败会使 mutation 在 DB commit 前失败；不能把 Windows 上的目录 fsync skip 当成 Linux 验收证据。

上传/发布 mutation 在单 API 进程内串行。Sharp native memory 不完全受 V8 heap 限制，因此恶意像素、SIGKILL、目录 fsync、独立磁盘满、OOM 和公共延迟必须在目标规格 staging 单独演练。首版不支持 API cluster 或多实例。

主题不得包含 JavaScript、HTML、任意 CSS、可执行文件、远程素材 URL 或用户 DOM selector。市场不能复制/分叉 `.ocskin` parser，也不能为兼容放宽 theme-core。

## 8. 权利审核、状态与对象权限

`.ocskin` 的 licenseId、attribution 和自洽 hash 只是声明，不是权利证明。上传默认 `draft/pending`。发布前机器重新强制：

- archive/preview 存在且 size/hash 与 DB 一致；
- archive 重新经过 theme-core 与市场政策完整校验；
- license/attribution 非空，rights status=`verified` 且 evidence 非空；
- ID/version 唯一，没有 blocked content、远程资源、未知文件或首版字体；
- 状态与 audit 在事务中完成。

发布前，服务先把该主题全部 archive/preview 收紧为 `0600`；DB publish 成功并确认 current published version 后，只把当前 archive 提升为 `0640`。withdraw 先收紧对象，再变更状态。startup 会重新协调全部对象权限，任何不一致都 fail closed。

因此：

- `pending/rejected` 不能发布；
- 当前 published archive 可被 Nginx 共享组读取；
- draft、withdrawn、旧版本 archive 与所有 preview 对 Nginx 不可读；
- withdraw 后公共列表/详情/preview/download 不可见，但 archive/audit 保留；
- 只有从未发布的 draft 可删除，文件先进入受控 trash，DB 失败时移回。

## 9. SQLite、backup、restore 与 release switch

`MarketDatabase` 启用：

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = FULL;
PRAGMA trusted_schema = OFF;
```

Node `DatabaseSync` 禁止 extension、禁用 double-quoted string literals，只用 prepared statements/短同步事务。migration 有有序 version/name/SHA-256；未知新 schema 或历史 checksum 改变会拒绝运行。不要手改 `schema_migrations` 或 `file_operations`。

DB 目录 `0700`、主 DB/WAL/SHM `0600`。在线 DB 快照必须使用 SQLite backup API；完整恢复点还必须与 themes/previews 在同一停写窗口配对。`backup-staging.sh` 会保持 service 原 active/inactive 状态、拒绝 pending intent 和非空 transient trees，通过 `.backup` 创建 DB，并按 DB inventory 精确复制配对对象，生成 `manifest.json` + detached SHA-256。

`restore-staging.sh` 只接受全新的 `/var/lib/jinmoskin-restore-*`，绝不覆盖 `/var/lib/jinmoskin`。它先后验证 manifest、全文件 hash/type、DB integrity/FK/tables/intent；在服务账户仍不能遍历 data/storage 时把全部 restored archive 设为 `0600` 并再次复验，随后才交接 descendants 与顶层目录。脚本不读取/复制环境文件，也不切 service。应用会拒绝替代 DB/storage 路径和替代 API 端口，所以 restored-copy 业务验收不能靠放宽 env 启动另一套实例；必须在原 service 停止的维护窗口，把副本 data/storage 受控 bind mount 到两个精确 live mountpoint，使用同一隔离 staging unit 验收，并在停止 service 后 unmount、确认原 live 数据重新可见再恢复服务。副本首次启动时只把 DB 当前 published archive 提升为 `0640`；在 reconciliation 成功前副本保持 fail closed。mount、替换 live 数据或删除恢复副本都需要单独显式授权。

`switch-release.sh` 在 stop/link 变更前完整校验目标与当前旧 release 的 immutable manifest/tree，并要求目标 migration 集与 live 已应用集合精确相等，再原子切换 current。含未应用 migration 的目标会 fail closed，普通 switch 不借 API startup 升级 schema。schema-changing release 必须先有配对 backup，并在独立停服维护流程中显式执行、验收 migration；此后旧 release 因集合不匹配不能普通 link rollback，回退要恢复升级前配对 DB/storage 与匹配 artifact。禁止 down migration 或伪造 migration row。

backup、restore 与 switch 脚本要求有界绝对路径、受信 root-owned helper/runtime 和无 secret 输出；verify 脚本同样限制 service、unit、DB、storage 与 environment file 路径并使用受控 root 操作。它们都不会自动 reboot、push 或修改 Cloudflare。

所有 `sudo` 脚本必须从 root-owned、真实且所有祖先均不可由 group/other 写入的 bootstrap 目录或 immutable release 执行；用户可写 checkout 与 `/tmp` 只可承载待快照的三项 release 输入，不能承载 root 脚本或 verifier。首次 bootstrap 只能从已由构建端独立保留的 expected artifact SHA-256 验真的 tar 中抽取最小 root 入口；expected SHA 不能从服务器收到的 checksum/manifest 反推。`install-release.sh` 再把三项输入冻结为 root-only 快照并逐层核对，服务器端 checksum/manifest 只做第二层一致性校验。`install-staging-config.sh` 仅从已验证且已成为 inactive `current` 的 release 渲染配置，从 SSH 保护的 stdin 接收精确 allowlist 环境，原子安装 `/etc/jinmoskin/market.env` 为 `root:root 0600` 并在失败时回滚；不在服务器保留额外明文 env，不打印 secret，也不自动 reload/start。

## 10. 文件系统与 X-Accel

- `/var/lib/jinmoskin`：root-owned `0711`，只提供到受控子树的 traverse。
- `storage` 与 `themes`：`jinmoskin:jinmoskin-download`、setgid `2750`。
- `previews`、`staging`、`trash`、`recovery`：`0700`；其中对象文件为 `0600`。
- 当前 published archive：`0640`；其他 archive：`0600`。
- Nginx worker 是 `jinmoskin-download` 补充组成员，只读；API 以 `User=jinmoskin, Group=jinmoskin-download, UMask=0077` 运行。
- `/var/lib/jinmoskin/data` 是 `0700`，DB/WAL/SHM 是 `0600`；共享组不能穿过 data。
- Nginx `/_protected/themes/` 使用 `internal` + 精确 alias；公众不能直接浏览/猜路径，API 只为 current published version 返回 X-Accel URI。
- download 使用固定 `.ocskin` MIME、安全 Content-Disposition、已知 Content-Length；不返回绝对磁盘路径。

Nginx 被攻陷后可读取当前 published archive，这是 shared group 设计的剩余风险；它不应能读取 private archives/previews/DB/secret。更高隔离需求应分离独立 published read-only tree，而不是扩大 Nginx 权限。

## 11. systemd、主机和资源加固

staging unit 使用非 root、`ProtectSystem=strict`、`ProtectHome`、`PrivateTmp`、`PrivateDevices`、`NoNewPrivileges`、空 capability sets、kernel/control-group/namespace 限制，并仅允许写 data/storage。`IPAddressDeny=any` + `IPAddressAllow=localhost` 把 API 网络限制在回环；若目标 kernel/systemd 无法实施该策略，必须记录为安全缺口，不能用公网 listener 补偿。

unit 不得启用 `RestrictSUIDSGID`：runtime 必须在已经过路径、symlink、hardlink、owner 与边界验证的 storage 目录上创建或恢复 setgid `2750`，以维持 `jinmoskin-download` 组继承；该 systemd 选项会让合法的 `mkdir`/`chmod` 返回 `EPERM`。API 仍是非 root、`NoNewPrivileges=true`、空 capability sets，且只能修改它拥有的受控 data/storage 路径。

资源起点：

- 共享 staging 的 V8 heap 192 MiB；
- 共享 staging 使用 `MemoryHigh=256M`、`MemoryMax=320M`、`MemorySwapMax=64M`、`OOMPolicy=stop`；
- `VIPS_CONCURRENCY=1`、`UV_THREADPOOL_SIZE=2`、`MALLOC_ARENA_MAX=2`；
- `TasksMax=128`、`LimitNOFILE=4096`；
- 单 API 进程，不使用 cluster。

没有启用 `MemoryDenyWriteExecute`，因为 V8 JIT 需要可执行内存。不能为表面 hardening 加入导致 Node 无法运行的选项。MemoryMax 是最后保护而非容量规划；必须监控 RSS/cgroup memory、OOM、event-loop lag、SQLite busy、disk/inode、WAL、transient trees、logs、backup 和旧 release。

主机防火墙与现有业务仍需只读审计。staging 不得开放 80/443/3000/8080；发现端口冲突、未知 JinmoSkin 部署、资源异常、sudo/权限不足或可能影响无关服务时停止修改。

## 12. 日志、隐私与事件响应

允许日志：request ID、规范 route/URI、HTTP status、耗时、字节、动作类型、内部 theme ID、无敏感稳定错误码。

禁止日志：

- 管理员密码/hash、Cookie、session/CSRF、Authorization；
- 环境变量/secret/环境文件内容；
- 完整上传/解压内容或 rights evidence；
- 绝对 DB/storage 路径、SQL/stack；
- 原始 query、referrer、UA 或长期明文客户端 IP；
- backup/restore 中的业务内容。

staging Nginx access log 只记录规范化 `$uri` 和运行指标，logrotate 最多保留短期窗口。导出日志前再次脱敏；request ID 不是身份标识。

事件响应：

- 可疑主题：走 withdraw，确认公共 API/下载被拒绝、对象转私有，保留 archive/audit。
- 凭据泄露：阻断 admin，轮换 staging hash/secret，撤销 sessions，重启并确认旧 Cookie 失效。
- 对象缺失/hash/权限异常：fail closed，从配对 recovery set 验证，不修改 DB hash 或 chmod 来迁就文件。
- DB corruption/migration 失败：停 API，保留事故副本，从已验证 backup + storage set 恢复匹配 artifact。
- OOM/CPU：关闭 admin upload/publish，保留静态/X-Accel，收集脱敏 cgroup 指标后在 staging 重放。
- Nginx/API compromise：隔离主机、撤销 secret/session、保留磁盘/audit、从干净 artifact/backup 重建。

## 13. Reboot 是独立授权门

任何仓库脚本都不得执行 reboot。服务器 reboot 前必须只读确认无关业务、记录 service/listener/mount/loop device/disk/intent 状态，向用户说明影响，并停止等待用户对当次 reboot 的明确确认。没有确认不得执行。

确认后，reboot 也由操作者单独发起；恢复连接后重新验证 systemd/Nginx 自动启动、3000/8080 仅回环、health、数据、X-Accel download、permissions、`file_operations`、mount/loop device 和日志。不得在实际执行前声称 reboot 验收通过。

## 14. 隔离 staging 验收清单

以下是待执行门，不是当前结果：

- [ ] release 只有 tar/checksum/manifest 三文件；target、commit、Node、大小、SHA-256 和 payload 清单一致。
- [ ] 专用 Node 来自官方目录并按官方 `SHASUMS256.txt` 校验；systemd 使用 root-owned 绝对路径。
- [ ] `NODE_ENV=production` + `JINMOSKIN_LOOPBACK_STAGING=true`；origin 18080、API 3000、trust proxy、`Secure=false` 和 X-Accel 全组约束成立。
- [ ] Nginx 只监听 `127.0.0.1:8080`，API 只监听 `127.0.0.1:3000`；没有 wildcard/IPv6/public 80/443。
- [ ] tunnel 只绑定 Windows loopback，浏览器经 `127.0.0.1:18080` 完成 Origin/Cookie/CSRF E2E。
- [ ] release root-owned immutable；API 不可写 release/runtime/config；Nginx 不可读 DB/preview/private archive/env。
- [ ] 当前 published archive 为 `0640` 且 X-Accel 下载字节正确；direct internal/storage 被拒绝；withdraw 后 archive 变私有。
- [ ] 恶意 ZIP、32 MiB、64 entries、25 MP、错误媒体/font/blocked hash、storage symlink 和 staging cleanup 实际验证。
- [ ] DB integrity/FK violations/WAL/tables/intent 已验；live API 的 foreign keys/FULL/busy timeout 由 immutable 代码、精确配置与连接内集成测试举证；migration idempotence/checksum 已验。
- [ ] SIGKILL、目录 fsync、独立磁盘满、OOM/restart 后无孤儿对象、缺失对象或残留 intent。
- [ ] 配对 backup、manifest/hash、全新路径 isolated restore、停服后精确 bind-mounted restored-copy 与下载 hash 实际验证，并已安全 unmount、恢复原 live 数据。
- [ ] immutable activate/rollback、incompatible migration 拒绝和数据保持实际验证。
- [ ] journal/Nginx logs 与 logrotate 实际演练且无 secret/credential/evidence 泄露。
- [ ] reboot 仅在用户明确确认后执行，并在恢复后重新完成 listener/data/download/intent 检查。
- [ ] 没有正式域名/TLS/Cloudflare/正式凭据变更，没有 hardcoded 主机 IP，没有残留 tunnel/mount/loop/test file。

任何未执行项保持“未验证”。完成隔离 staging 验收也不自动满足正式上线门；正式域名/TLS、公开防火墙/CDN、证书、容量、隐私和运维责任仍需独立评审。

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
