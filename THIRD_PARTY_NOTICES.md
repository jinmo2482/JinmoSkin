# Third-Party Notices

Status: JinmoSkin market MVP and commercial-asset isolation inventory, reviewed on 2026-07-23.

The `desktop-commercial` release profile requires this file and the repository root `LICENSE` at the root of every staged payload. Source and payload verification fail when either required notice is missing or differs from its approved hash.

This file records the upstream attribution, current direct dependency inventory, known native/runtime obligations, JinmoSkin-created asset evidence, and explicit distribution exclusions. It is not a complete transitive software bill of materials or a claim that every platform-specific binary license obligation has been closed. Each release candidate must still be reconciled against its exact lockfile and final staged payload and must include all applicable copyright, license, and NOTICE texts.

## Upstream project

JinmoSkin is derived from OpenChatGPTSkin (`https://github.com/u2bo/OpenChatGPTSkin`), baseline commit `9b9e944177e359ee1a4d472f10e5b84e89804957` (`v0.1.0`). OpenChatGPTSkin source code and project documentation are provided under the MIT License, copyright 2026 OpenChatGPTSkin contributors. The repository root `LICENSE` must remain with substantial copies.

The upstream license expressly states that it does not automatically grant rights to built-in theme backgrounds, source images, previews, product screenshots, user-supplied assets, fonts, trademarks, or other third-party material. Those assets are not declared commercially reusable by this notice. See `docs/JINMOSKIN_ASSET_AUDIT.md` and `docs/JINMOSKIN_COMMERCIAL_ASSET_POLICY.md`.

## JinmoSkin-created visual assets

The following assets have JinmoSkin-specific license and provenance evidence. They are not derived from the excluded upstream visual assets:

- `assets/branding/jinmoskin-mark.svg` and `assets/branding/jinmoskin-mark.webp` are original procedural placeholder brand assets. `assets/branding/PROVENANCE.md` records the fixed generator, inputs, encoder versions, file hashes, and raw visual hash.
- `themes/builtin/jinmo-midnight/` is an original procedural theme. Its `LICENSE.md` provides the file-specific MIT terms, and `PROVENANCE.md` records fixed parameters, encoder versions, file hashes, and raw visual hashes.

The generator uses fixed geometry and colors, no network access, no random input, no fonts, and no third-party visual material. These records support the `jinmoskin-distributable` classification for the recorded bytes; they do not claim rights in any third-party trademark or establish rights for files outside their stated coverage.

## Direct non-workspace dependencies

Versions below are the resolved versions in `package-lock.json` after the Foundation security update. “Development/build” entries can still be embedded into generated browser bundles or influence distributed artifacts; classification is not a license exemption.

| Package | Version | Declared license | Primary use |
|---|---:|---|---|
| `@fastify/cookie` | 11.1.2 | MIT | Market API administrator session Cookie parsing and serialization |
| `@fastify/multipart` | 10.1.0 | MIT | Bounded streaming `.ocskin` administrator uploads |
| `@fastify/rate-limit` | 11.1.0 | MIT | In-process administrator login and public media/download throttling |
| `@phosphor-icons/react` | 2.1.10 | MIT | Browser UI icons bundled into Theme Studio and the market website |
| `fflate` | 0.8.3 | MIT | `.ocskin` ZIP handling |
| `fastify` | 5.10.0 | MIT | Loopback market HTTP API and structured request handling |
| `linkedom` | 0.18.13 | ISC | Runtime DOM tests |
| `react` | 19.0.0 | MIT | Theme Studio and market website browser bundles |
| `react-dom` | 19.0.0 | MIT | Theme Studio and market website browser bundles |
| `react-router-dom` | 7.18.1 | MIT | Static market website client-side routing |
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
| `vite` | 6.4.3 | MIT | Theme Studio and market website build/development servers |
| `vite-plugin-singlefile` | 2.3.0 | MIT | Theme Studio single-file bundle |
| `vitest` | 3.2.7 | MIT | Development/test |

Internal `@open-chatgpt-skin/*` workspace package names are intentionally retained during this stage and are covered by the upstream project license, not treated as external npm dependencies.

## Native and bundled runtimes

- Sharp 0.35.3 is Apache-2.0 licensed and resolves platform-specific `@img/sharp-*` packages plus libvips 8.18.3 packages. libvips and its image codec dependency set have their own licenses and notices. The exact Windows/Linux payload must be inventoried; this skeleton does not claim that copying Sharp's package license alone completes those obligations.
- Windows release staging can bundle Node.js. Node.js is MIT licensed and ships its own `LICENSE` containing third-party notices. The exact official runtime license from the pinned downloaded artifact must accompany the bundled runtime.
- The Theme Studio single HTML file embeds browser dependencies. Their applicable notices must be distributed in an About/notices surface or accompanying file even when there is no separate `node_modules` directory in the product.

## Non-distributable assets, trademarks, and fonts

The commercial asset policy mechanically excludes the following repository assets from JinmoSkin commercial payloads. This notice grants no rights to them:

- `themes/builtin/future-idol-cyan/**`;
- `themes/builtin/glacier-aurora/**`;
- `themes/builtin/mountain-mist/**`;
- `themes/builtin/rose-carpet-star/**`;
- `docs/assets/concepts/**` or `docs/assets/screenshots/**`;
- `assets/branding/open-chatgpt-skin-icon.svg`;
- OpenAI, ChatGPT, Codex, OpenChatGPTSkin, JinmoSkin, or third-party names, logos, characters, likenesses, screenshots, or trademarks;
- user-uploaded images or future WOFF2 fonts.

The four historical themes remain in the repository as `upstream-fixture` compatibility and development inputs, not as commercial release assets. The old SVG, concept images, and current screenshots are policy-blocked. Renaming, converting, cropping, or changing an author or `licenseId` field is not permission and does not make those bytes distributable.

## Release obligations

For every commercial or public release candidate:

1. Generate an SPDX or CycloneDX SBOM from the exact production lockfile and staged files.
2. Scan all transitive dependencies, optional native packages, browser-bundled code, Node.js, libvips, and codecs.
3. Collect the exact license and NOTICE text required by each distributed component.
4. Compare the staged payload with the SBOM and fail release on an unreviewed component or license.
5. Run `npm run verify:commercial-assets` against the source tree and the staged payload; do not admit blocked or unclassified assets.
6. Keep the root `LICENSE`, this file, the bundled Node.js license where applicable, and all component-specific required notices with the distributed payload.
7. Expose the completed notice set from the website/application About surface where applicable.

The current machine allowlist closes the repository visual-asset boundary for its named release profile. It does not replace the dependency/SBOM work above and does not assert a complete transitive or native-license closure.

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.
