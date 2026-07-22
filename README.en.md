# JinmoSkin

[简体中文](README.md) · [English](README.en.md)

[Website](https://codexskin.jinmotech.com) · [GitHub](https://github.com/jinmo2482/JinmoSkin) · [Issues and support](https://github.com/jinmo2482/JinmoSkin/issues) · [MIT License](LICENSE)

**Independent themes for Codex Desktop**

An independent third-party theme and skin platform for Codex Desktop. JinmoSkin does more than replace the home-page background: one color, background, typography, decoration, and safe-layout model is projected across every Codex UI surface currently recognized by the Runtime.

> JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.

### Jinmo Midnight

![Original Jinmo Midnight theme preview](themes/builtin/jinmo-midnight/preview.webp)

The preview and background are generated from fixed parameters by a deterministic repository script. They contain no third-party image, person, character, third-party logo, or product screenshot. See [`PROVENANCE.md`](themes/builtin/jinmo-midnight/PROVENANCE.md) and [`LICENSE.md`](themes/builtin/jinmo-midnight/LICENSE.md) for generation evidence, SHA-256 hashes, and licensing.

> [!IMPORTANT]
> The `v0.1.0` filenames come from the pre-rename historical release identity. They do not mean that a JinmoSkin theme marketplace or a new commercial release is live. That historical version provided a **stable Windows x64 build** and an **unsigned macOS preview**: Windows included an x64 portable ZIP and per-user Setup, while macOS included separate Apple Silicon ARM64 and Intel x64 DMGs/portable archives. Every artifact bundled Node.js. macOS has not completed the real-Codex visual loop, Developer ID signing, or notarization. Use the standard Control-click → **Open** flow below and do not disable Gatekeeper. Save your work and **fully quit the regular Codex app** before applying or restoring a theme. The JinmoSkin Runtime manages only the Codex instance it launches and never modifies `WindowsApps`, `Codex.app`, `app.asar`, account settings, or API configuration.

## Contents

- [Overview](#overview)
- [Features](#features)
- [Full UI coverage](#full-ui-coverage)
- [Built-in themes](#built-in-themes)
- [Compatibility identities](#compatibility-identities)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Custom themes](#custom-themes)
- [Runtime commands](#runtime-commands)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License](#license)

## Overview

JinmoSkin consists of three constrained layers:

1. **Theme Schema and `.ocskin`** define a validated, migratable, and shareable data-and-assets format.
2. **Theme Studio** provides visual editing, isolated preview, immutable versions, import/export, and application to a real Codex instance.
3. **Desktop Runtime (Windows / macOS)** safely launches a managed Codex Desktop instance, projects a theme through a CDP connection bound only to `127.0.0.1`, and supports pause, resume, and restoration of the appearance used without a JinmoSkin theme.

Themes are data, not arbitrary code. An `.ocskin` package cannot contain JavaScript, HTML, CSS, executables, remote asset URLs, or user-supplied DOM selectors. This keeps customization expressive while preserving validation and recovery boundaries.

### Project status

| Capability | Status |
|---|---|
| Theme Schema v3 and `.ocskin` validate/pack/unpack | Complete |
| Original distributable default theme `jinmo-midnight` | Complete |
| Windows Runtime launch/switch/pause/restore | Stable |
| Windows x64 portable ZIP and per-user Setup | Stable |
| macOS ARM64/x64 DMG and Runtime launch/switch/restore | Unsigned preview; real-Mac acceptance pending |
| Theme Studio editing/preview/version/import/export/apply | Stable |
| Installation from the Codex Plugins page | Not provided |
| Automatic updates, SEA single-file executable, theme marketplace | Not live |

## Features

- Edit accent, secondary, primary/secondary/muted text, link, input, placeholder, code, and status colors.
- Use local PNG, JPEG, or WebP backgrounds, portraits, and decorative assets.
- Configure system fonts or package-local WOFF2 UI and code fonts.
- Control appearance, focal point, scale, blur, brightness, overlay, and text safe area.
- Configure transparency and glass effects for base panels, elevated surfaces, and terminals.
- Use a template-based module layout for allowed ordering, spacing, density, and width changes.
- Preview both the home screen and task workspace in isolation.
- Keep property changes local until **Save version** is explicitly selected.
- Keep exactly one draft per theme, with an explicit **Load existing draft / Overwrite existing draft** choice.
- Import, export, and install `.ocskin` packages from Theme Studio or the Runtime CLI.
- Preserve the previous appearance or enter an explicit recovery state when application fails.

## Full UI coverage

JinmoSkin is not a home-page wallpaper overlay. The Runtime uses a shared surface contract to recognize and theme the major UI surfaces in the current Codex Desktop build:

| Area | Covered examples |
|---|---|
| App shell | Main window, title bar, sidebar, top bar, application menu |
| Home and modes | Hero, suggestion cards, project picker, composer, Codex/ChatGPT, Chat/Work switcher |
| Tasks and history | Task workspace, history, resource/file cards, right sidebar, terminal, bottom panel |
| Feature pages | Search, plugins, scheduled tasks, pull requests, sites, toolbars and search fields |
| Settings | Settings navigation and panels, plugin list, environments, worktrees, form controls |
| Overlays | Menus, model selector, list boxes, dialogs, side panels, and scroll fades |

> Codex updates may change its internal DOM. The Runtime rejects unverified structures instead of silently injecting into them. Adapt a new Codex build by running the compatibility probe and adding deterministic page fixtures/tests.

## Built-in themes

The current distributable JinmoSkin default is `jinmo-midnight`. It uses Theme Schema v3, system fonts, and abstract geometric WebP assets generated deterministically inside this repository. Its directory contains the complete theme, preview, provenance, license, and SHA-256 manifest. Upstream test fixtures retained in the repository are not distributable JinmoSkin themes and are not promoted here.

## Compatibility identities

JinmoSkin is the primary brand. This stage retains the following historical compatibility identities so existing installs, scripts, theme packages, and user data continue to work. They are not a second product brand:

- the `@open-chatgpt-skin/*` npm workspace scope and the `open-chatgpt-skin-runtime` / `open-chatgpt-skin-studio` CLI bins;
- the `.ocskin` extension and `application/vnd.open-chatgpt-skin+zip` MIME type;
- `%LOCALAPPDATA%\OpenChatGPTSkin` on Windows and `~/Library/Application Support/OpenChatGPTSkin` on macOS;
- the Windows `OpenChatGPTSkin.cmd` entry point, macOS app/entry names, and existing Installer AppId, registry, and upgrade identities;
- `OpenChatGPTSkin_*` filenames for portable, Setup, DMG, and archive artifacts, including the historical `v0.1.0` download names below;
- the `OPEN_CHATGPT_SKIN_REPOSITORY_URL` environment variable and existing Runtime control-protocol/serialized keys.

These identifiers require a separate, compatibility-safe migration plan. The product name, website, repository, and support destination are all JinmoSkin.

## Installation

### Windows Setup (recommended)

1. Get an actually published artifact for your platform from [JinmoSkin Releases](https://github.com/jinmo2482/JinmoSkin/releases). `OpenChatGPTSkin_0.1.0_windows_x64_Setup.exe` is the retained historical compatibility filename; also download `checksums.txt`.
2. Verify SHA-256, then run Setup. It installs for the current user under `%LOCALAPPDATA%\Programs\OpenChatGPTSkin` and does not request administrator privileges.
3. Start JinmoSkin through the compatibility entry in the Start menu. The production Theme Studio opens in your default browser only after its local health check succeeds.

The installer is unsigned, so Windows SmartScreen may warn. Download only from this project's GitHub Release and compare against `checksums.txt`. Choose **More info → Run anyway** only after you have verified the source and hash.

### Windows portable ZIP

The historical `v0.1.0` portable filename is `OpenChatGPTSkin_0.1.0_windows_x64.zip`. Verify it, extract it to a stable writable directory, and double-click the compatibility entry `OpenChatGPTSkin.cmd`. The portable build does not register an installation and needs no global Node.js or Git. Personal themes remain under the compatibility data path `%LOCALAPPDATA%\OpenChatGPTSkin`, outside the program directory.

### macOS DMG (unsigned developer preview)

1. In historical `v0.1.0`, Apple Silicon (M-series) used `OpenChatGPTSkin_0.1.0_macos_arm64.dmg`, while Intel Mac used `OpenChatGPTSkin_0.1.0_macos_x64.dmg`. Intel x64 compatibility depends on whether Codex Desktop exists for that architecture and has not completed real-device validation.
2. Verify SHA-256 as shown below, open the DMG, and drag `OpenChatGPTSkin.app` to Applications.
3. On first launch, Control-click the app, choose **Open**, and confirm the standard macOS prompt. Do not disable Gatekeeper or use `xattr` to remove quarantine metadata.
4. Theme Studio opens in the default browser after its health check succeeds. Replacing or deleting the `.app` keeps personal themes, drafts, and Runtime state under `~/Library/Application Support/OpenChatGPTSkin`.

Developers can also download `OpenChatGPTSkin_0.1.0_macos_arm64.tar.gz` or `OpenChatGPTSkin_0.1.0_macos_x64.tar.gz`. Most users should choose the DMG.

Maintainers can open **Actions → Build and Release → Run workflow** and manually trigger `workflow_dispatch`. GitHub-hosted Windows, ARM64 macOS, and Intel macOS runners build Windows x64, macOS ARM64, and macOS x64 test artifacts. Download `windows-release`, `macos-arm64-release`, `macos-x64-release`, and their diagnostics from the completed run. A manual run never creates a tag or GitHub Release.

### Verify downloads

Run from the download directory:

```powershell
Get-FileHash .\OpenChatGPTSkin_0.1.0_windows_x64.zip -Algorithm SHA256
Get-FileHash .\OpenChatGPTSkin_0.1.0_windows_x64_Setup.exe -Algorithm SHA256
Get-Content .\checksums.txt
```

macOS Terminal:

```bash
shasum -a 256 OpenChatGPTSkin_0.1.0_macos_arm64.dmg
# On Intel:
shasum -a 256 OpenChatGPTSkin_0.1.0_macos_x64.dmg
cat checksums.txt
```

Each hash must exactly match the corresponding line in `checksums.txt`. Do not run a mismatched artifact.

### Install from source

Source development requires Windows 11 or macOS, an installed Codex Desktop app, Node.js `>= 22.0.0`, and npm. Git can be replaced with a downloaded source archive.

Clone or download the repository from GitHub, then run from its root:

```powershell
git clone https://github.com/jinmo2482/JinmoSkin.git
cd JinmoSkin
npm ci
npm run verify:foundation
```

`verify:foundation` rebuilds the catalog, runs tests and type checking, builds the workspace, and validates the themes. Source-mode commands run from the repository root.

This stage does not migrate the historical data identity. Upgrades continue to store personal themes, drafts, and Runtime state in `%LOCALAPPDATA%\OpenChatGPTSkin` or `~/Library/Application Support/OpenChatGPTSkin` so existing user data remains compatible. Any future rename requires a separate compatibility migration plan.

Installing a newer Setup, replacing a portable directory, or replacing the macOS `.app` updates program files without moving or overwriting `%LOCALAPPDATA%\OpenChatGPTSkin` or `~/Library/Application Support/OpenChatGPTSkin`. Windows uninstall keeps personal themes, drafts, versions, and Runtime state by default. The data directory is removed only when an interactive uninstall explicitly selects deletion and confirms the irreversible warning.

## Quick start

### Theme Studio (recommended)

1. Save your work and choose **Quit Codex** from the Codex menu or system tray. Make sure the regular app is fully closed.
2. Windows Setup users launch from the Start menu, portable users double-click `OpenChatGPTSkin.cmd`, macOS users launch `OpenChatGPTSkin.app` from Applications, and source users run:

   ```powershell
   npm run studio:dev
   ```

3. Release builds open the browser after the random `127.0.0.1` service passes its health check. Source development mode prints the URL for manual opening.
4. Select a built-in theme. Theme Studio enters the editor immediately when no draft exists. If a draft already exists, choose **Load existing draft** or **Overwrite existing draft**; Cancel leaves the theme library unchanged.
5. Edit colors, background, typography, decorations, or safe module layout, and preview the home/task views.
6. Select **Save version**. Property edits do not create versions automatically.
7. Select **Apply to Codex**. Theme Studio sends the exact saved `{id, version}` to the Runtime.
8. Use **Restore original skin** when you want the appearance used without a JinmoSkin theme. Source developers may also run `npm run runtime -- restore`.

Theme Studio links to `https://github.com/jinmo2482/JinmoSkin` by default. Fork and mirror maintainers may set the historical compatibility environment variable `OPEN_CHATGPT_SKIN_REPOSITORY_URL` before a source launch; only `https://github.com/` URLs are accepted.

### Runtime directly (source developers)

```powershell
npm run runtime -- list-themes
npm run runtime -- launch --theme jinmo-midnight
npm run runtime -- switch --theme jinmo-midnight
npm run runtime -- status
```

The regular Codex app must be fully closed before `launch`. The Runtime manages only the instance it launches and never attaches to or force-closes an existing Codex process.

## Custom themes

Read the complete [Custom Theme Guide](docs/custom-theme-guide.en.md). It documents two supported paths:

1. **AI-assisted packaging**: give a background, visual direction, and rights information to Codex or another coding agent, then use the copy-ready prompt to create, validate, and pack an `.ocskin` file.
2. **Theme Studio UI**: start from a built-in theme and visually configure colors, background, typography, decorations, and layout.

See [Theme Format and Safety Rules](docs/theme-format.md) for the complete schema and limits.

### Import and export `.ocskin`

Theme Studio imports and exports `.ocskin` packages. The Runtime can also install a package from an explicit file:

```powershell
npm run runtime -- import --theme-file "D:\Themes\personal-theme.ocskin"
```

Import validates the schema, media signatures, size limits, manifest hashes, and Zip Slip safety. It does not start the Controller or connect to Codex.

## Runtime commands

These commands are for source developers. Setup and portable users can apply, switch, and restore themes from Theme Studio.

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

- `pause` retains the selected theme but stops projecting it into page DOM.
- `resume` reapplies the selected theme.
- `restore` restores the appearance used without a JinmoSkin theme and waits for a normal managed-Codex exit to finish cleanup.
- Do not use Task Manager to force-close Codex while restore is pending.

See [Windows Runtime and Compatibility](docs/runtime-windows.md) and [macOS Runtime and Acceptance](docs/runtime-macos.en.md) for the platform safety boundaries. macOS DMGs complete package, bundled-Runtime, Theme Studio, and distributable-theme acceptance on native ARM64/x64 runners. Real-Codex Runtime probes and visual-loop acceptance still require the manual real-device checklist.

### Compatibility probe and real-app acceptance (Windows)

After a Codex update, fully quit the regular app and run the two-phase compatibility probe:

```powershell
npm run runtime:probe -- --record-evidence
# Quit the managed Codex instance normally from the Codex menu
npm run runtime:probe -- --finalize
```

For a release candidate, run the full Runtime acceptance flow:

```powershell
npm run runtime:acceptance -- --begin
# Quit managed Codex normally, then start unmanaged Codex normally from Start
npm run runtime:acceptance -- --finalize
```

Acceptance evidence must remain sanitized and must not contain PIDs, ports, paths, command lines, project names, chat content, or screenshots.

macOS packages receive automated acceptance on native CI runners; the real-Codex visual and Runtime loop still uses a manual checklist. On a real Mac, verify `codesign`, `spctl`, Unix-socket permissions, the distributable theme, restore, and a regular Codex restart as described in [macOS Runtime and Acceptance](docs/runtime-macos.en.md).

## FAQ

### What does `The Runtime command was rejected safely` mean?

The Runtime refused to proceed because an identity, state, or lifecycle safety condition was not satisfied. Run:

```powershell
npm run runtime -- status
```

Fully quit the regular Codex app through **Quit Codex**, then retry the original command. Do not use Task Manager or Force Quit to terminate a managed instance. Structured failures are not hidden by a silent fallback.

### Why can I not install this from the Codex Plugins page?

JinmoSkin is a separate local Theme Studio and Desktop Runtime, not a plugin from the Codex Plugins page. Windows users install a JinmoSkin Release Setup or portable ZIP; macOS users use the DMG for their architecture. It does not modify Codex installation files and does not appear in the Codex Plugins page. No JinmoSkin theme marketplace, public upload, or online theme-download service is currently live.

### Why is **Apply to Codex** disabled after an edit?

Theme Studio does not auto-save versions. Resolve contrast or asset validation errors and choose **Save version** first. Only an exact saved version can be applied or exported.

### Why can preview and the real Codex app differ?

Preview and Runtime share the same color, background, surface, and safe-layout model, but a Codex update may change internal structure. Open an issue with the Codex version, page route, reproduction steps, and a sanitized screenshot. Do not hide the mismatch with arbitrary CSS or fragile selectors.

### Can I use remote images, commercial fonts, celebrities, or copyrighted characters?

Theme packages accept local assets only, not remote URLs. You must have the right to use and redistribute every image, font, and likeness. When rights are uncertain, keep `localOnly: true` and do not publish the `.ocskin` file.

### How do I restore the original appearance?

Use **Restore original skin** in Theme Studio or:

```powershell
npm run runtime -- restore
```

Then quit Codex normally through its menu or system tray to complete cleanup.

## Repository layout

```text
apps/theme-studio/            Theme Studio React frontend
packages/theme-schema/        Theme Schema v3 and visual model
packages/theme-core/          Validation, catalog, archive, storage
packages/cdp-adapter/         Codex UI surface recognition and compilation
packages/theme-studio-core/   Theme Studio contracts and validation
runtime/windows/              Desktop Runtime, Controller, recovery (compatibility package path)
runtime/theme-studio-service/ Local Theme Studio service
themes/builtin/               Distributable theme and isolated upstream test fixtures
tests/                        Schema, Runtime, UI, and documentation tests
```

## Contributing

Contributions are welcome for themes, new Codex-build adaptation, tests, documentation, accessibility, and installation UX. Read [CONTRIBUTING.md](CONTRIBUTING.md#english) before opening a pull request.

```powershell
npm ci
npm run test
npm run typecheck
npm run build
npm run verify:commercial-assets
```

UI adaptation changes must include deterministic page fixtures/tests. Theme contributions must include provenance, rights, generation prompt or creative brief, and asset hashes. Never attach chat content, real project names, usernames, local paths, ports, tokens, or other sensitive data to issues or pull requests.

## Documentation

- [JinmoSkin Brand Guide](docs/JINMOSKIN_BRAND_GUIDE.md)
- [Commercial Asset Admission and Release-Isolation Policy](docs/JINMOSKIN_COMMERCIAL_ASSET_POLICY.md)
- [Brand and Compatibility Identity Migration](docs/JINMOSKIN_IDENTITY_MIGRATION.md)
- [v0.1.0 Release Notes](docs/releases/v0.1.0.md)
- [v0.1.0-alpha.1 Historical Release Notes](docs/releases/v0.1.0-alpha.1.md)
- [Custom Theme Guide](docs/custom-theme-guide.en.md)
- [Theme Studio Developer Guide](docs/theme-studio.md)
- [Theme Format and Safety Rules](docs/theme-format.md)
- [Windows Runtime and Compatibility](docs/runtime-windows.md)
- [macOS Runtime and Acceptance](docs/runtime-macos.en.md)

## License

JinmoSkin is derived from upstream [OpenChatGPTSkin](https://github.com/u2bo/OpenChatGPTSkin). Source code and project documentation remain available under the repository-root [MIT License](LICENSE), retaining the upstream notice `Copyright (c) 2026 OpenChatGPTSkin contributors`. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party and derived-work notices.

Theme media is not automatically licensed by the root MIT License. The `jinmo-midnight` files are governed by the `LICENSE.md` and `PROVENANCE.md` in their theme directory. Users remain responsible for the rights and redistribution status of imported assets.

## Disclaimer

JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.

“Codex,” “ChatGPT,” and related product names belong to their respective owners. JinmoSkin does not modify Codex installation packages, bypass signatures, or access account/API credentials. Codex updates may still require a Runtime adapter update.
