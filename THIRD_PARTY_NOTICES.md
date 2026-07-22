# Third-Party Notices

Status: Foundation-stage inventory, generated and reviewed on 2026-07-22.

This file is a notice skeleton for JinmoSkin development. It is not yet a complete bill of materials for a commercial binary, website bundle, or installer. Release artifacts must generate notices from the exact lockfile and staged payload and must include all required copyright, license, and NOTICE texts.

## Upstream project

JinmoSkin is derived from OpenChatGPTSkin (`https://github.com/u2bo/OpenChatGPTSkin`), baseline commit `9b9e944177e359ee1a4d472f10e5b84e89804957` (`v0.1.0`). OpenChatGPTSkin source code and project documentation are provided under the MIT License, copyright 2026 OpenChatGPTSkin contributors. The repository root `LICENSE` must remain with substantial copies.

The upstream license expressly states that it does not automatically grant rights to built-in theme backgrounds, source images, previews, product screenshots, user-supplied assets, fonts, trademarks, or other third-party material. Those assets are not declared commercially reusable by this notice. See `docs/JINMOSKIN_ASSET_AUDIT.md`.

## Direct non-workspace dependencies

Versions below are the resolved versions in `package-lock.json` after the Foundation security update. “Development/build” entries can still be embedded into generated browser bundles or influence distributed artifacts; classification is not a license exemption.

| Package | Version | Declared license | Primary use |
|---|---:|---|---|
| `@phosphor-icons/react` | 2.1.10 | MIT | Browser UI icons; code is bundled into Theme Studio |
| `fflate` | 0.8.3 | MIT | `.ocskin` ZIP handling |
| `linkedom` | 0.18.13 | ISC | Runtime DOM tests |
| `react` | 19.0.0 | MIT | Theme Studio browser bundle |
| `react-dom` | 19.0.0 | MIT | Theme Studio browser bundle |
| `sharp` | 0.35.3 | Apache-2.0 | Image processing; native binary and libvips distribution require separate payload review |
| `ws` | 8.21.1 | MIT | CDP WebSocket runtime |
| `zod` | 3.25.76 | MIT | Runtime/schema validation |
| `@testing-library/jest-dom` | 6.6.3 | MIT | Development/test |
| `@testing-library/react` | 16.2.0 | MIT | Development/test |
| `@testing-library/user-event` | 14.6.1 | MIT | Development/test |
| `@types/node` | 22.20.1 | MIT | Development/type definitions |
| `@types/react` | 19.0.8 | MIT | Development/type definitions |
| `@types/react-dom` | 19.0.3 | MIT | Development/type definitions |
| `@types/ws` | 8.18.1 | MIT | Development/type definitions |
| `@vitejs/plugin-react` | 4.3.4 | MIT | Build toolchain |
| `jsdom` | 26.0.0 | MIT | Development/test |
| `tsx` | 4.23.1 | MIT | Build/release scripts |
| `typescript` | 5.9.3 | Apache-2.0 | Build toolchain |
| `vite` | 6.4.3 | MIT | Theme Studio build/development server |
| `vite-plugin-singlefile` | 2.3.0 | MIT | Theme Studio single-file bundle |
| `vitest` | 3.2.7 | MIT | Development/test |

Internal `@open-chatgpt-skin/*` workspace package names are intentionally retained during this stage and are covered by the upstream project license, not treated as external npm dependencies.

## Native and bundled runtimes

- Sharp 0.35.3 is Apache-2.0 licensed and resolves platform-specific `@img/sharp-*` packages plus libvips 8.18.3 packages. libvips and its image codec dependency set have their own licenses and notices. The exact Windows/Linux payload must be inventoried; this skeleton does not claim that copying Sharp's package license alone completes those obligations.
- Windows release staging can bundle Node.js. Node.js is MIT licensed and ships its own `LICENSE` containing third-party notices. The exact official runtime license from the pinned downloaded artifact must accompany the bundled runtime.
- The Theme Studio single HTML file embeds browser dependencies. Their applicable notices must be distributed in an About/notices surface or accompanying file even when there is no separate `node_modules` directory in the product.

## Assets, trademarks, and fonts excluded from this notice

This notice grants no rights to:

- `themes/builtin/**` source images, backgrounds, previews, or their `LicenseRef-*` declarations;
- `docs/assets/concepts/**` or `docs/assets/screenshots/**`;
- `assets/branding/open-chatgpt-skin-icon.svg`;
- OpenAI, ChatGPT, Codex, OpenChatGPTSkin, JinmoSkin, or third-party names, logos, characters, likenesses, screenshots, or trademarks;
- user-uploaded images or future WOFF2 fonts.

The three concept images and current screenshots must be excluded from JinmoSkin commercial distribution. Existing built-in theme media and the upstream SVG icon require replacement or documented permission before release. Merely changing an author or `licenseId` field is not permission.

## Release completion checklist

Before any commercial or public release:

1. Generate an SPDX or CycloneDX SBOM from the exact production lockfile and staged files.
2. Scan all transitive dependencies, optional native packages, browser-bundled code, Node.js, libvips, and codecs.
3. Collect the exact license and NOTICE text required by each distributed component.
4. Compare the staged payload with the SBOM and fail release on an unreviewed component or license.
5. Replace or obtain documented rights for every asset listed as blocked in `docs/JINMOSKIN_ASSET_AUDIT.md`.
6. Distribute this completed notice set with the Windows package and expose it from the website/application About surface.

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
