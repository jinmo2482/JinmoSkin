import { createHash, randomUUID } from "node:crypto";
import {
  access,
  chmod,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { constants as fsConstants, createReadStream } from "node:fs";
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
      handle = await open(current, "r");
      await handle.sync();
    } catch (error) {
      // Recovery may remove an object whose nested destination directory was
      // never created. Its existing ancestors still need to be synchronized.
      if (fileSystemErrorCode(error) !== "ENOENT") throw error;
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

  constructor(options: MarketStorageOptions) {
    this.root = resolve(options.root);
    this.stagingRoot = resolve(this.root, "staging");
    this.themesRoot = resolve(this.root, "themes");
    this.previewsRoot = resolve(this.root, "previews");
    this.trashRoot = resolve(this.root, "trash");
    this.#hooks = options.hooks ?? {};
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o2750 });
    await Promise.all([
      mkdir(this.stagingRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.themesRoot, { recursive: true, mode: 0o2750 }),
      mkdir(this.previewsRoot, { recursive: true, mode: 0o2750 }),
      mkdir(this.trashRoot, { recursive: true, mode: 0o700 }),
    ]);
    await Promise.all([
      chmod(this.root, 0o2750),
      chmod(this.stagingRoot, 0o700),
      chmod(this.themesRoot, 0o2750),
      chmod(this.previewsRoot, 0o2750),
      chmod(this.trashRoot, 0o700),
    ]);
  }

  async isReady(): Promise<boolean> {
    try {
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
    const directory = resolve(this.stagingRoot, randomUUID());
    if (!isWithin(this.stagingRoot, directory)) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "staging path is unsafe", 500);
    }
    await mkdir(directory, { mode: 0o700 });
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
    const bytes = await readFile(upload.archivePath);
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
    await mkdir(dirname(destination), { recursive: true, mode: 0o2750 });
    await this.#hooks.beforeMove?.(kind);
    // Set the final permissions while the file is still protected by the
    // 0700 staging directory. The subsequent rename is the only commit point.
    await chmod(sourcePath, 0o640);
    await durableRename(sourcePath, destination, this.stagingRoot, this.root);
  }

  async verifyObject(
    relativePath: string,
    expectedSize: number,
    expectedSha256: string,
  ): Promise<ObjectVerification> {
    const absolutePath = this.resolveObjectPath(relativePath);
    try {
      const fileStat = await stat(absolutePath);
      if (!fileStat.isFile()) return { exists: false, sizeMatches: false, hashMatches: false };
      const sizeMatches = fileStat.size === expectedSize;
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(absolutePath)) hash.update(chunk);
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
    }
  }

  async fileSize(relativePath: string): Promise<number | null> {
    try {
      const value = await stat(this.resolveObjectPath(relativePath));
      return value.isFile() ? value.size : null;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  createObjectReadStream(relativePath: string): ReturnType<typeof createReadStream> {
    return createReadStream(this.resolveObjectPath(relativePath));
  }

  async readObject(relativePath: string): Promise<Uint8Array> {
    return readFile(this.resolveObjectPath(relativePath));
  }

  async removeObject(relativePath: string): Promise<void> {
    const target = this.resolveObjectPath(relativePath);
    await rm(target, { force: true });
    await syncDirectoryChain(dirname(target), this.root);
  }

  async moveObjectToTrash(relativePath: string, trashId: string): Promise<string> {
    const source = this.resolveObjectPath(relativePath);
    const trashRelative = this.trashRelativePath(relativePath, trashId);
    const destination = this.resolveObjectPath(trashRelative);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    await this.#hooks.beforeMove?.("trash");
    await durableRename(source, destination, this.root, this.root);
    return trashRelative;
  }

  async restoreFromTrash(trashRelative: string, objectRelative: string): Promise<void> {
    const source = this.resolveObjectPath(trashRelative);
    const destination = this.resolveObjectPath(objectRelative);
    await mkdir(dirname(destination), { recursive: true, mode: 0o2750 });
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
    await rm(target, { recursive: true, force: true });
    await syncDirectoryChain(this.trashRoot, this.root);
  }

  async cleanupStaging(directory: string): Promise<void> {
    const target = resolve(directory);
    if (!isWithin(this.stagingRoot, target) || target === this.stagingRoot) {
      throw new MarketError("STORAGE_PATH_UNSAFE", "staging cleanup path is unsafe", 500);
    }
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
