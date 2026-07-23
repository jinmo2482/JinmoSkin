import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

async function sourceFiles(directory: string): Promise<readonly string[]> {
  const output: string[] = [];
  const visit = async (path: string): Promise<void> => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = resolve(path, entry.name);
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile() && /\.(?:ts|tsx|css|html)$/.test(entry.name)) output.push(child);
    }
  };
  await visit(directory);
  return output;
}

describe("market web distribution boundaries", () => {
  it("uses only the approved JinmoSkin mark and no browser credential storage", async () => {
    const root = fileURLToPath(new URL("../apps/market-web/", import.meta.url));
    const content = (await Promise.all((await sourceFiles(root)).map((path) => readFile(path, "utf8"))))
      .join("\n");
    expect(content).not.toContain("open-chatgpt-skin-icon");
    expect(content).not.toContain("docs/assets/");
    expect(content).not.toContain("dangerouslySetInnerHTML");
    expect(content).not.toContain("localStorage");
    expect(content).not.toContain("sessionStorage");
    expect(content).not.toMatch(/url\(\s*["']?https?:/i);
    expect(content).not.toMatch(/@import\s+["']?https?:/i);
    expect(await readFile(resolve(root, "src/brand.ts"), "utf8"))
      .toContain("assets/branding/jinmoskin-mark.svg");
    const viteConfig = await readFile(resolve(root, "vite.config.ts"), "utf8");
    expect(viteConfig).not.toContain("publicDir");
    expect(viteConfig).toMatch(/assetsInlineLimit:\s*0/);
    expect(content).toContain(".file-drop:has(input:focus-visible)");
    const verifyScript = await readFile(fileURLToPath(
      new URL("../scripts/verify-market.ts", import.meta.url),
    ), "utf8");
    expect(verifyScript).toContain("market build contains an unapproved emitted asset");
    expect(verifyScript).toContain("generatedCodeExtensions");
    expect(verifyScript).toContain("external browser resource found");
  });
});
