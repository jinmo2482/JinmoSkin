# JinmoSkin Theme Market 部署指南

目标：Google Cloud Linux、1 vCPU / 1 GB RAM、Nginx、systemd、SQLite，站点名 `codexskin.jinmotech.com`。本文是**可部署但暂不公开上线**的模板：没有连接服务器、修改 DNS/Cloudflare、申请证书或写入真实 secret。所有命令先在隔离测试机复核。

## 1. 部署边界

- 生产只运行预构建的 `apps/market-web/dist` 和 `apps/market-api` artifact；不运行 Vite dev server，不在 1 GB 主机安装全量 devDependencies 或构建前端。
- API 仅监听 `127.0.0.1:3000`，公众只经同域 HTTPS `/api` 访问。
- Nginx 静态托管 web dist，并通过 internal alias 发送已发布 `.ocskin`；storage 没有公开目录列表。
- API 使用 Node 内置 `node:sqlite`。运行时最低 Node.js 为 `22.18.0`；生产应使用满足该下限、仍获安全维护且经完整门禁验证的最新 LTS 补丁版本，而不是长期固定最低版本。
- `sqlite3` 和 `rsync` 只作为受控备份/恢复工具安装，不替代应用的 `node:sqlite` driver。
- SQLite、WAL/SHM、storage 和 staging 只放在 `/var/lib/jinmoskin`。release/source/config 对 API 只读。
- 第一版只允许管理员上传和发布，不开放普通用户注册或上传。

建议目录：

```text
/opt/jinmoskin/
  releases/<release-id>/
    apps/market-api/dist/
    apps/market-web/dist/
    packages/.../dist/
    config/commercial-assets.json
    node_modules/                 # artifact 所需的精确 production 依赖
  current -> releases/<release-id>
/etc/jinmoskin/market-api.env     # root:root 0600
/var/lib/jinmoskin/
  data/jinmoskin.sqlite           # 0700 目录，主 DB 0600；WAL/SHM 留在该目录
  storage/
    themes/                       # 2750，final 文件 0640
    previews/                     # 2750，final 文件 0640
    staging/                      # 0700
    trash/                        # 0700
```

## 2. 构建发布 artifact

在干净 CI 或受控构建机中使用与服务器相同的 Node major/minor，并且构建环境必须匹配目标 Linux 的 CPU 架构、libc 和 OS 基线。`sharp`/libvips 属于平台原生依赖，禁止把 Windows、macOS、不同架构或不同 libc 的 `node_modules` 复制到 GCP Linux：

```bash
npm ci
npm run verify:foundation
npm run verify:commercial-assets
npm run market:test
npm run market:build
npm run market:verify
npm audit
node --input-type=module -e "await import('sharp'); await import('./apps/market-api/dist/index.js')"
npm prune --omit=dev
```

artifact 至少应包含 API/依赖 workspace 的编译产物、`apps/market-web/dist`、在目标匹配 Linux 环境由 lockfile 安装并 prune 的 production dependency tree、`config/commercial-assets.json`、`LICENSE`、`THIRD_PARTY_NOTICES.md` 和版本/校验和清单。不要复制 `.env`、`data/`、`storage/`、测试 fixture、Git metadata 或 blocked 商业素材。解包到隔离的目标同规格 Linux 后，还必须从 artifact 实际 import `sharp`、启动 API 并请求 loopback health；仅“构建成功”不代表 native 依赖可加载。

在上传前后核对 artifact SHA-256。每个 release 使用不可变目录，只有完成 migration 和健康检查时才原子切换 `/opt/jinmoskin/current`。不要覆盖正在运行的 release 目录。

## 3. 创建低权限账号与目录

以下示例假设 Nginx worker 是发行版常见的 `www-data`；若实际用户不同，替换后再执行。共享组只用于读取最终对象：

```bash
sudo groupadd --system jinmoskin-download
sudo useradd --system --gid jinmoskin-download --home-dir /var/lib/jinmoskin --shell /usr/sbin/nologin --no-create-home jinmoskin
sudo usermod -aG jinmoskin-download www-data

sudo install -d -o root -g root -m 0755 /opt/jinmoskin/releases
sudo install -d -o root -g root -m 0700 /etc/jinmoskin
sudo install -d -o jinmoskin -g jinmoskin-download -m 0710 /var/lib/jinmoskin
sudo install -d -o jinmoskin -g jinmoskin-download -m 0700 /var/lib/jinmoskin/data
sudo install -d -o jinmoskin -g jinmoskin-download -m 2750 /var/lib/jinmoskin/storage
sudo install -d -o jinmoskin -g jinmoskin-download -m 2750 /var/lib/jinmoskin/storage/themes
sudo install -d -o jinmoskin -g jinmoskin-download -m 2750 /var/lib/jinmoskin/storage/previews
sudo install -d -o jinmoskin -g jinmoskin-download -m 0700 /var/lib/jinmoskin/storage/staging
sudo install -d -o jinmoskin -g jinmoskin-download -m 0700 /var/lib/jinmoskin/storage/trash
```

`market-core` 会把 storage 根、themes/previews 及其最终对象父目录维持为 setgid `2750`，在受保护 staging 中先把 archive/preview 设为 `0640`，再以 rename 原子提交；staging/trash 保持 `0700`。setgid 确保新对象继承 `jinmoskin-download`。Nginx worker 加组后需重启以取得补充组。

不要用 `chmod -R 777` 或把整个 `/var/lib/jinmoskin` 暴露给 Nginx。即使 data 目录的 group 名相同，它的 `0700` 与主数据库的 `0600` 也必须阻止 Nginx 读取；WAL/SHM 同样只能存在于这个不可遍历目录，并受 `UMask=0027` 约束。可在测试机验证：

```bash
sudo -u www-data test ! -r /var/lib/jinmoskin/data/jinmoskin.sqlite
sudo -u www-data test -x /var/lib/jinmoskin/storage/themes
```

有首个发布对象后，再用精确文件路径验证 Nginx worker 可读 archive；不要让它可写。

## 4. 环境文件与 secret

先在安全终端离线生成管理员 scrypt hash：

```bash
npm run market:hash-password
```

session secret 至少 32 个随机字节。不要把明文管理员密码、真实 hash、session secret 放入本文、shell history、Git、镜像、工单或聊天。`/etc/jinmoskin/market-api.env` 使用占位模板创建后，由部署系统注入真实值：

```dotenv
JINMOSKIN_ADMIN_PASSWORD_HASH=<generated-scrypt-hash>
JINMOSKIN_SESSION_SECRET=<at-least-32-random-bytes>
JINMOSKIN_DATABASE_PATH=/var/lib/jinmoskin/data/jinmoskin.sqlite
JINMOSKIN_STORAGE_PATH=/var/lib/jinmoskin/storage
JINMOSKIN_PUBLIC_ORIGIN=https://codexskin.jinmotech.com
JINMOSKIN_API_HOST=127.0.0.1
JINMOSKIN_API_PORT=3000
JINMOSKIN_TRUST_PROXY=127.0.0.1
JINMOSKIN_SECURE_COOKIES=true
JINMOSKIN_X_ACCEL_REDIRECT=true
JINMOSKIN_COMMERCIAL_ASSETS_PATH=/opt/jinmoskin/current/config/commercial-assets.json
JINMOSKIN_SESSION_TTL_SECONDS=43200
JINMOSKIN_SESSION_CLEANUP_SECONDS=300
JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS=5000
JINMOSKIN_LOG_LEVEL=info
```

```bash
sudo chown root:root /etc/jinmoskin/market-api.env
sudo chmod 0600 /etc/jinmoskin/market-api.env
```

systemd manager 以 root 读取 EnvironmentFile 后再降权；API 用户不需要读取该文件。不要用 `systemctl show ... Environment`、`env` 或 debug 日志打印 secret。

`JINMOSKIN_TRUST_PROXY=127.0.0.1` 只信任直接连接 API 的 loopback Nginx。示例 Nginx 用 `X-Forwarded-For $remote_addr` **覆盖**而不是追加客户端自带的 XFF，避免攻击者伪造 `request.ip` 绕过登录限速。不要在生产使用无边界的 `true`，也不要信任公网请求原始 forwarding headers。

Cloudflare 若日后启用，未配置 real-IP 模块时 `$remote_addr` 会是 Cloudflare edge，限速会更保守地合并多个访客，但不会信任伪造 XFF。只有从 Cloudflare 官方当前 IP 清单生成并维护精确 `set_real_ip_from`，设置 `real_ip_header CF-Connecting-IP` 并验证链路后，才可让 Nginx 重写 `$remote_addr`；API 仍只信任 loopback Nginx。本任务不写入易过期的 IP 段，也不修改 Cloudflare。Nginx 示例的 access log 只写规范化 `$uri` 和运行指标，不写 IP、原始请求/query、Cookie、UA 或 referrer；同时审核并安装 `deploy/logrotate/jinmoskin-market` 的短期保留策略。

## 5. 安装 systemd 与 Nginx 模板

仓库模板：

- `deploy/systemd/jinmoskin-market.service.example`
- `deploy/nginx/jinmoskin-market.conf.example`

复制为目标主机配置前，至少替换 TLS certificate placeholder，并确认：

- `/usr/bin/node` 是所选的安全补丁版本且 `node --version` 满足 `>=22.18.0`；
- systemd `ExecStart` 与本次 artifact 的实际 API entry 一致；
- 只启用这一份 API unit，不使用 cluster、额外副本或并行手工进程；首版 mutation 锁是单进程约束；
- Nginx worker 用户、shared group、release root 和 storage alias 一致；
- CSP 与实际构建一致且不含 `unsafe-eval`；
- HSTS 只在 origin HTTPS 已验证后启用，不把测试错误长期缓存到浏览器；
- Cloudflare 若日后启用，应使用严格 origin TLS；本任务不修改其设置。

在隔离测试机验证配置：

```bash
sudo systemd-analyze verify /etc/systemd/system/jinmoskin-market.service
sudo nginx -t
```

Nginx 的 `client_max_body_size 34m` 只给 32 MiB `.ocskin` 留少量 multipart overhead；API 和 market-core 必须继续独立拒绝超限文件。`/_protected/themes/` 必须带 `internal`，alias 必须精确指向 `/var/lib/jinmoskin/storage/themes/`。

## 6. 首次 migration 与启动

首次启动前，以服务用户针对显式数据库路径执行 migration：

```bash
sudo -u jinmoskin env \
  JINMOSKIN_DATABASE_PATH=/var/lib/jinmoskin/data/jinmoskin.sqlite \
  /usr/bin/node /opt/jinmoskin/current/packages/market-core/dist/migrate-cli.js
```

migration 是有序、带 checksum、可重复执行的显式 SQL。不要用 ORM 自动同步；不要编辑已经应用的 migration；实现会拒绝 checksum 变化和比代码更新的数据库 schema。

只在测试环境完成以下步骤：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now jinmoskin-market.service
sudo systemctl restart nginx
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
curl --fail --silent --show-error https://codexskin.jinmotech.com/api/health
```

health 只能暴露摘要状态。随后验证：静态首页/SPA deep link、管理员 Secure Cookie 与 CSRF、34 MiB 入口拒绝、合法上传、未审核不可发布、发布下载、下载第 61 次/分钟被 API 限速、X-Accel 不泄露磁盘路径、直接请求 `/_protected/themes/...` 返回 404、下架后公共 API 不可见。还要做一次进程强杀后重启，确认 `file_operations` 恢复完成且 staging 无残留。

## 7. 发布切换

建议顺序：

1. 将已校验 artifact 解压到新的 root-owned `/opt/jinmoskin/releases/<release-id>`，保持旧目录不变。
2. 运行全量预部署检查，并创建数据库 online backup 与配对的 storage recovery set。
3. 停 API，原子切换 `current` symlink，运行新 release migration。
4. 启动 API，检查 loopback health、journald、公共 API、静态资源和一条真实但非敏感的下载链路。
5. `nginx -t` 后 reload；观察内存、SQLite busy、5xx 和磁盘。
6. 保留上一 artifact 与升级前 recovery set，直到观察窗口结束。

原子 symlink 示例（先检查变量解析出的绝对路径）：

```bash
release=/opt/jinmoskin/releases/<release-id>
sudo ln -s "$release" /opt/jinmoskin/current.next
sudo mv -Tf /opt/jinmoskin/current.next /opt/jinmoskin/current
```

如果新 migration 与旧程序不兼容，仅切回 symlink 并不完整；必须按运维文档停服，恢复升级前数据库与配对 storage，再启动旧 artifact。

## 8. 上线前硬门

- 不存在真实 secret、数据库、storage 或 backup 的 Git 变更。
- Node/security dependencies、`npm audit`、商业素材 allowlist 和 SBOM/notices 审核完成。
- Nginx 只能读 final object tree，无法读 DB/staging/trash；API 无法写 release/config。
- 1 GB 测试机完成上传峰值、并发下载、SQLite busy、磁盘满、OOM/restart、backup/restore 和 rollback 演练。
- 日志无密码、Cookie、session/CSRF token、环境变量、完整 rights evidence、上传内容或长期明文 IP。
- 管理员上传入口未向普通用户开放；权利状态未 verified 的主题无法发布。
- 证书续期、告警、备份保留与异机副本已有明确负责人。

未满足任一项时，保持站点不公开或关闭管理员上传/发布入口。
