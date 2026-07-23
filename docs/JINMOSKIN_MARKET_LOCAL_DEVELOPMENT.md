# JinmoSkin Theme Market 本地开发

本文只说明本地联调。它不会连接生产服务器、修改 Cloudflare/DNS，也不要求任何真实管理员密码或生产密钥。市场 MVP 只有管理员上传；不要把本地服务暴露到局域网或公网。

## 1. 运行模型

- `apps/market-web`：React/Vite 静态前端，开发地址 `http://127.0.0.1:5173`。
- `apps/market-api`：Fastify API，只监听 `127.0.0.1:3000`。
- `packages/market-core`：显式 migration、主题状态机、文件存储、session、审计和下载计数。
- SQLite driver 是 Node 内置的 `node:sqlite`，不是 ORM，也不需要安装第三方 SQLite npm driver。
- 本地 SQLite 默认位于 `data/jinmoskin.sqlite`；主题对象位于 `storage/`。二者都被 Git 忽略。

整个市场要求 **Node.js >= 22.18.0**。`22.18.0` 是最低兼容版本，不是长期固定的生产推荐；开发和生产均应选择仓库测试通过且仍接收安全修复的 Node LTS 补丁版本。

## 2. 首次准备

在仓库根目录执行：

```powershell
node --version
npm ci
Copy-Item .env.example .env
```

不要提交 `.env`。编辑它时保留以下本地安全值：

```dotenv
NODE_ENV=development
JINMOSKIN_ADMIN_PASSWORD_HASH=<generated-scrypt-hash>
JINMOSKIN_SESSION_SECRET=<at-least-32-random-bytes>
JINMOSKIN_DATABASE_PATH=./data/jinmoskin.sqlite
JINMOSKIN_STORAGE_PATH=./storage
JINMOSKIN_PUBLIC_ORIGIN=http://127.0.0.1:5173
JINMOSKIN_API_HOST=127.0.0.1
JINMOSKIN_API_PORT=3000
JINMOSKIN_TRUST_PROXY=false
JINMOSKIN_SECURE_COOKIES=false
JINMOSKIN_X_ACCEL_REDIRECT=false
JINMOSKIN_COMMERCIAL_ASSETS_PATH=./config/commercial-assets.json
JINMOSKIN_SESSION_TTL_SECONDS=43200
JINMOSKIN_SESSION_CLEANUP_SECONDS=300
JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS=5000
JINMOSKIN_LOG_LEVEL=info
```

`JINMOSKIN_SECURE_COOKIES=false` 和关闭 X-Accel 只适用于 loopback HTTP 开发。生产必须使用 Secure Cookie 和 Nginx internal download。X-Accel internal prefix 在 API 与 Nginx 中固定为 `/_protected/themes/`，不能由上传或请求参数覆盖。

离线生成管理员密码哈希：

```powershell
npm run market:hash-password
```

脚本从隐藏的终端输入读取密码并输出带参数的 scrypt 哈希；只把哈希写入 `.env`，不要把明文密码放进命令行、shell history、数据库或配置文件。密码至少 12 个字符。session secret 应由密码管理器或密码学安全随机源生成，至少 32 字节；下面只是一条生成命令，不要把实际输出提交到仓库：

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64url'))"
```

## 3. migration 与启动

API CLI 与 `market:migrate` core CLI 都会从启动 `npm` 的仓库根目录加载 `.env`（文件不存在则忽略），并相对同一根目录解析数据库/storage 路径。因此 `market:dev`、API workspace `dev` 和非默认 migration 路径都可直接使用上面的本地文件；不需要也不应 dot-source `.env`。显式设置的进程环境仍应用于启动的子进程。

先执行可重复的显式 migration，再启动前后端：

```powershell
npm run market:migrate
npm run market:dev
```

`market:dev` 同时运行 API 和 Vite，但不引入常驻的重量级进程管理器。需要分别调试时，可在两个终端运行相应 workspace 的 `dev` script：

```powershell
npm run dev -w @open-chatgpt-skin/market-api
npm run dev -w @open-chatgpt-skin/market-web
```

始终从 `http://127.0.0.1:5173` 打开页面。Vite 将同域 `/api` 代理到 API；不要直接用 `localhost` 混用 origin，也不要把 session 放进 localStorage。

健康检查：

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health
```

响应只应给出 `status`、应用版本、database/storage 状态，不应包含绝对路径、环境变量、SQL 错误或 secret。

## 4. 本地安全联调

建议按以下顺序验证管理员流程：

1. 登录后确认 Cookie 由浏览器管理，前端内存中只保留当前 CSRF token。
2. 上传合法 `.ocskin`；文件本体上限仍为 32 MiB，上传后状态必须是 `draft` / `pending`。
3. 检查结构化校验结果；缺失 `preview.webp`、未知文件、错误哈希、远程资源或受阻素材必须失败。
4. 写入权利证据并设为 `verified`；上传本身不能发布。
5. 发布后从公共列表、详情和下载端点验证；下载不得返回本地磁盘路径。
6. 下架后公共列表、详情和下载均不可再访问，但归档和审计记录仍保留。

开发模式的下载由受限 Node stream fallback 完成，因为本地没有 Nginx internal location。不要用这个 fallback 作为生产架构。

## 5. 测试与构建

常用市场门禁：

```powershell
npm run market:test
npm run market:build
npm run market:verify
npm run market:smoke
```

`market:smoke` 会在操作系统临时目录中创建一次性 SQLite、storage 和 Jinmo Midnight `.ocskin`，使用动态 loopback 端口启动真实 API，并通过 HTTP 完成登录、上传、权利审核、发布、公开查询、下载 SHA-256 校验和下架。命令结束时会先停止 API，再删除全部临时文件；输出只包含脱敏后的结果、归档哈希和大小，不包含密码、Cookie、session secret 或 CSRF token。

提交前还应运行与改动相关的根门禁：

```powershell
npm run verify:foundation
npm run verify:commercial-assets
npm run typecheck
npm run test
npm run build
npm run studio:build
npm audit
```

市场测试必须使用临时 SQLite 和临时 storage，不应向仓库的真实 `data/` 或 `storage/` 写 fixture。生产前端是 `apps/market-web/dist`；不要在服务器上运行 Vite 开发服务。

## 6. 常见问题

- `node:sqlite` 无法导入：Node 版本过旧；升级到满足 `>=22.18.0` 的安全补丁版本，不要改回第三方 driver 绕过。
- API 启动即报 password hash/session secret 无效：`.env` 仍是占位符、hash 格式错误或 secret 少于 32 字节。
- 浏览器登录后立即未认证：确认只访问 `127.0.0.1:5173`、本地 `JINMOSKIN_SECURE_COOKIES=false`，并且 public origin 精确匹配。
- 上传收到 413：Nginx 不参与本地 Vite 代理时，API 和 multipart 自身仍会执行限制；不要提高到无限值。
- migration checksum 或“database newer”错误：不要修改已经应用的 migration，也不要尝试降级 schema；改用新的临时数据库或按运维恢复流程处理。
- 端口占用：停止冲突进程或显式修改本地 API 端口及 Vite proxy；生产约定仍是 `127.0.0.1:3000`。

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
