import {
  mkdtemp,
  mkdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unpackTheme } from "@open-chatgpt-skin/theme-core";
import {
  ACCEPTANCE_PHASES,
  assertSafeApiJson,
  createAcceptanceArchives,
  createPauseReadyState,
  parseAcceptanceArguments,
  parseLoopbackBaseUrl,
  readAcceptancePassword,
  readBoundedResponseBody,
} from "../scripts/market-linux/acceptance.js";

function expectOnlyLoopbackIpv4(source: string): void {
  const literals = source.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
  expect(literals.every((address) => address === "127.0.0.1")).toBe(true);
}

describe("Linux staging HTTP acceptance runner", () => {
  it("fails closed unless explicitly given a literal Windows loopback HTTP origin and password file", () => {
    const passwordFile = resolve(".local/linux-staging-secrets/admin-password.txt");
    expect(parseAcceptanceArguments([
      "--base-url",
      "http://127.0.0.1:18080",
      "--password-file",
      passwordFile,
    ], "win32")).toEqual({
      baseUrl: "http://127.0.0.1:18080",
      passwordFile,
    });
    expect(parseAcceptanceArguments([
      "--password-file",
      passwordFile,
      "--pause-directory",
      ".local/pause",
      "--base-url",
      "http://127.0.0.1:1024/",
    ], "win32")).toEqual({
      baseUrl: "http://127.0.0.1:1024",
      passwordFile,
      pauseDirectory: resolve(".local/pause"),
    });

    expect(() => parseAcceptanceArguments([], "win32")).toThrow();
    expect(() => parseAcceptanceArguments([
      "--base-url", "http://127.0.0.1:18080",
    ], "win32")).toThrow();
    expect(() => parseAcceptanceArguments([
      "--base-url", "http://127.0.0.1:18080",
      "--password-file", passwordFile,
      "--base-url", "http://127.0.0.1:18081",
    ], "win32")).toThrow();
    expect(() => parseAcceptanceArguments([
      "--base-url", "http://127.0.0.1:18080",
      "--password-file", passwordFile,
      "--unknown", "value",
    ], "win32")).toThrow();
    expect(() => parseAcceptanceArguments([
      "--base-url", "http://127.0.0.1:18080",
      "--password-file", passwordFile,
    ], "linux")).toThrow("Windows");

    for (const value of [
      "https://127.0.0.1:18080",
      "http://localhost:18080",
      "http://[::1]:18080",
      "http://2130706433:18080",
      "http://127.0.0.2:18080",
      "http://192.0.2.1:18080",
      "http://127.0.0.1",
      "http://127.0.0.1:1023",
      "http://127.0.0.1:65536",
      "http://user@127.0.0.1:18080",
      "http://127.0.0.1:18080/api",
      "http://127.0.0.1:18080?query=1",
      "http://127.0.0.1:18080#fragment",
    ]) {
      expect(() => parseLoopbackBaseUrl(value)).toThrow();
    }
  });

  it("reads only a bounded regular password file and removes one terminal newline", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-acceptance-password-"));
    try {
      const passwordPath = join(root, "password.txt");
      await writeFile(passwordPath, "correct horse battery staple\r\n", "utf8");
      await expect(readAcceptancePassword(passwordPath))
        .resolves.toBe("correct horse battery staple");

      await writeFile(passwordPath, `first\nsecond\n`, "utf8");
      await expect(readAcceptancePassword(passwordPath)).rejects.toThrow();

      await writeFile(passwordPath, new Uint8Array([0xff]));
      await expect(readAcceptancePassword(passwordPath)).rejects.toThrow();

      await writeFile(passwordPath, "x".repeat(1_027), "utf8");
      await expect(readAcceptancePassword(passwordPath)).rejects.toThrow();

      const directoryPath = join(root, "directory");
      await mkdir(directoryPath);
      await expect(readAcceptancePassword(directoryPath)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("packages unique real Jinmo Midnight archives for lifecycle and delete probes", async () => {
    const nowMs = 1_800_000_000_000;
    const archives = await createAcceptanceArchives({
      nowMs,
      suffix: "abcdef123456",
    });
    expect(archives.main).toMatchObject({
      id: "jinmo-staging-mywpiww0-abcdef123456",
      version: `0.0.${nowMs}`,
      size: expect.any(Number),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(archives.deleteProbe).toMatchObject({
      id: "jinmo-staging-delete-mywpiww0-abcdef123456",
      version: `0.0.${nowMs + 1}`,
      size: expect.any(Number),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(archives.main.sha256).not.toBe(archives.deleteProbe.sha256);
    expect(archives.previewSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(archives.previewSize).toBeGreaterThan(0);
    expect(archives.rights).toMatchObject({
      licenseId: expect.any(String),
      attribution: expect.any(String),
      sourceUrl: expect.stringMatching(/^https:\/\//),
    });

    const main = await unpackTheme(archives.main.bytes);
    const deleteProbe = await unpackTheme(archives.deleteProbe.bytes);
    expect(main.theme).toMatchObject({ id: archives.main.id, version: archives.main.version });
    expect(deleteProbe.theme).toMatchObject({
      id: archives.deleteProbe.id,
      version: archives.deleteProbe.version,
    });
  });

  it("recursively rejects internal paths, diagnostics, configuration, and complete manifests", () => {
    expect(() => assertSafeApiJson({
      theme: {
        slug: "safe-theme",
        previewUrl: "/api/themes/safe-theme/preview",
        sourceUrl: "https://example.invalid/themes/safe-theme",
      },
      auditLog: [{ metadata: { evidenceFields: ["basis", "sourceUrl"] } }],
    })).not.toThrow();

    for (const unsafe of [
      { path: "C:\\private\\jinmoskin.sqlite" },
      { detail: "/var/lib/jinmoskin/data/jinmoskin.sqlite" },
      { error: { stack: "hidden" } },
      { env: { SECRET: "hidden" } },
      { config: { storage: "hidden" } },
      { archivePath: "themes/safe/archive.ocskin" },
      {
        schemaVersion: 1,
        themeId: "safe-theme",
        themeVersion: "1.0.0",
        files: { "theme.json": { bytes: 1, sha256: "0".repeat(64) } },
      },
    ]) {
      expect(() => assertSafeApiJson(unsafe)).toThrow();
    }
  });

  it("bounds response bodies before and while streaming", async () => {
    let declaredCancelled = false;
    const declaredStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
      cancel() {
        declaredCancelled = true;
      },
    });
    await expect(readBoundedResponseBody(new Response(declaredStream, {
      headers: { "content-length": "100" },
    }), 8)).rejects.toThrow();
    expect(declaredCancelled).toBe(true);

    let streamedCancelled = false;
    const streamed = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]));
      },
      cancel() {
        streamedCancelled = true;
      },
    });
    await expect(readBoundedResponseBody(new Response(streamed), 7)).rejects.toThrow();
    expect(streamedCancelled).toBe(true);

    let stalledCancelled = false;
    const stalled = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise<void>(() => undefined);
      },
      cancel() {
        stalledCancelled = true;
      },
    });
    const startedAt = Date.now();
    await expect(readBoundedResponseBody(new Response(stalled), 8, 25))
      .rejects.toThrow("timed out");
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(stalledCancelled).toBe(true);

    const bounded = await readBoundedResponseBody(new Response(
      new Uint8Array([1, 2, 3]),
      { headers: { "content-length": "3" } },
    ), 3);
    expect([...bounded]).toEqual([1, 2, 3]);
  });

  it("creates a secret-free pause handoff for remote X-Accel and POSIX inspection", async () => {
    const archives = await createAcceptanceArchives({
      nowMs: 1_800_000_000_000,
      suffix: "abcdef123456",
    });
    const state = createPauseReadyState(
      archives,
      { contentType: "application/json", cacheControl: "no-store" },
      { contentType: "image/webp", contentLength: String(archives.previewSize) },
    );
    expect(state).toMatchObject({
      status: "ready",
      phase: "published",
      continueFile: "continue",
      theme: {
        id: archives.main.id,
        slug: archives.main.id,
        version: archives.main.version,
        archiveSha256: archives.main.sha256,
        previewSha256: archives.previewSha256,
      },
    });
    expect(state.theme.archiveRelativePath).toBe(
      `themes/${archives.main.id}/${archives.main.version}/${archives.main.sha256}.ocskin`,
    );
    expect(state.theme.previewRelativePath).toBe(
      `previews/${archives.main.id}/${archives.main.version}/${archives.previewSha256}.webp`,
    );
    expect(JSON.stringify(state)).not.toMatch(/cookie|csrf|password|session|secret/i);
  });

  it("keeps the executable source loopback-only, redacted, and wired to every core stage", () => {
    const source = readFileSync(resolve("scripts/market-linux/acceptance.ts"), "utf8");
    expectOnlyLoopbackIpv4(source);
    expect(source).not.toContain("process.env");
    expect(source).not.toMatch(/console\.(?:log|error|warn)/);
    expect(source).not.toMatch(/(?:listen\s|server_name|cloudflare)/i);
    expect(source).toContain("/^http:\\/\\/127\\.0\\.0\\.1:");
    expect(source).toContain("passwordFile: resolve(passwordFile)");
    expect(source).toContain("password = \"\"");

    for (const phase of ACCEPTANCE_PHASES) expect(source).toContain(`\"${phase}\"`);
    for (const routeOrCode of [
      "/api/health",
      "/api/admin/login",
      "/api/admin/themes/upload",
      "/rights",
      "/publish",
      "/withdraw",
      "/preview",
      "/download",
      "PUBLISH_RIGHTS_REQUIRED",
      "RIGHTS_EVIDENCE_REQUIRED",
      "THEME_DELETE_FORBIDDEN",
      "theme.upload",
      "theme.publish",
      "theme.withdraw",
      "/_protected/themes/",
      "/storage/themes/",
      "/data/jinmoskin.sqlite",
      "/.env",
    ]) {
      expect(source).toContain(routeOrCode);
    }
  });
});
