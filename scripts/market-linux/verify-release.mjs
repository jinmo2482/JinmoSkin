#!/usr/bin/env node

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  lstat,
  readFile,
  readdir,
} from "node:fs/promises";
import { basename, posix, resolve, win32 } from "node:path";
import { pathToFileURL } from "node:url";

const PRODUCT = "jinmoskin-market";
const PAYLOAD_ROOT = "jinmoskin-market";
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const VERSION_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NODE_VERSION_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
export const RELEASE_LIMITS = Object.freeze({
  artifactBytes: 256 * 1024 * 1024,
  manifestBytes: 16 * 1024 * 1024,
  payloadFiles: 20_000,
  payloadFileBytes: 128 * 1024 * 1024,
  payloadTotalBytes: 512 * 1024 * 1024,
});
const CREDENTIAL_SCAN_OVERLAP = 4096;
const PRIVATE_KEY_PATTERN = new RegExp([
  `-----BEGIN (?:[A-Z0-9]+ )?${["PRIVATE", "KEY"].join(" ")}-----`,
  `-----BEGIN ${["PGP", "PRIVATE", "KEY", "BLOCK"].join(" ")}-----`,
  ["PuTTY", "User", "Key", "File"].join("-") + "-\\d+:",
].join("|"), "i");
const DEV_ONLY_SEGMENTS = new Set([
  ".git",
  ".github",
  ".idea",
  ".ssh",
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
const ROOT_DIRECTORIES = new Set([
  "apps",
  "config",
  "deploy",
  "node_modules",
  "packages",
  "scripts",
]);
const ROOT_FILES = new Set([
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "package.json",
]);
const ALLOWED_APPS = new Set(["market-api", "market-web"]);
const ALLOWED_PACKAGES = new Set([
  "market-core",
  "theme-core",
  "theme-schema",
]);
const ALLOWED_DEPLOY_FILES = new Set([
  "deploy/env/market.staging.example",
  "deploy/logrotate/jinmoskin-market-staging",
  "deploy/nginx/jinmoskin-market-staging.conf.example",
  "deploy/scripts/backup-staging.sh",
  "deploy/scripts/install-node-runtime.sh",
  "deploy/scripts/install-release.sh",
  "deploy/scripts/install-staging-config.sh",
  "deploy/scripts/linux-ops-helper.mjs",
  "deploy/scripts/provision-staging.sh",
  "deploy/scripts/restore-staging.sh",
  "deploy/scripts/switch-release.sh",
  "deploy/scripts/verify-linux.sh",
  "deploy/systemd/jinmoskin-market-staging.service.example",
]);
const ALLOWED_OPERATION_FILES = new Set([
  "scripts/market-linux/verify-release.mjs",
]);

function fail(message) {
  throw new Error(message);
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value, expected, label) {
  if (!isRecord(value)) fail(`${label} must be an object`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail(`${label} has unexpected fields`);
  }
}

function safeInteger(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    fail(`${label} must be a safe integer greater than or equal to ${minimum}`);
  }
}

export function assertSafeRelativePath(path, label = "payload path") {
  if (typeof path !== "string" || !path || path.includes("\0") || /[\r\n]/.test(path) ||
    path.includes("\\") || posix.isAbsolute(path) || win32.isAbsolute(path)) {
    fail(`${label} is not a safe relative path`);
  }
  const segments = path.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    fail(`${label} is not a safe relative path`);
  }
  return segments;
}

function assertNoForbiddenName(path, segments) {
  const lowerSegments = segments.map((segment) => segment.toLowerCase());
  if (lowerSegments.some((segment) => DEV_ONLY_SEGMENTS.has(segment))) {
    fail(`payload contains a development or runtime-state path: ${path}`);
  }
  for (const segment of segments) {
    if (segment.startsWith(".") || segment.toLowerCase().startsWith(".env")) {
      fail(`payload contains a hidden or environment file: ${path}`);
    }
  }
  const fileName = lowerSegments.at(-1) ?? "";
  if (/\.(?:map|ts|tsx|mts|cts|log|tmp|sqlite|sqlite3|sqlite-(?:shm|wal|journal))$/.test(fileName) ||
    /^(?:authorized_keys|known_hosts|id_(?:rsa|dsa|ecdsa|ed25519))$/.test(fileName) ||
    /\.(?:key|pem|p12|pfx)$/.test(fileName) ||
    /(?:^|[._-])(?:admin[-_]?password|credential|private[-_]?key|session[-_]?secret)(?:[._-]|$)/.test(fileName)) {
    fail(`payload contains a forbidden file: ${path}`);
  }
  if (segments[0] !== "node_modules" &&
    /(?:^|[._-])(?:admin[-_]?passwords?|api[-_]?keys?|access[-_]?tokens?|client[-_]?secrets?|credentials?|private[-_]?keys?|session[-_]?secrets?)(?:[._-]|$)/.test(fileName)) {
    fail(`payload contains a credential-like first-party file: ${path}`);
  }
  if (segments[0] === "node_modules" &&
    segments.some((segment) => /^(?:sharp|sharp-libvips)-(?:win32|darwin|linuxmusl|linux-(?:arm|arm64|ppc64|riscv64|s390x))/.test(segment))) {
    fail(`payload contains a non-target native dependency: ${path}`);
  }
}

function assertAllowedLayout(path, segments) {
  const top = segments[0];
  if (segments.length === 1) {
    if (!ROOT_FILES.has(top)) fail(`payload contains an unexpected root file: ${path}`);
    return;
  }
  if (!ROOT_DIRECTORIES.has(top)) fail(`payload contains an unexpected root directory: ${path}`);
  if (top === "apps") {
    if (!ALLOWED_APPS.has(segments[1])) fail(`payload contains an unexpected app: ${path}`);
    if (segments.length < 3 || (segments[2] !== "dist" && segments[2] !== "package.json")) {
      fail(`payload app path is not a built artifact: ${path}`);
    }
  }
  if (top === "packages") {
    if (!ALLOWED_PACKAGES.has(segments[1])) fail(`payload contains an unexpected package: ${path}`);
    if (segments.length < 3 || (segments[2] !== "dist" && segments[2] !== "package.json")) {
      fail(`payload package path is not a built artifact: ${path}`);
    }
  }
  if (top === "config" && path !== "config/commercial-assets.json") {
    fail(`payload contains an unexpected configuration file: ${path}`);
  }
  if (top === "deploy" && !ALLOWED_DEPLOY_FILES.has(path)) {
    fail(`payload contains an unreviewed deployment file: ${path}`);
  }
  if (top === "scripts" && !ALLOWED_OPERATION_FILES.has(path)) {
    fail(`payload contains an unreviewed operation file: ${path}`);
  }
}

function isAllowedDirectory(path, files) {
  return [...files].some((file) => file.startsWith(`${path}/`));
}

function assertAllowedDirectoryLayout(path, segments) {
  const top = segments[0];
  if (!ROOT_DIRECTORIES.has(top)) fail(`payload contains an unexpected root directory: ${path}`);
  if (top === "apps") {
    if (segments.length === 1) return;
    if (!ALLOWED_APPS.has(segments[1])) fail(`payload contains an unexpected app directory: ${path}`);
    if (segments.length >= 3 && segments[2] !== "dist") {
      fail(`payload app directory is not a built artifact: ${path}`);
    }
  }
  if (top === "packages") {
    if (segments.length === 1) return;
    if (!ALLOWED_PACKAGES.has(segments[1])) {
      fail(`payload contains an unexpected package directory: ${path}`);
    }
    if (segments.length >= 3 && segments[2] !== "dist") {
      fail(`payload package directory is not a built artifact: ${path}`);
    }
  }
  if (top === "config" && segments.length > 1) {
    fail(`payload contains an unexpected configuration directory: ${path}`);
  }
  if (top === "deploy" && !isAllowedDirectory(path, ALLOWED_DEPLOY_FILES)) {
    fail(`payload contains an unreviewed deployment directory: ${path}`);
  }
  if (top === "scripts" && !isAllowedDirectory(path, ALLOWED_OPERATION_FILES)) {
    fail(`payload contains an unreviewed operation directory: ${path}`);
  }
}

export function assertAllowedPayloadPath(path) {
  const segments = assertSafeRelativePath(path);
  assertNoForbiddenName(path, segments);
  assertAllowedLayout(path, segments);
}

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function placeholderCredential(value) {
  const unquoted = value.trim().replace(/^(['"])(.*)\1$/, "$2");
  return unquoted.length === 0 ||
    /^(?:REPLACE_ME|REPLACE_WITH_STAGING_SCRYPT_HASH|@[^@]+@|\$\{[^}]+\})$/.test(unquoted);
}

async function assertNoCredentialMaterial(path, relativePath, firstParty) {
  let overlap = "";
  for await (const chunk of createReadStream(path, { highWaterMark: 64 * 1024 })) {
    const text = overlap + chunk.toString("latin1");
    if (PRIVATE_KEY_PATTERN.test(text)) {
      fail(`payload contains private-key material: ${relativePath}`);
    }
    if (firstParty &&
      /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b|\bxox[baprs]-[A-Za-z0-9-]{20,}\b/.test(text)) {
      fail(`payload contains credential-like token material: ${relativePath}`);
    }
    if (firstParty) {
      for (const match of text.matchAll(
        /^(?:export[ \t]+)?(JINMOSKIN_ADMIN_PASSWORD_HASH|JINMOSKIN_SESSION_SECRET)[ \t]*=[ \t]*([^\r\n]*)$/gm,
      )) {
        const name = match[1];
        const value = match[2] ?? "";
        if (placeholderCredential(value)) continue;
        const normalized = value.trim().replace(/^(['"])(.*)\1$/, "$2");
        if ((name === "JINMOSKIN_ADMIN_PASSWORD_HASH" && /^scrypt\$v=1\$/.test(normalized)) ||
          (name === "JINMOSKIN_SESSION_SECRET" && Buffer.byteLength(normalized, "latin1") >= 32)) {
          fail(`payload contains a populated credential assignment: ${relativePath}`);
        }
      }
    }
    overlap = text.slice(-CREDENTIAL_SCAN_OVERLAP);
  }
}

async function walkPayload(root, state, current = root) {
  const entries = await readdir(current, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
  const output = [];
  for (const entry of entries) {
    const absolutePath = resolve(current, entry.name);
    const relativePath = absolutePath.slice(root.length + 1).replaceAll("\\", "/");
    assertSafeRelativePath(relativePath);
    const info = await lstat(absolutePath);
    if (info.isSymbolicLink()) fail(`payload contains a symbolic link: ${relativePath}`);
    if (info.isDirectory()) {
      const segments = assertSafeRelativePath(relativePath);
      assertNoForbiddenName(relativePath, segments);
      assertAllowedDirectoryLayout(relativePath, segments);
      output.push(...await walkPayload(root, state, absolutePath));
      continue;
    }
    if (!info.isFile()) fail(`payload contains a non-regular file: ${relativePath}`);
    if (info.nlink !== 1) fail(`payload contains a hard-linked file: ${relativePath}`);
    assertAllowedPayloadPath(relativePath);
    if (info.size > RELEASE_LIMITS.payloadFileBytes) {
      fail(`payload file exceeds the release size limit: ${relativePath}`);
    }
    state.files += 1;
    state.bytes += info.size;
    if (state.files > RELEASE_LIMITS.payloadFiles ||
      state.bytes > RELEASE_LIMITS.payloadTotalBytes) {
      fail("payload exceeds the release file-count or total-size limit");
    }
    await assertNoCredentialMaterial(
      absolutePath,
      relativePath,
      relativePath.split("/")[0] !== "node_modules",
    );
    output.push({
      path: relativePath,
      bytes: info.size,
      sha256: await sha256File(absolutePath),
    });
  }
  return output;
}

export async function collectPayloadFiles(payloadRootInput) {
  const payloadRoot = resolve(payloadRootInput);
  const rootInfo = await lstat(payloadRoot);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    fail("payload root must be a real directory");
  }
  const files = await walkPayload(payloadRoot, { files: 0, bytes: 0 });
  files.sort((left, right) => left.path.localeCompare(right.path, "en"));
  if (files.length === 0) fail("payload is empty");
  return files;
}

function validateManifestShape(manifest) {
  exactKeys(manifest, [
    "artifact",
    "build",
    "payload",
    "product",
    "schemaVersion",
    "target",
    "version",
  ], "release manifest");
  if (manifest.schemaVersion !== 1 || manifest.product !== PRODUCT) {
    fail("release manifest identity is invalid");
  }
  if (typeof manifest.version !== "string" || !VERSION_PATTERN.test(manifest.version) ||
    manifest.version.length > 64) {
    fail("release manifest version is invalid");
  }

  exactKeys(manifest.target, ["arch", "libc", "platform"], "release target");
  if (manifest.target.platform !== "linux" || manifest.target.arch !== "x64" ||
    manifest.target.libc !== "glibc") {
    fail("release target must be linux/x64/glibc");
  }

  exactKeys(manifest.build, ["commit", "createdAt", "nodeVersion"], "release build");
  if (typeof manifest.build.commit !== "string" || !COMMIT_PATTERN.test(manifest.build.commit)) {
    fail("release build commit is invalid");
  }
  if (typeof manifest.build.nodeVersion !== "string" ||
    !NODE_VERSION_PATTERN.test(manifest.build.nodeVersion)) {
    fail("release build Node version is invalid");
  }
  if (typeof manifest.build.createdAt !== "string") fail("release build time is invalid");
  const createdAt = new Date(manifest.build.createdAt);
  if (!Number.isFinite(createdAt.getTime()) || createdAt.toISOString() !== manifest.build.createdAt) {
    fail("release build time is invalid");
  }

  exactKeys(manifest.artifact, ["bytes", "name", "sha256"], "release artifact");
  const expectedName = `${PRODUCT}-linux-${manifest.version}.tar.gz`;
  if (manifest.artifact.name !== expectedName) fail("release artifact name is invalid");
  safeInteger(manifest.artifact.bytes, "release artifact bytes", 1);
  if (manifest.artifact.bytes > RELEASE_LIMITS.artifactBytes) {
    fail("release artifact exceeds the size limit");
  }
  if (typeof manifest.artifact.sha256 !== "string" ||
    !SHA256_PATTERN.test(manifest.artifact.sha256)) {
    fail("release artifact SHA-256 is invalid");
  }

  exactKeys(manifest.payload, ["files", "root"], "release payload");
  if (manifest.payload.root !== PAYLOAD_ROOT || !Array.isArray(manifest.payload.files) ||
    manifest.payload.files.length === 0 ||
    manifest.payload.files.length > RELEASE_LIMITS.payloadFiles) {
    fail("release payload metadata is invalid");
  }
  const seen = new Set();
  let previous = "";
  let totalBytes = 0;
  for (const [index, file] of manifest.payload.files.entries()) {
    exactKeys(file, ["bytes", "path", "sha256"], `release payload file ${index}`);
    if (typeof file.path !== "string") fail(`release payload file ${index} path is invalid`);
    assertAllowedPayloadPath(file.path);
    if (seen.has(file.path) || (previous && previous.localeCompare(file.path, "en") >= 0)) {
      fail("release payload file list must be unique and sorted");
    }
    seen.add(file.path);
    previous = file.path;
    safeInteger(file.bytes, `release payload file ${file.path} bytes`);
    if (file.bytes > RELEASE_LIMITS.payloadFileBytes) {
      fail(`release payload file ${file.path} exceeds the size limit`);
    }
    totalBytes += file.bytes;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > RELEASE_LIMITS.payloadTotalBytes) {
      fail("release payload exceeds the total-size limit");
    }
    if (typeof file.sha256 !== "string" || !SHA256_PATTERN.test(file.sha256)) {
      fail(`release payload file ${file.path} SHA-256 is invalid`);
    }
  }
  return manifest;
}

export async function readReleaseManifest(manifestPathInput) {
  const manifestPath = resolve(manifestPathInput);
  const info = await lstat(manifestPath);
  if (info.isSymbolicLink() || !info.isFile() || info.size < 1 ||
    info.size > RELEASE_LIMITS.manifestBytes) {
    fail("release manifest must be a bounded regular file");
  }
  let parsed;
  try {
    parsed = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    fail("release manifest is not valid JSON");
  }
  return validateManifestShape(parsed);
}

async function verifyArtifactFile(manifest, artifactPath) {
  const resolvedArtifact = resolve(artifactPath);
  const info = await lstat(resolvedArtifact);
  if (info.isSymbolicLink() || !info.isFile() || info.size < 1 ||
    info.size > RELEASE_LIMITS.artifactBytes) {
    fail("release artifact must be a bounded regular file");
  }
  if (basename(resolvedArtifact) !== manifest.artifact.name ||
    info.size !== manifest.artifact.bytes ||
    await sha256File(resolvedArtifact) !== manifest.artifact.sha256) {
    fail("release artifact does not match the release manifest");
  }
}

export async function verifyArtifact({ manifestPath, artifactPath }) {
  const manifest = await readReleaseManifest(manifestPath);
  await verifyArtifactFile(manifest, artifactPath);
  return manifest;
}

export async function verifyRelease({ manifestPath, payloadRoot, artifactPath }) {
  const manifest = await readReleaseManifest(manifestPath);
  const actualFiles = await collectPayloadFiles(payloadRoot);
  if (actualFiles.length !== manifest.payload.files.length) {
    fail("payload file list does not exactly match the release manifest");
  }
  for (let index = 0; index < actualFiles.length; index += 1) {
    const actual = actualFiles[index];
    const expected = manifest.payload.files[index];
    if (actual.path !== expected.path || actual.bytes !== expected.bytes ||
      actual.sha256 !== expected.sha256) {
      fail(`payload file does not match the release manifest: ${actual.path}`);
    }
  }

  if (artifactPath !== undefined) {
    await verifyArtifactFile(manifest, artifactPath);
  }
  return manifest;
}

function option(args, name, required = true) {
  const index = args.indexOf(name);
  if (index < 0) {
    if (required) fail(`missing required option: ${name}`);
    return undefined;
  }
  const value = args[index + 1];
  if (!value || value.startsWith("--")) fail(`missing value for option: ${name}`);
  return value;
}

async function main() {
  const args = process.argv.slice(2);
  const artifactOnly = args.includes("--artifact-only");
  if (args.filter((arg) => arg === "--artifact-only").length > 1) {
    fail("artifact-only mode may be specified only once");
  }
  const valueArgs = args.filter((arg) => arg !== "--artifact-only");
  const allowed = new Set(["--artifact", "--manifest", "--payload"]);
  const seen = new Set();
  for (let index = 0; index < valueArgs.length; index += 2) {
    if (!allowed.has(valueArgs[index]) || valueArgs[index + 1] === undefined ||
      seen.has(valueArgs[index])) {
      fail("usage: verify-release.mjs --manifest <file> [--payload <directory>] --artifact <file> [--artifact-only]");
    }
    seen.add(valueArgs[index]);
  }
  if (artifactOnly) {
    if (seen.has("--payload")) fail("artifact-only mode does not accept a payload");
    const manifest = await verifyArtifact({
      manifestPath: option(valueArgs, "--manifest"),
      artifactPath: option(valueArgs, "--artifact"),
    });
    process.stdout.write(`${JSON.stringify({ artifact: manifest.artifact.name, status: "verified" })}\n`);
    return;
  }
  const manifest = await verifyRelease({
    manifestPath: option(valueArgs, "--manifest"),
    payloadRoot: option(valueArgs, "--payload"),
    artifactPath: option(valueArgs, "--artifact", false),
  });
  process.stdout.write(`${JSON.stringify({
    artifact: manifest.artifact.name,
    files: manifest.payload.files.length,
    status: "verified",
  })}\n`);
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (entry === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "release verification failed"}\n`);
    process.exitCode = 1;
  });
}
