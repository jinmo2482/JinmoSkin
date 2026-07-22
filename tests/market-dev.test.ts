import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("market development launcher", () => {
  it("invokes npm through Node instead of spawning a Windows command shim", async () => {
    const npmCli = process.env.npm_execpath;
    expect(npmCli).toBeTruthy();
    expect(isAbsolute(npmCli!)).toBe(true);

    const probe = spawnSync(process.execPath, [npmCli!, "--version"], {
      encoding: "utf8",
      windowsHide: true,
    });
    expect(probe.status, probe.stderr).toBe(0);
    expect(probe.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);

    const source = await readFile(fileURLToPath(
      new URL("../scripts/market-dev.ts", import.meta.url),
    ), "utf8");
    expect(source).toContain("spawn(process.execPath");
    expect(source).not.toContain("npm.cmd");
  });
});
