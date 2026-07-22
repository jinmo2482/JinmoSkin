# JinmoSkin 素材与版权基线审计

审计日期：2026-07-22  
上游基线：`u2bo/OpenChatGPTSkin`，commit `9b9e944177e359ee1a4d472f10e5b84e89804957`（tag `v0.1.0`）

> 本文是工程侧的权利证据清点，不是法律意见。结论只回答“仓库中是否已有足够证据支持 JinmoSkin 商业发行”；没有证据不等于权利一定不存在，但在取得证据前必须按不可发行处理。

## 1. 结论摘要

1. 根 `LICENSE` 的 MIT 条款覆盖源代码和项目文档，但文件中的 `Asset notice` 明确排除内置主题背景、源图、预览、产品截图、用户素材、字体、商标和第三方内容。
2. 四套内置主题的 `LICENSE.md` 只是来源记录：包含自定义 `LicenseRef`、作者名、日期、生成描述、Prompt 和 SHA-256；它们没有授予复制、修改、商业发行或再许可的条款，因此不能作为 JinmoSkin 商业发行授权。
3. 三张概念图明确仅供演示，其中分别使用三上悠亚姓名/肖像、星宫莓角色和孙悟空/超级赛亚人角色；必须从 JinmoSkin 商业网站、安装包、宣传材料和商店截图中排除。
4. 文档截图混合了官方 Codex/ChatGPT 界面、OpenAI/第三方名称、主题图及可能的真实项目信息。它们不受 MIT 自动授权，必须重做为使用合规素材和纯虚构数据的 JinmoSkin 截图。
5. 当前 SVG Logo 没有独立授权声明，且根许可证明确不自动覆盖 Logo/商标。JinmoSkin 应使用新创作并完成权利归档的品牌标识。
6. 仓库没有字体二进制；主题只引用系统字体名称。未来上传的 WOFF2 必须逐个取得嵌入和再分发权。
7. 前端使用 Phosphor Icons（MIT），但当前单 HTML/发布载荷没有完整的第三方 notices 汇总。商业发行前应生成 SBOM 和 `THIRD_PARTY_NOTICES`，不能只携带项目根 MIT 文本。

在上述权利缺口关闭前，JinmoSkin 可以复用 MIT 代码并继续架构开发，但不得把现有概念图、截图、Logo 或四套内置主题素材直接作为 JinmoSkin 商业发行素材。

## 2. 许可证边界

| 对象 | 当前依据 | 商业发行判断 | 处理 |
|---|---|---|---|
| `.ts`、`.tsx`、`.css`、构建脚本、测试及文本项目文档 | 根 `LICENSE`：MIT，Copyright 2026 OpenChatGPTSkin contributors | 可以，须保留版权和许可文本；第三方依赖另算 | 保留上游版权，不改写历史归属 |
| 内置主题图片、源图、预览 | 根 `LICENSE` 的 Asset notice 明确排除 | 证据不足 | 暂停发行，取得明确授权或替换 |
| 产品截图、概念图 | 根 Asset notice 明确排除；README 还将概念图标记为演示 | 不能默认商用 | 商业发行排除并重制 |
| Logo、产品名、Codex/ChatGPT/OpenAI 标识 | 根 Asset notice/README 说明商标属于各权利人 | 不能由 MIT 推导商标权 | 新建 JinmoSkin 品牌资产；第三方名称只作必要的指称性使用 |
| npm/Node/libvips 等第三方代码和资源 | 各依赖自身许可证 | 逐项遵守后才可发行 | 自动生成依赖许可证清单和 notices |

JinmoSkin 的固定免责声明应在网站页脚、关于页、下载页和桌面端关于界面显示：

> JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.

免责声明不能代替素材、商标、肖像或字体授权。

## 3. 内置主题素材

四套主题均由 `theme.json` 声明 `localOnly: false` 和 `LicenseRef-OpenChatGPTSkin-Original`，但该字段只是一项自我声明；`theme-core` 只验证字段形状和 attribution，不判断权利真实性。

另一个格式边界必须保留：`.ocskin` 本身不携带 `LICENSE.md`。`createOcskinFiles()` 只写入 `theme.json`、被声明的素材、可选 preview 和 `manifest.json`；内置 catalog 构建才把 `LICENSE.md` 旁置在主题目录。市场不能修改 `.ocskin` 格式来补这个缺口，而应在市场数据库/对象存储中单独保存许可全文和权利证据，在详情页展示，并为下载提供配套许可记录。

| 位置 | 类型与现有证据 | 商业发行 | 不确定项与建议 |
|---|---|---|---|
| `themes/builtin/future-idol-cyan/assets/source.png`、`assets/background.webp`、`preview.webp`、`LICENSE.md` | AI 生成虚拟歌姬；记录 Prompt 和两个 SHA-256 | 暂不可 | 未记录模型/服务、生成账号、生成时条款、输入素材、权利转让或明确商业授权；人物造型还需做已知虚拟歌手相似性审查 |
| `themes/builtin/glacier-aurora/assets/source.png`、`assets/background.webp`、`preview.webp`、`LICENSE.md` | AI 生成冰川极光；记录 Prompt 和哈希 | 暂不可 | 题材风险较低，但同样缺少生成平台条款和权利链；取得项目所有者书面许可后再评估 |
| `themes/builtin/mountain-mist/assets/source.png`、`assets/background.webp`、`preview.webp`、`LICENSE.md` | AI 生成山景；记录 Prompt 和哈希 | 暂不可 | 同上；还应做反向检索/近似作品审查 |
| `themes/builtin/rose-carpet-star/assets/source.png`、`assets/background.webp`、`preview.webp`、`LICENSE.md` | AI 生成礼服走廊，远处匿名人物轮廓；记录 Prompt 和哈希 | 暂不可 | 同上；需确认人物不对应真人、品牌活动或受保护场景 |

每份现有 `LICENSE.md` 都没有“permission is hereby granted”或等价授权条款，也没有指明一个有可核验法律主体的授权人。建议二选一：

- 由能够证明权利链的权利人向 JinmoSkin 出具明确、可存档的商业复制、修改、分发和再许可授权，并补齐生成工具/条款证据；或
- 不沿用这些图片，为 JinmoSkin 重新制作四套权利清晰的首发主题，并保留创作源文件、委托/劳动成果归属、模型条款快照、Prompt、哈希和人工审核记录。

不要只把 `author` 或 `licenseId` 从 OpenChatGPTSkin 改成 JinmoSkin；这会制造错误的权利声明。

## 4. 概念图：商业发行必须排除

| 文件 | 可识别内容 | 当前说明 | 结论 |
|---|---|---|---|
| `docs/assets/concepts/yua-mikami.png` | 三上悠亚姓名、中文名、可识别真人肖像和签名字样 | README 明确称为 concept，要求自行确认肖像/素材授权 | 从商业仓库发布物、网站、商店页和宣传中排除；没有书面肖像及图片授权不得使用 |
| `docs/assets/concepts/ichigo-hoshimiya.png` | 《偶像活动》星宫莓名称、角色形象和主题装饰 | 仅演示 | 从商业发行排除；免责声明不能替代角色授权 |
| `docs/assets/concepts/super-saiyan-goku.png` | 孙悟空、超级赛亚人、龙珠、服装/文字/图形元素 | 仅演示 | 从商业发行排除；属于高确定性的角色、作品和商标风险 |

这三张图即使不进入安装包，只要出现在商业网站、README 镜像、应用商店或社交宣传中，仍然构成公开使用，因此应在 JinmoSkin 对外发布前移除或换成完全原创的合规概念图。

## 5. 文档和产品截图

### 5.1 Theme Studio 截图

| 文件 | 内容 | 当前授权 | 建议 |
|---|---|---|---|
| `docs/assets/screenshots/index1.webp` | Theme Studio 浅色首页 | 无文件级素材授权 | 使用 JinmoSkin 新 UI、全新合规主题重新截图 |
| `docs/assets/screenshots/index2.webp` | Theme Studio 深色首页 | 无文件级素材授权 | 同上 |
| `docs/assets/screenshots/theme-studio.webp` | Theme Studio 编辑器；扩展名为 WebP，实际编码为 PNG | 无文件级素材授权 | 重制并修正真实 MIME/扩展名 |

### 5.2 主题在 Codex 中的截图

以下四张扩展名为 `.webp`，实际编码均为 JPEG：

- `docs/assets/screenshots/future-idol-cyan.webp`
- `docs/assets/screenshots/rose-carpet-star.webp`
- `docs/assets/screenshots/mountain-mist.webp`
- `docs/assets/screenshots/glacier-aurora.webp`

它们包含官方 Codex UI 和商标性文字，并混合上述授权未闭合的主题素材；侧栏项目文字虽有模糊处理，仍不应作为新品牌的商业素材。应使用测试账号、纯虚构项目和新授权主题重新制作，并确认截图使用符合官方产品条款。

### 5.3 Codex surface 截图

以下三张扩展名为 `.webp`，实际编码均为 PNG：

- `docs/assets/screenshots/surface-chatgpt-work.webp`
- `docs/assets/screenshots/surface-plugins.webp`
- `docs/assets/screenshots/surface-settings.webp`

风险包括：

- 官方 Codex/ChatGPT/OpenAI UI、产品名、插件名和图标；
- `surface-chatgpt-work.webp` 中清晰可见多个项目名和项目描述，不满足仓库自身“不得上传真实项目名”的隐私规则；
- 三图使用 `future-idol-cyan` 图像，而该图像的商业权利尚未闭合；
- 截图本身被根 Asset notice 排除在 MIT 外。

结论：三张图全部从 JinmoSkin 商业发行排除，不应只做裁切或继续模糊；应在隔离测试数据环境中重拍。

可读项目示例包括 `OpenChatGPTSkin`、`GPTRegister`、`DataMate`、`模型验证game`、`3dTree`、`Rag-Agent`、`AnythingLLM` 和 `汪铃集团AI项目` 等；这也是为什么不能把现有截图当作已经充分脱敏的素材。

## 6. 品牌图标、字体和其他视觉资源

| 位置 | 说明 | 商业发行 | 建议 |
|---|---|---|---|
| `assets/branding/open-chatgpt-skin-icon.svg` | 青色/白色星形 SVG；当前用于 macOS ICNS 生成；没有文件级授权或作者记录 | 不确定 | 不作为 JinmoSkin Logo；创建新 SVG/位图源并记录设计归属、字体和商标检索 |
| `apps/theme-studio` 中的 Phosphor React icons | `@phosphor-icons/react@2.1.10`，包元数据为 MIT | 可以，须带 MIT notice | 在第三方 notices 中保留作者和许可证；检查打包后的单 HTML 是否满足 notice 要求 |
| 主题字体文件 | 仓库中没有 `.woff2` | 无二进制可审 | 继续使用系统字体不构成字体再分发；市场上传的 WOFF2 必须有 Web/应用嵌入和再分发许可 |
| `Microsoft YaHei UI`、`Cascadia Code` 字符串 | 系统字体 family 名，不是随仓库分发的字体文件 | 通常不等于字体分发 | 不把系统字体复制进主题包；跨平台准备合法 fallback |

## 7. 第三方许可证与发布载荷

当前仓库只有根 `LICENSE` 和四份主题 `LICENSE.md`，没有 `THIRD_PARTY_NOTICES`、SBOM 或完整依赖许可证报告。发布过程会内置 Node.js、生产 npm 依赖和原生 `sharp/libvips`；前端单 HTML 还会内联 React 和图标代码。

已能确认的例子：

- `@phosphor-icons/react@2.1.10`：MIT；
- `sharp@0.34.5`：Apache-2.0，并携带 libvips/图像编解码依赖；
- 发布脚本会单独携带官方 Node.js `LICENSE`。

这不是完整清单。商业发布门必须增加：

1. 从锁文件和实际 production payload 生成 SPDX/CycloneDX SBOM；
2. 汇总所有需要保留的 copyright、LICENSE 和 NOTICE；
3. 对单 HTML 中内联的浏览器依赖也保留 notices；
4. 对 `sharp/libvips` 及其编解码库检查二进制分发义务；
5. CI 比较依赖/许可证变化并阻止未批准许可证进入产物；
6. notices 随 Windows/macOS 包和网站关于页一起分发。

## 8. JinmoSkin 市场素材准入建议

管理员上传通过 `.ocskin` 技术校验，不代表有权公开发布。市场领域层应另外保存并审核：

- 提交者/权利人的法律主体；
- 原始素材来源和不可变 SHA-256；
- 许可证全文或授权文件，而不是只有一个 `licenseId`；
- 商业使用、修改、再分发、主题包嵌入、预览展示等权利范围；
- 人物肖像、角色、商标、字体许可；
- AI 生成平台、模型、账号归属、生成日期、当时条款和人工编辑记录；
- 审核人、审核时间、结论、下架原因和审计日志。

自动准入的最低条件建议为：`kind=theme`、`localOnly=false`、attribution 存在、所有素材本地化、preview 存在且可完整解码、许可证在允许清单中、无人物/角色/Logo/商用字体不明项。即使满足自动条件，也应由管理员完成权利审核后才允许 `published`。

## 9. 对外发行分组

### 可保留

- MIT 源代码和文本项目文档，保留上游版权/许可；
- 已完成许可证 notices 的第三方开源依赖；
- `.ocskin` 格式、校验逻辑和不包含素材的测试 fixture。

### 必须替换或取得补充授权

- 四套内置主题的 source/background/preview；
- 所有产品截图；
- `open-chatgpt-skin-icon.svg`；
- 未来任何用户上传的图片和 WOFF2 字体。

### 必须从 JinmoSkin 商业发行排除

- `docs/assets/concepts/yua-mikami.png`；
- `docs/assets/concepts/ichigo-hoshimiya.png`；
- `docs/assets/concepts/super-saiyan-goku.png`；
- 含真实项目信息的现有 surface 截图，除非完全重制而非简单编辑原图。

## 10. 未解决问题

- 谁是 `OpenChatGPTSkin` 主题素材的实际权利主体，是否愿意向 JinmoSkin 授权？
- 四张 AI 源图由哪个模型/服务、哪个账号、在何种条款下生成？
- 生成过程中是否使用了参考图、LoRA、角色名称或第三方素材？
- 官方 Codex UI 截图用于商业宣传的允许范围是什么？
- 当前生产依赖的完整许可证/NOTICE/SBOM 尚未生成。
- JinmoSkin 新 Logo、首发主题和演示截图尚未创作和完成权利归档。

在这些问题关闭前，素材审计状态为：**代码可复用；现有视觉资产不得默认进入 JinmoSkin 商业发行**。
