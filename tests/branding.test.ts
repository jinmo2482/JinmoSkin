import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCT_IDENTITY } from "@open-chatgpt-skin/product-identity";

const root = resolve(".");

async function source(path: string): Promise<string> {
  return readFile(join(root, ...path.split("/")), "utf8");
}

describe("JinmoSkin user-facing branding", () => {
  it("reads public product copy from the central identity module", async () => {
    const consumers = await Promise.all([
      "apps/theme-studio/src/App.tsx",
      "apps/theme-studio/src/main.tsx",
      "apps/theme-studio/src/studio/StudioHome.tsx",
      "runtime/theme-studio-service/src/cli.ts",
      "runtime/theme-studio-service/src/production-host.ts",
      "runtime/theme-studio-service/src/vite-host.ts",
      "runtime/windows/src/paths.ts",
      "runtime/windows/src/control/dispatcher.ts",
    ].map(source));

    for (const text of consumers) {
      expect(text).toContain("PRODUCT_IDENTITY");
      for (const copy of [
        PRODUCT_IDENTITY.productName,
        PRODUCT_IDENTITY.websiteUrl,
        PRODUCT_IDENTITY.subtitle,
        PRODUCT_IDENTITY.descriptionZh,
        PRODUCT_IDENTITY.descriptionEn,
        PRODUCT_IDENTITY.disclaimer,
      ]) {
        expect(text).not.toContain(`"${copy}"`);
      }
    }
  });

  it("keeps long-lived compatibility identities unchanged", async () => {
    const [rootPackage, runtimePackage, paths, protocol, preferences, installer] =
      await Promise.all([
        source("package.json"),
        source("runtime/windows/package.json"),
        source("runtime/windows/src/paths.ts"),
        source("runtime/windows/src/control/protocol.ts"),
        source("apps/theme-studio/src/studio/preferences.ts"),
        source("scripts/release/windows-installer.iss"),
      ]);

    expect(JSON.parse(rootPackage).name).toBe("open-chatgpt-skin");
    expect(JSON.parse(runtimePackage).name).toBe("@open-chatgpt-skin/windows-runtime");
    expect(paths).toContain('const PRODUCT_DATA_DIRECTORY = "OpenChatGPTSkin"');
    expect(paths).toContain('"OPEN_CHATGPT_SKIN_INSTALL_ROOT"');
    expect(protocol).toContain("OpenChatGPTSkin-${digest}");
    expect(preferences).toContain('"open-chatgpt-skin:studio-preferences:v1"');
    expect(installer).toContain("AppId={{A7E2825E-2E95-4AF1-B0B7-CC5D7482AF36}");
  });

  it("uses JinmoSkin URLs and copy in compatibility-preserving installer metadata", async () => {
    const [installer, builder] = await Promise.all([
      source("scripts/release/windows-installer.iss"),
      source("scripts/release/build-windows-installer.ps1"),
    ]);

    expect(installer).toContain('#define AppName "OpenChatGPTSkin"');
    expect(installer).toContain('Description: "启动 {#ProductName}"');
    expect(builder).toContain("packages\\product-identity\\dist\\index.js");
    expect(builder).toContain("PRODUCT_IDENTITY");
    expect(builder).toContain('"/DProductName=$($identity.productName)"');
    expect(builder).toContain('"/DAppPublisherUrl=$($identity.websiteUrl)"');
    expect(builder).toContain('"/DAppSupportUrl=$($identity.supportUrl)"');
    expect(PRODUCT_IDENTITY.websiteUrl).toBe("https://codexskin.jinmotech.com");
    expect(PRODUCT_IDENTITY.supportUrl).toBe(
      "https://github.com/jinmo2482/JinmoSkin/issues",
    );
    expect(installer).not.toContain("https://github.com/u2bo/OpenChatGPTSkin/issues");
  });

  it("keeps compatibility shortcut checks readable by Windows PowerShell 5", async () => {
    const acceptance = await source(
      "scripts/release/accept-windows-installer.ps1",
    );

    expect(acceptance).toContain("[char]0x5378");
    expect(acceptance).toContain("[char]0x8F7D");
    expect(acceptance).not.toMatch(/[^\x00-\x7f]/);
  });
});
