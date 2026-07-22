# JinmoSkin

[简体中文](README.md) · [English](README.en.md)

[官方网站](https://codexskin.jinmotech.com) · [GitHub](https://github.com/jinmo2482/JinmoSkin) · [问题与支持](https://github.com/jinmo2482/JinmoSkin/issues) · [MIT License](LICENSE)

**Independent themes for Codex Desktop**

JinmoSkin 是一个 **Codex Desktop 独立第三方主题与皮肤平台**。它不仅修改首页，而是把统一的颜色、背景、字体、装饰和安全布局投影到当前 Runtime 能识别的全部 Codex UI 表面。

> JinmoSkin 是独立第三方项目，与 OpenAI 不存在隶属关系，也未获得 OpenAI 背书。
>
> JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.

### Jinmo Midnight

![Jinmo Midnight 原创主题预览](themes/builtin/jinmo-midnight/preview.webp)

该预览和主题背景由仓库内的确定性脚本以固定参数生成，不含第三方图片、人物、角色、第三方 Logo 或产品截图。生成证据、SHA-256 与许可见 [`PROVENANCE.md`](themes/builtin/jinmo-midnight/PROVENANCE.md) 和 [`LICENSE.md`](themes/builtin/jinmo-midnight/LICENSE.md)。

> [!IMPORTANT]
> `v0.1.0` 文件名来自更名前的历史发行兼容身份，不表示 JinmoSkin 主题市场或新的商业发行已经上线。该历史版本提供 **Windows x64 正式版**和 **macOS 未签名预览版**：Windows 包含 x64 便携 ZIP 与用户级 Setup，macOS 分别包含 Apple Silicon ARM64 和 Intel x64 DMG/便携包。所有产物都内置 Node.js。macOS 尚未完成真实 Codex 视觉闭环、Developer ID 签名和公证；请按下文通过系统标准“右键 → 打开”确认，不要关闭 Gatekeeper。应用或恢复主题前，请保存工作并**完全退出普通 Codex**。JinmoSkin Runtime 只管理自己启动的 Codex 实例，不会强制结束已有 Codex，也不会修改 `WindowsApps`、`Codex.app`、`app.asar`、账号或 API 配置。

## 目录

- [项目介绍](#项目介绍)
- [主要能力](#主要能力)
- [全 UI 适配](#全-ui-适配)
- [内置主题](#内置主题)
- [兼容身份](#兼容身份)
- [安装](#安装)
- [快速开始](#快速开始)
- [自定义主题](#自定义主题)
- [Runtime 命令](#runtime-命令)
- [常见问题](#常见问题)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 项目介绍

JinmoSkin 由三个相互约束的部分组成：

1. **Theme Schema 与 `.ocskin`**：定义可验证、可迁移、可分享的主题数据和本地素材格式。
2. **Theme Studio**：通过可视化界面编辑主题、隔离预览、保存不可变版本、导入导出并应用到真实 Codex。
3. **Desktop Runtime（Windows / macOS）**：安全启动受管理的 Codex Desktop，通过仅绑定 `127.0.0.1` 的 CDP 连接投影主题，并提供暂停、恢复和恢复未应用主题时外观的能力。

项目坚持“主题是数据，不是任意代码”：主题包不能携带 JavaScript、HTML、CSS、可执行文件、远程素材 URL 或用户自定义 DOM 选择器。这样既能提供足够自由的视觉定制，也能保持可验证的恢复边界。

### 当前状态

| 能力 | 状态 |
|---|---|
| Theme Schema v3、`.ocskin` 校验/打包/解包 | 已完成 |
| 原创可分发默认主题 `jinmo-midnight` | 已完成 |
| Windows Runtime 启动、切换、暂停、恢复 | 正式版 |
| Windows x64 便携 ZIP 与用户级 Setup | 正式版 |
| macOS ARM64/x64 DMG、Runtime 启动/切换/恢复 | 未签名预览，实机验收待完成 |
| Theme Studio 编辑、预览、版本、导入导出、应用 | 正式版 |
| Codex 插件页面安装 | 不提供 |
| 自动更新、SEA 单文件程序、主题市场 | 未上线 |

## 主要能力

- 编辑主色、辅助色、主/次/弱化文字、链接、输入、占位符、代码和状态颜色；
- 使用本地 PNG、JPEG、WebP 背景、人物前景和装饰素材；
- 配置系统字体或主题包内的 WOFF2 UI/代码字体；
- 调整明暗模式、背景焦点、缩放、模糊、亮度、遮罩和文字安全区；
- 配置基础面板、弹层和终端的透明度与毛玻璃；
- 使用模板化模块布局调整允许变更的顺序、间距、密度和宽度；
- 首页与任务工作区双视图隔离预览；
- 属性修改保留在当前编辑状态，只有点击“保存版本”才生成个人主题版本；
- 同一主题只保留一个草稿，重复打开时明确选择“加载已有草稿”或“覆盖现有草稿”；
- 导入、导出和 Runtime 命令行安装 `.ocskin`；
- 应用失败时保留旧外观或进入明确的恢复状态。

## 全 UI 适配

JinmoSkin 的目标不是在首页覆盖一张背景图。Runtime 使用统一的 surface contract 识别并适配当前 Codex Desktop 的主要 UI 表面：

| 区域 | 已适配示例 |
|---|---|
| 应用框架 | 主窗口、标题栏、侧边栏、顶部栏、应用菜单 |
| 首页与模式 | Hero、建议卡片、项目选择、输入框、Codex/ChatGPT、Chat/Work 切换 |
| 任务与历史 | 任务工作区、历史会话、资源卡片、文件块、侧边栏、终端和底部面板 |
| 功能页面 | 搜索、插件、已安排、拉取请求、站点及其工具栏和搜索框 |
| 设置 | 设置导航、设置面板、插件列表、环境、工作树及各类表单控件 |
| 浮层 | 菜单、模型选择、列表框、对话框、侧边栏弹层和滚动渐隐层 |

> Codex 更新可能改变内部 DOM。Runtime 会拒绝未经兼容性验证的结构，而不是静默注入；新版本适配请先运行兼容性 Probe 并补充固定页面测试。

## 内置主题

JinmoSkin 当前面向发行的默认示例是 `jinmo-midnight`。它使用 Theme Schema v3、系统字体和仓库内确定性生成的抽象几何 WebP；主题目录包含完整配置、预览、来源记录、许可和 SHA-256 清单。仓库中的上游测试 fixture 不属于 JinmoSkin 可分发主题，也不在此宣传。

## 兼容身份

JinmoSkin 是主品牌。为了不破坏现有安装、脚本、主题包和用户数据，本阶段仍保留下列历史兼容身份；它们不是第二个产品品牌：

- npm workspace scope `@open-chatgpt-skin/*`，以及 CLI bin `open-chatgpt-skin-runtime`、`open-chatgpt-skin-studio`；
- `.ocskin` 扩展名和 MIME `application/vnd.open-chatgpt-skin+zip`；
- Windows 数据目录 `%LOCALAPPDATA%\OpenChatGPTSkin` 与 macOS 数据目录 `~/Library/Application Support/OpenChatGPTSkin`；
- Windows 入口 `OpenChatGPTSkin.cmd`、macOS 应用/入口名称和现有 Installer AppId、注册表及升级身份；
- portable、Setup、DMG 和压缩包中的 `OpenChatGPTSkin_*` 文件名，包括下面列出的 `v0.1.0` 历史下载名；
- 环境变量 `OPEN_CHATGPT_SKIN_REPOSITORY_URL` 和既有 Runtime 控制协议/序列化键。

这些兼容标识会按独立迁移方案审慎处理。产品名称、网站、仓库与支持入口均为 JinmoSkin。

## 安装

### Windows Setup（推荐）

1. 从 [JinmoSkin Releases](https://github.com/jinmo2482/JinmoSkin/releases) 获取已发布且与你的平台匹配的产物。`OpenChatGPTSkin_0.1.0_windows_x64_Setup.exe` 是保留的历史兼容文件名；同时下载 `checksums.txt`。
2. 校验 SHA-256 后双击 Setup。安装范围为当前用户，默认目录是 `%LOCALAPPDATA%\Programs\OpenChatGPTSkin`，不请求管理员权限。
3. 从开始菜单的兼容入口启动 JinmoSkin；生产 Theme Studio 健康启动后会自动打开默认浏览器。

安装器未签名，Windows SmartScreen 可能显示警告。请只从本项目 GitHub Release 下载并先核对 `checksums.txt`；确认发布者来源和哈希后，再决定是否选择“更多信息 → 仍要运行”。

### Windows 便携 ZIP

历史 `v0.1.0` 便携文件名是 `OpenChatGPTSkin_0.1.0_windows_x64.zip`。校验后解压到可写且稳定的目录，双击兼容入口 `OpenChatGPTSkin.cmd`。便携版不会注册安装信息，也不依赖全局 Node.js 或 Git；个人主题仍写入兼容数据目录 `%LOCALAPPDATA%\OpenChatGPTSkin`，不会写入程序目录。

### macOS DMG（未签名开发者预览）

1. 历史 `v0.1.0` 中，Apple Silicon（M 系列）对应 `OpenChatGPTSkin_0.1.0_macos_arm64.dmg`，Intel Mac 对应 `OpenChatGPTSkin_0.1.0_macos_x64.dmg`。Intel x64 兼容性取决于 Codex Desktop 是否存在对应架构版本，目前尚未完成实机验证。
2. 先按下方命令核对 SHA-256，再打开 DMG，将 `OpenChatGPTSkin.app` 拖入 Applications。
3. 首次启动时按住 Control 点击或右键点击应用，选择“打开”，再确认 macOS 标准提示。不要关闭 Gatekeeper，也不要使用 `xattr` 移除隔离属性。
4. Theme Studio 健康启动后会自动打开默认浏览器。替换或删除 `.app` 不会删除 `~/Library/Application Support/OpenChatGPTSkin` 下的个人主题、草稿和 Runtime 状态。

开发者还可以下载同架构的 `OpenChatGPTSkin_0.1.0_macos_arm64.tar.gz` 或 `OpenChatGPTSkin_0.1.0_macos_x64.tar.gz`。普通用户优先使用 DMG。

维护者可以进入仓库 **Actions → Build and Release → Run workflow** 手动触发 `workflow_dispatch`。GitHub 托管的 Windows、ARM64 macOS 和 Intel macOS Runner 会构建 Windows x64、macOS ARM64 和 macOS x64 测试产物；完成后下载 `windows-release`、`macos-arm64-release`、`macos-x64-release` 及对应 diagnostics。手动运行不会创建 Tag 或 GitHub Release。

### 校验下载文件

在下载目录运行：

```powershell
Get-FileHash .\OpenChatGPTSkin_0.1.0_windows_x64.zip -Algorithm SHA256
Get-FileHash .\OpenChatGPTSkin_0.1.0_windows_x64_Setup.exe -Algorithm SHA256
Get-Content .\checksums.txt
```

macOS 终端：

```bash
shasum -a 256 OpenChatGPTSkin_0.1.0_macos_arm64.dmg
# Intel Mac 使用：
shasum -a 256 OpenChatGPTSkin_0.1.0_macos_x64.dmg
cat checksums.txt
```

输出哈希必须与 `checksums.txt` 中对应文件完全一致。任何不一致都应停止运行并重新下载。

### 从源码安装

源码开发需要 Windows 11 或 macOS、已安装的 Codex Desktop、Node.js `>= 22.0.0` 和 npm；Git 可由源码压缩包替代。

从 GitHub 页面克隆或下载仓库，然后在仓库根目录运行：

```powershell
git clone https://github.com/jinmo2482/JinmoSkin.git
cd JinmoSkin
npm ci
npm run verify:foundation
```

`verify:foundation` 会重建主题目录、运行测试、执行类型检查、构建工作区，并校验主题。源码模式的命令都从仓库根目录运行。

本阶段不迁移历史数据身份。升级后仍使用 `%LOCALAPPDATA%\OpenChatGPTSkin` 或 `~/Library/Application Support/OpenChatGPTSkin` 保存个人主题、草稿和 Runtime 状态，避免破坏既有用户数据；未来如需更名，将通过单独的兼容迁移方案实施。

覆盖安装新版 Setup、替换便携目录或替换 macOS `.app` 只更新程序文件，不迁移或覆盖 `%LOCALAPPDATA%\OpenChatGPTSkin` 或 `~/Library/Application Support/OpenChatGPTSkin`。Windows 卸载程序默认保留个人主题、草稿、版本和 Runtime 状态；仅在非静默卸载时明确选择“同时删除个人数据”并确认不可恢复提示，才会删除该数据目录。

## 快速开始

### 使用 Theme Studio（推荐）

1. 保存正在进行的工作，通过 Codex 菜单或系统托盘执行“退出 / Quit Codex”，确认普通 Codex 已完全退出。
2. Windows Setup 用户从开始菜单启动，便携版双击 `OpenChatGPTSkin.cmd`；macOS 用户从“应用程序”启动 `OpenChatGPTSkin.app`；源码用户运行：

   ```powershell
   npm run studio:dev
   ```

3. 发布版会在随机 `127.0.0.1` 端口健康启动后自动打开浏览器；源码开发模式会输出可手动打开的地址。
4. 点击内置主题。没有已有草稿时会自动进入编辑工具；存在草稿时选择“加载已有草稿”或“覆盖现有草稿”，取消则保持主题库不变。
5. 调整颜色、背景、字体、装饰或安全模块布局，并在首页/任务工作区预览。
6. 点击“保存版本”。未保存的属性修改不会自动生成版本。
7. 点击“应用到 Codex”。Theme Studio 会把精确的 `{id, version}` 交给 Runtime。
8. 需要恢复时，使用 Theme Studio 右上角“恢复原始皮肤”；源码开发者也可运行 `npm run runtime -- restore`。

Theme Studio 首页默认链接到 `https://github.com/jinmo2482/JinmoSkin`。维护 fork 或镜像时，可在源码启动前设置历史兼容环境变量 `OPEN_CHATGPT_SKIN_REPOSITORY_URL`；值只接受 `https://github.com/` 地址。

### 直接使用 Runtime（源码开发者）

```powershell
npm run runtime -- list-themes
npm run runtime -- launch --theme jinmo-midnight
npm run runtime -- switch --theme jinmo-midnight
npm run runtime -- status
```

`launch` 前必须完全退出普通 Codex。Runtime 只管理自己启动的实例，不会接管或强制关闭已有 Codex。

## 自定义主题

请阅读完整的 [自定义主题指南](docs/custom-theme-guide.md)。它覆盖两条路径：

1. **AI 封装**：把背景图、视觉目标和授权信息交给 Codex/其他编码 Agent，使用文档中的可复制提示词生成、校验并打包 `.ocskin`；
2. **Theme Studio UI**：从内置主题开始，通过颜色、背景、字体、装饰和布局面板完成可视化定制。

主题格式、安全边界和所有字段范围见 [主题格式说明](docs/theme-format.md)。

### `.ocskin` 导入导出

Theme Studio 可以直接导入或导出 `.ocskin`。Runtime 也支持从指定文件安装：

```powershell
npm run runtime -- import --theme-file "D:\Themes\personal-theme.ocskin"
```

主题包会验证 Schema、素材签名、文件大小、清单哈希和 Zip Slip 路径安全。导入命令不会启动 Controller，也不会连接 Codex。

## Runtime 命令

以下命令面向从源码运行的开发者；Setup 与便携版用户可在 Theme Studio 中完成应用、切换与恢复。

```powershell
npm run runtime -- list-themes
npm run runtime -- import --theme-file "D:\Themes\personal-theme.ocskin"
npm run runtime -- launch --theme jinmo-midnight
npm run runtime -- switch --theme jinmo-midnight
npm run runtime -- pause
npm run runtime -- resume
npm run runtime -- status
npm run runtime -- restore
```

- `pause`：保留已选主题但停止对页面 DOM 投影；
- `resume`：重新应用已选主题；
- `restore`：恢复未应用 JinmoSkin 主题时的外观，并等待用户正常退出受管理 Codex 完成清理；
- 不要使用任务管理器强制结束恢复中的 Codex。

完整安全边界见 [Windows Runtime 说明](docs/runtime-windows.md) 与 [macOS Runtime 说明](docs/runtime-macos.md)。macOS DMG 会在原生 ARM64/x64 Runner 完成包结构、内置 Runtime、Theme Studio 和发行主题自动验收；真实 Codex 的 Runtime Probe 与视觉闭环仍须按 macOS 文档在真实设备手动完成。

### 兼容性 Probe 与真实验收（Windows）

Codex 升级后，先在完全退出普通 Codex 的前提下运行两阶段兼容性 Probe：

```powershell
npm run runtime:probe -- --record-evidence
# 使用 Codex 的“退出 / Quit Codex”正常退出受管理实例
npm run runtime:probe -- --finalize
```

发布候选版本可以进一步运行完整 Runtime 验收：

```powershell
npm run runtime:acceptance -- --begin
# 正常退出受管理 Codex，并从开始菜单正常启动未受管理的 Codex
npm run runtime:acceptance -- --finalize
```

验收证据必须脱敏，不得包含 PID、端口、路径、命令行、项目名、聊天内容或截图。

macOS 安装包会在原生 CI 中完成自动验收；真实 Codex 的视觉与 Runtime 闭环仍使用手动清单。请在真实 Mac 上核对 `codesign`、`spctl`、Unix socket 权限、发行主题、恢复流程和普通 Codex 重启，详见 [macOS Runtime 说明](docs/runtime-macos.md)。

## 常见问题

### 为什么提示 `The Runtime command was rejected safely`？

这表示 Runtime 没有满足身份、状态或生命周期安全条件，因此拒绝执行。先运行：

```powershell
npm run runtime -- status
```

确认普通 Codex 已通过“退出 / Quit Codex”完全退出，再重新执行原命令。不要通过任务管理器或“强制退出”结束受管理实例；错误不会通过静默 fallback 被掩盖。

### 为什么不能直接在 Codex 插件页面安装？

JinmoSkin 是独立的本地 Theme Studio 与 Desktop Runtime，不是 Codex 插件页面中的插件。Windows 用户使用 JinmoSkin Release 中的 Setup 或便携 ZIP，macOS 用户使用对应架构的 DMG；项目不会修改 Codex 安装包，也不会出现在 Codex 的插件页面。当前也没有已上线的 JinmoSkin 主题市场、公共上传或在线主题下载服务。

### 为什么修改后“应用到 Codex”不可点击？

Theme Studio 不自动保存版本。请先处理对比度或素材校验问题，然后点击“保存版本”；只有已保存的精确版本可以应用或导出。

### 预览与真实 Codex 为什么可能有差异？

预览与 Runtime 共用颜色、背景、surface 和安全布局模型，但 Codex 自身更新可能改变内部结构。请记录 Codex 版本、页面路径和截图，并通过 Issue 提交；不要添加任意 CSS 或脆弱选择器来掩盖问题。

### 可以使用网络图片、商业字体或明星/动漫素材吗？

主题包只接受本地素材，不接受网络 URL。你必须拥有图片、字体和人物形象的使用与再分发权；不确定时将主题设为 `localOnly: true`，不要公开上传 `.ocskin`。

### 如何恢复原始外观？

优先使用 Theme Studio 的“恢复原始皮肤”或：

```powershell
npm run runtime -- restore
```

随后通过 Codex 菜单或系统托盘正常退出，完成清理。

## 项目结构

```text
apps/theme-studio/          Theme Studio React 前端
packages/theme-schema/      Theme Schema v3 与视觉模型
packages/theme-core/        校验、目录、打包、存储
packages/cdp-adapter/       Codex UI surface 识别与主题编译
packages/theme-studio-core/ Theme Studio 合约与校验
runtime/windows/            Desktop Runtime、Controller、恢复（保留兼容包路径）
runtime/theme-studio-service/ 本地 Theme Studio 服务
themes/builtin/             发行主题与隔离的上游测试 fixture
tests/                      Schema、Runtime、UI 和文档测试
```

## 参与贡献

欢迎参与主题、Codex 新版本适配、测试、文档、可访问性和安装体验建设。提交前请阅读 [贡献指南](CONTRIBUTING.md)。最小流程：

```powershell
npm ci
npm run test
npm run typecheck
npm run build
npm run verify:commercial-assets
```

提交 UI 适配时，请同时提供对应的固定页面 fixture/测试；提交主题时，请提供来源、授权、Prompt/创作说明和素材哈希。Issue 和 PR 中不要上传聊天内容、真实项目名称、用户名、路径、端口、令牌或其他敏感信息。

## 更多文档

- [JinmoSkin 品牌指南](docs/JINMOSKIN_BRAND_GUIDE.md)
- [商业素材准入与发布隔离政策](docs/JINMOSKIN_COMMERCIAL_ASSET_POLICY.md)
- [品牌与兼容身份迁移说明](docs/JINMOSKIN_IDENTITY_MIGRATION.md)
- [v0.1.0 发布说明](docs/releases/v0.1.0.md)
- [v0.1.0-alpha.1 历史发布说明](docs/releases/v0.1.0-alpha.1.md)
- [自定义主题指南](docs/custom-theme-guide.md)
- [Theme Studio 开发说明](docs/theme-studio.md)
- [主题格式与安全规则](docs/theme-format.md)
- [Windows Runtime 与兼容性门](docs/runtime-windows.md)
- [macOS Runtime 与实机验收](docs/runtime-macos.md)

## 许可证

JinmoSkin 源自上游 [OpenChatGPTSkin](https://github.com/u2bo/OpenChatGPTSkin)。源代码和项目文档继续采用仓库根目录的 [MIT License](LICENSE)，并保留上游声明 `Copyright (c) 2026 OpenChatGPTSkin contributors`。第三方与衍生来源说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

主题媒体不因根 MIT License 自动获得许可：`jinmo-midnight` 以其目录内的 `LICENSE.md` 和 `PROVENANCE.md` 为准；用户导入素材的版权与再分发责任由用户承担。

## 免责声明

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.

“Codex”“ChatGPT”和相关产品名称属于其各自权利人。JinmoSkin 不修改 Codex 安装包、不绕过签名，也不访问账号或 API 凭据；Codex 更新仍可能要求 Runtime 适配。
