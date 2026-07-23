import { execFile } from "node:child_process";
import {
  access,
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  rmdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  MARKET_LINUX_RELEASE_LIMITS,
  assertSafeTarEntries,
  buildMarketLinuxRelease,
  type MarketLinuxReleaseManifest,
} from "../scripts/market-linux/release.js";

const execFileAsync = promisify(execFile);
const VERSION = "1.2.3";
const WRONG_COMMIT = "a".repeat(40);
const BUILD_TIME = "2026-07-23T08:00:00.000Z";
const repositoryVerifier = resolve("scripts/market-linux/verify-release.mjs");

async function write(path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

interface WorkspaceDefinition {
  readonly relative: string;
  readonly name: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly files: Readonly<Record<string, string>>;
}

async function createWorkspace(root: string): Promise<void> {
  await write(join(root, "package.json"), `${JSON.stringify({
    name: "market-linux-release-fixture",
    version: VERSION,
    private: true,
    type: "module",
    workspaces: ["apps/*", "packages/*"],
    engines: { node: ">=22.18.0" },
    devDependencies: { typescript: "0.0.0-test" },
  }, null, 2)}\n`);
  await write(join(root, "package-lock.json"), `${JSON.stringify({
    name: "market-linux-release-fixture",
    version: VERSION,
    lockfileVersion: 3,
    requires: true,
    packages: {},
  }, null, 2)}\n`);
  await write(join(root, "LICENSE"), "fixture license\n");
  await write(join(root, "THIRD_PARTY_NOTICES.md"), "fixture notices\n");
  await write(join(root, "config", "commercial-assets.json"), "{\"files\":[]}\n");
  await write(join(root, ".gitignore"), [
    "dist/",
    "node_modules/",
    "extracted/",
    "verify-extracted/",
    ".release-test/",
    "",
  ].join("\n"));

  const workspaces: readonly WorkspaceDefinition[] = [
    {
      relative: "apps/market-api",
      name: "@open-chatgpt-skin/market-api",
      dependencies: {
        "@open-chatgpt-skin/market-core": VERSION,
        "runtime-dep": "1.0.0",
      },
      files: {
        "dist/cli.js": "export const cli = true;\n",
        "dist/index.js": "export const api = true;\n",
        "dist/index.d.ts": "export declare const api: true;\n",
        "dist/index.js.map": "{}\n",
      },
    },
    {
      relative: "apps/market-web",
      name: "@open-chatgpt-skin/market-web",
      files: {
        "dist/index.html": "<!doctype html><div id=\"root\"></div>\n",
        "dist/assets/app.js": "document.body.dataset.ready = 'true';\n",
        "dist/assets/app.js.map": "{}\n",
      },
    },
    {
      relative: "packages/market-core",
      name: "@open-chatgpt-skin/market-core",
      dependencies: { "@open-chatgpt-skin/theme-core": VERSION },
      files: {
        "dist/index.js": "export const core = true;\n",
        "dist/migrate-cli.js": "export const migrate = true;\n",
        "dist/migrations/001-initial.js": "export const migration = '001';\n",
      },
    },
    {
      relative: "packages/theme-core",
      name: "@open-chatgpt-skin/theme-core",
      dependencies: { "@open-chatgpt-skin/theme-schema": VERSION },
      files: { "dist/index.js": "export const theme = true;\n" },
    },
    {
      relative: "packages/theme-schema",
      name: "@open-chatgpt-skin/theme-schema",
      files: { "dist/index.js": "export const schema = true;\n" },
    },
  ];
  for (const workspace of workspaces) {
    await write(join(root, workspace.relative, "package.json"), `${JSON.stringify({
      name: workspace.name,
      version: VERSION,
      type: "module",
      ...(workspace.dependencies ? { dependencies: workspace.dependencies } : {}),
    }, null, 2)}\n`);
    for (const [path, content] of Object.entries(workspace.files)) {
      await write(join(root, workspace.relative, ...path.split("/")), content);
    }
  }

  await write(
    join(root, "deploy", "env", "market.staging.example"),
    "JINMOSKIN_PUBLIC_ORIGIN=http://127.0.0.1:18080\n",
  );
  await write(
    join(root, "deploy", "nginx", "jinmoskin-market-staging.conf.example"),
    "server { listen 127.0.0.1:8080; }\n",
  );
  await write(
    join(root, "deploy", "systemd", "jinmoskin-market-staging.service.example"),
    "[Service]\nUser=jinmoskin\n",
  );
  await write(
    join(root, "deploy", "logrotate", "jinmoskin-market-staging"),
    "/var/log/jinmoskin/*.log { daily }\n",
  );
  for (const script of [
    "backup-staging.sh",
    "install-node-runtime.sh",
    "install-release.sh",
    "install-staging-config.sh",
    "provision-staging.sh",
    "restore-staging.sh",
    "switch-release.sh",
    "verify-linux.sh",
  ]) {
    await write(
      join(root, "deploy", "scripts", script),
      "#!/bin/bash\nset -Eeuo pipefail\n",
    );
  }
  await write(
    join(root, "deploy", "scripts", "linux-ops-helper.mjs"),
    "export const linuxOperationsHelper = true;\n",
  );
  await copyFile(
    repositoryVerifier,
    join(root, "scripts", "market-linux", "verify-release.mjs"),
  ).catch(async () => {
    await mkdir(join(root, "scripts", "market-linux"), { recursive: true });
    await copyFile(
      repositoryVerifier,
      join(root, "scripts", "market-linux", "verify-release.mjs"),
    );
  });
  await write(
    join(root, "scripts", "market-linux", "backup.sh"),
    "#!/bin/sh\nset -eu\n",
  );
  await write(
    join(root, "scripts", "market-linux", "unreviewed.mjs"),
    "throw new Error('unreviewed operation must not ship');\n",
  );
  await write(
    join(root, "deploy", "scripts", "unreviewed.sh"),
    "#!/bin/sh\nexit 99\n",
  );
  await write(
    join(root, "scripts", "market-linux", "release.ts"),
    "throw new Error('builder source must not ship');\n",
  );

  // This is deliberately the wrong platform and lives in the source tree.
  // The builder must never consult or copy it.
  await write(
    join(root, "node_modules", "runtime-dep", "package.json"),
    "{\"name\":\"runtime-dep\",\"version\":\"9.9.9\"}\n",
  );
  await write(
    join(root, "node_modules", "runtime-dep", "windows-only.txt"),
    "must not ship\n",
  );
  await write(join(root, "data", "local.sqlite"), "must not ship\n");
  await write(join(root, "storage", "theme.ocskin"), "must not ship\n");
  await write(
    join(root, "apps", "market-api", "dist", "stale-injected.js"),
    "throw new Error('ignored stale output must not ship');\n",
  );
}

async function prepareFixtureRuntimeBuild(root: string): Promise<void> {
  const files: Readonly<Record<string, string>> = {
    "apps/market-api/dist/cli.js": "export const cli = true;\n",
    "apps/market-api/dist/index.js": "export const api = true;\n",
    "apps/market-api/dist/index.d.ts": "export declare const api: true;\n",
    "apps/market-api/dist/index.js.map": "{}\n",
    "apps/market-web/dist/index.html": "<!doctype html><div id=\"root\"></div>\n",
    "apps/market-web/dist/assets/app.js": "document.body.dataset.ready = 'true';\n",
    "apps/market-web/dist/assets/app.js.map": "{}\n",
    "packages/market-core/dist/index.js": "export const core = true;\n",
    "packages/market-core/dist/migrate-cli.js": "export const migrate = true;\n",
    "packages/market-core/dist/migrations/001-initial.js": "export const migration = '001';\n",
    "packages/theme-core/dist/index.js": "export const theme = true;\n",
    "packages/theme-schema/dist/index.js": "export const schema = true;\n",
  };
  for (const [relativePath, content] of Object.entries(files)) {
    await write(join(root, ...relativePath.split("/")), content);
  }
}

async function initializeGitWorkspace(root: string): Promise<string> {
  await execFileAsync("git", ["init"], { cwd: root, windowsHide: true });
  await execFileAsync("git", ["config", "core.autocrlf", "false"], {
    cwd: root,
    windowsHide: true,
  });
  await execFileAsync("git", ["add", "--all"], { cwd: root, windowsHide: true });
  await execFileAsync("git", [
    "-c", "user.name=JinmoSkin Test",
    "-c", "user.email=jinmoskin-test.invalid",
    "commit", "-m", "fixture",
  ], { cwd: root, windowsHide: true });
  return (await execFileAsync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    windowsHide: true,
  })).stdout.trim().toLowerCase();
}

async function installFixtureDependency(installRoot: string): Promise<void> {
  expect(await exists(join(installRoot, "node_modules"))).toBe(false);
  await write(
    join(installRoot, "node_modules", "runtime-dep", "package.json"),
    "{\"name\":\"runtime-dep\",\"version\":\"1.0.0\",\"type\":\"module\"}\n",
  );
  await write(
    join(installRoot, "node_modules", "runtime-dep", "index.js"),
    "export const target = 'linux-x64-glibc';\n",
  );
  await write(
    join(installRoot, "node_modules", "runtime-dep", "linux-x64-glibc.txt"),
    "target dependency\n",
  );
  await write(
    join(installRoot, "node_modules", "runtime-dep", "test", "fixture.js"),
    "throw new Error('test fixture must not ship');\n",
  );
  await write(
    join(installRoot, "node_modules", "runtime-dep", "index.js.map"),
    "{}\n",
  );
}

async function runVerifier(
  verifier: string,
  manifest: string,
  payload: string,
  artifact: string,
): Promise<string> {
  const result = await execFileAsync(process.execPath, [
    verifier,
    "--manifest",
    manifest,
    "--payload",
    payload,
    "--artifact",
    artifact,
  ], { windowsHide: true });
  return result.stdout;
}

describe("Linux Market release builder", () => {
  it("builds and overwrites an isolated linux/x64/glibc release with an exact manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-release-test-"));
    const outputRoot = await mkdtemp(join(tmpdir(), "jinmoskin-market-release-output-test-"));
    let commercialGateRuns = 0;
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      const build = async () => await buildMarketLinuxRelease({
        workspaceRoot: root,
        outputDirectory: outputRoot,
        buildCommit: commit,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => {
          commercialGateRuns += 1;
        },
        installProductionDependencies: async ({ installRoot }) => {
          await installFixtureDependency(installRoot);
        },
        testOnlyPrepareRuntimeBuild: prepareFixtureRuntimeBuild,
      });

      const first = await build();
      expect(commercialGateRuns).toBe(1);
      expect(first.manifest).toMatchObject({
        schemaVersion: 1,
        product: "jinmoskin-market",
        version: VERSION,
        target: { platform: "linux", arch: "x64", libc: "glibc" },
        build: { commit, createdAt: BUILD_TIME },
        artifact: {
          name: `jinmoskin-market-linux-${VERSION}.tar.gz`,
        },
        payload: { root: "jinmoskin-market" },
      });
      expect(Object.keys(first.manifest).sort()).toEqual([
        "artifact",
        "build",
        "payload",
        "product",
        "schemaVersion",
        "target",
        "version",
      ]);
      expect(Object.keys(first.manifest.build).sort()).toEqual([
        "commit",
        "createdAt",
        "nodeVersion",
      ]);
      expect(Object.keys(first.manifest.artifact).sort()).toEqual([
        "bytes",
        "name",
        "sha256",
      ]);

      const paths = first.manifest.payload.files.map((file) => file.path);
      expect(paths).toEqual([...paths].sort((left, right) => left.localeCompare(right, "en")));
      expect(paths).toContain("apps/market-api/dist/cli.js");
      expect(paths).toContain("packages/market-core/dist/migrations/001-initial.js");
      expect(paths).toContain("node_modules/runtime-dep/linux-x64-glibc.txt");
      expect(paths).toContain("deploy/scripts/install-release.sh");
      expect(paths).toContain("deploy/scripts/install-staging-config.sh");
      expect(paths).toContain("deploy/scripts/linux-ops-helper.mjs");
      expect(paths).toContain("scripts/market-linux/verify-release.mjs");
      expect(paths.some((path) => path.endsWith(".map") || path.endsWith(".d.ts"))).toBe(false);
      expect(paths.some((path) => path.includes("/test/") || path.includes("fixture"))).toBe(false);
      expect(paths.some((path) => path.includes("windows-only") ||
        path.startsWith("data/") || path.startsWith("storage/"))).toBe(false);
      expect(paths).not.toContain("apps/market-api/dist/stale-injected.js");
      expect(paths).not.toContain("deploy/scripts/unreviewed.sh");
      expect(paths).not.toContain("scripts/market-linux/unreviewed.mjs");
      expect(paths).not.toContain("scripts/market-linux/release.ts");

      const checksum = await readFile(first.checksumPath, "utf8");
      expect(checksum).toBe(
        `${first.manifest.artifact.sha256}  ${first.manifest.artifact.name}\n`,
      );
      expect(JSON.parse(await readFile(first.manifestPath, "utf8")))
        .toEqual(first.manifest);
      await expect(execFileAsync(process.execPath, [
        repositoryVerifier,
        "--manifest",
        first.manifestPath,
        "--artifact",
        first.artifactPath,
        "--artifact-only",
      ], { windowsHide: true })).resolves.toMatchObject({
        stdout: expect.stringContaining('"status":"verified"'),
      });

      const listing = (await execFileAsync("tar", ["-tzf", first.artifactPath], {
        windowsHide: true,
      })).stdout;
      expect(listing.split(/\r?\n/).filter(Boolean).every((entry) =>
        entry === "jinmoskin-market/" || entry.startsWith("jinmoskin-market/")))
        .toBe(true);

      const extraction = join(root, "extracted");
      await mkdir(extraction);
      await execFileAsync("tar", ["-xzf", first.artifactPath, "-C", extraction], {
        windowsHide: true,
      });
      let payload = join(extraction, "jinmoskin-market");
      const verification = await runVerifier(
        join(payload, "scripts", "market-linux", "verify-release.mjs"),
        first.manifestPath,
        payload,
        first.artifactPath,
      );
      expect(JSON.parse(verification)).toMatchObject({ status: "verified" });
      const strippedReleaseRoot = join(extraction, "release-20260723");
      await rename(payload, strippedReleaseRoot);
      payload = strippedReleaseRoot;
      await expect(runVerifier(
        repositoryVerifier,
        first.manifestPath,
        payload,
        first.artifactPath,
      )).resolves.toContain('"status":"verified"');

      await writeFile(first.artifactPath, "stale artifact", "utf8");
      await expect(execFileAsync(process.execPath, [
        repositoryVerifier,
        "--manifest",
        first.manifestPath,
        "--artifact",
        first.artifactPath,
        "--artifact-only",
      ], { windowsHide: true })).rejects.toThrow();
      await writeFile(first.checksumPath, "stale checksum", "utf8");
      await writeFile(first.manifestPath, "stale manifest", "utf8");
      const second = await build();
      expect(commercialGateRuns).toBe(2);
      expect(second.manifest.artifact.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(await readFile(second.artifactPath, "utf8")).not.toBe("stale artifact");
      await expect(runVerifier(
        repositoryVerifier,
        second.manifestPath,
        payload,
        second.artifactPath,
      )).resolves.toContain('"status":"verified"');

      const transactionRemnant = join(
        dirname(second.artifactPath),
        `.${second.manifest.artifact.name}.abandoned.old`,
      );
      await write(transactionRemnant, "operator recovery required\n");
      await expect(build()).rejects.toThrow("unresolved publish transaction");
      await expect(runVerifier(
        repositoryVerifier,
        second.manifestPath,
        payload,
        second.artifactPath,
      )).resolves.toContain('"status":"verified"');
      await rm(transactionRemnant);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outputRoot, { recursive: true, force: true });
    }
  }, 30_000);

  it("fails before dependency installation when the commercial-assets gate fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-gate-test-"));
    let installed = false;
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      await expect(buildMarketLinuxRelease({
        workspaceRoot: root,
        buildCommit: commit,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => {
          throw new Error("commercial gate rejected fixture");
        },
        installProductionDependencies: async () => {
          installed = true;
        },
        testOnlyPrepareRuntimeBuild: prepareFixtureRuntimeBuild,
      })).rejects.toThrow("commercial gate rejected fixture");
      expect(installed).toBe(false);
      expect(await exists(join(root, "dist", "releases"))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses to label dirty workspace contents with the clean HEAD commit", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-dirty-release-test-"));
    let commercialGateRan = false;
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      await write(join(root, "LICENSE"), "dirty fixture license\n");

      await expect(buildMarketLinuxRelease({
        workspaceRoot: root,
        buildCommit: commit,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => {
          commercialGateRan = true;
        },
        installProductionDependencies: async () => undefined,
        testOnlyPrepareRuntimeBuild: prepareFixtureRuntimeBuild,
      })).rejects.toThrow("clean Git worktree");
      expect(commercialGateRan).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a requested build commit that is not the current clean HEAD", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-commit-test-"));
    let commercialGateRan = false;
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      expect(commit).not.toBe(WRONG_COMMIT);
      await expect(buildMarketLinuxRelease({
        workspaceRoot: root,
        buildCommit: WRONG_COMMIT,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => {
          commercialGateRan = true;
        },
        installProductionDependencies: async () => undefined,
        testOnlyPrepareRuntimeBuild: prepareFixtureRuntimeBuild,
      })).rejects.toThrow("does not match Git HEAD");
      expect(commercialGateRan).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a symlink or junction in the default output-directory chain", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-output-link-test-"));
    let commercialGateRan = false;
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      const redirect = join(root, ".release-test", "redirect");
      await mkdir(redirect, { recursive: true });
      await symlink(
        redirect,
        join(root, "dist"),
        process.platform === "win32" ? "junction" : "dir",
      );
      await expect(buildMarketLinuxRelease({
        workspaceRoot: root,
        buildCommit: commit,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => {
          commercialGateRan = true;
        },
        installProductionDependencies: async () => undefined,
        testOnlyPrepareRuntimeBuild: prepareFixtureRuntimeBuild,
      })).rejects.toThrow("symbolic link, junction");
      expect(commercialGateRan).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects unsafe tar entry names before release publication", () => {
    const files = [{
      path: "package.json",
      bytes: 2,
      sha256: "0".repeat(64),
    }];
    expect(() => assertSafeTarEntries(
      "jinmoskin-market/\njinmoskin-market/package.json\n../escape\n",
      files,
    )).toThrow("unsafe entry");
    expect(() => assertSafeTarEntries(
      "jinmoskin-market/\njinmoskin-market/package.json\n/jinmoskin-market/escape\n",
      files,
    )).toThrow("unsafe entry");
  });
});

describe("Linux Market standalone release verifier", () => {
  it("rejects forbidden files and unsafe manifest paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-verifier-test-"));
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      const release = await buildMarketLinuxRelease({
        workspaceRoot: root,
        buildCommit: commit,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => undefined,
        installProductionDependencies: async ({ installRoot }) => {
          await installFixtureDependency(installRoot);
        },
        testOnlyPrepareRuntimeBuild: prepareFixtureRuntimeBuild,
      });
      const extraction = join(root, "verify-extracted");
      await mkdir(extraction);
      await execFileAsync("tar", ["-xzf", release.artifactPath, "-C", extraction], {
        windowsHide: true,
      });
      const payload = join(extraction, "jinmoskin-market");

      await write(join(payload, ".env"), "forbidden=true\n");
      await expect(runVerifier(
        repositoryVerifier,
        release.manifestPath,
        payload,
        release.artifactPath,
      )).rejects.toThrow();
      await rm(join(payload, ".env"));

      await mkdir(join(payload, "storage"));
      await expect(runVerifier(
        repositoryVerifier,
        release.manifestPath,
        payload,
        release.artifactPath,
      )).rejects.toThrow();
      await rmdir(join(payload, "storage"));

      await write(
        join(payload, "deploy", "scripts", "unreviewed.sh"),
        "#!/bin/sh\nexit 99\n",
      );
      await expect(runVerifier(
        repositoryVerifier,
        release.manifestPath,
        payload,
        release.artifactPath,
      )).rejects.toThrow();
      await rm(join(payload, "deploy", "scripts", "unreviewed.sh"));

      const hardLinkPath = join(payload, "apps", "market-api", "dist", "hard-link.js");
      await link(join(payload, "apps", "market-api", "dist", "index.js"), hardLinkPath);
      await expect(runVerifier(
        repositoryVerifier,
        release.manifestPath,
        payload,
        release.artifactPath,
      )).rejects.toThrow();
      await rm(hardLinkPath);

      const invalid = JSON.parse(
        await readFile(release.manifestPath, "utf8"),
      ) as MarketLinuxReleaseManifest;
      const invalidManifest = {
        ...invalid,
        payload: {
          ...invalid.payload,
          files: invalid.payload.files.map((file, index) => index === 0
            ? { ...file, path: "../escape" }
            : file),
        },
      };
      const invalidPath = join(root, "invalid.manifest.json");
      await write(invalidPath, `${JSON.stringify(invalidManifest)}\n`);
      await expect(runVerifier(
        repositoryVerifier,
        invalidPath,
        payload,
        release.artifactPath,
      )).rejects.toThrow();

      const oversizedManifest = {
        ...invalid,
        artifact: {
          ...invalid.artifact,
          bytes: MARKET_LINUX_RELEASE_LIMITS.artifactBytes + 1,
        },
      };
      const oversizedPath = join(root, "oversized.manifest.json");
      await write(oversizedPath, `${JSON.stringify(oversizedManifest)}\n`);
      await expect(execFileAsync(process.execPath, [
        repositoryVerifier,
        "--manifest",
        oversizedPath,
        "--artifact",
        release.artifactPath,
        "--artifact-only",
      ], { windowsHide: true })).rejects.toThrow();

      const environmentPath = join(payload, "deploy", "env", "market.staging.example");
      await write(
        environmentPath,
        `${"x".repeat((16 * 64 * 1024) - 10)}-----BEGIN OPENSSH PRIVATE KEY-----\nfixture-only\n`,
      );
      await expect(runVerifier(
        repositoryVerifier,
        release.manifestPath,
        payload,
        release.artifactPath,
      )).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejects a symbolic link in a built source tree", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-symlink-test-"));
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      await expect(buildMarketLinuxRelease({
        workspaceRoot: root,
        buildCommit: commit,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => undefined,
        installProductionDependencies: async ({ installRoot }) => {
          await installFixtureDependency(installRoot);
        },
        testOnlyPrepareRuntimeBuild: async (workspaceRoot) => {
          await prepareFixtureRuntimeBuild(workspaceRoot);
          const linkTarget = join(workspaceRoot, ".release-test", "link-target");
          await mkdir(linkTarget, { recursive: true });
          await symlink(
            linkTarget,
            join(workspaceRoot, "apps", "market-api", "dist", "escape"),
            process.platform === "win32" ? "junction" : "dir",
          );
        },
      })).rejects.toThrow("symbolic link");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rechecks the clean Git snapshot after the runtime build even with buildCommit", async () => {
    const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-build-mutation-test-"));
    let dependencyInstallRan = false;
    try {
      await createWorkspace(root);
      const commit = await initializeGitWorkspace(root);
      await expect(buildMarketLinuxRelease({
        workspaceRoot: root,
        buildCommit: commit,
        buildTime: BUILD_TIME,
        runCommercialGate: async () => undefined,
        testOnlyPrepareRuntimeBuild: async (workspaceRoot) => {
          await prepareFixtureRuntimeBuild(workspaceRoot);
          await write(join(workspaceRoot, "LICENSE"), "mutated by build callback\n");
        },
        installProductionDependencies: async () => {
          dependencyInstallRan = true;
        },
      })).rejects.toThrow("clean Git worktree");
      expect(dependencyInstallRan).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rechecks the clean Git snapshot immediately before publishing", async () => {
    const source = await readFile(resolve("scripts/market-linux/release.ts"), "utf8");
    const finalCheck = source.lastIndexOf(
      "await assertCleanGitSnapshot(workspaceRoot, commit);",
    );
    expect(finalCheck).toBeGreaterThan(source.indexOf("await verifier.verifyRelease({"));
    expect(finalCheck).toBeLessThan(source.indexOf("await publishFiles(outputDirectory"));
  });
});
