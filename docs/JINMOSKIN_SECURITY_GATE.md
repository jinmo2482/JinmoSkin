# JinmoSkin Foundation 安全与商业准入门

审计日期：2026-07-22  
基线：`u2bo/OpenChatGPTSkin` commit `9b9e944177e359ee1a4d472f10e5b84e89804957`（`v0.1.0`）  
实施分支：`feat/jinmoskin-foundation`

## 1. 门禁目的与结论

本门禁只覆盖主题目录加载、`.ocskin` ZIP/媒体校验、CDP 目标选择、DOM 隐私、ShadowRoot 回滚和已知 npm 漏洞。它不替代素材权利审查、品牌审查、实机 Codex 兼容测试或未来市场上传服务的威胁建模。

结论为 **有条件通过 Foundation 技术门禁**：可以进入仅涉及代码和自有新素材的 JinmoSkin 品牌改造阶段；不得开放公共上传，不得发布现有内置主题、概念图、截图或上游 Logo，也不得据此宣称已经具备商业发行条件。

## 2. 已修复问题

| 问题 | 修复 | 自动验证 |
|---|---|---|
| 目录主题漏读独立头像和四个 suggestion 槽位 | `loadThemeDirectory()` 统一使用 schema 声明资源集合，保持去重、路径安全和稳定缺失错误 | `tests/directory.test.ts` |
| ZIP 可在解压前处理无界条目 | 在读取数据前解析并校验 central directory，限制条目数、名称、类型、压缩方式、单文件和累计大小 | `tests/archive-adversarial.test.ts` |
| 扩展名与真实媒体类型的关系不够可审计 | 显式返回声明扩展名、期望 MIME、magic bytes MIME 和匹配结果；不匹配继续 fail closed | `tests/media-signature.test.ts` |
| 任意 `app:` URL 可成为 CDP 候选 | `app:` 仅允许实机探测已有证据的主渲染 URL；Web 目标限定官方域名和 Codex 路径 | `tests/runtime-cdp-client.test.ts` |
| 账户识别读取可见文本 | 完全移除 Adapter 对账户按钮及设置主区域的 `textContent`/`innerText` 读取 | `tests/runtime-adapter.test.ts` 隐私故障测试 |
| 多 ShadowRoot 注入中途失败会遗留前序样式 | 引入本轮事务记录，失败时回收本轮全部 `<style>`/adopted sheet，保留注入前有效记录 | `tests/runtime-adapter.test.ts` ShadowRoot 故障测试 |
| Vite/esbuild/Sharp 已知漏洞 | Vite `6.1.0 → 6.4.3`、其 esbuild `→ 0.25.12`、Sharp `0.34.5 → 0.35.3`、libvips `→ 8.18.3` | Node 22/24、Sharp、图片处理、Studio 构建和 `npm audit` |

## 3. 未修复及继续阻塞的风险

- 现有内置主题、概念图、产品截图和 Logo 的商业授权未闭合；详见 `JINMOSKIN_ASSET_AUDIT.md`。
- 8 个文档截图的 `.webp` 扩展名与真实编码不一致。它们不进入 `.ocskin` 校验路径，本阶段按要求没有修改二进制素材；商业发行必须排除并重制。
- magic bytes 只证明容器签名，不证明图片可完整解码、像素预算安全、内容合规或权利有效。
- `.ocskin` 中的 `licenseId`/attribution 是声明，不是权利证据；市场仍需保存授权全文、来源、哈希和人工审核记录。
- CDP URL 结论依赖仓库中的 2026-07 实机探测证据。Codex Desktop 更新后必须重新采样并通过 DOM 兼容、应用验证和回滚测试，不能放宽为任意 `app:`。
- npm 依赖树当前无已知 audit 告警不等于没有未知漏洞；发布前仍需 SBOM、完整传递依赖 notices 和持续扫描。
- Google Cloud/Linux 服务端、公开上传和下载链路尚未实现，也未做相应的隔离、并发和资源消耗测试。

## 4. `.ocskin` 资源和 ZIP 限制

现有格式、Schema v3 以及 v1/v2 读取迁移保持不变。新增限制在解压数据前执行：

| 项目 | 上限/规则 |
|---|---|
| ZIP 总条目 | 64 |
| 有效 v3 主题理论资源 | 28：25 个媒体资源（背景、portrait、头像、4 suggestion、16 decoration image、2 font）+ `theme.json` + `manifest.json` + `preview.webp` |
| 条目余量 | 64 大于理论最大值两倍，允许兼容冗余但阻止小文件洪泛 |
| `theme.json` / `manifest.json` | 每个 256 KiB |
| preview | 2 MiB |
| 单字体 | 5 MiB |
| 单图片 | 16 MiB |
| 全包解压后累计 | 32 MiB |
| 文件名 | 最长 240 字节；只允许已声明主题文件；拒绝绝对路径、遍历、Windows 保留名、目录、symlink 和大小写折叠重复 |
| ZIP 特性 | 拒绝 multi-disk、Zip64、加密和不支持的压缩方法；central/local header 的名称与大小必须一致 |

条目数是独立于 32 MiB 累计字节预算的资源门：零字节或极小条目同样消耗 central-directory 解析、对象分配和文件名校验。稳定错误码包括 `PACKAGE_ENTRY_COUNT_EXCEEDED`、`PACKAGE_ENTRY_UNSAFE`、`PACKAGE_ENTRY_DUPLICATE`、`PACKAGE_ENTRY_SIZE_EXCEEDED` 和既有总量/manifest 错误。

## 5. 媒体类型验证策略

- 允许的主题媒体仍为 PNG、JPEG、WebP 和 WOFF2；没有增加 HTML、JavaScript、CSS、可执行文件、远程 URL 或自定义选择器。
- 文件扩展名先决定期望 MIME，再由受控 magic bytes 检测真实 MIME；两者必须一致。
- `.webp` 内含 JPEG/PNG、preview 扩展名不符、未知扩展名和未知签名均以稳定错误 `ASSET_SIGNATURE_INVALID` 拒绝。
- 本阶段没有根据实际编码重命名或重写任何二进制文件，`.ocskin` 格式保持兼容。
- 对未来管理员上传，即使通过 magic bytes 也必须在隔离进程中完整解码、限制像素/帧数/元数据/耗时、重新编码为规范媒体并再次验证；在这些措施实现前，公共上传禁止。

## 6. CDP target 允许范围

CDP discovery、WebSocket 和 Runtime 继续仅允许同一 `127.0.0.1` 端口，并继续依赖受管理 Codex 进程身份验证。

允许：

- 精确 `app://-/index.html`，且不得有 query、fragment、用户名、密码或端口；该值由 `docs/runtime-probes/codex-26.707.12708.0.json` 和现有实机测试支持。
- `https://chatgpt.com/codex`、`/codex/` 及 `/codex/...` 子路径；允许正常 query，但不允许 fragment、凭据或显式端口。

拒绝 HTTP、其他 `app:` host/path、辅助 renderer 的 query URL、伪造/后缀域名、非 Codex 路径、凭据和异常端口。候选仍必须通过 Codex DOM capability probe；多个等价主目标继续以 `CDP_TARGET_AMBIGUOUS` fail closed。

## 7. DOM 文本读取范围

账户头像识别不再读取任何账户按钮可见文本，也不读取 `main` 标题文本。识别输入限于 `id`、`aria-label`、`data-testid`、`name`、`title`、元素类型、可见性和头像 6–64 px 尺寸。匹配值不进入日志、错误或网络。

隐私故障测试将账户按钮、main 标题、聊天消息和任务内容的 `textContent` getter 设置为抛错；主题仍能应用、找到头像并移除。Adapter 源码中账户/设置检测已无 `textContent ||` 或 `innerText` 读取。主题样式节点自身的 `textContent = css` 是写入受控 CSS，不是读取页面内容。

## 8. ShadowRoot 回滚模型

每次同步先清理失联旧记录并形成注入前记录集，再建立独立 `transactionRecords`。每个新 sheet/style 在可能失败的操作前登记；注入后验证 host 仍连接、ShadowRoot 未替换且样式实际附着。任意异常会：

1. 从本轮所有 root 移除已采用的 sheet 或已插入的 style；
2. 从全局记录剔除本轮记录，恢复注入前集合；
3. 将异常交给 Adapter；首次 apply 失败时由统一 cleanup 删除其他 managed markers；
4. verify 失败时调用 `remove()` 并验证官方界面恢复。

故障测试覆盖首个 root 成功/第二个 append 失败、`replaceSync` 抛错、append 抛错、host 注入中删除、host 应用后删除、重复 remove，以及 verify 失败后自动 remove。cleanup 和 remove 均可重复调用。

## 9. npm audit 前后结果

升级前（2026-07-22）：3 项，2 high、1 moderate。

| 包 | 旧版本/路径 | 告警 | 范围和可利用面 |
|---|---|---|---|
| Sharp | 直接依赖 `0.34.5`，Studio Service 为生产依赖 | `GHSA-f88m-g3jw-g9cj`（含 CVE-2026-33327、33328、35590、35591） | libvips 图片处理；管理员/未来上传内容会触达，属于运行路径风险 |
| Vite | 两个 workspace 的直接开发依赖 `6.1.0` | `GHSA-x574-m823-4x7w`、`356w-63v5-8wf4`、`859w-5945-r5v3`、`xcj6-pq6g-qj4x`、`g4jq-h2w9-997c`、`jqfw-vq24-v9c3`、`93m4-6634-74q7`、`4r4m-qw57-chr8`、`4w7w-66w2-5vf9`、`p9ff-h696-f583`、`v6wh-96g9-6wx3`、`fx2h-pf6j-xcff` | 开发服务器/构建链；不进入 Nginx 静态站运行时，但可影响开发机，含 Windows 路径/UNC 风险 |
| esbuild | Vite 间接依赖，≤`0.24.2` | `GHSA-67mh-4wv8-2f99` | Vite 开发服务器链，不是 Desktop Runtime 直接依赖 |

升级后：Sharp `0.35.3`（libvips `8.18.3`）、Vite `6.4.3`、Vite 内 esbuild `0.25.12`；`npm audit` 为 0。锁文件变化主要来自 Sharp 全平台可选二进制/libvips 1.3.2 和 Vite 的 esbuild 平台包更新。

验证环境：Windows x64；Node `24.14.0` 与隔离 Node `22.23.1`。两者均成功加载 Sharp/libvips 并完成 WebP 编解码；Node 22 另通过全量 436 tests（2 个平台条件 skip）、类型检查和 Studio 构建。Node 24 的最终全门禁结果以本阶段完成报告为准。

## 10. 为什么仍禁止公共上传

当前修复把 `.ocskin` 当作不可信输入时的基础解析面收紧，但公共服务还缺少：独立进程/低权限沙箱、CPU/内存/超时配额、完整图片解码与规范重编码、恶意样本扫描、对象存储隔离、授权证据、人工发布审批、速率限制、审计日志、滥用处理和下架机制。SQLite/API/市场应用也尚未创建。管理员上传同样只能在后续受控环境内开放，不能把本地 CLI 校验直接暴露为公开接口。

## 11. 进入下一阶段的判定条件

进入品牌改造阶段前必须同时满足：

- 本文列出的修复和新增测试全部通过；
- `npm ci`、`verify:foundation`、`typecheck`、全量 `test`、`build`、`studio:build` 和 `npm audit` 成功；
- 工作区只含预期文档/代码变更，无二进制素材变化；
- origin/upstream、分支和提交边界正确，未 push、未创建 PR；
- 下一阶段继续保留 `.ocskin`、theme-schema/theme-core、CDP loopback、进程身份、DOM probe、验证回滚和隐私边界。

品牌改造阶段的允许不代表商业发布允许。对外发布还必须先替换或取得现有视觉素材授权、完成 JinmoSkin 自有 Logo/截图/首发主题权利归档、生成完整 SBOM/notices，并完成真实 Codex 版本兼容和安装包验收。
