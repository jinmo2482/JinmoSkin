# JinmoSkin Theme Market 部署指南

本文同时记录两套部署配置，但它们不可混用：

- **正式域名/TLS 模板**：`deploy/nginx/jinmoskin-market.conf.example` 与 `deploy/systemd/jinmoskin-market.service.example`。该 Nginx 模板包含 `codexskin.jinmotech.com`、80/443、证书占位符和 HTTPS/HSTS 语义，只供后续正式部署评审。
- **隔离 Linux staging**：`deploy/nginx/jinmoskin-market-staging.conf.example`、`deploy/systemd/jinmoskin-market-staging.service.example`、`deploy/env/market.staging.example` 与 `deploy/logrotate/jinmoskin-market-staging`。它没有正式域名、TLS、HSTS、Cloudflare 或公网 listener。

本阶段只使用第二套配置。本文给出可执行合同，不代表已经连接任何主机、写入 secret 或完成 Linux 验收。

## 1. 隔离 staging 边界

固定链路为：

```text
浏览器 http://127.0.0.1:18080
        │ 本机 SSH 端口转发
        ▼
Linux Nginx 127.0.0.1:8080
        │ loopback proxy
        ▼
Fastify API 127.0.0.1:3000
```

- API 只监听 `127.0.0.1:3000`；Nginx 只监听 `127.0.0.1:8080`。
- 不得出现 `0.0.0.0`、`[::]`、公网 80/443/3000/8080 listener，也不得为 staging 安装正式域名/TLS 模板。
- 浏览器 Origin 必须精确为 `http://127.0.0.1:18080`。隧道目标是 Linux `127.0.0.1:8080`，不是 API 端口。
- Nginx 静态托管 `apps/market-web/dist`、代理同域 `/api/`，并通过 internal alias 发送当前已发布 `.ocskin`。直接请求 `/_protected/`、`storage/`、`data/`、点文件、环境文件或 SQLite 路径必须被拒绝。
- `JINMOSKIN_X_ACCEL_REDIRECT=true` 是 staging 强制条件；下载不能静默回退为 Node 发送完整 archive。
- staging 仍以 `NODE_ENV=production` 运行预构建产物；不运行 Vite，不在 1 GB 主机安装 devDependencies 或构建前端。
- 第一版为单 API 进程、单管理员，不开放普通用户注册或上传。

从 Windows 建立隧道时使用已审核的 SSH alias，不把主机地址、密码或私钥写进仓库：

```bash
ssh -N -L 18080:127.0.0.1:8080 <staging-ssh-alias>
```

回环 HTTP Cookie 不按端口隔离；`Path=/api/admin` 只约束请求路径，不会把 Cookie 隔离到 18080 端口。验收使用专用浏览器 profile，期间避免运行不受信的 `127.0.0.1` HTTP 服务；测试后先 logout、清除该 origin 的站点数据，再显式终止隧道并确认没有遗留转发进程。正式域名/TLS 配置不使用这条回环隧道，也不能把 staging 的非 Secure Cookie 例外带入正式环境。

## 2. 严格的 production-mode staging opt-in

staging unit 显式设置：

```ini
Environment=NODE_ENV=production
Environment=JINMOSKIN_LOOPBACK_STAGING=true
```

`JINMOSKIN_LOOPBACK_STAGING` 不是宽松的通用开发开关。当前配置解析器会 fail closed：

- 只有 `NODE_ENV=production` 时才允许开启；
- `JINMOSKIN_PUBLIC_ORIGIN` 必须是 `http://127.0.0.1:<1024-65535>`，模板固定使用 `18080`；
- `JINMOSKIN_API_HOST` 必须是 `127.0.0.1`，`JINMOSKIN_API_PORT` 必须是 `3000`；
- `JINMOSKIN_TRUST_PROXY` 必须精确为 `127.0.0.1`；
- `JINMOSKIN_SECURE_COOKIES` 必须为 `false`；
- `JINMOSKIN_X_ACCEL_REDIRECT` 必须为 `true`；
- database、storage 与 commercial-assets 路径必须分别精确为 `/var/lib/jinmoskin/data/jinmoskin.sqlite`、`/var/lib/jinmoskin/storage` 与 `/opt/jinmoskin/current/config/commercial-assets.json`。

因此，`Secure=false` **只允许**出现在这一显式回环 staging 模式中。普通 production 模式必须不开启 `JINMOSKIN_LOOPBACK_STAGING`、使用 HTTPS origin，并保持 `JINMOSKIN_SECURE_COOKIES=true`。即使 SSH 段已加密，浏览器面对的仍是本机 HTTP origin；这项例外不适合公网访问。

staging 环境文件为 `/etc/jinmoskin/market.env`，正式模板使用 `/etc/jinmoskin/market-api.env`。不要让两个 unit 共用环境文件。staging 模板中的非秘密约束如下；真实 hash 和 secret 只能经 root-only 渠道注入：

```dotenv
JINMOSKIN_ADMIN_PASSWORD_HASH=<staging-scrypt-hash>
JINMOSKIN_SESSION_SECRET=<at-least-32-random-bytes>
JINMOSKIN_DATABASE_PATH=/var/lib/jinmoskin/data/jinmoskin.sqlite
JINMOSKIN_STORAGE_PATH=/var/lib/jinmoskin/storage
JINMOSKIN_PUBLIC_ORIGIN=http://127.0.0.1:18080
JINMOSKIN_API_HOST=127.0.0.1
JINMOSKIN_API_PORT=3000
JINMOSKIN_TRUST_PROXY=127.0.0.1
JINMOSKIN_SECURE_COOKIES=false
JINMOSKIN_X_ACCEL_REDIRECT=true
JINMOSKIN_COMMERCIAL_ASSETS_PATH=/opt/jinmoskin/current/config/commercial-assets.json
JINMOSKIN_SESSION_TTL_SECONDS=43200
JINMOSKIN_SESSION_CLEANUP_SECONDS=300
JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS=5000
JINMOSKIN_LOG_LEVEL=info
```

staging 环境文件必须精确为 `root:root 0600`，不接受组读例外；Nginx 用户不得读取。不要通过 `env`、`systemctl show ... Environment`、debug 日志或支持包输出其内容。

## 3. 构建 Linux release

在干净、已完成本地门禁的工作树中，用本阶段锁定的 Node `22.23.1` 执行：

```bash
node --version # 必须输出 v22.23.1
npm run market:release
```

release builder 在开始、各构建边界和发布前后都要求 Git HEAD 不变且工作树完全干净。它执行 `verify:commercial-assets`，强制重建 Market API 及其 project references，执行 Market Web typecheck/build，并基于 lockfile 在临时树中安装 Linux production dependencies：

```text
npm ci --omit=dev --include=optional --ignore-scripts --no-audit --no-fund \
  --os=linux --cpu=x64 --libc=glibc
```

builder 只复制 Market API 的闭包、编译后的内部 workspace、web dist、编译 migrations、Linux x64/glibc production dependency tree（包括对应 Sharp/libvips 包）、commercial-assets 配置、许可证、staging 模板与必要运维脚本。它排除 source map、测试/fixture、devDependencies、`.git`、`.env`、data/storage/staging/trash/recovery、数据库、secret、SSH 文件和非规则文件。

默认只生成以下三个外部文件：

```text
dist/releases/jinmoskin-market-linux-<version>.tar.gz
dist/releases/jinmoskin-market-linux-<version>.sha256
dist/releases/jinmoskin-market-linux-<version>.manifest.json
```

manifest 记录 schema/product/version、`linux/x64/glibc` target、commit SHA、构建 Node 版本、UTC 构建时间、artifact 名称/大小/SHA-256，以及按路径排序的逐文件大小和 SHA-256。builder 在发布三文件前会重新核对 payload、manifest 与 tar；checksum 文件只含对应 tar 的一条安全记录。

当前 artifact target 固定为 `linux/x64/glibc`。不要把它部署到 ARM64 或 musl 主机，也不要从 Windows/macOS 的现有 `node_modules` 拼装 payload。构建成功不代替目标 Linux 上的 artifact 校验、native dependency 加载和回环 health 检查。

## 4. 只传输三个 release 文件

不得上传整个工作区。传输范围必须严格限制为 tar、`.sha256` 和 `.manifest.json` 三个文件：

```bash
scp dist/releases/jinmoskin-market-linux-<version>.tar.gz <staging-ssh-alias>:/tmp/
scp dist/releases/jinmoskin-market-linux-<version>.sha256 <staging-ssh-alias>:/tmp/
scp dist/releases/jinmoskin-market-linux-<version>.manifest.json <staging-ssh-alias>:/tmp/
```

服务器端的 checksum/manifest 只能做第二层一致性校验；信任锚必须是构建端已经核对并通过独立通道保留的 artifact SHA-256。任一名称、大小或 SHA-256 不一致时不得发布。三文件不包含环境文件、管理员明文、session secret、数据库、storage、备份或 SSH 材料；也不要另外传输这些内容。

首次主机 bootstrap 仍只使用这三个 release 文件，不从 `/tmp` 直接执行脚本。以下一次性流程先把 tar 冻结为 root-only 快照，以构建端 SHA-256 验真，再只抽取三个 root 入口与外置 verifier 到同文件系统的临时树，做语法、类型、owner/mode 检查后原子发布。`EXPECTED_SHA256` 必须在登录服务器前由构建端记录，不能从服务器上的 `.sha256` 或 manifest 赋值：

```bash
set -Eeuo pipefail
umask 0077
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
unset BASH_ENV ENV CDPATH GLOBIGNORE TAR_OPTIONS GZIP BZIP2 BZIP XZ_OPT
ARTIFACT=/tmp/jinmoskin-market-linux-<version>.tar.gz
EXPECTED_SHA256='<the locally verified artifact SHA-256>'
[[ "$EXPECTED_SHA256" =~ ^[0-9a-f]{64}$ ]]

BOOTSTRAP_INPUT="$(sudo mktemp -d /run/jinmoskin-bootstrap.XXXXXXXX)"
SNAPSHOT="$BOOTSTRAP_INPUT/artifact.tar.gz"
sudo cp --no-dereference --reflink=never -- "$ARTIFACT" "$SNAPSHOT"
sudo test -f "$SNAPSHOT"
sudo test ! -L "$SNAPSHOT"
sudo chown root:root "$SNAPSHOT"
sudo chmod 0400 "$SNAPSHOT"
SNAPSHOT_BYTES="$(sudo stat -c '%s' "$SNAPSHOT")"
[[ "$SNAPSHOT_BYTES" =~ ^[0-9]+$ && "$SNAPSHOT_BYTES" -gt 0 && "$SNAPSHOT_BYTES" -le 268435456 ]]
printf '%s  %s\n' "$EXPECTED_SHA256" "$SNAPSHOT" | sudo sha256sum -c -

sudo install -d -o root -g root -m 0755 /opt/jinmoskin
sudo test "$(sudo stat -c '%U:%G' /opt/jinmoskin)" = root:root
sudo test -z "$(sudo find /opt/jinmoskin -maxdepth 0 -perm /022 -print -quit)"
BOOTSTRAP_STAGE="$(sudo mktemp -d /opt/jinmoskin/.bootstrap.XXXXXXXX)"
sudo install -d -o root -g root -m 0700 \
  "$BOOTSTRAP_STAGE/deploy/scripts" "$BOOTSTRAP_STAGE/scripts/market-linux"

for MEMBER in \
  jinmoskin-market/deploy/scripts/provision-staging.sh \
  jinmoskin-market/deploy/scripts/install-node-runtime.sh \
  jinmoskin-market/deploy/scripts/install-release.sh \
  jinmoskin-market/scripts/market-linux/verify-release.mjs; do
  [[ "$(sudo tar -tzf "$SNAPSHOT" -- "$MEMBER" | wc -l)" == 1 ]]
done
sudo tar -xOzf "$SNAPSHOT" -- jinmoskin-market/deploy/scripts/provision-staging.sh |
  sudo install -o root -g root -m 0555 /dev/stdin "$BOOTSTRAP_STAGE/deploy/scripts/provision-staging.sh"
sudo tar -xOzf "$SNAPSHOT" -- jinmoskin-market/deploy/scripts/install-node-runtime.sh |
  sudo install -o root -g root -m 0555 /dev/stdin "$BOOTSTRAP_STAGE/deploy/scripts/install-node-runtime.sh"
sudo tar -xOzf "$SNAPSHOT" -- jinmoskin-market/deploy/scripts/install-release.sh |
  sudo install -o root -g root -m 0555 /dev/stdin "$BOOTSTRAP_STAGE/deploy/scripts/install-release.sh"
sudo tar -xOzf "$SNAPSHOT" -- jinmoskin-market/scripts/market-linux/verify-release.mjs |
  sudo install -o root -g root -m 0444 /dev/stdin "$BOOTSTRAP_STAGE/scripts/market-linux/verify-release.mjs"

sudo /bin/bash -n "$BOOTSTRAP_STAGE/deploy/scripts/provision-staging.sh"
sudo /bin/bash -n "$BOOTSTRAP_STAGE/deploy/scripts/install-node-runtime.sh"
sudo /bin/bash -n "$BOOTSTRAP_STAGE/deploy/scripts/install-release.sh"
sudo test -z "$(sudo find "$BOOTSTRAP_STAGE" -xdev \
  \( ! -user root -o -perm /022 -o -type l -o -type b -o -type c -o -type p -o -type s \) \
  -print -quit)"
sudo find "$BOOTSTRAP_STAGE" -xdev -type d -exec chmod 0555 {} +
sudo test ! -e /opt/jinmoskin/bootstrap
sudo test ! -L /opt/jinmoskin/bootstrap
sudo mv -T -- "$BOOTSTRAP_STAGE" /opt/jinmoskin/bootstrap
sudo rm -f -- "$SNAPSHOT"
sudo rmdir -- "$BOOTSTRAP_INPUT"
```

任何命令失败都不得继续；失败临时树保持 root-only，先调查再按其精确路径清理。若 `/opt/jinmoskin/bootstrap` 已存在，不覆盖它，而是按独立变更审查新 bootstrap。安装专用 Node 后，运行 `sudo /opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node --check /opt/jinmoskin/bootstrap/scripts/market-linux/verify-release.mjs`，通过后才调用 release installer。

## 5. 专用 Node runtime

staging 使用项目专用、root-owned Node，不覆盖主机全局 Node：

```bash
sudo /opt/jinmoskin/bootstrap/deploy/scripts/install-node-runtime.sh 22.23.1 x64
```

脚本代码只接受 Node `22.23.1` 或 `24.18.0`，以及 `x64`/`arm64` runtime archive；但本阶段的 staging 部署固定选择 `22.23.1 x64`，systemd、migration 和全部运维命令都使用 `/opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node`。不能因为另一个版本也在代码 allowlist 中就临时替换本次已验 runtime；更换版本需要重新跑完整本地与 Linux 门禁。脚本从 Node.js 官方发布目录分别下载 archive 与 `SHASUMS256.txt`，提取唯一精确条目并用 SHA-256 校验后，才解压到 `/opt/jinmoskin/runtime/node-v<version>-linux-<arch>`。它不使用 `curl | bash`，不覆盖已有不完整目录，也不把 systemd 指向来源不明或 host-global runtime。

systemd 模板中的 `@JINMOSKIN_NODE_BINARY@` 必须渲染为该不可变目录下 `bin/node` 的绝对路径。版本 allowlist、官方 checksum 校验和仓库测试门是不同层次，不能互相替代。

## 6. 用户、目录与权限

staging provisioning 入口为：

```bash
sudo /opt/jinmoskin/bootstrap/deploy/scripts/provision-staging.sh
```

默认 Nginx 用户为 `www-data`；其他发行版必须通过受控的 `JINMOSKIN_NGINX_USER` 覆盖并先确认该账户。脚本创建无交互 shell、无 sudo 的 `jinmoskin` 系统用户和 `jinmoskin-download` 共享组，并拒绝已存在但带交互 shell 或管理组成员资格的服务账户。

目录合同：

```text
/opt/jinmoskin/                         root:root 0755
  runtime/                              root:root 0755
  releases/<release-id>/                root:root，目录 0555、普通文件 0444、受控 deploy/scripts/*.sh 0555
  current -> releases/<release-id>      root 管理的原子 symlink
/etc/jinmoskin/                         root:root 0700
  market.env                            root:root 0600（精确模式，无组读例外）
/var/lib/jinmoskin/                     root:root 0711
  data/                                 jinmoskin:jinmoskin-download 0700
    jinmoskin.sqlite                    0600；WAL/SHM 同样保持私有
  storage/                              jinmoskin:jinmoskin-download 2750
    themes/                             2750
      当前 published archive           0640
      draft/withdrawn/旧版本 archive    0600
    previews/                           0700，preview 文件 0600
    staging/                            0700
    trash/                              0700
    recovery/                           0700
/var/log/jinmoskin/                     root:adm 0750
```

Nginx 共享组只能读取当前已发布 archive；preview 由 API 受控读取，Nginx 不得遍历 `previews`。发布、下架和启动恢复会协调 archive 的 `0600`/`0640` 模式，确保 draft、withdrawn 和非当前版本不会仅凭猜测路径被 Nginx 读取。API 可以写 data/storage，但不能修改 release、runtime 或配置。禁止 `chmod 777`、world-writable、让 Nginx 读取 DB/preview/staging/trash/recovery/environment file，或让 API 用户拥有 release。

## 7. 安装不可变 release

先验证三项输入和专用 Node 绝对路径，再运行：

```bash
EXPECTED_SHA256='<the locally verified artifact SHA-256>'
sudo /opt/jinmoskin/bootstrap/deploy/scripts/install-release.sh \
  /tmp/jinmoskin-market-linux-<version>.tar.gz \
  /tmp/jinmoskin-market-linux-<version>.sha256 \
  /tmp/jinmoskin-market-linux-<version>.manifest.json \
  "$EXPECTED_SHA256" \
  <release-id> \
  /opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node
```

`EXPECTED_SHA256` 不是 secret；它必须来自本地已经核对的 artifact，不能从服务器端 checksum/manifest 重新推导。首次安装前，把 `install-release.sh` 与同布局的 `scripts/market-linux/verify-release.mjs` 安装到 `/opt/jinmoskin/bootstrap/` 下的 root-owned、group/other 不可写目录。所有 `sudo` 部署脚本都必须来自该受信 bootstrap 树或已安装的 immutable release；禁止直接 `sudo` 执行 `/tmp` 或部署账号可写 checkout 中的脚本。

installer 会拒绝不安全 release ID、非规则输入、expected SHA-256 不匹配、checksum 文件多条/错名、tar 路径穿越、重复路径、link/device/socket/pipe、禁止路径和已存在的目标目录。它先把三项 caller-controlled 输入冻结到 root-only 快照，再解包到全新的 `/opt/jinmoskin/releases/<release-id>`，用外置 manifest 精确核对 artifact 与 payload，确认 web/API/migrations/licenses/运维脚本存在，再把 manifest 以 `release-manifest.json` 安装并将整棵 release 固化为 root-owned 目录 `0555`、普通文件 `0444`、受控 shell 入口 `0555`。

release 目录不可覆盖或就地修改。新版本使用新 ID；至少保留上一个已知 release 以及与切换前同一恢复点的配对备份。

## 8. 首次 migration、配置与启动

首次 bootstrap 与已有 staging 的普通 release 切换是两种流程。首次流程的顺序不可交换：专用 Node → 用户/目录 → immutable release → inactive `current` → 配置 → migration → daemon reload/start。

先在服务器上从**目标 release 自身**执行首次 switch，并显式传入已校验的专用 Node；此时 service 必须 inactive，`current`、DB、WAL 与 SHM 必须全部不存在：

```bash
NODE=/opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node
TARGET=/opt/jinmoskin/releases/<release-id>
sudo JINMOSKIN_NODE_BINARY="$NODE" \
  "$TARGET/deploy/scripts/switch-release.sh" --activate "$TARGET"
test "$(readlink -f /opt/jinmoskin/current)" = "$TARGET"
test "$(systemctl is-active jinmoskin-market-staging.service 2>/dev/null || true)" = inactive
```

这个 bootstrap 分支只创建 root-owned 原子 `current` symlink，保持 service inactive，且不会创建 DB、安装配置或执行 migration。已有 DB 的普通 activate/rollback 不使用这一分支。

完整的 15 键环境从 Windows 操作者机器经 SSH stdin 直接交给 root installer；只上传 release 三文件，不在本地或服务器生成第二份组合明文 env。下面只从已经受 ACL 保护的 hash/secret 文件读入内存，直接写入 `ssh.exe` stdin；值不进入进程参数、环境变量、PowerShell pipeline 或输出。要求前置 `sudo -n true` 已通过：

```powershell
$hash = [IO.File]::ReadAllText('.local\linux-staging-secrets\admin-password-hash.txt').TrimEnd([char[]]"`r`n")
$secret = [IO.File]::ReadAllText('.local\linux-staging-secrets\session-secret.txt').TrimEnd([char[]]"`r`n")
$lines = @(
  "JINMOSKIN_ADMIN_PASSWORD_HASH=$hash"
  "JINMOSKIN_SESSION_SECRET=$secret"
  'JINMOSKIN_DATABASE_PATH=/var/lib/jinmoskin/data/jinmoskin.sqlite'
  'JINMOSKIN_STORAGE_PATH=/var/lib/jinmoskin/storage'
  'JINMOSKIN_PUBLIC_ORIGIN=http://127.0.0.1:18080'
  'JINMOSKIN_API_HOST=127.0.0.1'
  'JINMOSKIN_API_PORT=3000'
  'JINMOSKIN_TRUST_PROXY=127.0.0.1'
  'JINMOSKIN_SECURE_COOKIES=false'
  'JINMOSKIN_X_ACCEL_REDIRECT=true'
  'JINMOSKIN_COMMERCIAL_ASSETS_PATH=/opt/jinmoskin/current/config/commercial-assets.json'
  'JINMOSKIN_SESSION_TTL_SECONDS=43200'
  'JINMOSKIN_SESSION_CLEANUP_SECONDS=300'
  'JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS=5000'
  'JINMOSKIN_LOG_LEVEL=info'
)
$payload = [string]::Join("`n", $lines) + "`n"
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = 'ssh.exe'
$start.Arguments = '-T <staging-ssh-alias> "sudo -n /opt/jinmoskin/current/deploy/scripts/install-staging-config.sh /opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node"'
$start.UseShellExecute = $false
$start.RedirectStandardInput = $true
$start.CreateNoWindow = $true
$process = [Diagnostics.Process]::Start($start)
$process.StandardInput.Write($payload)
$process.StandardInput.Close()
$payload = $null; $lines = $null; $hash = $null; $secret = $null
$process.WaitForExit()
if ($process.ExitCode -ne 0) { throw 'Staging configuration installation failed.' }
```

不要把 secret 拼进 SSH 命令、shell history、环境变量或参数。installer 关闭 xtrace，把 stdin 限定写入 root-only `/run` 临时文件，验证精确 key/value 合同后才原子安装 `/etc/jinmoskin/market.env` 为 `root:root 0600`；它不会回显值，也不会 enable、start、restart 或 reload 服务。stdin 必须不超过 65536 bytes，使用无 BOM、无 CR/NUL 的 LF 行结尾，末尾保留一个 newline，并恰好包含模板列出的 15 个键：管理员 scrypt hash 和 32–256 字节 base64url-safe session secret 只做格式校验，其余值必须与 staging 模板完全一致。受限 hash/secret 源文件不得进入 Git、artifact、日志或报告，使用后按凭据保留策略处置。

配置成功后，在服务器上以服务用户、`umask 0077`、空白环境和专用 Node 运行 migration 两次，确认幂等；不要手改 `schema_migrations` 或已经应用的 migration：

```bash
for attempt in 1 2; do
  sudo -u jinmoskin /bin/bash -p -c '
    set -Eeuo pipefail
    umask 0077
    exec /usr/bin/env -i \
      PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      JINMOSKIN_DATABASE_PATH="$1" "$2" "$3"
  ' jinmoskin-migrate \
    /var/lib/jinmoskin/data/jinmoskin.sqlite \
    /opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node \
    /opt/jinmoskin/current/packages/market-core/dist/migrate-cli.js
done
```

staging unit 必须使用该绝对 Node 路径、`User=jinmoskin`、单实例、`UMask=0077`，并只允许写 `/var/lib/jinmoskin/data` 与 `/var/lib/jinmoskin/storage`。最后加载已验证配置并启动；Nginx reload 前仍须确认它没有承载会被本次操作影响的无关业务：

```bash
sudo systemd-analyze verify /etc/systemd/system/jinmoskin-market-staging.service
sudo nginx -t
sudo systemctl daemon-reload
sudo systemctl enable --now jinmoskin-market-staging.service
sudo systemctl is-active --quiet nginx
sudo systemctl reload nginx
```

配置安装器只在 staging unit 为 `inactive`/`unknown` 且 `current` 指向脚本所属的已验证 immutable release 时运行。它从该 release 渲染 systemd、Nginx 与 logrotate 模板，逐文件原子替换配置，执行语法及全局 include 检查，失败时回滚；成功消息也不包含 hash/secret。

Nginx staging 模板只应被包含到现有 `http` context，不得改成 wildcard listener。验证直接回环链路：

```bash
curl --disable --fail --silent --show-error http://127.0.0.1:3000/api/health
curl --disable --fail --silent --show-error http://127.0.0.1:8080/api/health
```

随后才建立 SSH tunnel，从浏览器可见 origin `http://127.0.0.1:18080` 做业务 E2E。不能用直连 3000 的 health 代替 Nginx、Origin、Cookie、CSRF 与 X-Accel 验证。

## 9. Linux verification 与配置安装

仓库工作树可用：

```bash
npm run market:verify-linux
```

服务器已安装 release 使用其中的脚本：

```bash
sudo /opt/jinmoskin/current/deploy/scripts/verify-linux.sh
```

该脚本检查精确 15 键环境合同、loaded systemd unit（精确 FragmentPath、无 drop-in/待 reload、`User=jinmoskin`、`Group=jinmoskin-download`、`UMask=0077`、WorkingDirectory=current）、稳定 MainPID 的实际 identity/Node argv/cwd、Nginx 配置、service active、`current` 不可写、3000/8080 恰好各有一个 IPv4 loopback listener、两层 health、SQLite integrity/FK violations/WAL/表/intent、目录与对象模式、Nginx/API 权限边界、storage link/hardlink 和临时目录。`foreign_keys`、`synchronous` 与 busy timeout 是连接级状态，新开的 sqlite3 连接不能证明 live API 连接；这里由 immutable release 代码与精确环境合同约束，实际连接行为仍由集成验收举证。脚本会 fail fast；成功退出只说明这些静态与回环检查在本次运行成立，不代替浏览器 E2E、备份恢复、SIGKILL、磁盘满、OOM、logrotate、SSH tunnel 或 reboot 验收。

安装 `deploy/logrotate/jinmoskin-market-staging` 时保持日志路径 `/var/log/jinmoskin/nginx-access.log` 与 `/var/log/jinmoskin/nginx-error.log` 一致。先使用隔离 state file 做 debug/force 演练，避免影响主机其他轮转配置。

## 10. Release 切换边界

已有 staging 使用 `deploy/scripts/switch-release.sh`，详细合同见运维手册。切换前必须有新的 immutable release 和配对 backup。脚本要求显式 `--activate` 或 `--rollback`、只读核对 live `schema_migrations` 与目标 release、原子替换 `current`，并保持服务原先 active/inactive 状态；active 时会重启并轮询 API loopback health。

普通切换要求目标 release 的 migration version/name/checksum 集合与 live `schema_migrations` **完全相等**；含任何未应用 migration 的目标会在 stop 或改 link 前被拒绝，因此普通 switch 不会借 startup 隐式升级 schema。schema-changing release 必须走独立维护流程：配对备份、停服、显式执行并验收 migration，再切换匹配 release。升级后旧 release 与新 migration 集不再完全相等，普通 link rollback 会 fail closed；需要回退时使用升级前配对 DB/storage restore 与匹配旧 artifact，不能把 symlink 当数据库 rollback。

备份、隔离恢复、切换和完整验证命令均不会自动 reboot。任何服务器 reboot 都是独立硬门：先确认不影响无关业务，再停止流程并取得用户当次明确确认；没有确认不得执行。

## 11. 正式域名/TLS 模板的独立边界

只有进入另一个明确授权的正式部署阶段，才可评审 `jinmoskin-market.conf.example` 和 `jinmoskin-market.service.example`。正式配置要求：

- HTTPS origin、`JINMOSKIN_SECURE_COOKIES=true`，且不设置 `JINMOSKIN_LOOPBACK_STAGING`；
- 有效证书、严格 origin TLS、经确认后才启用 HSTS；
- 公网入口、防火墙、CDN/real-IP 和速率限制单独审计；
- API 仍只监听 `127.0.0.1:3000`，Nginx 覆盖而不是追加不可信 forwarding headers；
- 正式凭据与 staging 凭据完全分离。

不得通过把 staging Nginx 改成公网 listener、给 `18080` 配域名或关闭 loopback opt-in 检查来“升级”为生产。

## 12. 部署前硬门

- 工作树与 release 三文件不含真实 secret、数据库、storage、backup、SSH key/config、日志或本地 E2E 临时数据。
- artifact 的 target、manifest、三文件 SHA-256、目标 OS/arch/libc 和专用 Node 绝对路径一致。
- release root-owned 且不可变；API 不可写 release/config/runtime；Nginx 只能读当前 published archive。
- staging 只监听 `127.0.0.1:3000` 与 `127.0.0.1:8080`，没有正式域名/TLS/Cloudflare 变更或公网入口。
- `JINMOSKIN_LOOPBACK_STAGING=true`、origin `127.0.0.1:18080`、API 3000、proxy trust、`Secure=false` 和 X-Accel 的整组约束同时成立。
- migration、回环 verification、隧道 E2E、权限、durable recovery、配对 backup/isolated restore、release rollback、logrotate、资源与故障演练必须分别有实际证据；未执行项保持未验证状态。
- 日志和交付记录不得包含密码/hash、Cookie、session/CSRF token、环境内容、完整 rights evidence、上传内容、私钥或长期明文客户端 IP。
- reboot 只有在用户当次明确确认后才允许，且所有脚本均不得自动 reboot、push 或修改 Cloudflare。

任一硬门未满足时停止部署或验收，不把 staging 描述为可公开访问，也不配置正式域名。
