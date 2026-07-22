import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const execute = promisify(execFile);
const root = resolve(".");

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("original JinmoSkin assets", () => {
  it("regenerates every committed output byte-for-byte without network or randomness", async () => {
    const outputRoot = await mkdtemp(join(tmpdir(), "jinmoskin-assets-"));
    try {
      const { stdout } = await execute(
        process.execPath,
        ["scripts/generate-jinmoskin-assets.mjs", "--output-root", outputRoot],
        { cwd: root, encoding: "utf8", timeout: 30_000, maxBuffer: 1024 * 1024 },
      );
      const result = JSON.parse(stdout) as {
        files: { path: string; bytes: number; sha256: string }[];
      };
      expect(result.files.map((file) => file.path)).toEqual([
        "assets/branding/jinmoskin-mark.svg",
        "assets/branding/jinmoskin-mark.webp",
        "assets/branding/PROVENANCE.md",
        "themes/builtin/jinmo-midnight/assets/background.webp",
        "themes/builtin/jinmo-midnight/preview.webp",
        "themes/builtin/jinmo-midnight/PROVENANCE.md",
      ]);
      for (const file of result.files) {
        const committed = await readFile(join(root, ...file.path.split("/")));
        const regenerated = await readFile(join(outputRoot, ...file.path.split("/")));
        expect(regenerated.equals(committed), file.path).toBe(true);
        expect(regenerated.length, file.path).toBe(file.bytes);
        expect(sha256(regenerated), file.path).toBe(file.sha256);
      }
    } finally {
      await rm(outputRoot, { recursive: true, force: true });
    }
  });

  it("produces the documented WebP dimensions and a self-contained SVG mark", async () => {
    const [mark, background, preview, svg, generator] = await Promise.all([
      sharp(resolve("assets/branding/jinmoskin-mark.webp")).metadata(),
      sharp(resolve("themes/builtin/jinmo-midnight/assets/background.webp")).metadata(),
      sharp(resolve("themes/builtin/jinmo-midnight/preview.webp")).metadata(),
      readFile(resolve("assets/branding/jinmoskin-mark.svg"), "utf8"),
      readFile(resolve("scripts/generate-jinmoskin-assets.mjs"), "utf8"),
    ]);
    expect({ format: mark.format, width: mark.width, height: mark.height })
      .toEqual({ format: "webp", width: 1024, height: 1024 });
    expect({ format: background.format, width: background.width, height: background.height })
      .toEqual({ format: "webp", width: 2400, height: 1350 });
    expect({ format: preview.format, width: preview.width, height: preview.height })
      .toEqual({ format: "webp", width: 1200, height: 675 });
    expect(svg).not.toMatch(/<(?:script|image|text)\b|\b(?:href|font-family)=/i);
    expect(generator).not.toMatch(/Math\.random|\bfetch\s*\(|node:https?|https\.request|http\.request/);
  });
});
