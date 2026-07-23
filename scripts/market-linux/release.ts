#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
  posix,
  win32,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PRODUCT = "jinmoskin-market";
const PAYLOAD_DIRECTORY = "jinmoskin-market";
const INTERNAL_PREFIX = "@open-chatgpt-skin/";
const VERSION_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/i;
const RUNTIME_WORKSPACES = new Map<string, string>([
  ["@open-chatgpt-skin/market-api", "apps/market-api"],
  ["@open-chatgpt-skin/market-core", "packages/market-core"],
  ["@open-chatgpt-skin/theme-core", "packages/theme-core"],
  ["@open-chatgpt-skin/theme-schema", "packages/theme-schema"],
]);
const INTERNAL_ENTRY = "@open-chatgpt-skin/market-api";
const RUNTIME_BUILD_DIRECTORIES = [
  "apps/market-api/dist",
  "apps/market-web/dist",
  "packages/market-core/dist",
  "packages/theme-core/dist",
  "packages/theme-schema/dist",
] as const;
export const MARKET_LINUX_RELEASE_LIMITS = Object.freeze({
  artifactBytes: 256 * 1024 * 1024,
  manifestBytes: 16 * 1024 * 1024,
  payloadFiles: 20_000,
  payloadFileBytes: 128 * 1024 * 1024,
  payloadTotalBytes: 512 * 1024 * 1024,
});
const DEV_DIRECTORY_NAMES = new Set([
  ".git",
  ".github",
  ".idea",
  ".vscode",
  "__tests__",
  "backup",
  "backups",
  "bench",
  "benchmark",
  "benchmarks",
  "coverage",
  "data",
  "doc",
  "docs",
  "example",
  "examples",
  "fixture",
  "fixtures",
  "recovery",
  "staging",
  "storage",
  "test",
  "tests",
  "trash",
]);
const STAGING_DEPLOY_FILES = new Set([
  "env/market.staging.example",
  "logrotate/jinmoskin-market-staging",
  "nginx/jinmoskin-market-staging.conf.example",
  "scripts/backup-staging.sh",
  "scripts/install-node-runtime.sh",
  "scripts/install-release.sh",
  "scripts/install-staging-config.sh",
  "scripts/linux-ops-helper.mjs",
  "scripts/provision-staging.sh",
  "scripts/restore-staging.sh",
  "scripts/switch-release.sh",
  "scripts/verify-linux.sh",
  "systemd/jinmoskin-market-staging.service.example",
]);
const LINUX_OPERATION_FILES = new Set(["verify-release.mjs"]);

interface PackageJson {
  readonly name?: string;
  readonly version?: string;
  readonly type?: string;
  readonly engines?: Readonly<Record<string, string>>;
  readonly workspaces?: readonly string[];
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>;
  readonly os?: string | readonly string[];
  readonly cpu?: string | readonly string[];
  readonly libc?: string | readonly string[];
}

export interface MarketLinuxReleaseFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface MarketLinuxReleaseManifest {
  readonly schemaVersion: 1;
  readonly product: typeof PRODUCT;
  readonly version: string;
  readonly target: {
    readonly platform: "linux";
    readonly arch: "x64";
    readonly libc: "glibc";
  };
  readonly build: {
    readonly commit: string;
    readonly nodeVersion: string;
    readonly createdAt: string;
  };
  readonly artifact: {
    readonly name: string;
    readonly bytes: number;
    readonly sha256: string;
  };
  readonly payload: {
    readonly root: typeof PAYLOAD_DIRECTORY;
    readonly files: readonly MarketLinuxReleaseFile[];
  };
}

interface InstallDependenciesContext {
  readonly installRoot: string;
  readonly workspaceRoot: string;
}

export interface BuildMarketLinuxReleaseOptions {
  readonly workspaceRoot?: string;
  readonly outputDirectory?: string;
  readonly buildCommit?: string;
  readonly buildTime?: string;
  readonly verifierPath?: string;
  readonly runCommercialGate?: (workspaceRoot: string) => Promise<void>;
  /** Test-only seam. Production CLI never exposes or uses this callback. */
  readonly testOnlyPrepareRuntimeBuild?: (workspaceRoot: string) => Promise<void>;
  readonly installProductionDependencies?: (
    context: InstallDependenciesContext,
  ) => Promise<void>;
}

export interface BuildMarketLinuxReleaseResult {
  readonly artifactPath: string;
  readonly checksumPath: string;
  readonly manifestPath: string;
  readonly manifest: MarketLinuxReleaseManifest;
}

interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
}

interface VerifierModule {
  readonly RELEASE_LIMITS: typeof MARKET_LINUX_RELEASE_LIMITS;
  collectPayloadFiles(payloadRoot: string): Promise<readonly MarketLinuxReleaseFile[]>;
  verifyRelease(options: {
    readonly manifestPath: string;
    readonly payloadRoot: string;
    readonly artifactPath?: string;
  }): Promise<MarketLinuxReleaseManifest>;
}

interface WorkspacePackage {
  readonly directory: string;
  readonly relativeDirectory: string;
  readonly json: PackageJson;
}

interface ExternalDependencyTask {
  readonly name: string;
  readonly requester: string;
  readonly optional: boolean;
}

function assertVersion(version: unknown): asserts version is string {
  if (typeof version !== "string" || version.length > 64 || !VERSION_PATTERN.test(version)) {
    throw new Error("Market release version is invalid");
  }
}

function assertCommit(commit: unknown): asserts commit is string {
  if (typeof commit !== "string" || !COMMIT_PATTERN.test(commit)) {
    throw new Error("Market release commit must be a 40-character Git SHA");
  }
}

function normalizeBuildTime(value: string | undefined): string {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Market release build time is invalid");
  const normalized = date.toISOString();
  if (value !== undefined && value !== normalized) {
    throw new Error("Market release build time must be a canonical ISO-8601 timestamp");
  }
  return normalized;
}

function toPortablePath(path: string): string {
  return path.split(sep).join("/");
}

function assertRelativeSourcePath(path: string, label: string): void {
  if (!path || isAbsolute(path) || path.includes("\\") || path.includes("\0") || /[\r\n]/.test(path)) {
    throw new Error(`${label} is not a safe relative path`);
  }
  if (path.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`${label} is not a safe relative path`);
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

async function lstatIfExists(path: string): Promise<Awaited<ReturnType<typeof lstat>> | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function runCommand(
  command: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly inherit?: boolean;
    readonly shell?: boolean;
  } = {},
): Promise<CommandResult> {
  return await new Promise<CommandResult>((resolveRun, rejectRun) => {
    const inherit = options.inherit ?? false;
    const child = spawn(command, args, {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(options.shell !== undefined ? { shell: options.shell } : {}),
      stdio: inherit ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.once("error", rejectRun);
    child.once("exit", (code) => {
      const result = {
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      };
      if (code === 0) {
        resolveRun(result);
        return;
      }
      const detail = result.stderr.trim();
      rejectRun(new Error(
        `${command} exited with code ${String(code)}${detail ? `: ${detail}` : ""}`,
      ));
    });
  });
}

function tarEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const variable of ["TAR_OPTIONS", "GZIP", "BZIP", "BZIP2", "XZ_OPT"]) {
    delete environment[variable];
  }
  return environment;
}

async function runNpm(
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly inherit?: boolean;
  },
): Promise<CommandResult> {
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath && /npm-cli\.(?:c?js|mjs)$/i.test(npmExecPath) &&
    await pathExists(npmExecPath)) {
    return await runCommand(process.execPath, [npmExecPath, ...args], options);
  }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  return await runCommand(npm, args, {
    ...options,
    shell: process.platform === "win32",
  });
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function assertRegularSource(path: string, label: string): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error(`${label} must be a regular file`);
  }
}

async function copyRegularFile(source: string, destination: string): Promise<void> {
  await assertRegularSource(source, `Release source ${source}`);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
}

async function workspacePackages(
  workspaceRoot: string,
): Promise<ReadonlyMap<string, WorkspacePackage>> {
  const rootJson = await readJson<PackageJson>(join(workspaceRoot, "package.json"));
  const packages = new Map<string, WorkspacePackage>();
  for (const pattern of rootJson.workspaces ?? []) {
    if (!pattern.endsWith("/*")) {
      throw new Error(`Unsupported workspace pattern in Market release: ${pattern}`);
    }
    const baseRelative = pattern.slice(0, -2);
    assertRelativeSourcePath(baseRelative, "Workspace pattern");
    const base = join(workspaceRoot, ...baseRelative.split("/"));
    if (!await pathExists(base)) continue;
    const entries = await readdir(base, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const relativeDirectory = `${baseRelative}/${entry.name}`;
      const directory = join(workspaceRoot, ...relativeDirectory.split("/"));
      const packagePath = join(directory, "package.json");
      if (!await pathExists(packagePath)) continue;
      await assertRegularSource(packagePath, `Workspace package metadata ${relativeDirectory}`);
      const json = await readJson<PackageJson>(packagePath);
      if (!json.name || packages.has(json.name)) {
        throw new Error(`Workspace package identity is invalid: ${relativeDirectory}`);
      }
      packages.set(json.name, { directory, relativeDirectory, json });
    }
  }
  return packages;
}

async function prepareCleanInstallTree(
  workspaceRoot: string,
  installRoot: string,
  packages: ReadonlyMap<string, WorkspacePackage>,
): Promise<void> {
  await copyRegularFile(join(workspaceRoot, "package.json"), join(installRoot, "package.json"));
  await copyRegularFile(join(workspaceRoot, "package-lock.json"), join(installRoot, "package-lock.json"));
  const ordered = [...packages.values()]
    .sort((left, right) => left.relativeDirectory.localeCompare(right.relativeDirectory, "en"));
  for (const workspacePackage of ordered) {
    await copyRegularFile(
      join(workspacePackage.directory, "package.json"),
      join(installRoot, ...workspacePackage.relativeDirectory.split("/"), "package.json"),
    );
  }
}

function pathKey(path: string): string {
  const normalized = resolve(path);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function isPathWithin(root: string, candidate: string): boolean {
  const rootKey = pathKey(root);
  const candidateKey = pathKey(candidate);
  return candidateKey === rootKey || candidateKey.startsWith(`${rootKey}${sep}`);
}

async function assertRealDirectoryChain(path: string, label: string): Promise<void> {
  let current = resolve(path);
  while (true) {
    const info = await lstatIfExists(current);
    if (info !== undefined) {
      if (info.isSymbolicLink() || !info.isDirectory() ||
        pathKey(await realpath(current)) !== pathKey(current)) {
        throw new Error(`${label} contains a symbolic link, junction, or non-directory ancestor`);
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

async function validatedWorkspaceRoot(input: string): Promise<string> {
  const requested = resolve(input);
  const info = await lstat(requested);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error("Linux Market release workspace must be a real directory");
  }
  const canonical = await realpath(requested);
  if (pathKey(canonical) !== pathKey(requested)) {
    throw new Error("Linux Market release workspace may not traverse a symbolic link or junction");
  }
  const gitRootResult = await runCommand("git", ["rev-parse", "--show-toplevel"], {
    cwd: canonical,
  });
  const gitRoot = await realpath(resolve(gitRootResult.stdout.trim()));
  if (pathKey(gitRoot) !== pathKey(canonical)) {
    throw new Error("Linux Market release workspace must be the exact Git worktree root");
  }
  return canonical;
}

async function clearRuntimeBuildOutputs(workspaceRoot: string): Promise<void> {
  for (const relativeDirectory of RUNTIME_BUILD_DIRECTORIES) {
    const segments = relativeDirectory.split("/");
    const expected = join(workspaceRoot, ...segments);
    const packageDirectory = dirname(expected);
    const packageInfo = await lstat(packageDirectory);
    if (packageInfo.isSymbolicLink() || !packageInfo.isDirectory() ||
      !isPathWithin(workspaceRoot, packageDirectory) ||
      pathKey(await realpath(packageDirectory)) !== pathKey(packageDirectory)) {
      throw new Error(`Runtime build parent is unsafe: ${relativeDirectory}`);
    }
    const existing = await lstatIfExists(expected);
    if (existing === undefined) continue;
    if (existing.isSymbolicLink() || !existing.isDirectory() ||
      !isPathWithin(workspaceRoot, expected)) {
      throw new Error(`Runtime build output is unsafe: ${relativeDirectory}`);
    }
    await rm(expected, { recursive: true, force: true });
  }
}

async function defaultPrepareRuntimeBuild(workspaceRoot: string): Promise<void> {
  await runNpm([
    "run",
    "build",
    "-w",
    "@open-chatgpt-skin/market-api",
    "--",
    "--force",
  ], { cwd: workspaceRoot, inherit: true });
  await runNpm([
    "run",
    "typecheck",
    "-w",
    "@open-chatgpt-skin/market-web",
  ], { cwd: workspaceRoot, inherit: true });
  await runNpm([
    "run",
    "build",
    "-w",
    "@open-chatgpt-skin/market-web",
  ], { cwd: workspaceRoot, inherit: true });
}

async function defaultCommercialGate(workspaceRoot: string): Promise<void> {
  await runNpm(["run", "verify:commercial-assets"], {
    cwd: workspaceRoot,
    inherit: true,
  });
}

async function defaultInstallProductionDependencies(
  context: InstallDependenciesContext,
): Promise<void> {
  await runNpm([
    "ci",
    "--omit=dev",
    "--include=optional",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--os=linux",
    "--cpu=x64",
    "--libc=glibc",
  ], {
    cwd: context.installRoot,
    env: {
      ...process.env,
      npm_config_cpu: "x64",
      npm_config_libc: "glibc",
      npm_config_os: "linux",
    },
    inherit: true,
  });
}

function isDeclaration(path: string): boolean {
  return /\.d\.(?:ts|mts|cts)$/.test(path);
}

async function copyTreeFiltered(
  sourceRoot: string,
  destinationRoot: string,
  include: (relativePath: string, isDirectory: boolean) => boolean,
  current: string = sourceRoot,
): Promise<void> {
  const entries = await readdir(current, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
  for (const entry of entries) {
    const source = join(current, entry.name);
    const relativePath = toPortablePath(relative(sourceRoot, source));
    const info = await lstat(source);
    if (info.isSymbolicLink()) {
      throw new Error(`Release source contains a symbolic link: ${relativePath}`);
    }
    if (!include(relativePath, info.isDirectory())) continue;
    if (info.isDirectory()) {
      await copyTreeFiltered(sourceRoot, destinationRoot, include, source);
      continue;
    }
    if (!info.isFile()) throw new Error(`Release source is not a regular file: ${relativePath}`);
    const destination = join(destinationRoot, ...relativePath.split("/"));
    await copyRegularFile(source, destination);
  }
}

function includeBuiltCode(relativePath: string, isDirectory: boolean): boolean {
  if (isDirectory) return true;
  if (relativePath.endsWith(".map") || isDeclaration(relativePath) ||
    /\.(?:ts|tsx|mts|cts)$/.test(relativePath)) return false;
  return /\.(?:js|mjs|cjs|json|node|wasm)$/.test(relativePath);
}

function includeWebArtifact(relativePath: string, isDirectory: boolean): boolean {
  const segments = relativePath.split("/");
  if (segments.some((segment) => segment.startsWith(".") || DEV_DIRECTORY_NAMES.has(segment.toLowerCase()))) {
    return false;
  }
  if (isDirectory) return true;
  return !relativePath.endsWith(".map") && !isDeclaration(relativePath) &&
    !/\.(?:ts|tsx|mts|cts|log|tmp)$/.test(relativePath);
}

function allowlistedPath(
  relativePath: string,
  isDirectory: boolean,
  files: ReadonlySet<string>,
): boolean {
  if (relativePath.startsWith(".") || relativePath.includes("/.") ||
    relativePath.includes("\\") || relativePath.includes("\0")) return false;
  if (!isDirectory) return files.has(relativePath);
  return [...files].some((file) => file.startsWith(`${relativePath}/`));
}

function includeStagingDeployFile(relativePath: string, isDirectory: boolean): boolean {
  return allowlistedPath(relativePath, isDirectory, STAGING_DEPLOY_FILES);
}

function includeLinuxOperationScript(relativePath: string, isDirectory: boolean): boolean {
  return allowlistedPath(relativePath, isDirectory, LINUX_OPERATION_FILES);
}

function includeExternalPackageFile(relativePath: string, isDirectory: boolean): boolean {
  const segments = relativePath.split("/");
  const lowerSegments = segments.map((segment) => segment.toLowerCase());
  if (lowerSegments.some((segment) => segment.startsWith(".") || DEV_DIRECTORY_NAMES.has(segment))) {
    return false;
  }
  if (lowerSegments.includes("node_modules")) return false;
  if (isDirectory) return true;
  const fileName = lowerSegments.at(-1) ?? "";
  if (fileName === "package-lock.json" || fileName === "npm-shrinkwrap.json" ||
    fileName.endsWith(".map") || isDeclaration(fileName) ||
    /\.(?:ts|tsx|mts|cts|log|tmp)$/.test(fileName)) return false;
  if (/\.(?:md|markdown)$/.test(fileName) &&
    !/^(?:copying|license|notice|third[_-]party)/.test(fileName)) return false;
  return true;
}

async function copyBuiltPackage(
  workspacePackage: WorkspacePackage,
  payloadRoot: string,
  duplicateInNodeModules: boolean,
): Promise<void> {
  const destinations = [join(payloadRoot, ...workspacePackage.relativeDirectory.split("/"))];
  if (duplicateInNodeModules) {
    destinations.push(join(payloadRoot, "node_modules", ...workspacePackage.json.name!.split("/")));
  }
  const dist = join(workspacePackage.directory, "dist");
  const distInfo = await lstat(dist).catch(() => undefined);
  if (!distInfo?.isDirectory() || distInfo.isSymbolicLink()) {
    throw new Error(`Required built package is missing: ${workspacePackage.relativeDirectory}`);
  }
  for (const destination of destinations) {
    await copyRegularFile(
      join(workspacePackage.directory, "package.json"),
      join(destination, "package.json"),
    );
    await copyTreeFiltered(dist, join(destination, "dist"), includeBuiltCode);
  }
}

function dependencyTasks(
  json: PackageJson,
  requester: string,
): readonly ExternalDependencyTask[] {
  const tasks = new Map<string, ExternalDependencyTask>();
  for (const name of Object.keys(json.dependencies ?? {}).sort()) {
    tasks.set(name, { name, requester, optional: false });
  }
  for (const name of Object.keys(json.optionalDependencies ?? {}).sort()) {
    tasks.set(name, { name, requester, optional: true });
  }
  for (const name of Object.keys(json.peerDependencies ?? {}).sort()) {
    const optional = json.peerDependenciesMeta?.[name]?.optional === true;
    if (!tasks.has(name)) tasks.set(name, { name, requester, optional });
  }
  return [...tasks.values()].sort((left, right) => left.name.localeCompare(right.name, "en"));
}

function packageNameSegments(name: string): readonly string[] {
  if (!/^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/.test(name)) {
    throw new Error(`Production dependency name is invalid: ${name}`);
  }
  return name.split("/");
}

function packageTargetAllows(
  constraint: string | readonly string[] | undefined,
  target: string,
): boolean {
  if (constraint === undefined) return true;
  const values = typeof constraint === "string" ? [constraint] : [...constraint];
  if (values.includes(`!${target}`)) return false;
  const positive = values.filter((value) => !value.startsWith("!"));
  return positive.length === 0 || positive.includes(target);
}

function packageSupportsLinuxTarget(json: PackageJson): boolean {
  return packageTargetAllows(json.os, "linux") &&
    packageTargetAllows(json.cpu, "x64") &&
    packageTargetAllows(json.libc, "glibc");
}

async function findInstalledPackage(
  installRoot: string,
  requester: string,
  name: string,
): Promise<string | undefined> {
  const segments = packageNameSegments(name);
  let current = resolve(requester);
  const normalizedRoot = resolve(installRoot);
  while (current === normalizedRoot || current.startsWith(`${normalizedRoot}${sep}`)) {
    const candidate = join(current, "node_modules", ...segments);
    if (await pathExists(join(candidate, "package.json"))) return candidate;
    if (current === normalizedRoot) break;
    current = dirname(current);
  }
  return undefined;
}

async function copyExternalProductionDependencies(
  installRoot: string,
  payloadRoot: string,
  initialTasks: readonly ExternalDependencyTask[],
): Promise<ReadonlySet<string>> {
  const queue = [...initialTasks];
  const copiedSources = new Set<string>();
  const copiedNames = new Set<string>();
  const installRealRoot = await realpath(installRoot);
  while (queue.length > 0) {
    const task = queue.shift()!;
    if (task.name.startsWith(INTERNAL_PREFIX)) continue;
    const source = await findInstalledPackage(installRoot, task.requester, task.name);
    if (!source) {
      if (task.optional) continue;
      throw new Error(`Production dependency was not installed from the clean lockfile: ${task.name}`);
    }
    const sourceInfo = await lstat(source);
    if (sourceInfo.isSymbolicLink() || !sourceInfo.isDirectory()) {
      throw new Error(`Production dependency is not a real directory: ${task.name}`);
    }
    const sourceReal = await realpath(source);
    if (sourceReal !== installRealRoot && !sourceReal.startsWith(`${installRealRoot}${sep}`)) {
      throw new Error(`Production dependency escapes the clean install tree: ${task.name}`);
    }
    if (copiedSources.has(sourceReal)) continue;
    const relativeSource = toPortablePath(relative(installRoot, source));
    if (!relativeSource.startsWith("node_modules/")) {
      throw new Error(`Production dependency was not hoisted into the clean runtime tree: ${task.name}`);
    }
    const json = await readJson<PackageJson>(join(source, "package.json"));
    if (json.name !== task.name || !json.version) {
      throw new Error(`Production dependency metadata is invalid: ${task.name}`);
    }
    if (!packageSupportsLinuxTarget(json)) {
      if (task.optional) continue;
      throw new Error(`Required production dependency does not support linux/x64/glibc: ${task.name}`);
    }
    await copyTreeFiltered(
      source,
      join(payloadRoot, ...relativeSource.split("/")),
      includeExternalPackageFile,
    );
    copiedSources.add(sourceReal);
    copiedNames.add(task.name);
    queue.push(...dependencyTasks(json, source));
  }
  return copiedNames;
}

async function stageRuntimePayload(
  workspaceRoot: string,
  installRoot: string,
  payloadRoot: string,
  packages: ReadonlyMap<string, WorkspacePackage>,
  rootJson: PackageJson,
  version: string,
): Promise<ReadonlySet<string>> {
  const internalQueue = [INTERNAL_ENTRY];
  const copiedInternal = new Set<string>();
  const externalTasks: ExternalDependencyTask[] = [];
  while (internalQueue.length > 0) {
    const name = internalQueue.shift()!;
    if (copiedInternal.has(name)) continue;
    const expectedDirectory = RUNTIME_WORKSPACES.get(name);
    const workspacePackage = packages.get(name);
    if (!expectedDirectory || !workspacePackage ||
      workspacePackage.relativeDirectory !== expectedDirectory) {
      throw new Error(`Unexpected internal Market runtime dependency: ${name}`);
    }
    if (workspacePackage.json.version !== version) {
      throw new Error(`Internal Market package version does not match release: ${name}`);
    }
    await copyBuiltPackage(workspacePackage, payloadRoot, name !== INTERNAL_ENTRY);
    copiedInternal.add(name);
    const requester = join(installRoot, ...workspacePackage.relativeDirectory.split("/"));
    for (const task of dependencyTasks(workspacePackage.json, requester)) {
      if (task.name.startsWith(INTERNAL_PREFIX)) {
        if (!RUNTIME_WORKSPACES.has(task.name)) {
          throw new Error(`Unreviewed internal Market runtime dependency: ${task.name}`);
        }
        internalQueue.push(task.name);
      } else {
        externalTasks.push(task);
      }
    }
  }
  if (copiedInternal.size !== RUNTIME_WORKSPACES.size) {
    throw new Error("Market runtime dependency graph is incomplete");
  }

  const web = packages.get("@open-chatgpt-skin/market-web");
  if (!web || web.relativeDirectory !== "apps/market-web" || web.json.version !== version) {
    throw new Error("Required Market web workspace is missing or has the wrong version");
  }
  const webDist = join(web.directory, "dist");
  const webInfo = await lstat(webDist).catch(() => undefined);
  if (!webInfo?.isDirectory() || webInfo.isSymbolicLink()) {
    throw new Error("Required Market web build is missing");
  }
  const webTarget = join(payloadRoot, "apps", "market-web");
  await copyRegularFile(join(web.directory, "package.json"), join(webTarget, "package.json"));
  await copyTreeFiltered(webDist, join(webTarget, "dist"), includeWebArtifact);

  const externalNames = await copyExternalProductionDependencies(
    installRoot,
    payloadRoot,
    externalTasks,
  );
  if (externalNames.has("sharp")) {
    for (const required of ["@img/sharp-linux-x64", "@img/sharp-libvips-linux-x64"]) {
      if (!externalNames.has(required)) {
        throw new Error(`Linux x64 glibc Sharp dependency is missing: ${required}`);
      }
    }
    for (const name of externalNames) {
      if (/^@img\/(?:sharp|sharp-libvips)-(?:win32|darwin|linuxmusl|linux-(?:arm|arm64|ppc64|riscv64|s390x))/.test(name)) {
        throw new Error(`Non-target Sharp dependency entered the Linux release: ${name}`);
      }
    }
  }

  const releasePackage = {
    name: "@open-chatgpt-skin/market-linux-release",
    version,
    private: true,
    type: "module",
    engines: rootJson.engines ?? { node: ">=22.18.0" },
  };
  await writeFile(
    join(payloadRoot, "package.json"),
    `${JSON.stringify(releasePackage, null, 2)}\n`,
    "utf8",
  );
  return externalNames;
}

async function stageStaticPayload(workspaceRoot: string, payloadRoot: string): Promise<void> {
  for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
    await copyRegularFile(join(workspaceRoot, file), join(payloadRoot, file));
  }
  await copyRegularFile(
    join(workspaceRoot, "config", "commercial-assets.json"),
    join(payloadRoot, "config", "commercial-assets.json"),
  );
  const deployRoot = join(workspaceRoot, "deploy");
  const deployInfo = await lstat(deployRoot).catch(() => undefined);
  if (!deployInfo?.isDirectory() || deployInfo.isSymbolicLink()) {
    throw new Error("Market deploy templates are missing");
  }
  await copyTreeFiltered(deployRoot, join(payloadRoot, "deploy"), includeStagingDeployFile);

  const operationScripts = join(workspaceRoot, "scripts", "market-linux");
  const scriptsInfo = await lstat(operationScripts).catch(() => undefined);
  if (!scriptsInfo?.isDirectory() || scriptsInfo.isSymbolicLink()) {
    throw new Error("Market Linux operation scripts are missing");
  }
  await copyTreeFiltered(
    operationScripts,
    join(payloadRoot, "scripts", "market-linux"),
    includeLinuxOperationScript,
  );
  const verifier = join(payloadRoot, "scripts", "market-linux", "verify-release.mjs");
  if (!await pathExists(verifier)) throw new Error("Linux release verifier is missing from payload");
  if (process.platform !== "win32") await chmod(verifier, 0o755);
}

async function normalizePayloadTimes(root: string, timestamp: string): Promise<void> {
  const time = new Date(timestamp);
  const directories: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    directories.push(directory);
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
    for (const entry of entries) {
      const path = join(directory, entry.name);
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw new Error("Release payload contains a symbolic link");
      if (info.isDirectory()) await visit(path);
      else if (info.isFile()) {
        if (info.nlink !== 1) throw new Error("Release payload contains a hard-linked file");
        await utimes(path, time, time);
      }
      else throw new Error("Release payload contains a non-regular file");
    }
  };
  await visit(root);
  for (const directory of directories.reverse()) await utimes(directory, time, time);
}

function requiredPayloadFiles(files: readonly MarketLinuxReleaseFile[]): void {
  const paths = new Set(files.map((file) => file.path));
  for (const required of [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "apps/market-api/dist/cli.js",
    "apps/market-api/dist/index.js",
    "apps/market-web/dist/index.html",
    "config/commercial-assets.json",
    "deploy/scripts/backup-staging.sh",
    "deploy/scripts/install-node-runtime.sh",
    "deploy/scripts/install-release.sh",
    "deploy/scripts/install-staging-config.sh",
    "deploy/scripts/linux-ops-helper.mjs",
    "deploy/scripts/provision-staging.sh",
    "deploy/scripts/restore-staging.sh",
    "deploy/scripts/switch-release.sh",
    "deploy/scripts/verify-linux.sh",
    "deploy/env/market.staging.example",
    "deploy/logrotate/jinmoskin-market-staging",
    "deploy/nginx/jinmoskin-market-staging.conf.example",
    "deploy/systemd/jinmoskin-market-staging.service.example",
    "node_modules/@open-chatgpt-skin/market-core/dist/index.js",
    "node_modules/@open-chatgpt-skin/theme-core/dist/index.js",
    "node_modules/@open-chatgpt-skin/theme-schema/dist/index.js",
    "package.json",
    "packages/market-core/dist/index.js",
    "packages/market-core/dist/migrate-cli.js",
    "packages/theme-core/dist/index.js",
    "packages/theme-schema/dist/index.js",
    "scripts/market-linux/verify-release.mjs",
  ]) {
    if (!paths.has(required)) throw new Error(`Linux Market payload is missing: ${required}`);
  }
  if (![...paths].some((path) => path.startsWith("packages/market-core/dist/migrations/") &&
    path.endsWith(".js"))) {
    throw new Error("Linux Market payload contains no compiled SQLite migrations");
  }
  if (![...paths].some((path) => path.startsWith("node_modules/") &&
    !path.startsWith("node_modules/@open-chatgpt-skin/"))) {
    throw new Error("Linux Market payload contains no external production dependencies");
  }
}

function tarDirectories(files: readonly MarketLinuxReleaseFile[]): ReadonlySet<string> {
  const directories = new Set<string>([PAYLOAD_DIRECTORY]);
  for (const file of files) {
    const segments = file.path.split("/");
    for (let length = 1; length < segments.length; length += 1) {
      directories.add(`${PAYLOAD_DIRECTORY}/${segments.slice(0, length).join("/")}`);
    }
  }
  return directories;
}

export function assertSafeTarEntries(
  listing: string,
  files: readonly MarketLinuxReleaseFile[],
): void {
  const expectedFiles = new Set(files.map((file) => `${PAYLOAD_DIRECTORY}/${file.path}`));
  const expectedDirectories = tarDirectories(files);
  const foundFiles = new Set<string>();
  const seen = new Set<string>();
  for (const raw of listing.split(/\r?\n/)) {
    if (!raw) continue;
    const entry = raw.endsWith("/") ? raw.slice(0, -1) : raw;
    if (!entry || entry.includes("\\") || entry.includes("\0") || /[\r\n]/.test(entry) ||
      posix.isAbsolute(entry) || win32.isAbsolute(entry) ||
      entry.split("/").some((part) => !part || part === "." || part === "..") ||
      (entry !== PAYLOAD_DIRECTORY && !entry.startsWith(`${PAYLOAD_DIRECTORY}/`))) {
      throw new Error(`Linux Market tar contains an unsafe entry: ${raw}`);
    }
    if (seen.has(entry)) throw new Error(`Linux Market tar contains a duplicate entry: ${entry}`);
    seen.add(entry);
    if (expectedFiles.has(entry)) foundFiles.add(entry);
    else if (!expectedDirectories.has(entry)) {
      throw new Error(`Linux Market tar contains an unexpected entry: ${entry}`);
    }
  }
  if (foundFiles.size !== expectedFiles.size) {
    throw new Error("Linux Market tar file list does not match the payload manifest");
  }
}

async function publishFiles(
  outputDirectory: string,
  files: readonly { readonly source: string; readonly name: string }[],
  verifyPublished: () => Promise<void>,
): Promise<void> {
  await assertRealDirectoryChain(outputDirectory, "Linux Market release output");
  await mkdir(outputDirectory, { recursive: true });
  await assertRealDirectoryChain(outputDirectory, "Linux Market release output");
  const outputInfo = await lstat(outputDirectory);
  if (outputInfo.isSymbolicLink() || !outputInfo.isDirectory()) {
    throw new Error("Linux Market release output must be a real directory");
  }
  const remnants = (await readdir(outputDirectory, { withFileTypes: true }))
    .filter((entry) => entry.name.startsWith(`.${PRODUCT}-linux-`) &&
      /\.(?:new|old)$/.test(entry.name));
  if (remnants.length > 0) {
    throw new Error("Linux Market release output contains an unresolved publish transaction");
  }
  const transaction = randomUUID();
  const staged: string[] = [];
  const backups: { readonly final: string; readonly backup: string }[] = [];
  const published: string[] = [];
  let committed = false;
  try {
    for (const file of files) {
      const temporary = join(outputDirectory, `.${file.name}.${transaction}.new`);
      await copyRegularFile(file.source, temporary);
      staged.push(temporary);
    }
    for (const file of files) {
      const final = join(outputDirectory, file.name);
      const info = await lstatIfExists(final);
      if (info === undefined) continue;
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error(`Refusing to replace a non-regular release output: ${file.name}`);
      }
      const backup = join(outputDirectory, `.${file.name}.${transaction}.old`);
      await rename(final, backup);
      backups.push({ final, backup });
    }
    for (let index = 0; index < files.length; index += 1) {
      const final = join(outputDirectory, files[index]!.name);
      await rename(staged[index]!, final);
      published.push(final);
    }
    await verifyPublished();
    committed = true;
    for (const backup of backups) await rm(backup.backup, { force: true });
  } catch (error) {
    if (!committed) {
      const rollbackErrors: unknown[] = [];
      for (const final of published.reverse()) {
        await rm(final, { force: true }).catch((rollbackError: unknown) => {
          rollbackErrors.push(rollbackError);
        });
      }
      for (const backup of backups.reverse()) {
        await rename(backup.backup, backup.final).catch((rollbackError: unknown) => {
          rollbackErrors.push(rollbackError);
        });
      }
      if (rollbackErrors.length > 0) {
        throw new AggregateError(
          [error, ...rollbackErrors],
          "Linux Market release publication failed and requires manual transaction recovery",
        );
      }
    }
    throw error;
  } finally {
    for (const path of staged) await rm(path, { force: true }).catch(() => undefined);
  }
}

async function gitCommit(workspaceRoot: string): Promise<string> {
  const result = await runCommand("git", ["rev-parse", "--verify", "HEAD"], {
    cwd: workspaceRoot,
  });
  const commit = result.stdout.trim().toLowerCase();
  assertCommit(commit);
  return commit;
}

async function assertCleanGitSnapshot(workspaceRoot: string, expectedCommit: string): Promise<void> {
  const currentCommit = await gitCommit(workspaceRoot);
  if (currentCommit !== expectedCommit) {
    throw new Error("Git HEAD changed during the Linux Market release build");
  }
  const status = await runCommand(
    "git",
    ["status", "--porcelain=v1", "--untracked-files=all"],
    { cwd: workspaceRoot },
  );
  if (status.stdout.length !== 0) {
    throw new Error("Linux Market release requires a clean Git worktree");
  }
}

async function loadVerifier(path: string): Promise<VerifierModule> {
  await assertRegularSource(path, "Linux release verifier");
  const verifier = await import(pathToFileURL(path).href) as VerifierModule;
  const limits = verifier.RELEASE_LIMITS;
  if (!limits || Object.keys(MARKET_LINUX_RELEASE_LIMITS).some((key) =>
    limits[key as keyof typeof limits] !==
      MARKET_LINUX_RELEASE_LIMITS[key as keyof typeof MARKET_LINUX_RELEASE_LIMITS])) {
    throw new Error("Linux release verifier limits do not match the builder");
  }
  return verifier;
}

export async function buildMarketLinuxRelease(
  options: BuildMarketLinuxReleaseOptions = {},
): Promise<BuildMarketLinuxReleaseResult> {
  if (options.testOnlyPrepareRuntimeBuild !== undefined && process.env.NODE_ENV !== "test") {
    throw new Error("The runtime-build test seam is unavailable outside the test environment");
  }
  const workspaceRoot = await validatedWorkspaceRoot(options.workspaceRoot ?? ".");
  const rootJson = await readJson<PackageJson>(join(workspaceRoot, "package.json"));
  assertVersion(rootJson.version);
  const version = rootJson.version;
  const artifactName = `${PRODUCT}-linux-${version}.tar.gz`;
  const checksumName = `${PRODUCT}-linux-${version}.sha256`;
  const manifestName = `${PRODUCT}-linux-${version}.manifest.json`;
  const defaultOutputDirectory = join(workspaceRoot, "dist", "releases");
  const outputDirectory = resolve(options.outputDirectory ?? defaultOutputDirectory);
  if (isPathWithin(workspaceRoot, outputDirectory) &&
    pathKey(outputDirectory) !== pathKey(defaultOutputDirectory)) {
    throw new Error("A custom Linux Market release output must be outside the workspace");
  }
  await assertRealDirectoryChain(outputDirectory, "Linux Market release output");
  for (const relativeDirectory of RUNTIME_BUILD_DIRECTORIES) {
    const runtimeOutput = join(workspaceRoot, ...relativeDirectory.split("/"));
    if (isPathWithin(runtimeOutput, outputDirectory)) {
      throw new Error("Linux Market release output may not be inside a runtime build directory");
    }
  }
  const commit = await gitCommit(workspaceRoot);
  if (options.buildCommit !== undefined) {
    assertCommit(options.buildCommit);
    if (options.buildCommit.toLowerCase() !== commit) {
      throw new Error("Requested Linux Market release commit does not match Git HEAD");
    }
  }
  const createdAt = normalizeBuildTime(options.buildTime);
  const verifierPath = resolve(options.verifierPath ?? fileURLToPath(
    new URL("./verify-release.mjs", import.meta.url),
  ));

  await assertCleanGitSnapshot(workspaceRoot, commit);
  await (options.runCommercialGate ?? defaultCommercialGate)(workspaceRoot);
  await assertCleanGitSnapshot(workspaceRoot, commit);
  await clearRuntimeBuildOutputs(workspaceRoot);
  await (options.testOnlyPrepareRuntimeBuild ?? defaultPrepareRuntimeBuild)(workspaceRoot);
  await assertCleanGitSnapshot(workspaceRoot, commit);
  const packages = await workspacePackages(workspaceRoot);
  const temporaryRoot = await mkdtemp(join(tmpdir(), "jinmoskin-market-linux-release-"));
  const installRoot = join(temporaryRoot, "install");
  const stageParent = join(temporaryRoot, "stage");
  const payloadRoot = join(stageParent, PAYLOAD_DIRECTORY);
  const temporaryArtifacts = join(temporaryRoot, "artifacts");
  await mkdir(installRoot);
  await mkdir(payloadRoot, { recursive: true });
  await mkdir(temporaryArtifacts);

  try {
    await prepareCleanInstallTree(workspaceRoot, installRoot, packages);
    await (options.installProductionDependencies ?? defaultInstallProductionDependencies)({
      installRoot,
      workspaceRoot,
    });
    await stageRuntimePayload(
      workspaceRoot,
      installRoot,
      payloadRoot,
      packages,
      rootJson,
      version,
    );
    await stageStaticPayload(workspaceRoot, payloadRoot);
    await normalizePayloadTimes(payloadRoot, createdAt);
    await assertCleanGitSnapshot(workspaceRoot, commit);

    const verifier = await loadVerifier(verifierPath);
    const files = await verifier.collectPayloadFiles(payloadRoot);
    requiredPayloadFiles(files);

    const temporaryArtifact = join(temporaryArtifacts, artifactName);
    const cleanTarEnvironment = tarEnvironment();
    await runCommand(
      "tar",
      ["-czf", temporaryArtifact, "-C", stageParent, PAYLOAD_DIRECTORY],
      { env: cleanTarEnvironment },
    );
    const listing = await runCommand("tar", ["-tzf", temporaryArtifact], {
      env: cleanTarEnvironment,
    });
    assertSafeTarEntries(listing.stdout, files);
    const artifactInfo = await stat(temporaryArtifact);
    if (!artifactInfo.isFile() || artifactInfo.size < 1 ||
      artifactInfo.size > MARKET_LINUX_RELEASE_LIMITS.artifactBytes) {
      throw new Error("Linux Market artifact was not created as a bounded regular file");
    }
    const artifactSha256 = await hashFile(temporaryArtifact);
    const manifest: MarketLinuxReleaseManifest = {
      schemaVersion: 1,
      product: PRODUCT,
      version,
      target: { platform: "linux", arch: "x64", libc: "glibc" },
      build: {
        commit,
        nodeVersion: process.versions.node,
        createdAt,
      },
      artifact: {
        name: artifactName,
        bytes: artifactInfo.size,
        sha256: artifactSha256,
      },
      payload: {
        root: PAYLOAD_DIRECTORY,
        files,
      },
    };
    const temporaryManifest = join(temporaryArtifacts, manifestName);
    const temporaryChecksum = join(temporaryArtifacts, checksumName);
    const serializedManifest = `${JSON.stringify(manifest, null, 2)}\n`;
    if (Buffer.byteLength(serializedManifest, "utf8") >
      MARKET_LINUX_RELEASE_LIMITS.manifestBytes) {
      throw new Error("Linux Market release manifest exceeds the size limit");
    }
    await writeFile(temporaryManifest, serializedManifest, "utf8");
    await writeFile(temporaryChecksum, `${artifactSha256}  ${artifactName}\n`, "utf8");
    await verifier.verifyRelease({
      manifestPath: temporaryManifest,
      payloadRoot,
      artifactPath: temporaryArtifact,
    });

    await assertCleanGitSnapshot(workspaceRoot, commit);
    await assertRealDirectoryChain(outputDirectory, "Linux Market release output");
    const finalArtifact = join(outputDirectory, artifactName);
    const finalChecksum = join(outputDirectory, checksumName);
    const finalManifest = join(outputDirectory, manifestName);
    await publishFiles(outputDirectory, [
      { source: temporaryArtifact, name: artifactName },
      { source: temporaryChecksum, name: checksumName },
      { source: temporaryManifest, name: manifestName },
    ], async () => {
      await assertRegularSource(finalArtifact, "Published Linux release artifact");
      await assertRegularSource(finalChecksum, "Published Linux release checksum");
      await assertRegularSource(finalManifest, "Published Linux release manifest");
      const publishedChecksum = await readFile(finalChecksum, "utf8");
      if (publishedChecksum !== `${artifactSha256}  ${artifactName}\n`) {
        throw new Error("Published Linux release checksum is not exact");
      }
      const publishedManifest = await verifier.verifyRelease({
        manifestPath: finalManifest,
        payloadRoot,
        artifactPath: finalArtifact,
      });
      if (publishedManifest.build.commit !== commit ||
        publishedManifest.artifact.sha256 !== artifactSha256 ||
        publishedManifest.artifact.bytes !== artifactInfo.size) {
        throw new Error("Published Linux release metadata changed during publication");
      }
    });
    return {
      artifactPath: finalArtifact,
      checksumPath: finalChecksum,
      manifestPath: finalManifest,
      manifest,
    };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

function cliOption(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`);
  return value;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const allowed = new Set(["--build-time", "--commit", "--output", "--workspace"]);
  for (let index = 0; index < args.length; index += 2) {
    if (!allowed.has(args[index]!) || args[index + 1] === undefined) {
      throw new Error("Usage: release.ts [--workspace <dir>] [--output <dir>] [--commit <sha>] [--build-time <iso>]");
    }
  }
  const workspaceRoot = cliOption(args, "--workspace");
  const outputDirectory = cliOption(args, "--output");
  const buildCommit = cliOption(args, "--commit");
  const buildTime = cliOption(args, "--build-time");
  const result = await buildMarketLinuxRelease({
    ...(workspaceRoot ? { workspaceRoot } : {}),
    ...(outputDirectory ? { outputDirectory } : {}),
    ...(buildCommit ? { buildCommit } : {}),
    ...(buildTime ? { buildTime } : {}),
  });
  process.stdout.write(`${JSON.stringify({
    artifact: basename(result.artifactPath),
    bytes: result.manifest.artifact.bytes,
    manifest: basename(result.manifestPath),
    sha256: result.manifest.artifact.sha256,
  })}\n`);
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Linux Market release failed"}\n`);
    process.exitCode = 1;
  });
}
