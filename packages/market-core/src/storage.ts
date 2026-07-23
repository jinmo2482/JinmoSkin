import { createHash, randomUUID } from "node:crypto";
import {
  access,
  chmod,
  mkdir,
  open,
  readdir,
  rename,
  rm,
} from "node:fs/promises";
import {
  closeSync,
  constants as fsConstants,
  createReadStream,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  type Stats,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { OCSKIN_MAX_ARCHIVE_BYTES } from "@open-chatgpt-skin/theme-core";
import { MarketError } from "./errors.js";

export type StorageMoveKind = "archive" | "preview" | "trash" | "restore";

export interface MarketStorageHooks {
  readonly beforeMove?: (kind: StorageMoveKind) => void | Promise<void>;
  readonly beforeCleanupStaging?: () => void | Promise<void>;
}

export interface MarketStorageOptions {
  readonly root: string;
  readonly hooks?: MarketStorageHooks;
}

export interface StagedUpload {
  readonly directory: string;
  readonly archivePath: string;
  readonly sha256: string;
  readonly size: number;
}

export interface ObjectVerification {
  readonly exists: boolean;
  readonly sizeMatches: boolean;
  readonly hashMatches: boolean;
}

const SAFE_SEGMENT = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

function asAsyncBytes(input: Uint8Array | AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  if (Symbol.asyncIterator in Object(input)) return input as AsyncIterable<Uint8Array>;
  return Readable.from([input]);
}

function safeRelativePath(value: string): boolean {
  return Boolean(value) &&
    value === value.normalize("NFC") &&
    !isAbsolute(value) &&
    !value.includes("\\") &&
    value.split("/").every((segment) => SAFE_SEGMENT.test(segment));
}

function isWithin(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return pathFromRoot === "" ||
    (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== ".." && !isAbsolute(pathFromRoot));
}

function fileSystemErrorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}

function unsafeStoragePath(): MarketError {
  return new MarketError("STORAGE_PATH_UNSAFE", "storage path is unsafe", 500);
}

function noFollowFlags(writable: boolean = false): number {
  return (writable ? fsConstants.O_RDWR : fsConstants.O_RDONLY) |
    (process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW ?? 0));
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function assertRegularFile(stat: Stats): void {
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) {
    throw unsafeStoragePath();
  }
}

function pathsAreEquivalent(left: string, right: string): boolean {
  const normalizeForComparison = (value: string): string => {
    const normalized = resolve(value);
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
  };
  return relative(
    normalizeForComparison(left),
    normalizeForComparison(right),
  ) === "";
}

async function syncDirectoryChain(directory: string, anchor: string): Promise<void> {
  // Windows does not permit opening directories this way. Production is Linux;
  // there, failing a directory fsync must fail the mutation before its DB commit.
  if (process.platform === "win32") return;
  let current = resolve(directory);
  const root = resolve(anchor);
  if (!isWithin(root, current)) {
    throw new MarketError("STORAGE_PATH_UNSAFE", "directory sync path is unsafe", 500);
  }
  while (true) {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(
        current,
        fsConstants.O_RDONLY | (fsConstants.O_DIRECTORY ?? 0) |
          (fsConstants.O_NOFOLLOW ?? 0),
      );
      await handle.sync();
    } catch (error) {
      // Recovery may remove an object whose nested destination directory was
      // never created. Its existing ancestors still need to be synchronized.
      const code = fileSystemErrorCode(error);
      if (code !== "ENOENT") {
        if (code === "ELOOP" || code === "ENOTDIR") throw unsafeStoragePath();
        throw error;
      }
    } finally {
      await handle?.close().catch(() => undefined);
    }
    if (current === root) return;
    current = dirname(current);
  }
}

async function durableRename(
  source: string,
  destination: string,
  sourceAnchor: string,
  destinationAnchor: string,
): Promise<void> {
  let renamed = false;
  try {
    await rename(source, destination);
    renamed = true;
    await syncDirectoryChain(dirname(destination), destinationAnchor);
    await syncDirectoryChain(dirname(source), sourceAnchor);
  } catch (error) {
    if (!renamed) throw error;
    try {
      await rename(destination, source);
      await syncDirectoryChain(dirname(source), sourceAnchor);
      await syncDirectoryChain(dirname(destination), destinationAnchor);
    } catch {
      throw new MarketError(
        "STORAGE_MOVE_ROLLBACK_FAILED",
        "storage move durability failed and rollback requires startup recovery",
        500,
      );
    }
    throw error;
  }
}

export class MarketStorage {
  public readonly root: string;
  public readonly stagingRoot: string;
  public readonly themesRoot: string;
  public readonly previewsRoot: string;
  public readonly trashRoot: string;
  readonly #hooks: MarketStorageHooks;
  #canonicalRoot: string | null = null;
  #rootIdentity: Stats | null = null;

  constructor(options: MarketStorageOptions) {
    this.root = resolve(options.root);
    this.stagingRoot = resolve(this.root, "staging");
    this.themesRoot = resolve(this.root, "themes");
    this.previewsRoot = resolve(this.root, "previews");
    this.trashRoot = resolve(this.root, "trash");
    this.#hooks = options.hooks ?? {};
  }

  #storageRootStat(allowMissing: boolean): Stats | null {
    let rootStat: Stats;
    try {
      rootStat = lstatSync(this.root);
    } catch (error) {
      if (allowMissing && fileSystemErrorCode(error) === "ENOENT") return null;
      throw error;
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw unsafeStoragePath();
    if (this.#rootIdentity && !sameFile(this.#rootIdentity, rootStat)) {
      throw unsafeStoragePath();
    }
    if (this.#canonicalRoot && !pathsAreEquivalent(realpathSync(this.root), this.#canonicalRoot)) {
      throw unsafeStoragePath();
    }
    return rootStat;
  }

  #assertRootAncestorsSafe(): void {
    let current = this.root;
    while (true) {
      try {
        const currentStat = lstatSync(current);
        if (currentStat.isSymbolicLink() || !currentStat.isDirectory()) {
          throw unsafeStoragePath();
        }
        if (!pathsAreEquivalent(current, realpathSync(current))) {
          throw unsafeStoragePath();
        }
        return;
      } catch (error) {
        if (fileSystemErrorCode(error) !== "ENOENT") throw error;
      }
      const parent = dirname(current);
      if (parent === current) throw unsafeStoragePath();
      current = parent;
    }
  }

  #rememberStorageRoot(): void {
    const rootStat = this.#storageRootStat(false);
    if (!rootStat) throw unsafeStoragePath();
    const canonicalRoot = realpathSync(this.root);
    if (!pathsAreEquivalent(this.root, canonicalRoot)) throw unsafeStoragePath();
    this.#canonicalRoot = canonicalRoot;
    this.#rootIdentity = rootStat;
  }

  #assertSafePath(
    candidate: string,
    options: {
      readonly allowMissing?: boolean;
      readonly expectedLeaf?: "directory" | "file";
    } = {},
  ): Stats | null {
    const target = resolve(candidate);
    if (!isWithin(this.root, target)) throw unsafeStoragePath();
    const rootStat = this.#storageRootStat(Boolean(options.allowMissing));
    if (!rootStat) return null;
    if (target === this.root) {
      if (options.expectedLeaf === "file") throw unsafeStoragePath();
      return rootStat;
    }

    const segments = relative(this.root, target).split(sep);
    let current = this.root;
    let currentStat = rootStat;
    for (let index = 0; index < segments.length; index += 1) {
      current = resolve(current, segments[index]!);
      try {
        currentStat = lstatSync(current);
      } catch (error) {
        if (options.allowMissing && fileSystemErrorCode(error) === "ENOENT") return null;
        throw error;
      }
      if (currentStat.isSymbolicLink()) throw unsafeStoragePath();
      const leaf = index === segments.length - 1;
      if (!leaf && !currentStat.isDirectory()) throw unsafeStoragePath();
      if (leaf && options.expectedLeaf === "directory" && !currentStat.isDirectory()) {
        throw unsafeStoragePath();
      }
      if (leaf && options.expectedLeaf === "file") assertRegularFile(currentStat);
    }
    return currentStat;
  }

  async #openSafeFile(
    candidate: string,
    writable: boolean = false,
  ): Promise<Awaited<ReturnType<typeof open>>> {
    const expected = this.#assertSafePath(candidate, { expectedLeaf: "file" });
    if (!expected) throw unsafeStoragePath();
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(candidate, noFollowFlags(writable));
    } catch (error) {
      if (fileSystemErrorCode(error) === "ELOOP") throw unsafeStoragePath();
      throw error;
    }
    try {
      const opened = await handle.stat();
      assertRegularFile(opened);
      if (!sameFile(expected, opened)) throw unsafeStoragePath();
      const canonicalRoot = this.#canonicalRoot ?? realpathSync(this.root);
      if (!isWithin(canonicalRoot, realpathSync(candidate))) throw unsafeStoragePath();
      return handle;
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  async #setDirectoryChainMode(
    directory: string,
    anchor: string,
    mode: 0o700 | 0o2750,
  ): Promise<void> {
    const target = resolve(directory);
    const safeAnchor = resolve(anchor);
    if (!isWithin(safeAnchor, target)) throw unsafeStoragePath();
    const segments = relative(safeAnchor, target).split(sep).filter(Boolean);
    let current = safeAnchor;
    for (const segment of segments) {
      current = resolve(current, segment);
      const expected = this.#assertSafePath(current, { expectedLeaf: "directory" });
      if (!expected) throw unsafeStoragePath();
      if (process.platform === "win32") {
        await chmod(current, mode);
        continue;
      }
      let handle: Awaited<ReturnType<typeof open>> | undefined;
      try {
        handle = await open(
          current,
          fsConstants.O_RDONLY | (fsConstants.O_DIRECTORY ?? 0) |
            (fsConstants.O_NOFOLLOW ?? 0),
        );
        const opened = await handle.stat();
        if (!opened.isDirectory() || !sameFile(expected, opened)) throw unsafeStoragePath();
        const canonicalRoot = this.#canonicalRoot ?? realpathSync(this.root);
        if (!isWithin(canonicalRoot, realpathSync(current))) throw unsafeStoragePath();
        await handle.chmod(mode);
        await handle.sync();
      } catch (error) {
        const code = fileSystemErrorCode(error);
        if (code === "ELOOP" || code === "ENOTDIR") throw unsafeStoragePath();
        throw error;
      } finally {
        await handle?.close().catch(() => undefined);
      }
    }
  }

  #openSafeFileDescriptor(candidate: string): number {
    const expected = this.#assertSafePath(candidate, { expectedLeaf: "file" });
    if (!expected) throw unsafeStoragePath();
    let descriptor: number;
    try {
      descriptor = openSync(candidate, noFollowFlags());
    } catch (error) {
      if (fileSystemErrorCode(error) === "ELOOP") throw unsafeStoragePath();
      throw error;
    }
    try {
      const opened = fstatSync(descriptor);
      assertRegularFile(opened);
      if (!sameFile(expected, opened)) throw unsafeStoragePath();
      const canonicalRoot = this.#canonicalRoot ?? realpathSync(this.root);
      if (!isWithin(canonicalRoot, realpathSync(candidate))) throw unsafeStoragePath();
      return descriptor;
    } catch (error) {
      closeSync(descriptor);
      throw error;
    }
  }

  async initialize(): Promise<void> {
    this.#assertRootAncestorsSafe();
    const existingRoot = this.#storageRootStat(true);
    if (existingRoot?.isSymbolicLink()) throw unsafeStoragePath();
    await mkdir(this.root, { recursive: true, mode: 0o2750 });
    this.#rememberStorageRoot();
    await Promise.all([
      mkdir(this.stagingRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.themesRoot, { recursive: true, mode: 0o2750 }),
      mkdir(this.previewsRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.trashRoot, { recursive: true, mode: 0o700 }),
    ]);
    this.#assertSafePath(this.stagingRoot, { expectedLeaf: "directory" });
    this.#assertSafePath(this.themesRoot, { expectedLeaf: "directory" });
    this.#assertSafePath(this.previewsRoot, { expectedLeaf: "directory" });
    this.#assertSafePath(this.trashRoot, { expectedLeaf: "directory" });
    await Promise.all([
      chmod(this.root, 0o2750),
      chmod(this.stagingRoot, 0o700),
      chmod(this.themesRoot, 0o2750),
      chmod(this.previewsRoot, 0o700),
      chmod(this.trashRoot, 0o700),
    ]);
  }

  async isReady(): Promise<boolean> {
    try {
      this.#assertSafePath(this.root, { expectedLeaf: "directory" });
      this.#assertSafePath(this.stagingRoot, { expectedLeaf: "directory" });
      this.#assertSafePath(this.themesRoot, { expectedLeaf: "directory" });
      this.#assertSafePath(this.previewsRoot, { expectedLeaf: "directory" });
      this.#assertSafePath(this.trashRoot, { expectedLeaf: "directory" });
      const directoryAccess = fsConstants.R_OK | fsConstants.W_OK | fsConstants.X_OK;
      await Promise.all([
        access(this.root, directoryAccess),
        access(this.stagingRoot, directoryAccess),
        access(this.themesRoot, directoryAccess),
        access(this.previewsRoot, directoryAccess),
        access(this.trashRoot, directoryAccess),
      ]);
      return true;
    } catch {
      return false;
    }
  }

  async stageUpload(input: Uint8Array | AsyncIterable<Uint8Array>): Promise<StagedUpload> {
    this.#assertSafePath(this.stagingRoot, { expectedLeaf: "directory" });
    const directory = resolve(this.stagingRoot, randomUUID());
    if (!isWithin(this.stagingRoot, directory)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "staging path is unsafe", 500);
    }
    await mkdir(directory, { mode: 0o700 });
    this.#assertSafePath(directory, { expectedLeaf: "directory" });
    const archivePath = resolve(directory, "upload.ocskin");
    const hash = createHash("sha256");
    let size = 0;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(archivePath, "wx", 0o600);
      for await (const chunk of asAsyncBytes(input)) {
        if (!(chunk instanceof Uint8Array)) {
          throw new MarketError("UPLOAD_INVALID", "upload stream returned invalid bytes", 400);
        }
        size += chunk.byteLength;
        if (size > OCSKIN_MAX_ARCHIVE_BYTES) {
          throw new MarketError("UPLOAD_TOO_LARGE", "theme archive exceeds 32 MiB", 413);
        }
        hash.update(chunk);
        let offset = 0;
        while (offset < chunk.byteLength) {
          const result = await handle.write(chunk, offset, chunk.byteLength - offset);
          offset += result.bytesWritten;
        }
      }
      if (size < 1) throw new MarketError("UPLOAD_EMPTY", "theme archive is empty", 400);
      await handle.sync();
      await handle.close();
      handle = undefined;
    } catch (error) {
      await handle?.close().catch(() => undefined);
      try {
        await rm(directory, { recursive: true, force: true });
      } catch {
        throw new MarketError(
          "STAGING_CLEANUP_FAILED",
          "failed staging upload could not be cleaned",
          500,
        );
      }
      throw error;
    }
    return { directory, archivePath, sha256: hash.digest("hex"), size };
  }

  async readStagedArchive(upload: StagedUpload): Promise<Uint8Array> {
    if (!isWithin(this.stagingRoot, upload.archivePath) ||
      !isWithin(upload.directory, upload.archivePath)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "staged upload path is unsafe", 500);
    }
    this.#assertSafePath(upload.directory, { expectedLeaf: "directory" });
    const handle = await this.#openSafeFile(upload.archivePath);
    let bytes: Uint8Array;
    try {
      bytes = await handle.readFile();
    } finally {
      await handle.close();
    }
    if (bytes.byteLength !== upload.size ||
      createHash("sha256").update(bytes).digest("hex") !== upload.sha256) {
      throw new MarketError("STAGED_UPLOAD_CHANGED", "staged upload changed during validation", 500);
    }
    return bytes;
  }

  async writeStagedPreview(directory: string, bytes: Uint8Array): Promise<string> {
    if (!isWithin(this.stagingRoot, directory)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "staging path is unsafe", 500);
    }
    this.#assertSafePath(directory, { expectedLeaf: "directory" });
    const previewPath = resolve(directory, "preview.webp");
    const handle = await open(previewPath, "wx", 0o600);
    try {
      let offset = 0;
      while (offset < bytes.byteLength) {
        const result = await handle.write(bytes, offset, bytes.byteLength - offset);
        offset += result.bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    return previewPath;
  }

  archiveRelativePath(themeId: string, version: string, sha256: string): string {
    return this.assertObjectPath(`themes/${themeId}/${version}/${sha256}.ocskin`);
  }

  previewRelativePath(themeId: string, version: string, sha256: string): string {
    return this.assertObjectPath(`previews/${themeId}/${version}/${sha256}.webp`);
  }

  trashRelativePath(objectRelativePath: string, trashId: string): string {
    if (!SAFE_SEGMENT.test(trashId)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "trash identifier is unsafe", 500);
    }
    const objectPath = this.assertObjectPath(objectRelativePath);
    if (objectPath.startsWith("trash/")) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "cannot trash an existing trash object", 500);
    }
    return this.assertObjectPath(`trash/${trashId}/${objectPath}`);
  }

  resolveObjectPath(relativePath: string): string {
    const safePath = this.assertObjectPath(relativePath);
    const absolutePath = resolve(this.root, ...safePath.split("/"));
    if (!isWithin(this.root, absolutePath)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "object path escapes storage root", 500);
    }
    this.#assertSafePath(absolutePath, { allowMissing: true });
    return absolutePath;
  }

  async moveFromStaging(
    sourcePath: string,
    relativeDestination: string,
    kind: "archive" | "preview",
  ): Promise<void> {
    if (!isWithin(this.stagingRoot, resolve(sourcePath))) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "source is outside staging", 500);
    }
    const destination = this.resolveObjectPath(relativeDestination);
    this.#assertSafePath(sourcePath, { expectedLeaf: "file" });
    const directoryMode = kind === "preview" ? 0o700 : 0o2750;
    await mkdir(dirname(destination), { recursive: true, mode: directoryMode });
    this.#assertSafePath(dirname(destination), { expectedLeaf: "directory" });
    await this.#setDirectoryChainMode(
      dirname(destination),
      kind === "preview" ? this.previewsRoot : this.themesRoot,
      directoryMode,
    );
    await this.#hooks.beforeMove?.(kind);
    // Set the final permissions while the file is still protected by the
    // 0700 staging directory. The subsequent rename is the only commit point.
    const sourceHandle = await this.#openSafeFile(sourcePath, true);
    try {
      await sourceHandle.chmod(0o600);
      await sourceHandle.sync();
    } finally {
      await sourceHandle.close();
    }
    await durableRename(sourcePath, destination, this.stagingRoot, this.root);
  }

  async makeObjectPrivate(relativePath: string): Promise<void> {
    await this.#setObjectMode(relativePath, 0o600);
  }

  async makePublishedArchiveReadable(relativePath: string): Promise<void> {
    const safePath = this.assertObjectPath(relativePath);
    if (!safePath.startsWith("themes/")) throw unsafeStoragePath();
    await this.#setObjectMode(safePath, 0o640);
  }

  async #setObjectMode(relativePath: string, mode: 0o600 | 0o640): Promise<void> {
    const handle = await this.#openSafeFile(this.resolveObjectPath(relativePath), true);
    try {
      await handle.chmod(mode);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async verifyObject(
    relativePath: string,
    expectedSize: number,
    expectedSha256: string,
  ): Promise<ObjectVerification> {
    const absolutePath = this.resolveObjectPath(relativePath);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await this.#openSafeFile(absolutePath);
      const fileStat = await handle.stat();
      const sizeMatches = fileStat.size === expectedSize;
      const hash = createHash("sha256");
      for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
      return {
        exists: true,
        sizeMatches,
        hashMatches: hash.digest("hex") === expectedSha256,
      };
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return { exists: false, sizeMatches: false, hashMatches: false };
      }
      throw error;
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }

  async fileSize(relativePath: string): Promise<number | null> {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await this.#openSafeFile(this.resolveObjectPath(relativePath));
      return (await handle.stat()).size;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }

  createObjectReadStream(relativePath: string): ReturnType<typeof createReadStream> {
    const path = this.resolveObjectPath(relativePath);
    const descriptor = this.#openSafeFileDescriptor(path);
    try {
      return createReadStream(path, { fd: descriptor, autoClose: true });
    } catch (error) {
      closeSync(descriptor);
      throw error;
    }
  }

  async readObject(relativePath: string): Promise<Uint8Array> {
    const handle = await this.#openSafeFile(this.resolveObjectPath(relativePath));
    try {
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  }

  async removeObject(relativePath: string): Promise<void> {
    const target = this.resolveObjectPath(relativePath);
    await rm(target, { force: true });
    await syncDirectoryChain(dirname(target), this.root);
  }

  async moveObjectToTrash(relativePath: string, trashId: string): Promise<string> {
    const source = this.resolveObjectPath(relativePath);
    this.#assertSafePath(source, { expectedLeaf: "file" });
    const trashRelative = this.trashRelativePath(relativePath, trashId);
    const destination = this.resolveObjectPath(trashRelative);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    this.#assertSafePath(dirname(destination), { expectedLeaf: "directory" });
    await this.#hooks.beforeMove?.("trash");
    await durableRename(source, destination, this.root, this.root);
    return trashRelative;
  }

  async restoreFromTrash(trashRelative: string, objectRelative: string): Promise<void> {
    const source = this.resolveObjectPath(trashRelative);
    this.#assertSafePath(source, { expectedLeaf: "file" });
    const destination = this.resolveObjectPath(objectRelative);
    const directoryMode = objectRelative.startsWith("previews/") ? 0o700 : 0o2750;
    await mkdir(dirname(destination), { recursive: true, mode: directoryMode });
    this.#assertSafePath(dirname(destination), { expectedLeaf: "directory" });
    await this.#setDirectoryChainMode(
      dirname(destination),
      objectRelative.startsWith("previews/") ? this.previewsRoot : this.themesRoot,
      directoryMode,
    );
    await this.#hooks.beforeMove?.("restore");
    await durableRename(source, destination, this.root, this.root);
  }

  async removeTrash(trashId: string): Promise<void> {
    if (!SAFE_SEGMENT.test(trashId)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "trash identifier is unsafe", 500);
    }
    const target = resolve(this.trashRoot, trashId);
    if (!isWithin(this.trashRoot, target)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "trash path is unsafe", 500);
    }
    this.#assertSafePath(target, { allowMissing: true });
    await rm(target, { recursive: true, force: true });
    await syncDirectoryChain(this.trashRoot, this.root);
  }

  async cleanupStaging(directory: string): Promise<void> {
    const target = resolve(directory);
    if (!isWithin(this.stagingRoot, target) || target === this.stagingRoot) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "staging cleanup path is unsafe", 500);
    }
    this.#assertSafePath(target, { allowMissing: true });
    await this.#hooks.beforeCleanupStaging?.();
    await rm(target, { recursive: true, force: true });
    await syncDirectoryChain(this.stagingRoot, this.root);
  }

  async cleanupAllStaging(): Promise<void> {
    for (const entry of await readdir(this.stagingRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        throw new MarketError(
          "STAGING_CONTENT_UNSAFE",
          "staging root contains an unexpected entry",
          500,
        );
      }
      await this.cleanupStaging(resolve(this.stagingRoot, entry.name));
    }
  }

  private assertObjectPath(value: string): string {
    if (!safeRelativePath(value)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "invalid storage-relative path", 500);
    }
    const top = value.split("/", 1)[0];
    if (top !== "themes" && top !== "previews" && top !== "trash") {
      throw new MarketError("STORAGE_PATH_UNSAFE", "unsupported storage object root", 500);
    }
    return value;
  }
}
