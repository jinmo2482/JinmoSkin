# JinmoSkin Theme Market 运维手册

本文的主流程适用于**隔离 Linux staging**，不是正式域名/TLS 生产环境。staging 固定使用回环 Nginx、SSH tunnel 和专用 unit；现有正式模板仍使用另一组文件和 unit 名，不能交叉复制配置或凭据。本文记录脚本合同和验收步骤，不记录任何一次实际执行结果。

## 1. Staging 固定值与硬边界

```bash
SERVICE=jinmoskin-market-staging.service
DB=/var/lib/jinmoskin/data/jinmoskin.sqlite
STORAGE=/var/lib/jinmoskin/storage
RELEASE_ROOT=/opt/jinmoskin
BACKUP_ROOT=/var/backups/jinmoskin-staging
ENV_FILE=/etc/jinmoskin/market.env
NODE=/opt/jinmoskin/runtime/node-v22.23.1-linux-x64/bin/node
```

- API：`127.0.0.1:3000`。
- Nginx：`127.0.0.1:8080`。
- 浏览器：`http://127.0.0.1:18080`，经 `ssh -N -L 18080:127.0.0.1:8080 <staging-ssh-alias>` 访问。
- unit：`jinmoskin-market-staging.service`；staging 运维脚本不接受正式 `jinmoskin-market.service`。
- 环境文件：`/etc/jinmoskin/market.env`；不得打印、复制到 backup/restore 或与正式 `/etc/jinmoskin/market-api.env` 共用。
- 数据恢复点必须包含同一一致性窗口的 DB、themes 和 previews；不能直接复制 live `.sqlite`，也不能单独处理 WAL/SHM。
- `file_operations` 是跨 DB/文件系统的 durable intent，不是普通审计表；禁止手工编辑、伪造或清空。
- `themes` 中只有当前 published archive 对 Nginx 为 `0640`；其他 archive、所有 preview、DB、staging、trash 和 recovery 均保持私有。
- 所有 destructive 操作先解析并人工复核绝对路径。禁止 `chmod 777`、对 `/var/lib/jinmoskin` 做无边界递归删除、自动 reboot、自动 push 或修改 Cloudflare。

## 2. 日常只读检查

```bash
systemctl is-active "$SERVICE"
systemctl status "$SERVICE" --no-pager
curl --disable --fail --silent --show-error http://127.0.0.1:3000/api/health
curl --disable --fail --silent --show-error http://127.0.0.1:8080/api/health
sudo nginx -t
sudo ss -H -lnt | grep -E ':(3000|8080)$'
df -h /var/lib/jinmoskin /opt/jinmoskin /var/backups/jinmoskin-staging
df -i /var/lib/jinmoskin
```

3000 与 8080 应分别只出现一个 `127.0.0.1` listener。任何 `0.0.0.0`、`[::]`、公网 80/443 或其他意外 listener 都是停止条件。不要仅因 health 返回 200 就忽略 listener、权限、Origin、Cookie 或 X-Accel 边界。

数据库只读检查：

```bash
sudo -u jinmoskin sqlite3 -init /dev/null -readonly "$DB" \
  "PRAGMA integrity_check; PRAGMA foreign_key_check; PRAGMA journal_mode;"
sudo -u jinmoskin sqlite3 -init /dev/null -readonly "$DB" \
  "SELECT COUNT(*) FROM file_operations;"
```

输出必须依次证明 `integrity_check` 返回唯一的 `ok`、`foreign_key_check` 无行、`journal_mode` 返回 `wal`，且 intent 查询返回 `0`。`foreign_keys`、`synchronous` 和 busy timeout 都是连接级设置，新开的 sqlite3 进程不能证明 live API 连接；由已验证的 immutable 应用代码、精确 root-only 环境合同和实际 API 集成测试共同举证。不要在服务运行时删除 WAL/SHM。`PRAGMA wal_checkpoint(PASSIVE)` 只是低峰维护手段，不是 backup；`VACUUM` 需要明确维护窗口和额外磁盘预算。

## 3. 一体化 Linux verification

只有当仓库 checkout 本身已先安装为 root-owned、所有祖先均不可由 group/other 写入的受信树时才可执行：

```bash
npm run market:verify-linux
```

安装后的 release package 没有 npm scripts，服务器上直接执行：

```bash
sudo /opt/jinmoskin/current/deploy/scripts/verify-linux.sh
```

脚本会 fail fast，并检查：

- systemd unit 与 Nginx syntax，loaded unit 路径精确、无 drop-in 且无需 daemon-reload；loaded User/Group/UMask/WorkingDirectory 也必须精确匹配 staging 合同；
- staging service active，稳定 MainPID 的实际进程 identity/argv/cwd 使用批准的 Node 与当前 immutable release；
- `current` 解析到 `/opt/jinmoskin/releases/*` 且 API 用户不可写；
- 3000/8080 恰好是 IPv4 loopback listener；
- API 与 Nginx 两层 health；
- data/storage/environment file 和 SQLite sidecar 权限，环境文件恰好为受控 15 键与固定 staging 值；
- Nginx 不可读 DB、preview、private archive 或环境文件，也不可写 storage/published archive；
- DB integrity、无 FK violation、WAL、七张必需表和 `file_operations=0`；连接级 foreign_keys/FULL/busy timeout 不由新 sqlite3 连接伪证明；
- storage 没有 symlink、hardlink 或特殊类型，staging/trash/recovery 为空，新文件受 `UMask=0077` 约束；
- 当前 published archive 可由 Nginx 读取，draft/withdrawn archive 不可读；
- systemd memory/task 指标可读取。

脚本输出“passed”只能解释为本次列出的检查成功退出。它不覆盖 SSH tunnel/浏览器 E2E、Cookie/Origin/CSRF、X-Accel 下载字节、目录 fsync 故障注入、SIGKILL、磁盘满、OOM、backup/restore、logrotate、release rollback 或 reboot；这些必须单独执行并留存脱敏证据。

## 4. Release 安装与切换

release 先用部署指南中的 `install-release.sh` 安装为全新、root-owned、不可变目录。切换前必须创建配对 staging backup，并保留当前 release。

所有 root 运维脚本必须从 root-owned、所有祖先均不可由 group/other 写入的 bootstrap 树或 immutable release 执行，不能 `sudo` 运行 `/tmp` 或部署账号可写 checkout 中的脚本。

激活：

```bash
sudo JINMOSKIN_NODE_BINARY="$NODE" \
  /opt/jinmoskin/current/deploy/scripts/switch-release.sh \
  --activate /opt/jinmoskin/releases/<new-release-id>
```

回滚：

```bash
sudo JINMOSKIN_NODE_BINARY="$NODE" \
  /opt/jinmoskin/current/deploy/scripts/switch-release.sh \
  --rollback /opt/jinmoskin/releases/<previous-release-id>
```

脚本合同：

- 必须显式选择 `--activate` 或 `--rollback`；rollback 需要已有 current，且目标必须不同。
- 目标及当前旧 release 都必须在 `/opt/jinmoskin/releases/` 下，是 root-owned、不可由 group/world/API 用户写入且无 symlink/hardlink/device/socket/pipe 等危险 entry 的真实目录；二者都在 stop/link 变更前完整核对 manifest/tree。
- 根 `release-manifest.json` 必须存在。脚本精确核对 manifest 中每个 payload 文件的大小/SHA-256，并拒绝多余或缺失文件。
- 脚本只读比较 live `schema_migrations` 与目标 release 内编译 migration 的 version/name/checksum；不执行 `migrate-cli`，不直接更新或删除 DB/storage。
- `current` 通过临时 symlink 加 `mv -Tf` 原子切换。
- 原 service active 时，脚本 stop、切换、start 并轮询 `127.0.0.1:3000/api/health`；原 service inactive 时保持 inactive。
- 失败时尝试恢复原 link 与原 service 状态。该恢复不删除 DB/storage，也不是数据库恢复。

普通 switch 要求目标 migration 集与 live 已应用集合精确相等；新 release 含任何未应用 migration 时会在 stop/link 变更前拒绝。因此 schema 变更是独立维护流程：

1. schema-changing release 必须先做配对 backup 和兼容性评审，显式停止 service；
2. 保持旧 `current` 不变，用目标 immutable release 内的 `packages/market-core/dist/migrate-cli.js`、专用 `$NODE`、服务用户和 `umask 0077` 执行 migration 并验收；此时绝不能重新启动旧 release；
3. 再用当前受信 switch 脚本切换到 migration 集已与 DB 精确匹配的目标 release；service 原为 inactive，所以 switch 仍保持 inactive，验收 link 后再显式 start；
4. 升级后旧 release 会因 migration 集不匹配而拒绝普通 link rollback；从同一升级前恢复点恢复 DB/storage 后再启动匹配的旧 artifact；
5. 禁止手写 `schema_migrations`、借 startup 隐式升级或执行未经设计的 down migration。

首次没有 live DB 的 bootstrap 只能在 service inactive、`current` 与 DB/WAL/SHM 全部不存在时，从**目标 release**执行显式 `--activate` 创建 `current`；必须显式传入专用 Node，操作保持 service inactive：

```bash
TARGET=/opt/jinmoskin/releases/<first-release-id>
sudo JINMOSKIN_NODE_BINARY="$NODE" \
  "$TARGET/deploy/scripts/switch-release.sh" --activate "$TARGET"
```

随后按部署指南从操作者机器用 SSH stdin 直送完整环境给 `install-staging-config.sh`，不在服务器创建临时明文 env；完成首次 migration、daemon reload 与验证后才允许 enable/start。

## 5. 配对 staging backup

标准命令：

```bash
sudo JINMOSKIN_NODE_BINARY="$NODE" \
  /opt/jinmoskin/current/deploy/scripts/backup-staging.sh \
  /var/backups/jinmoskin-staging/<new-backup-id>
```

目标必须是 `/var/backups/jinmoskin-staging/` 下的全新一级目录；脚本拒绝覆盖。它固定读取 live DB、storage 和 `jinmoskin-market-staging.service`，且只接受 root-owned、不可由 group/world 写入、版本为 `22.23.1` 或 `24.18.0` 的受信 Node 路径。`JINMOSKIN_NODE_BINARY` 只是非秘密的绝对 runtime 路径，不要把 secret 放入该变量或命令行。

backup 行为：

1. 记录 service 原先 active/inactive 状态；active 时短暂停止 API，inactive 时不启动它。
2. 拒绝 unsafe storage entry、非零 `file_operations`、非空 staging、trash 或 recovery。
3. 通过 SQLite `.backup` 创建 DB 副本，执行 `integrity_check` 和 foreign-key check；不复制活动 DB/WAL 文件。
4. 从备份 DB 生成 version/object inventory，逐条核对 archive/preview 路径、size 和 SHA-256，并只复制 DB 中配对的对象。
5. 生成有界的 `manifest.json` 与 detached `manifest.json.sha256`，再复核全树没有多余/缺失/危险类型。
6. 将目录/文件收紧为 root-only `0700/0600`，原子提交到目标名。
7. 成功或失败都恢复 service 原状态；失败清理脚本自己的 partial work tree，但不删除既有 backup。

只有脚本成功退出且备份之后在隔离路径完成真实 restore/业务验证，才可把它视为可用恢复点。异机副本应加密、限制访问、在目标端重新核对 hash，并有数量/总字节/最老恢复点保留策略。

## 6. 只恢复到隔离新路径

标准命令：

```bash
sudo JINMOSKIN_NODE_BINARY="$NODE" \
  /opt/jinmoskin/current/deploy/scripts/restore-staging.sh \
  /var/backups/jinmoskin-staging/<backup-id> \
  /var/lib/jinmoskin-restore-<new-restore-id>
```

restore 脚本有意不提供“覆盖 live”模式：

- source 必须是 allowlist 下真实、非 symlink backup，且 `/var/backups`、backup root、备份目录与整棵内容均为 root-owned、group/other 不可写、无特殊类型、hardlink 或跨文件系统 entry；target 必须是全新的 `/var/lib/jinmoskin-restore-*`。
- `/var/lib/jinmoskin` 及其任何子路径永远不是合法 target。
- 在创建 target 前，先验证 detached manifest hash、每个 DB/storage hash、文件集合和 filesystem type。
- 复制后再次执行 SQLite integrity、foreign-key、必需表、`file_operations=0` 和全文件 hash 检查。
- 最终只生成隔离的 `data/`、`storage/` 与 root-only `backup-manifest.json`。脚本先在服务账户仍不能遍历 data/storage 时完成 chmod 与内容复验：全部 restored archive 保持 `0600`，preview/DB 同样私有；复验后才 chown descendants，并最后交接 data/storage 顶层目录。
- 脚本不读取、复制、生成或修改 `/etc/jinmoskin/market.env`，不 stop/start/switch service，不 mount，也不 reboot。
- 失败时只清理本次由脚本创建且仍匹配 `/var/lib/jinmoskin-restore-*` 的 partial target。

应用的 loopback staging 合同会拒绝替代 DB/storage 路径或替代 API 端口，因此不能靠修改 env 创建“另一套端口/路径”的恢复实例。真实 restored-copy 验收必须在独立维护窗口中保持原 service 停止，把恢复副本的 `data` 与 `storage` 分别以受控 bind mount 覆盖到精确的 `/var/lib/jinmoskin/data` 和 `/var/lib/jinmoskin/storage` mountpoint，再启动同一个 staging unit/Nginx 链路。原 live 目录只被 mount 隐藏，不能移动、删除或写入；挂载前后都要核对 source/target 的解析路径、filesystem/mount 状态和 service 状态。

恢复副本首次启动的 permission reconciliation 只把 DB 当前 published archive 提升为 `0640`。验证 theme/version/rights/audit/download、对象 SHA-256、权限和 X-Accel 后，必须先停止 service，再按精确反向顺序 unmount；确认两个 mount 均已消失、原 live DB/storage 重新可见且完整后，才重启原 staging 并复验。任一步失败都保持 service 停止并人工恢复 mount 状态。bind mount 验收、替换 live 数据、清理已验证恢复副本或替换配置都是单独受控变更，restore 脚本本身不授权这些动作。

## 7. Migration 与 durable recovery

首次或维护窗口中的显式 migration：

```bash
sudo -u jinmoskin /bin/bash -p -c '
  set -Eeuo pipefail
  umask 0077
  exec /usr/bin/env -i \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    JINMOSKIN_DATABASE_PATH="$1" "$2" "$3"
' jinmoskin-migrate \
  "$DB" "$NODE" /opt/jinmoskin/current/packages/market-core/dist/migrate-cli.js
```

runner 可重复执行；未知更高 schema、历史 checksum 改变或不匹配时 fail closed。服务启动也会执行同一 migration 集，然后按顺序：

1. 初始化安全 storage 目录；
2. 重放 `file_operations`；
3. 清理 staging；
4. 重新协调 archive 权限，使只有当前 published archive 为 Nginx-readable。

SIGKILL/rename/DB commit 故障演练只能在隔离 staging 数据上做。每个注入点之后检查 intent、DB/object 配对、孤儿文件、staging/trash、权限和 health。不要通过手工删 intent/trash 让检查“变绿”；恢复失败应保留事故状态并 fail closed。

## 8. SSH tunnel 与业务验证

在操作者本机启动：

```bash
ssh -N -L 18080:127.0.0.1:8080 <staging-ssh-alias>
```

浏览器与 E2E 只使用：

```text
http://127.0.0.1:18080
http://127.0.0.1:18080/api/health
```

必须经完整链路验证 login、`HttpOnly; SameSite=Strict; Path=/api/admin` Cookie、精确 Origin、CSRF、上传、rights gate、publish、preview、X-Accel download、hash/count、withdraw、draft delete 和 audit。staging Cookie 因显式回环 opt-in 没有 `Secure`；Cookie 不按端口隔离，验收期间应使用专用浏览器 profile 且不同时运行不受信的 `127.0.0.1` HTTP 服务。若在其他 production 配置中观察到 `Secure` 缺失，应立即停止。

测试后先 logout 并清除该 origin 的站点数据，再终止 tunnel，并检查没有遗留 `ssh -N`/端口转发进程。不要把 tunnel alias 配置、主机地址或私钥加入仓库或日志。

## 9. 日志与 logrotate

```bash
sudo journalctl -u "$SERVICE" --since "1 hour ago" --no-pager
sudo tail -n 200 /var/log/jinmoskin/nginx-access.log
sudo tail -n 200 /var/log/jinmoskin/nginx-error.log
```

允许记录 request ID、规范 route/URI、status、耗时、字节和无敏感错误码。禁止密码/hash、Cookie、session/CSRF token、Authorization、环境文件/secret、完整 evidence、上传二进制、原始 query、stack/SQL/绝对数据路径和长期明文客户端 IP。

staging logrotate 模板为 `deploy/logrotate/jinmoskin-market-staging`：daily、最多 7 份/7 天、20 MiB、压缩，并只向现有 Nginx master 发送 USR1。安装前先核对 Nginx 用户/组与日志路径。使用独立 state file 演练，不影响主机其他日志：

```bash
state_file=$(mktemp /tmp/jinmoskin-logrotate.XXXXXXXX)
sudo logrotate --debug --state "$state_file" /etc/logrotate.d/jinmoskin-market-staging
rm -f -- "$state_file"
```

`--debug` 不代表实际轮转成功；如需 force 演练，使用专门的测试日志和独立 state，不对生产/无关日志执行。

## 10. 凭据与 session 事件

正常过期 session 由应用清理。不要以 SQL 手工清理代替日常逻辑。凭据泄露时：

1. 阻断管理员写入口；
2. 通过 root-only 渠道生成新的 staging password hash 与 session secret；
3. 保留必要的脱敏事故证据；
4. 在维护窗口撤销 `admin_sessions`，替换环境文件并重启 API；
5. 验证旧 Cookie 失效、登录限速/Origin/CSRF 仍成立；
6. 不输出旧值或新值。

正式凭据与 staging 凭据不得复用。环境文件不属于 release、backup manifest 或 restore copy。

## 11. 主题下架与 storage 清理

优先通过管理员 UI，或对应环境中有效的管理员 session + CSRF 调用管理 API withdraw。完成后检查公共列表、详情、preview 和 download 不可见，direct internal path 仍被拒绝，archive/audit 保留，archive 模式已回到 `0600`。

不要用 SQL 模拟 withdraw，不要直接删除已发布 archive，也不要手工清 trash。staging 由正常请求和 startup recovery 清理；出现残留时先检查 `file_operations`、所有权、只读挂载、磁盘/I/O 和应用日志。无上下文递归清理会破坏 durable recovery 证据。

## 12. 磁盘、内存与 1 GB 主机

```bash
df -h /var/lib/jinmoskin /opt/jinmoskin /var/backups/jinmoskin-staging
df -i /var/lib/jinmoskin
sudo du -xsh /var/lib/jinmoskin/* /opt/jinmoskin/releases/* /var/backups/jinmoskin-staging/*
free -h
systemctl show "$SERVICE" \
  -p MemoryCurrent -p MemoryPeak -p MemoryHigh -p MemoryMax -p TasksCurrent -p OOMPolicy
sudo journalctl -k --since "24 hours ago" | grep -Ei 'oom|out of memory|killed process'
```

- 共享 staging unit 起点为 V8 heap 192 MiB、`MemoryHigh=256M`、`MemoryMax=320M`、`MemorySwapMax=64M`、`VIPS_CONCURRENCY=1`、`UV_THREADPOOL_SIZE=2`、单 API 实例；这些是保护上限而不是容量预留，仍须按主机实际可用内存持续监控。
- Sharp/libvips native memory 不完全受 V8 heap 约束；上传校验必须串行，下载必须走 Nginx X-Accel。
- 监控 DB/WAL、objects、staging/trash/recovery、journal/Nginx logs、backup、旧 release、磁盘 bytes 和 inode。
- 磁盘满测试只能在可销毁的小型独立文件系统中进行；不得填满根分区。结束后必须确认 mount、loop device、loop file 和测试配置均清理。
- OOM/MemoryHigh 异常时先关闭管理员上传/发布，保留公共静态/下载能力，并验证 service 恢复、DB/storage integrity 与 intent；不要只提高 MemoryMax。

## 13. Restart、reload 与 reboot 确认门

API restart 和 Nginx reload 仍需先检查它们只影响 staging 配置：

```bash
sudo systemctl restart "$SERVICE"
sudo nginx -t
sudo systemctl reload nginx
```

每次之后复核 service、health、loopback listeners、`file_operations`、published download 和日志。

**服务器 reboot 不属于任何脚本或普通验收命令。** 在执行前必须：

1. 只读确认服务器没有会受影响的无关业务；
2. 保存当前 service/Nginx/listener/mount/loop device/disk/intent 状态；
3. 停止流程，向用户说明影响与恢复检查；
4. 等待用户对这一次 reboot 的明确确认。

没有明确确认不得执行 reboot。确认后也应由操作者单独发起，重连后检查 systemd/Nginx 自动启动、两处 loopback listener、health、数据、下载、权限、intent、mount/loop device 和日志；不要把 reboot 成功预写进报告。

## 14. 正式域名/TLS 运维是另一套流程

正式模板使用 `jinmoskin-market.service`、HTTPS/Secure Cookie、证书/HSTS、80/443 与独立环境文件。它不使用 `JINMOSKIN_LOOPBACK_STAGING`、18080 SSH tunnel 或 staging log paths。正式部署还需单独评审 DNS/Cloudflare、origin TLS、real-IP、防火墙、证书续期、公开容量和隐私保留策略。

不得把本手册中的回环 `Secure=false`、staging unit、staging backup root 或 SSH tunnel 直接移植到正式域名。反过来，也不得在隔离 staging 安装正式 Nginx server blocks。

## 15. 最低演练清单

- 每次 release：三文件/manifest、immutable install、配对 backup、schema 兼容、atomic switch、两层 health、tunnel E2E、权限/X-Accel、日志与资源。
- 每日：service、listener、health、disk/inode、DB/WAL、intent、staging/trash、OOM/busy、backup 结果。
- 每周：新配对 backup、异机 hash、isolated restore、session/log retention、旧 release/backup 容量。
- 每个 release candidate：SIGKILL/durable recovery、目录 fsync、独立磁盘满、OOM/MemoryMax、并发 Nginx 下载、logrotate、activate/rollback。
- reboot：仅在独立确认门通过且用户当次明确批准后执行。

没有实际 isolated restore 与业务校验记录的 backup，不视为可用；没有实际执行证据的演练，不写成“通过”。
