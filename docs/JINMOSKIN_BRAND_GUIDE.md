# JinmoSkin 品牌指南

状态：品牌与商业素材隔离阶段的品牌基线（2026-07-22）。

本文规定 JinmoSkin 的名称、文案和临时视觉标识用法。产品代码中的单一事实来源是 `packages/product-identity/src/index.ts`；本文用于说明如何使用这些字段，不应成为另一份可执行配置。

## 1. 标准产品身份

| 项目 | 标准内容 |
|---|---|
| 产品名称 | `JinmoSkin` |
| 短名称 | `JinmoSkin` |
| 英文副标题 | `Independent themes for Codex Desktop` |
| 中文描述 | `Codex Desktop 独立第三方主题与皮肤平台` |
| 英文描述 | `An independent third-party theme and skin platform for Codex Desktop.` |
| 官网 | `https://codexskin.jinmotech.com` |
| 项目仓库 | `https://github.com/jinmo2482/JinmoSkin` |
| 支持入口 | `https://github.com/jinmo2482/JinmoSkin/issues` |
| 英文免责声明 | `JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.` |

中文材料需要对应说明时，使用：

> JinmoSkin 是独立第三方项目，与 OpenAI 不存在隶属关系，也未获得 OpenAI 背书。

英文免责声明是统一产品配置中的规范文本；中文句子是等义说明，不能替代英文规范文本。About 页面、官网、发布说明和其他可能让用户判断项目关系的入口应展示规范免责声明，并提供 JinmoSkin 官网链接。

## 2. 名称与大小写

- 正式写法始终是 `JinmoSkin`：`J`、`M`、`S` 大写，其余字母小写，中间不加空格或连字符。
- 标题、正文、HTML metadata、无障碍名称、文件说明和法律文本均使用 `JinmoSkin`。
- 不使用 `Jinmoskin`、`Jinmo Skin`、`Jinmo-Skin`、`JINMO Skin` 或其他变体作为产品名称。
- Theme Studio 当前将名称转换为 `JINMOSKIN` 的小型装饰标签只是一种视觉排版，不构成第二种规范拼写；可复制文本、无障碍文本和上下文中的正式名称仍应是 `JinmoSkin`。
- `OpenChatGPTSkin` 只在上游归属、历史兼容身份或迁移说明中出现，不作为 JinmoSkin 的对外产品名。

产品名称可以和功能名分开写，例如 `JinmoSkin Theme Studio`、`JinmoSkin Runtime`。不得把兼容对象并入主品牌，例如不得使用 `Codex JinmoSkin`、`OpenAI JinmoSkin` 或 `JinmoSkin for OpenAI` 作为产品名称。

## 3. 中英文文案

短版首屏或卡片优先使用英文副标题：

> Independent themes for Codex Desktop

中文产品介绍使用：

> Codex Desktop 独立第三方主题与皮肤平台

英文完整介绍使用：

> An independent third-party theme and skin platform for Codex Desktop.

文案应先说明 JinmoSkin 是什么，再描述它与 Codex Desktop 的兼容关系。不要让 `Codex`、`OpenAI` 或 `ChatGPT` 在版式、字号、位置或域名解释上看起来像 JinmoSkin 的主品牌或共同品牌。

## 4. Codex、OpenAI 与 ChatGPT 的描述性使用

`Codex` 只能用于准确说明兼容对象、运行环境或测试对象。`OpenAI` 只能用于免责声明、必要的事实归属、商标归属说明或指向其材料的准确引用。`ChatGPT` 不属于 JinmoSkin 产品名称；仅在确有必要的历史、技术或第三方说明中描述性使用。

允许的表达包括：

- `JinmoSkin 为 Codex Desktop 提供独立第三方主题与皮肤功能。`
- `Compatible with Codex Desktop`，前提是相应版本已经过验证，并同时保留第三方免责声明。
- `JinmoSkin is an independent third-party project ...` 的规范免责声明。
- `Derived from OpenChatGPTSkin` 的上游归属说明。

描述性使用不得：

- 把 Codex、OpenAI 或 ChatGPT 放入 JinmoSkin 的产品名、字标、域名解释、应用图标或主题名称中；
- 使用 OpenAI、ChatGPT、Codex 的官方 Logo、图标、字标或容易混淆的仿制图形；
- 模仿 OpenAI 的产品界面、品牌布局、配色或营销语气，使用户误认为 JinmoSkin 是第一方产品；
- 暗示 OpenAI 对 JinmoSkin 的质量、安全性、兼容性或商业发行作出承诺。

兼容性描述必须具体、可验证，并可注明适用的 Codex Desktop 版本；不得把“兼容”扩写成“授权”“认证”或“推荐”。

## 5. 禁止使用的品牌表达

在 JinmoSkin 的营销、界面、发布材料、社交媒体和支持回复中，禁止使用会制造关联误解的表达，包括但不限于：

- `OpenAI 官方`、`Codex 官方`、`官方主题平台`、`官方插件`；
- `OpenAI 授权`、`Codex 授权`、`官方认证`、`官方推荐`；
- `OpenAI 合作伙伴`、`与 OpenAI 合作`、`联合开发`、`联合发布`；
- `endorsed by OpenAI`、`approved by OpenAI`、`authorized by OpenAI`、`official Codex themes`；
- `OpenAI JinmoSkin`、`Codex Skin by OpenAI` 或其他共同品牌式命名；
- `唯一指定`、`第一方` 等没有可核验证据或会造成隶属关系误解的表述。

也不得把项目自行维护的网站称为“OpenAI 官网”“Codex 官网”，或把 JinmoSkin 的支持渠道描述为 OpenAI/Codex 官方支持。可以准确称为“JinmoSkin 官网”或“JinmoSkin 项目网站”。

## 6. 临时字标与几何标识

当前品牌资产是过渡方案，不是对第三方标识的改绘：

- **纯文字字标**：仅使用规范拼写 `JinmoSkin`，采用系统字体或仓库明确批准的可分发字体。不得下载、嵌入或描摹来源不明的第三方字体。
- **临时几何标识**：`assets/branding/jinmoskin-mark.svg` 及其可复现的 WebP 输出是由仓库脚本按固定参数生成的抽象分层轮廓。它不包含人物、角色、官方产品截图、第三方 Logo，也不表示 OpenAI、ChatGPT 或 Codex。
- 几何标识可以和纯文字字标并列，但不得与 OpenAI、ChatGPT、Codex 的标识组合成锁定式 Logo，不得代替 Codex 应用图标，也不得在版式上暗示联合品牌。
- 生成方法、参数和 SHA-256 以 `assets/branding/PROVENANCE.md` 及生成脚本为准；衍生输出必须保持同样的来源记录。
- 对这些临时素材只陈述原创生成过程和来源，不使用 `registered`、`trademarked`、`注册商标`、`拥有商标权` 或类似权利主张。本文也不主张 JinmoSkin 名称、字标或几何标识的商标权。

如果未来采用正式视觉系统，应另行完成相似性审查、来源记录、字体许可审查和商业发布准入；在该审查完成前，临时几何标识不得被描述为 OpenAI/Codex 官方或授权标识。

## 7. 上游归属、许可与通知

JinmoSkin 源自上游项目 OpenChatGPTSkin（`https://github.com/u2bo/OpenChatGPTSkin`）。品牌迁移不改变上游代码和项目文档适用的 MIT License，也不抹除 `Copyright (c) 2026 OpenChatGPTSkin contributors` 等上游版权声明。

发布或复制实质性代码时必须：

1. 保留仓库根目录 `LICENSE` 中的 MIT 许可文本和上游版权声明；
2. 按实际发布载荷保留并补全 `THIRD_PARTY_NOTICES.md` 及其他必需通知；
3. 分别核验主题、图片、字体、截图和第三方素材的权利，不能用 MIT 代码许可替代素材授权；
4. 不把保留上游归属表述为上游、OpenAI 或任何第三方对 JinmoSkin 的认可。

产品品牌、兼容身份和开源许可是三个不同层面：展示名可以是 JinmoSkin，内部兼容标识可以暂时保留 OpenChatGPTSkin，而上游 MIT 归属必须持续保留。
