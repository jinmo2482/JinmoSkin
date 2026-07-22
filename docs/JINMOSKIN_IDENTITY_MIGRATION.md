# JinmoSkin 身份迁移边界与后续策略

状态：品牌与商业素材隔离阶段的兼容性记录（2026-07-22）。

本文区分“用户可见品牌”和“长期兼容身份”。本阶段的目标是把可安全变更的展示层改为 JinmoSkin，同时避免一次字符串替换破坏现有安装、用户数据、主题包、IPC、升级链路或发布验收。

## 1. 当前决策

身份分成两个平面：

1. **展示平面**：产品名称、说明、网页 metadata、Studio、CLI 与 Runtime 的用户提示、官网和免责声明。该平面以 `packages/product-identity/src/index.ts` 的 `PRODUCT_IDENTITY` 为单一事实来源，规范品牌为 `JinmoSkin`。
2. **兼容平面**：npm package/bin 名称、文件格式、Schema、数据路径、序列化键、环境变量、IPC 端点和协议、安装器与发布包身份。该平面在本阶段保持原值，不能从展示名称推导，也不能通过全仓库字符串替换更名。

因此，用户在 Studio 中看到 JinmoSkin，同时在磁盘路径、命令名或发布载荷中看到 `OpenChatGPTSkin`，是本阶段有意保留的升级兼容行为，不代表品牌配置失效。

## 2. 本阶段已经修改的内容

| 区域 | 当前实现 |
|---|---|
| 统一配置 | 新增 `@open-chatgpt-skin/product-identity` 工作区包；导出冻结的 `PRODUCT_IDENTITY`，包含产品名、官网、仓库、支持链接、中英文描述、副标题、免责声明和上游信息。包名保留旧 scope。 |
| Theme Studio | 页面标题和 metadata、启动/加载界面、导航与产品标题、About、官网入口、免责声明、安全会话提示和编辑器中的用户可见品牌改为 JinmoSkin，并从统一配置读取可复用文案。 |
| CLI / 本地服务 | Theme Studio 服务的用户可见错误、恢复建议、启动说明和 URL 提示使用 JinmoSkin；版本与兼容环境变量仍使用旧标识。 |
| Runtime | 启动器、发现、平台选择、控制端错误和恢复建议中的产品称呼使用 JinmoSkin；错误码、协议字段、端点名称和路径不变。 |
| 项目公共 metadata | 根 package 的说明、仓库、homepage 和 issues 链接指向 JinmoSkin 信息；根 package 的内部 `name` 仍为 `open-chatgpt-skin`。 |
| 独立性说明 | About 等合适位置显示 `JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.`，并链接 `https://codexskin.jinmotech.com`。 |
| 上游归属 | `upstreamProjectName` 和 `upstreamRepositoryUrl` 明确保留 OpenChatGPTSkin；根 `LICENSE` 的上游 MIT 许可和版权声明保持不变。 |

本阶段没有把发布安装器、portable 包或 macOS app 的旧展示名强行改为 JinmoSkin。原因见第 4 节。

## 3. 本阶段明确保持不变的兼容身份

### 3.1 包、命令、主题格式与序列化标识

| 身份 | 保留值 / 行为 | 兼容原因 |
|---|---|---|
| 根 package 名 | `open-chatgpt-skin` | lockfile、工作区和脚本引用稳定性。 |
| npm scope | `@open-chatgpt-skin/*` | 所有工作区依赖、构建输出和发布载荷路径均使用该 scope。统一身份包本身也有意使用此 scope。 |
| CLI bin | `open-chatgpt-skin-theme`、`open-chatgpt-skin-runtime`、`open-chatgpt-skin-studio` | 现有脚本、用户命令和发布 launcher 可能依赖这些入口。 |
| 主题扩展名 | `.ocskin` | 已有主题包、导入导出和文件关联兼容性。不得新增或替换为 `.jmskin`。 |
| 主题 MIME | `application/vnd.open-chatgpt-skin+zip` | Studio 与服务之间的导入导出契约。 |
| Theme Schema | 当前写入 v3；继续读取并迁移 v1/v2 | 更名不构成 Schema 版本变更，现有主题数据必须可读。 |
| 浏览器本地键 | `open-chatgpt-skin:studio-preferences:v1` | 保留现有语言和配色偏好。 |
| Runtime DOM 标记 | `data-open-chatgpt-skin*` 及现有 `--ocs-*` 变量 | 注入、回滚、Surface 识别和清理逻辑依赖这些机器标识；它们不是用户可见品牌。 |

现有错误码、主题 ID、迁移键和其他序列化字段同样不得仅因品牌变更而重命名。

### 3.2 用户数据目录

生产数据根目录继续使用：

- Windows：`%LOCALAPPDATA%\OpenChatGPTSkin`
- macOS：`~/Library/Application Support/OpenChatGPTSkin`

其下的 `runtime`、`install`、`theme-store`、`theme-studio/drafts` 等布局不变。Runtime 中已存在从更早的 `OpenCodexSkin` 数据目录到 `OpenChatGPTSkin` 的一次性安全迁移；本阶段不改写该历史迁移，不增加从 `OpenChatGPTSkin` 到 `JinmoSkin` 的迁移，也不合并两个同时存在的数据目录。

保留旧路径可确保安装覆盖升级、卸载时的“保留个人数据”行为、Studio 草稿和个人主题继续工作。界面中的 JinmoSkin 名称不能用作运行时数据目录计算依据。

### 3.3 环境变量

以下环境变量名称保持不变：

- `OPEN_CHATGPT_SKIN_INSTALL_ROOT`
- `OPEN_CHATGPT_SKIN_VERSION`
- `OPEN_CHATGPT_SKIN_REPOSITORY_URL`
- `OPEN_CHATGPT_SKIN_REQUEST_JSON`

它们分别参与安装根、版本注入、开发/服务仓库链接覆盖和 Windows 原生进程检查请求。现阶段不增加同义的 `JINMOSKIN_*` 变量，避免不明确的优先级和 launcher/子进程版本错配。

### 3.4 pipe、socket 与控制协议

Runtime 控制端点保持：

- Windows named pipe：`\\.\pipe\OpenChatGPTSkin-<identity-sha256-prefix>`
- macOS Unix socket：`<secure-socket-directory>/OpenChatGPTSkin-<identity-sha256-prefix>.sock`；默认目录参数为 `/tmp`

控制协议继续使用 `protocolVersion: 1`，现有 frame、`requestId`、命令、响应、错误码和权限校验不变。更名不得放宽 pipe/socket 所有者检查、帧大小限制或 CDP URL 安全边界，也不得产生两个互不知情的 Runtime controller。

### 3.5 release manifest 与 portable 载荷

`release-manifest.json` 仍采用 `schemaVersion: 1`，并保留：

- `product: "OpenChatGPTSkin"`
- Windows `entry: "OpenChatGPTSkin.cmd"`
- macOS/Unix portable `entry: "OpenChatGPTSkin"`
- staging 根目录名 `OpenChatGPTSkin`

portable 文件名继续为：

- Windows：`OpenChatGPTSkin_<version>_windows_<arch>.zip`（当前正式 Windows 目标为 x64）
- macOS：`OpenChatGPTSkin_<version>_macos_<arch>.tar.gz`
- macOS DMG：`OpenChatGPTSkin_<version>_macos_<arch>.dmg`

manifest 验证器、archive 验收、GitHub Actions artifact glob、checksums、README 下载示例和 launchers 共同依赖这些值。本阶段不单独修改其中任何一个。

### 3.6 Windows Installer、注册表与快捷方式

Windows 发布身份继续使用：

| 项目 | 当前保留值 |
|---|---|
| Inno Setup AppId | `{A7E2825E-2E95-4AF1-B0B7-CC5D7482AF36}` |
| 卸载注册表 | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\{A7E2825E-2E95-4AF1-B0B7-CC5D7482AF36}_is1` |
| Installer AppName | `OpenChatGPTSkin` |
| Publisher | `JinmoSkin Contributors` |
| Publisher URL | `https://codexskin.jinmotech.com` |
| Support URL | `https://github.com/jinmo2482/JinmoSkin/issues` |
| 默认安装目录 | `%LOCALAPPDATA%\Programs\OpenChatGPTSkin` |
| 开始菜单组 | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\OpenChatGPTSkin` |
| 启动快捷方式 | `OpenChatGPTSkin.lnk` |
| 卸载快捷方式 | `卸载 OpenChatGPTSkin.lnk` |
| 安装器文件名 | `OpenChatGPTSkin_<version>_windows_x64_Setup.exe` |
| 安装入口 | `OpenChatGPTSkin.cmd` |

AppId 是覆盖升级和卸载注册的核心身份。注册表路径、InstallLocation 验收、开始菜单组、快捷方式和数据保留测试均围绕同一旧身份构建；本阶段既不换 AppId，也不创建第二套注册表或快捷方式身份。Publisher、Publisher URL、Support URL 和启动/错误提示不参与升级识别，因此已安全更新为 JinmoSkin 展示信息。

### 3.7 macOS bundle identity

macOS 发行链继续保留：

| 项目 | 当前保留值 |
|---|---|
| app bundle 名 | `OpenChatGPTSkin.app` |
| `CFBundleIdentifier` | `io.github.u2bo.openchatgptskin` |
| `CFBundleName` | `OpenChatGPTSkin` |
| `CFBundleDisplayName` | `OpenChatGPTSkin` |
| `CFBundleExecutable` | `OpenChatGPTSkin` |
| 自定义 plist 键 | `OpenChatGPTSkinProductVersion`、`OpenChatGPTSkinArchitecture` |
| bundle 内 launcher | `Contents/MacOS/OpenChatGPTSkin` |

app 构建、DMG 布局、portable archive、plist 校验和 macOS acceptance 都校验这些名字。`CFBundleIdentifier` 还可能影响 LaunchServices、签名/公证、偏好和未来更新识别，因此本阶段不把它当成普通展示文案修改。

## 4. 延后的发布展示名及原因

下列内容虽然能被用户看到，但与升级身份高度耦合，所以整体延后：

- Windows Installer 的 `AppName`、安装器文件名、默认目录、开始菜单组、快捷方式和 launcher；
- portable archive 文件名、解压根目录和 launcher；
- `release-manifest.json` 的 `product` 与 `entry`；
- macOS `.app` 名称、显示名、可执行文件名、bundle identifier、DMG/portable 文件名和自定义 plist 键；
- 引用上述名称的 CI artifact glob、checksum 生成、发布文档和 acceptance 测试。

只修改其中的“显示名”会让同一版本同时出现 JinmoSkin 与 OpenChatGPTSkin 的不一致发布身份；连同兼容身份一起修改又可能造成覆盖升级失效、重复卸载项、重复快捷方式、旧数据不可见、portable 验收失败，或 macOS 把新版识别为另一应用。因此本阶段选择保留一套可验证的旧发布身份，并在 Studio/CLI/Runtime 的安全展示层先使用 JinmoSkin。

## 5. 升级兼容性承诺

- 现有 Windows 安装应继续通过原 AppId 原位升级，不能静默创建第二个卸载项。
- 升级、重装和替换 portable 程序文件时，不移动或删除 `%LOCALAPPDATA%\OpenChatGPTSkin` 与 macOS 对应数据目录。
- 不因展示名改变而修改 `.ocskin`、Theme Schema、主题 ID、错误码、协议字段或 Runtime 安全边界。
- 不自动合并两个数据目录；目标目录已存在时，任何未来迁移都必须停止并给出明确恢复方法。
- JinmoSkin 发布物必须继续携带根 `LICENSE` 中的上游 MIT 许可和版权声明，并按实际载荷提供第三方通知。品牌迁移不改变这些义务。

## 6. 未来迁移策略

后续若要把兼容平面迁移为 JinmoSkin，应作为独立的、可回滚的升级项目实施，而不是字符串替换。

### 阶段 A：冻结映射并选择升级模型

1. 建立旧标识到新标识的机器可读映射，涵盖 package/bin、数据路径、环境变量、IPC、manifest、installer、registry、shortcuts、artifacts 和 macOS bundle。
2. 明确 Windows 与 macOS 分别采用“原位升级”还是“并行安装”。AppId/CFBundleIdentifier 是否保持必须先作产品与签名决策，不能在实现过程中临时改变。
3. 记录受支持的最低旧版本、迁移窗口、回滚版本和用户可见提示。

### 阶段 B：先增加双读兼容，再切换写入

1. 新环境变量如确需引入，应定义明确优先级，短期同时读取旧变量；packaged launcher 在过渡期传递一致版本，禁止同一进程得到冲突值。
2. package 或 bin 更名时先提供旧命令 wrapper/alias 和弃用说明；工作区依赖与载荷路径原子更新。
3. 若更改 pipe/socket 名称，客户端在受限迁移窗口内可安全发现旧端点，但 server 必须保持单 controller、所有者验证和原有权限；不得通过双监听放宽安全边界。
4. 若 `release-manifest` 的 `product` 或 `entry` 改变，应提升 manifest schema 或提供显式兼容解析器；读取器先支持旧、新两种，写入器随后切换。

### 阶段 C：安全迁移数据与安装身份

1. 数据迁移采用“目标不存在才迁移”的原子策略，迁移前获取 controller/应用锁并验证源、目标均为普通目录；不得跟随符号链接、不得覆盖或隐式合并。
2. 迁移前生成可核验清单或备份，迁移后校验主题、草稿、Runtime 状态和权限；失败时恢复旧目录并保留诊断信息。
3. Windows 原位升级应先用上一正式版安装，再运行新版 installer，验证 AppId、注册表、InstallLocation、卸载器、快捷方式去重和个人数据；若选择新 AppId，则必须明确处理并行安装、旧版卸载和数据所有权。
4. macOS 更换 bundle identifier 前完成签名、公证、LaunchServices、偏好/钥匙串、更新器和数据容器影响评估。只改 `CFBundleDisplayName` 与更换 bundle identifier 必须作为不同风险决策处理。

### 阶段 D：原子切换发布链并保留回滚

1. 同一变更中更新 artifact 名、staging 根、launcher、manifest、installer、DMG、CI glob、checksums、文档和 acceptance，不发布混合身份载荷。
2. 验证旧版到新版升级、同版本覆盖安装、卸载保留数据、portable 解压替换、macOS app 替换和回滚。
3. 至少在完整迁移窗口内保留旧格式/命令的读取或转发支持；只有在发布说明、测试矩阵和恢复工具齐备后才删除旧兼容代码。

任何未来迁移均不得顺带修改 CDP URL 白名单、恢复 DOM `textContent` 扫描、降低 archive/IPC 校验，或改变 Theme Schema 来适配品牌名。品牌、升级身份与安全门禁必须分别评审。
