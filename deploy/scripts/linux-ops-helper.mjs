#!/usr/bin/env node

import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, posix, relative, resolve, sep, win32 } from "node:path";
import { pathToFileURL } from "node:url";

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const VERSION_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/;
const SAFE_OBJECT_SEGMENT = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const BACKUP_PREFIX = "/var/backups/jinmoskin-staging/";
const RESTORE_PREFIX = "/var/lib/jinmoskin-restore-";
const RELEASE_PREFIX = "/opt/jinmoskin/releases/";
const BACKUP_PRODUCT = "jinmoskin-market-staging-backup";
const RELEASE_PRODUCT = "jinmoskin-market";
const DATABASE_BACKUP_PATH = "database/jinmoskin.sqlite";
const RELEASE_MANIFEST_PATH = "release-manifest.json";
const NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

function fail(message) {
  throw new Error(message);
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value, keys, label) {
  if (!isRecord(value)) fail(`${label} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail(`${label} has unexpected fields`);
  }
}

function safeInteger(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    fail(`${label} is not a safe integer`);
  }
  return value;
}

function assertPathWithPrefix(value, prefix, label) {
  if (typeof value !== "string" || !value.startsWith(prefix)) fail(`${label} is outside its allowlist`);
  const identifier = value.slice(prefix.length);
  if (!SAFE_ID.test(identifier) || identifier.includes("..") || identifier.includes("/")) {
    fail(`${label} is outside its allowlist`);
  }
  return value;
}

export function validateBackupPath(value) {
  return assertPathWithPrefix(value, BACKUP_PREFIX, "backup path");
}

export function validateRestorePath(value) {
  return assertPathWithPrefix(value, RESTORE_PREFIX, "restore path");
}

export function validateReleasePath(value) {
  return assertPathWithPrefix(value, RELEASE_PREFIX, "release path");
}

function safeRelativePath(value, label = "relative path") {
  if (typeof value !== "string" || !value || value !== value.normalize("NFC") ||
    value.includes("\0") || /[\r\n]/.test(value) || value.includes("\\") ||
    posix.isAbsolute(value) || win32.isAbsolute(value)) {
    fail(`${label} is unsafe`);
  }
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    fail(`${label} is unsafe`);
  }
  return segments;
}

function safeObjectPath(value, kind) {
  const segments = safeRelativePath(value, `${kind} object path`);
  const top = kind === "archive" ? "themes" : "previews";
  const extension = kind === "archive" ? ".ocskin" : ".webp";
  if (segments.length !== 4 || segments[0] !== top ||
    !segments.every((segment) => SAFE_OBJECT_SEGMENT.test(segment)) ||
    !segments[3].endsWith(extension)) {
    fail(`${kind} object path is unsafe`);
  }
  return value;
}

function isWithin(root, candidate) {
  const fromRoot = relative(root, candidate);
  return fromRoot === "" ||
    (fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`) && !posix.isAbsolute(fromRoot) &&
      !win32.isAbsolute(fromRoot));
}

async function assertRealDirectory(path, label) {
  const absolute = resolve(path);
  const info = await lstat(absolute);
  if (info.isSymbolicLink() || !info.isDirectory()) fail(`${label} must be a real directory`);
  if (await realpath(absolute) !== absolute) fail(`${label} contains a symbolic-link ancestor`);
  return { path: absolute, info };
}

async function assertSafeEntry(root, relativePath, type = "file") {
  const rootResult = await assertRealDirectory(root, "trusted root");
  const segments = safeRelativePath(relativePath);
  let current = rootResult.path;
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index]);
    if (!isWithin(rootResult.path, current)) fail("path escapes its trusted root");
    const info = await lstat(current);
    if (info.isSymbolicLink() || info.dev !== rootResult.info.dev) {
      fail("path contains a symbolic link or mount boundary");
    }
    const final = index === segments.length - 1;
    if (!final && !info.isDirectory()) fail("path ancestor is not a directory");
    if (final && type === "file" && (!info.isFile() || info.nlink !== 1)) {
      fail("path is not an independent regular file");
    }
    if (final && type === "directory" && !info.isDirectory()) fail("path is not a directory");
  }
  if (!isWithin(rootResult.path, await realpath(current))) fail("resolved path escapes its trusted root");
  return current;
}

async function makeDirectoryChain(root, relativePath, mode) {
  const rootResult = await assertRealDirectory(root, "destination root");
  const segments = safeRelativePath(relativePath, "destination directory");
  let current = rootResult.path;
  for (const segment of segments) {
    current = join(current, segment);
    if (!isWithin(rootResult.path, current)) fail("destination path escapes its root");
    await mkdir(current, { mode }).catch((error) => {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
    });
    const info = await lstat(current);
    if (info.isSymbolicLink() || !info.isDirectory() || info.dev !== rootResult.info.dev) {
      fail("destination directory is unsafe");
    }
  }
  return current;
}

async function sha256File(root, relativePath) {
  const path = await assertSafeEntry(root, relativePath, "file");
  const handle = await open(path, fsConstants.O_RDONLY | NOFOLLOW);
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) fail("opened source is not an independent regular file");
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk);
      bytes += chunk.byteLength;
    }
  } finally {
    await handle.close();
  }
  return { bytes, sha256: hash.digest("hex") };
}

async function copyVerified(sourceRoot, sourceRelative, destinationRoot, destinationRelative, expected) {
  const source = await assertSafeEntry(sourceRoot, sourceRelative, "file");
  const destinationSegments = safeRelativePath(destinationRelative, "destination file");
  if (destinationSegments.length > 1) {
    await makeDirectoryChain(destinationRoot, destinationSegments.slice(0, -1).join("/"), 0o700);
  }
  const destination = join(resolve(destinationRoot), ...destinationSegments);
  if (!isWithin(resolve(destinationRoot), destination)) fail("destination escapes its root");

  const sourceHandle = await open(source, fsConstants.O_RDONLY | NOFOLLOW);
  let destinationHandle;
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    const sourceInfo = await sourceHandle.stat();
    if (!sourceInfo.isFile() || sourceInfo.nlink !== 1) {
      fail("opened source is not an independent regular file");
    }
    destinationHandle = await open(
      destination,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW,
      0o600,
    );
    const destinationInfo = await destinationHandle.stat();
    if (!destinationInfo.isFile()) fail("opened destination is not a regular file");
    for await (const chunk of sourceHandle.createReadStream({ autoClose: false })) {
      hash.update(chunk);
      bytes += chunk.byteLength;
      let offset = 0;
      while (offset < chunk.byteLength) {
        const result = await destinationHandle.write(chunk, offset, chunk.byteLength - offset);
        if (result.bytesWritten < 1) fail("destination write made no progress");
        offset += result.bytesWritten;
      }
    }
    await destinationHandle.sync();
  } catch (error) {
    await destinationHandle?.close().catch(() => undefined);
    destinationHandle = undefined;
    await unlink(destination).catch(() => undefined);
    throw error;
  } finally {
    await destinationHandle?.close();
    await sourceHandle.close();
  }
  const actual = { bytes, sha256: hash.digest("hex") };
  if (expected && (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256)) {
    await unlink(destination).catch(() => undefined);
    fail("copied file does not match its declared size and SHA-256");
  }
  return actual;
}

function validateInventoryRecord(record, index) {
  exactKeys(record, [
    "archivePath",
    "archiveSha256",
    "archiveSize",
    "id",
    "previewPath",
    "previewSha256",
    "previewSize",
  ], `inventory row ${index}`);
  if (typeof record.id !== "string" || !SAFE_ID.test(record.id)) fail("inventory version id is unsafe");
  const archivePath = safeObjectPath(record.archivePath, "archive");
  const previewPath = safeObjectPath(record.previewPath, "preview");
  if (!SHA256_PATTERN.test(record.archiveSha256) || !SHA256_PATTERN.test(record.previewSha256)) {
    fail("inventory contains an invalid SHA-256");
  }
  if (!archivePath.endsWith(`/${record.archiveSha256}.ocskin`) ||
    !previewPath.endsWith(`/${record.previewSha256}.webp`)) {
    fail("inventory object name does not match its SHA-256");
  }
  return {
    id: record.id,
    archive: {
      path: archivePath,
      bytes: safeInteger(record.archiveSize, "archive size", 1),
      sha256: record.archiveSha256,
    },
    preview: {
      path: previewPath,
      bytes: safeInteger(record.previewSize, "preview size", 1),
      sha256: record.previewSha256,
    },
  };
}

async function readBoundedJson(path, maximumBytes, label) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile() || info.size > maximumBytes) {
    fail(`${label} must be a bounded regular file`);
  }
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    fail(`${label} is not valid JSON`);
  }
}

async function writeExclusiveJson(root, relativePath, value) {
  const segments = safeRelativePath(relativePath);
  if (segments.length > 1) {
    await makeDirectoryChain(root, segments.slice(0, -1).join("/"), 0o700);
  }
  const path = join(resolve(root), ...segments);
  const handle = await open(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function createBackup(storageRoot, backupRoot, inventoryPath) {
  if (resolve(storageRoot) !== "/var/lib/jinmoskin/storage") fail("storage source is outside its allowlist");
  validateBackupPath(resolve(backupRoot));
  await assertRealDirectory(storageRoot, "storage source");
  await assertRealDirectory(backupRoot, "backup destination");
  await assertSafeEntry(backupRoot, DATABASE_BACKUP_PATH, "file");

  const rawInventory = await readBoundedJson(inventoryPath, 16 * 1024 * 1024, "database inventory");
  if (!Array.isArray(rawInventory)) fail("database inventory must be an array");
  const versions = rawInventory.map(validateInventoryRecord);
  const ids = new Set();
  const paths = new Set();
  for (const version of versions) {
    if (ids.has(version.id)) fail("database inventory contains a duplicate version id");
    ids.add(version.id);
    if (version.archive.path.split("/").slice(1, 3).join("/") !==
      version.preview.path.split("/").slice(1, 3).join("/")) {
      fail("database inventory archive and preview are not a pair");
    }
    for (const object of [version.archive, version.preview]) {
      if (paths.has(object.path)) fail("database inventory contains a duplicate object path");
      paths.add(object.path);
      await copyVerified(storageRoot, object.path, backupRoot, `storage/${object.path}`, object);
    }
  }

  const storage = await assertRealDirectory(storageRoot, "storage source");
  for (const top of ["themes", "previews"]) {
    const topPath = await assertSafeEntry(storage.path, top, "directory");
    const topInfo = await lstat(topPath);
    const tree = await walkTree(topPath, topPath, topInfo.dev);
    const actualFiles = new Set(tree.files.map((path) => `${top}/${path}`));
    const declaredFiles = new Set([...paths].filter((path) => path.startsWith(`${top}/`)));
    if (actualFiles.size !== declaredFiles.size || [...actualFiles].some((path) => !declaredFiles.has(path))) {
      fail("storage contains an object that is not paired with a database version");
    }
  }

  await makeDirectoryChain(backupRoot, "storage/themes", 0o700);
  await makeDirectoryChain(backupRoot, "storage/previews", 0o700);
  const database = await sha256File(backupRoot, DATABASE_BACKUP_PATH);
  const manifest = {
    schemaVersion: 1,
    product: BACKUP_PRODUCT,
    createdAt: new Date().toISOString(),
    database: { path: DATABASE_BACKUP_PATH, ...database },
    versions,
  };
  await writeExclusiveJson(backupRoot, "manifest.json", manifest);
}

function validateBackupManifest(manifest) {
  exactKeys(manifest, ["createdAt", "database", "product", "schemaVersion", "versions"], "backup manifest");
  if (manifest.schemaVersion !== 1 || manifest.product !== BACKUP_PRODUCT) fail("backup identity is invalid");
  if (typeof manifest.createdAt !== "string" || new Date(manifest.createdAt).toISOString() !== manifest.createdAt) {
    fail("backup creation time is invalid");
  }
  exactKeys(manifest.database, ["bytes", "path", "sha256"], "backup database");
  if (manifest.database.path !== DATABASE_BACKUP_PATH || !SHA256_PATTERN.test(manifest.database.sha256)) {
    fail("backup database metadata is invalid");
  }
  safeInteger(manifest.database.bytes, "backup database size", 1);
  if (!Array.isArray(manifest.versions)) fail("backup versions must be an array");

  const paths = new Set();
  const ids = new Set();
  for (const [index, version] of manifest.versions.entries()) {
    exactKeys(version, ["archive", "id", "preview"], `backup version ${index}`);
    if (typeof version.id !== "string" || !SAFE_ID.test(version.id) || ids.has(version.id)) {
      fail("backup version id is invalid or duplicated");
    }
    ids.add(version.id);
    for (const [kind, object] of [["archive", version.archive], ["preview", version.preview]]) {
      exactKeys(object, ["bytes", "path", "sha256"], `backup ${kind}`);
      safeObjectPath(object.path, kind);
      safeInteger(object.bytes, `backup ${kind} size`, 1);
      if (!SHA256_PATTERN.test(object.sha256) || paths.has(object.path)) fail("backup object metadata is invalid");
      if (!object.path.endsWith(`/${object.sha256}${kind === "archive" ? ".ocskin" : ".webp"}`)) {
        fail("backup object path does not match its SHA-256");
      }
      paths.add(object.path);
    }
    if (version.archive.path.split("/").slice(1, 3).join("/") !==
      version.preview.path.split("/").slice(1, 3).join("/")) {
      fail("backup archive and preview are not a pair");
    }
  }
  return manifest;
}

async function walkTree(root, current = resolve(root), rootDevice) {
  const output = { directories: [], files: [] };
  const entries = await readdir(current, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
  for (const entry of entries) {
    const absolute = join(current, entry.name);
    const rel = relative(resolve(root), absolute).split(sep).join("/");
    safeRelativePath(rel);
    const info = await lstat(absolute);
    if (info.isSymbolicLink() || info.dev !== rootDevice) fail("tree contains a symbolic link or mount boundary");
    if (info.isDirectory()) {
      output.directories.push(rel);
      const nested = await walkTree(root, absolute, rootDevice);
      output.directories.push(...nested.directories);
      output.files.push(...nested.files);
    } else if (info.isFile() && info.nlink === 1) {
      output.files.push(rel);
    } else {
      fail("tree contains a device or other non-regular entry");
    }
  }
  return output;
}

function ancestorDirectories(paths) {
  const output = new Set();
  for (const path of paths) {
    let current = posix.dirname(path);
    while (current !== ".") {
      output.add(current);
      current = posix.dirname(current);
    }
  }
  return output;
}

async function verifyBackup(backupRoot) {
  validateBackupPath(resolve(backupRoot));
  const root = await assertRealDirectory(backupRoot, "backup root");
  const manifestPath = await assertSafeEntry(root.path, "manifest.json", "file");
  const manifest = validateBackupManifest(await readBoundedJson(manifestPath, 16 * 1024 * 1024, "backup manifest"));
  const expected = new Map([[manifest.database.path, manifest.database]]);
  for (const version of manifest.versions) {
    expected.set(`storage/${version.archive.path}`, version.archive);
    expected.set(`storage/${version.preview.path}`, version.preview);
  }
  for (const [path, metadata] of expected) {
    const actual = await sha256File(root.path, path);
    if (actual.bytes !== metadata.bytes || actual.sha256 !== metadata.sha256) {
      fail("backup file does not match its manifest");
    }
  }

  const detachedPath = await assertSafeEntry(root.path, "manifest.json.sha256", "file");
  const detachedInfo = await lstat(detachedPath);
  if (detachedInfo.size > 256) fail("detached manifest checksum is too large");
  const detached = await readFile(detachedPath, "utf8");
  const match = detached.match(/^([0-9a-f]{64})  manifest\.json\n?$/);
  const manifestHash = await sha256File(root.path, "manifest.json");
  if (!match || match[1] !== manifestHash.sha256) fail("detached manifest checksum is invalid");

  const expectedFiles = new Set([...expected.keys(), "manifest.json", "manifest.json.sha256"]);
  const tree = await walkTree(root.path, root.path, root.info.dev);
  if (tree.files.length !== expectedFiles.size || tree.files.some((path) => !expectedFiles.has(path))) {
    fail("backup contains an unexpected or missing file");
  }
  const allowedDirectories = ancestorDirectories(expectedFiles);
  allowedDirectories.add("storage");
  allowedDirectories.add("storage/themes");
  allowedDirectories.add("storage/previews");
  if (tree.directories.some((path) => !allowedDirectories.has(path))) fail("backup contains an unexpected directory");
  return manifest;
}

async function restoreCopy(backupRoot, restoreRoot) {
  const manifest = await verifyBackup(backupRoot);
  validateRestorePath(resolve(restoreRoot));
  const target = await assertRealDirectory(restoreRoot, "restore root");
  if ((await readdir(target.path)).length !== 0) fail("restore root must be new and empty");

  await makeDirectoryChain(target.path, "data", 0o700);
  await makeDirectoryChain(target.path, "storage/themes", 0o700);
  await makeDirectoryChain(target.path, "storage/previews", 0o700);
  await makeDirectoryChain(target.path, "storage/staging", 0o700);
  await makeDirectoryChain(target.path, "storage/trash", 0o700);
  await makeDirectoryChain(target.path, "storage/recovery", 0o700);
  await copyVerified(backupRoot, manifest.database.path, target.path, "data/jinmoskin.sqlite", manifest.database);
  for (const version of manifest.versions) {
    await copyVerified(backupRoot, `storage/${version.archive.path}`, target.path,
      `storage/${version.archive.path}`, version.archive);
    await copyVerified(backupRoot, `storage/${version.preview.path}`, target.path,
      `storage/${version.preview.path}`, version.preview);
  }
  const manifestMetadata = await sha256File(backupRoot, "manifest.json");
  await copyVerified(backupRoot, "manifest.json", target.path, "backup-manifest.json", manifestMetadata);
  await chmod(join(target.path, "backup-manifest.json"), 0o600);
}

async function verifyRestore(backupRoot, restoreRoot) {
  const manifest = await verifyBackup(backupRoot);
  validateRestorePath(resolve(restoreRoot));
  const target = await assertRealDirectory(restoreRoot, "restore root");
  const expected = new Map([["data/jinmoskin.sqlite", manifest.database]]);
  for (const version of manifest.versions) {
    expected.set(`storage/${version.archive.path}`, version.archive);
    expected.set(`storage/${version.preview.path}`, version.preview);
  }
  for (const [path, metadata] of expected) {
    const actual = await sha256File(target.path, path);
    if (actual.bytes !== metadata.bytes || actual.sha256 !== metadata.sha256) {
      fail("restored file does not match the backup manifest");
    }
  }
  const restoredManifest = await sha256File(target.path, "backup-manifest.json");
  const sourceManifest = await sha256File(backupRoot, "manifest.json");
  if (restoredManifest.bytes !== sourceManifest.bytes || restoredManifest.sha256 !== sourceManifest.sha256) {
    fail("restored manifest does not match its backup source");
  }
  const expectedFiles = new Set([...expected.keys(), "backup-manifest.json"]);
  const tree = await walkTree(target.path, target.path, target.info.dev);
  if (tree.files.length !== expectedFiles.size || tree.files.some((path) => !expectedFiles.has(path))) {
    fail("restore contains an unexpected or missing file");
  }
  const allowedDirectories = ancestorDirectories(expectedFiles);
  for (const transient of [
    "storage",
    "storage/themes",
    "storage/previews",
    "storage/staging",
    "storage/trash",
    "storage/recovery",
  ]) {
    allowedDirectories.add(transient);
  }
  if (tree.directories.some((path) => !allowedDirectories.has(path))) fail("restore contains an unexpected directory");
}

function validateReleaseManifest(manifest) {
  exactKeys(manifest, [
    "artifact",
    "build",
    "payload",
    "product",
    "schemaVersion",
    "target",
    "version",
  ], "release manifest");
  if (manifest.schemaVersion !== 1 || manifest.product !== RELEASE_PRODUCT ||
    typeof manifest.version !== "string" || !VERSION_PATTERN.test(manifest.version)) {
    fail("release manifest identity is invalid");
  }
  exactKeys(manifest.target, ["arch", "libc", "platform"], "release target");
  if (!isRecord(manifest.target) || manifest.target.platform !== "linux" ||
    manifest.target.arch !== "x64" || manifest.target.libc !== "glibc") {
    fail("release target is not linux/x64/glibc");
  }
  exactKeys(manifest.build, ["commit", "createdAt", "nodeVersion"], "release build");
  if (typeof manifest.build.commit !== "string" || !/^[0-9a-f]{40}$/.test(manifest.build.commit) ||
    typeof manifest.build.createdAt !== "string" || typeof manifest.build.nodeVersion !== "string") {
    fail("release build metadata is invalid");
  }
  exactKeys(manifest.artifact, ["bytes", "name", "sha256"], "release artifact");
  if (typeof manifest.artifact.name !== "string" ||
    manifest.artifact.name !== `${RELEASE_PRODUCT}-linux-${manifest.version}.tar.gz` ||
    !SHA256_PATTERN.test(manifest.artifact.sha256)) {
    fail("release artifact metadata is invalid");
  }
  safeInteger(manifest.artifact.bytes, "release artifact size", 1);
  exactKeys(manifest.payload, ["files", "root"], "release payload");
  if (!isRecord(manifest.payload) || manifest.payload.root !== "jinmoskin-market" ||
    !Array.isArray(manifest.payload.files) || manifest.payload.files.length === 0) {
    fail("release payload manifest is invalid");
  }
  const files = new Map();
  let previous = "";
  for (const [index, file] of manifest.payload.files.entries()) {
    exactKeys(file, ["bytes", "path", "sha256"], `release file ${index}`);
    safeRelativePath(file.path, "release file path");
    if (file.path === RELEASE_MANIFEST_PATH || files.has(file.path) ||
      (previous && previous.localeCompare(file.path, "en") >= 0)) {
      fail("release file list is duplicated, unsorted, or self-referential");
    }
    safeInteger(file.bytes, "release file size");
    if (!SHA256_PATTERN.test(file.sha256)) fail("release file SHA-256 is invalid");
    files.set(file.path, file);
    previous = file.path;
  }
  const required = [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "package.json",
    "apps/market-api/dist/cli.js",
    "apps/market-api/dist/index.js",
    "apps/market-web/dist/index.html",
    "packages/market-core/dist/index.js",
    "packages/market-core/dist/migrate-cli.js",
    "scripts/market-linux/verify-release.mjs",
  ];
  if (required.some((path) => !files.has(path)) ||
    ![...files.keys()].some((path) => /^packages\/market-core\/dist\/migrations\/[0-9]{3}-[a-z0-9-]+\.js$/.test(path))) {
    fail("release manifest omits a required runtime file");
  }
  return files;
}

async function verifyRelease(releaseRoot) {
  validateReleasePath(resolve(releaseRoot));
  const root = await assertRealDirectory(releaseRoot, "release root");
  const manifestPath = await assertSafeEntry(root.path, RELEASE_MANIFEST_PATH, "file");
  const manifest = await readBoundedJson(manifestPath, 16 * 1024 * 1024, "release manifest");
  const expected = validateReleaseManifest(manifest);
  for (const [path, metadata] of expected) {
    const actual = await sha256File(root.path, path);
    if (actual.bytes !== metadata.bytes || actual.sha256 !== metadata.sha256) {
      fail("release file does not match its manifest");
    }
  }
  const tree = await walkTree(root.path, root.path, root.info.dev);
  const expectedFiles = new Set([...expected.keys(), RELEASE_MANIFEST_PATH]);
  if (tree.files.length !== expectedFiles.size || tree.files.some((path) => !expectedFiles.has(path))) {
    fail("release tree does not exactly match its manifest");
  }
  const allowedDirectories = ancestorDirectories(expectedFiles);
  if (tree.directories.some((path) => !allowedDirectories.has(path))) fail("release contains an unexpected directory");
}

async function checkMigrations(releaseRoot, rowsPath) {
  validateReleasePath(resolve(releaseRoot));
  await verifyRelease(releaseRoot);
  const rows = await readBoundedJson(rowsPath, 1024 * 1024, "migration inventory");
  if (!Array.isArray(rows)) fail("migration inventory must be an array");
  const directoryRelative = "packages/market-core/dist/migrations";
  const directory = await assertSafeEntry(releaseRoot, directoryRelative, "directory");
  const entries = await readdir(directory, { withFileTypes: true });
  const migrations = new Map();
  for (const entry of entries) {
    if (!entry.isFile() || !/^[0-9]{3}-[a-z0-9-]+\.js$/.test(entry.name)) continue;
    const path = await assertSafeEntry(releaseRoot, `${directoryRelative}/${entry.name}`, "file");
    const info = await lstat(path);
    if (info.size > 4 * 1024 * 1024) fail("compiled migration is too large");
    const source = await readFile(path, "utf8");
    const match = source.match(/version:\s*(\d+),\s*name:\s*"([A-Za-z0-9_]+)",\s*sql:\s*`([\s\S]*?)`,\s*};/);
    if (!match || source.includes("${") || Number(match[1]) !== Number(entry.name.slice(0, 3))) {
      fail("compiled migration metadata cannot be verified without execution");
    }
    const version = Number(match[1]);
    if (!Number.isSafeInteger(version) || version < 1 || migrations.has(version)) fail("migration version is invalid");
    migrations.set(version, {
      name: match[2],
      checksum: createHash("sha256").update(match[3], "utf8").digest("hex"),
    });
  }
  const appliedVersions = new Set();
  for (const [index, row] of rows.entries()) {
    exactKeys(row, ["checksum", "name", "version"], `applied migration ${index}`);
    safeInteger(row.version, "applied migration version", 1);
    if (typeof row.name !== "string" || !SHA256_PATTERN.test(row.checksum) ||
      appliedVersions.has(row.version)) {
      fail("applied migration metadata is invalid");
    }
    appliedVersions.add(row.version);
    const candidate = migrations.get(row.version);
    if (!candidate || candidate.name !== row.name || candidate.checksum !== row.checksum) {
      fail("target release is incompatible with the applied database migrations");
    }
  }
  if (migrations.size !== appliedVersions.size) {
    fail("target release contains an unapplied database migration; use an explicit migration workflow");
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "validate-path" && args.length === 2) {
    const [kind, value] = args;
    if (kind === "backup") validateBackupPath(value);
    else if (kind === "restore") validateRestorePath(value);
    else if (kind === "release") validateReleasePath(value);
    else fail("unknown path allowlist");
    process.stdout.write("validated\n");
    return;
  }
  if (command === "create-backup" && args.length === 3) {
    await createBackup(...args);
    return;
  }
  if (command === "verify-backup" && args.length === 1) {
    await verifyBackup(args[0]);
    process.stdout.write("verified\n");
    return;
  }
  if (command === "restore-copy" && args.length === 2) {
    await restoreCopy(...args);
    return;
  }
  if (command === "verify-restore" && args.length === 2) {
    await verifyRestore(...args);
    process.stdout.write("verified\n");
    return;
  }
  if (command === "verify-release" && args.length === 1) {
    await verifyRelease(args[0]);
    process.stdout.write("verified\n");
    return;
  }
  if (command === "check-migrations" && args.length === 2) {
    await checkMigrations(...args);
    process.stdout.write("compatible\n");
    return;
  }
  fail("unsupported Linux operations helper invocation");
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (entry === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Linux operation validation failed"}\n`);
    process.exitCode = 1;
  });
}
