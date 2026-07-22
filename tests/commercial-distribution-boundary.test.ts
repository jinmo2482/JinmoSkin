import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const BLOCKED_DISTRIBUTION_REFERENCES = [
  "mountain-mist",
  "open-chatgpt-skin-icon",
  "docs/assets/concepts",
  "docs/assets/screenshots",
] as const;

async function readTextTree(directory: string): Promise<string> {
  const entries = await readdir(directory, { withFileTypes: true });
  const text = await Promise.all(entries
    .sort((left, right) => left.name.localeCompare(right.name))
    .map(async (entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? readTextTree(path) : readFile(path, "utf8");
    }));
  return text.join("\n");
}

function expectNoBlockedReferences(content: string): void {
  const normalized = content.replaceAll("\\", "/").toLowerCase();
  for (const reference of BLOCKED_DISTRIBUTION_REFERENCES) {
    expect(normalized, `unexpected distributable reference: ${reference}`)
      .not.toContain(reference);
  }
}

describe("commercial distribution boundary", () => {
  it("gates the release workflow and builds the macOS icon from JinmoSkin artwork", async () => {
    const workflow = (await readFile(
      ".github/workflows/release.yml",
      "utf8",
    )).replaceAll("\\", "/");

    expect(workflow).toContain("npm run verify:commercial-assets");
    expect(workflow).toMatch(
      /--icon-source\s+"?\$GITHUB_WORKSPACE\/assets\/branding\/jinmoskin-mark\.svg"?/,
    );
    expect(workflow).not.toContain("open-chatgpt-skin-icon.svg");
  });

  it("keeps blocked assets out of Theme Studio source and production output", async () => {
    const source = [
      await readTextTree(resolve("apps/theme-studio/src")),
      await readFile("apps/theme-studio/index.html", "utf8"),
    ].join("\n");
    expectNoBlockedReferences(source);

    const outputRoot = await mkdtemp(join(tmpdir(), "jinmoskin-studio-build-"));
    try {
      await build({
        root: resolve("apps/theme-studio"),
        configFile: resolve("apps/theme-studio/vite.config.ts"),
        logLevel: "silent",
        build: {
          outDir: outputRoot,
          emptyOutDir: true,
        },
      });

      const productionOutput = await readTextTree(outputRoot);
      expectNoBlockedReferences(productionOutput);
      expect(productionOutput).not.toMatch(/__PRODUCT_[A-Z0-9_]+__/);
      expect(productionOutput).toContain("https://codexskin.jinmotech.com");
    } finally {
      await rm(outputRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
