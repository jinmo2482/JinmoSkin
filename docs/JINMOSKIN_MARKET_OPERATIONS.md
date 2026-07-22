# JinmoSkin Theme Market 运维手册

适用目标：单机 Nginx + systemd + Node + SQLite，1 vCPU / 1 GB RAM。本文中的路径与 unit 名是示例；执行前必须在测试机确认绝对路径。不要连接未授权生产环境，不要把真实 secret、Cookie 或备份内容粘贴到工单/聊天。

## 1. 固定路径与原则

```bash
SERVICE=jinmoskin-market.service
DB=/var/lib/jinmoskin/data/jinmoskin.sqlite
STORAGE=/var/lib/jinmoskin/storage
RELEASE_ROOT=/opt/jinmoskin
BACKUP_ROOT=/var/backups/jinmoskin
```

- SQLite 由 Node 内置 `node:sqlite` 访问；`sqlite3` CLI 只用于受控运维。
- DB 使用 foreign keys、WAL、`synchronous=FULL`、busy timeout、显式 checksum migration。不要修改已经应用的 migration。
- 运行中不能直接 `cp` 单个 `.sqlite`，也不能单独复制/删除 `-wal`、`-shm`。
- themes/previews 是不可变对象；staging 是临时区；withdraw 不删除 archive。`file_operations` 是 upload/delete 的持久恢复意图，启动时会先重放它，再清理 staging；不要手工修改该表或单独清空 trash。
- 单个主题最多 32 个版本，version 最多 64 bytes；这是确保对象路径及 delete intent 有界的 MVP 存储契约，不要用 SQL 绕过。
- 管理状态变更优先走管理员 API/UI，从而保留事务、发布门和审计日志；不要直接改业务表。
- 每次恢复或 schema 回滚都使用**同一恢复点**的 DB、themes、previews 和匹配 artifact。

## 2. 日常检查

```bash
systemctl is-active "$SERVICE"
systemctl status "$SERVICE" --no-pager
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
sudo nginx -t
df -h /var/lib/jinmoskin /opt/jinmoskin /var/backups/jinmoskin
df -i /var/lib/jinmoskin
```

数据库只读检查：

```bash
sudo -u jinmoskin sqlite3 -readonly "$DB" \
  "PRAGMA foreign_keys=ON; PRAGMA quick_check; PRAGMA foreign_keys; PRAGMA journal_mode;"
```

预期依次包含 `ok`、`1`、`wal`。health 失败时先按 request ID 查日志；不要开启会返回路径、SQL 或环境变量的 debug 错误响应。

## 3. 发布前 migration

migration 可能使旧 artifact 无法读取新 schema，因此顺序必须固定：

1. 验证新 artifact、Node 版本和校验和。
2. 对当前 DB 做 online backup，并制作配对 storage recovery set。
3. 停 API，保留 Nginx 静态维护页或明确 503。
4. 原子切换 `/opt/jinmoskin/current` 到新 release。
5. 用**新 release** migration runner 执行 migration。
6. 启动 API，检查 health、migration 日志、公共列表、管理员 session 和下载。
7. 观察稳定后才移除上一 release/recovery set。

```bash
sudo systemctl stop "$SERVICE"
sudo -u jinmoskin env \
  JINMOSKIN_DATABASE_PATH="$DB" \
  /usr/bin/node /opt/jinmoskin/current/packages/market-core/dist/migrate-cli.js
sudo systemctl start "$SERVICE"
```

runner 可重复执行；发现未知新 schema 或 migration checksum 改变会 fail closed。失败时不要手写 `schema_migrations` 欺骗 runner。保持服务停止，按第 6 节恢复升级前 recovery set 和匹配旧 artifact。

## 4. SQLite 在线备份

SQLite online backup API 能在服务运行和 WAL 有写入时得到一致快照。下面使用 CLI 的 `.backup`，而不是复制活动 DB 文件：

```bash
stamp=$(date -u +%Y%m%dT%H%M%SZ)
sudo install -d -o root -g root -m 0700 "$BACKUP_ROOT"
tmp="$BACKUP_ROOT/jinmoskin-$stamp.sqlite.tmp"
final="$BACKUP_ROOT/jinmoskin-$stamp.sqlite"

sudo sqlite3 -readonly "$DB" <<SQL
.timeout 5000
.backup '$tmp'
SQL
sudo chmod 0600 "$tmp"
sudo sqlite3 -readonly "$tmp" "PRAGMA integrity_check;"
sudo mv "$tmp" "$final"
sudo sh -c "cd '$BACKUP_ROOT' && sha256sum '$(basename "$final")' > '$(basename "$final").sha256'"
```

只有 `integrity_check` 输出精确 `ok` 才视为成功。定期把加密备份复制到不同故障域，并在目标端再次核对 hash。备份保留策略应同时限制数量、总字节和最老恢复点。

`PRAGMA wal_checkpoint(PASSIVE)` 可在低峰帮助回收 WAL，但不是备份：

```bash
sudo -u jinmoskin sqlite3 "$DB" \
  "PRAGMA busy_timeout=5000; PRAGMA wal_checkpoint(PASSIVE);"
```

不要在服务运行时删除 WAL/SHM。`VACUUM` 会持有锁并需要额外磁盘，1 GB/小磁盘主机只应在明确维护窗口和足够空间下运行。

## 5. storage 备份与完整 recovery set

仅做 DB online backup 不包含 `.ocskin` 和 preview。为了避免上传/删除跨 DB 与文件系统产生时间差，完整 recovery set 应短暂停止 API：

```bash
stamp=$(date -u +%Y%m%dT%H%M%SZ)
set="$BACKUP_ROOT/recovery-$stamp"
sudo install -d -o root -g root -m 0700 "$set/storage/themes" "$set/storage/previews"

sudo systemctl stop "$SERVICE"
abort_recovery_set() {
  echo "ABORT: $1" >&2
  sudo systemctl start "$SERVICE"
  exit 1
}
if ! intents=$(sudo sqlite3 -readonly "$DB" "SELECT COUNT(*) FROM file_operations;"); then
  abort_recovery_set "could not read durable file operations"
fi
case "$intents" in
  ''|*[!0-9]*) abort_recovery_set "invalid durable file operation count" ;;
esac
if ! residual=$(sudo find "$STORAGE/staging" "$STORAGE/trash" -mindepth 1 -print -quit); then
  abort_recovery_set "could not inspect staging and trash"
fi
if [ "$intents" -ne 0 ] || [ -n "$residual" ]; then
  abort_recovery_set "unresolved file operation, staging, or trash state"
fi
sudo sqlite3 -readonly "$DB" ".backup '$set/jinmoskin.sqlite'"
sudo chmod 0600 "$set/jinmoskin.sqlite"
sudo sqlite3 -readonly "$set/jinmoskin.sqlite" "PRAGMA integrity_check;"
sudo rsync -a --numeric-ids "$STORAGE/themes/" "$set/storage/themes/"
sudo rsync -a --numeric-ids "$STORAGE/previews/" "$set/storage/previews/"
sudo sh -c "cd '$set' && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS"
sudo systemctl start "$SERVICE"
```

不要把 staging 当成可恢复数据；正常上传无论成功失败都会清理它。标准 recovery set 必须在 `file_operations=0` 且 staging/trash 为空时创建；若不为空，先启动同一 artifact 让 startup recovery 完成，再停服重查，不能手工清表或删 trash。仍无法恢复时转入事故流程，把 DB intent 与对应 trash 成套保留并在 recovery manifest 说明，不能制作普通 recovery set。trash 不能用无上下文的递归备份替代业务恢复。

大型 storage 可用文件系统快照或增量 rsync 缩短停机，但必须演练“快照 DB 与对象一致”的提交点。对象不可变有利于增量备份，不代表任意时间的 DB/storage 两份复制天然一致。

## 6. 恢复演练

恢复是破坏性操作，只能在服务停止时进行。先确认 recovery set 的 hash、DB integrity、版本和目标绝对路径；不要把 staging/trash 从旧事故状态混入新恢复点。

```bash
set=/var/backups/jinmoskin/recovery-<UTC-stamp>
stamp=$(date -u +%Y%m%dT%H%M%SZ)
restore="$STORAGE.restore-$stamp"

sudo systemctl stop "$SERVICE"
sudo sh -c "cd '$set' && sha256sum -c SHA256SUMS"
sudo sqlite3 -readonly "$set/jinmoskin.sqlite" "PRAGMA integrity_check;"

sudo install -d -o jinmoskin -g jinmoskin-download -m 2750 \
  "$restore/themes" "$restore/previews"
sudo install -d -o jinmoskin -g jinmoskin-download -m 0700 \
  "$restore/staging" "$restore/trash"
sudo rsync -a --delete "$set/storage/themes/" "$restore/themes/"
sudo rsync -a --delete "$set/storage/previews/" "$restore/previews/"
sudo find "$restore" ! -type d ! -type f -print
sudo chown -R jinmoskin:jinmoskin-download "$restore"
sudo find "$restore/themes" "$restore/previews" -type d -exec chmod 2750 {} +
sudo find "$restore/themes" "$restore/previews" -type f -exec chmod 0640 {} +

sudo install -o jinmoskin -g jinmoskin-download -m 0600 \
  "$set/jinmoskin.sqlite" "$DB.restore-$stamp"
sudo sqlite3 -readonly "$DB.restore-$stamp" "PRAGMA integrity_check;"
```

上面的异常类型检查必须没有输出。完成所有验证后才交换路径；先把当前 DB/WAL/SHM 作为一组保留，而不是只移动 DB 后删除它的 WAL：

```bash
sudo mv "$STORAGE" "$STORAGE.before-$stamp"
sudo mv "$restore" "$STORAGE"
before="$BACKUP_ROOT/pre-restore-$stamp"
sudo install -d -o root -g root -m 0700 "$before"
sudo sh -c 'for file in "$1" "$1-wal" "$1-shm"; do [ ! -e "$file" ] || mv -- "$file" "$2/"; done' sh "$DB" "$before"
sudo mv "$DB.restore-$stamp" "$DB"
```

切回与该 schema 匹配的 artifact，运行其幂等 migration，然后启动并验证：

```bash
sudo systemctl start "$SERVICE"
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
sudo journalctl -u "$SERVICE" --since "5 minutes ago" --no-pager
```

还必须抽查公开列表、preview、archive 下载/hash、下架主题不可见和管理员审计。失败时保持服务停止，将 `.before-<stamp>` 路径原子换回；不要在未知状态反复启动。演练完成且保留期结束前不要删除 before 副本。

## 7. 日志查看与隐私

```bash
sudo journalctl -u "$SERVICE" -n 200 --no-pager
sudo journalctl -u "$SERVICE" --since "2026-01-01 00:00:00 UTC" --until "2026-01-01 01:00:00 UTC"
sudo journalctl -u nginx -n 100 --no-pager
sudo tail -n 100 /var/log/nginx/jinmoskin-market-error.log
```

使用 UTC 时间、request ID、route、HTTP status、耗时、动作类型和内部主题 ID 关联事件。Nginx 示例的 `jinmoskin_privacy` access format 不记录 client IP、原始 `$request`/`$request_uri`、query、Cookie、User-Agent 或 referrer；内存中的限速 zone 不写入磁盘。日志不得包含管理员密码、Cookie、session/CSRF token、环境变量、完整 rights evidence、上传文件内容、绝对 storage 路径或长期明文 IP。向他人提供日志前再次脱敏。

将 `deploy/logrotate/jinmoskin-market` 审核后安装到 `/etc/logrotate.d/jinmoskin-market`；示例至少按日轮换，达到 20 MiB 可提前轮换，最多保留 7 份/7 天并压缩。错误日志仍可能在故障行中携带短期网络信息，必须 root/adm 限权、使用最短实际保留期且不得导出原文。同步配置 journald 总量/保留上限并监控 `journalctl --disk-usage`。临时提高 log level 时要有到期时间，且生产错误响应仍不能返回 stack/SQL/path。

## 8. session 清理与凭据事件

应用 session 有明确 expiry，数据库只保存 HMAC/hash。过期清理应由 API 正常流程执行；手工维护可用短事务，并先在线备份：

```bash
sudo -u jinmoskin sqlite3 "$DB" \
  "PRAGMA busy_timeout=5000; BEGIN IMMEDIATE; DELETE FROM admin_sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now'); SELECT changes(); COMMIT;"
```

密码/session secret 疑似泄露时：

1. 暂停管理员入口或停止 API；
2. 离线生成新的管理员 password hash 和独立 session secret；
3. 安全更新 root-only EnvironmentFile；
4. 清空全部 server-side session；
5. 重启 API，确认旧 Cookie 失效，再检查 audit/log。

撤销全部 session：

```bash
sudo -u jinmoskin sqlite3 "$DB" \
  "PRAGMA busy_timeout=5000; BEGIN IMMEDIATE; DELETE FROM admin_sessions; SELECT changes(); COMMIT;"
```

不要把 token 作为 query string 或日志字段。轮换 session secret 后保留旧 session 行没有价值，应显式清理。

## 9. staging 清理

正常请求会在 `finally` 清理随机 staging 目录；API 启动时也会先恢复 `file_operations`，然后清理全部 staging。残留通常表示恢复未能完成、文件系统错误，或服务尚未运行新版本。先检查启动日志及 `file_operations` 状态；只有在 API 已停止、确认没有活动上传和未完成持久意图后才人工处理：

```bash
sudo systemctl stop "$SERVICE"
sudo realpath "$STORAGE/staging"
sudo find "$STORAGE/staging" -xdev -mindepth 1 -maxdepth 1 -mmin +120 -print
```

确认输出都位于精确 staging root 后，才删除列出的一级残留目录/文件，绝不删除 staging root、themes、previews 或 trash：

```bash
sudo find "$STORAGE/staging" -xdev -mindepth 1 -maxdepth 1 -mmin +120 \
  -exec rm -rf -- {} +
sudo systemctl start "$SERVICE"
```

若删除失败，先查所有权、只读挂载、磁盘/I/O 错误、`file_operations` 和 audit；不要用放宽整个 storage 权限解决。trash 必须由业务删除/回滚语义处理，不能套用上述 staging 命令，也不能在恢复意图存在时人工清空。

## 10. 紧急下架主题

优先使用管理员 UI 的“下架”，或经已有 Secure Cookie + CSRF 的：

```text
POST /api/admin/themes/:id/withdraw
```

操作后确认：

- 主题状态为 `withdrawn`，audit log 有对应动作；
- `/api/themes` 不再列出；详情、preview 和 download 对公众不可见；
- 直接访问 `/_protected/themes/...` 仍为 404；
- archive 保留，便于审计和以后受控恢复。

不要直接删除已发布 archive，也不要用 SQL 模拟 withdraw。若 API 不可信或无法执行状态机，先在 Nginx 临时阻断相关公共路由/停止 API，再修复服务；记录事故时间与影响面。

## 11. 发布回滚

### 无 schema 变化

```bash
sudo systemctl stop "$SERVICE"
previous=/opt/jinmoskin/releases/<previous-release-id>
sudo ln -s "$previous" /opt/jinmoskin/current.rollback
sudo mv -Tf /opt/jinmoskin/current.rollback /opt/jinmoskin/current
sudo systemctl start "$SERVICE"
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
sudo nginx -t && sudo systemctl reload nginx
```

### 有不兼容 migration

保持服务停止，先切回旧 artifact，再按第 6 节恢复升级前的**配对** DB/storage recovery set。不要试图执行未设计的 down migration，也不要让旧进程打开新 schema。

回滚成功标准不是 `systemctl active`，而是 health、公共列表、管理员认证、下载计数、X-Accel、下架规则和日志均正常。

## 12. 磁盘、内存与 1 GB 主机

```bash
df -h /var/lib/jinmoskin /opt/jinmoskin /var/backups/jinmoskin
df -i /var/lib/jinmoskin
sudo du -xsh /var/lib/jinmoskin/* /opt/jinmoskin/releases/* /var/backups/jinmoskin/*
free -h
systemctl show "$SERVICE" -p MemoryCurrent -p MemoryPeak -p MemoryHigh -p MemoryMax -p TasksCurrent
sudo journalctl -k --since "24 hours ago" | grep -Ei 'oom|out of memory|killed process'
sudo journalctl --disk-usage
```

建议在磁盘 70% 预警、85% 阻断上传/立即处理，并同时观察 inode。删除前先区分 immutable objects、有效 recovery sets、release、staging 和日志；绝不因为磁盘紧张直接递归清空 `/var/lib/jinmoskin`。

1 GB 目标注意事项：

- systemd 示例设置 V8 heap 384 MiB、`MemoryHigh=560M`、`MemoryMax=700M`，为 Nginx、SQLite cache、journald 和 OS 留余量；值必须经真实压测调整。
- Sharp/libvips native memory 不完全受 V8 heap 限制。当前上传验证串行化，但单个恶意图片仍可能带来 CPU/native-memory 峰值。
- 不运行 Node cluster，不部署常驻图片处理 worker/批量缩略图队列，不同时做多个上传，不在服务器执行 `npm ci`/Vite build、大型压缩或全量 checksum。
- `.ocskin` 由 Nginx internal send；不要让 Node 缓冲生产下载。
- `VIPS_CONCURRENCY=1`、`UV_THREADPOOL_SIZE=2` 和单 API 实例适合 1 vCPU 起点；负载测试后再改。
- 若 MemoryHigh 持续触发、出现 OOM 或 event-loop 延迟，先关闭管理员上传/发布入口并保留公共静态/下载能力，再分析；不要简单提高到耗尽整机。
- 控制 WAL、journald、Nginx logs、staging、trash、backup 与旧 release 的保留量。备份复制/校验安排在低峰。
- swap 只能缓冲瞬时压力，不能替代边界；如平台策略允许，需监控 swap-in 延迟和 secret/备份的磁盘加密。

## 13. 最低演练周期

- 每次部署：online DB backup、migration/health、下载/withdraw smoke、内存和 5xx 观察。
- 每日：health、磁盘/inode、备份结果、staging 残留、OOM/SQLite busy。
- 每周：配对 recovery set、异机 hash 校验、session 过期量、日志保留检查。
- 每个 release candidate：从零恢复到隔离主机、旧 artifact 回滚、磁盘满、DB busy、服务强杀、Linux 目录 fsync/掉电恢复、单上传内存峰值和并发 Nginx 下载演练。

没有实际恢复成功记录的备份，不视为可用备份。
