# JinmoSkin Market Linux staging 部署与验收报告

- 验收日期：2026-07-24
- 本地分支：`feat/jinmoskin-linux-staging`
- 最终 release commit：`5f06e879df477e28f6668daf6fdb559ca1a11590`
- 目标环境：Ubuntu 22.04 共享服务器，非破坏性 loopback staging
- 最终结论：**允许继续作为经 SSH 隧道访问的共享服务器 staging；不允许公开访问，不适合配置正式域名或作为生产环境。**

本报告只记录脱敏后的实际结果。它不包含管理员密码或密码哈希、Cookie、session/CSRF token、session secret、私钥、环境文件内容、完整权利 evidence、上传内容或客户端地址。服务器地址和 SSH 身份也没有写入仓库。

## 1. 结论与待办

本次实际完成了最终三文件 artifact 的双端校验、共享服务器审计、专用 Node/runtime、不可变 release、单实例 systemd、loopback Nginx、SSH 隧道完整 E2E、真实 X-Accel 下载、POSIX 权限、正常 restart、配对备份、全新路径 isolated restore、logrotate、兼容 release 原子切换/回滚机制和非破坏性 startup recovery。最终 `current` 指向：

```text
/opt/jinmoskin/releases/staging-0.1.0-5f06e87-20260724
```

验收截点状态：

- `jinmoskin-market-staging.service`：active、enabled，单实例；最终 verifier 通过，未发生非预期 restart。
- `nginx.service`：active、disabled；只提供本次 loopback staging。未将其设为开机启动，因此没有声称 reboot 后 Nginx 会自动恢复。
- API 仅监听 `127.0.0.1:3000`；Nginx 仅监听 `127.0.0.1:8080`。
- SSH tunnel 已停止，本地 `127.0.0.1:18080` 无 listener。
- x-ui、xray、hysteria-server 和 Google Ops Agent 未被停止、重启或重新配置；最终均保持正常运行，部署前后 PID 未见变化，具有 systemd restart 计数的服务均为 `NRestarts=0`。
- `/tmp` 中上传的 artifact 三文件已经删除；没有 JinmoSkin loop mount 或 loop device。
- 验收备份和 isolated restore 副本按证据保留策略有意保留，见第 8 节。
- 临时 sudoers `/etc/sudoers.d/jinmoskin-staging-codex` 已由用户通过受控终端删除；随后使用无 sudo 的 `test ! -e` 只读确认该文件不存在。没有永久保留本次 NOPASSWD 授权。

删除操作由用户在受控终端执行；Codex 未采集 `visudo -c` 的终端输出，也未采集密码或将密码放入命令、脚本、日志或报告，并且在用户删除后没有再执行 root 操作。

## 2. 证据口径

本报告使用三种状态：

- **真实通过**：在目标共享服务器或经真实 SSH tunnel 的完整链路上执行并核对了结果。
- **机制验证**：安全地执行了正常路径或兼容切换，但没有制造破坏性故障；不能外推为相应故障注入已通过。
- **未执行**：没有实际执行，不使用单元测试、脚本存在或静态审计替代真实演练。

共享服务器边界优先于原隔离 VM 验收计划。发现实现缺陷时先停止 JinmoSkin 自身服务，修复、测试、重建新 artifact，再重新部署；没有通过放宽断言或影响现有业务来绕过失败。

部署中 fail-closed 暴露并修复了四项 Linux 运维问题：显式归一化继承 setgid 的私有目录模式（`ae9bb22`）、把备份数据库规范化为 DELETE journal 并拒绝 sidecar（`30d58d0`）、清理 Nginx 配置测试 PID（`c6f742b`），以及把低资源主机的 release health 窗口从 15 次扩展到 30 次（`5f06e87`）。每次修复均重新运行对应合同测试、重建三文件 artifact 并重新校验；最终部署只接受 `5f06e87` artifact。

## 3. 主机审计与资源基线

| 项目 | 实际结果 |
|---|---|
| 主机 | `jinmo-google` |
| 操作系统 | Ubuntu 22.04.5 LTS，x86_64 |
| 运行内核 | Linux `6.8.0-1063-gcp` |
| CPU | 2 vCPU，Intel Xeon @ 2.20 GHz |
| 内存 | 总计 1,004,900,352 bytes（约 958 MiB）；部署前可用约 410–458 MiB，最终审计可用 463,749,120 bytes（约 442 MiB） |
| Swap | 2 GiB |
| 根盘 | 最终审计可用 19,866,238,976 bytes（约 18.5 GiB） |
| inode | 审计时约 4% 已使用 |
| 专用 Node | Node.js `22.23.1`，npm `10.9.8` |
| Nginx | `1.18.0` |
| SQLite | `3.37.2` |

`sudo -n true` 在临时、明确限定于本次部署的 sudoers 下通过。部署前 `3000` 和 `8080` 均空闲；CPU、内存、磁盘和 inode 没有阻断条件。服务器已有 x-ui、xray、hysteria-server 和 Google Ops Agent，本次按用户确认的“共享服务器非破坏性 staging”与它们共存。

受保护业务的部署前后快照一致：

| 业务 | 最终状态 | 部署前/后 PID | `NRestarts` |
|---|---|---:|---:|
| x-ui | active | `23942` | `0` |
| xray（x-ui 子进程） | running | `414783` | 由 x-ui 管理，无独立 systemd 计数 |
| hysteria-server | active | `18342` | `0` |
| Google Ops Agent fluent-bit | active | wrapper `2095` / worker `2173` | `0` |
| Google Ops Agent OpenTelemetry collector | active | `2094` | `0` |

验收期间没有停止、重启或重配上述业务；它们的 PID 与 restart 计数未发生变化。

全局 Node 仍不存在。项目专用 Node 安装在 root-owned 的 `/opt/jinmoskin/runtime/node-v22.23.1-linux-x64`，下载自 Node.js 官方发布源并通过官方 `SHASUMS256.txt` 校验；systemd 使用该绝对路径。SQLite CLI 安装前进行了包变更模拟，只新增 SQLite CLI；受保护服务没有因此发生 PID 或 restart 变化。

主机报告存在待启用的新内核 `6.8.0-1064`，当前仍运行 `6.8.0-1063-gcp`。本次未 reboot；内核切换必须另开维护窗口，并重新经过用户当次明确确认。

## 4. 最终 release artifact

本地只构建并向服务器 `/tmp` 上传以下三个文件，没有上传 `E:\JinmoSkin` 源码目录：

| 文件 | 大小 | 文件 SHA-256 |
|---|---:|---|
| `jinmoskin-market-linux-0.1.0.tar.gz` | 9,202,605 bytes | `b109102ef066873f313b8a1ed7d7c2c81edb12efc9e07fb2f9b37c6348c7bb12` |
| `jinmoskin-market-linux-0.1.0.sha256` | 102 bytes | `f8aebe4b2925423137900a33659ef8e46b010381a4c6d7ee6b779ad7f52767d8` |
| `jinmoskin-market-linux-0.1.0.manifest.json` | 171,471 bytes | `1c2ba23551841ddde10d7745928cc4356406ce829c727a97365ff83d4e4fa6cc` |

Manifest 记录：

- target：Linux x64 / glibc；
- commit：`5f06e879df477e28f6668daf6fdb559ca1a11590`；
- build Node：`24.14.0`；服务器专用运行时仍为 Node.js `22.23.1`；
- `createdAt`：`2026-07-24T06:27:44.557Z`；
- payload：918 个文件。

本地文件大小/SHA-256、checksum 内容、manifest 与服务器端重算结果一致，服务器 `sha256sum -c` 通过。归档在解压前后均经过 manifest/tree/path/type 校验；随后安装到新的 root-owned immutable release。最终验收结束后，服务器 `/tmp` 中这三个上传文件已精确删除。

## 5. systemd、Nginx 与监听边界

运行身份与目录合同：

- 系统用户 `jinmoskin` 无交互 shell、无 sudo；主组 `jinmoskin-download`，Nginx 用户只通过该组读取已发布 archive。
- `/etc/jinmoskin/market.env` 为 `root:root 0600`，键集合精确为 15 项；没有读取或记录其值。
- release、runtime 和配置由 root 管理，API 用户不可写。
- `/var/lib/jinmoskin/data` 为私有可写目录；storage/themes 使用 `2750`，preview/staging/trash/recovery 使用 `0700`。
- 已发布 archive 为 `0640`，preview 为 `0600`；Nginx 用户可读已发布 archive、不可写 archive，且不可读 preview 或数据库。

最终 staging unit 使用单 API 实例、V8 heap 192 MiB、`VIPS_CONCURRENCY=1`、`UV_THREADPOOL_SIZE=2`、`MemoryHigh=256M`、`MemoryMax=320M`、`MemorySwapMax=64M` 和 `OOMPolicy=stop`。`NoNewPrivileges`、私有临时目录、只读系统/release、最小可写路径、loopback 网络约束和其他 sandbox 设置已加载。因运行时必须创建/修正 `02750` setgid 目录，`RestrictSUIDSGID=no` 是经失败复现、修复和测试后的明确兼容设置，不是未审计的 drop-in。

`systemd-analyze verify` 对 JinmoSkin unit 通过；唯一观察到的 warning 来自主机已有 snapd unit 的未知键，与 JinmoSkin unit 无关。最终 `/opt/jinmoskin/current/deploy/scripts/verify-linux.sh` 通过，并核对了 loaded unit、无 drop-in/待 reload、进程身份与 argv/cwd、环境键合同、目录权限、数据库、listener、两层 health 和 Nginx/API 访问边界。最终 API PID 为 `1073150`，`MemoryCurrent` 约 40.2 MiB，`NRestarts=0`；Nginx master PID 为 `1026565`，`NRestarts=0`。

Nginx 启动前实际执行并审计了：

```text
sudo nginx -T
sudo ss -lntup
sudo find /etc/nginx/sites-enabled -maxdepth 1 -type l -o -type f -print
```

审计时没有启用的默认站点，因此没有默认站点需要禁用。仅新增 `/etc/nginx/conf.d/jinmoskin-market-staging.conf`；其唯一 listen 为 `127.0.0.1:8080 default_server`。没有 `0.0.0.0`/`[::]` 上的 80、443 或 8080 listener。API 也只有一个 `127.0.0.1:3000` listener。未修改防火墙、Cloudflare、正式域名、TLS 或现有公网端口规则。

## 6. 真实 tunnel E2E 与 X-Accel 下载

验收使用受跟踪的本地 SSH tunnel，把 Windows `127.0.0.1:18080` 转发到 Linux `127.0.0.1:8080`。所有业务验收均经 Nginx 链路执行，完成后退出登录、终止 tunnel，并确认 `18080` 无 listener。

真实 acceptance 通过以下阶段：

- health 与安全响应；
- 未认证、错误密码、正确登录和精确 Origin；
- `HttpOnly`、`SameSite=Strict`、`Path=/api/admin` 的 loopback staging Cookie 合同；
- CSRF 拒绝与合法写请求；
- 真实 `.ocskin` 上传、pending/draft 状态和 draft 删除；
- pending、缺少 evidence、rejected 等发布权利门；
- 完整原创权利 evidence 验证、发布和重复发布幂等；
- 已发布对象禁止物理删除；
- 公共列表、详情、preview、license/attribution/source 与免责声明；
- 真实下载完整性和计数；
- internal/storage 直访拒绝；
- withdraw 后公共列表、详情、preview 和下载不可见；
- audit 与 logout。

验收没有记录凭据、Cookie/token、完整 evidence 或随机业务标识。

X-Accel 真实证据：直连 API 的授权下载响应包含内部重定向头且 body 长度为零；经 Nginx 下载得到完整 archive，大小和 SHA-256 与上传对象一致。`/_protected/themes/` 和 storage 直访被拒绝；draft/withdrawn 对象不可下载。下载由 Nginx 发送，不是 Node 文件流 fallback。

安全响应头验收覆盖 CSP、`X-Content-Type-Options`、`Referrer-Policy`、frame 限制、`Permissions-Policy`、`Cross-Origin-Resource-Policy` 和 `Cache-Control`。部分头同时由应用与 Nginx 添加而出现重复；当前浏览器/acceptance 解析通过，未放宽策略，但这是后续应消除的低风险配置整洁项。

## 7. 数据库、权限、fsync 与正常恢复

Migration 首次和重复执行均成功，幂等与 checksum 合同通过；已应用 `1 initial_market_schema` 与 `2 durable_file_operation_intents`。数据库使用 WAL；`integrity_check` 为 `ok`、foreign-key check 无 violation，七张预期表存在，`file_operations=0`。应用连接的 foreign keys、FULL synchronous 与 busy timeout 由 immutable 代码、精确环境合同和连接内集成测试共同举证；没有用新的 sqlite3 连接冒充 live API 连接状态。

真实 POSIX 检查通过：

- API 用户不可修改 release/runtime/config，可写精确 data/storage 路径；
- 未授权身份不可读环境文件或写 storage；
- Nginx 身份可读已发布 archive，但不可修改、重命名或删除；不可读 preview、数据库和私有 archive；
- 主题目录 `2750`、preview/private 目录 `0700`，新 archive/preview 分别落到最小权限；
- setgid 组继承符合合同；
- 主机未安装 `getfacl`，本次没有依赖显式 ACL；下载边界由 POSIX group/setgid 合同实现；
- symlink/hardlink、真实路径和 storage root escape 检查通过；
- Linux 正常 mutation/startup cleanup 路径实际执行目录 fsync，不再走 Windows skip。

正常 `systemctl restart` 实际执行：API PID 发生预期切换，Nginx 在短暂 upstream 空窗返回临时 502，随后 health 恢复；`NRestarts=0`，说明没有额外 crash restart。非破坏性 durable probe 在启动前后保持 `file_operations=0`，并由正常 startup recovery 清理唯一 staging probe；这只证明正常恢复和目录 fsync 路径，不代表任何 SIGKILL crash point 已验证。

## 8. 备份、isolated restore、logrotate 与 release 切换

配对备份实际生成并由 helper 验证：

```text
/var/backups/jinmoskin-staging/phase5-30d58d0-20260724-a
```

备份使用 SQLite backup API 并为一致性短暂停止 JinmoSkin 写入，不把活跃 WAL 文件直接复制成“在线备份”。离线副本被规范化为 DELETE journal mode，`integrity_check` 为 `ok`，没有遗留 `-wal`、`-shm` 或 journal sidecar；manifest、全文件 hash 和 storage 配对关系通过 helper 验证。

恢复实际写入全新路径并通过 helper、DB integrity、foreign-key、文件 hash/type 和权限验证：

```text
/var/lib/jinmoskin-restore-phase5-30d58d0-20260724-a
```

在共享服务器上没有把恢复副本 bind mount 到 live data/storage，也没有启动 restored-copy 业务实例。因此这里的结论是“isolated restore 数据与权限验证通过”，不是“恢复副本完整业务链路通过”。备份目录为 `root:root 0700`；restore 目录为 `root:jinmoskin-download 0750`。两者均按验收证据保留策略有意保留；后续清理由用户另行授权。

logrotate 使用隔离 state file 完成 debug 和 force 演练。Nginx master 未变化、没有非预期 restart，日志完成 rotate/reopen，loopback health 保持正常；没有触碰主机其他 logrotate 状态。

兼容 release 的原子 symlink 切换/回滚机制在真实服务上执行：从 `30d58d0` release 回滚到 `ae9bb22` 并通过 verifier，随后恢复；最终又成功切换到 `staging-0.1.0-5f06e87-20260724` 并通过 verifier。切换保持数据库和 storage，不执行 down migration。参与切换的提交主要改变部署脚本而非 Market 业务版本，因此该证据应称为“原子切换/兼容回滚机制验证”，不能夸大为跨业务版本或 schema 回滚。真实不兼容 migration 只由 fail-closed 合同测试覆盖，没有在共享服务器制造不兼容数据库。

早期 15 次 health 窗口在该受限主机上先安全超时并自动回滚；API 实际冷启动约需 20 秒，未造成数据损伤。扩展为 30 次并加入回归断言后，最终目标约在第 19 次探测进入 ready，切换与 verifier 随后通过。该调整增加的是启动等待时间，不改变监听、内存或现有业务边界。

## 9. 共享服务器明确未执行项

| 项目 | 结论 |
|---|---|
| 服务器 reboot 与 reboot 后自动恢复 | **共享服务器未执行，必须在独立可销毁 VM 验证。** |
| 真实系统级 SIGKILL crash-point 注入 | **共享服务器未执行，必须在独立可销毁 VM 验证。** |
| OOM、MemoryMax 强制杀进程与恢复 | **共享服务器未执行，必须在独立可销毁 VM 验证。** |
| 磁盘满、WAL 写满、inode 耗尽 | **共享服务器未执行，必须在独立可销毁 VM 验证。** |
| 高并发、并发上传和极限负载 | **共享服务器未执行，必须在独立可销毁 VM 验证。** |
| 会影响现有业务的 Nginx、网络或系统变更 | **共享服务器未执行，必须在独立可销毁 VM 验证。** |

正常负载下没有 OOM、没有 `file_operations` 残留，API `MemoryCurrent` 约 40.2 MiB，最终系统 available memory 为 463,749,120 bytes（约 442 MiB）。上述观察不能替代 OOM、峰值图片解码、并发下载或极限负载测试。

## 10. 原审计最终汇报 32 项

| # | 审计项 | 状态与实际结论 |
|---:|---|---|
| 1 | 当前本地分支 | **真实通过**：`feat/jinmoskin-linux-staging`。 |
| 2 | 创建的提交 | **真实通过**：本阶段提交为 `c5129db`、`b4634c2`、`877a1ce`、`d2230f4`、`f2c6681`、`a6b6da9`、`98bed30`、`ae9bb22`、`30d58d0`、`c6f742b`、`5f06e87`；没有自动 push 或创建 PR。 |
| 3 | Linux artifact 文件名、SHA-256 和大小 | **真实通过**：三个最终文件的完整大小与 SHA-256 见第 4 节；双端一致。 |
| 4 | 服务器操作系统 | **真实通过**：Ubuntu 22.04.5 LTS、x86_64，运行 `6.8.0-1063-gcp`；有待 reboot 的 `6.8.0-1064`。 |
| 5 | Node、npm、Nginx 和 SQLite 版本 | **真实通过**：Node `22.23.1`、npm `10.9.8`、Nginx `1.18.0`、SQLite `3.37.2`；全局 Node 未替换。 |
| 6 | 部署目录 | **真实通过**：root-owned runtime/releases/current、`/var/lib/jinmoskin`、`/var/log/jinmoskin`、`/etc/jinmoskin`；最终 current 路径见第 1 节。 |
| 7 | 用户、组和权限 | **真实通过**：专用无登录 `jinmoskin` 用户和 `jinmoskin-download` 组；root/config、data/storage、setgid 与私有目录模式符合最小权限。 |
| 8 | systemd 验证结果 | **真实通过**：unit verify 和最终 Linux verifier 通过；API active/enabled、单实例、`NRestarts=0`，保守 memory/sandbox 合同生效。 |
| 9 | Nginx 验证结果 | **真实通过**：启动前全局配置/listener/enabled-sites 审计完成，语法通过；只有专用 loopback staging server。Nginx active/disabled。 |
| 10 | 实际监听地址 | **真实通过**：JinmoSkin 只有 `127.0.0.1:3000` 与 `127.0.0.1:8080`；无 wildcard、IPv6 all-address 或公网 80/443。 |
| 11 | SSH 隧道结果 | **真实通过**：Windows loopback `18080` 完成完整 E2E；隧道已停止且端口无 listener。 |
| 12 | migration 结果 | **真实通过**：首次/重复 migration、checksum、WAL、integrity/FK、表和 intent 检查通过。 |
| 13 | Linux E2E 结果 | **真实通过**：登录、Cookie/Origin/CSRF、上传、权利门、发布幂等、公共读、withdraw、draft 删除、audit/logout 全链路通过。 |
| 14 | X-Accel-Redirect 结果 | **真实通过**：API 只返回内部重定向且无文件 body；Nginx 下载大小/hash 一致，internal/storage 直访被拒绝。 |
| 15 | POSIX 权限和 setgid/ACL 结果 | **真实通过**：release/config/runtime 不可写，archive/preview 与目录权限、setgid 继承、Nginx 只读边界通过。未使用宽泛 ACL 或 `chmod 777`。 |
| 16 | 目录 fsync 结果 | **真实通过（正常路径）**：Linux mutation/startup cleanup 实际走目录 fsync；没有执行 fsync 故障注入。 |
| 17 | SIGKILL 恢复结果 | **机制验证/未执行故障注入**：正常 startup recovery probe 通过；真实 SIGKILL 为“共享服务器未执行，必须在独立可销毁 VM 验证”。 |
| 18 | reboot 恢复结果 | **未执行**：共享服务器未执行，必须在独立可销毁 VM 验证。待更新内核也未通过 reboot 激活。 |
| 19 | 隔离磁盘满测试 | **未执行**：共享服务器未执行，必须在独立可销毁 VM 验证；未创建 loopback 文件系统、未写满根盘。 |
| 20 | 内存和 OOM 结果 | **正常负载真实通过；破坏性项未执行**：保守限制、单实例和实际内存观测正常；OOM/MemoryMax kill 为“共享服务器未执行，必须在独立可销毁 VM 验证”。 |
| 21 | 备份恢复结果 | **部分真实通过**：配对备份和全新路径 isolated restore 的 manifest/hash/DB/FK/权限通过；未 bind mount restored-copy、未执行恢复副本业务链路。两份证据有意保留。 |
| 22 | logrotate 结果 | **真实通过**：隔离 state debug + force、日志 rotate/reopen、Nginx master/health 稳定；未影响其他日志。 |
| 23 | release 切换和回滚结果 | **机制验证**：真实兼容 release 原子切换/回滚和最终 `5f06e87` activate 通过，数据保持；未进行跨 schema 或实质业务版本回滚。 |
| 24 | 安全响应头结果 | **真实通过，有低风险待整洁项**：CSP、nosniff、referrer、frame、permissions、CORP、cache 通过；部分头重复但未放宽策略。 |
| 25 | 本地全部测试 | **通过，保留时间口径**：完整回归中 foundation 为 69 个 test files 通过、1 个跳过，550 tests 通过、5 个跳过；Market verify 为 13 个 test files 通过，80 tests 通过、3 个跳过；`npm ci`、build、typecheck、commercial-assets、Studio 与 Market build/verify/smoke 均通过。最终报告审查后再次运行 docs/Linux deploy/release/ops 4 个 test files、35 tests，全部通过；typecheck 与 final artifact-only verifier 也通过。没有把未执行的远程破坏性测试算作本地通过。 |
| 26 | npm audit | **真实通过**：`0 vulnerabilities`。 |
| 27 | 未解决风险 | 共享主机非隔离；第 9 节破坏性/极限测试未执行；Nginx 未 enabled；恢复副本未做 bind-mounted 业务验证；部分响应头重复；内核待维护窗口 reboot。临时 sudoers 已撤销，不再属于残留风险。 |
| 28 | 是否适合有限公开 staging | **不适合公开访问**。当前只适合授权人员通过 SSH tunnel 使用；没有公网入口、正式域名或 TLS。 |
| 29 | 是否适合配置正式域名 | **不适合**。正式域名/TLS/Cloudflare、公开容量、隐私和运维责任需要独立评审与授权。 |
| 30 | git status | 报告与权限撤销记录提交后再次核对，tracked worktree 为 clean；没有自动 push 或创建 PR。 |
| 31 | 未提交修改 | **无**。release 输出和本地受限目录由 Git ignore；没有把凭据或服务器日志加入提交。 |
| 32 | 是否存在残留进程、端口、挂载、凭据或测试文件 | 见第 11 节：无 tunnel/18080 listener、无 JinmoSkin mount/loop、无 `/tmp` artifact、无 `/run` 协调文件；API/Nginx、root-only staging 配置、保留的 backup/restore 和本地受保护临时凭据属于明确保留项；临时 sudoers 已确认不存在。 |

## 11. 最终清理与保留项

已清理或确认不存在：

- 服务器 `/tmp` artifact、checksum、manifest 三文件；
- `/run` 下 JinmoSkin 本次协调文件；
- Windows SSH tunnel 进程和 `127.0.0.1:18080` listener；
- JinmoSkin 测试 mount、loop device、loop file；
- 本地协调 `ready.json`/continue 文件。

本地只剩一个 Git ignored 的空目录 `.local/run-ae9bb22-phase5-a/`，其中没有文件；它不包含凭据或 evidence。没有把它描述为协调文件残留。

明确保留：

- active/enabled 的单实例 JinmoSkin API；
- active/disabled 的 loopback Nginx；
- root-only staging 环境配置；
- 受限权限的验收 backup 与 isolated restore；
- Git ignored、ACL 受限的本地 staging 临时凭据文件，由用户按既定策略决定何时删除。

临时授权收尾已完成：用户删除 `/etc/sudoers.d/jinmoskin-staging-codex` 后，Codex 使用无 sudo 的只读检查确认该文件不存在。该授权不是 staging 的运行依赖。

## 12. 上线判断

本次结论只覆盖“共享服务器非破坏性、仅 loopback、经 SSH tunnel 的 staging”。它没有开放公网端口，没有配置正式域名、TLS 或 Cloudflare，也没有修改现有业务服务。临时 sudoers 已撤销；只要保留的备份/restore 容量继续受控，这套环境可用于后续小规模、串行的内部验收。

它不构成公开 staging 或生产上线批准。完成独立可销毁 VM 上的 reboot、SIGKILL、OOM、磁盘/inode/WAL 满和极限负载演练之前，不应把这些故障恢复能力标为通过。

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
