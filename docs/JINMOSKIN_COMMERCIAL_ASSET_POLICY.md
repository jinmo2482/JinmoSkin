# JinmoSkin 商业素材准入与发布隔离政策

状态：品牌与商业素材隔离阶段，2026-07-22。

本文定义仓库视觉素材进入 JinmoSkin 商业发布载荷前必须满足的工程准入条件。它与 `config/commercial-assets.json`、`scripts/commercial-assets.ts` 和发布暂存验证共同构成 fail-closed 边界：仓库中存在某个文件，不等于该文件获准商业分发。

> 本政策记录工程证据与发布边界，不是法律意见，也不替代商标、肖像、版权、开源许可证或适用地区法律的专业审查。

## 1. 核心规则

1. `assets/`、`themes/` 和 `docs/assets/` 是受监控根目录。其中每个普通文件都必须在 `config/commercial-assets.json` 中有且只有一条分类记录和固定 SHA-256；未登记文件直接使验证失败。
2. 只有分类为 `jinmoskin-distributable`、具有完整权利证据，并且被目标发布 profile 明确引用的文件，才可以进入对应商业载荷。
3. “仓库可保留”“开发时可读取”“主题格式校验通过”都不代表“商业发布获准”。`upstream-fixture`、`development-demo` 和 `blocked` 均不得进入商业发布 profile。
4. 发布载荷必须从准入 profile 生成，而不是复制整个主题目录或源 catalog。当前商业桌面 profile 为 `desktop-commercial`。
5. 根 `LICENSE` 和 `THIRD_PARTY_NOTICES.md` 是商业桌面载荷的必需声明文件；缺失、内容哈希不符或未列入 release manifest 都会失败。静态市场站点使用独立的 `market-web` profile，只选择已批准的 JinmoSkin 标识，不会复制整个 `assets/` 目录。
6. 分类和哈希不能用来创造权利。没有足够证据的素材按不可发行处理，直至完成独立审查和显式准入。

## 2. 四种分类

| 分类 | 含义 | 可进入商业发布 profile |
|---|---|---|
| `upstream-fixture` | 为兼容性、回归测试或历史追溯而保留的上游素材。保留不表示 JinmoSkin 获得其商业分发权。 | 否 |
| `development-demo` | 仅用于本地开发、原型或演示的素材；尚未完成商业权利准入。 | 否 |
| `jinmoskin-distributable` | 已完成 JinmoSkin 权利和来源归档、文件级校验，并可被某个发布 profile 进一步选择的素材。 | 仅在 profile 明确选择时可以 |
| `blocked` | 已知不应进入商业产物的素材，例如权利不明的旧 Logo、产品截图、人物或角色概念图。 | 否 |

`releaseTargets` 是第二道门。即使文件已经是 `jinmoskin-distributable`，没有列入相应 profile 或主题的 release 文件集合，也不能被暂存。分类变化、文件内容变化和发布目标变化都必须经过新的审查。

## 3. 当前准入与隔离结论

### 已有 JinmoSkin 原创证据

- `assets/branding/jinmoskin-mark.svg` 和 `assets/branding/jinmoskin-mark.webp`：由 `scripts/generate-jinmoskin-assets.mjs` 的固定几何参数生成，权利与输出哈希记录在 `assets/branding/PROVENANCE.md`。
- `themes/builtin/jinmo-midnight/`：主题定义、背景和预览为 JinmoSkin 原创首发主题；`LICENSE.md` 给出 MIT 授权，`PROVENANCE.md` 记录生成条件及输出哈希，`manifest.json` 记录发布文件字节数与哈希。
- 生成过程不访问网络、不使用随机输入、不加载字体或第三方视觉材料。固定输入和固定编码参数提供可重复生成证据；原始 RGBA 哈希用于校验视觉目标，编码文件 SHA-256 用于校验字节身份。

这些证据支持把对应文件分类为 `jinmoskin-distributable`；实际进入哪个产物仍由 profile 决定。当前桌面商业主题清单只允许 `jinmo-midnight`，源 catalog 中的其他主题不会被复制到商业 catalog；`market-web` 只允许 Vite 精确引用 `jinmoskin-mark.svg`。

### 必须留在商业发布边界之外

- `themes/builtin/future-idol-cyan/`
- `themes/builtin/glacier-aurora/`
- `themes/builtin/mountain-mist/`
- `themes/builtin/rose-carpet-star/`

上述四套上游主题按 `upstream-fixture` 保留，以维持开发和兼容性测试；现有 `LicenseRef`、Prompt、作者字段或哈希不是商业分发授权，因此它们不属于任何商业发布 profile。

下列已知风险素材按 `blocked` 管理，不得进入安装包、便携包、网站 bundle、应用商店图片或商业宣传材料：

- `assets/branding/open-chatgpt-skin-icon.svg`；
- `docs/assets/concepts/**`；
- `docs/assets/screenshots/**`。

对文件改名、转码、裁切或修改 metadata 不会改变结论。载荷验证还会拒绝与非发行素材 SHA-256 相同的内容，防止通过换路径绕过隔离。详细权利分析见 `docs/JINMOSKIN_ASSET_AUDIT.md`。

## 4. 机器可读 allowlist

`config/commercial-assets.json` 是唯一的商业素材机器准入清单，使用 schema version 1。它记录：

- 固定受监控根目录；
- 每个文件的规范 POSIX 相对路径、四类之一、SHA-256、可选媒体类型和发布目标；
- 每个主题的 ID、目录、分类和发布目标；
- 每个发布 profile 的直接素材、主题和根声明文件。

验证器拒绝以下情况：

- 受监控目录出现未知、缺失、重复、大小写冲突或符号链接文件；
- 路径不规范、包含目录穿越或 Windows 保留名；
- 声明哈希与实际内容不同；
- 非 `jinmoskin-distributable` 文件带有商业 release target；
- 媒体扩展名、声明 MIME 与文件签名不一致，或图片不能完整解码；
- SVG 含脚本、事件处理器、远程引用或字体依赖；
- 主题缺少 `theme.json`、`manifest.json`、`LICENSE.md`、`PROVENANCE.md`、preview，或 manifest 与本地素材不一致；
- 发布 catalog、release manifest、必需 notices 或实际载荷文件集合与 profile 不一致；
- 载荷含未批准媒体、受阻路径或已知受阻内容哈希。

`themes/catalog.json` 在商业载荷中是派生文件：发布过程只写入 profile 已批准的主题条目，不原样复制包含上游 fixture 的源 catalog。

## 5. 新素材准入证据

任何新 Logo、主题背景、preview、截图、插图、图标或字体，在分类为 `jinmoskin-distributable` 前至少需要：

1. 可核验的创作者或权利主体，以及创作、委托或授权关系；
2. 适用于商业使用、修改、复制、应用内嵌入、预览展示和再分发的许可证全文或书面授权；
3. 原始来源、不可变 SHA-256、创建/取得日期和审核记录；
4. 第三方商标、人物肖像、角色、场景、数据和隐私信息的识别与处理结论；
5. 字体的桌面/Web/应用嵌入及再分发权限；不得只记录 font family 名称；
6. AI 或程序生成素材的工具/模型、账号或权利归属、生成日期、当时适用条款、输入素材、Prompt/参数、人工编辑和参考图记录；
7. 对应的文件级 `LICENSE`/`PROVENANCE` 证据，以及与最终输出一致的哈希；
8. 人工视觉复核，确认没有第三方 Logo、受保护角色、真实个人或敏感项目数据。

主题还必须通过现有 Schema v3 和主题 manifest 校验，并且所有发布素材本地化。`.ocskin` 技术校验只证明包结构有效，不证明提交者拥有发布权；市场侧仍需保存授权全文、审核人、审核时间、结论和撤回记录。

## 6. 准入操作流程

1. 先归档来源、许可证、provenance 和人工审核证据。
2. 计算最终字节的 SHA-256，并在 `config/commercial-assets.json` 中显式登记分类；不要为了让构建通过而盲目更新哈希。
3. 只有审核通过后才设置 `jinmoskin-distributable`，并按最小范围添加 release target/profile。
4. 运行源树验证：

   ```powershell
   npm run verify:commercial-assets
   ```

5. 暂存正式载荷后再验证实际产物：

   ```powershell
   npm run verify:commercial-assets -- --payload <staged-payload-directory>
   ```

6. 发布审查同时检查 release manifest、checksums、根 `LICENSE`、`THIRD_PARTY_NOTICES.md`、依赖许可证和目标平台运行时声明。

任何一步失败都应阻止商业发布。不得通过关闭验证器、复制未过滤 catalog、把受阻素材移出受监控目录或复用受阻内容到新路径来绕过政策。

## 7. 政策边界与仍需完成的工作

本 allowlist 能证明“实际字节与已审核记录一致”以及“产物只含 profile 选择的受监控素材”，但它不能单独证明版权/商标结论正确，也不生成完整依赖物料清单。

特别是，当前 `THIRD_PARTY_NOTICES.md` 保留直接依赖和已知原生运行时风险清单，但不宣称已经完成所有 npm 传递依赖、可选平台二进制、Node.js、Sharp/libvips、图像编解码库或单 HTML 内联代码的完整 SBOM/许可证闭环。每个正式发行候选仍应从确切 lockfile 和最终载荷生成 SPDX/CycloneDX SBOM，收集所需 LICENSE/NOTICE，并对目标平台逐项复核。

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
